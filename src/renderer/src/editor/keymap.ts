import { EditorSelection, Prec, type ChangeSet, type EditorState, type Extension, type Line } from '@codemirror/state'
import { EditorView, keymap, type Command } from '@codemirror/view'
import { syntaxTree, getIndentUnit } from '@codemirror/language'
import { indentLess, indentMore } from '@codemirror/commands'
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown'
import type { SyntaxNode } from '@lezer/common'
import { containerChain, countCol, lineLayout, listItemContentCol, type LineLayout } from './livePreview/layout'
import { continuationPrefix } from './livePreview/tables'
import { enterableBlocks } from './livePreview/blocks'

/*
 * Typora-style editing keys for the live preview. The document stays plain Markdown; these commands
 * translate "paragraph" semantics (Enter = new paragraph, Backspace = join) into source edits that keep
 * container prefixes (quotes, list markers) intact.
 */

const isWs = (c: string): boolean => c === ' ' || c === '\t'

export interface LineInfo {
  line: Line
  layout: LineLayout | null
  /** Content start, after hidden container prefixes. */
  start: number
  prefix: string
  /** Prefix for a new line continuing the same containers. */
  cont: string
  /** Prefix for a blank separator line inside the same containers. */
  blank: string
  content: string
}

export function lineInfo(state: EditorState, line: Line): LineInfo {
  const layout = lineLayout(state, line)
  const start = layout?.prefixEnd ?? line.from
  const prefix = state.sliceDoc(line.from, start)
  let cont = continuationPrefix(prefix)
  if (layout?.lazy) {
    // Lazy continuation lines lack some markup; borrow it from the innermost container's first line.
    const chain = containerChain(state, line)
    const inner = chain[chain.length - 1]
    const first = state.doc.lineAt(inner.from)
    if (first.number !== line.number) {
      const fl = lineLayout(state, first)
      const full = continuationPrefix(state.sliceDoc(first.from, fl?.prefixEnd ?? first.from))
      if (full.length > cont.length) cont = full
    }
  }
  return { line, layout, start, prefix, cont, blank: cont.trimEnd(), content: state.sliceDoc(start, line.to) }
}

const CODE_LIKE = new Set(['FencedCode', 'CodeBlock', 'BlockMath', 'HTMLBlock', 'CommentBlock', 'ProcessingInstructionBlock', 'FrontMatter'])
const LEAF = new Set([...CODE_LIKE, 'Paragraph', 'SetextHeading1', 'SetextHeading2', 'Table', 'HorizontalRule', 'LinkReference', 'FootnoteDefinition', 'TableOfContents'])

function isLeaf(name: string): boolean {
  return LEAF.has(name) || name.startsWith('ATXHeading')
}

/** The leaf block (paragraph, heading, code block…) on the line of `pos`. */
export function leafBlockAt(state: EditorState, pos: number, info: LineInfo): SyntaxNode | null {
  const tree = syntaxTree(state)
  const line = info.line
  const probes: [number, -1 | 1][] = [
    [pos, -1],
    [Math.max(pos, info.start), 1]
  ]
  for (const [p, side] of probes) {
    for (let n: SyntaxNode | null = tree.resolveInner(p, side); n; n = n.parent) {
      if (isLeaf(n.name)) {
        if (n.from <= line.to && n.to >= line.from) return n
        break
      }
    }
  }
  return null
}

export function isCodeLike(name: string | undefined): boolean {
  return !!name && CODE_LIKE.has(name)
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

function prevItem(item: SyntaxNode): SyntaxNode | null {
  for (let n = item.prevSibling; n; n = n.prevSibling) if (n.name === 'ListItem') return n
  return null
}

function nextItem(item: SyntaxNode): SyntaxNode | null {
  for (let n = item.nextSibling; n; n = n.nextSibling) if (n.name === 'ListItem') return n
  return null
}

function itemNumber(state: EditorState, item: SyntaxNode): number {
  const mark = item.firstChild
  const m = mark ? /^\d+/.exec(state.sliceDoc(mark.from, mark.to)) : null
  return m ? +m[0] : 1
}

/** Lists numbered `1. 1. 1.` keep that style instead of being renumbered. */
function sameNumbered(state: EditorState, list: SyntaxNode): boolean {
  let first = -1
  let count = 0
  for (let n = list.firstChild; n; n = n.nextSibling) {
    if (n.name !== 'ListItem') continue
    const num = itemNumber(state, n)
    if (first < 0) first = num
    else if (num !== first) return false
    count++
  }
  return count > 1
}

/** Adds `delta` to the numbers of sequentially numbered items starting at `start` (whose number should be `expect`). */
function shiftNumbers(state: EditorState, start: SyntaxNode | null, delta: number, changes: Change[], expect: number): void {
  for (let n = start; n; n = n.nextSibling) {
    if (n.name !== 'ListItem') continue
    const mark = n.firstChild
    if (!mark || mark.name !== 'ListMark') return
    const m = /^\d+/.exec(state.sliceDoc(mark.from, mark.to))
    if (!m || +m[0] !== expect) return
    changes.push({ from: mark.from, to: mark.from + m[0].length, insert: String(+m[0] + delta) })
    expect = +m[0] + 1
  }
}

function hasTask(state: EditorState, item: SyntaxNode): boolean {
  if (item.getChild('Task')) return true
  const mark = item.firstChild
  if (!mark) return false
  const line = state.doc.lineAt(mark.from)
  return /^[ \t]+\[[ xX]\](?:[ \t]|$)/.test(line.text.slice(mark.to - line.from))
}

function blankBetween(state: EditorState, a: SyntaxNode, b: SyntaxNode): boolean {
  const doc = state.doc
  const end = doc.lineAt(a.to).number
  const start = doc.lineAt(b.from).number
  for (let i = end + 1; i < start; i++) if (!/[^\s>]/.test(doc.line(i).text)) return true
  return false
}

function isLoose(state: EditorState, item: SyntaxNode): boolean {
  const next = nextItem(item)
  if (next) return blankBetween(state, item, next)
  const prev = prevItem(item)
  return prev ? blankBetween(state, prev, item) : false
}

// ---------------------------------------------------------------------------
// Enter
// ---------------------------------------------------------------------------

export interface Change {
  from: number
  to?: number
  insert?: string
}

export interface Edit {
  changes: Change[]
  /** Final cursor position. */
  cursor?: number
  /** Alternatively: an original position to map through the changes. */
  map?: number
}

function at(from: number, insert: string, to = from): Edit {
  return { changes: [{ from, to, insert }], cursor: from + insert.length }
}

/** Splits the line at `pos` (trimming spaces around the split) and inserts `insert` there. */
function splitLine(state: EditorState, info: LineInfo, pos: number, insert: string): Edit {
  let from = pos
  while (from > info.start && isWs(state.sliceDoc(from - 1, from))) from--
  let to = pos
  while (to < info.line.to && isWs(state.sliceDoc(to, to + 1))) to++
  return at(from, insert, to)
}

function paragraphEnter(state: EditorState, info: LineInfo, pos: number): Edit {
  if (!info.content.trim()) return at(pos, '\n' + info.cont)
  const lead = /^[ \t]*/.exec(info.content)![0].length
  // At the start of a block: push it down, leaving an empty line above.
  if (pos <= info.start + lead) return { changes: [{ from: info.line.from, insert: info.blank + '\n' }], map: pos }
  return splitLine(state, info, pos, '\n' + info.blank + '\n' + info.cont)
}

const CALLOUT_LINE = /^\[![A-Za-z]+\][+-]?\s*$/

function exitQuote(state: EditorState, info: LineInfo): Edit {
  const outer = info.cont.replace(/>[ \t]*$/, '')
  const outerBlank = outer.trimEnd()
  const line = info.line
  const prev = line.number > 1 ? state.doc.line(line.number - 1) : null
  const prevInfo = prev ? lineInfo(state, prev) : null
  if (prev && prevInfo && !prevInfo.content.trim() && prevInfo.layout?.containerKey === info.layout?.containerKey) {
    return at(prev.from, outerBlank + '\n' + outer, line.to)
  }
  if (!prevInfo || !prevInfo.content.trim()) return at(line.from, outer, line.to)
  return at(line.from, outerBlank + '\n' + outer, line.to)
}

function quoteEnter(state: EditorState, info: LineInfo, pos: number): Edit {
  if (!info.content.trim()) return exitQuote(state, info)
  if (CALLOUT_LINE.test(info.content) && pos >= info.start + info.content.trimEnd().length) return at(pos, '\n' + info.cont, info.line.to)
  return paragraphEnter(state, info, pos)
}

function emptyItemEnter(state: EditorState, info: LineInfo, item: SyntaxNode, list: SyntaxNode): Edit {
  const doc = state.doc
  const line = info.line
  const changes: Change[] = []
  if (list.name === 'OrderedList' && !sameNumbered(state, list)) shiftNumbers(state, nextItem(item), -1, changes, itemNumber(state, item) + 1)
  const parentItem = list.parent?.name === 'ListItem' ? list.parent : null
  if (parentItem) {
    // Outdent: the empty item becomes the next sibling of its parent item.
    const pLine = doc.lineAt(parentItem.from)
    const pMark = parentItem.firstChild!
    const pList = parentItem.parent!
    const pMarkText = state.sliceDoc(pMark.from, pMark.to)
    const renumber = pList.name === 'OrderedList' && !sameNumbered(state, pList)
    const mark = renumber ? `${itemNumber(state, parentItem) + 1}${pMarkText.slice(-1)}` : pMarkText
    const before = continuationPrefix(line.text.slice(0, Math.min(line.text.length, parentItem.from - pLine.from)))
    const insert = before + mark + ' ' + (hasTask(state, parentItem) ? '[ ] ' : '')
    if (renumber) shiftNumbers(state, nextItem(parentItem), 1, changes, itemNumber(state, parentItem) + 1)
    changes.push({ from: line.from, to: line.to, insert })
    return { changes, cursor: line.from + insert.length }
  }
  // Leave the list; keep a blank line so the next paragraph doesn't continue the last item.
  const outer = continuationPrefix(line.text.slice(0, item.from - line.from))
  const prev = line.number > 1 ? doc.line(line.number - 1) : null
  const needSep = !!prev && !!lineInfo(state, prev).content.trim()
  const insert = needSep ? outer.trimEnd() + '\n' + outer : outer
  changes.push({ from: line.from, to: line.to, insert })
  return { changes, cursor: line.from + insert.length }
}

function listEnter(state: EditorState, info: LineInfo, item: SyntaxNode, pos: number): Edit | null {
  const doc = state.doc
  const list = item.parent
  const mark = item.firstChild
  if (!list || !mark || mark.name !== 'ListMark') return null
  const markerLine = doc.lineAt(item.from)
  const onMarkerLine = markerLine.number === info.line.number
  if (onMarkerLine && !info.content.trim() && doc.lineAt(item.to).number === markerLine.number) return emptyItemEnter(state, info, item, list)
  const ordered = list.name === 'OrderedList'
  const renumber = ordered && !sameNumbered(state, list)
  const markText = state.sliceDoc(mark.from, mark.to)
  const task = hasTask(state, item) ? '[ ] ' : ''
  const outer = continuationPrefix(markerLine.text.slice(0, item.from - markerLine.from))
  let space = /^[ \t]*/.exec(markerLine.text.slice(mark.to - markerLine.from))![0]
  if (!space || countCol(space, space.length) > 4) space = ' '
  const loose = isLoose(state, item) ? outer.trimEnd() + '\n' : ''
  const changes: Change[] = []
  const lead = /^[ \t]*/.exec(info.content)![0].length
  if (onMarkerLine && pos <= info.start + lead && info.content.trim()) {
    // At the start of the item's text: insert an empty item above.
    changes.push({ from: info.line.from, insert: outer + markText + space + task + '\n' + loose })
    if (renumber) shiftNumbers(state, item, 1, changes, itemNumber(state, item))
    return { changes, map: pos }
  }
  const nextMark = renumber ? `${itemNumber(state, item) + 1}${markText.slice(-1)}` : markText
  const edit = splitLine(state, info, pos, '\n' + loose + outer + nextMark + space + task)
  if (renumber) shiftNumbers(state, nextItem(item), 1, edit.changes, itemNumber(state, item) + 1)
  return edit
}

function codeEnter(state: EditorState, info: LineInfo, leaf: SyntaxNode, pos: number): Edit | null {
  const doc = state.doc
  const line = info.line
  const first = doc.lineAt(leaf.from)
  const last = doc.lineAt(leaf.to)
  const name = leaf.name
  const lead = /^[ \t]*/.exec(info.content)![0]
  if (name === 'FencedCode' || name === 'BlockMath' || name === 'FrontMatter') {
    const markName = name === 'FencedCode' ? 'CodeMark' : name === 'BlockMath' ? 'BlockMathMark' : 'FrontMatterMark'
    const marks = leaf.getChildren(markName)
    if (name === 'BlockMath' && first.number === last.number && marks.length >= 2) return null
    const closed = marks.length >= 2 && doc.lineAt(marks[marks.length - 1].from).number > first.number
    if (line.number === first.number) {
      if (pos <= info.start + lead.length && info.content.trim() && name !== 'FrontMatter') {
        return { changes: [{ from: line.from, insert: info.blank + '\n' }], map: pos }
      }
      if (!closed && pos === line.to && name !== 'FrontMatter') {
        const fence = name === 'FencedCode' ? (/^[ \t]*(`{3,}|~{3,})/.exec(info.content)?.[1] ?? '```') : '$$'
        const nl = '\n' + info.cont + lead
        return { changes: [{ from: pos, insert: nl + nl + fence }], cursor: pos + nl.length }
      }
    }
    if (closed && line.number === last.number) {
      if (pos <= info.start + lead.length) return { changes: [{ from: line.from, insert: info.cont + '\n' }], cursor: line.from + info.cont.length }
      return at(line.to, '\n' + info.blank + '\n' + info.cont)
    }
  }
  if (name === 'HTMLBlock' || name === 'CommentBlock' || name === 'ProcessingInstructionBlock') return at(pos, '\n' + info.cont)
  const indent = /^[ \t]*/.exec(state.sliceDoc(info.start, Math.max(info.start, pos)))![0]
  return at(pos, '\n' + info.cont + indent)
}

function headingEnter(state: EditorState, info: LineInfo, leaf: SyntaxNode, pos: number): Edit | null {
  const line = info.line
  const mark = leaf.firstChild
  if (!mark || mark.name !== 'HeaderMark' || mark.from < line.from) return null
  let textStart = mark.to
  while (textStart < line.to && isWs(state.sliceDoc(textStart, textStart + 1))) textStart++
  const text = state.sliceDoc(textStart, line.to).replace(/(^|[ \t]+)#+[ \t]*$/, '')
  if (!text.trim()) return { changes: [{ from: mark.from, to: line.to }], cursor: mark.from }
  if (pos <= textStart) return { changes: [{ from: line.from, insert: info.blank + '\n' }], map: pos }
  return null
}

function setextEnter(state: EditorState, info: LineInfo, leaf: SyntaxNode, pos: number): Edit | null {
  const mark = leaf.getChild('HeaderMark')
  if (!mark) return null
  const underline = state.doc.lineAt(mark.from)
  const line = info.line
  const atTextEnd = line.number === underline.number - 1 && pos >= info.start + info.content.trimEnd().length
  if (line.number !== underline.number && !atTextEnd) return null
  const u = lineInfo(state, underline)
  return at(underline.to, '\n' + u.blank + '\n' + u.cont)
}

export function computeEnter(state: EditorState, pos: number): Edit | null {
  const line = state.doc.lineAt(pos)
  const info = lineInfo(state, line)
  if (pos < info.start) return null
  const leaf = leafBlockAt(state, pos, info)
  if (leaf) {
    let edit: Edit | null = null
    if (CODE_LIKE.has(leaf.name)) edit = codeEnter(state, info, leaf, pos)
    else if (leaf.name.startsWith('ATXHeading') && !info.layout?.marker) edit = headingEnter(state, info, leaf, pos)
    else if (leaf.name.startsWith('SetextHeading')) edit = setextEnter(state, info, leaf, pos)
    else if (leaf.name === 'Table') {
      const end = lineInfo(state, state.doc.lineAt(leaf.to))
      edit = at(end.line.to, '\n' + end.blank + '\n' + end.cont)
    }
    if (edit) return edit
  }
  const chain = info.layout ? containerChain(state, line) : []
  const inner = chain[chain.length - 1]
  if (inner?.name === 'ListItem') {
    const edit = listEnter(state, info, inner, pos)
    if (edit) return edit
  }
  if (inner?.name === 'Blockquote') return quoteEnter(state, info, pos)
  return paragraphEnter(state, info, pos)
}

/** Runs an edit computed at the cursor (after deleting a selection), as a single undoable transaction. */
function runEdit(view: EditorView, compute: (state: EditorState, pos: number) => Edit | null, userEvent = 'input'): boolean {
  const { state } = view
  if (state.readOnly || state.selection.ranges.length > 1) return false
  const range = state.selection.main
  let base = state
  let pre: ChangeSet | null = null
  if (!range.empty) {
    const tr = state.update({ changes: { from: range.from, to: range.to }, selection: { anchor: range.from } })
    base = tr.state
    pre = tr.changes
  }
  const edit = compute(base, range.from)
  if (!edit) return false
  const set = base.changes(edit.changes)
  const cursor = edit.map !== undefined ? set.mapPos(edit.map, 1) : (edit.cursor ?? set.mapPos(range.from, 1))
  view.dispatch({ changes: pre ? pre.compose(set) : set, selection: { anchor: cursor }, scrollIntoView: true, userEvent })
  return true
}

export const smartEnter: Command = (view) => runEdit(view, computeEnter)

/** Shift-Enter: a line break inside the current paragraph (keeps the container prefix). */
export const softBreak: Command = (view) =>
  runEdit(view, (state, pos) => {
    const info = lineInfo(state, state.doc.lineAt(pos))
    const leaf = leafBlockAt(state, pos, info)
    if (leaf && CODE_LIKE.has(leaf.name)) return codeEnter(state, info, leaf, pos)
    return at(pos, '\n' + info.cont)
  })

/** Mod-Enter: start a new paragraph after the current block (e.g. to leave a code block). */
export const exitBlock: Command = (view) =>
  runEdit(view, (state, pos) => {
    const info = lineInfo(state, state.doc.lineAt(pos))
    const leaf = leafBlockAt(state, pos, info)
    const end = leaf ? lineInfo(state, state.doc.lineAt(leaf.to)) : info
    return at(end.line.to, '\n' + end.blank + '\n' + end.cont)
  })

// ---------------------------------------------------------------------------
// Backspace / Delete
// ---------------------------------------------------------------------------

interface Structure {
  /** The line starts a block that must not be merged into the preceding text. */
  start: boolean
  /** The line ends a block that must not absorb the following text. */
  end: boolean
}

/** Whether a line opens/closes a block that joining lines would break (fences, tables, rules, rendered blocks). */
function structure(state: EditorState, line: Line): Structure {
  for (const b of enterableBlocks(state)) {
    if (b.from <= line.to && b.to >= line.from) return { start: true, end: true }
  }
  const info = lineInfo(state, line)
  const leaf = leafBlockAt(state, info.start, info)
  if (!leaf) return { start: false, end: false }
  const doc = state.doc
  switch (leaf.name) {
    case 'FencedCode':
    case 'BlockMath':
    case 'FrontMatter':
    case 'HTMLBlock':
    case 'CommentBlock':
    case 'ProcessingInstructionBlock':
      return { start: doc.lineAt(leaf.from).number === line.number, end: doc.lineAt(leaf.to).number === line.number }
    case 'HorizontalRule':
    case 'TableOfContents':
    case 'Table':
      return { start: true, end: true }
    case 'SetextHeading1':
    case 'SetextHeading2': {
      const mark = leaf.getChild('HeaderMark')
      return { start: false, end: !!mark && doc.lineAt(mark.from).number === line.number }
    }
  }
  return { start: false, end: false }
}

/** Removing the blank line between `above` and `below` would merge them into one block (table rows, HTML blocks). */
function needsSeparator(state: EditorState, above: Line | null, below: Line | null): boolean {
  if (!above || !below) return false
  const a = lineInfo(state, above)
  const b = lineInfo(state, below)
  if (!a.content.trim() || !b.content.trim()) return false
  const la = leafBlockAt(state, a.start, a)
  const lb = leafBlockAt(state, b.start, b)
  if (la && (la.name === 'Table' || la.name === 'HTMLBlock')) return true
  if (lb && lb.name === 'Table' && (!la || la.name === 'Paragraph')) return true
  return false
}

function lineAt(state: EditorState, n: number): Line | null {
  return n >= 1 && n <= state.doc.lines ? state.doc.line(n) : null
}

function moveTo(pos: number): Edit {
  return { changes: [], cursor: pos }
}

/** Backspace at the content start of a list item's marker line. */
function listBackspace(state: EditorState, info: LineInfo, item: SyntaxNode, pos: number): Edit | null {
  const layout = info.layout
  const mark = item.firstChild
  const list = item.parent
  if (!layout?.marker || !mark || mark.name !== 'ListMark' || !list) return null
  if (state.doc.lineAt(item.from).number !== info.line.number) return null
  if (layout.marker.taskFrom >= 0) return { changes: [{ from: layout.marker.taskFrom, to: pos }], cursor: layout.marker.taskFrom }
  const changes: Change[] = []
  if (list.name === 'OrderedList' && !sameNumbered(state, list)) shiftNumbers(state, nextItem(item), -1, changes, itemNumber(state, item) + 1)
  const line = info.line
  const markCol = countCol(line.text, mark.from - line.from)
  // Keep the text inside the previous item (or the parent item) as a continuation line.
  const owner = prevItem(item) ?? (list.parent?.name === 'ListItem' ? list.parent : null)
  const target = owner ? (listItemContentCol(state, owner)?.col ?? markCol) : markCol
  const insert = ' '.repeat(Math.max(0, target - markCol))
  changes.push({ from: mark.from, to: pos, insert })
  return { changes, cursor: mark.from + insert.length }
}

const FENCED = new Set(['FencedCode', 'BlockMath', 'FrontMatter'])
const FENCE_MARK: Record<string, string> = { FencedCode: 'CodeMark', BlockMath: 'BlockMathMark', FrontMatter: 'FrontMatterMark' }

interface Fence {
  first: Line
  last: Line
  closed: boolean
}

function fenceOf(state: EditorState, leaf: SyntaxNode): Fence {
  const doc = state.doc
  const first = doc.lineAt(leaf.from)
  const last = doc.lineAt(leaf.to)
  const marks = leaf.getChildren(FENCE_MARK[leaf.name])
  const closed = marks.length >= 2 && last.number > first.number && doc.lineAt(marks[marks.length - 1].from).number === last.number
  return { first, last, closed }
}

/** Backspace at the start of a line inside a fenced block: never merge content into the fences. */
function fenceBackspace(state: EditorState, info: LineInfo, leaf: SyntaxNode): Edit | null {
  const doc = state.doc
  const { first, last, closed } = fenceOf(state, leaf)
  const n = info.line.number
  if (n === first.number) return null
  const contentEnd = closed ? last.number - 1 : last.number
  let empty = true
  for (let i = first.number + 1; i <= contentEnd && empty; i++) if (lineInfo(state, doc.line(i)).content.trim()) empty = false
  if (empty) {
    // An empty code/math block is removed as a whole.
    const from = lineInfo(state, first).start
    return { changes: [{ from, to: last.to }], cursor: from }
  }
  if (closed && n === last.number) return moveTo(doc.line(n - 1).to)
  if (n === first.number + 1 && info.content.trim()) return moveTo(info.start)
  return null
}

export function computeBackspace(state: EditorState, pos: number): Edit | null {
  const doc = state.doc
  const line = doc.lineAt(pos)
  const info = lineInfo(state, line)
  const leaf = leafBlockAt(state, pos, info)

  // Backspace at the start of a heading (before its mark or its text) turns it into a paragraph.
  if (leaf?.name.startsWith('ATXHeading') && pos >= info.start) {
    const mark = leaf.firstChild
    if (mark?.name === 'HeaderMark' && mark.from >= line.from) {
      let textStart = mark.to
      while (textStart < line.to && isWs(doc.sliceString(textStart, textStart + 1))) textStart++
      if (pos === textStart || pos === mark.from) return { changes: [{ from: mark.from, to: textStart }], cursor: mark.from }
      if (pos !== info.start) return null
    }
  }
  if (pos !== info.start) return null

  if (leaf && FENCED.has(leaf.name)) {
    const edit = fenceBackspace(state, info, leaf)
    if (edit) return edit
  }

  if (info.start > line.from && info.layout) {
    const chain = containerChain(state, line)
    const inner = chain[chain.length - 1]
    if (inner?.name === 'ListItem') {
      const edit = listBackspace(state, info, inner, pos)
      if (edit) return edit
    } else if (inner?.name === 'Blockquote' && doc.lineAt(inner.from).number === line.number) {
      // The first line of a quote leaves it.
      const gt = info.prefix.lastIndexOf('>')
      if (gt >= 0) return { changes: [{ from: line.from + gt, to: pos }], cursor: line.from + gt }
    }
  }

  if (line.number === 1) return null
  const prev = doc.line(line.number - 1)
  const prevInfo = lineInfo(state, prev)
  const blank = !info.content.trim()

  if (!prevInfo.content.trim()) {
    if (!blank && needsSeparator(state, lineAt(state, prev.number - 1), line)) return moveTo(prev.to)
    return { changes: [{ from: prev.from, to: line.from }], map: pos }
  }
  if (blank) {
    if (needsSeparator(state, prev, lineAt(state, line.number + 1))) return moveTo(prev.to)
    return { changes: [{ from: prev.to, to: line.to }], cursor: prev.to }
  }
  if (structure(state, prev).end || structure(state, line).start) return moveTo(prev.to)
  return { changes: [{ from: prev.to, to: pos }], cursor: prev.to }
}

export const smartBackspace: Command = (view) => {
  const range = view.state.selection.main
  if (!range.empty || view.state.selection.ranges.length > 1) return false
  return runEdit(view, computeBackspace, 'delete.backward')
}

export function computeDelete(state: EditorState, pos: number): Edit | null {
  const doc = state.doc
  const line = doc.lineAt(pos)
  if (pos !== line.to || line.number === doc.lines) return null
  const info = lineInfo(state, line)
  if (pos < info.start) return null
  const next = doc.line(line.number + 1)
  const nextInfo = lineInfo(state, next)
  const after = lineAt(state, next.number + 1)

  if (!info.content.trim()) {
    if (needsSeparator(state, lineAt(state, line.number - 1), next)) return moveTo(nextInfo.start)
    return { changes: [{ from: line.from, to: next.from }], map: nextInfo.start }
  }
  if (!nextInfo.content.trim()) {
    if (needsSeparator(state, line, after)) return after ? moveTo(lineInfo(state, after).start) : null
    return { changes: [{ from: line.to, to: next.to }], cursor: line.to }
  }
  const leaf = leafBlockAt(state, pos, info)
  if (leaf && FENCED.has(leaf.name)) {
    const fence = fenceOf(state, leaf)
    if (line.number === fence.first.number) return moveTo(nextInfo.start)
    if (fence.closed && next.number === fence.last.number) return moveTo(pos)
  }
  if (structure(state, line).end || structure(state, next).start) return moveTo(nextInfo.start)
  // Join, dropping the next line's container prefix (and heading mark).
  let to = nextInfo.start
  const nextLeaf = leafBlockAt(state, nextInfo.start, nextInfo)
  const hm = nextLeaf?.name.startsWith('ATXHeading') ? nextLeaf.firstChild : null
  if (hm?.name === 'HeaderMark' && hm.from === to) {
    to = hm.to
    while (to < next.to && isWs(doc.sliceString(to, to + 1))) to++
  }
  return { changes: [{ from: line.to, to }], cursor: line.to }
}

export const smartDelete: Command = (view) => {
  const range = view.state.selection.main
  if (!range.empty || view.state.selection.ranges.length > 1) return false
  return runEdit(view, computeDelete, 'delete.forward')
}

/** Word/line-wise deletion: at a line boundary behave like Backspace/Delete, otherwise stay out of hidden prefixes. */
function boundaryBackspace(toLineStart: boolean): Command {
  return (view) => {
    const { state } = view
    const range = state.selection.main
    if (!range.empty || state.selection.ranges.length > 1) return false
    const info = lineInfo(state, state.doc.lineAt(range.head))
    if (range.head === info.start) return smartBackspace(view)
    if (!toLineStart || range.head < info.start) return false
    const from = Math.max(view.moveToLineBoundary(range, false, true).head, info.start)
    if (from >= range.head) return false
    view.dispatch({ changes: { from, to: range.head }, selection: { anchor: from }, scrollIntoView: true, userEvent: 'delete.backward' })
    return true
  }
}

function boundaryDelete(view: EditorView): boolean {
  const range = view.state.selection.main
  if (!range.empty || view.state.selection.ranges.length > 1) return false
  return range.head === view.state.doc.lineAt(range.head).to ? smartDelete(view) : false
}

// ---------------------------------------------------------------------------
// Tab / Shift-Tab
// ---------------------------------------------------------------------------

/** Sorts changes so touching edits (insert before a marker + renumbering it) apply in order. */
function sortChanges(changes: Change[]): Change[] {
  return changes.sort((a, b) => a.from - b.from || (a.to ?? a.from) - (b.to ?? b.from))
}

function applyKeepingSelection(view: EditorView, changes: Change[], userEvent: string): boolean {
  if (!changes.length) return true
  const set = view.state.changes(sortChanges(changes))
  view.dispatch({ changes: set, selection: view.state.selection.map(set, 1), scrollIntoView: true, userEvent })
  return true
}

/** The item at the selection start plus following siblings whose marker lies inside the selection. */
function selectedItems(state: EditorState, first: SyntaxNode): SyntaxNode[] {
  const items = [first]
  const sel = state.selection.main
  const end = sel.empty ? -1 : sel.to
  for (let n = nextItem(first); n && n.from < end; n = nextItem(n)) items.push(n)
  return items
}

function markCol(state: EditorState, item: SyntaxNode): number {
  const line = state.doc.lineAt(item.from)
  return countCol(line.text, item.from - line.from)
}

/** Lines of `item` that carry content (blank lines don't need re-indenting). */
function itemLines(state: EditorState, item: SyntaxNode): Line[] {
  const doc = state.doc
  const out: Line[] = []
  for (let i = doc.lineAt(item.from).number, end = doc.lineAt(item.to).number; i <= end; i++) {
    const l = doc.line(i)
    if (/[^\s>]/.test(l.text)) out.push(l)
  }
  return out
}

/** Offset in `line` where an item's indentation is edited (before its marker, after outer prefixes). */
function indentPoint(line: Line, markOffset: number): number {
  const lead = /^[ \t>]*/.exec(line.text)![0].length
  return Math.min(markOffset, lead)
}

function renumber(state: EditorState, item: SyntaxNode, num: number, changes: Change[]): void {
  const mark = item.firstChild
  const m = mark ? /^\d+/.exec(state.sliceDoc(mark.from, mark.to)) : null
  if (mark && m && +m[0] !== num) changes.push({ from: mark.from, to: mark.from + m[0].length, insert: String(num) })
}

function lastItem(list: SyntaxNode): SyntaxNode | null {
  for (let n = list.lastChild; n; n = n.prevSibling) if (n.name === 'ListItem') return n
  return null
}

/** Tab in a list: the items become children of the previous sibling. */
function indentItems(state: EditorState, items: SyntaxNode[]): Change[] {
  const first = items[0]
  const list = first.parent!
  const prev = prevItem(first)
  const prevContent = prev && listItemContentCol(state, prev)
  if (!prev || !prevContent) return []
  const delta = prevContent.col - markCol(state, first)
  if (delta <= 0) return []
  const changes: Change[] = []
  const pad = ' '.repeat(delta)
  for (const item of items) {
    const off = item.from - state.doc.lineAt(item.from).from
    for (const l of itemLines(state, item)) changes.push({ from: l.from + indentPoint(l, off), insert: pad })
  }
  if (list.name === 'OrderedList') {
    const sub = prev.lastChild
    const joins = sub && sub.name === 'OrderedList' ? lastItem(sub) : null
    const start = joins ? (sameNumbered(state, sub!) ? itemNumber(state, joins) : itemNumber(state, joins) + 1) : 1
    const same = sameNumbered(state, list)
    items.forEach((item, i) => renumber(state, item, joins && sameNumbered(state, sub!) ? start : start + i, changes))
    const last = items[items.length - 1]
    if (!same) shiftNumbers(state, nextItem(last), -items.length, changes, itemNumber(state, last) + 1)
  }
  return changes
}

/** Shift-Tab in a nested list: the items become siblings of their parent item. */
function outdentItems(state: EditorState, items: SyntaxNode[]): Change[] {
  const first = items[0]
  const list = first.parent!
  const parent = list.parent
  if (!parent || parent.name !== 'ListItem') return []
  const delta = markCol(state, first) - markCol(state, parent)
  if (delta <= 0) return []
  const changes: Change[] = []
  for (const item of items) {
    const off = item.from - state.doc.lineAt(item.from).from
    for (const l of itemLines(state, item)) {
      const p = indentPoint(l, off)
      let q = p
      let cols = 0
      while (q > 0 && cols < delta && (l.text[q - 1] === ' ' || l.text[q - 1] === '\t')) {
        cols += l.text[q - 1] === '\t' ? 4 : 1
        q--
      }
      if (q < p) changes.push({ from: l.from + q, to: l.from + p })
    }
  }
  const pList = parent.parent
  const last = items[items.length - 1]
  if (list.name === 'OrderedList' && !sameNumbered(state, list)) {
    // Following siblings become children of the last outdented item and restart at 1.
    shiftNumbers(state, nextItem(last), -itemNumber(state, last), changes, itemNumber(state, last) + 1)
  }
  if (pList?.name === 'OrderedList' && list.name === 'OrderedList' && !sameNumbered(state, pList)) {
    const base = itemNumber(state, parent)
    items.forEach((item, i) => renumber(state, item, base + 1 + i, changes))
    shiftNumbers(state, nextItem(parent), items.length, changes, base + 1)
  }
  return changes
}

/** Tab inside code: indent the selected lines, or insert spaces up to the next indent stop. */
function codeTab(view: EditorView, leaf: SyntaxNode, forward: boolean): boolean {
  const { state } = view
  const doc = state.doc
  const unit = getIndentUnit(state)
  const sel = state.selection.main
  const firstLine = doc.lineAt(leaf.from).number
  const fence = FENCED.has(leaf.name) ? fenceOf(state, leaf) : null
  const editable = (l: Line): boolean =>
    (leaf.name === 'CodeBlock' || l.number !== firstLine) && !(fence?.closed && l.number === fence.last.number)
  if (forward && sel.empty) {
    const line = doc.lineAt(sel.head)
    if (!editable(line)) return true
    const info = lineInfo(state, line)
    const col = countCol(line.text, sel.head - line.from) - countCol(line.text, info.start - line.from)
    const insert = ' '.repeat(unit - (col % unit))
    view.dispatch({ changes: { from: sel.head, insert }, selection: { anchor: sel.head + insert.length }, userEvent: 'input.indent' })
    return true
  }
  const changes: Change[] = []
  const endLine = doc.lineAt(sel.empty || doc.lineAt(sel.to).from !== sel.to ? sel.to : sel.to - 1).number
  for (let i = doc.lineAt(sel.from).number; i <= endLine; i++) {
    const l = doc.line(i)
    if (!editable(l) || l.from < leaf.from || l.from > leaf.to) continue
    const start = lineInfo(state, l).start
    if (forward) {
      if (start < l.to) changes.push({ from: start, insert: ' '.repeat(unit) })
      continue
    }
    let q = start
    let cols = 0
    while (q < l.to && cols < unit && (doc.sliceString(q, q + 1) === ' ' || doc.sliceString(q, q + 1) === '\t')) {
      cols += doc.sliceString(q, q + 1) === '\t' ? unit : 1
      q++
    }
    if (q > start) changes.push({ from: start, to: q })
  }
  return applyKeepingSelection(view, changes, forward ? 'input.indent' : 'delete.dedent')
}

/** Changes that (out)dent the list items at the selection, or null when the selection isn't in a list item. */
export function listIndentChanges(state: EditorState, forward: boolean): Change[] | null {
  const line = state.doc.lineAt(state.selection.main.from)
  const chain = containerChain(state, line)
  const inner = chain[chain.length - 1]
  if (inner?.name !== 'ListItem') return null
  const items = selectedItems(state, inner)
  return forward ? indentItems(state, items) : outdentItems(state, items)
}

function tabCommand(forward: boolean, source: boolean): Command {
  return (view) => {
    const { state } = view
    if (state.readOnly) return false
    const sel = state.selection.main
    const line = state.doc.lineAt(sel.from)
    const info = lineInfo(state, line)
    const leaf = leafBlockAt(state, sel.from, info)
    if (leaf && CODE_LIKE.has(leaf.name)) return codeTab(view, leaf, forward)
    const list = listIndentChanges(state, forward)
    if (list) return applyKeepingSelection(view, list, forward ? 'input.indent' : 'delete.dedent')
    if (source) return forward ? (sel.empty ? insertIndent(view) : indentMore(view)) : indentLess(view)
    // Rich text: a tab character mid-line; at the start of a block it would turn text into code.
    if (!forward || !sel.empty || state.selection.ranges.length > 1 || sel.head <= info.start) return true
    view.dispatch(state.replaceSelection('\t'), { userEvent: 'input.type', scrollIntoView: true })
    return true
  }
}

function insertIndent(view: EditorView): boolean {
  const { state } = view
  const unit = getIndentUnit(state)
  view.dispatch(
    state.changeByRange((r) => {
      const line = state.doc.lineAt(r.head)
      const insert = ' '.repeat(unit - (countCol(line.text, r.head - line.from) % unit))
      return { changes: { from: r.head, insert }, range: EditorSelection.cursor(r.head + insert.length) }
    }),
    { userEvent: 'input.indent', scrollIntoView: true }
  )
  return true
}

// ---------------------------------------------------------------------------
// Cursor motion
// ---------------------------------------------------------------------------

/** Home: go to the start of the visual line, but never into a hidden container prefix. */
function lineStart(extend: boolean): Command {
  return (view) => {
    const { state } = view
    const ranges = state.selection.ranges.map((r) => {
      const line = state.doc.lineAt(r.head)
      const start = lineInfo(state, line).start
      let moved = view.moveToLineBoundary(r, false)
      if (moved.head === r.head && r.head > start) moved = view.moveToLineBoundary(r, false, false)
      const head = Math.max(start, Math.min(moved.head, r.head))
      return extend ? EditorSelection.range(r.anchor, head) : EditorSelection.cursor(head)
    })
    view.dispatch({ selection: EditorSelection.create(ranges, state.selection.mainIndex), scrollIntoView: true, userEvent: 'select' })
    return true
  }
}

/**
 * Up/Down skip block widgets by default; step into rendered blocks (diagrams, math, HTML) instead, and create
 * an empty paragraph when moving past a block at the very start or end of the document.
 */
function vertical(forward: boolean): Command {
  return (view) => {
    const { state } = view
    const r = state.selection.main
    if (!r.empty || state.selection.ranges.length > 1) return false
    const line = state.doc.lineAt(r.head)
    const moved = view.moveVertically(r, forward)
    const blocks = enterableBlocks(state)
    if (forward) {
      const b = blocks.find((b) => b.from > line.to)
      if (b && (moved.head >= b.from || moved.head === r.head)) {
        view.dispatch({ selection: { anchor: b.from }, scrollIntoView: true, userEvent: 'select' })
        return true
      }
      const lastRow = view.moveToLineBoundary(r, true).head >= line.to
      if (line.number === state.doc.lines && lastRow && structure(state, line).end) {
        const info = lineInfo(state, line)
        const insert = '\n' + info.blank + '\n' + info.cont
        view.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length }, scrollIntoView: true, userEvent: 'input' })
        return true
      }
    } else {
      let b: (typeof blocks)[number] | undefined
      for (const x of blocks) if (x.to < line.from) b = x
      if (b && (moved.head <= b.to || moved.head === r.head)) {
        view.dispatch({ selection: { anchor: b.to }, scrollIntoView: true, userEvent: 'select' })
        return true
      }
      const info = lineInfo(state, line)
      const firstRow = view.moveToLineBoundary(r, false).head <= info.start
      if (line.number === 1 && firstRow && structure(state, line).start && leafBlockAt(state, info.start, info)?.name !== 'FrontMatter') {
        view.dispatch({ changes: { from: 0, insert: '\n\n' }, selection: { anchor: 0 }, scrollIntoView: true, userEvent: 'input' })
        return true
      }
    }
    return false
  }
}

// ---------------------------------------------------------------------------
// Typing a markup character over a selection wraps it
// ---------------------------------------------------------------------------

const WRAP: Record<string, string> = { '*': '*', _: '_', '`': '`', '~': '~~' }

/** Wraps `from..to` in `mark` (surrounding whitespace stays outside) and keeps the inner text selected. */
export function wrapSelection(view: EditorView, from: number, to: number, mark: string): boolean {
  const { state } = view
  const text = state.sliceDoc(from, to)
  const lead = /^\s*/.exec(text)![0].length
  if (lead === text.length) return false
  const trail = /\s*$/.exec(text)![0].length
  const a = from + lead
  const b = to - trail
  const reversed = state.selection.main.anchor > state.selection.main.head
  const inner = { from: a + mark.length, to: b + mark.length }
  view.dispatch({
    changes: [
      { from: a, insert: mark },
      { from: b, insert: mark }
    ],
    selection: reversed ? { anchor: inner.to, head: inner.from } : { anchor: inner.from, head: inner.to },
    userEvent: 'input.type'
  })
  return true
}

const wrapInput = EditorView.inputHandler.of((view, from, to, text) => {
  const mark = WRAP[text]
  const { state } = view
  if (!mark || from === to || state.readOnly || state.selection.ranges.length > 1) return false
  const main = state.selection.main
  if (main.from !== from || main.to !== to) return false
  const line = state.doc.lineAt(from)
  if (to > line.to) return false
  const info = lineInfo(state, line)
  const leaf = leafBlockAt(state, from, info)
  if (leaf && CODE_LIKE.has(leaf.name)) return false
  return wrapSelection(view, from, to, mark)
})

// ---------------------------------------------------------------------------
// Keymaps
// ---------------------------------------------------------------------------

export function livePreviewKeymap(): Extension {
  return [
    Prec.high(
      keymap.of([
        { key: 'Enter', run: smartEnter },
        { key: 'Shift-Enter', run: softBreak },
        { key: 'Mod-Enter', run: exitBlock },
        { key: 'Backspace', run: smartBackspace },
        { key: 'Delete', run: smartDelete },
        { key: 'Mod-Backspace', mac: 'Alt-Backspace', run: boundaryBackspace(false) },
        { mac: 'Mod-Backspace', run: boundaryBackspace(true) },
        { key: 'Mod-Delete', mac: 'Alt-Delete', run: boundaryDelete },
        { mac: 'Mod-Delete', run: boundaryDelete },
        { key: 'Tab', run: tabCommand(true, false), shift: tabCommand(false, false) },
        { key: 'Home', run: lineStart(false), shift: lineStart(true) },
        { mac: 'Mod-ArrowLeft', run: lineStart(false), shift: lineStart(true) },
        { key: 'ArrowDown', run: vertical(true) },
        { key: 'ArrowUp', run: vertical(false) }
      ])
    ),
    Prec.high(wrapInput)
  ]
}

const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false })

export function sourceKeymap(): Extension {
  return Prec.high(
    keymap.of([
      { key: 'Enter', run: continueMarkup },
      { key: 'Backspace', run: deleteMarkupBackward },
      { key: 'Tab', run: tabCommand(true, true), shift: tabCommand(false, true) }
    ])
  )
}
