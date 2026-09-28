import type { EditorState, Text } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { IterMode, type Tree } from '@lezer/common'
import { createSlugger } from './livePreview/shared'
import { emojiFor } from '../render/emoji'

export interface Heading {
  level: number
  /** Plain text of the heading (inline Markdown removed). */
  text: string
  from: number
  to: number
  slug: string
}

/** Strips inline Markdown syntax from a heading's source text. */
export function plainInlineText(src: string): string {
  return src
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/(`+)(.+?)\1/g, '$2')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/(~~|==)(.+?)\1/g, '$2')
    .replace(/:([a-zA-Z0-9_+-]+):/g, (m, name: string) => emojiFor(name) ?? m)
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim()
}

let cacheTree: Tree | null = null
let cacheDoc: Text | null = null
let cacheResult: Heading[] = []

/** All ATX and setext headings in document order, with GitHub-style unique slugs. */
export function collectHeadings(state: EditorState): Heading[] {
  const tree = syntaxTree(state)
  const doc = state.doc
  if (tree === cacheTree && doc === cacheDoc) return cacheResult
  const out: Heading[] = []
  const slug = createSlugger()
  // The parser stops short of the end of long documents; the rest is scanned line by line, starting at
  // the last (possibly incomplete) top-level block.
  const partial = tree.length < doc.length
  const scanFrom = partial ? (tree.topNode.lastChild?.from ?? 0) : doc.length
  tree.iterate({
    mode: IterMode.IgnoreMounts,
    enter(node) {
      if (node.from >= scanFrom && partial) return false
      const name = node.name
      if (name === 'Document' || name === 'Blockquote' || name === 'BulletList' || name === 'OrderedList' || name === 'ListItem') return true
      let level = 0
      if (name.startsWith('ATXHeading')) level = Number(name.slice(10))
      else if (name.startsWith('SetextHeading')) level = Number(name.slice(13))
      if (level) {
        let textFrom = node.from
        let textTo = node.to
        const n = node.node
        for (let c = n.firstChild; c; c = c.nextSibling) {
          if (c.name !== 'HeaderMark') continue
          if (c.from === node.from) textFrom = c.to
          else textTo = Math.min(textTo, c.from)
        }
        let raw = doc.sliceString(textFrom, Math.max(textFrom, textTo))
        // Setext headings may span lines and include quote/list prefixes on continuation lines.
        if (name.startsWith('Setext')) raw = raw.replace(/\n[ \t>]*/g, ' ')
        const text = plainInlineText(raw)
        out.push({ level, text, from: node.from, to: node.to, slug: slug(text) })
      }
      return false
    }
  })
  if (partial) scanHeadings(doc, scanFrom, slug, out)
  cacheTree = tree
  cacheDoc = doc
  cacheResult = out
  return out
}

const QUOTE_PREFIX = /^(?: {0,3}> ?)+/
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)[ \t]*(.*?)(?:[ \t]+#+)?[ \t]*$/

/** ATX headings from `from` to the end, outside fenced code (an approximation of the parser, for unparsed text). */
function scanHeadings(doc: Text, from: number, slug: (text: string) => string, out: Heading[]): void {
  let fence = ''
  let i = doc.lineAt(from).number
  if (i === 1 && /^---\s*$/.test(doc.line(1).text)) {
    // front matter
    for (i = 2; i <= doc.lines && !/^(---|\.\.\.)\s*$/.test(doc.line(i).text); i++);
    i++
  }
  for (; i <= doc.lines; i++) {
    const line = doc.line(i)
    const prefix = QUOTE_PREFIX.exec(line.text)?.[0].length ?? 0
    const text = line.text.slice(prefix)
    const f = FENCE.exec(text)
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = ''
      continue
    }
    if (f && (f[1][0] === '~' || !f[2].includes('`'))) {
      fence = f[1]
      continue
    }
    const m = ATX.exec(text)
    if (!m) continue
    const heading = plainInlineText(m[2])
    const start = line.from + prefix + text.indexOf('#')
    out.push({ level: m[1].length, text: heading, from: start, to: line.to, slug: slug(heading) })
  }
}
