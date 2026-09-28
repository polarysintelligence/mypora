import type { EditorState, Line } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'

/** Width of one blockquote level and one list level, in multiples of the base font size. */
export const QUOTE_STEP = 1.125
export const LIST_STEP = 1.75

export type MarkerKind = 'bullet' | 'ordered' | 'task'

export interface LineMarker {
  kind: MarkerKind
  /** Bullet character, or the ordered number with its delimiter. */
  text: string
  checked: boolean
  /** Absolute position of the task marker `[ ]`, if any. */
  taskFrom: number
  /** Number of list levels starting on this line (usually 1). */
  levels: number
  /** Nesting depth of the innermost list (1 = top level). */
  depth: number
}

export interface CalloutInfo {
  type: string
}

export interface LineLayout {
  /** Offsets (in font-size units) of quote bars drawn left of the line box. */
  bars: number[]
  /** Left margin of the line box in font-size units. */
  margin: number
  /** The innermost container is a blockquote: the line box draws its own bar. */
  innerQuote: boolean
  /** Type of the innermost callout containing the line. */
  callout: string | null
  /** Index in `bars` of that callout's bar, or -1 when the line box draws it (or there is no callout). */
  calloutBar: number
  /** The innermost blockquote is the callout itself (not a plain quote nested in it). */
  calloutBody: boolean
  /** Offset where the enclosing quote's background starts when it extends through the margin, or -1. */
  bgFrom: number
  /** Hanging indent of the first line (list markers live in it), in font-size units. */
  hanging: number
  /** Absolute position where the line's content starts (after quote marks, list markers, indentation). */
  prefixEnd: number
  marker: LineMarker | null
  listDepth: number
  quoteDepth: number
  /** Identifies the chain of containers the line belongs to (equal for lines in the same innermost container). */
  containerKey: string
  /** The line is a lazy continuation (lacks some of its containers' markup). */
  lazy: boolean
}

const CALLOUT = /^\s*\[!([A-Za-z]+)\][+-]?/

export function countCol(text: string, end: number, startCol = 0, start = 0): number {
  let col = startCol
  for (let i = start; i < end; i++) col = text.charCodeAt(i) === 9 ? col + 4 - (col % 4) : col + 1
  return col
}

/** Collects Blockquote/ListItem ancestors (outermost first) of the content on a line. */
export function containerChain(state: EditorState, line: Line): SyntaxNode[] {
  return containers(state, line).chain
}

/** The container chain of a line, and whether the line belongs to a code block directly inside the innermost container. */
function containers(state: EditorState, line: Line): { chain: SyntaxNode[]; code: boolean } {
  const tree = syntaxTree(state)
  const text = line.text
  let end = text.length
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--
  // Probe at the end of the line's content: nested containers opened on the same line (`> - a`, `> > a`)
  // start after the first mark, but everything on the line ends inside all of them.
  // An empty or whitespace-only line resolves to its enclosing block from the left.
  let node: SyntaxNode | null = tree.resolveInner(end ? line.from + end : line.to, -1)
  const chain: SyntaxNode[] = []
  let code = false
  for (; node; node = node.parent) {
    if (node.name === 'Blockquote' || node.name === 'ListItem') {
      if (node.to >= line.from && node.from <= line.to) chain.push(node)
    } else if (!chain.length && (node.name === 'FencedCode' || node.name === 'CodeBlock')) code = true
  }
  return { chain: chain.reverse(), code }
}

/** Column where a list item's content starts (after the marker and its spacing). */
export function listItemContentCol(state: EditorState, item: SyntaxNode): { markFrom: number; markTo: number; col: number } | null {
  const mark = item.firstChild
  if (!mark || mark.name !== 'ListMark') return null
  const line = state.doc.lineAt(mark.from)
  const text = line.text
  let i = mark.to - line.from
  let spaces = 0
  while (i + spaces < text.length && (text[i + spaces] === ' ' || text[i + spaces] === '\t')) spaces++
  // Blank item, or code-indented content: content starts one column after the marker.
  const restBlank = i + spaces >= text.length
  const colAfterMark = countCol(text, i)
  const col = restBlank || countCol(text, i + spaces) - colAfterMark > 4 ? colAfterMark + 1 : countCol(text, i + spaces)
  return { markFrom: mark.from, markTo: mark.to, col }
}

function orderedNumber(state: EditorState, item: SyntaxNode, markText: string): string {
  const list = item.parent
  const delim = markText.slice(-1)
  if (!list || list.name !== 'OrderedList') return markText
  const first = list.getChild('ListItem')
  const firstMark = first?.firstChild
  const start = firstMark ? parseInt(state.sliceDoc(firstMark.from, firstMark.to), 10) : 1
  let index = 0
  for (let c = list.firstChild; c && c.from < item.from; c = c.nextSibling) if (c.name === 'ListItem') index++
  return `${(isNaN(start) ? 1 : start) + index}${delim}`
}

const BULLETS = ['•', '◦', '▪']

/** Computes how a line nested in blockquotes and lists should be laid out and which prefix is hidden. */
export function lineLayout(state: EditorState, line: Line): LineLayout | null {
  const { chain, code } = containers(state, line)
  if (!chain.length) return null
  const text = line.text
  let off = 0
  let col = 0
  let lazy = false
  let marker: LineMarker | null = null
  let markerStartIndex = -1
  let listDepth = 0
  let quoteDepth = 0
  let callout: string | null = null
  let calloutIndex = -1
  let quoteIndex = -1

  for (let k = 0; k < chain.length; k++) {
    const c = chain[k]
    if (c.name === 'Blockquote') {
      quoteDepth++
      quoteIndex = k
      const firstLine = state.doc.lineAt(c.from)
      const m = CALLOUT.exec(state.sliceDoc(c.from + 1, firstLine.to))
      if (m) {
        callout = m[1].toLowerCase()
        calloutIndex = k
      }
      if (lazy) continue
      let j = off
      let sp = 0
      while (j < text.length && text[j] === ' ' && sp < 3) {
        j++
        sp++
      }
      if (text[j] === '>') {
        off = j + 1
        if (text[off] === ' ' || text[off] === '\t') off++
        col = countCol(text, off)
      } else lazy = true
    } else {
      listDepth++
      if (lazy) continue
      const info = listItemContentCol(state, c)
      if (!info) continue
      if (info.markFrom >= line.from && info.markFrom <= line.to) {
        const markText = state.sliceDoc(info.markFrom, info.markTo)
        const ordered = c.parent?.name === 'OrderedList'
        let taskFrom = -1
        let checked = false
        let end = info.markTo - line.from
        while (end < text.length && (text[end] === ' ' || text[end] === '\t')) end++
        const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(text.slice(end))
        const taskNode = c.getChild('Task')
        // An item holding only `[ ]` is not parsed as a task yet, but should already show a checkbox.
        if (task && ((taskNode && taskNode.from === line.from + end) || end + task[0].length >= text.length)) {
          taskFrom = line.from + end
          checked = task[1] !== ' '
          end += task[0].length
        }
        if (markerStartIndex < 0) markerStartIndex = k
        marker = {
          kind: taskFrom >= 0 ? 'task' : ordered ? 'ordered' : 'bullet',
          text: ordered ? orderedNumber(state, c, markText) : BULLETS[(listDepth - 1) % BULLETS.length],
          checked,
          taskFrom,
          levels: 0,
          depth: listDepth
        }
        off = end
        col = countCol(text, off)
      } else {
        // Continuation line: skip indentation up to the item's content column.
        let j = off
        let jc = col
        while (j < text.length && (text[j] === ' ' || text[j] === '\t') && jc < info.col) {
          jc = text[j] === '\t' ? jc + 4 - (jc % 4) : jc + 1
          j++
        }
        if (j >= text.length && j > off) {
          off = j
          col = jc
        } else if (jc >= info.col || j > off) {
          off = j
          col = jc
        } else lazy = true
      }
    }
  }

  const bars: number[] = []
  let calloutBar = -1
  let quoteBar = -1
  let x = 0
  let innerQuote = false
  let hangStart = -1
  for (let k = 0; k < chain.length; k++) {
    if (k === markerStartIndex) hangStart = x
    if (chain[k].name === 'Blockquote') {
      // Code blocks have a box of their own, so their quote's bar is drawn in the margin too.
      if (k === chain.length - 1 && !code) innerQuote = true
      else {
        if (k === calloutIndex) calloutBar = bars.length
        if (k === quoteIndex) quoteBar = bars.length
        bars.push(x)
        x += QUOTE_STEP
      }
    } else x += LIST_STEP
  }
  // Lines nested in a list inside a quote sit right of the quote's bar: its background continues
  // through the margin (a callout's takes precedence over plain quotes nested in it).
  const bgBar = callout ? calloutBar : quoteBar
  const bgFrom = bgBar >= 0 ? bars[bgBar] : -1
  let hanging = 0
  if (marker && hangStart >= 0 && !innerQuote) {
    hanging = x - hangStart
    marker.levels = Math.max(1, Math.round(hanging / LIST_STEP))
  }
  return {
    bars,
    margin: x,
    innerQuote,
    callout,
    calloutBar,
    calloutBody: calloutIndex >= 0 && calloutIndex === quoteIndex,
    bgFrom,
    hanging,
    prefixEnd: line.from + Math.min(off, text.length),
    marker,
    listDepth,
    quoteDepth,
    containerKey: chain.map((c) => c.from).join(','),
    lazy
  }
}

/** Inline style for a line (or a block widget standing in for lines) with the given layout. */
export function layoutStyle(layout: LineLayout, forWidget = false): string {
  const parts: string[] = []
  if (layout.margin) parts.push(`margin-left: calc(var(--mp-u) * ${layout.margin})`)
  if (layout.hanging && !forWidget) parts.push(`text-indent: calc(var(--mp-u) * ${-layout.hanging})`)
  if (layout.bars.length) {
    const color = (i: number): string => (i === layout.calloutBar ? 'var(--c)' : 'var(--quote-border)')
    parts.push(`--mp-bars-w: calc(var(--mp-u) * ${layout.margin})`)
    parts.push(`--mp-bars-img: ${layout.bars.map((_, i) => `linear-gradient(${color(i)}, ${color(i)})`).join(', ')}`)
    parts.push(`--mp-bars-pos: ${layout.bars.map((b) => `calc(var(--mp-u) * ${b}) 0`).join(', ')}`)
  }
  if (layout.bgFrom >= 0) parts.push(`--mp-bg-ext: calc(var(--mp-u) * ${layout.margin - layout.bgFrom})`)
  return parts.join('; ')
}

export function layoutClasses(layout: LineLayout): string {
  const cls = ['mp-nested']
  if (layout.bars.length) cls.push('mp-bars')
  if (layout.innerQuote) cls.push('mp-quote')
  if (layout.quoteDepth) cls.push('mp-in-quote')
  if (layout.callout) cls.push('mp-callout', `mp-callout-${layout.callout}`)
  if (layout.calloutBody) cls.push('mp-callout-body')
  if (layout.bgFrom >= 0) cls.push('mp-bg-ext')
  if (layout.marker) cls.push('mp-li-first')
  if (layout.listDepth) cls.push('mp-in-list')
  return cls.join(' ')
}

/** Content start of a line (after container prefixes), used for cursor placement. */
export function contentStart(state: EditorState, line: Line): number {
  return lineLayout(state, line)?.prefixEnd ?? line.from
}
