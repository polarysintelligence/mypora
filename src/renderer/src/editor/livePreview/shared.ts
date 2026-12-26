import { t } from '@shared/i18n'
import type { RemoteConsent } from '@shared/types'
import { StateEffect, StateField, type EditorSelection, type EditorState, type Extension, type Text } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'

/** Set while the user drags a mouse selection so decorations don't shift under the pointer. */
export const setMouseSelecting = StateEffect.define<boolean>()

export const mouseSelectingField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setMouseSelecting)) return e.value
    return value
  }
})

const mouseSelectionTracker = ViewPlugin.fromClass(
  class {
    readonly onUp: () => void
    constructor(readonly view: EditorView) {
      this.onUp = () => {
        window.removeEventListener('mouseup', this.onUp, true)
        window.removeEventListener('blur', this.onUp)
        // Let CodeMirror finish handling the mouseup (selection end) first.
        setTimeout(() => {
          if (this.view.state.field(mouseSelectingField, false)) this.view.dispatch({ effects: setMouseSelecting.of(false) })
        }, 0)
      }
    }
    destroy(): void {
      window.removeEventListener('mouseup', this.onUp, true)
      window.removeEventListener('blur', this.onUp)
    }
  },
  {
    eventHandlers: {
      mousedown(event) {
        if (event.button !== 0 || event.detail > 1 || event.metaKey || event.ctrlKey) return false
        window.addEventListener('mouseup', this.onUp, true)
        window.addEventListener('blur', this.onUp)
        this.view.dispatch({ effects: setMouseSelecting.of(true) })
        return false
      }
    }
  }
)

export function mouseSelection(): Extension {
  return [mouseSelectingField, mouseSelectionTracker]
}

/**
 * An element is "revealed" (its Markdown source is shown) when a selection
 * head touches it or a selection lies entirely inside it.
 */
export function isRevealed(state: EditorState, from: number, to: number): boolean {
  return selRevealed(state.selection, from, to)
}

/** True when a selection head lies on any line spanned by [from, to]. */
export function isLineRevealed(state: EditorState, from: number, to: number): boolean {
  return selLineRevealed(state.selection, state.doc, from, to)
}

export function selRevealed(sel: EditorSelection, from: number, to: number): boolean {
  for (const r of sel.ranges) {
    if (r.head >= from && r.head <= to) return true
    if (r.from >= from && r.to <= to) return true
  }
  return false
}

export function selLineRevealed(sel: EditorSelection, doc: Text, from: number, to: number): boolean {
  return selRevealed(sel, doc.lineAt(Math.min(from, doc.length)).from, doc.lineAt(Math.min(to, doc.length)).to)
}

export interface DocContext {
  docPath: string | null
  dark: boolean
  plantumlServer: string
  /** Whether PlantUML diagrams may be sent to the server. */
  remote: RemoteConsent
}

export const setDocContext = StateEffect.define<DocContext>()

/** Per-document information that affects rendering (document folder for relative images, theme darkness). */
export const docContextField = StateField.define<DocContext>({
  create: () => ({ docPath: null, dark: false, plantumlServer: 'https://www.plantuml.com/plantuml', remote: 'ask' }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setDocContext)) return e.value
    return value
  }
})

export function dirOf(path: string | null): string | null {
  if (!path) return null
  const idx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return idx >= 0 ? path.slice(0, idx) || '/' : null
}

export function toLocalUrl(absPath: string): string {
  let p = absPath.replace(/\\/g, '/')
  if (!p.startsWith('/')) p = '/' + p
  const encoded = p
    .split('/')
    .map((seg, i) => (i === 1 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/')
  return `mypora-file://local${encoded}`
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export function isAbsolutePath(p: string): boolean {
  return p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\')
}

export function joinPath(dir: string, rel: string): string {
  const sep = dir.includes('\\') ? '\\' : '/'
  const parts = (dir.replace(/[\\/]+$/, '') + '/' + rel).split(/[\\/]+/)
  const out: string[] = []
  for (const part of parts) {
    if (part === '..') {
      if (out.length > 1) out.pop()
    } else if (part === '' && out.length === 0) out.push('')
    else if (part !== '.' && part !== '') out.push(part)
  }
  let joined = out.join(sep)
  if (dir.startsWith('\\\\')) joined = '\\\\' + joined.replace(/^\\+/, '')
  else if (dir.startsWith('/') && !joined.startsWith('/')) joined = '/' + joined
  return joined
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i
const DRIVE = /^[a-zA-Z]:[\\/]/

/** Resolves an image/media destination found in the document into a URL the renderer can load. */
export function resolveResourceUrl(src: string, docPath: string | null): string | null {
  const s = src.trim()
  if (!s) return null
  if (/^(https?:|data:image\/|blob:|mypora-file:)/i.test(s)) return s
  if (/^file:\/\//i.test(s)) {
    try {
      let p = decodeURIComponent(new URL(s).pathname)
      if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1)
      return toLocalUrl(p)
    } catch {
      return null
    }
  }
  if (SCHEME.test(s) && !DRIVE.test(s)) return null
  const cleaned = safeDecode(s.replace(/[?#].*$/, ''))
  if (isAbsolutePath(cleaned)) return toLocalUrl(cleaned)
  const dir = dirOf(docPath)
  if (!dir) return null
  return toLocalUrl(joinPath(dir, cleaned))
}

/** Resolves a link destination to an absolute local path, or null for external/anchor links. */
export function resolveLocalPath(href: string, docPath: string | null): string | null {
  const s = href.trim()
  if (!s || s.startsWith('#')) return null
  if (/^file:\/\//i.test(s)) {
    try {
      let p = decodeURIComponent(new URL(s).pathname)
      if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1)
      return p
    } catch {
      return null
    }
  }
  if (SCHEME.test(s) && !DRIVE.test(s)) return null
  const cleaned = safeDecode(s.replace(/[?#].*$/, ''))
  if (isAbsolutePath(cleaned)) return cleaned
  const dir = dirOf(docPath)
  return dir ? joinPath(dir, cleaned) : null
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** Returns the text of a link destination without angle brackets / escapes. */
export function cleanDestination(raw: string): string {
  let s = raw.trim()
  if (s.startsWith('<') && s.endsWith('>')) s = s.slice(1, -1)
  return unescapeMarkdown(s)
}

export function unescapeMarkdown(s: string): string {
  return s.replace(/\\([!-/:-@[-`{-~])/g, '$1')
}

export function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** GitHub-style heading slug, used for `#anchor` links, the TOC and HTML export. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

/** Creates unique slugs for a sequence of headings the same way GitHub does (foo, foo-1, foo-2…). */
export function createSlugger(): (text: string) => string {
  const seen = new Map<string, number>()
  return (text) => {
    const base = slugify(text) || 'section'
    let slug = base
    let n = seen.get(base) ?? 0
    while (seen.has(slug) && n >= 0) {
      n++
      slug = `${base}-${n}`
    }
    seen.set(base, n)
    seen.set(slug, 0)
    return slug
  }
}

/** Default titles of callouts (`> [!NOTE]`), GitHub alerts and Obsidian callout types. */
const CALLOUT_TITLES: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  hint: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
  danger: 'Danger',
  error: 'Error',
  info: 'Info',
  todo: 'Todo',
  success: 'Success',
  check: 'Success',
  done: 'Done',
  question: 'Question',
  help: 'Question',
  faq: 'FAQ',
  failure: 'Failure',
  fail: 'Failure',
  missing: 'Missing',
  bug: 'Bug',
  example: 'Example',
  quote: 'Quote',
  cite: 'Quote',
  abstract: 'Abstract',
  summary: 'Summary',
  tldr: 'TL;DR',
  attention: 'Attention'
}

export function calloutTitle(type: string): string {
  return CALLOUT_TITLES[type] ? t(CALLOUT_TITLES[type]) : type.charAt(0).toUpperCase() + type.slice(1)
}
