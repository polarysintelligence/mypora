import { t } from '@shared/i18n'
import { EditorSelection, EditorState, Prec, StateField, type Extension, type Line, type Range } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType, keymap, showTooltip, type Tooltip } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { IterMode, type SyntaxNode, type Tree } from '@lezer/common'
import { contentStart, lineLayout } from './layout'
import { plainInlineText } from '../headings'

export type Align = 'left' | 'center' | 'right' | null

export interface Cell {
  /** Segment between the pipes. */
  from: number
  to: number
  /** Trimmed content; both equal the caret position for an empty cell. */
  contentFrom: number
  contentTo: number
  /** Range rendered as the cell (the content, or the whitespace of an empty cell). */
  vFrom: number
  vTo: number
}

export interface Row {
  line: Line
  /** Position after the container prefix (quote marks, list indentation). */
  start: number
  cells: Cell[]
  kind: 'header' | 'delimiter' | 'body'
}

export interface Table {
  from: number
  to: number
  rows: Row[]
  aligns: Align[]
  columns: number
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

function isBlank(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t'
}

/** Splits a table row (text after the container prefix) into cells at unescaped pipes. */
export function splitRow(text: string, base: number): Cell[] {
  const pipes: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (ch === 92) i++
    else if (ch === 124) pipes.push(i)
  }
  const segs: [number, number][] = []
  let start = 0
  for (const p of pipes) {
    segs.push([start, p])
    start = p + 1
  }
  segs.push([start, text.length])
  const blank = (s: [number, number]): boolean => !text.slice(s[0], s[1]).trim()
  if (pipes.length) {
    if (blank(segs[0])) segs.shift()
    if (segs.length && blank(segs[segs.length - 1])) segs.pop()
  }
  return segs.map(([s, e]) => {
    let cs = s
    let ce = e
    while (cs < ce && isBlank(text[cs])) cs++
    while (ce > cs && isBlank(text[ce - 1])) ce--
    if (cs < ce) return { from: base + s, to: base + e, contentFrom: base + cs, contentTo: base + ce, vFrom: base + cs, vTo: base + ce }
    const caret = base + Math.min(s + 1, e)
    return { from: base + s, to: base + e, contentFrom: caret, contentTo: caret, vFrom: base + s, vTo: base + e }
  })
}

function alignOf(spec: string): Align {
  const t = spec.trim()
  const left = t.startsWith(':')
  const right = t.length > 1 && t.endsWith(':')
  return left && right ? 'center' : right ? 'right' : left ? 'left' : null
}

let modelCache: { tree: Tree; from: number; table: Table } | null = null

function tableFromNode(state: EditorState, node: SyntaxNode): Table | null {
  const tree = syntaxTree(state)
  if (modelCache && modelCache.tree === tree && modelCache.from === node.from) return modelCache.table
  const doc = state.doc
  const first = doc.lineAt(node.from)
  const last = doc.lineAt(node.to)
  if (last.number <= first.number) return null
  const rows: Row[] = []
  for (let n = first.number; n <= last.number; n++) {
    const line = doc.line(n)
    const start = Math.min(Math.max(contentStart(state, line), line.from), line.to)
    rows.push({
      line,
      start,
      cells: splitRow(line.text.slice(start - line.from), start),
      kind: n === first.number ? 'header' : n === first.number + 1 ? 'delimiter' : 'body'
    })
  }
  const columns = Math.max(1, rows[0].cells.length)
  const aligns: Align[] = []
  for (let i = 0; i < columns; i++) {
    const c = rows[1].cells[i]
    aligns.push(c ? alignOf(doc.sliceString(c.contentFrom, c.contentTo)) : null)
  }
  const table: Table = { from: first.from, to: last.to, rows, aligns, columns }
  modelCache = { tree, from: node.from, table }
  return table
}

const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem'])

/** The table whose lines include `pos`, if any. */
export function findTable(state: EditorState, pos: number): Table | null {
  const line = state.doc.lineAt(pos)
  let found: SyntaxNode | null = null
  syntaxTree(state).iterate({
    from: line.from,
    to: line.to,
    mode: IterMode.IgnoreMounts,
    enter(n) {
      if (found) return false
      if (n.name === 'Table') {
        if (n.from <= line.to && n.to >= line.from) found = n.node
        return false
      }
      return CONTAINERS.has(n.name)
    }
  })
  return found ? tableFromNode(state, found) : null
}

export function rowAt(table: Table, pos: number): Row | null {
  for (const r of table.rows) if (pos >= r.line.from && pos <= r.line.to) return r
  return null
}

function cellIndexAt(row: Row, pos: number): number {
  const cells = row.cells
  if (!cells.length) return 0
  for (let i = 0; i < cells.length; i++) {
    if (pos <= cells[i].vTo) {
      if (pos >= cells[i].vFrom || i === 0) return i
      return pos - cells[i - 1].vTo <= cells[i].vFrom - pos ? i - 1 : i
    }
  }
  return cells.length - 1
}

function dataRows(table: Table): Row[] {
  return table.rows.filter((r) => r.kind !== 'delimiter')
}

interface CellContext {
  table: Table
  row: Row
  /** Index among header + body rows (0 = header). */
  r: number
  c: number
  cell: Cell | null
}

export function cellContext(state: EditorState, pos = state.selection.main.head): CellContext | null {
  const table = findTable(state, pos)
  if (!table) return null
  let row = rowAt(table, pos)
  if (!row) return null
  if (row.kind === 'delimiter') row = table.rows[0]
  const rows = dataRows(table)
  const c = cellIndexAt(row, pos)
  return { table, row, r: rows.indexOf(row), c, cell: row.cells[c] ?? null }
}

// ---------------------------------------------------------------------------
// Grid rendering
// ---------------------------------------------------------------------------

const lineCache = new Map<string, Decoration>()
function lineDeco(cls: string): Decoration {
  let d = lineCache.get(cls)
  if (!d) lineCache.set(cls, (d = Decoration.line({ class: cls })))
  return d
}

const HIDE = Decoration.replace({})

class MissingCellWidget extends WidgetType {
  constructor(
    readonly cls: string,
    readonly style: string
  ) {
    super()
  }
  eq(o: MissingCellWidget): boolean {
    return o.cls === this.cls && o.style === this.style
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = this.cls + ' mp-td-missing'
    el.setAttribute('style', this.style)
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

let measureCanvas: CanvasRenderingContext2D | null = null
const textWidths = new Map<string, number>()

function textWidth(text: string, font: string): number {
  const key = font + '\u0000' + text
  let w = textWidths.get(key)
  if (w === undefined) {
    measureCanvas ??= document.createElement('canvas').getContext('2d')
    if (!measureCanvas) return text.length * 8
    measureCanvas.font = font
    w = 0
    for (const part of text.split(/<br\s*\/?>/i)) w = Math.max(w, measureCanvas.measureText(part).width)
    if (textWidths.size > 20000) textWidths.clear()
    textWidths.set(key, w)
  }
  return w
}

interface Fonts {
  normal: string
  bold: string
  mono: string
  /** Horizontal padding + border of an inline code span or <kbd>. */
  codePad: number
  space: number
  size: number
}

function readFonts(view: EditorView): Fonts {
  const cs = getComputedStyle(view.contentDOM)
  const size = parseFloat(cs.fontSize) || 16
  const codeSize = cs.getPropertyValue('--code-size').trim()
  const codePx = codeSize.endsWith('em') ? parseFloat(codeSize) * size : parseFloat(codeSize) || size * 0.875
  const mono = cs.getPropertyValue('--font-mono').trim() || 'monospace'
  const normal = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  return {
    normal,
    bold: `${cs.fontStyle} 600 ${cs.fontSize} ${cs.fontFamily}`,
    mono: `normal 400 ${codePx}px ${mono}`,
    codePad: codePx * 0.9 + 2,
    space: textWidth(' ', normal),
    size
  }
}

/** Estimated rendered width of a cell's inline Markdown (code, <kbd> and bold measured in their own fonts). */
function cellTextWidth(src: string, fonts: Fonts, header: boolean): number {
  let max = 0
  for (const line of src.split(/<br\s*\/?>/i)) {
    let w = 0
    const rest = line
      .replace(/(`+)(.+?)\1|<kbd>(.*?)<\/kbd>/gi, (_m, _ticks, code: string | undefined, kbd: string | undefined) => {
        w += textWidth(code !== undefined ? code.replace(/^ (.+) $/, '$1') : plainInlineText(kbd ?? ''), fonts.mono) + fonts.codePad + fonts.space
        return ' '
      })
      .replace(/(\*\*|__)(.+?)\1/g, (_m, _d, strong: string) => {
        w += textWidth(plainInlineText(strong), fonts.bold)
        return ' '
      })
    w += textWidth(plainInlineText(rest), header ? fonts.bold : fonts.normal)
    max = Math.max(max, w)
  }
  return max
}

/** Water-filling: narrow columns keep their width, wide ones share what's left. */
function fitWidths(ws: number[], avail: number, min: number): number[] {
  const total = ws.reduce((a, b) => a + b, 0)
  if (total <= avail) return ws
  const sorted = [...ws].sort((a, b) => a - b)
  let remaining = avail
  let cap = 0
  for (let i = 0; i < sorted.length; i++) {
    const share = remaining / (sorted.length - i)
    if (sorted[i] <= share) remaining -= sorted[i]
    else {
      cap = share
      break
    }
  }
  return ws.map((w) => Math.max(min, cap ? Math.min(w, cap) : w))
}

function columnWidths(state: EditorState, table: Table, fonts: Fonts, avail: number): number[] {
  const pad = fonts.size * 1.6 + 4
  const min = fonts.size * 3
  const ws: number[] = new Array(table.columns).fill(min)
  for (const row of table.rows) {
    if (row.kind === 'delimiter') continue
    row.cells.forEach((c, i) => {
      if (i >= ws.length) ws.push(min)
      if (c.contentTo <= c.contentFrom) return
      ws[i] = Math.max(ws[i], Math.ceil(cellTextWidth(state.sliceDoc(c.contentFrom, c.contentTo), fonts, row.kind === 'header') + pad))
    })
  }
  return fitWidths(ws, Math.max(avail, min * ws.length), min)
}

function cellStyle(width: number, align: Align): string {
  return `width:${width}px;flex:0 0 ${width}px${align ? `;text-align:${align}` : ''}`
}

function decorateTable(table: Table, widths: number[], vFrom: number, vTo: number, out: Range<Decoration>[], atomic: Range<Decoration>[]): void {
  const hide = (from: number, to: number): void => {
    if (from >= to) return
    const r = HIDE.range(from, to)
    out.push(r)
    atomic.push(r)
  }
  const bodyRows = table.rows.length - 2
  table.rows.forEach((row, ri) => {
    if (row.kind === 'delimiter' || row.line.to < vFrom || row.line.from > vTo) return
    const header = row.kind === 'header'
    let cls = header ? 'mp-tr mp-tr-header' : `mp-tr mp-tr-body ${(ri - 2) % 2 ? 'mp-tr-even' : 'mp-tr-odd'}`
    if (ri === table.rows.length - 1 || (header && bodyRows <= 0)) cls += ' mp-tr-last'
    out.push(lineDeco(cls).range(row.line.from))
    const cellCls = (i: number): string => `mp-td${header ? ' mp-th' : ''}${i === 0 ? ' mp-td-first' : ''}${i >= table.columns ? ' mp-td-extra' : ''}`
    let pos = row.start
    row.cells.forEach((c, i) => {
      hide(pos, c.vFrom)
      const style = cellStyle(widths[i] ?? widths[widths.length - 1], table.aligns[i] ?? null)
      // Inclusive, so a widget covering the whole cell (math, emoji) is still wrapped by it.
      if (c.vTo > c.vFrom) out.push(Decoration.mark({ class: cellCls(i), attributes: { style }, inclusive: true }).range(c.vFrom, c.vTo))
      else out.push(Decoration.widget({ widget: new MissingCellWidget(cellCls(i), style), side: 1 }).range(c.vFrom))
      pos = c.vTo
    })
    hide(pos, row.line.to)
    for (let i = row.cells.length; i < table.columns; i++) {
      out.push(Decoration.widget({ widget: new MissingCellWidget(cellCls(i), cellStyle(widths[i], table.aligns[i])), side: 1 }).range(row.line.to))
    }
  })
}

interface GridResult {
  decorations: DecorationSet
  atomic: DecorationSet
}

function buildGrid(view: EditorView): GridResult {
  const { state } = view
  const ranges = view.visibleRanges
  if (!ranges.length) return { decorations: Decoration.none, atomic: Decoration.none }
  const from = ranges[0].from
  const to = ranges[ranges.length - 1].to
  const tables: Table[] = []
  syntaxTree(state).iterate({
    from,
    to,
    mode: IterMode.IgnoreMounts,
    enter(n) {
      if (n.name === 'Table') {
        const t = tableFromNode(state, n.node)
        if (t) tables.push(t)
        return false
      }
      return CONTAINERS.has(n.name)
    }
  })
  if (!tables.length) return { decorations: Decoration.none, atomic: Decoration.none }
  const fonts = readFonts(view)
  const contentWidth = view.contentDOM.clientWidth - 12
  const out: Range<Decoration>[] = []
  const atomic: Range<Decoration>[] = []
  for (const t of tables) {
    const indent = (lineLayout(state, t.rows[0].line)?.margin ?? 0) * fonts.size
    decorateTable(t, columnWidths(state, t, fonts, contentWidth - indent), from, to, out, atomic)
  }
  return { decorations: Decoration.set(out, true), atomic: Decoration.set(atomic, true) }
}

const tableGrid = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    atomic: DecorationSet
    constructor(view: EditorView) {
      ;({ decorations: this.decorations, atomic: this.atomic } = buildGrid(view))
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.viewportChanged || u.geometryChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        ;({ decorations: this.decorations, atomic: this.atomic } = buildGrid(u.view))
      }
    }
  },
  { decorations: (v) => v.decorations }
)

// ---------------------------------------------------------------------------
// Cursor: keep selection heads inside cells
// ---------------------------------------------------------------------------

function firstCellStart(row: Row): number {
  return row.cells.length ? row.cells[0].contentFrom : row.start
}

function lastCellEnd(row: Row): number {
  return row.cells.length ? row.cells[row.cells.length - 1].contentTo : row.line.to
}

function neighbourRow(table: Table, row: Row, dir: 1 | -1): Row | null {
  const rows = dataRows(table)
  return rows[rows.indexOf(row) + dir] ?? null
}

function snapHead(state: EditorState, table: Table, row: Row, head: number, dir: number): number {
  if (row.kind === 'delimiter') {
    const body = table.rows[2]
    return dir > 0 && body ? firstCellStart(body) : lastCellEnd(table.rows[0])
  }
  const cells = row.cells
  if (!cells.length) return head
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]
    if (head >= c.vFrom && head <= c.vTo) return head
    if (head < c.vFrom) {
      if (i === 0) {
        if (dir < 0) {
          const prev = neighbourRow(table, row, -1)
          if (prev) return lastCellEnd(prev)
          return row.line.from > 0 ? row.line.from - 1 : c.contentFrom
        }
        return c.contentFrom
      }
      const before = cells[i - 1]
      if (dir > 0) return c.contentFrom
      if (dir < 0) return before.contentTo
      return head - before.vTo <= c.vFrom - head ? before.contentTo : c.contentFrom
    }
  }
  const last = cells[cells.length - 1]
  if (dir > 0) {
    const next = neighbourRow(table, row, 1)
    if (next) return firstCellStart(next)
    return row.line.to < state.doc.length ? row.line.to + 1 : last.contentTo
  }
  return last.contentTo
}

const tableCursor = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || !tr.selection) return tr
  const state = tr.startState
  const pointer = tr.isUserEvent('select.pointer')
  let changed = false
  const ranges = tr.selection.ranges.map((r, i) => {
    const line = state.doc.lineAt(r.head)
    if (!line.text.includes('|')) return r
    const table = findTable(state, r.head)
    const row = table && rowAt(table, r.head)
    if (!table || !row) return r
    const prev = state.selection.ranges[i] ?? state.selection.main
    const dir = pointer ? 0 : Math.sign(r.head - prev.head)
    const head = snapHead(state, table, row, r.head, dir)
    if (head === r.head) return r
    changed = true
    return r.empty ? EditorSelection.cursor(head) : EditorSelection.range(r.anchor, head)
  })
  return changed ? [tr, { selection: EditorSelection.create(ranges, tr.selection.mainIndex), sequential: true }] : tr
})

// ---------------------------------------------------------------------------
// Source serialisation
// ---------------------------------------------------------------------------

function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
}

export function displayWidth(s: string): number {
  let w = 0
  for (const ch of s) {
    const cp = ch.codePointAt(0)!
    if ((cp >= 0x300 && cp <= 0x36f) || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) continue
    w += isWide(cp) ? 2 : 1
  }
  return w
}

export interface TableData {
  header: string[]
  aligns: Align[]
  body: string[][]
  /** Container prefix of the header line and of every body row. */
  headerPrefix: string
  bodyPrefixes: string[]
  /** Prefix for the delimiter row and for new rows. */
  prefix: string
}

function readTable(state: EditorState, table: Table): TableData {
  const text = (c: Cell): string => state.sliceDoc(c.contentFrom, c.contentTo)
  const body = table.rows.slice(2)
  const cols = Math.max(table.columns, ...body.map((r) => r.cells.length))
  const norm = (cells: string[]): string[] => {
    const out = cells.slice()
    while (out.length < cols) out.push('')
    return out
  }
  const prefixOf = (r: Row): string => state.sliceDoc(r.line.from, r.start)
  const aligns = table.aligns.slice()
  while (aligns.length < cols) aligns.push(null)
  return {
    header: norm(table.rows[0].cells.map(text)),
    aligns,
    body: body.map((r) => norm(r.cells.map(text))),
    headerPrefix: prefixOf(table.rows[0]),
    bodyPrefixes: body.map(prefixOf),
    prefix: prefixOf(table.rows[1])
  }
}

interface Serialized {
  text: string
  /** Offset (in `text`) of each data row's cells (0 = header). */
  cellStarts: number[][]
}

function serializeTable(d: TableData): Serialized {
  const cols = d.aligns.length
  const all = [d.header, ...d.body]
  const widths: number[] = []
  for (let c = 0; c < cols; c++) widths.push(Math.max(3, ...all.map((r) => displayWidth(r[c] ?? ''))))
  let text = ''
  const cellStarts: number[][] = []
  const row = (cells: string[], prefix: string, first: boolean): void => {
    if (!first) text += '\n'
    text += prefix + '|'
    const starts: number[] = []
    for (let c = 0; c < cols; c++) {
      const v = cells[c] ?? ''
      const pad = widths[c] - displayWidth(v)
      const a = d.aligns[c]
      const left = a === 'right' ? pad : a === 'center' ? Math.floor(pad / 2) : 0
      text += ' ' + ' '.repeat(left)
      starts.push(text.length)
      text += v + ' '.repeat(pad - left) + ' |'
    }
    cellStarts.push(starts)
  }
  row(d.header, d.headerPrefix, true)
  text += '\n' + d.prefix + '|'
  for (let c = 0; c < cols; c++) {
    const a = d.aligns[c]
    const w = widths[c]
    text += ` ${a === 'left' || a === 'center' ? ':' : '-'}${'-'.repeat(w - 2)}${a === 'right' || a === 'center' ? ':' : '-'} |`
  }
  d.body.forEach((cells, i) => row(cells, d.bodyPrefixes[i] ?? d.prefix, false))
  return { text, cellStarts }
}

interface Target {
  r: number
  c: number
  /** Caret offset inside the cell content; -1 selects the whole content. */
  offset?: number
}

function applyTable(view: EditorView, table: Table, data: TableData, target: Target, userEvent = 'input.table'): boolean {
  const { text, cellStarts } = serializeTable(data)
  const rows = [data.header, ...data.body]
  const r = Math.max(0, Math.min(target.r, rows.length - 1))
  const c = Math.max(0, Math.min(target.c, data.aligns.length - 1))
  const start = table.from + cellStarts[r][c]
  const len = (rows[r][c] ?? '').length
  const selection =
    target.offset === -1 && len ? EditorSelection.range(start, start + len) : EditorSelection.cursor(start + Math.max(0, Math.min(target.offset ?? 0, len)))
  view.dispatch({ changes: { from: table.from, to: table.to, insert: text }, selection, userEvent, scrollIntoView: true })
  return true
}

function blankRow(cols: number): string[] {
  return new Array<string>(cols).fill('')
}

function withTable(fn: (view: EditorView, ctx: CellContext, data: TableData, offset: number) => boolean): (view: EditorView) => boolean {
  return (view) => {
    const ctx = cellContext(view.state)
    if (!ctx) return false
    const data = readTable(view.state, ctx.table)
    const head = view.state.selection.main.head
    const offset = ctx.cell ? Math.max(0, Math.min(head, ctx.cell.contentTo) - ctx.cell.contentFrom) : 0
    return fn(view, ctx, data, offset)
  }
}

export const tableInsertRowAbove = withTable((view, ctx, d) => {
  const at = Math.max(0, ctx.r - 1)
  d.body.splice(at, 0, blankRow(d.aligns.length))
  d.bodyPrefixes.splice(at, 0, d.prefix)
  return applyTable(view, ctx.table, d, { r: at + 1, c: ctx.c })
})

export const tableInsertRowBelow = withTable((view, ctx, d) => {
  const at = ctx.r
  d.body.splice(at, 0, blankRow(d.aligns.length))
  d.bodyPrefixes.splice(at, 0, d.prefix)
  return applyTable(view, ctx.table, d, { r: at + 1, c: ctx.c })
})

export const tableInsertColLeft = withTable((view, ctx, d) => {
  d.header.splice(ctx.c, 0, '')
  for (const r of d.body) r.splice(ctx.c, 0, '')
  d.aligns.splice(ctx.c, 0, null)
  return applyTable(view, ctx.table, d, { r: ctx.r, c: ctx.c })
})

export const tableInsertColRight = withTable((view, ctx, d) => {
  d.header.splice(ctx.c + 1, 0, '')
  for (const r of d.body) r.splice(ctx.c + 1, 0, '')
  d.aligns.splice(ctx.c + 1, 0, null)
  return applyTable(view, ctx.table, d, { r: ctx.r, c: ctx.c + 1 })
})

export const tableDelete = (view: EditorView): boolean => {
  const ctx = cellContext(view.state)
  if (!ctx) return false
  const { from, to } = ctx.table
  const doc = view.state.doc
  const end = to < doc.length ? to + 1 : to
  view.dispatch({ changes: { from, to: end }, selection: { anchor: from }, userEvent: 'delete.table', scrollIntoView: true })
  return true
}

export const tableDeleteRow = withTable((view, ctx, d, offset) => {
  if (ctx.r === 0) {
    if (d.body.length) return false
    return tableDelete(view)
  }
  d.body.splice(ctx.r - 1, 1)
  d.bodyPrefixes.splice(ctx.r - 1, 1)
  return applyTable(view, ctx.table, d, { r: Math.min(ctx.r, d.body.length), c: ctx.c, offset }, 'delete.table')
})

export const tableDeleteCol = withTable((view, ctx, d) => {
  if (d.aligns.length <= 1) return tableDelete(view)
  d.header.splice(ctx.c, 1)
  for (const r of d.body) r.splice(ctx.c, 1)
  d.aligns.splice(ctx.c, 1)
  return applyTable(view, ctx.table, d, { r: ctx.r, c: Math.min(ctx.c, d.aligns.length - 1) }, 'delete.table')
})

export function tableAlign(align: Exclude<Align, null>): (view: EditorView) => boolean {
  return withTable((view, ctx, d, offset) => {
    d.aligns[ctx.c] = d.aligns[ctx.c] === align ? null : align
    return applyTable(view, ctx.table, d, { r: ctx.r, c: ctx.c, offset })
  })
}

export const tableFormat = withTable((view, ctx, d, offset) => applyTable(view, ctx.table, d, { r: ctx.r, c: ctx.c, offset }))

/** Replaces list markers in a container prefix with spaces, for lines that continue the same container. */
export function continuationPrefix(prefix: string): string {
  return prefix.replace(/\[[ xX]\][ \t]*$/, '').replace(/(^|[\s>])([*+-]|\d{1,9}[.)])(?=\s|$)/g, (_m, pre: string, marker: string) => pre + ' '.repeat(marker.length))
}

/** Inserts an empty table with `cols` columns and `bodyRows` body rows at the cursor. */
export function insertTable(view: EditorView, cols = 3, bodyRows = 2): boolean {
  const { state } = view
  const cols_ = Math.max(1, Math.min(cols, 30))
  const rows_ = Math.max(0, Math.min(bodyRows, 200))
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  const start = contentStart(state, line)
  const prefix = state.sliceDoc(line.from, start)
  const cont = continuationPrefix(prefix)
  const blankLine = cont.trimEnd()
  const data: TableData = {
    header: blankRow(cols_),
    aligns: new Array<Align>(cols_).fill(null),
    body: Array.from({ length: rows_ }, () => blankRow(cols_)),
    headerPrefix: '',
    bodyPrefixes: new Array<string>(rows_).fill(cont),
    prefix: cont
  }
  const lineBlank = !state.sliceDoc(start, line.to).trim()
  let from: number
  let to: number
  let before = ''
  if (lineBlank) {
    from = start
    to = line.to
    const prev = line.number > 1 ? state.doc.line(line.number - 1) : null
    if (prev && prev.text.trim() && prev.text.trim() !== blankLine.trim()) {
      // Keep the current (blank) line as separator from the paragraph above.
      from = to = line.to
      before = '\n'
      data.headerPrefix = cont
    }
  } else {
    // Insert after the block containing the cursor.
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(head, -1)
    while (node && node.parent && !CONTAINERS.has(node.parent.name)) node = node.parent
    const blockEnd = node && !CONTAINERS.has(node.name) ? state.doc.lineAt(node.to).to : line.to
    from = to = blockEnd
    before = `\n${blankLine}\n`
    data.headerPrefix = cont
  }
  const { text, cellStarts } = serializeTable(data)
  const next = state.doc.lineAt(to).number < state.doc.lines ? state.doc.line(state.doc.lineAt(to).number + 1) : null
  const after = next && next.text.trim() && next.text.trim() !== blankLine.trim() ? `\n${blankLine}` : ''
  const insert = before + text + after
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + before.length + cellStarts[0][0] },
    userEvent: 'input.table',
    scrollIntoView: true
  })
  return true
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

function selectCell(view: EditorView, cell: Cell): boolean {
  view.dispatch({ selection: EditorSelection.range(cell.contentFrom, cell.contentTo), scrollIntoView: true, userEvent: 'select' })
  return true
}

function appendRow(view: EditorView, ctx: CellContext, col: number): boolean {
  const last = ctx.table.rows[ctx.table.rows.length - 1]
  const prefix = view.state.sliceDoc(ctx.table.rows[1].line.from, ctx.table.rows[1].start)
  const cols = ctx.table.columns
  const insert = '\n' + prefix + '|' + '   |'.repeat(cols)
  const rowStart = last.line.to + 1 + prefix.length
  view.dispatch({
    changes: { from: last.line.to, insert },
    selection: { anchor: rowStart + 4 * Math.min(col, cols - 1) + 2 },
    userEvent: 'input.table',
    scrollIntoView: true
  })
  return true
}

function nextCell(view: EditorView): boolean {
  const ctx = cellContext(view.state)
  if (!ctx) return false
  const rows = dataRows(ctx.table)
  if (ctx.c + 1 < ctx.row.cells.length) return selectCell(view, ctx.row.cells[ctx.c + 1])
  const next = rows[ctx.r + 1]
  if (next && next.cells.length) return selectCell(view, next.cells[0])
  return appendRow(view, ctx, 0)
}

function prevCell(view: EditorView): boolean {
  const ctx = cellContext(view.state)
  if (!ctx) return false
  if (ctx.c > 0 && ctx.row.cells[ctx.c - 1]) return selectCell(view, ctx.row.cells[ctx.c - 1])
  const prev = dataRows(ctx.table)[ctx.r - 1]
  if (prev && prev.cells.length) return selectCell(view, prev.cells[prev.cells.length - 1])
  return true
}

function rowIsEmpty(view: EditorView, row: Row): boolean {
  return row.cells.every((c) => !view.state.sliceDoc(c.contentFrom, c.contentTo).trim())
}

function enterInTable(view: EditorView): boolean {
  const ctx = cellContext(view.state)
  if (!ctx) return false
  const rows = dataRows(ctx.table)
  const next = rows[ctx.r + 1]
  if (next) {
    const cell = next.cells[Math.min(ctx.c, next.cells.length - 1)]
    view.dispatch({ selection: { anchor: cell ? cell.contentTo : next.line.to }, scrollIntoView: true, userEvent: 'select' })
    return true
  }
  if (ctx.r > 0 && rowIsEmpty(view, ctx.row)) {
    // Enter on an empty last row leaves the table (removing that row).
    const prefix = continuationPrefix(view.state.sliceDoc(ctx.row.line.from, ctx.row.start))
    const from = ctx.row.line.from - 1
    const insert = `\n${prefix.trimEnd()}\n${prefix}`
    view.dispatch({ changes: { from, to: ctx.row.line.to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' })
    return true
  }
  return appendRow(view, ctx, ctx.c)
}

function lineBreakInCell(view: EditorView): boolean {
  if (!cellContext(view.state)) return false
  view.dispatch(view.state.replaceSelection('<br>'), { userEvent: 'input' })
  return true
}

function leaveTableVertically(forward: boolean): (view: EditorView) => boolean {
  return (view) => {
    const range = view.state.selection.main
    const ctx = cellContext(view.state, range.head)
    if (!ctx) return false
    const rows = dataRows(ctx.table)
    const edge = forward ? ctx.r === rows.length - 1 : ctx.r === 0
    if (!edge) return false
    const moved = view.moveVertically(range, forward)
    const inside = moved.head >= ctx.table.from && moved.head <= ctx.table.to
    if (inside && moved.head !== range.head) return false
    const doc = view.state.doc
    if (forward && ctx.table.to >= doc.length) {
      view.dispatch({ changes: { from: doc.length, insert: '\n\n' }, selection: { anchor: doc.length + 2 }, scrollIntoView: true, userEvent: 'input' })
      return true
    }
    if (!forward && ctx.table.from === 0) {
      view.dispatch({ changes: { from: 0, insert: '\n\n' }, selection: { anchor: 0 }, scrollIntoView: true, userEvent: 'input' })
      return true
    }
    return false
  }
}

function guardDelete(forward: boolean, by: 'char' | 'word' | 'line'): (view: EditorView) => boolean {
  return (view) => {
    const range = view.state.selection.main
    if (!range.empty || view.state.selection.ranges.length > 1) return false
    const ctx = cellContext(view.state, range.head)
    if (!ctx || !ctx.cell) return false
    const cell = ctx.cell
    const head = range.head
    const lo = Math.min(cell.vFrom, cell.contentFrom)
    const hi = Math.max(cell.vTo, cell.contentTo)
    if (head < lo || head > hi) return false
    if (forward ? head >= hi : head <= lo) return true
    if (by === 'char') return false
    let target: number
    const doc = view.state.doc
    if (by === 'line') target = forward ? hi : lo
    else if (forward) {
      const m = /^\s*\S+|^\s+/.exec(doc.sliceString(head, hi))
      target = head + (m ? m[0].length : hi - head)
    } else {
      const m = /\S+\s*$|\s+$/.exec(doc.sliceString(lo, head))
      target = m ? lo + m.index : lo
    }
    const from = Math.min(head, target)
    const to = Math.max(head, target)
    if (from === to) return true
    view.dispatch({ changes: { from, to }, selection: { anchor: from }, userEvent: forward ? 'delete.forward' : 'delete.backward' })
    return true
  }
}

const tableKeymap = Prec.high(
  keymap.of([
    { key: 'Tab', run: nextCell, shift: prevCell },
    { key: 'Enter', run: enterInTable },
    { key: 'Shift-Enter', run: lineBreakInCell },
    { key: 'Mod-Enter', run: (v) => (cellContext(v.state) ? tableInsertRowBelow(v) : false) },
    { key: 'ArrowDown', run: leaveTableVertically(true) },
    { key: 'ArrowUp', run: leaveTableVertically(false) },
    { key: 'Backspace', run: guardDelete(false, 'char') },
    { key: 'Delete', run: guardDelete(true, 'char') },
    { key: 'Mod-Backspace', mac: 'Alt-Backspace', run: guardDelete(false, 'word') },
    { mac: 'Mod-Backspace', run: guardDelete(false, 'line') },
    { key: 'Mod-Delete', mac: 'Alt-Delete', run: guardDelete(true, 'word') },
    { mac: 'Mod-Delete', run: guardDelete(true, 'line') }
  ])
)

/** Typing `|` inside a cell inserts an escaped pipe so the row structure is kept. */
const escapePipes = EditorView.inputHandler.of((view, from, to, text) => {
  if (!text.includes('|') || !cellContext(view.state, from)) return false
  const insert = text.replace(/\\?\|/g, '\\|')
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.type' })
  return true
})

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------

const ICONS: Record<string, string> = {
  alignLeft: 'M2 3.5h12M2 6.5h8M2 9.5h12M2 12.5h8',
  alignCenter: 'M2 3.5h12M4 6.5h8M2 9.5h12M4 12.5h8',
  alignRight: 'M2 3.5h12M6 6.5h8M2 9.5h12M6 12.5h8',
  rowAbove: 'M2.5 8.5h11v5h-11zM8 1.5v5M5.5 4h5',
  rowBelow: 'M2.5 2.5h11v5h-11zM8 9.5v5M5.5 12h5',
  colLeft: 'M8.5 2.5h5v11h-5zM4 5.5v5M1.5 8h5',
  colRight: 'M2.5 2.5h5v11h-5zM12 5.5v5M9.5 8h5',
  deleteRow: 'M2.5 5.5h11v5h-11zM6 6.5l4 3M10 6.5l-4 3',
  deleteCol: 'M5.5 2.5h5v11h-5zM6.5 6l3 4M9.5 6l-3 4',
  format: 'M2.5 2.5h11v11h-11zM2.5 6.5h11M6.5 2.5v11',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9'
}

function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '16')
  svg.setAttribute('height', '16')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', ICONS[name])
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', '1.3')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.appendChild(path)
  return svg
}

type ToolbarItem = [icon: string, title: () => string, run: (view: EditorView) => boolean] | null

const TOOLBAR: ToolbarItem[] = [
  ['alignLeft', () => t('Align column left'), tableAlign('left')],
  ['alignCenter', () => t('Align column center'), tableAlign('center')],
  ['alignRight', () => t('Align column right'), tableAlign('right')],
  null,
  ['rowAbove', () => t('Insert row above'), tableInsertRowAbove],
  ['rowBelow', () => t('Insert row below'), tableInsertRowBelow],
  ['colLeft', () => t('Insert column left'), tableInsertColLeft],
  ['colRight', () => t('Insert column right'), tableInsertColRight],
  null,
  ['deleteRow', () => t('Delete row'), tableDeleteRow],
  ['deleteCol', () => t('Delete column'), tableDeleteCol],
  null,
  ['format', () => t('Tidy up table source'), tableFormat],
  ['trash', () => t('Delete table'), tableDelete]
]

function buildToolbar(view: EditorView): HTMLElement {
  const dom = document.createElement('div')
  dom.className = 'mp-table-toolbar'
  for (const item of TOOLBAR) {
    if (!item) {
      const sep = document.createElement('span')
      sep.className = 'mp-table-toolbar-sep'
      dom.appendChild(sep)
      continue
    }
    const [name, title, run] = item
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'mp-table-toolbar-btn'
    b.title = title()
    b.setAttribute('aria-label', title())
    b.appendChild(icon(name))
    b.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      run(view)
      view.focus()
    })
    dom.appendChild(b)
  }
  return dom
}

function toolbarFor(state: EditorState, prev: Tooltip | null, docChanged: boolean): Tooltip | null {
  const sel = state.selection.main
  const ctx = cellContext(state, sel.head)
  if (!ctx) return null
  const pos = ctx.table.rows[0].start
  if (prev && !docChanged && prev.pos === pos) return prev
  return {
    pos,
    above: true,
    strictSide: false,
    arrow: false,
    create: (view) => ({ dom: buildToolbar(view), offset: { x: 0, y: 6 } })
  }
}

const tableToolbar = StateField.define<Tooltip | null>({
  create: (state) => toolbarFor(state, null, true),
  update(value, tr) {
    if (!tr.docChanged && !tr.selection) return value
    return toolbarFor(tr.state, value, tr.docChanged)
  },
  provide: (f) => showTooltip.from(f)
})

export function tables(): Extension {
  return [
    Prec.lowest(tableGrid),
    EditorView.atomicRanges.of((view) => view.plugin(tableGrid)?.atomic ?? Decoration.none),
    tableCursor,
    tableKeymap,
    escapePipes,
    tableToolbar
  ]
}

/** Runs a table menu command; returns false when the cursor is not in a table. */
export function runTableCommand(view: EditorView, command: string): boolean {
  switch (command) {
    case 'table-row-above':
      return tableInsertRowAbove(view)
    case 'table-row-below':
      return tableInsertRowBelow(view)
    case 'table-col-left':
      return tableInsertColLeft(view)
    case 'table-col-right':
      return tableInsertColRight(view)
    case 'table-delete-row':
      return tableDeleteRow(view)
    case 'table-delete-col':
      return tableDeleteCol(view)
    case 'table-align-left':
      return tableAlign('left')(view)
    case 'table-align-center':
      return tableAlign('center')(view)
    case 'table-align-right':
      return tableAlign('right')(view)
    case 'table-format':
      return tableFormat(view)
    case 'table-delete':
      return tableDelete(view)
    default:
      return false
  }
}

