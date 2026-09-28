import { StateField, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, showTooltip, type Tooltip } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { isMarkdownPath } from '@shared/types'
import { docContextField, mouseSelection, resolveLocalPath, slugify } from './shared'
import { inlinePreview, docRefsField } from './inline'
import { blockPreview } from './blocks'
import { tables } from './tables'
import { renderMath } from '../../render/math'
import { collectHeadings } from '../headings'

export { setDocContext, docContextField, type DocContext } from './shared'
export { enterableBlocks } from './blocks'
export { runTableCommand, insertTable, cellContext, findTable } from './tables'

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

function modKey(e: MouseEvent | KeyboardEvent): boolean {
  return IS_MAC ? e.metaKey : e.ctrlKey
}

/** Scrolls to the heading (or HTML anchor) a `#fragment` link points at. */
function jumpToFragment(view: EditorView, fragment: string): boolean {
  let id = fragment
  try {
    id = decodeURIComponent(fragment)
  } catch {
    // keep raw
  }
  if (!id) {
    view.dispatch({ selection: { anchor: 0 }, effects: EditorView.scrollIntoView(0, { y: 'start' }) })
    return true
  }
  const headings = collectHeadings(view.state)
  const lower = id.toLowerCase()
  const slug = slugify(id)
  const target = headings.find((h) => h.slug === id) ?? headings.find((h) => h.slug.toLowerCase() === lower) ?? headings.find((h) => h.slug === slug)
  let pos = target?.to ?? -1
  if (pos < 0) {
    const text = view.state.doc.toString()
    const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const m = new RegExp(`<[a-zA-Z][^>]*\\s(?:id|name)\\s*=\\s*["']?${esc}["'\\s>]`).exec(text)
    if (m) pos = m.index
    else {
      const fn = /^fn:?(.+)$/.exec(id)
      if (fn) {
        const def = view.state.field(docRefsField, false)?.footnotes.has(fn[1])
        if (def) return jumpToFootnote(view, fn[1])
      }
    }
  }
  if (pos < 0) return false
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 60 }), userEvent: 'select.jump' })
  view.focus()
  return true
}

function jumpToFootnote(view: EditorView, name: string): boolean {
  let found = -1
  syntaxTree(view.state).iterate({
    enter: (n) => {
      if (found >= 0) return false
      if (n.name === 'FootnoteDefinitionLabel') {
        if (view.state.sliceDoc(n.from + 2, n.to - 2) === name) found = n.to
        return false
      }
      if (n.name === 'Paragraph' || n.name === 'FencedCode' || n.name === 'Table') return false
      return undefined
    }
  })
  if (found < 0) return false
  view.dispatch({ selection: { anchor: found }, effects: EditorView.scrollIntoView(found, { y: 'center' }), userEvent: 'select.jump' })
  view.focus()
  return true
}

/** Opens a link target: in-document anchors, web/mail links, Markdown files (in Mypora) or other files. */
export function openLink(view: EditorView, rawHref: string): void {
  const href = rawHref.trim()
  if (!href) return
  if (href.startsWith('#')) {
    jumpToFragment(view, href.slice(1))
    return
  }
  if (/^(https?:|mailto:|tel:)/i.test(href)) {
    void window.mypora.openExternal(href)
    return
  }
  if (/^www\./i.test(href)) {
    void window.mypora.openExternal('https://' + href)
    return
  }
  const { docPath } = view.state.field(docContextField)
  const path = resolveLocalPath(href, docPath)
  if (!path) {
    void window.mypora.showMessageBox({ type: 'warning', message: 'This link can’t be opened.', detail: href })
    return
  }
  if (isMarkdownPath(path)) void window.mypora.openPath(path)
  else void window.mypora.openExternal(path)
}

function linkTarget(target: EventTarget | null): { href?: string; footnote?: string; el: HTMLElement } | null {
  const el = target instanceof Element ? target : null
  if (!el) return null
  const fn = el.closest<HTMLElement>('[data-footnote]')
  if (fn) return { footnote: fn.dataset.footnote, el: fn }
  const link = el.closest<HTMLElement>('[data-href]')
  if (link && link.dataset.href) return { href: link.dataset.href, el: link }
  const a = el.closest<HTMLAnchorElement>('a[href]')
  if (a) return { href: a.getAttribute('href') ?? '', el: a }
  return null
}

/**
 * ⌘/Ctrl+click opens links and jumps to footnotes. Registered as native capture listeners so that it also
 * works inside rendered widgets (HTML blocks, diagrams), which swallow editor events.
 */
const linkClicks = ViewPlugin.fromClass(
  class {
    private readonly onDown: (e: MouseEvent) => void
    private readonly onClick: (e: MouseEvent) => void
    private readonly onKey: (e: KeyboardEvent) => void
    constructor(readonly view: EditorView) {
      this.onDown = (e) => {
        if (e.button !== 0 || !modKey(e) || e.shiftKey || e.altKey) return
        const t = linkTarget(e.target)
        if (!t) return
        e.preventDefault()
        e.stopPropagation()
        if (t.footnote !== undefined) jumpToFootnote(view, t.footnote)
        else if (t.href !== undefined) openLink(view, t.href)
      }
      this.onClick = (e) => {
        const el = e.target instanceof Element ? e.target.closest('a') : null
        if (el) e.preventDefault()
      }
      this.onKey = (e) => view.dom.classList.toggle('mp-mod-down', modKey(e) && e.type === 'keydown')
      view.contentDOM.addEventListener('mousedown', this.onDown, true)
      view.contentDOM.addEventListener('click', this.onClick, true)
      window.addEventListener('keydown', this.onKey)
      window.addEventListener('keyup', this.onKey)
    }
    destroy(): void {
      this.view.contentDOM.removeEventListener('mousedown', this.onDown, true)
      this.view.contentDOM.removeEventListener('click', this.onClick, true)
      window.removeEventListener('keydown', this.onKey)
      window.removeEventListener('keyup', this.onKey)
    }
  }
)

interface MathTip {
  from: number
  to: number
  tex: string
  tooltip: Tooltip
}

function inlineMathAt(state: EditorState): { from: number; to: number; tex: string } | null {
  const sel = state.selection.main
  if (!sel.empty) return null
  const tree = syntaxTree(state)
  for (const side of [-1, 1] as const) {
    for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(sel.head, side); n; n = n.parent) {
      if (n.name === 'InlineMath') {
        const marks = n.getChildren('InlineMathMark')
        if (marks.length < 2) return null
        const tex = state.sliceDoc(marks[0].to, marks[marks.length - 1].from)
        if (!tex.trim()) return null
        return { from: n.from, to: n.to, tex }
      }
      if (n.name === 'Paragraph' || n.name.startsWith('ATXHeading') || n.name === 'TableCell') break
    }
  }
  return null
}

function mathTooltip(from: number, tex: string): Tooltip {
  return {
    pos: from,
    above: true,
    arrow: false,
    create: () => {
      const dom = document.createElement('div')
      dom.className = 'mp-math-tip'
      const r = renderMath(tex, false)
      if (r.error) {
        dom.classList.add('mp-math-error')
        dom.textContent = r.error
      } else dom.innerHTML = r.html
      return { dom }
    }
  }
}

/** While editing `$…$` source, show the rendered formula in a tooltip above it (like Typora). */
const inlineMathPreview = StateField.define<MathTip | null>({
  create: () => null,
  update(prev, tr) {
    if (!tr.docChanged && !tr.selection) return prev
    const cur = inlineMathAt(tr.state)
    if (!cur) return null
    if (prev && !tr.docChanged && prev.from === cur.from && prev.tex === cur.tex) return prev
    if (prev && tr.docChanged && prev.tex === cur.tex && tr.changes.mapPos(prev.from) === cur.from) return { ...prev, from: cur.from, to: cur.to, tooltip: mathTooltip(cur.from, cur.tex) }
    return { ...cur, tooltip: mathTooltip(cur.from, cur.tex) }
  },
  provide: (f) => showTooltip.compute([f], (state) => state.field(f)?.tooltip ?? null)
})

/** Everything needed for Typora-style seamless live preview. Removed as a whole in source mode. */
export function livePreview(): Extension {
  return [mouseSelection(), inlinePreview(), blockPreview(), tables(), inlineMathPreview, linkClicks, EditorView.editorAttributes.of({ class: 'mp-live' })]
}

/** Extensions that must be present in both live and source modes. */
export function livePreviewBase(): Extension {
  return [docContextField]
}
