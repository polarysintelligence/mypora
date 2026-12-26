import { t } from '@shared/i18n'
import { EditorSelection, EditorState, StateField, type Extension, type Line, type Range, type Text } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, type WidgetType } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { IterMode, type SyntaxNode, type SyntaxNodeRef } from '@lezer/common'
import { lineLayout, layoutClasses, layoutStyle, LIST_STEP } from './layout'
import {
  cleanDestination,
  docContextField,
  mouseSelectingField,
  normalizeLabel,
  resolveResourceUrl,
  selLineRevealed,
  selRevealed,
  unescapeMarkdown
} from './shared'
import { CalloutTitleWidget, HrWidget, ImageWidget, LineBreakWidget, ListMarkerWidget, MathWidget, TextWidget, type ImageAttrs } from './widgets'
import { emojiFor } from '../../render/emoji'
import { sanitizeInlineStyle } from '../../render/html'

export const MOD_KEY = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'

// ---------------------------------------------------------------------------
// Link reference definitions and footnotes (needed to resolve `[text][ref]`)
// ---------------------------------------------------------------------------

export interface LinkRef {
  url: string
  title: string
}

export interface DocRefs {
  links: Map<string, LinkRef>
  footnotes: Map<string, string>
}

const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem'])

function collectRefs(state: EditorState): DocRefs {
  const links = new Map<string, LinkRef>()
  const footnotes = new Map<string, string>()
  syntaxTree(state).iterate({
    mode: IterMode.IgnoreMounts,
    enter(node) {
      if (CONTAINERS.has(node.name)) return true
      if (node.name === 'LinkReference') {
        const n = node.node
        const label = n.getChild('LinkLabel')
        const url = n.getChild('URL')
        const title = n.getChild('LinkTitle')
        if (label && url) {
          const key = normalizeLabel(state.sliceDoc(label.from + 1, label.to - 1))
          if (key && !links.has(key)) {
            links.set(key, {
              url: cleanDestination(state.sliceDoc(url.from, url.to)),
              title: title ? state.sliceDoc(title.from + 1, title.to - 1) : ''
            })
          }
        }
      } else if (node.name === 'FootnoteDefinition') {
        const label = node.node.getChild('FootnoteDefinitionLabel')
        if (label) {
          const name = state.sliceDoc(label.from + 2, label.to - 2)
          if (!footnotes.has(name)) footnotes.set(name, state.sliceDoc(label.to, node.to).trim())
        }
      }
      return false
    }
  })
  return { links, footnotes }
}

function sameRefs(a: DocRefs, b: DocRefs): boolean {
  if (a.links.size !== b.links.size || a.footnotes.size !== b.footnotes.size) return false
  for (const [k, v] of a.links) {
    const o = b.links.get(k)
    if (!o || o.url !== v.url || o.title !== v.title) return false
  }
  for (const [k, v] of a.footnotes) if (b.footnotes.get(k) !== v) return false
  return true
}

export const docRefsField = StateField.define<DocRefs>({
  create: collectRefs,
  update(value, tr) {
    if (syntaxTree(tr.state) === syntaxTree(tr.startState)) return value
    const next = collectRefs(tr.state)
    return sameRefs(value, next) ? value : next
  }
})

// ---------------------------------------------------------------------------
// Decoration helpers
// ---------------------------------------------------------------------------

const HIDE = Decoration.replace({})
const HR = new HrWidget()
const BR = new LineBreakWidget()
const NO_ATTRS: ImageAttrs = {}

const markCache = new Map<string, Decoration>()
function markDeco(cls: string): Decoration {
  let d = markCache.get(cls)
  if (!d) markCache.set(cls, (d = Decoration.mark({ class: cls })))
  return d
}

const lineCache = new Map<string, Decoration>()
function lineDeco(cls: string, style = ''): Decoration {
  const key = cls + '|' + style
  let d = lineCache.get(key)
  if (!d) {
    d = Decoration.line(style ? { class: cls, attributes: { style } } : { class: cls })
    if (lineCache.size > 2000) lineCache.clear()
    lineCache.set(key, d)
  }
  return d
}

export function linkTooltip(href: string, title = ''): string {
  if (!href) return title
  return `${title ? title + '\n' : ''}${href}\n${t('{0}+click to open', MOD_KEY)}`
}

function linkMark(href: string, title: string, extraClass = ''): Decoration {
  return Decoration.mark({ class: 'mp-link' + extraClass, attributes: { 'data-href': href, title: linkTooltip(href, title) } })
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i

class Builder {
  readonly out: Range<Decoration>[] = []
  /** Replaced ranges; cursor motion skips over them as a unit. */
  readonly atomic: Range<Decoration>[] = []
  readonly doc: Text

  constructor(
    readonly state: EditorState,
    readonly sel: EditorSelection,
    readonly refs: DocRefs,
    readonly docPath: string | null
  ) {
    this.doc = state.doc
  }

  rev(from: number, to: number): boolean {
    return selRevealed(this.sel, from, to)
  }

  lineRev(from: number, to: number): boolean {
    return selLineRevealed(this.sel, this.doc, from, to)
  }

  slice(from: number, to: number): string {
    return this.doc.sliceString(from, to)
  }

  private singleLine(from: number, to: number): boolean {
    return !this.doc.sliceString(from, to).includes('\n')
  }

  hide(from: number, to: number): void {
    if (from < to && this.singleLine(from, to)) this.push(HIDE.range(from, to))
  }

  /** Adds a replace decoration (also registered as an atomic range). */
  push(range: Range<Decoration>): void {
    this.out.push(range)
    this.atomic.push(range)
  }

  mark(from: number, to: number, cls: string): void {
    if (from < to) this.out.push(markDeco(cls).range(from, to))
  }

  line(pos: number, cls: string): void {
    this.out.push(lineDeco(cls).range(this.doc.lineAt(pos).from))
  }

  lines(from: number, to: number, cls: string): void {
    const doc = this.doc
    for (let l = doc.lineAt(from); ; l = doc.line(l.number + 1)) {
      this.out.push(lineDeco(cls).range(l.from))
      if (l.to >= to || l.number >= doc.lines) break
    }
  }

  /** Replaces a single-line range with a widget. Returns false when the range spans lines. */
  replace(from: number, to: number, widget: WidgetType): boolean {
    if (from >= to || !this.singleLine(from, to)) return false
    this.push(Decoration.replace({ widget }).range(from, to))
    return true
  }

  widget(pos: number, widget: WidgetType, side = 1): void {
    this.out.push(Decoration.widget({ widget, side }).range(pos))
  }
}

// ---------------------------------------------------------------------------
// Container lines (blockquotes, lists)
// ---------------------------------------------------------------------------

function decorateContainerLine(b: Builder, line: Line): void {
  const layout = lineLayout(b.state, line)
  if (!layout) return
  let cls = layoutClasses(layout)
  if (layout.marker?.kind === 'task') cls += layout.marker.checked ? ' mp-task-line mp-task-checked' : ' mp-task-line'
  b.out.push(lineDeco(cls, layoutStyle(layout)).range(line.from))
  if (layout.prefixEnd <= line.from) return
  if (layout.marker) {
    const width = layout.hanging > 0 ? layout.hanging : LIST_STEP
    b.push(Decoration.replace({ widget: new ListMarkerWidget(layout.marker, width) }).range(line.from, layout.prefixEnd))
  } else b.push(HIDE.range(line.from, layout.prefixEnd))
}

const CALLOUT_RE = /^(\s*)\[!([A-Za-z]+)\]([+-]?)/

function callout(b: Builder, node: SyntaxNodeRef): void {
  const firstLine = b.doc.lineAt(node.from)
  const afterMark = node.from + 1
  const m = CALLOUT_RE.exec(b.slice(afterMark, firstLine.to))
  if (!m) return
  const type = m[2].toLowerCase()
  const from = afterMark + m[1].length
  const to = afterMark + m[0].length
  b.line(firstLine.from, 'mp-callout-title-line')
  if (b.lineRev(firstLine.from, firstLine.to)) {
    b.mark(from, to, 'mp-mark mp-callout-marker')
    b.mark(to, firstLine.to, 'mp-callout-custom-title')
    return
  }
  let hideTo = to
  while (hideTo < firstLine.to && /[ \t]/.test(b.slice(hideTo, hideTo + 1))) hideTo++
  const hasTitle = hideTo < firstLine.to
  b.replace(from, hideTo, new CalloutTitleWidget(type, !hasTitle))
  if (hasTitle) b.mark(hideTo, firstLine.to, 'mp-callout-custom-title')
}

// ---------------------------------------------------------------------------
// Block-level elements handled inline
// ---------------------------------------------------------------------------

function atxHeading(b: Builder, node: SyntaxNodeRef, level: number): void {
  const line = b.doc.lineAt(node.from)
  b.out.push(lineDeco(`mp-h mp-h${level}`).range(line.from))
  const revealed = b.lineRev(line.from, line.to)
  const text = line.text
  for (let c = node.node.firstChild; c; c = c.nextSibling) {
    if (c.name !== 'HeaderMark') continue
    if (c.from === node.from) {
      let end = c.to
      while (end < line.to && (text[end - line.from] === ' ' || text[end - line.from] === '\t')) end++
      if (revealed) b.mark(c.from, c.to, 'mp-mark mp-heading-mark')
      else b.hide(c.from, end)
    } else {
      let start = c.from
      while (start > node.from && (text[start - 1 - line.from] === ' ' || text[start - 1 - line.from] === '\t')) start--
      if (revealed) b.mark(c.from, c.to, 'mp-mark mp-heading-mark')
      else b.hide(start, c.to)
    }
  }
}

function setextHeading(b: Builder, node: SyntaxNodeRef): void {
  const level = node.name.endsWith('1') ? 1 : 2
  const mark = node.node.getChild('HeaderMark')
  const doc = b.doc
  const first = doc.lineAt(node.from)
  const underline = mark ? doc.lineAt(mark.from) : null
  const lastContent = underline && underline.number > first.number ? underline.number - 1 : doc.lineAt(node.to).number
  for (let i = first.number; i <= lastContent; i++) b.out.push(lineDeco(`mp-h mp-h${level}`).range(doc.line(i).from))
  if (underline && mark && b.lineRev(node.from, node.to)) {
    b.line(underline.from, 'mp-setext-underline')
    b.mark(mark.from, mark.to, 'mp-mark')
  }
}

function horizontalRule(b: Builder, node: SyntaxNodeRef): void {
  const line = b.doc.lineAt(node.from)
  b.line(line.from, 'mp-hr-line')
  if (b.lineRev(line.from, line.to) || !b.replace(node.from, node.to, HR)) b.mark(node.from, node.to, 'mp-mark mp-hr-src')
}

function footnoteDefinition(b: Builder, node: SyntaxNodeRef): void {
  b.lines(node.from, node.to, 'mp-footnote-def')
  const label = node.node.getChild('FootnoteDefinitionLabel')
  if (label) b.mark(label.from, label.to, 'mp-footnote-label')
}

// ---------------------------------------------------------------------------
// Inline elements
// ---------------------------------------------------------------------------

function inlineMarks(b: Builder, node: SyntaxNodeRef, cls: string, markName: string): void {
  const revealed = b.rev(node.from, node.to)
  b.mark(node.from, node.to, cls)
  for (let c = node.node.firstChild; c; c = c.nextSibling) {
    if (c.name !== markName) continue
    if (revealed) b.mark(c.from, c.to, 'mp-mark')
    else b.hide(c.from, c.to)
  }
}

function inlineCode(b: Builder, node: SyntaxNodeRef): void {
  const marks = node.node.getChildren('CodeMark')
  if (marks.length < 2) {
    b.mark(node.from, node.to, 'mp-code')
    return
  }
  const open = marks[0]
  const close = marks[marks.length - 1]
  if (b.rev(node.from, node.to)) {
    b.mark(node.from, node.to, 'mp-code mp-code-src')
    b.mark(open.from, open.to, 'mp-mark')
    b.mark(close.from, close.to, 'mp-mark')
  } else {
    b.hide(open.from, open.to)
    b.hide(close.from, close.to)
    b.mark(open.to, close.from, 'mp-code')
  }
}

interface Destination {
  href: string
  title: string
}

/** Resolves the destination of a Link/Image node; null when it's a reference to an undefined label. */
function destination(b: Builder, n: SyntaxNode, marks: SyntaxNode[], textFrom: number, textTo: number): Destination | null {
  const urlNode = n.getChild('URL')
  const titleNode = n.getChild('LinkTitle')
  const labelNode = n.getChild('LinkLabel')
  if (urlNode) {
    return {
      href: cleanDestination(b.slice(urlNode.from, urlNode.to)),
      title: titleNode ? b.slice(titleNode.from + 1, titleNode.to - 1) : ''
    }
  }
  if (marks.length > 2 && !labelNode) return { href: '', title: '' }
  const key = labelNode ? normalizeLabel(b.slice(labelNode.from + 1, labelNode.to - 1)) : ''
  const ref = b.refs.links.get(key || normalizeLabel(b.slice(textFrom, textTo)))
  return ref ? { href: ref.url, title: ref.title } : null
}

function link(b: Builder, node: SyntaxNodeRef): void {
  const n = node.node
  const marks = n.getChildren('LinkMark')
  if (marks.length < 2) return
  const textFrom = marks[0].to
  const textTo = marks[1].from
  const dest = destination(b, n, marks, textFrom, textTo)
  if (!dest) return
  if (textTo > textFrom) b.out.push(linkMark(dest.href, dest.title).range(textFrom, textTo))
  if (b.rev(node.from, node.to) || textTo <= textFrom) {
    b.mark(node.from, textFrom, 'mp-mark')
    b.mark(textTo, node.to, 'mp-mark mp-link-dest')
  } else {
    b.hide(node.from, textFrom)
    b.hide(textTo, node.to)
  }
}

function image(b: Builder, node: SyntaxNodeRef): void {
  const n = node.node
  const marks = n.getChildren('LinkMark')
  if (marks.length < 2) return
  const altFrom = marks[0].to
  const altTo = marks[1].from
  const dest = destination(b, n, marks, altFrom, altTo)
  if (!dest) return
  const alt = unescapeMarkdown(b.slice(altFrom, altTo))
  const url = resolveResourceUrl(dest.href, b.docPath)
  if (!b.rev(node.from, node.to) && b.replace(node.from, node.to, new ImageWidget(url, dest.href, alt, dest.title, NO_ATTRS, false, node.to - node.from))) return
  b.mark(node.from, node.to, 'mp-image-src')
  b.widget(node.to, new ImageWidget(url, dest.href, alt, dest.title, NO_ATTRS, true, 0))
}

function autolink(b: Builder, node: SyntaxNodeRef): void {
  const n = node.node
  const url = n.getChild('URL')
  if (!url) return
  const raw = b.slice(url.from, url.to)
  const href = SCHEME_RE.test(raw) ? raw : raw.includes('@') ? `mailto:${raw}` : raw
  b.out.push(linkMark(href, '').range(url.from, url.to))
  const revealed = b.rev(node.from, node.to)
  for (let c = n.firstChild; c; c = c.nextSibling) {
    if (c.name !== 'LinkMark') continue
    if (revealed) b.mark(c.from, c.to, 'mp-mark')
    else b.hide(c.from, c.to)
  }
}

function bareUrl(b: Builder, node: SyntaxNodeRef): void {
  const parent = node.node.parent?.name
  if (parent === 'Link' || parent === 'Image' || parent === 'Autolink' || parent === 'LinkReference') return
  const raw = b.slice(node.from, node.to)
  const href = /^www\./i.test(raw) ? `http://${raw}` : !SCHEME_RE.test(raw) && raw.includes('@') ? `mailto:${raw}` : raw
  b.out.push(linkMark(href, '').range(node.from, node.to))
}

function inlineMath(b: Builder, node: SyntaxNodeRef): void {
  const marks = node.node.getChildren('InlineMathMark')
  if (marks.length < 2) return
  const open = marks[0]
  const close = marks[marks.length - 1]
  const tex = b.slice(open.to, close.from)
  if (!b.rev(node.from, node.to) && b.replace(node.from, node.to, new MathWidget(tex, 'inline', close.from - node.from))) return
  b.mark(node.from, node.to, 'mp-math-src')
  b.mark(open.from, open.to, 'mp-mark')
  b.mark(close.from, close.to, 'mp-mark')
}

const entityCache = new Map<string, string>()
function decodeEntity(src: string): string {
  let v = entityCache.get(src)
  if (v === undefined) {
    const ta = document.createElement('textarea')
    ta.innerHTML = src
    v = ta.value
    entityCache.set(src, v)
  }
  return v
}

function decodeAttr(value: string): string {
  return value.includes('&') ? value.replace(/&(?:[a-zA-Z][a-zA-Z0-9]*|#[0-9]+|#x[0-9a-fA-F]+);/g, (m) => decodeEntity(m)) : value
}

function entity(b: Builder, node: SyntaxNodeRef): void {
  const src = b.slice(node.from, node.to)
  const ch = decodeEntity(src)
  if (ch === src || b.rev(node.from, node.to) || !b.replace(node.from, node.to, new TextWidget(ch, 'mp-entity', src))) b.mark(node.from, node.to, 'mp-entity-src')
}

function escape(b: Builder, node: SyntaxNodeRef): void {
  if (b.rev(node.from, node.to)) b.mark(node.from, node.from + 1, 'mp-mark')
  else b.hide(node.from, node.from + 1)
}

function hardBreak(b: Builder, node: SyntaxNodeRef): void {
  if (b.slice(node.from, node.from + 1) !== '\\') return
  if (b.rev(node.from, node.from + 1)) b.mark(node.from, node.from + 1, 'mp-mark')
  else b.hide(node.from, node.from + 1)
}

function emoji(b: Builder, node: SyntaxNodeRef): void {
  const name = b.slice(node.from + 1, node.to - 1)
  const e = emojiFor(name)
  if (!e) return
  if (b.rev(node.from, node.to) || !b.replace(node.from, node.to, new TextWidget(e, 'mp-emoji', `:${name}:`))) b.mark(node.from, node.to, 'mp-emoji-src')
}

function footnoteReference(b: Builder, node: SyntaxNodeRef): void {
  const n = node.node
  const label = n.getChild('FootnoteLabel')
  if (!label) return
  const name = b.slice(label.from, label.to)
  const def = b.refs.footnotes.get(name)
  const revealed = b.rev(node.from, node.to)
  const cls = 'mp-footnote-ref' + (revealed ? ' mp-footnote-ref-src' : '') + (def === undefined ? ' mp-footnote-missing' : '')
  const title = def !== undefined ? `${def.length > 300 ? def.slice(0, 300) + '…' : def}\n${t('{0}+click to jump to the note', MOD_KEY)}` : t('Footnote is not defined')
  b.out.push(Decoration.mark({ class: cls, attributes: { 'data-footnote': name, title } }).range(label.from, label.to))
  for (let c = n.firstChild; c; c = c.nextSibling) {
    if (c.name !== 'FootnoteMark') continue
    if (revealed) b.mark(c.from, c.to, 'mp-mark')
    else b.hide(c.from, c.to)
  }
}

// ---------------------------------------------------------------------------
// Inline HTML: pair tags within a block and render their effect
// ---------------------------------------------------------------------------

interface HtmlTag {
  from: number
  to: number
  name: string
  closing: boolean
  selfClosing: boolean
  attrs: Record<string, string>
}

const VOID_TAGS = new Set(['br', 'img', 'hr', 'wbr', 'input', 'source', 'track', 'area', 'col', 'embed', 'meta', 'link', 'param'])
const INLINE_HTML = new Set([
  'u', 'ins', 'del', 's', 'strike', 'b', 'strong', 'i', 'em', 'mark', 'kbd', 'sub', 'sup', 'small', 'big', 'code', 'var', 'samp', 'q', 'cite', 'abbr', 'span', 'dfn', 'time', 'bdi', 'bdo', 'tt'
])
const INLINE_WRAPPERS = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough', 'Highlight', 'Link', 'Subscript', 'Superscript'])
const TAG_RE = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)\s*>$/s
const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const FONT_SIZES: Record<string, string> = { '1': 'x-small', '2': 'small', '3': 'medium', '4': 'large', '5': 'x-large', '6': 'xx-large', '7': 'xxx-large' }

function parseTag(src: string, from: number): HtmlTag | null {
  const m = TAG_RE.exec(src)
  if (!m) return null
  const name = m[2].toLowerCase()
  const attrs: Record<string, string> = {}
  if (m[3]) for (const a of m[3].matchAll(ATTR_RE)) attrs[a[1].toLowerCase()] = decodeAttr(a[2] ?? a[3] ?? a[4] ?? '')
  return { from, to: from + src.length, name, closing: m[1] === '/', selfClosing: m[4] === '/' || VOID_TAGS.has(name), attrs }
}

function collectHtmlTags(node: SyntaxNode, out: SyntaxNode[]): void {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === 'HTMLTag') out.push(c)
    else if (INLINE_WRAPPERS.has(c.name)) collectHtmlTags(c, out)
  }
}

function cleanAttrs(attrs: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(attrs)) if (v) out[k] = v
  return out
}

const CSS_VALUE = /^[#a-zA-Z0-9(),.\s%'"-]+$/

function htmlMarkDeco(tag: HtmlTag): Decoration {
  const style = tag.attrs.style ? sanitizeInlineStyle(tag.attrs.style) : ''
  const title = tag.attrs.title
  switch (tag.name) {
    case 'a': {
      const href = tag.attrs.href ?? ''
      return Decoration.mark({ class: href ? 'mp-link' : 'mp-html-a', attributes: cleanAttrs({ 'data-href': href, title: linkTooltip(href, title), style }) })
    }
    case 'font': {
      const parts: string[] = []
      const { color, face, size } = tag.attrs
      if (color && CSS_VALUE.test(color)) parts.push(`color: ${color}`)
      if (face && CSS_VALUE.test(face)) parts.push(`font-family: ${face}`)
      if (size && FONT_SIZES[size]) parts.push(`font-size: ${FONT_SIZES[size]}`)
      if (style) parts.push(style)
      return Decoration.mark({ class: 'mp-html-font', attributes: cleanAttrs({ style: parts.join('; '), title }) })
    }
    case 'center':
      return Decoration.mark({ class: 'mp-html-center', attributes: cleanAttrs({ style, title }) })
    default:
      if (INLINE_HTML.has(tag.name)) return Decoration.mark({ tagName: tag.name, class: `mp-html-${tag.name}`, attributes: cleanAttrs({ style, title }) })
      return Decoration.mark({ class: 'mp-html-inline', attributes: cleanAttrs({ style, title }) })
  }
}

function pairedTag(b: Builder, open: HtmlTag, close: HtmlTag): void {
  if (b.rev(open.from, close.to)) {
    b.mark(open.from, open.to, 'mp-html-tag')
    b.mark(close.from, close.to, 'mp-html-tag')
  } else {
    b.hide(open.from, open.to)
    b.hide(close.from, close.to)
  }
  if (close.from > open.to) b.out.push(htmlMarkDeco(open).range(open.to, close.from))
}

function voidTag(b: Builder, tag: HtmlTag): void {
  const revealed = b.rev(tag.from, tag.to)
  if (tag.name === 'br') {
    if (revealed || !b.replace(tag.from, tag.to, BR)) b.mark(tag.from, tag.to, 'mp-html-tag')
    return
  }
  if (tag.name === 'img') {
    const src = tag.attrs.src ?? ''
    const url = resolveResourceUrl(src, b.docPath)
    const attrs: ImageAttrs = {
      width: tag.attrs.width,
      height: tag.attrs.height,
      style: tag.attrs.style ? sanitizeInlineStyle(tag.attrs.style) : undefined,
      align: tag.attrs.align
    }
    const alt = tag.attrs.alt ?? ''
    const title = tag.attrs.title ?? ''
    if (!revealed && b.replace(tag.from, tag.to, new ImageWidget(url, src, alt, title, attrs, false, tag.to - tag.from))) return
    b.mark(tag.from, tag.to, 'mp-html-tag')
    b.widget(tag.to, new ImageWidget(url, src, alt, title, attrs, true, 0))
    return
  }
  b.mark(tag.from, tag.to, 'mp-html-tag')
}

function inlineHtml(b: Builder, block: SyntaxNode): void {
  const nodes: SyntaxNode[] = []
  collectHtmlTags(block, nodes)
  if (!nodes.length) return
  const stack: HtmlTag[] = []
  for (const n of nodes) {
    const tag = parseTag(b.slice(n.from, n.to), n.from)
    if (!tag) {
      b.mark(n.from, n.to, 'mp-html-tag')
      continue
    }
    if (tag.closing) {
      let i = stack.length - 1
      while (i >= 0 && stack[i].name !== tag.name) i--
      if (i < 0) {
        b.mark(tag.from, tag.to, 'mp-html-tag')
        continue
      }
      for (let j = stack.length - 1; j > i; j--) b.mark(stack[j].from, stack[j].to, 'mp-html-tag')
      const open = stack[i]
      stack.length = i
      pairedTag(b, open, tag)
    } else if (tag.selfClosing) voidTag(b, tag)
    else stack.push(tag)
  }
  for (const t of stack) b.mark(t.from, t.to, 'mp-html-tag')
}

// ---------------------------------------------------------------------------
// Tree walk
// ---------------------------------------------------------------------------

const SKIP_BLOCKS = new Set(['FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock', 'ProcessingInstructionBlock', 'FrontMatter', 'BlockMath', 'TableOfContents', 'TableDelimiter', 'HTMLTag'])

function enterNode(b: Builder, node: SyntaxNodeRef): boolean {
  const name = node.name
  if (SKIP_BLOCKS.has(name)) return false
  switch (name) {
    case 'Blockquote':
      callout(b, node)
      return true
    case 'Paragraph':
    case 'Task':
    case 'TableCell':
      inlineHtml(b, node.node)
      return true
    case 'SetextHeading1':
    case 'SetextHeading2':
      setextHeading(b, node)
      inlineHtml(b, node.node)
      return true
    case 'LinkReference':
      b.lines(node.from, node.to, 'mp-linkref')
      return false
    case 'FootnoteDefinition':
      footnoteDefinition(b, node)
      inlineHtml(b, node.node)
      return true
    case 'HorizontalRule':
      horizontalRule(b, node)
      return false
    case 'Emphasis':
      inlineMarks(b, node, 'mp-em', 'EmphasisMark')
      return true
    case 'StrongEmphasis':
      inlineMarks(b, node, 'mp-strong', 'EmphasisMark')
      return true
    case 'Strikethrough':
      inlineMarks(b, node, 'mp-strike', 'StrikethroughMark')
      return true
    case 'Highlight':
      inlineMarks(b, node, 'mp-highlight', 'HighlightMark')
      return true
    case 'Subscript':
      inlineMarks(b, node, 'mp-sub', 'SubscriptMark')
      return true
    case 'Superscript':
      inlineMarks(b, node, 'mp-sup', 'SuperscriptMark')
      return true
    case 'InlineCode':
      inlineCode(b, node)
      return false
    case 'Link':
      link(b, node)
      return true
    case 'Image':
      image(b, node)
      return false
    case 'Autolink':
      autolink(b, node)
      return false
    case 'URL':
      bareUrl(b, node)
      return false
    case 'InlineMath':
      inlineMath(b, node)
      return false
    case 'Entity':
      entity(b, node)
      return false
    case 'Escape':
      escape(b, node)
      return false
    case 'HardBreak':
      hardBreak(b, node)
      return false
    case 'Emoji':
      emoji(b, node)
      return false
    case 'FootnoteReference':
      footnoteReference(b, node)
      return false
    case 'Comment':
      b.mark(node.from, node.to, 'mp-comment')
      return false
    default:
      if (name.startsWith('ATXHeading')) {
        atxHeading(b, node, Number(name.slice(10)))
        inlineHtml(b, node.node)
      }
      return true
  }
}

interface InlineResult {
  decorations: DecorationSet
  atomic: DecorationSet
}

const EMPTY: InlineResult = { decorations: Decoration.none, atomic: Decoration.none }

function buildInline(view: EditorView, sel: EditorSelection): InlineResult {
  const { state } = view
  const ranges = view.visibleRanges
  if (!ranges.length) return EMPTY
  const b = new Builder(state, sel, state.field(docRefsField), state.field(docContextField).docPath)
  const from = ranges[0].from
  const to = ranges[ranges.length - 1].to
  const doc = state.doc
  for (let pos = from; pos <= to; ) {
    const line = doc.lineAt(pos)
    decorateContainerLine(b, line)
    pos = line.to + 1
  }
  syntaxTree(state).iterate({ from, to, mode: IterMode.IgnoreMounts, enter: (node) => enterNode(b, node) })
  return { decorations: Decoration.set(b.out, true), atomic: Decoration.set(b.atomic, true) }
}

const inlinePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    atomic: DecorationSet
    revealSel: EditorSelection

    constructor(view: EditorView) {
      this.revealSel = view.state.selection
      ;({ decorations: this.decorations, atomic: this.atomic } = buildInline(view, this.revealSel))
    }

    update(u: ViewUpdate): void {
      const frozen = u.state.field(mouseSelectingField, false) ?? false
      let selChanged = false
      if (u.docChanged) this.revealSel = this.revealSel.map(u.changes)
      if (!frozen && !this.revealSel.eq(u.state.selection)) {
        this.revealSel = u.state.selection
        selChanged = true
      }
      if (
        selChanged ||
        u.docChanged ||
        u.viewportChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        u.startState.field(docRefsField) !== u.state.field(docRefsField) ||
        u.startState.field(docContextField) !== u.state.field(docContextField)
      ) {
        ;({ decorations: this.decorations, atomic: this.atomic } = buildInline(u.view, this.revealSel))
      }
    }
  },
  { decorations: (v) => v.decorations }
)

const MAY_HAVE_PREFIX = /^[ \t>*+\-0-9]/

/**
 * Keeps the cursor out of hidden container prefixes (`> `, list markers, indentation).
 * Moving left from the start of the content jumps to the end of the previous line.
 */
const containerPrefixCursor = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || !tr.selection) return tr
  const state = tr.startState
  const sel = tr.selection
  let changed = false
  const ranges = sel.ranges.map((r, i) => {
    const line = state.doc.lineAt(r.head)
    if (!MAY_HAVE_PREFIX.test(line.text)) return r
    const layout = lineLayout(state, line)
    if (!layout || layout.prefixEnd <= r.head || layout.prefixEnd === line.from) return r
    const prev = state.selection.ranges[i] ?? state.selection.main
    let target = layout.prefixEnd
    // Moving left out of the content start continues at the end of the previous line.
    if (prev.head === layout.prefixEnd && r.head < prev.head && line.number > 1 && !tr.isUserEvent('select.pointer')) target = line.from - 1
    changed = true
    return r.empty ? EditorSelection.cursor(target) : EditorSelection.range(r.anchor, target)
  })
  return changed ? [tr, { selection: EditorSelection.create(ranges, sel.mainIndex), sequential: true }] : tr
})

export function inlinePreview(): Extension {
  return [
    docRefsField,
    inlinePreviewPlugin,
    EditorView.atomicRanges.of((view) => view.plugin(inlinePreviewPlugin)?.atomic ?? Decoration.none),
    containerPrefixCursor
  ]
}
