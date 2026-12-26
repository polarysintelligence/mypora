import { t } from '@shared/i18n'
import { EditorSelection, type ChangeSpec, type EditorState, type Line, type SelectionRange } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { selectAll } from '@codemirror/commands'
import { findNext, findPrevious, openSearchPanel, selectNextOccurrence } from '@codemirror/search'
import type { SyntaxNode } from '@lezer/common'
import type { MenuCommand } from '@shared/types'
import { containerChain, listItemContentCol, countCol } from './livePreview/layout'
import { docContextField } from './livePreview/shared'
import { runTableCommand } from './livePreview/tables'
import { isCodeLike, leafBlockAt, lineInfo, type LineInfo } from './keymap'

/*
 * Formatting and insertion commands (menu items, shortcuts, context menu). They edit the Markdown source
 * directly, so they work the same in live preview and source mode.
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Lines touched by a range (a range ending at the start of a line doesn't include that line). */
function linesOf(state: EditorState, range: { from: number; to: number }): Line[] {
  const doc = state.doc
  const first = doc.lineAt(range.from)
  let last = doc.lineAt(range.to)
  if (range.to > range.from && last.from === range.to && last.number > first.number) last = doc.line(last.number - 1)
  const out: Line[] = []
  for (let i = first.number; i <= last.number; i++) out.push(doc.line(i))
  return out
}

function selectedLines(state: EditorState): Line[] {
  const seen = new Set<number>()
  const out: Line[] = []
  for (const r of state.selection.ranges) {
    for (const l of linesOf(state, r)) {
      if (seen.has(l.number)) continue
      seen.add(l.number)
      out.push(l)
    }
  }
  return out.sort((a, b) => a.number - b.number)
}

/** First and last line of the leaf blocks touched by the main selection. */
function blockLines(state: EditorState): { first: Line; last: Line } {
  const doc = state.doc
  const sel = state.selection.main
  const lines = linesOf(state, sel)
  let first = lines[0]
  let last = lines[lines.length - 1]
  const a = leafBlockAt(state, first.from, lineInfo(state, first))
  if (a && a.name === 'Paragraph') first = doc.lineAt(a.from)
  const lastInfo = lineInfo(state, last)
  const b = leafBlockAt(state, lastInfo.start, lastInfo)
  if (b && b.name === 'Paragraph') last = doc.lineAt(b.to)
  return { first, last }
}

function inCode(state: EditorState, pos: number): boolean {
  const info = lineInfo(state, state.doc.lineAt(pos))
  return isCodeLike(leafBlockAt(state, pos, info)?.name)
}

function isBlankInfo(info: LineInfo): boolean {
  return !info.content.trim()
}

/**
 * Inserts a block (given without container prefixes) at the cursor: it replaces the current line when that is
 * blank, or goes after the current block. Blank lines keep it apart from neighbouring text.
 * `cursor` is [line index, column] inside the block.
 */
export function insertBlock(view: EditorView, lines: string[], cursor: [number, number]): boolean {
  const { state } = view
  const doc = state.doc
  const head = state.selection.main.head
  const line = doc.lineAt(head)
  const info = lineInfo(state, line)
  let from: number
  let to: number
  let before = ''
  let anchorLine: LineInfo
  if (isBlankInfo(info)) {
    from = info.start
    to = line.to
    anchorLine = info
    const prev = line.number > 1 ? lineInfo(state, doc.line(line.number - 1)) : null
    if (prev && !isBlankInfo(prev)) before = '\n' + info.cont
  } else {
    const leaf = leafBlockAt(state, head, info)
    const end = leaf ? doc.lineAt(leaf.to) : line
    anchorLine = lineInfo(state, end)
    from = to = end.to
    before = '\n' + anchorLine.blank + '\n' + anchorLine.cont
  }
  const cont = anchorLine.cont
  const endLine = doc.lineAt(to)
  const next = endLine.number < doc.lines ? lineInfo(state, doc.line(endLine.number + 1)) : null
  const after = next && !isBlankInfo(next) ? '\n' + anchorLine.blank : ''
  const body = lines.join('\n' + cont)
  let offset = before.length
  for (let i = 0; i < cursor[0]; i++) offset += lines[i].length + 1 + cont.length
  offset += cursor[1]
  view.dispatch({
    changes: { from, to, insert: before + body + after },
    selection: { anchor: from + offset },
    scrollIntoView: true,
    userEvent: 'input'
  })
  view.focus()
  return true
}

// ---------------------------------------------------------------------------
// Inline formatting
// ---------------------------------------------------------------------------

interface InlineFormat {
  node: string | null
  markNode: string
  open: string
  close: string
}

const INLINE: Record<string, InlineFormat> = {
  bold: { node: 'StrongEmphasis', markNode: 'EmphasisMark', open: '**', close: '**' },
  italic: { node: 'Emphasis', markNode: 'EmphasisMark', open: '*', close: '*' },
  'inline-code': { node: 'InlineCode', markNode: 'CodeMark', open: '`', close: '`' },
  strike: { node: 'Strikethrough', markNode: 'StrikethroughMark', open: '~~', close: '~~' },
  highlight: { node: 'Highlight', markNode: 'HighlightMark', open: '==', close: '==' },
  superscript: { node: 'Superscript', markNode: 'SuperscriptMark', open: '^', close: '^' },
  subscript: { node: 'Subscript', markNode: 'SubscriptMark', open: '~', close: '~' },
  'inline-math': { node: 'InlineMath', markNode: 'InlineMathMark', open: '$', close: '$' },
  underline: { node: null, markNode: '', open: '<u>', close: '</u>' }
}

/** The innermost `name` node around the range (strictly around it for a cursor). */
function enclosingNode(state: EditorState, from: number, to: number, name: string): SyntaxNode | null {
  const tree = syntaxTree(state)
  const sides: (-1 | 1)[] = from === to ? [1, -1] : [1]
  for (const side of sides) {
    for (let n: SyntaxNode | null = tree.resolveInner(from, side); n; n = n.parent) {
      if (n.name !== name) continue
      if (from === to ? n.from < from && n.to > to : n.from <= from && n.to >= to) return n
    }
  }
  return null
}

function nodeMarks(node: SyntaxNode, markNode: string): Change[] {
  const out: Change[] = []
  const first = node.firstChild
  const last = node.lastChild
  if (first && first.name === markNode && first.from === node.from) out.push({ from: first.from, to: first.to })
  if (last && last !== first && last.name === markNode && last.to === node.to) out.push({ from: last.from, to: last.to })
  return out
}

interface Change {
  from: number
  to?: number
  insert?: string
}

/** `<u>…</u>` around (or included in) the range, on the same line. */
function enclosingTag(state: EditorState, from: number, to: number, open: string, close: string): Change[] | null {
  const line = state.doc.lineAt(from)
  if (to > line.to) return null
  const text = line.text
  const a = from - line.from
  const b = to - line.from
  const selected = text.slice(a, b)
  if (selected.length >= open.length + close.length && selected.startsWith(open) && selected.endsWith(close)) {
    return [
      { from, to: from + open.length },
      { from: to - close.length, to }
    ]
  }
  if (a < open.length) return null
  const openAt = text.lastIndexOf(open, a - open.length)
  const closeAt = text.indexOf(close, b)
  if (openAt < 0 || closeAt < 0) return null
  // The pair must not be closed/reopened in between.
  if (text.slice(openAt + open.length, a).includes(close) || text.slice(b, closeAt).includes(open)) return null
  return [
    { from: line.from + openAt, to: line.from + openAt + open.length },
    { from: line.from + closeAt, to: line.from + closeAt + close.length }
  ]
}

function toggleInlineRange(state: EditorState, range: SelectionRange, f: InlineFormat): { changes: ChangeSpec; range: SelectionRange } {
  const { from, to } = range
  if (inCode(state, from)) return { changes: [], range }
  const existing = f.node
    ? (() => {
        const n = enclosingNode(state, from, to, f.node)
        return n ? nodeMarks(n, f.markNode) : null
      })()
    : enclosingTag(state, from, to, f.open, f.close)
  if (existing && existing.length) {
    const set = state.changes(existing)
    return { changes: set, range: EditorSelection.range(set.mapPos(range.anchor, range.anchor > range.head ? 1 : -1), set.mapPos(range.head, range.anchor > range.head ? -1 : 1)) }
  }
  if (range.empty) {
    const word = state.wordAt(from)
    if (word) {
      const changes = [
        { from: word.from, insert: f.open },
        { from: word.to, insert: f.close }
      ]
      return { changes, range: EditorSelection.cursor(from + f.open.length) }
    }
    return { changes: { from, insert: f.open + f.close }, range: EditorSelection.cursor(from + f.open.length) }
  }
  // Wrap each line's part of the selection separately (emphasis can't cross block boundaries).
  const changes: Change[] = []
  // Drop the same formatting inside the selection so it doesn't nest.
  if (f.node) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        if (n.name === f.node && n.from >= from && n.to <= to) changes.push(...nodeMarks(n.node, f.markNode))
      }
    })
  }
  let startAt = -1
  let endAt = -1
  for (const l of linesOf(state, range)) {
    const info = lineInfo(state, l)
    let a = Math.max(from, info.start)
    let b = Math.min(to, l.to)
    while (a < b && /\s/.test(state.sliceDoc(a, a + 1))) a++
    while (b > a && /\s/.test(state.sliceDoc(b - 1, b))) b--
    if (a >= b) continue
    changes.push({ from: a, insert: f.open }, { from: b, insert: f.close })
    if (startAt < 0) startAt = a
    endAt = b
  }
  if (startAt < 0) return { changes: [], range }
  const set = state.changes(changes.sort((x, y) => x.from - y.from || (x.to ?? x.from) - (y.to ?? y.from)))
  const inner = EditorSelection.range(set.mapPos(startAt, 1), set.mapPos(endAt, -1))
  return { changes: set, range: range.anchor > range.head ? EditorSelection.range(inner.head, inner.anchor) : inner }
}

export function toggleInline(view: EditorView, format: keyof typeof INLINE): boolean {
  const f = INLINE[format]
  if (!f || view.state.readOnly) return false
  const { state } = view
  view.dispatch(
    state.changeByRange((r) => toggleInlineRange(state, r, f)),
    { scrollIntoView: true, userEvent: 'input.format' }
  )
  view.focus()
  return true
}

const CLEARABLE_NODES: Record<string, string> = {
  StrongEmphasis: 'EmphasisMark',
  Emphasis: 'EmphasisMark',
  Strikethrough: 'StrikethroughMark',
  Highlight: 'HighlightMark',
  Superscript: 'SuperscriptMark',
  Subscript: 'SubscriptMark',
  InlineCode: 'CodeMark'
}
const CLEARABLE_TAGS = /^<\/?(u|b|i|em|strong|s|del|strike|mark|sup|sub|span|font|ins|small|big)\b[^>]*>$/i

/** Removes inline formatting (emphasis, strike, highlight, code, formatting HTML tags) in the selection. */
export function clearFormat(view: EditorView): boolean {
  const { state } = view
  if (state.readOnly) return false
  view.dispatch(
    state.changeByRange((range) => {
      let { from, to } = range
      if (range.empty) {
        const line = state.doc.lineAt(from)
        from = lineInfo(state, line).start
        to = line.to
      }
      const changes: Change[] = []
      syntaxTree(state).iterate({
        from,
        to,
        enter: (n) => {
          if (n.to <= from || n.from >= to) return
          const mark = CLEARABLE_NODES[n.name]
          if (mark) changes.push(...nodeMarks(n.node, mark))
          else if (n.name === 'HTMLTag' && n.from >= from && n.to <= to && CLEARABLE_TAGS.test(state.sliceDoc(n.from, n.to))) changes.push({ from: n.from, to: n.to })
          else if (isCodeLike(n.name)) return false
          return undefined
        }
      })
      const set = state.changes(changes.sort((x, y) => x.from - y.from))
      return { changes: set, range: EditorSelection.range(set.mapPos(range.anchor, -1), set.mapPos(range.head, 1)) }
    }),
    { userEvent: 'input.format' }
  )
  return true
}

function sortChanges(changes: Change[]): Change[] {
  return changes.sort((a, b) => a.from - b.from || (a.to ?? a.from) - (b.to ?? b.from))
}

/** Applies source-coordinate changes, mapping the selection along (cursor stays after inserted markup). */
function applyChanges(view: EditorView, changes: Change[], userEvent = 'input.format'): boolean {
  if (!changes.length) return false
  const set = view.state.changes(sortChanges(changes))
  view.dispatch({ changes: set, selection: view.state.selection.map(set, 1), scrollIntoView: true, userEvent })
  view.focus()
  return true
}

// ---------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------

interface HeadingAt {
  key: number
  level: number
  /** Markup to replace (the `#` run and its spacing; empty for paragraphs). */
  from: number
  to: number
  /** Removed when the line becomes a paragraph (closing `#`s). */
  closing: Change | null
  /** Removed whenever the markup changes (setext underline). */
  underline: Change | null
}

function headingAt(state: EditorState, line: Line): HeadingAt | null {
  const doc = state.doc
  const info = lineInfo(state, line)
  const leaf = leafBlockAt(state, info.start, info)
  if (!leaf) return isBlankInfo(info) ? { key: line.from, level: 0, from: info.start, to: info.start, closing: null, underline: null } : null
  if (leaf.name.startsWith('ATXHeading')) {
    const mark = leaf.firstChild
    if (!mark || mark.name !== 'HeaderMark') return null
    let to = mark.to
    while (to < line.to && /[ \t]/.test(doc.sliceString(to, to + 1))) to++
    let closing: Change | null = null
    const end = leaf.lastChild
    if (end && end !== mark && end.name === 'HeaderMark') {
      let from = end.from
      while (from > to && /[ \t]/.test(doc.sliceString(from - 1, from))) from--
      closing = { from, to: end.to }
    }
    return { key: leaf.from, level: +leaf.name.slice('ATXHeading'.length), from: mark.from, to, closing, underline: null }
  }
  if (leaf.name.startsWith('SetextHeading')) {
    const mark = leaf.getChild('HeaderMark')
    if (!mark) return null
    const underline = doc.lineAt(mark.from)
    if (underline.number < 2) return null
    const textLine = doc.line(underline.number - 1)
    const start = lineInfo(state, textLine).start
    return { key: leaf.from, level: leaf.name.endsWith('1') ? 1 : 2, from: start, to: start, closing: null, underline: { from: textLine.to, to: underline.to } }
  }
  if (leaf.name === 'Paragraph') return { key: line.from, level: 0, from: info.start, to: info.start, closing: null, underline: null }
  return null
}

/** Sets the heading level of the selected lines: a number (0 = paragraph; same level again toggles off), or up/down. */
export function setHeading(view: EditorView, level: number | 'up' | 'down'): boolean {
  const { state } = view
  if (state.readOnly) return false
  const changes: Change[] = []
  const seen = new Set<number>()
  const lines = selectedLines(state)
  for (const line of lines) {
    // An empty line becomes an (empty) heading only when it is the sole target.
    if (lines.length > 1 && !line.text.trim()) continue
    const h = headingAt(state, line)
    if (!h || seen.has(h.key)) continue
    seen.add(h.key)
    let next: number
    if (level === 'up') next = h.level === 0 ? 6 : Math.max(1, h.level - 1)
    else if (level === 'down') next = h.level === 0 || h.level === 6 ? 0 : h.level + 1
    else next = level !== 0 && level === h.level && !h.underline ? 0 : level
    if (next === h.level && !h.underline) continue
    changes.push({ from: h.from, to: h.to, insert: next ? '#'.repeat(next) + ' ' : '' })
    if (h.underline) changes.push(h.underline)
    if (!next && h.closing) changes.push(h.closing)
  }
  if (!changes.length) return true
  return applyChanges(view, changes)
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export type ListKind = 'bullet' | 'ordered' | 'task'

interface ItemMarkup {
  markFrom: number
  /** Content start, after the marker and its spacing. */
  contentFrom: number
  /** After the task box `[ ] ` (= contentFrom when there is none). */
  taskTo: number
  task: boolean
  /** Columns from the marker to the content. */
  width: number
  /** Offset of the marker within its line. */
  offset: number
}

function itemMarkup(state: EditorState, item: SyntaxNode): ItemMarkup | null {
  const mark = item.firstChild
  const cc = listItemContentCol(state, item)
  if (!mark || mark.name !== 'ListMark' || !cc) return null
  const line = state.doc.lineAt(mark.from)
  const text = line.text
  const markCol = countCol(text, mark.from - line.from)
  let i = mark.to - line.from
  while (i < text.length && (text[i] === ' ' || text[i] === '\t') && countCol(text, i) < cc.col) i++
  const task = /^\[[ xX]\](?:[ \t]+|$)/.exec(text.slice(i))
  return {
    markFrom: mark.from,
    contentFrom: line.from + i,
    taskTo: line.from + i + (task ? task[0].length : 0),
    task: !!task,
    width: cc.col - markCol,
    offset: mark.from - line.from
  }
}

function listItems(list: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = []
  for (let n = list.firstChild; n; n = n.nextSibling) if (n.name === 'ListItem') out.push(n)
  return out
}

function listKindOf(state: EditorState, list: SyntaxNode): ListKind {
  if (list.name === 'OrderedList') return 'ordered'
  const first = listItems(list)[0]
  return first && itemMarkup(state, first)?.task ? 'task' : 'bullet'
}

/** Shifts the indentation of an item's continuation lines by `delta` columns. */
function shiftItemBody(state: EditorState, item: SyntaxNode, offset: number, delta: number, changes: Change[]): void {
  if (!delta) return
  const doc = state.doc
  const first = doc.lineAt(item.from).number
  const last = doc.lineAt(item.to).number
  for (let i = first + 1; i <= last; i++) {
    const l = doc.line(i)
    if (!/[^\s>]/.test(l.text)) continue
    const lead = /^[ \t>]*/.exec(l.text)![0].length
    const p = Math.min(offset, lead)
    if (delta > 0) {
      changes.push({ from: l.from + p, insert: ' '.repeat(delta) })
      continue
    }
    // Remove whitespace after the outer prefix, up to -delta columns.
    let q = p
    let cols = 0
    while (q < l.text.length && cols < -delta && (l.text[q] === ' ' || l.text[q] === '\t')) {
      cols += l.text[q] === '\t' ? 4 : 1
      q++
    }
    if (q > p) changes.push({ from: l.from + p, to: l.from + q })
  }
}

function convertList(state: EditorState, list: SyntaxNode, kind: ListKind): Change[] {
  const changes: Change[] = []
  const items = listItems(list)
  const firstMark = items[0]?.firstChild
  const bullet = list.name === 'BulletList' && firstMark ? state.sliceDoc(firstMark.from, firstMark.to) : '-'
  items.forEach((item, k) => {
    const m = itemMarkup(state, item)
    if (!m) return
    const marker = kind === 'ordered' ? `${k + 1}.` : bullet
    let insert = marker + ' '
    let to = m.contentFrom
    if (kind === 'task' && !m.task) insert += '[ ] '
    if (kind !== 'task' && m.task) to = m.taskTo
    changes.push({ from: m.markFrom, to, insert })
    shiftItemBody(state, item, m.offset, marker.length + 1 - m.width, changes)
  })
  return changes
}

function removeList(state: EditorState, list: SyntaxNode): Change[] {
  const doc = state.doc
  const changes: Change[] = []
  for (const item of listItems(list)) {
    const m = itemMarkup(state, item)
    if (!m) continue
    changes.push({ from: m.markFrom, to: m.taskTo })
    shiftItemBody(state, item, m.offset, -m.width, changes)
    // Items become separate paragraphs.
    const line = doc.lineAt(item.from)
    if (line.number > 1 && /[^\s>]/.test(doc.line(line.number - 1).text)) {
      const outer = line.text.slice(0, m.offset).replace(/[^>\s]/g, ' ').trimEnd()
      changes.push({ from: line.from, insert: outer + '\n' })
    }
  }
  return changes
}

function createList(state: EditorState, kind: ListKind): Change[] {
  const doc = state.doc
  const { first, last } = blockLines(state)
  const changes: Change[] = []
  let n = 1
  for (let i = first.number; i <= last.number; i++) {
    const line = doc.line(i)
    const info = lineInfo(state, line)
    if (isBlankInfo(info)) {
      // Selected paragraphs become one tight list.
      if (i > first.number && i < last.number) changes.push({ from: line.from - 1, to: line.to })
      continue
    }
    const leaf = leafBlockAt(state, info.start, info)
    if (leaf && leaf.name !== 'Paragraph' && !leaf.name.startsWith('ATXHeading')) continue
    if (info.layout?.listDepth) continue
    changes.push({ from: info.start, insert: kind === 'ordered' ? `${n++}. ` : kind === 'task' ? '- [ ] ' : '- ' })
  }
  if (!changes.length && first.number === last.number) {
    changes.push({ from: lineInfo(state, first).start, insert: kind === 'ordered' ? '1. ' : kind === 'task' ? '- [ ] ' : '- ' })
  }
  return changes
}

/** Toggles a list type: removes the list when it already has this type, converts it otherwise, or creates one. */
export function toggleList(view: EditorView, kind: ListKind): boolean {
  const { state } = view
  if (state.readOnly) return false
  const line = state.doc.lineAt(state.selection.main.from)
  const chain = containerChain(state, line)
  const inner = chain[chain.length - 1]
  let changes: Change[]
  if (inner?.name === 'ListItem' && inner.parent) {
    const list = inner.parent
    changes = listKindOf(state, list) === kind ? removeList(state, list) : convertList(state, list, kind)
  } else {
    if (inCode(state, state.selection.main.from)) return false
    changes = createList(state, kind)
  }
  return applyChanges(view, changes) || true
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export function toggleQuote(view: EditorView): boolean {
  const { state } = view
  if (state.readOnly) return false
  const doc = state.doc
  const line = doc.lineAt(state.selection.main.from)
  const chain = containerChain(state, line)
  const quote = chain.find((c) => c.name === 'Blockquote')
  const changes: Change[] = []
  if (quote) {
    for (let i = doc.lineAt(quote.from).number, end = doc.lineAt(quote.to).number; i <= end; i++) {
      const l = doc.line(i)
      const info = lineInfo(state, l)
      const gt = info.prefix.indexOf('>')
      if (gt < 0) continue
      const end2 = l.text[gt + 1] === ' ' ? gt + 2 : gt + 1
      changes.push({ from: l.from + gt, to: l.from + end2 })
    }
  } else {
    if (inCode(state, state.selection.main.from) && !state.selection.main.empty) return false
    let { first, last } = blockLines(state)
    // A list is quoted as a whole.
    const list = chain[0]?.name === 'ListItem' ? chain[0].parent : null
    if (list) {
      if (list.from < first.from) first = doc.lineAt(list.from)
      if (list.to > last.to) last = doc.lineAt(list.to)
    }
    const leaf = leafBlockAt(state, lineInfo(state, first).start, lineInfo(state, first))
    if (leaf && isCodeLike(leaf.name)) {
      first = doc.lineAt(leaf.from)
      last = doc.lineAt(Math.max(leaf.to, last.from))
    }
    for (let i = first.number; i <= last.number; i++) {
      const l = doc.line(i)
      changes.push({ from: l.from, insert: l.text.trim() ? '> ' : '>' })
    }
  }
  return applyChanges(view, changes) || true
}

/** Code (```) or math ($$) block: wraps the selection/paragraph, inserts an empty block, or removes the fences. */
export function toggleFencedBlock(view: EditorView, fence: '```' | '$$'): boolean {
  const { state } = view
  if (state.readOnly) return false
  const doc = state.doc
  const sel = state.selection.main
  const line = doc.lineAt(sel.head)
  const info = lineInfo(state, line)
  const leaf = leafBlockAt(state, sel.head, info)
  const nodeName = fence === '$$' ? 'BlockMath' : 'FencedCode'
  if (leaf?.name === nodeName && sel.empty) {
    const first = doc.lineAt(leaf.from)
    const last = doc.lineAt(leaf.to)
    if (first.number === last.number) return false
    const marks = leaf.getChildren(nodeName === 'FencedCode' ? 'CodeMark' : 'BlockMathMark')
    const closed = marks.length >= 2 && doc.lineAt(marks[marks.length - 1].from).number === last.number
    const fi = lineInfo(state, first)
    const second = lineInfo(state, doc.line(first.number + 1))
    const changes: Change[] = [fi.layout?.marker ? { from: fi.start, to: second.start } : { from: first.from, to: second.line.from }]
    if (closed) changes.push({ from: doc.line(last.number - 1).to, to: last.to })
    return applyChanges(view, changes, 'input')
  }
  if (leaf && isCodeLike(leaf.name)) return false
  if (sel.empty && isBlankInfo(info)) return insertBlock(view, [fence, '', fence], fence === '```' ? [0, 3] : [1, 0])
  let firstLine: Line
  let lastLine: Line
  if (sel.empty) {
    ;({ first: firstLine, last: lastLine } = blockLines(state))
  } else {
    const lines = linesOf(state, sel)
    firstLine = lines[0]
    lastLine = lines[lines.length - 1]
  }
  const fi = lineInfo(state, firstLine)
  const li = lineInfo(state, lastLine)
  const open = fence + '\n' + fi.cont
  view.dispatch({
    changes: [
      { from: fi.start, insert: open },
      { from: lastLine.to, insert: '\n' + li.cont + fence }
    ],
    selection: { anchor: fi.start + fence.length },
    scrollIntoView: true,
    userEvent: 'input'
  })
  view.focus()
  return true
}

export function insertCallout(view: EditorView, type: string): boolean {
  const { state } = view
  if (state.readOnly) return false
  const doc = state.doc
  const T = type.toUpperCase()
  const head = state.selection.main.head
  const line = doc.lineAt(head)
  const chain = containerChain(state, line)
  let quote: SyntaxNode | null = null
  for (let i = chain.length - 1; i >= 0 && !quote; i--) if (chain[i].name === 'Blockquote') quote = chain[i]
  if (quote) {
    const first = doc.lineAt(quote.from)
    let pos = quote.from + 1
    if (doc.sliceString(pos, pos + 1) === ' ') pos++
    const m = /^\[!([A-Za-z]+)\]/.exec(doc.sliceString(pos, first.to))
    if (m) return applyChanges(view, [{ from: pos + 2, to: pos + 2 + m[1].length, insert: T }])
    const cont = doc.sliceString(first.from, pos).replace(/[^>\s]/g, ' ')
    return applyChanges(view, [{ from: pos, insert: `[!${T}]\n` + cont }])
  }
  if (inCode(state, head)) return false
  const info = lineInfo(state, line)
  if (isBlankInfo(info)) return insertBlock(view, [`> [!${T}]`, '> '], [1, 2])
  const { first, last } = blockLines(state)
  const changes: Change[] = [{ from: first.from, insert: `> [!${T}]\n` }]
  for (let i = first.number; i <= last.number; i++) {
    const l = doc.line(i)
    changes.push({ from: l.from, insert: l.text.trim() ? '> ' : '>' })
  }
  return applyChanges(view, changes)
}

/** Starter diagrams, in the interface language. */
function diagramTemplate(kind: string): [lang: string, body: string[]] | null {
  switch (kind) {
    case 'flowchart':
      return ['mermaid', ['flowchart TD', `    A[${t('Start')}] --> B{${t('Is it ready?')}}`, `    B -->|${t('Yes')}| C[${t('Publish')}]`, `    B -->|${t('No')}| D[${t('Revise')}]`, '    D --> B']]
    case 'sequence':
      return ['mermaid', ['sequenceDiagram', '    participant A as Alice', '    participant B as Bob', `    A->>B: ${t('Hello Bob, how are you?')}`, `    B-->>A: ${t('Great, thanks!')}`]]
    case 'gantt':
      return [
        'mermaid',
        ['gantt', `    title ${t('Project plan')}`, '    dateFormat YYYY-MM-DD', `    section ${t('Design')}`, `    ${t('Research')} :a1, 2025-01-06, 10d`, `    ${t('Mockups')} :after a1, 7d`, `    section ${t('Build')}`, `    ${t('Implementation')} :2025-01-27, 20d`]
      ]
    case 'class':
      return ['mermaid', ['classDiagram', '    class Animal {', '        +String name', '        +eat()', '    }', '    class Dog {', '        +bark()', '    }', '    Animal <|-- Dog']]
    case 'state':
      return ['mermaid', ['stateDiagram-v2', '    [*] --> Idle', '    Idle --> Running : start', '    Running --> Idle : stop', '    Running --> [*] : finish']]
    case 'pie':
      return ['mermaid', [`pie title ${t('Favourite pets')}`, `    "${t('Dogs')}" : 45`, `    "${t('Cats')}" : 35`, `    "${t('Fish')}" : 20`]]
    case 'mindmap':
      return ['mermaid', ['mindmap', `  root((${t('Main idea')}))`, `    ${t('First topic')}`, `      ${t('Detail')}`, `      ${t('Example')}`, `    ${t('Second topic')}`, `      ${t('Question')}`]]
    case 'graphviz':
      return ['dot', ['digraph G {', '  rankdir=LR;', '  node [shape=box, style=rounded];', '  Write -> Preview -> Export;', '}']]
    default:
      return null
  }
}

export function insertDiagram(view: EditorView, kind: string): boolean {
  const d = diagramTemplate(kind)
  if (!d || view.state.readOnly) return false
  const [lang, body] = d
  const lines = ['```' + lang, ...body, '```']
  return insertBlock(view, lines, [body.length, body[body.length - 1].length])
}

export function insertFootnote(view: EditorView): boolean {
  const { state } = view
  if (state.readOnly) return false
  const doc = state.doc
  const text = doc.toString()
  let max = 0
  for (const m of text.matchAll(/\[\^(\d+)\]/g)) max = Math.max(max, +m[1])
  const label = `[^${max + 1}]`
  const at = state.selection.main.to
  const last = doc.line(doc.lines)
  const prev = doc.lines > 1 ? doc.line(doc.lines - 1) : null
  let sep: string
  if (last.text.trim()) sep = /^\[\^[^\]]+\]:/.test(last.text) ? '\n' : '\n\n'
  else sep = prev && prev.text.trim() ? '\n' : ''
  const def = sep + label + ': '
  view.dispatch({
    changes: [
      { from: at, insert: label },
      { from: doc.length, insert: def }
    ],
    selection: { anchor: doc.length + label.length + def.length },
    scrollIntoView: true,
    userEvent: 'input'
  })
  view.focus()
  return true
}

export function insertFrontMatter(view: EditorView): boolean {
  const { state } = view
  const doc = state.doc
  const top = syntaxTree(state).topNode.firstChild
  if (top?.name === 'FrontMatter') {
    const line = doc.line(Math.min(2, doc.lines))
    view.dispatch({ selection: { anchor: line.to }, scrollIntoView: true })
    view.focus()
    return true
  }
  if (state.readOnly) return false
  const insert = '---\ntitle: \n---\n' + (doc.line(1).text.trim() ? '\n' : '')
  view.dispatch({ changes: { from: 0, insert }, selection: { anchor: '---\ntitle: '.length }, scrollIntoView: true, userEvent: 'input' })
  view.focus()
  return true
}

// ---------------------------------------------------------------------------
// Links and images
// ---------------------------------------------------------------------------

const URL_RE = /^(?:https?:\/\/|mailto:|www\.)\S+$/i

async function clipboardUrl(): Promise<string> {
  try {
    const clip = await window.mypora?.readClipboard()
    const t = clip?.text.trim() ?? ''
    return URL_RE.test(t) ? t : ''
  } catch {
    return ''
  }
}

/** Cmd-K: removes the link under the cursor, or wraps the selection/word in a link (using a URL from the clipboard). */
export async function insertLink(view: EditorView, image = false): Promise<boolean> {
  if (view.state.readOnly) return false
  const s0 = view.state.selection.main
  if (!image) {
    const link = enclosingNode(view.state, s0.from, s0.to, 'Link')
    const marks = link?.getChildren('LinkMark') ?? []
    if (link && marks.length >= 2 && view.state.sliceDoc(marks[0].from, marks[0].to) === '[') {
      const text = view.state.sliceDoc(marks[0].to, marks[1].from)
      view.dispatch({ changes: { from: link.from, to: link.to, insert: text }, selection: { anchor: link.from, head: link.from + text.length }, userEvent: 'input.format' })
      view.focus()
      return true
    }
  }
  const url = await clipboardUrl()
  const state = view.state
  const r = state.selection.main
  let { from, to } = r
  if (r.empty && !image) {
    const w = state.wordAt(r.head)
    if (w) ({ from, to } = w)
  }
  const text = state.sliceDoc(from, to).replace(/\n+/g, ' ')
  const open = image ? '![' : '['
  const insert = `${open}${text}](${url})`
  let cursor: number
  if (!text) cursor = from + open.length
  else if (!url) cursor = from + open.length + text.length + 2
  else cursor = from + insert.length
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: cursor }, scrollIntoView: true, userEvent: 'input.format' })
  view.focus()
  return true
}

export interface LinkTarget {
  from: number
  to: number
  text: string
  url: string
  /** The cursor is in a link already. */
  existing: boolean
}

/** What the link dialog edits: the link at the cursor, or the selection/word to turn into one. */
export async function linkTarget(view: EditorView): Promise<LinkTarget> {
  const state = view.state
  const { from, to, empty, head } = state.selection.main
  const link = enclosingNode(state, from, to, 'Link')
  const marks = link?.getChildren('LinkMark') ?? []
  const urlNode = link?.getChild('URL')
  if (link && urlNode && marks.length >= 2) {
    const url = state.sliceDoc(urlNode.from, urlNode.to).replace(/^<(.*)>$/, '$1')
    return { from: link.from, to: link.to, text: state.sliceDoc(marks[0].to, marks[1].from), url, existing: true }
  }
  const range = empty ? (state.wordAt(head) ?? { from, to }) : { from, to }
  const text = state.sliceDoc(range.from, range.to).replace(/\n+/g, ' ')
  // A selected address becomes the link's target as well as its text.
  const url = URL_RE.test(text.trim()) ? text.trim() : await clipboardUrl()
  return { from: range.from, to: range.to, text, url, existing: false }
}

/** Completes an address typed by hand (`example.com`, `ana@example.com`) and escapes it for Markdown. */
export function normalizeLinkUrl(input: string): string {
  let url = input.trim()
  if (/^[^\s@/:]+@[^\s@/]+\.[a-z]{2,}$/i.test(url)) url = `mailto:${url}`
  else if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#:]\S*)?$/i.test(url) && !/\.(?:md|markdown|txt|pdf|png|jpe?g|gif|svg|webp|docx?|html?)$/i.test(url)) url = `https://${url}`
  return url.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/</g, '%3C').replace(/>/g, '%3E')
}

/** Writes the link dialog's answer into the document. */
export function applyLink(view: EditorView, target: LinkTarget, answer: { text: string; url: string } | 'remove'): void {
  const { from, to } = target
  let insert: string
  if (answer === 'remove') insert = target.text
  else {
    // Text taken from the document may hold formatting; text typed in the dialog is literal.
    const text = answer.text === target.text.trim() ? target.text : answer.text.replace(/[[\]\\]/g, '\\$&')
    const url = answer.url === target.url && target.existing ? target.url : normalizeLinkUrl(answer.url)
    insert = `[${text || answer.url}](${/\s/.test(url) ? `<${url}>` : url})`
  }
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input.format' })
  view.focus()
}

function baseName(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p
}

/** Inserts images picked from disk (copied next to the document per the image folder setting). */
export async function insertLocalImages(view: EditorView): Promise<boolean> {
  const api = window.mypora
  if (!api || view.state.readOnly) return false
  const paths = await api.pickImages()
  if (!paths.length) return false
  const docPath = view.state.field(docContextField).docPath
  const parts: string[] = []
  for (const p of paths) {
    try {
      const res = await api.saveImage({ docPath, fileName: baseName(p), sourcePath: p })
      parts.push(`![${baseName(p).replace(/\.[^.]+$/, '').replace(/[[\]]/g, '')}](${res.markdownPath})`)
    } catch (err) {
      await api.showMessageBox({ type: 'error', message: t('Could not insert “{0}”', baseName(p)), detail: String((err as Error)?.message ?? err) })
    }
  }
  if (!parts.length) return false
  const state = view.state
  const info = lineInfo(state, state.doc.lineAt(state.selection.main.head))
  view.dispatch(state.replaceSelection(parts.join('\n' + info.cont)), { scrollIntoView: true, userEvent: 'input' })
  view.focus()
  return true
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

/** Selects the current line's content; repeated, extends by a line. */
export function selectLine(view: EditorView): boolean {
  const { state } = view
  const sel = state.selection.main
  const doc = state.doc
  const first = doc.lineAt(sel.from)
  const start = lineInfo(state, first).start
  let endLine = doc.lineAt(sel.to)
  if (sel.from === start && sel.to === endLine.to && !sel.empty && endLine.number < doc.lines) endLine = doc.line(endLine.number + 1)
  view.dispatch({ selection: { anchor: Math.min(start, sel.from), head: endLine.to }, scrollIntoView: true, userEvent: 'select' })
  return true
}

/** Selects the word at the cursor; with a selection, adds the next occurrence. */
export function selectWord(view: EditorView): boolean {
  const { state } = view
  const sel = state.selection.main
  if (!sel.empty) return selectNextOccurrence(view)
  const w = state.wordAt(sel.head)
  if (!w) return false
  view.dispatch({ selection: { anchor: w.from, head: w.to }, userEvent: 'select' })
  return true
}

/** Select all: inside a code or math block, first selects just its content. */
export function smartSelectAll(view: EditorView): boolean {
  const { state } = view
  const sel = state.selection.main
  const doc = state.doc
  const info = lineInfo(state, doc.lineAt(sel.head))
  const leaf = leafBlockAt(state, sel.head, info)
  if (leaf && (leaf.name === 'FencedCode' || leaf.name === 'BlockMath')) {
    const first = doc.lineAt(leaf.from)
    const last = doc.lineAt(leaf.to)
    if (last.number - first.number >= 2) {
      const from = lineInfo(state, doc.line(first.number + 1)).start
      const to = doc.line(last.number - 1).to
      if (sel.from !== from || sel.to !== to) {
        view.dispatch({ selection: { anchor: from, head: to }, userEvent: 'select' })
        return true
      }
    }
  }
  return selectAll(view)
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/** Runs an editing menu command. Returns false for commands the editor doesn't handle. */
export function runEditorCommand(view: EditorView, command: MenuCommand): boolean {
  const heading = /^heading-([1-6])$/.exec(command)
  if (heading) return setHeading(view, +heading[1])
  if (command.startsWith('table-')) return runTableCommand(view, command)
  if (command.startsWith('callout-')) return insertCallout(view, command.slice('callout-'.length))
  if (command.startsWith('diagram-')) return insertDiagram(view, command.slice('diagram-'.length))
  switch (command) {
    case 'paragraph':
      return setHeading(view, 0)
    case 'heading-up':
      return setHeading(view, 'up')
    case 'heading-down':
      return setHeading(view, 'down')
    case 'bold':
    case 'italic':
    case 'underline':
    case 'inline-code':
    case 'strike':
    case 'highlight':
    case 'superscript':
    case 'subscript':
    case 'inline-math':
      return toggleInline(view, command)
    case 'clear-format':
      return clearFormat(view)
    case 'code-block':
      return toggleFencedBlock(view, '```')
    case 'math-block':
      return toggleFencedBlock(view, '$$')
    case 'quote':
      return toggleQuote(view)
    case 'ordered-list':
      return toggleList(view, 'ordered')
    case 'bullet-list':
      return toggleList(view, 'bullet')
    case 'task-list':
      return toggleList(view, 'task')
    case 'hr':
      return insertBlock(view, ['---', ''], [1, 0])
    case 'toc':
      return insertBlock(view, ['[toc]', ''], [1, 0])
    case 'footnote':
      return insertFootnote(view)
    case 'front-matter':
      return insertFrontMatter(view)
    case 'link':
      void insertLink(view)
      return true
    case 'image':
      void insertLink(view, true)
      return true
    case 'image-local':
      void insertLocalImages(view)
      return true
    case 'select-all':
      return smartSelectAll(view)
    case 'select-line':
      return selectLine(view)
    case 'select-word':
      return selectWord(view)
    case 'find':
      return openSearchPanel(view)
    case 'find-next':
      return findNext(view) || openSearchPanel(view)
    case 'find-prev':
      return findPrevious(view) || openSearchPanel(view)
    case 'replace': {
      openSearchPanel(view)
      requestAnimationFrame(() => view.dom.querySelector<HTMLInputElement>('.cm-search input[name=replace]')?.focus())
      return true
    }
    default:
      return false
  }
}
