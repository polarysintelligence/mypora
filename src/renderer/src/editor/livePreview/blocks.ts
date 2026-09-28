import { EditorSelection, StateField, type EditorState, type Extension, type Range, type Text } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, type WidgetType } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { IterMode, type SyntaxNode, type Tree } from '@lezer/common'
import { contentStart, lineLayout, layoutClasses, layoutStyle } from './layout'
import { docContextField, mouseSelectingField, selLineRevealed, type DocContext } from './shared'
import { CodeFenceWidget, DiagramWidget, HtmlBlockWidget, MathWidget, TocWidget } from './widgets'
import { canonicalDiagramLang, type DiagramOptions } from '../../render/diagrams'
import { renderMarkdown } from '../../render/markdown'
import { normalizeFenceLang } from '../markdownExt'
import { collectHeadings } from '../headings'

/**
 * Block-level rendering (code fences, diagrams, math blocks, HTML blocks, TOC, front matter).
 * These need block widgets and replacements spanning line breaks, so they come from a state field.
 * Each renderable block is a "candidate" that is shown as source while a selection head is inside it.
 */

interface Candidate {
  from: number
  to: number
  hidden: Range<Decoration>[]
  shown: Range<Decoration>[]
  /** Index of a candidate that must be revealed for this one to apply (fence lines of diagrams). */
  parent: number
  /** Vertical cursor motion should enter this block instead of skipping it. */
  enterable: boolean
}

export interface BlockRange {
  from: number
  to: number
}

interface BlocksValue {
  tree: Tree
  ctx: DocContext
  always: DecorationSet
  /** Always-hidden ranges (table delimiter rows) the cursor must skip. */
  alwaysAtomic: DecorationSet
  candidates: Candidate[]
  sel: EditorSelection
  reveal: DecorationSet
  atomic: DecorationSet
  enterable: BlockRange[]
}

const lineCache = new Map<string, Decoration>()
function lineDeco(cls: string): Decoration {
  let d = lineCache.get(cls)
  if (!d) lineCache.set(cls, (d = Decoration.line({ class: cls })))
  return d
}

function blockReplace(from: number, to: number, widget: WidgetType): Range<Decoration> {
  return Decoration.replace({ widget, block: true }).range(from, to)
}

function blockAfter(pos: number, widget: WidgetType): Range<Decoration> {
  return Decoration.widget({ widget, block: true, side: 1 }).range(pos)
}

interface BlockLayout {
  lc: string
  ls: string
  /** The block starts on a list item's marker line, so it can't be replaced as a whole. */
  marker: boolean
}

function blockLayout(state: EditorState, pos: number): BlockLayout {
  const layout = lineLayout(state, state.doc.lineAt(pos))
  if (!layout) return { lc: '', ls: '', marker: false }
  return { lc: layoutClasses(layout), ls: layoutStyle(layout, true), marker: !!layout.marker }
}

class BlockBuilder {
  readonly always: Range<Decoration>[] = []
  readonly alwaysAtomic: Range<Decoration>[] = []
  readonly candidates: Candidate[] = []
  readonly doc: Text
  readonly diagramOpts: DiagramOptions

  constructor(
    readonly state: EditorState,
    readonly ctx: DocContext
  ) {
    this.doc = state.doc
    this.diagramOpts = { dark: ctx.dark, plantumlServer: ctx.plantumlServer, enableRemote: ctx.enableRemote }
  }

  lineClass(lineNo: number, cls: string, target: Range<Decoration>[] = this.always): void {
    target.push(lineDeco(cls).range(this.doc.line(lineNo).from))
  }

  lineClasses(fromLine: number, toLine: number, cls: string, target: Range<Decoration>[] = this.always): void {
    for (let i = fromLine; i <= toLine; i++) this.lineClass(i, cls, target)
  }

  candidate(from: number, to: number, hidden: Range<Decoration>[], shown: Range<Decoration>[], parent: number, enterable: boolean): number {
    this.candidates.push({ from, to, hidden, shown, parent, enterable })
    return this.candidates.length - 1
  }
}

function codeText(state: EditorState, node: SyntaxNode): string {
  const parts: string[] = []
  const c = node.cursor(IterMode.IgnoreMounts)
  if (c.firstChild()) {
    do {
      if (c.name === 'CodeText') parts.push(state.sliceDoc(c.from, c.to))
    } while (c.nextSibling())
  }
  return parts.join('')
}

function fencedCode(b: BlockBuilder, node: SyntaxNode, parentIdx: number): void {
  const doc = b.doc
  const first = doc.lineAt(node.from)
  const last = doc.lineAt(node.to)
  const marks = node.getChildren('CodeMark')
  const info = node.getChild('CodeInfo')
  const infoText = info ? doc.sliceString(info.from, info.to) : ''
  const closed = marks.length >= 2 && last.number > first.number && marks[marks.length - 1].from >= last.from
  const layout = blockLayout(b.state, first.from)
  const contentLast = closed ? last.number - 1 : last.number
  for (let i = first.number + 1; i <= contentLast; i++) b.lineClass(i, i === contentLast && !closed ? 'mp-code-line mp-code-last' : 'mp-code-line')

  let parent = parentIdx
  const diagram = closed && !layout.marker ? canonicalDiagramLang(normalizeFenceLang(infoText)) : null
  if (diagram) {
    const code = codeText(b.state, node)
    const { lc, ls } = layout
    const widget = diagram === 'math' ? new MathWidget(code, 'block', -1, lc, ls) : new DiagramWidget(diagram, code, b.diagramOpts, false, lc, ls)
    const preview = diagram === 'math' ? new MathWidget(code, 'preview', -1, lc, ls) : new DiagramWidget(diagram, code, b.diagramOpts, true, lc, ls)
    parent = b.candidate(first.from, last.to, [blockReplace(first.from, last.to, widget)], [blockAfter(last.to, preview)], parentIdx, true)
  }

  const openSrc = 'mp-code-line mp-code-fence-src mp-code-fence-open' + (contentLast < first.number + 1 && !closed ? ' mp-code-last' : '')
  if (layout.marker) b.lineClass(first.number, openSrc)
  else {
    b.candidate(
      first.from,
      first.to,
      [blockReplace(first.from, first.to, new CodeFenceWidget('open', infoText, layout.lc, layout.ls))],
      [lineDeco(openSrc).range(first.from)],
      parent,
      false
    )
  }
  if (closed) {
    const endLayout = blockLayout(b.state, last.from)
    b.candidate(
      last.from,
      last.to,
      [blockReplace(last.from, last.to, new CodeFenceWidget('close', '', endLayout.lc, endLayout.ls))],
      [lineDeco('mp-code-line mp-code-fence-src mp-code-fence-close').range(last.from)],
      parent,
      false
    )
  }
}

function blockMath(b: BlockBuilder, node: SyntaxNode, parentIdx: number): void {
  const doc = b.doc
  const first = doc.lineAt(node.from)
  const last = doc.lineAt(node.to)
  const marks = node.getChildren('BlockMathMark')
  if (!marks.length) return
  const single = first.number === last.number
  const closeMark = marks.length >= 2 ? marks[marks.length - 1] : null
  const closed = !!closeMark && (single || closeMark.from >= last.from)
  const layout = blockLayout(b.state, first.from)
  if (!closed || layout.marker) {
    b.lineClasses(first.number, last.number, 'mp-math-src-line')
    return
  }
  let tex: string
  if (single) tex = doc.sliceString(marks[0].to, closeMark!.from)
  else {
    const parts = [doc.sliceString(marks[0].to, first.to)]
    for (let i = first.number + 1; i <= last.number; i++) {
      const l = doc.line(i)
      const end = i === last.number ? closeMark!.from : l.to
      parts.push(doc.sliceString(Math.min(contentStart(b.state, l), end), end))
    }
    tex = parts.join('\n')
  }
  tex = tex.trim()
  const shown: Range<Decoration>[] = []
  b.lineClasses(first.number, last.number, 'mp-math-src-line', shown)
  shown.push(blockAfter(last.to, new MathWidget(tex, 'preview', -1, layout.lc, layout.ls)))
  const offset = single ? marks[0].to - first.from : -1
  b.candidate(first.from, last.to, [blockReplace(first.from, last.to, new MathWidget(tex, 'block', offset, layout.lc, layout.ls))], shown, parentIdx, true)
}

const ONLY_CLOSING_TAGS = /^\s*(?:<\/[a-zA-Z][^>]*>\s*)+$/

/** Source of the lines from..to without container prefixes (quote marks, list indentation). */
function blockSource(b: BlockBuilder, from: number, to: number): string {
  const doc = b.doc
  const first = doc.lineAt(from)
  const last = doc.lineAt(to)
  const lines: string[] = []
  for (let i = first.number; i <= last.number; i++) {
    const l = doc.line(i)
    const start = i === first.number ? from : contentStart(b.state, l)
    lines.push(doc.sliceString(Math.min(start, l.to), l.to))
  }
  return lines.join('\n')
}

function htmlBlock(b: BlockBuilder, node: SyntaxNode, parentIdx: number): void {
  const doc = b.doc
  const first = doc.lineAt(node.from)
  const last = doc.lineAt(node.to)
  const html = blockSource(b, node.from, node.to)
  const layout = blockLayout(b.state, first.from)
  if (layout.marker || !html.trim() || ONLY_CLOSING_TAGS.test(html)) {
    b.lineClasses(first.number, last.number, 'mp-html-src-line')
    return
  }
  const shown: Range<Decoration>[] = []
  b.lineClasses(first.number, last.number, 'mp-html-src-line', shown)
  shown.push(blockAfter(last.to, new HtmlBlockWidget(html, b.ctx.docPath, true, layout.lc, layout.ls)))
  b.candidate(first.from, last.to, [blockReplace(first.from, last.to, new HtmlBlockWidget(html, b.ctx.docPath, false, layout.lc, layout.ls))], shown, parentIdx, true)
}

// HTML elements that span blank lines (`<details>` … Markdown … `</details>`) are several HTML
// blocks in CommonMark; they're grouped and rendered together, like a browser would.
const CONTAINER_TAG = /<(\/?)(details|div|center|section|article|aside|figure|nav|header|footer|main|blockquote|table|dl|ul|ol|p)\b[^>]*>/gi
const MAX_GROUP_BLOCKS = 400

/** Net number of container elements an HTML block opens (negative when it closes more than it opens). */
function containerBalance(html: string): number {
  let depth = 0
  for (const m of html.matchAll(CONTAINER_TAG)) {
    if (!m[0].endsWith('/>')) depth += m[1] ? -1 : 1
  }
  return depth
}

/** The sibling HTML block that closes the elements left open by `open`, if any. */
function htmlGroupEnd(b: BlockBuilder, open: SyntaxNode): SyntaxNode | null {
  let depth = containerBalance(blockSource(b, open.from, open.to))
  if (depth <= 0) return null
  let n = open.nextSibling
  for (let i = 0; n && i < MAX_GROUP_BLOCKS; n = n.nextSibling, i++) {
    if (n.name !== 'HTMLBlock') continue
    depth += containerBalance(blockSource(b, n.from, n.to))
    if (depth <= 0) return n
  }
  return null
}

const groupCache = new Map<string, string>()

function renderGroup(src: string, docPath: string | null): string {
  const key = (docPath ?? '') + '\u0000' + src
  let html = groupCache.get(key)
  if (html === undefined) {
    html = renderMarkdown(src, { docPath }).html
    if (groupCache.size > 200) groupCache.clear()
    groupCache.set(key, html)
  }
  return html
}

/** Adds a candidate rendering `open` … `close` as one HTML block; returns its index. */
function htmlGroup(b: BlockBuilder, open: SyntaxNode, close: SyntaxNode, parentIdx: number): number | null {
  const doc = b.doc
  const first = doc.lineAt(open.from)
  const last = doc.lineAt(close.to)
  const layout = blockLayout(b.state, first.from)
  if (layout.marker) return null
  const html = renderGroup(blockSource(b, open.from, close.to), b.ctx.docPath)
  const shown: Range<Decoration>[] = []
  // While editing, only the HTML lines show as source; the Markdown between them keeps its preview.
  b.lineClasses(first.number, doc.lineAt(open.to).number, 'mp-html-src-line', shown)
  b.lineClasses(doc.lineAt(close.from).number, last.number, 'mp-html-src-line', shown)
  shown.push(blockAfter(last.to, new HtmlBlockWidget(html, b.ctx.docPath, true, layout.lc, layout.ls)))
  return b.candidate(first.from, last.to, [blockReplace(first.from, last.to, new HtmlBlockWidget(html, b.ctx.docPath, false, layout.lc, layout.ls))], shown, parentIdx, true)
}

function tableOfContents(b: BlockBuilder, node: SyntaxNode, parentIdx: number): void {
  const line = b.doc.lineAt(node.from)
  const layout = blockLayout(b.state, line.from)
  if (layout.marker) {
    b.lineClass(line.number, 'mp-toc-src')
    return
  }
  const items = collectHeadings(b.state).map((h) => ({ level: h.level, text: h.text, pos: h.from }))
  b.candidate(
    line.from,
    line.to,
    [blockReplace(line.from, line.to, new TocWidget(items, layout.lc, layout.ls))],
    [lineDeco('mp-toc-src').range(line.from), blockAfter(line.to, new TocWidget(items, layout.lc, layout.ls))],
    parentIdx,
    true
  )
}

function frontMatter(b: BlockBuilder, node: SyntaxNode): void {
  const doc = b.doc
  const first = doc.lineAt(node.from)
  const last = doc.lineAt(node.to)
  if (last.number <= first.number) return
  b.lineClasses(first.number + 1, last.number - 1, 'mp-code-line mp-frontmatter-line')
  b.candidate(
    first.from,
    first.to,
    [blockReplace(first.from, first.to, new CodeFenceWidget('open', 'front matter'))],
    [lineDeco('mp-code-line mp-code-fence-src mp-code-fence-open mp-frontmatter-line').range(first.from)],
    -1,
    false
  )
  b.candidate(
    last.from,
    last.to,
    [blockReplace(last.from, last.to, new CodeFenceWidget('close', ''))],
    [lineDeco('mp-code-line mp-code-fence-src mp-code-fence-close mp-frontmatter-line').range(last.from)],
    -1,
    false
  )
}

function indentedCode(b: BlockBuilder, node: SyntaxNode): void {
  const first = b.doc.lineAt(node.from).number
  const last = b.doc.lineAt(node.to).number
  for (let i = first; i <= last; i++) {
    let cls = 'mp-code-line mp-indented-code'
    if (i === first) cls += ' mp-code-first'
    if (i === last) cls += ' mp-code-last'
    b.lineClass(i, cls)
  }
}

function setextHeading(b: BlockBuilder, node: SyntaxNode, parentIdx: number): void {
  const mark = node.getChild('HeaderMark')
  if (!mark) return
  const doc = b.doc
  const first = doc.lineAt(node.from)
  const underline = doc.lineAt(mark.from)
  if (underline.number <= first.number) return
  const prev = doc.line(underline.number - 1)
  b.candidate(first.from, underline.to, [Decoration.replace({}).range(prev.to, underline.to)], [], parentIdx, false)
}

const COLLAPSE = Decoration.replace({})

/** The delimiter row (`| --- | :-: |`) is folded into the header row; alignment is edited via the table toolbar. */
function table(b: BlockBuilder, node: SyntaxNode): void {
  const header = node.getChild('TableHeader')
  if (!header) return
  const headerLine = b.doc.lineAt(header.from)
  if (headerLine.number >= b.doc.lines) return
  const delim = b.doc.line(headerLine.number + 1)
  if (delim.to > node.to) return
  const r = COLLAPSE.range(headerLine.to, delim.to)
  b.always.push(r)
  b.alwaysAtomic.push(r)
}

function walk(b: BlockBuilder, node: SyntaxNode, parentIdx = -1): void {
  walkSiblings(b, node.firstChild, Infinity, parentIdx)
}

/** Visits `first` and the following siblings that start before `stop`. */
function walkSiblings(b: BlockBuilder, first: SyntaxNode | null, stop: number, parentIdx: number): void {
  for (let c = first; c && c.from < stop; c = c.nextSibling) {
    switch (c.name) {
      case 'Blockquote':
      case 'BulletList':
      case 'OrderedList':
      case 'ListItem':
        walk(b, c, parentIdx)
        break
      case 'FencedCode':
        fencedCode(b, c, parentIdx)
        break
      case 'BlockMath':
        blockMath(b, c, parentIdx)
        break
      case 'HTMLBlock': {
        const end = htmlGroupEnd(b, c)
        const group = end ? htmlGroup(b, c, end, parentIdx) : null
        if (end && group !== null) {
          // Blocks inside the group only render (as themselves) while the group is being edited.
          walkSiblings(b, c.nextSibling, end.from, group)
          c = end
        } else htmlBlock(b, c, parentIdx)
        break
      }
      case 'CommentBlock':
      case 'ProcessingInstructionBlock':
        b.lineClasses(b.doc.lineAt(c.from).number, b.doc.lineAt(c.to).number, 'mp-comment-line')
        break
      case 'TableOfContents':
        tableOfContents(b, c, parentIdx)
        break
      case 'FrontMatter':
        frontMatter(b, c)
        break
      case 'CodeBlock':
        indentedCode(b, c)
        break
      case 'SetextHeading1':
      case 'SetextHeading2':
        setextHeading(b, c, parentIdx)
        break
      case 'Table':
        table(b, c)
        break
    }
  }
}

type Built = Pick<BlocksValue, 'always' | 'alwaysAtomic' | 'candidates'>

function build(state: EditorState, ctx: DocContext): Built {
  const b = new BlockBuilder(state, ctx)
  const top = syntaxTree(state).topNode
  walk(b, top)
  return { always: Decoration.set(b.always, true), alwaysAtomic: Decoration.set(b.alwaysAtomic, true), candidates: b.candidates }
}

function applyReveal(base: Omit<BlocksValue, 'reveal' | 'atomic' | 'enterable'>, doc: Text): BlocksValue {
  const revealed: boolean[] = []
  const out: Range<Decoration>[] = []
  const atomic: Range<Decoration>[] = []
  const enterable: BlockRange[] = []
  for (const c of base.candidates) {
    if (c.parent >= 0 && !revealed[c.parent]) {
      revealed.push(false)
      continue
    }
    const r = selLineRevealed(base.sel, doc, c.from, c.to)
    revealed.push(r)
    if (r) {
      for (const d of c.shown) out.push(d)
    } else {
      for (const d of c.hidden) {
        out.push(d)
        if (d.from < d.to) atomic.push(d)
      }
      if (c.enterable) enterable.push({ from: c.from, to: c.to })
    }
  }
  return { ...base, reveal: Decoration.set(out, true), atomic: Decoration.set(atomic, true), enterable }
}

export const blocksField = StateField.define<BlocksValue>({
  create(state) {
    const ctx = state.field(docContextField)
    return applyReveal({ tree: syntaxTree(state), ctx, ...build(state, ctx), sel: state.selection }, state.doc)
  },
  update(value, tr) {
    const state = tr.state
    const tree = syntaxTree(state)
    const ctx = state.field(docContextField)
    const frozen = state.field(mouseSelectingField, false) ?? false
    let sel = tr.docChanged ? value.sel.map(tr.changes) : value.sel
    if (!frozen) sel = state.selection
    if (tr.docChanged || tree !== value.tree || ctx !== value.ctx) return applyReveal({ tree, ctx, ...build(state, ctx), sel }, state.doc)
    if (!sel.eq(value.sel)) return applyReveal({ ...value, sel }, state.doc)
    return value
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.always),
    EditorView.decorations.from(f, (v) => v.reveal),
    EditorView.atomicRanges.of((view) => view.state.field(f).atomic),
    EditorView.atomicRanges.of((view) => view.state.field(f).alwaysAtomic)
  ]
})

/** Rendered blocks (diagrams, math, HTML, TOC) currently hidden behind a widget, in document order. */
export function enterableBlocks(state: EditorState): readonly BlockRange[] {
  return state.field(blocksField, false)?.enterable ?? []
}

export function blockPreview(): Extension {
  return blocksField
}
