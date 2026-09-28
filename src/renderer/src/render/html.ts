import DOMPurify from 'dompurify'
import { resolveResourceUrl } from '../editor/livePreview/shared'

const EXTRA_TAGS = ['details', 'summary', 'video', 'audio', 'source', 'track', 'iframe', 'kbd', 'mark', 'ins', 'del', 'sub', 'sup', 'u', 'center', 'font', 'figure', 'figcaption', 'picture']
const EXTRA_ATTR = ['target', 'allow', 'allowfullscreen', 'frameborder', 'controls', 'autoplay', 'loop', 'muted', 'playsinline', 'poster', 'align', 'valign', 'color', 'face', 'size', 'open', 'start', 'reversed', 'width', 'height', 'loading', 'srcset', 'sizes', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan']

let currentDocPath: string | null = null
let hooksInstalled = false

function installHooks(): void {
  if (hooksInstalled) return
  hooksInstalled = true
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    if (!el.tagName) return
    const tag = el.tagName.toLowerCase()
    if (tag === 'img' || tag === 'video' || tag === 'audio' || tag === 'source' || tag === 'track') {
      for (const attr of ['src', 'poster']) {
        const v = el.getAttribute(attr)
        if (v === null) continue
        const resolved = resolveResourceUrl(v, currentDocPath)
        if (resolved) el.setAttribute(attr, resolved)
        else el.removeAttribute(attr)
      }
      if (el.hasAttribute('srcset')) el.removeAttribute('srcset')
    }
    if (tag === 'iframe') {
      const src = el.getAttribute('src') ?? ''
      if (!/^https:\/\//i.test(src)) el.removeAttribute('src')
      el.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-presentation')
      el.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    }
    if (tag === 'a') {
      const href = el.getAttribute('href')
      if (href && /^\s*javascript:/i.test(href)) el.removeAttribute('href')
    }
  })
}

export interface SanitizeOptions {
  docPath: string | null
  /** Allow `<style>` elements (only for exports, where they can't break the editor UI). */
  allowStyle?: boolean
  /** Keep every `id` (DOMPurify drops ids like `title` that shadow document properties); for exports. */
  keepIds?: boolean
}

/** Sanitizes user HTML from the document and resolves local media paths. */
export function sanitizeHtml(html: string, opts: SanitizeOptions): string {
  installHooks()
  currentDocPath = opts.docPath
  try {
    return DOMPurify.sanitize(html, {
      ADD_TAGS: opts.allowStyle ? [...EXTRA_TAGS, 'style'] : EXTRA_TAGS,
      ADD_ATTR: EXTRA_ATTR,
      FORBID_TAGS: opts.allowStyle ? ['form', 'input', 'button', 'textarea', 'select', 'object', 'embed', 'base', 'meta', 'link'] : ['style', 'form', 'input', 'button', 'textarea', 'select', 'object', 'embed', 'base', 'meta', 'link'],
      ALLOW_DATA_ATTR: false,
      SANITIZE_DOM: !opts.keepIds
    })
  } finally {
    currentDocPath = null
  }
}

const SAFE_CSS_PROPS = /^(color|background|background-color|font-size|font-weight|font-style|font-family|font-variant|text-decoration|text-decoration-color|text-decoration-line|text-decoration-style|text-transform|letter-spacing|word-spacing|vertical-align|border|border-radius|border-bottom|border-top|padding|margin|opacity|text-shadow|white-space|line-height|display|width|height|max-width|max-height|min-width|text-align|float|zoom|object-fit|border-left|border-right|border-color|border-width|border-style|box-shadow)$/i

/** Filters an inline `style` attribute down to harmless typographic properties. */
export function sanitizeInlineStyle(style: string): string {
  const out: string[] = []
  for (const decl of style.split(';')) {
    const idx = decl.indexOf(':')
    if (idx < 0) continue
    const prop = decl.slice(0, idx).trim()
    const value = decl.slice(idx + 1).trim()
    if (!SAFE_CSS_PROPS.test(prop)) continue
    if (/url\s*\(|expression\s*\(|javascript:|@import|position\s*:/i.test(value)) continue
    if (prop.toLowerCase() === 'display' && !/^(inline|inline-block|block)$/i.test(value)) continue
    out.push(`${prop}: ${value}`)
  }
  return out.join('; ')
}
