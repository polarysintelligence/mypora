import { t } from '@shared/i18n'
import { EditorSelection, type EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import TurndownService from 'turndown'
import { gfm } from '@joplin/turndown-plugin-gfm'
import { isMarkdownPath } from '@shared/types'
import { dirOf, docContextField, escapeHtml } from './livePreview/shared'
import { cellContext } from './livePreview/tables'
import { isCodeLike, leafBlockAt, lineInfo } from './keymap'
import { renderMarkdown } from '../render/markdown'
import { highlightSync } from '../render/highlight'

/*
 * Clipboard and drag & drop. Copy puts the Markdown source on the clipboard as plain text plus rendered
 * HTML for rich-text targets; paste converts rich text (web pages, Word, Google Docs) to Markdown and
 * saves pasted or dropped images next to the document.
 */

/** Markdown source for pastes between Mypora windows (lossless, unlike the HTML flavour). */
export const MYPORA_MIME = 'text/x-mypora-markdown'

export const pasteConfig = { richTextAsMarkdown: true }

const URL_RE = /^(?:https?:\/\/|mailto:|www\.)\S+$/i
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico|tiff?|heic)$/i
const MAX_HTML_COPY = 1_000_000

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXT.test(file.name)
}

function encodeMdPath(p: string): string {
  return p.replace(/%/g, '%25').replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/</g, '%3C').replace(/>/g, '%3E')
}

/** A link destination for `target`, relative to the document's folder when possible. */
export function relativeMarkdownPath(docPath: string | null, target: string): string {
  const t = target.replace(/\\/g, '/')
  const dir = dirOf(docPath)
  if (dir) {
    const windows = /^[a-zA-Z]:\//.test(t) || t.startsWith('//')
    const same = (a: string, b: string): boolean => (windows ? a.toLowerCase() === b.toLowerCase() : a === b)
    const tp = t.split('/')
    const dp = dir.replace(/\\/g, '/').replace(/\/+$/, '').split('/')
    if (tp.length && dp.length && same(tp[0], dp[0])) {
      let i = 0
      while (i < tp.length - 1 && i < dp.length && same(tp[i], dp[i])) i++
      return encodeMdPath([...Array<string>(dp.length - i).fill('..'), ...tp.slice(i)].join('/'))
    }
  }
  return encodeMdPath(t)
}

function stem(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[[\]\\]/g, '')
}

function timestamp(): string {
  const d = new Date()
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${p(d.getMilliseconds(), 3)}`
}

function extForMime(type: string): string {
  const sub = type.split('/')[1]?.split(/[+;]/)[0] ?? 'png'
  return sub === 'jpeg' ? 'jpg' : sub || 'png'
}

/** True when `pos` is in a code block, inline code or other raw text where Markdown isn't interpreted. */
function inRawText(state: EditorState, pos: number): boolean {
  const info = lineInfo(state, state.doc.lineAt(pos))
  const leaf = leafBlockAt(state, pos, info)
  if (leaf && isCodeLike(leaf.name) && leaf.name !== 'HTMLBlock') return true
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === 'InlineCode' || n.name === 'InlineMath') return n.from < pos && n.to > pos
  }
  return false
}

function reportError(message: string, err: unknown): void {
  const detail = String((err as Error)?.message ?? err)
  void window.mypora?.showMessageBox({ type: 'error', message, detail })
}

// ---------------------------------------------------------------------------
// Inserting text
// ---------------------------------------------------------------------------

/** Adapts pasted Markdown to the insertion point: container prefixes on new lines, escaping in table cells. */
function adaptText(state: EditorState, pos: number, text: string): string {
  const cell = cellContext(state, pos)
  if (cell) return text.replace(/\n+$/, '').replace(/(?<!\\)\|/g, '\\|').replace(/\n/g, '<br>')
  if (!text.includes('\n')) return text
  const info = lineInfo(state, state.doc.lineAt(pos))
  if (!info.cont) return text
  return text
    .split('\n')
    .map((l, i) => (i === 0 ? l : l ? info.cont + l : info.blank))
    .join('\n')
}

/** Inserts Markdown at every selection range (or at `at`), placing the cursor after it. */
export function insertMarkdown(view: EditorView, raw: string, at?: { from: number; to: number }, userEvent = 'input.paste'): void {
  const text = raw.replace(/\r\n?/g, '\n')
  const state = view.state
  if (at) {
    const insert = adaptText(state, at.from, text)
    view.dispatch({ changes: { from: at.from, to: at.to, insert }, selection: { anchor: at.from + insert.length }, scrollIntoView: true, userEvent })
    return
  }
  view.dispatch(
    state.changeByRange((range) => {
      const insert = adaptText(state, range.from, text)
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(range.from + insert.length) }
    }),
    { scrollIntoView: true, userEvent }
  )
}

// ---------------------------------------------------------------------------
// HTML → Markdown
// ---------------------------------------------------------------------------

let turndown: TurndownService | null = null

function styleOf(node: Node): string {
  return (node as HTMLElement).getAttribute?.('style') ?? ''
}

/** Wraps content in a delimiter, keeping surrounding whitespace outside it (`** a **` is not bold). */
function wrapInline(content: string, open: string, close = open): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(content)!
  return m[2] ? `${m[1]}${open}${m[2]}${close}${m[3]}` : content
}

function getTurndown(): TurndownService {
  if (turndown) return turndown
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
    br: '\\'
  })
  td.use(gfm)
  td.remove(['script', 'style', 'noscript', 'template', 'meta', 'link', 'title', 'head', 'button', 'select', 'textarea'])
  td.addRule('mathFallbackImage', {
    filter: (node) => node.nodeName === 'IMG' && /\bmwe-math-fallback/.test((node as HTMLElement).className),
    replacement: () => ''
  })
  td.addRule('math', {
    filter: (node) => (node.nodeName === 'SPAN' && (node as HTMLElement).classList.contains('katex')) || node.nodeName.toLowerCase() === 'math',
    replacement: (content, node) => {
      const el = node as HTMLElement
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
      if (!tex) return content
      const display = !!el.closest('.katex-display') || el.getAttribute('display') === 'block'
      return display ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`
    }
  })
  td.addRule('mark', { filter: 'mark', replacement: (c) => wrapInline(c, '==') })
  td.addRule('sub', { filter: 'sub', replacement: (c) => wrapInline(c, '~') })
  td.addRule('sup', {
    filter: (node) => node.nodeName === 'SUP' && !(node as HTMLElement).classList.contains('footnote-ref'),
    replacement: (c) => wrapInline(c, '^')
  })
  td.addRule('underline', { filter: ['u', 'ins'], replacement: (c) => wrapInline(c, '<u>', '</u>') })
  // Google Docs wraps the whole selection in <b style="font-weight:normal">.
  td.addRule('gdocsWrapper', {
    filter: (node) => node.nodeName === 'B' && /font-weight:\s*normal/i.test(styleOf(node)),
    replacement: (c) => c
  })
  // Google Docs / Word express emphasis with inline styles.
  td.addRule('styledSpan', {
    filter: (node) => node.nodeName === 'SPAN' && /font-weight:\s*(bold|[6-9]00)|font-style:\s*italic|line-through/i.test(styleOf(node)),
    replacement: (c, node) => {
      const s = styleOf(node)
      let out = c
      if (/line-through/i.test(s)) out = wrapInline(out, '~~')
      if (/font-style:\s*italic/i.test(s)) out = wrapInline(out, '*')
      if (/font-weight:\s*(bold|[6-9]00)/i.test(s)) out = wrapInline(out, '**')
      return out
    }
  })
  turndown = td
  return td
}

const SEMANTIC = 'h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,pre,strong,b,em,i,a[href],img,code,del,s,strike,hr,sup,sub,mark,u,.katex,math,span[style*="font-weight"],span[style*="italic"]'

/** Converts clipboard HTML to Markdown, or returns null when it carries no formatting worth keeping. */
export function htmlToMarkdown(html: string): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const body = doc.body
  if (!body || !body.querySelector(SEMANTIC)) return null
  // Code editors put their code in styled <div>/<span>s or a single <pre>: keep it as plain text.
  const kids = [...body.children].filter((c) => c.nodeName !== 'META' && c.nodeName !== 'STYLE')
  if (kids.length === 1 && kids[0].nodeName === 'PRE' && !kids[0].querySelector('a[href]')) return null
  const md = getTurndown().turndown(body).replace(/\n{3,}/g, '\n\n').trim()
  return md || null
}

async function saveDataImages(md: string, docPath: string | null): Promise<string> {
  const re = /!\[([^\]]*)\]\((data:image\/([a-zA-Z+.-]+);base64,([A-Za-z0-9+/=\s]+))\)/g
  const matches = [...md.matchAll(re)]
  let out = md
  for (const m of matches) {
    try {
      const bin = atob(m[4].replace(/\s+/g, ''))
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const res = await window.mypora.saveImage({ docPath, fileName: `image-${timestamp()}.${extForMime('image/' + m[3])}`, data: bytes.buffer })
      out = out.replace(m[2], res.markdownPath)
    } catch {
      // Keep the data URI.
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Files (paste and drop)
// ---------------------------------------------------------------------------

/** Saves images (copying them per the image-folder setting) and returns Markdown for all files. */
async function filesToMarkdown(view: EditorView, files: File[]): Promise<string[]> {
  const api = window.mypora
  const docPath = view.state.field(docContextField).docPath
  const parts: string[] = []
  for (const file of files) {
    const path = api.getPathForFile(file)
    if (!isImageFile(file)) {
      if (path) parts.push(`[${stem(file.name) || file.name}](${relativeMarkdownPath(docPath, path)})`)
      continue
    }
    try {
      if (path) {
        const res = await api.saveImage({ docPath, fileName: file.name, sourcePath: path })
        parts.push(`![${stem(file.name)}](${res.markdownPath})`)
      } else {
        const generic = !file.name || /^image\.\w+$/i.test(file.name)
        const fileName = generic ? `image-${timestamp()}.${extForMime(file.type)}` : file.name
        const res = await api.saveImage({ docPath, fileName, data: await file.arrayBuffer() })
        parts.push(`![${generic ? 'image' : stem(file.name)}](${res.markdownPath})`)
      }
    } catch (err) {
      reportError(t('Could not insert “{0}”', file.name || t('Image')), err)
    }
  }
  return parts
}

async function insertFiles(view: EditorView, files: File[], pos: number | null): Promise<void> {
  const parts = await filesToMarkdown(view, files)
  if (!parts.length) return
  const p = pos === null ? null : Math.min(pos, view.state.doc.length)
  insertMarkdown(view, parts.join('\n'), p === null ? undefined : { from: p, to: p })
  view.focus()
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

function selectedSource(state: EditorState): string {
  return state.selection.ranges
    .filter((r) => !r.empty)
    .map((r) => state.sliceDoc(r.from, r.to))
    .join(state.lineBreak)
}

/** Rendered HTML of some Markdown for rich-text clipboard targets (MathML for formulas, file URLs for images). */
export function clipboardHtml(markdown: string, docPath: string | null): string {
  const { html } = renderMarkdown(markdown, { docPath, math: 'mathml', highlight: highlightSync })
  return html.replace(/mypora-file:\/\/local\//g, 'file:///')
}

function selectionHtml(state: EditorState, text: string): string | null {
  if (text.length > MAX_HTML_COPY) return null
  const r = state.selection.main
  if (state.selection.ranges.length === 1 && inRawText(state, r.from) && inRawText(state, r.to)) {
    const info = lineInfo(state, state.doc.lineAt(r.from))
    const leaf = leafBlockAt(state, r.from, info)
    return leaf && isCodeLike(leaf.name) ? `<pre><code>${escapeHtml(text)}</code></pre>` : `<code>${escapeHtml(text)}</code>`
  }
  try {
    return clipboardHtml(text, state.field(docContextField).docPath)
  } catch {
    return null
  }
}

function onCopy(event: ClipboardEvent, view: EditorView, cut: boolean): boolean {
  const data = event.clipboardData
  const state = view.state
  if (!data || state.selection.ranges.every((r) => r.empty)) return false
  const text = selectedSource(state)
  event.preventDefault()
  data.clearData()
  data.setData('text/plain', text)
  data.setData(MYPORA_MIME, text)
  const html = selectionHtml(state, text)
  if (html) data.setData('text/html', html)
  if (cut && !state.readOnly) {
    view.dispatch({
      changes: state.selection.ranges.filter((r) => !r.empty).map((r) => ({ from: r.from, to: r.to })),
      scrollIntoView: true,
      userEvent: 'delete.cut'
    })
  }
  return true
}

function onPaste(event: ClipboardEvent, view: EditorView): boolean {
  const data = event.clipboardData
  const state = view.state
  if (!data || state.readOnly) return false
  const pos = state.selection.main.from
  const files = [...data.files]
  if (files.length) {
    event.preventDefault()
    void insertFiles(view, files, null)
    return true
  }
  const own = data.getData(MYPORA_MIME)
  if (own) {
    event.preventDefault()
    insertMarkdown(view, own)
    return true
  }
  const text = data.getData('text/plain')
  const raw = inRawText(state, pos)
  const html = data.getData('text/html')
  if (!raw && html && pasteConfig.richTextAsMarkdown && !data.types.includes('vscode-editor-data')) {
    const md = htmlToMarkdown(html)
    if (md !== null) {
      event.preventDefault()
      if (/!\[[^\]]*\]\(data:image\//.test(md)) {
        void saveDataImages(md, state.field(docContextField).docPath).then((m) => insertMarkdown(view, m))
      } else insertMarkdown(view, md)
      return true
    }
  }
  if (!text) return false
  event.preventDefault()
  const sel = state.selection.main
  const url = text.trim()
  if (!raw && !sel.empty && state.selection.ranges.length === 1 && URL_RE.test(url) && state.doc.lineAt(sel.from).number === state.doc.lineAt(sel.to).number) {
    const label = state.sliceDoc(sel.from, sel.to)
    if (!URL_RE.test(label.trim())) {
      const insert = `[${label}](${url})`
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, scrollIntoView: true, userEvent: 'input.paste' })
      return true
    }
  }
  insertMarkdown(view, text)
  return true
}

function onDrop(event: DragEvent, view: EditorView): boolean {
  const dt = event.dataTransfer
  if (!dt || !dt.files.length || view.state.readOnly) return false
  event.preventDefault()
  const files = [...dt.files]
  const api = window.mypora
  const docs = files.filter((f) => {
    const p = api.getPathForFile(f)
    return p && isMarkdownPath(p) && !isImageFile(f)
  })
  for (const f of docs) void api.openPath(api.getPathForFile(f))
  const rest = files.filter((f) => !docs.includes(f))
  if (rest.length) {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
    void insertFiles(view, rest, pos)
  }
  return true
}

/** Clipboard and drop handling for the editor. */
export function clipboard(): Extension {
  return EditorView.domEventHandlers({
    copy: (e, view) => onCopy(e, view, false),
    cut: (e, view) => onCopy(e, view, true),
    paste: (e, view) => onPaste(e, view),
    drop: (e, view) => onDrop(e, view)
  })
}

// ---------------------------------------------------------------------------
// Menu commands
// ---------------------------------------------------------------------------

/** "Copy as Markdown" / "Copy as HTML Code": the selection, or the whole document when nothing is selected. */
export async function copyAs(view: EditorView, format: 'markdown' | 'html'): Promise<void> {
  const state = view.state
  const source = state.selection.ranges.some((r) => !r.empty) ? selectedSource(state) : state.doc.toString()
  if (format === 'markdown') {
    await window.mypora.writeClipboard({ text: source })
    return
  }
  const { html } = renderMarkdown(source, { docPath: state.field(docContextField).docPath, math: 'mathml' })
  await window.mypora.writeClipboard({ text: html.replace(/mypora-file:\/\/local\//g, 'file:///') })
}

/** Pastes the clipboard's plain text without converting rich text. */
export async function pastePlain(view: EditorView): Promise<void> {
  if (view.state.readOnly) return
  const clip = await window.mypora.readClipboard()
  if (clip.text) insertMarkdown(view, clip.text)
  view.focus()
}
