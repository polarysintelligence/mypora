import { t } from '@shared/i18n'
import { EditorView, WidgetType } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { IterMode } from '@lezer/common'
import { renderMath } from '../../render/math'
import { cachedDiagram, diagramHeight, diagramKey, rememberDiagramHeight, remotePermission, renderDiagram, type DiagramOptions, type DiagramResult } from '../../render/diagrams'
import { sanitizeHtml } from '../../render/html'
import { lineLayout, type LineMarker } from './layout'
import { calloutTitle, escapeHtml } from './shared'

export { calloutTitle }

/** Moves the cursor into the source of a rendered element (revealing it) and focuses the editor. */
export function placeCursor(view: EditorView, pos: number): void {
  const at = Math.max(0, Math.min(pos, view.state.doc.length))
  view.dispatch({ selection: { anchor: at }, userEvent: 'select.reveal' })
  view.focus()
}

/** Position of the first content line of a multi-line block whose first line contains `from`. */
function secondLineStart(view: EditorView, from: number): number {
  const doc = view.state.doc
  const line = doc.lineAt(from)
  if (line.number >= doc.lines) return line.to
  const next = doc.line(line.number + 1)
  return lineLayout(view.state, next)?.prefixEnd ?? next.from
}

function applyBlockLayout(el: HTMLElement, layoutClass: string, layoutStyle: string): void {
  if (layoutClass) for (const c of layoutClass.split(' ')) if (c) el.classList.add(c)
  if (layoutStyle) el.setAttribute('style', layoutStyle)
}

const imageHeights = new Map<string, number>()

export interface ImageAttrs {
  width?: string
  height?: string
  style?: string
  align?: string
}

function sameAttrs(a: ImageAttrs, b: ImageAttrs): boolean {
  return a.width === b.width && a.height === b.height && a.style === b.style && a.align === b.align
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly url: string | null,
    readonly rawSrc: string,
    readonly alt: string,
    readonly title: string,
    readonly attrs: ImageAttrs,
    readonly preview: boolean,
    readonly cursorOffset: number
  ) {
    super()
  }

  eq(o: ImageWidget): boolean {
    return o.url === this.url && o.rawSrc === this.rawSrc && o.alt === this.alt && o.title === this.title && o.preview === this.preview && sameAttrs(o.attrs, this.attrs)
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = 'mp-image' + (this.preview ? ' mp-image-preview' : '')
    if (this.attrs.align === 'center') wrap.classList.add('mp-align-center')
    else if (this.attrs.align === 'right') wrap.classList.add('mp-align-right')
    const broken = (): void => {
      wrap.classList.add('mp-image-broken')
      wrap.replaceChildren()
      const icon = document.createElement('span')
      icon.className = 'mp-image-broken-icon'
      const label = document.createElement('span')
      label.className = 'mp-image-broken-label'
      label.textContent = this.alt || this.rawSrc || t('Image')
      wrap.title = this.rawSrc ? t('Image not found: {0}', this.rawSrc) : t('Image has no source')
      wrap.append(icon, label)
    }
    if (!this.url) broken()
    else {
      const img = document.createElement('img')
      img.src = this.url
      img.alt = this.alt
      img.draggable = false
      if (this.title) img.title = this.title
      if (this.attrs.width) img.setAttribute('width', this.attrs.width)
      if (this.attrs.height) img.setAttribute('height', this.attrs.height)
      if (this.attrs.style) img.setAttribute('style', this.attrs.style)
      img.addEventListener('error', broken, { once: true })
      img.addEventListener(
        'load',
        () => {
          if (wrap.offsetHeight) imageHeights.set(this.url!, wrap.offsetHeight)
          view.requestMeasure()
        },
        { once: true }
      )
      wrap.appendChild(img)
    }
    if (!this.preview) {
      wrap.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return
        e.preventDefault()
        placeCursor(view, view.posAtDOM(wrap) + this.cursorOffset)
      })
    }
    return wrap
  }

  get estimatedHeight(): number {
    return (this.url && imageHeights.get(this.url)) || -1
  }

  ignoreEvent(e: Event): boolean {
    return e.type === 'mousedown' || e.type === 'click'
  }
}

export type MathMode = 'inline' | 'block' | 'preview'

/** Display math scrolls inside a body element, so the block itself doesn't clip the quote bars left of it. */
function mathBody(el: HTMLElement): HTMLElement {
  let body = el.querySelector<HTMLElement>(':scope > .mp-math-body')
  if (!body) {
    body = el.appendChild(document.createElement('div'))
    body.className = 'mp-math-body'
  }
  return body
}

export class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly mode: MathMode,
    readonly cursorOffset: number,
    readonly layoutClass = '',
    readonly layoutStyle = ''
  ) {
    super()
  }

  eq(o: MathWidget): boolean {
    return o.tex === this.tex && o.mode === this.mode && o.layoutClass === this.layoutClass && o.layoutStyle === this.layoutStyle
  }

  private fill(el: HTMLElement): void {
    const display = this.mode !== 'inline'
    const body = display ? mathBody(el) : el
    const r = renderMath(this.tex, display)
    el.classList.toggle('mp-math-error', !!r.error)
    if (!this.tex.trim()) {
      body.innerHTML = `<span class="mp-math-empty">${display ? escapeHtml(t('Empty math block')) : '$ $'}</span>`
      return
    }
    if (r.error && !display) {
      el.textContent = this.tex
      el.title = r.error
      return
    }
    body.innerHTML = r.html
    if (r.error) {
      const msg = document.createElement('div')
      msg.className = 'mp-render-error'
      msg.textContent = r.error
      body.appendChild(msg)
    } else el.removeAttribute('title')
  }

  toDOM(view: EditorView): HTMLElement {
    const el: HTMLElement = document.createElement(this.mode === 'inline' ? 'span' : 'div')
    el.className = this.mode === 'inline' ? 'mp-math-inline' : this.mode === 'block' ? 'mp-math-block' : 'mp-math-block mp-math-preview'
    applyBlockLayout(el, this.layoutClass, this.layoutStyle)
    this.fill(el)
    if (this.mode !== 'preview') {
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const from = view.posAtDOM(el)
        placeCursor(view, this.cursorOffset >= 0 ? from + this.cursorOffset : secondLineStart(view, from))
      })
    }
    return el
  }

  updateDOM(dom: HTMLElement): boolean {
    if (this.mode !== 'preview' || !dom.classList.contains('mp-math-preview')) return false
    this.fill(dom)
    return true
  }

  get estimatedHeight(): number {
    return this.mode === 'inline' ? -1 : 60
  }

  ignoreEvent(): boolean {
    return true
  }
}

const DIAGRAM_LABELS: Record<string, string> = {
  mermaid: 'Mermaid',
  graphviz: 'Graphviz',
  flowchart: 'Flowchart',
  plantuml: 'PlantUML',
  echarts: 'ECharts',
  abc: 'ABC notation',
  markmap: 'Markmap',
  math: 'Math'
}

interface DiagramDom extends HTMLElement {
  mpToken?: number
  mpTimer?: ReturnType<typeof setTimeout>
}

let diagramToken = 0

/** Shown in place of a PlantUML diagram until the user allows sending it to the server. */
function permissionRequest({ consent, server }: { consent: 'ask' | 'deny'; server: string }): HTMLElement {
  const box = document.createElement('div')
  box.className = 'mp-permission'
  const title = document.createElement('strong')
  const text = document.createElement('p')
  box.append(title, text)
  if (consent === 'deny') {
    title.textContent = t('PlantUML diagram not drawn')
    text.textContent = t('Sending diagrams to an external server is turned off. You can change this in Settings.')
    return box
  }
  title.textContent = t('This diagram needs your permission')
  text.textContent = t('PlantUML diagrams are drawn by an external server ({0}). If you allow it, the text of the diagram is sent there every time it changes. Nothing has been sent yet.', server)
  const buttons = document.createElement('div')
  buttons.className = 'mp-permission-buttons'
  const button = (label: string, scope: 'document' | 'always'): void => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'btn btn-small'
    b.dataset.scope = scope
    b.textContent = label
    // Don't move the cursor into the diagram's source.
    b.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    b.addEventListener('click', () => remotePermission.grant(scope))
    buttons.append(b)
  }
  button(t('Allow in this document'), 'document')
  button(t('Always allow'), 'always')
  box.append(buttons)
  return box
}

export class DiagramWidget extends WidgetType {
  readonly key: string
  constructor(
    readonly lang: string,
    readonly code: string,
    readonly opts: DiagramOptions,
    readonly preview: boolean,
    readonly layoutClass = '',
    readonly layoutStyle = ''
  ) {
    super()
    this.key = diagramKey(lang, code, opts)
  }

  eq(o: DiagramWidget): boolean {
    return o.key === this.key && o.preview === this.preview && o.layoutClass === this.layoutClass && o.layoutStyle === this.layoutStyle
  }

  private show(el: DiagramDom, result: DiagramResult): void {
    el.classList.toggle('mp-invert-dark', !!result.invertInDark)
    el.classList.remove('mp-diagram-loading')
    const body = el.querySelector('.mp-diagram-body') as HTMLElement
    if (result.blocked) {
      el.classList.remove('mp-diagram-has-error')
      body.replaceChildren(permissionRequest(result.blocked))
    } else if (result.error) {
      el.classList.add('mp-diagram-has-error')
      body.innerHTML = `<div class="mp-render-error"><strong>${escapeHtml(t('{0} error', DIAGRAM_LABELS[this.lang] ?? this.lang))}</strong><pre>${escapeHtml(result.error)}</pre></div>`
    } else {
      el.classList.remove('mp-diagram-has-error')
      body.innerHTML = result.html
    }
    const h = el.offsetHeight
    if (h) rememberDiagramHeight(this.key, h)
  }

  private render(el: DiagramDom, view: EditorView): void {
    const cached = cachedDiagram(this.key)
    if (cached) {
      this.show(el, cached)
      return
    }
    el.classList.add('mp-diagram-loading')
    const token = ++diagramToken
    el.mpToken = token
    void renderDiagram(this.lang, this.code, this.opts).then((res) => {
      if (el.mpToken !== token) return
      this.show(el, res)
      view.requestMeasure()
    })
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div') as DiagramDom
    el.className = `mp-diagram mp-diagram-${this.lang}` + (this.preview ? ' mp-diagram-preview' : '')
    applyBlockLayout(el, this.layoutClass, this.layoutStyle)
    const body = document.createElement('div')
    body.className = 'mp-diagram-body'
    el.appendChild(body)
    const h = diagramHeight(this.key)
    if (h > 0) el.style.minHeight = `${h}px`
    this.render(el, view)
    requestAnimationFrame(() => (el.style.minHeight = ''))
    if (!this.preview) {
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return
        e.preventDefault()
        placeCursor(view, secondLineStart(view, view.posAtDOM(el)))
      })
    }
    return el
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const el = dom as DiagramDom
    if (!el.classList.contains(`mp-diagram-${this.lang}`) || el.classList.contains('mp-diagram-preview') !== this.preview) return false
    applyBlockLayout(el, this.layoutClass, this.layoutStyle)
    if (el.mpTimer) clearTimeout(el.mpTimer)
    const cached = cachedDiagram(this.key)
    if (cached) {
      el.mpToken = ++diagramToken
      this.show(el, cached)
      return true
    }
    // Typing in the source: debounce and keep the previous rendering until the new one is ready.
    el.mpTimer = setTimeout(() => this.render(el, view), 250)
    return true
  }

  destroy(dom: HTMLElement): void {
    const el = dom as DiagramDom
    if (el.mpTimer) clearTimeout(el.mpTimer)
    el.mpToken = -1
  }

  get estimatedHeight(): number {
    const h = diagramHeight(this.key)
    return h > 0 ? h : 160
  }

  ignoreEvent(): boolean {
    return true
  }
}

export class HtmlBlockWidget extends WidgetType {
  constructor(
    readonly html: string,
    readonly docPath: string | null,
    readonly preview: boolean,
    readonly layoutClass = '',
    readonly layoutStyle = ''
  ) {
    super()
  }

  eq(o: HtmlBlockWidget): boolean {
    return o.html === this.html && o.docPath === this.docPath && o.preview === this.preview && o.layoutClass === this.layoutClass && o.layoutStyle === this.layoutStyle
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div')
    el.className = 'mp-html-block' + (this.preview ? ' mp-html-preview' : '')
    applyBlockLayout(el, this.layoutClass, this.layoutStyle)
    // The body scrolls wide content, so the block itself doesn't clip the quote bars left of it.
    const body = el.appendChild(document.createElement('div'))
    body.className = 'mp-html-body'
    body.innerHTML = sanitizeHtml(this.html, { docPath: this.docPath })
    if (!el.textContent?.trim() && !el.querySelector('img,video,audio,iframe,svg,hr,table')) el.classList.add('mp-html-empty')
    for (const img of el.querySelectorAll('img')) img.addEventListener('load', () => view.requestMeasure(), { once: true })
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (target.closest('summary, video, audio, iframe, input, button, select, textarea')) return
      if (this.preview) {
        e.preventDefault()
        return
      }
      e.preventDefault()
      placeCursor(view, view.posAtDOM(el))
    })
    el.addEventListener('toggle', () => view.requestMeasure(), true)
    return el
  }

  get estimatedHeight(): number {
    return 40
  }

  ignoreEvent(): boolean {
    return true
  }
}

function findFencedCode(view: EditorView, pos: number): { code: string; from: number; to: number } | null {
  let node = syntaxTree(view.state).resolveInner(pos, 1)
  for (let n: typeof node | null = node; n; n = n.parent) {
    if (n.name === 'FencedCode' || n.name === 'FrontMatter') {
      node = n
      const texts: string[] = []
      const cursor = n.cursor(IterMode.IgnoreMounts)
      if (cursor.firstChild()) {
        do {
          if (cursor.name === 'CodeText' || cursor.name === 'FrontMatterContent') texts.push(view.state.sliceDoc(cursor.from, cursor.to))
        } while (cursor.nextSibling())
      }
      return { code: texts.join(''), from: n.from, to: n.to }
    }
  }
  return null
}

export class CodeFenceWidget extends WidgetType {
  constructor(
    readonly kind: 'open' | 'close',
    readonly label: string,
    readonly layoutClass = '',
    readonly layoutStyle = ''
  ) {
    super()
  }

  eq(o: CodeFenceWidget): boolean {
    return o.kind === this.kind && o.label === this.label && o.layoutClass === this.layoutClass && o.layoutStyle === this.layoutStyle
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div')
    el.className = this.kind === 'open' ? 'mp-code-fence mp-code-header' : 'mp-code-fence mp-code-footer'
    applyBlockLayout(el, this.layoutClass, this.layoutStyle)
    if (this.kind === 'open') {
      const lang = document.createElement('span')
      lang.className = 'mp-code-lang'
      lang.textContent = this.label
      const copy = document.createElement('button')
      copy.className = 'mp-code-copy'
      copy.type = 'button'
      copy.textContent = t('Copy')
      copy.title = t('Copy code')
      copy.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const found = findFencedCode(view, view.posAtDOM(el))
        if (!found) return
        void window.mypora.writeClipboard({ text: found.code.replace(/\n$/, '') })
        copy.textContent = t('Copied')
        setTimeout(() => (copy.textContent = t('Copy')), 1200)
      })
      el.append(lang, copy)
    }
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.defaultPrevented) return
      e.preventDefault()
      const from = view.posAtDOM(el)
      const line = view.state.doc.lineAt(from)
      placeCursor(view, this.kind === 'open' ? line.to : Math.max(line.from, (lineLayout(view.state, line)?.prefixEnd ?? line.from)))
    })
    return el
  }

  ignoreEvent(): boolean {
    return true
  }
}

export class ListMarkerWidget extends WidgetType {
  constructor(
    readonly marker: LineMarker,
    readonly width: number
  ) {
    super()
  }

  eq(o: ListMarkerWidget): boolean {
    return o.marker.kind === this.marker.kind && o.marker.text === this.marker.text && o.marker.checked === this.marker.checked && o.width === this.width
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span')
    el.className = `mp-list-marker mp-list-${this.marker.kind}`
    el.style.width = `calc(var(--mp-u) * ${this.width})`
    if (this.marker.kind === 'task') {
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.className = 'mp-task-box'
      box.checked = this.marker.checked
      box.tabIndex = -1
      box.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const line = view.state.doc.lineAt(view.posAtDOM(el))
        const layout = lineLayout(view.state, line)
        const at = layout?.marker?.taskFrom ?? -1
        if (at < 0) return
        const cur = view.state.sliceDoc(at + 1, at + 2)
        view.dispatch({ changes: { from: at + 1, to: at + 2, insert: cur === ' ' ? 'x' : ' ' }, userEvent: 'input.task' })
      })
      box.addEventListener('click', (e) => e.preventDefault())
      el.appendChild(box)
    } else {
      const inner = document.createElement('span')
      inner.className = this.marker.kind === 'bullet' ? `mp-bullet mp-bullet-${(this.marker.depth - 1) % 3}` : 'mp-ordinal'
      inner.textContent = this.marker.text
      el.appendChild(inner)
    }
    return el
  }

  ignoreEvent(e: Event): boolean {
    return (e.target as HTMLElement).classList?.contains('mp-task-box') ?? false
  }
}

export class HrWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'mp-hr'
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

export class TextWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly className: string,
    readonly title = ''
  ) {
    super()
  }
  eq(o: TextWidget): boolean {
    return o.text === this.text && o.className === this.className && o.title === this.title
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = this.className
    el.textContent = this.text
    if (this.title) el.title = this.title
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

export class LineBreakWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'mp-br'
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

export class CalloutTitleWidget extends WidgetType {
  constructor(
    readonly type: string,
    readonly showTitle: boolean
  ) {
    super()
  }
  eq(o: CalloutTitleWidget): boolean {
    return o.type === this.type && o.showTitle === this.showTitle
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = `mp-callout-title mp-callout-title-${this.type}`
    const icon = document.createElement('span')
    icon.className = 'mp-callout-icon'
    el.appendChild(icon)
    if (this.showTitle) {
      const title = document.createElement('span')
      title.textContent = calloutTitle(this.type)
      el.appendChild(title)
    }
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

export interface TocItem {
  level: number
  text: string
  pos: number
}

export class TocWidget extends WidgetType {
  private readonly sig: string
  constructor(
    readonly items: TocItem[],
    readonly layoutClass = '',
    readonly layoutStyle = ''
  ) {
    super()
    this.sig = items.map((i) => `${i.level}:${i.text}`).join('\n')
  }

  eq(o: TocWidget): boolean {
    return o.sig === this.sig && o.layoutClass === this.layoutClass && o.layoutStyle === this.layoutStyle
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    if (!dom.classList.contains('mp-toc')) return false
    this.fill(dom, view)
    return true
  }

  private fill(el: HTMLElement, view: EditorView): void {
    el.replaceChildren()
    if (!this.items.length) {
      const empty = document.createElement('div')
      empty.className = 'mp-toc-empty'
      empty.textContent = t('Table of contents — it fills in as you add headings')
      el.appendChild(empty)
      return
    }
    const min = Math.min(...this.items.map((i) => i.level))
    this.items.forEach((item, index) => {
      const a = document.createElement('div')
      a.className = `mp-toc-item mp-toc-level-${item.level - min + 1}`
      a.textContent = item.text
      a.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        // Positions may have moved since the widget was created; look the heading up by index.
        const target = this.items[index]
        const pos = Math.min(target.pos, view.state.doc.length)
        view.dispatch({ selection: { anchor: view.state.doc.lineAt(pos).to }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 60 }) })
        view.focus()
      })
      el.appendChild(a)
    })
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div')
    el.className = 'mp-toc'
    applyBlockLayout(el, this.layoutClass, this.layoutStyle)
    this.fill(el, view)
    el.addEventListener('mousedown', (e) => {
      if (e.defaultPrevented || e.button !== 0) return
      e.preventDefault()
      placeCursor(view, view.state.doc.lineAt(view.posAtDOM(el)).to)
    })
    return el
  }

  ignoreEvent(): boolean {
    return true
  }
}

/** Collapsed table delimiter row / other hidden multi-line ranges render nothing. */
export class EmptyBlockWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = 'mp-empty-block'
    return el
  }
  get estimatedHeight(): number {
    return 0
  }
}
