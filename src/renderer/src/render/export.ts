import katexCss from 'katex/dist/katex.min.css?inline'
import varsCss from '../styles/vars.css?inline'
import contentCss from '../styles/content.css?inline'
import { getLanguage, t } from '@shared/i18n'
import type { RemoteConsent } from '@shared/types'
import { escapeHtml } from '../editor/livePreview/shared'
import { renderDiagram, type DiagramOptions } from './diagrams'
import { fenceLanguages, highlightSync, loadHighlighters } from './highlight'
import { renderMarkdown } from './markdown'

/*
 * Builds a self-contained HTML document (for HTML/PDF export and printing): the rendered Markdown with
 * highlighted code, rendered diagrams, the theme's styles, and local images/fonts inlined as data URIs.
 */

export type ExportTarget = 'html' | 'pdf' | 'print'

export interface ExportOptions {
  source: string
  docPath: string | null
  /** Used when the document has neither a front-matter title nor a level-1 heading. */
  fallbackTitle: string
  target: ExportTarget
  themeId: string
  themeCss: string
  dark: boolean
  /** User overrides (font, size, width) appended after the theme. */
  userCss: string
  plantumlServer: string
  remote: RemoteConsent
}

export interface ExportedDocument {
  html: string
  title: string
}

/** Local images larger than this stay linked (file:// URL) instead of being embedded. */
const MAX_INLINE_BYTES = 25 * 1024 * 1024

async function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(blob)
  })
}

async function fetchDataUrl(url: string, maxBytes = MAX_INLINE_BYTES): Promise<string | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    if (!blob.size || blob.size > maxBytes) return null
    return await blobToDataUrl(blob)
  } catch {
    return null
  }
}

/** `mypora-file://local/<abs>` → `file:///<abs>` (keeps the percent-encoding). */
export function localUrlToFileUrl(url: string): string {
  try {
    const u = new URL(url)
    return `file://${u.pathname.startsWith('/') ? '' : '/'}${u.pathname}`
  } catch {
    return url
  }
}

const LOCAL_PREFIX = 'mypora-file:'

async function inlineLocalMedia(body: HTMLElement): Promise<void> {
  const jobs: Promise<void>[] = []
  for (const el of body.querySelectorAll<HTMLElement>('[src], [poster]')) {
    for (const attr of ['src', 'poster']) {
      const value = el.getAttribute(attr)
      if (!value || !value.startsWith(LOCAL_PREFIX)) continue
      const embed = el.tagName === 'IMG' || attr === 'poster'
      if (!embed) {
        el.setAttribute(attr, localUrlToFileUrl(value))
        continue
      }
      jobs.push(
        fetchDataUrl(value).then((data) => {
          el.setAttribute(attr, data ?? localUrlToFileUrl(value))
        })
      )
    }
  }
  await Promise.all(jobs)
}

let katexCssInlined: Promise<string> | null = null

/** The KaTeX stylesheet with its WOFF2 fonts embedded (other formats dropped). */
function inlineKatexCss(): Promise<string> {
  katexCssInlined ??= (async () => {
    const fonts = new Map<string, string>()
    const woff2 = /url\((['"]?)([^'")]+?\.woff2(?:[?#][^'")]*)?)\1\)/
    for (const m of katexCss.matchAll(/src:\s*([^;}]+)/g)) {
      const hit = woff2.exec(m[1])
      if (!hit || fonts.has(hit[2])) continue
      const abs = new URL(hit[2], document.baseURI).toString()
      const data = await fetchDataUrl(abs)
      if (data) fonts.set(hit[2], data.replace(/^data:[^;,]*/, 'data:font/woff2'))
    }
    return katexCss.replace(/src:\s*([^;}]+)/g, (whole, list: string) => {
      const hit = woff2.exec(list)
      const data = hit && fonts.get(hit[2])
      return data ? `src:url(${data}) format("woff2")` : whole
    })
  })().catch(() => {
    katexCssInlined = null
    return katexCss
  })
  return katexCssInlined
}

const DIAGRAM_NAMES: Record<string, string> = {
  mermaid: 'Mermaid',
  graphviz: 'Graphviz',
  flowchart: 'Flowchart',
  plantuml: 'PlantUML',
  echarts: 'ECharts',
  abc: 'ABC notation',
  markmap: 'Markmap',
  math: 'Math'
}

/** True when exporting would need the PlantUML server. */
export function usesPlantUml(source: string): boolean {
  return renderMarkdown(source, { docPath: null, diagrams: true }).diagrams.some((d) => d.lang === 'plantuml' && d.code.trim())
}

export async function buildExportHtml(opts: ExportOptions): Promise<ExportedDocument> {
  await loadHighlighters(fenceLanguages(opts.source))
  const rendered = renderMarkdown(opts.source, {
    docPath: opts.docPath,
    math: 'html',
    diagrams: true,
    highlight: highlightSync,
    standalone: true
  })

  let html = rendered.html
  const diagramOpts: DiagramOptions = { dark: opts.dark, plantumlServer: opts.plantumlServer, remote: opts.remote }
  for (const d of rendered.diagrams) {
    const res = await renderDiagram(d.lang, d.code, diagramOpts)
    const cls = `md-diagram md-diagram-${d.lang}${res.invertInDark ? ' md-invert-dark' : ''}`
    // A diagram that may not be sent to the server is exported as its source.
    const body = res.blocked
      ? `<pre><code>${escapeHtml(d.code)}</code></pre>`
      : res.error
        ? `<div class="md-render-error"><strong>${escapeHtml(t('{0} error', DIAGRAM_NAMES[d.lang] ?? d.lang))}</strong><pre>${escapeHtml(res.error)}</pre></div>`
        : res.html
    html = html.replace(d.slot, () => `<div class="${cls}">${body}</div>`)
  }

  const parsed = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html')
  await inlineLocalMedia(parsed.body)
  html = parsed.body.innerHTML

  const title = rendered.title || opts.fallbackTitle || t('Untitled')
  const styles = [varsCss, rendered.hasMath ? await inlineKatexCss() : '', contentCss, opts.themeCss, opts.userCss]
  const htmlClass = ['md-export', `md-target-${opts.target}`, opts.dark ? 'md-dark' : 'md-light'].join(' ')
  const doc = `<!DOCTYPE html>
<html lang="${getLanguage()}" class="${htmlClass}" data-theme="${escapeHtml(opts.themeId)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Mypora">
<title>${escapeHtml(title)}</title>
${styles
  .filter((s) => s.trim())
  .map((s) => `<style>\n${s.replace(/<\/style/gi, '<\\/style')}\n</style>`)
  .join('\n')}
</head>
<body>
<article class="markdown-body">
${html}
</article>
</body>
</html>
`
  return { html: doc, title }
}
