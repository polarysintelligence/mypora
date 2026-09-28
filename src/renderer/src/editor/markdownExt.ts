import { parseMixed, type Input } from '@lezer/common'
import { tags as t } from '@lezer/highlight'
import type {
  BlockContext,
  InlineContext,
  LeafBlock,
  LeafBlockParser,
  Line,
  MarkdownConfig,
  Element as MdElement
} from '@lezer/markdown'
import { yamlLanguage } from '@codemirror/lang-yaml'

const DOLLAR = 36
const EQUALS = 61
const BRACKET_OPEN = 91
const CARET = 94
const BACKSLASH = 92

const PUNCT = /[\p{P}\p{S}]/u
const WORD = /^[\w\d]$/u

/** Line depth is not part of the public typings but is how built-in multi-line parsers detect container ends. */
function lineDepth(line: Line): number {
  return (line as unknown as { depth: number }).depth
}

function isEscaped(text: string, idx: number): boolean {
  let n = 0
  for (let i = idx - 1; i >= 0 && text.charCodeAt(i) === BACKSLASH; i--) n++
  return n % 2 === 1
}

/** Find the next unescaped occurrence of `needle` in the inline content, starting at `from` (absolute). */
function findUnescaped(cx: InlineContext, needle: string, from: number): number {
  const text = cx.text
  let idx = from - cx.offset
  for (;;) {
    idx = text.indexOf(needle, idx)
    if (idx < 0) return -1
    if (!isEscaped(text, idx)) return idx + cx.offset
    idx += needle.length
  }
}

function isSpace(ch: string): boolean {
  return ch === '' || /\s/u.test(ch)
}

/**
 * Inline math: `$...$` and `$$...$$`, using the same delimiter rules as
 * @vscode/markdown-it-katex (used for export) so both renderers agree.
 */
export const InlineMath: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath', style: t.special(t.string) },
    { name: 'InlineMathMark', style: t.processingInstruction }
  ],
  parseInline: [
    {
      name: 'InlineMath',
      parse(cx, next, pos) {
        if (next !== DOLLAR) return -1
        const prev = cx.slice(pos - 1, pos)
        if (prev === '\\' || prev === '$') return -1
        if (cx.char(pos + 1) === DOLLAR) {
          if (cx.char(pos + 2) === DOLLAR) return -1
          const start = pos + 2
          const close = findUnescaped(cx, '$$', start)
          if (close < 0 || close === start || cx.char(close + 2) === DOLLAR) return -1
          return cx.addElement(
            cx.elt('InlineMath', pos, close + 2, [
              cx.elt('InlineMathMark', pos, start),
              cx.elt('InlineMathMark', close, close + 2)
            ])
          )
        }
        if (!isSpace(prev) && WORD.test(prev)) return -1
        const start = pos + 1
        const close = findUnescaped(cx, '$', start)
        if (close < 0 || close === start) return -1
        const after = cx.slice(close + 1, close + 2)
        if (after === '$' || (!isSpace(after) && WORD.test(after))) return -1
        return cx.addElement(
          cx.elt('InlineMath', pos, close + 1, [
            cx.elt('InlineMathMark', pos, start),
            cx.elt('InlineMathMark', close, close + 1)
          ])
        )
      },
      before: 'Escape'
    }
  ]
}

function countOccurrences(text: string, needle: string): number {
  let n = 0
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) n++
  return n
}

/** Returns 'single' for `$$x$$` on one line, 'open' for an opening `$$`, or null. */
function blockMathStart(line: Line): 'single' | 'open' | null {
  if (line.next !== DOLLAR || line.text.charCodeAt(line.pos + 1) !== DOLLAR) return null
  if (line.indent - line.baseIndent >= 4) return null
  const rest = line.text.slice(line.pos + 2)
  const count = countOccurrences(rest, '$$')
  if (count === 0) return 'open'
  if (count === 1 && /\$\$\s*$/.test(rest) && rest.trim().length > 2) return 'single'
  return null
}

/** Display math blocks delimited by `$$` lines. */
export const BlockMath: MarkdownConfig = {
  defineNodes: [
    { name: 'BlockMath', block: true, style: t.special(t.string) },
    { name: 'BlockMathMark', style: t.processingInstruction }
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      parse(cx: BlockContext, line: Line) {
        const kind = blockMathStart(line)
        if (!kind) return false
        const from = cx.lineStart + line.pos
        const marks: MdElement[] = [cx.elt('BlockMathMark', from, from + 2)]
        if (kind === 'single') {
          const close = cx.lineStart + line.text.lastIndexOf('$$')
          marks.push(cx.elt('BlockMathMark', close, close + 2))
          cx.nextLine()
          cx.addElement(cx.elt('BlockMath', from, cx.prevLineEnd(), marks))
          return true
        }
        while (cx.nextLine()) {
          if (lineDepth(line) < cx.depth) break
          for (const m of line.markers) marks.push(m)
          const text = line.text
          const trimmed = text.trimEnd()
          let idx = -1
          if (trimmed.endsWith('$$') && trimmed.length - 2 >= line.basePos) idx = trimmed.length - 2
          else idx = text.indexOf('$$', line.basePos)
          if (idx >= 0 && !isEscaped(text, idx)) {
            marks.push(cx.elt('BlockMathMark', cx.lineStart + idx, cx.lineStart + idx + 2))
            cx.nextLine()
            break
          }
        }
        cx.addElement(cx.elt('BlockMath', from, cx.prevLineEnd(), marks))
        return true
      },
      endLeaf(_cx, line) {
        return blockMathStart(line) !== null
      },
      before: 'Blockquote'
    }
  ]
}

const HighlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' }

/** `==highlighted==` text (Typora / markdown-it-mark). */
export const Highlight: MarkdownConfig = {
  defineNodes: [
    { name: 'Highlight', style: t.special(t.content) },
    { name: 'HighlightMark', style: t.processingInstruction }
  ],
  parseInline: [
    {
      name: 'Highlight',
      parse(cx, next, pos) {
        if (next !== EQUALS || cx.char(pos + 1) !== EQUALS || cx.char(pos + 2) === EQUALS || cx.char(pos - 1) === EQUALS) return -1
        const before = cx.slice(pos - 1, pos)
        const after = cx.slice(pos + 2, pos + 3)
        const sBefore = isSpace(before)
        const sAfter = isSpace(after)
        const pBefore = PUNCT.test(before)
        const pAfter = PUNCT.test(after)
        return cx.addDelimiter(
          HighlightDelim,
          pos,
          pos + 2,
          !sAfter && (!pAfter || sBefore || pBefore),
          !sBefore && (!pBefore || sAfter || pAfter)
        )
      },
      after: 'Emphasis'
    }
  ]
}

const FOOTNOTE_REF = /^\[\^([^\]\s]+)\]/
const FOOTNOTE_DEF = /^\[\^([^\]\s]+)\]:/

class FootnoteDefinitionParser implements LeafBlockParser {
  nextLine(): boolean {
    return false
  }

  finish(cx: BlockContext, leaf: LeafBlock): boolean {
    const m = FOOTNOTE_DEF.exec(leaf.content)
    if (!m) return false
    const labelEnd = leaf.start + m[0].length
    let contentStart = m[0].length
    while (contentStart < leaf.content.length && /[ \t]/.test(leaf.content[contentStart])) contentStart++
    const children: MdElement[] = [
      cx.elt('FootnoteDefinitionLabel', leaf.start, labelEnd),
      ...cx.parser.parseInline(leaf.content.slice(contentStart), leaf.start + contentStart)
    ]
    cx.addLeafElement(leaf, cx.elt('FootnoteDefinition', leaf.start, leaf.start + leaf.content.length, children))
    return true
  }
}

/** Footnote references `[^1]` and definitions `[^1]: text`. */
export const Footnotes: MarkdownConfig = {
  defineNodes: [
    { name: 'FootnoteReference', style: t.labelName },
    { name: 'FootnoteMark', style: t.processingInstruction },
    { name: 'FootnoteLabel', style: t.labelName },
    { name: 'FootnoteDefinition', block: true },
    { name: 'FootnoteDefinitionLabel', style: t.labelName }
  ],
  parseInline: [
    {
      name: 'FootnoteReference',
      parse(cx, next, pos) {
        if (next !== BRACKET_OPEN || cx.char(pos + 1) !== CARET) return -1
        const m = FOOTNOTE_REF.exec(cx.slice(pos, Math.min(cx.end, pos + 256)))
        if (!m) return -1
        const end = pos + m[0].length
        return cx.addElement(
          cx.elt('FootnoteReference', pos, end, [
            cx.elt('FootnoteMark', pos, pos + 2),
            cx.elt('FootnoteLabel', pos + 2, end - 1),
            cx.elt('FootnoteMark', end - 1, end)
          ])
        )
      },
      before: 'Link'
    }
  ],
  parseBlock: [
    {
      name: 'FootnoteDefinition',
      leaf(_cx, leaf) {
        return FOOTNOTE_DEF.test(leaf.content) ? new FootnoteDefinitionParser() : null
      },
      endLeaf(_cx, line) {
        return line.indent - line.baseIndent < 4 && FOOTNOTE_DEF.test(line.text.slice(line.pos))
      },
      before: 'LinkReference'
    }
  ]
}

const FRONT_MATTER_OPEN = /^---[ \t]*$/
const FRONT_MATTER_CLOSE = /^(?:---|\.\.\.)[ \t]*$/m

/** YAML front matter at the very start of the document. Only recognised when a closing line exists. */
export const FrontMatter: MarkdownConfig = {
  defineNodes: [
    { name: 'FrontMatter', block: true },
    { name: 'FrontMatterMark', style: t.processingInstruction },
    { name: 'FrontMatterContent', style: t.monospace }
  ],
  parseBlock: [
    {
      name: 'FrontMatter',
      parse(cx, line) {
        if (cx.lineStart !== 0 || line.pos !== 0 || !FRONT_MATTER_OPEN.test(line.text)) return false
        const input = (cx as unknown as { input?: Input }).input
        if (input) {
          const head = input.read(line.text.length, Math.min(input.length, 200_000))
          const m = /\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(head)
          if (!m) return false
        }
        const marks: MdElement[] = [cx.elt('FrontMatterMark', 0, line.text.length)]
        let contentFrom = -1
        let contentTo = -1
        while (cx.nextLine()) {
          if (FRONT_MATTER_CLOSE.test(line.text)) {
            if (contentFrom >= 0) marks.push(cx.elt('FrontMatterContent', contentFrom, contentTo))
            marks.push(cx.elt('FrontMatterMark', cx.lineStart, cx.lineStart + line.text.trimEnd().length))
            cx.nextLine()
            break
          }
          if (contentFrom < 0) contentFrom = cx.lineStart
          contentTo = cx.lineStart + line.text.length
        }
        cx.addElement(cx.elt('FrontMatter', 0, cx.prevLineEnd(), marks))
        return true
      },
      before: 'HorizontalRule'
    }
  ],
  wrap: parseMixed((node) => (node.name === 'FrontMatterContent' ? { parser: yamlLanguage.parser } : null))
}

/** Typora's `[toc]` block. */
export const TableOfContents: MarkdownConfig = {
  defineNodes: [{ name: 'TableOfContents', block: true, style: t.keyword }],
  parseBlock: [
    {
      name: 'TableOfContents',
      parse(cx, line) {
        const text = line.text.slice(line.pos)
        if (line.indent - line.baseIndent >= 4 || !/^\[toc\][ \t]*$/i.test(text)) return false
        const from = cx.lineStart + line.pos
        const to = from + text.trimEnd().length
        cx.nextLine()
        cx.addElement(cx.elt('TableOfContents', from, to))
        return true
      },
      before: 'Blockquote'
    }
  ]
}

export const myporaMarkdownExtensions: MarkdownConfig[] = [FrontMatter, TableOfContents, BlockMath, InlineMath, Highlight, Footnotes]

/** Diagram languages rendered as graphics inside fenced code blocks. */
export const DIAGRAM_LANGUAGES = new Set([
  'mermaid',
  'graphviz',
  'dot',
  'flow',
  'flowchart',
  'plantuml',
  'puml',
  'echarts',
  'abc',
  'markmap',
  'math',
  'katex',
  'latex-math'
])

export function normalizeFenceLang(info: string): string {
  return (/^\S*/.exec(info.trim())?.[0] ?? '').replace(/^\{\.?|\}$/g, '').toLowerCase()
}
