import markdownIt from 'markdown-it'
import type { MarkdownIt, StateBlock, StateCore, StateInline, Token } from 'markdown-it'
import footnote from 'markdown-it-footnote'
import mark from 'markdown-it-mark'
import sub from 'markdown-it-sub'
import sup from 'markdown-it-sup'
import { full as emoji } from 'markdown-it-emoji'
import katex from 'katex'
import { calloutTitle, createSlugger, escapeHtml } from '../editor/livePreview/shared'
import { normalizeFenceLang } from '../editor/markdownExt'
import { plainInlineText } from '../editor/headings'
import { canonicalDiagramLang } from './diagrams'
import { renderMath } from './math'
import { sanitizeHtml } from './html'

/*
 * Markdown → HTML for export, printing and rich-text copy. The syntax rules mirror the editor's Lezer
 * extensions (markdownExt.ts) so the exported document matches what the live preview shows.
 */

export interface RenderOptions {
  docPath: string | null
  /** `html`: KaTeX HTML (+MathML) that needs the KaTeX stylesheet; `mathml`: MathML only (rich-text clipboard). */
  math?: 'html' | 'mathml'
  /** Emit placeholders for diagrams (filled in by the caller) instead of showing their source. */
  diagrams?: boolean
  /** Returns highlighted HTML for a code block, or null to show it plain. */
  highlight?: (code: string, lang: string) => string | null
  /** Exports: allow `<style>` in the document and keep all heading ids. */
  standalone?: boolean
}

export interface RenderedDiagram {
  lang: string
  code: string
  /** Placeholder in `html` to replace with the rendered diagram. */
  slot: string
}

export interface RenderedHeading {
  level: number
  text: string
  id: string
}

export interface RenderResult {
  html: string
  diagrams: RenderedDiagram[]
  headings: RenderedHeading[]
  /** `title:` from the front matter, else the first level-1 heading. */
  title: string | null
  hasMath: boolean
}

interface RenderEnv {
  opts: RenderOptions
  token: string
  diagrams: RenderedDiagram[]
  headings: RenderedHeading[]
  frontMatter: string | null
  hasMath: boolean
}

function envOf(env: unknown): RenderEnv {
  return env as RenderEnv
}

const DOLLAR = 0x24
const WORD = /^[\w\d]$/u

function isSpace(ch: string): boolean {
  return ch === '' || /\s/u.test(ch)
}

function isEscaped(text: string, idx: number): boolean {
  let n = 0
  for (let i = idx - 1; i >= 0 && text.charCodeAt(i) === 0x5c; i--) n++
  return n % 2 === 1
}

function findUnescaped(text: string, needle: string, from: number, max: number): number {
  let idx = from
  for (;;) {
    idx = text.indexOf(needle, idx)
    if (idx < 0 || idx + needle.length > max) return -1
    if (!isEscaped(text, idx)) return idx
    idx += needle.length
  }
}

function countOccurrences(text: string, needle: string): number {
  let n = 0
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) n++
  return n
}

// ---------------------------------------------------------------------------
// Math
// ---------------------------------------------------------------------------

function mathInline(state: StateInline, silent: boolean): boolean {
  const src = state.src
  const pos = state.pos
  const max = state.posMax
  if (src.charCodeAt(pos) !== DOLLAR) return false
  const prev = pos > 0 ? src[pos - 1] : ''
  if (prev === '\\' || prev === '$') return false
  let start: number
  let close: number
  let markup: string
  if (src.charCodeAt(pos + 1) === DOLLAR) {
    if (src.charCodeAt(pos + 2) === DOLLAR) return false
    start = pos + 2
    close = findUnescaped(src, '$$', start, max)
    if (close < 0 || close === start || src.charCodeAt(close + 2) === DOLLAR) return false
    markup = '$$'
  } else {
    if (!isSpace(prev) && WORD.test(prev)) return false
    start = pos + 1
    close = findUnescaped(src, '$', start, max)
    if (close < 0 || close === start) return false
    const after = close + 1 < max ? src[close + 1] : ''
    if (after === '$' || (!isSpace(after) && WORD.test(after))) return false
    markup = '$'
  }
  if (!silent) {
    const token = state.push('math_inline', 'math', 0)
    token.content = src.slice(start, close)
    token.markup = markup
  }
  state.pos = close + markup.length
  return true
}

function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  const src = state.src
  const start = state.bMarks[startLine] + state.tShift[startLine]
  const max = state.eMarks[startLine]
  if (start + 2 > max || src.charCodeAt(start) !== DOLLAR || src.charCodeAt(start + 1) !== DOLLAR) return false
  const rest = src.slice(start + 2, max)
  const count = countOccurrences(rest, '$$')
  let content: string
  let next = startLine + 1
  if (count === 1 && /\$\$\s*$/.test(rest) && rest.trim().length > 2) {
    if (silent) return true
    content = rest.slice(0, rest.lastIndexOf('$$'))
  } else if (count === 0) {
    if (silent) return true
    let closed = false
    let last = ''
    for (; next < endLine; next++) {
      const pos = state.bMarks[next] + state.tShift[next]
      const lmax = state.eMarks[next]
      if (pos < lmax && state.sCount[next] < state.blkIndent) break
      const text = src.slice(pos, lmax)
      const trimmed = text.trimEnd()
      const idx = trimmed.endsWith('$$') ? trimmed.length - 2 : text.indexOf('$$')
      if (idx >= 0 && !isEscaped(text, idx)) {
        closed = true
        last = text.slice(0, idx)
        break
      }
    }
    content = (rest.trim() ? rest + '\n' : '') + state.getLines(startLine + 1, next, state.sCount[startLine], true) + last
    if (closed) next++
  } else return false
  const token = state.push('math_block', 'math', 0)
  token.block = true
  token.content = content
  token.markup = '$$'
  token.map = [startLine, next]
  state.line = next
  return true
}

function renderTex(env: RenderEnv, tex: string, display: boolean): string {
  env.hasMath = true
  if (env.opts.math === 'mathml') {
    try {
      return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', output: 'mathml' })
    } catch {
      return `<code>${escapeHtml(tex)}</code>`
    }
  }
  const r = renderMath(tex, display)
  return r.html || `<code class="math-error" title="${escapeHtml(r.error ?? '')}">${escapeHtml(tex)}</code>`
}

// ---------------------------------------------------------------------------
// Block extensions: front matter, [toc]
// ---------------------------------------------------------------------------

function frontMatter(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  if (startLine !== 0 || state.blkIndent !== 0 || state.tShift[0] !== 0) return false
  const line = (n: number): string => state.src.slice(state.bMarks[n], state.eMarks[n])
  if (!/^---[ \t]*$/.test(line(0))) return false
  let end = 1
  while (end < endLine && !/^(?:---|\.\.\.)[ \t]*$/.test(line(end))) end++
  if (end >= endLine) return false
  if (silent) return true
  const token = state.push('front_matter', '', 0)
  token.block = true
  token.hidden = true
  token.content = state.getLines(1, end, 0, false)
  token.map = [0, end + 1]
  ;envOf(state.env).frontMatter = token.content
  state.line = end + 1
  return true
}

function tocBlock(state: StateBlock, startLine: number, _endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  const text = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine])
  if (!/^\[toc\][ \t]*$/i.test(text)) return false
  if (silent) return true
  const token = state.push('toc', 'nav', 0)
  token.block = true
  token.map = [startLine, startLine + 1]
  state.line = startLine + 1
  return true
}

// ---------------------------------------------------------------------------
// Core rules: callouts (before inline parsing), task lists and heading ids (after)
// ---------------------------------------------------------------------------

const CALLOUT_RE = /^\s*\[!([A-Za-z]+)\][+-]?[ \t]*(.*)$/

function callouts(state: StateCore): void {
  const tokens = state.tokens
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'blockquote_open' || tokens[i + 1]?.type !== 'paragraph_open' || tokens[i + 2]?.type !== 'inline') continue
    const inline = tokens[i + 2]
    const nl = inline.content.indexOf('\n')
    const firstLine = nl < 0 ? inline.content : inline.content.slice(0, nl)
    const m = CALLOUT_RE.exec(firstLine)
    if (!m) continue
    const type = m[1].toLowerCase()
    tokens[i].attrJoin('class', `callout callout-${type}`)
    const open = new state.Token('callout_title_open', 'div', 1)
    open.attrSet('class', 'callout-title')
    const title = new state.Token('inline', '', 0)
    title.content = m[2].trim() || calloutTitle(type)
    title.children = []
    const close = new state.Token('callout_title_close', 'div', -1)
    const body = nl < 0 ? '' : inline.content.slice(nl + 1)
    if (body.trim()) {
      inline.content = body
      tokens.splice(i + 1, 0, open, title, close)
    } else {
      // The paragraph held only the callout marker.
      tokens.splice(i + 1, 3, open, title, close)
    }
  }
}

const TASK_RE = /^\[([ xX])\](?=\s|$)[ \t]*/

function taskLists(state: StateCore): void {
  const tokens = state.tokens
  const env = envOf(state.env)
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]
    if (inline.type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue
    const first = inline.children?.[0]
    if (!first || first.type !== 'text') continue
    const m = TASK_RE.exec(first.content)
    if (!m) continue
    first.content = first.content.slice(m[0].length)
    const box = new state.Token('html_inline', '', 0)
    box.content = `<span class="mp-task-${env.token}-${m[1] === ' ' ? 0 : 1}"></span>`
    inline.children!.unshift(box)
    tokens[i - 2].attrJoin('class', 'task-list-item')
    for (let j = i - 3, depth = 0; j >= 0; j--) {
      const t = tokens[j]
      if (t.type === 'bullet_list_close' || t.type === 'ordered_list_close') depth++
      else if (t.type === 'bullet_list_open' || t.type === 'ordered_list_open') {
        if (depth === 0) {
          if (!String(t.attrGet('class') ?? '').includes('contains-task-list')) t.attrJoin('class', 'contains-task-list')
          break
        }
        depth--
      }
    }
  }
}

function headingIds(state: StateCore): void {
  const env = envOf(state.env)
  const slug = createSlugger()
  const tokens = state.tokens
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type !== 'heading_open') continue
    const inline = tokens[i + 1]
    const text = plainInlineText((inline?.content ?? '').replace(/\n[ \t>]*/g, ' '))
    const id = slug(text)
    t.attrSet('id', id)
    env.headings.push({ level: Number(t.tag.slice(1)), text, id })
  }
}

// ---------------------------------------------------------------------------
// Renderer rules
// ---------------------------------------------------------------------------

function renderToc(env: RenderEnv): string {
  if (!env.headings.length) return '<nav class="md-toc"></nav>\n'
  const min = Math.min(...env.headings.map((h) => h.level))
  const items = env.headings
    .map((h) => `<li class="md-toc-item md-toc-h${h.level - min + 1}"><a href="#${escapeHtml(encodeURIComponent(h.id))}">${escapeHtml(h.text)}</a></li>`)
    .join('\n')
  return `<nav class="md-toc">\n<ul>\n${items}\n</ul>\n</nav>\n`
}

function fence(tokens: Token[], idx: number, env: RenderEnv): string {
  const token = tokens[idx]
  const lang = normalizeFenceLang(token.info)
  const code = token.content
  const diagram = canonicalDiagramLang(lang)
  if (diagram === 'math') return `<div class="math-block">${renderTex(env, code, true)}</div>\n`
  if (diagram && env.opts.diagrams) {
    const slot = `<div class="mp-diagram-${env.token}-${env.diagrams.length}"></div>`
    env.diagrams.push({ lang: diagram, code, slot })
    return slot + '\n'
  }
  const body = (lang && env.opts.highlight?.(code, lang)) || escapeHtml(code)
  const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ''
  return `<pre class="md-fences"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code${cls}>${body}</code></pre>\n`
}

function validateLink(url: string): boolean {
  const s = url.trim().toLowerCase()
  if (/^(javascript|vbscript):/.test(s)) return false
  if (s.startsWith('data:')) return /^data:image\/(gif|png|jpeg|jpg|webp|svg\+xml|avif|bmp);/.test(s)
  return true
}

function createMd(): MarkdownIt {
  const md = new markdownIt({ html: true, linkify: true, breaks: false, typographer: false })
  md.validateLink = validateLink
  // GFM autolinks: explicit URLs, emails and `www.` hosts, but not bare domains like `README.md`.
  md.linkify.set({ fuzzyLink: true, fuzzyEmail: true })
  const match = md.linkify.match.bind(md.linkify)
  md.linkify.match = (text: string) => match(text)?.filter((m) => m.schema !== '' || /^www\./i.test(m.raw)) ?? null
  md.use(footnote).use(mark).use(sub).use(sup).use(emoji, { shortcuts: {} })
  md.inline.ruler.before('escape', 'math_inline', mathInline)
  md.block.ruler.before('fence', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })
  md.block.ruler.before('table', 'front_matter', frontMatter)
  md.block.ruler.before('blockquote', 'toc', tocBlock)
  md.core.ruler.before('inline', 'callouts', callouts)
  md.core.ruler.after('inline', 'task_lists', taskLists)
  md.core.ruler.after('task_lists', 'heading_ids', headingIds)

  const rules = md.renderer.rules
  rules.math_inline = (tokens, idx, _o, env) => renderTex(envOf(env), tokens[idx].content, false)
  rules.math_block = (tokens, idx, _o, env) => `<div class="math-block">${renderTex(envOf(env), tokens[idx].content, true)}</div>\n`
  rules.front_matter = () => ''
  rules.toc = (_t, _i, _o, env) => renderToc(envOf(env))
  rules.callout_title_open = () => '<div class="callout-title"><span class="callout-icon"></span><span>'
  rules.callout_title_close = () => '</span></div>\n'
  rules.fence = (tokens, idx, _o, env) => fence(tokens, idx, envOf(env))
  return md
}

let instance: MarkdownIt | null = null

function randomToken(): string {
  return Math.random().toString(36).slice(2, 10)
}

function frontMatterTitle(yaml: string | null): string | null {
  if (!yaml) return null
  const m = /^title:[ \t]*(.+?)[ \t]*$/m.exec(yaml)
  if (!m) return null
  return m[1].replace(/^(['"])(.*)\1$/, '$2').trim() || null
}

/** Renders a Markdown document to sanitized HTML. Diagrams are returned as placeholders when requested. */
export function renderMarkdown(source: string, opts: RenderOptions): RenderResult {
  instance ??= createMd()
  const env: RenderEnv = { opts, token: randomToken(), diagrams: [], headings: [], frontMatter: null, hasMath: false }
  const raw = instance.render(source.replace(/\r\n?/g, '\n'), env as unknown as Record<string, unknown>)
  let html = sanitizeHtml(raw, { docPath: opts.docPath, allowStyle: opts.standalone, keepIds: opts.standalone })
  html = html.replace(
    new RegExp(`<span class="mp-task-${env.token}-([01])"></span>`, 'g'),
    (_m, c: string) => `<input type="checkbox" class="task-list-item-checkbox" disabled${c === '1' ? ' checked' : ''}> `
  )
  const h1 = env.headings.find((h) => h.level === 1)
  return { html, diagrams: env.diagrams, headings: env.headings, title: frontMatterTitle(env.frontMatter) ?? h1?.text ?? null, hasMath: env.hasMath }
}
