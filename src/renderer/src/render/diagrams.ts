import { t } from '@shared/i18n'
import type { RemoteConsent } from '@shared/types'
import DOMPurify from 'dompurify'
import { renderMath } from './math'

export interface DiagramOptions {
  dark: boolean
  plantumlServer: string
  /** Whether PlantUML diagrams may be sent to the server. */
  remote: RemoteConsent
}

export interface DiagramResult {
  html: string
  error: string | null
  /** Hint for styling: invert light-only artwork in dark themes. */
  invertInDark?: boolean
  /** Nothing was sent: the user has to allow this server first (or chose never to use it). */
  blocked?: { consent: 'ask' | 'deny'; server: string }
}

/** Called when the user answers the permission request shown in place of a PlantUML diagram. */
export const remotePermission: { grant: (scope: 'document' | 'always') => void } = { grant: () => undefined }

const MAX_CACHE = 200
const results = new Map<string, DiagramResult>()
const heights = new Map<string, number>()
const pending = new Map<string, Promise<DiagramResult>>()

export function canonicalDiagramLang(lang: string): string | null {
  switch (lang) {
    case 'mermaid':
      return 'mermaid'
    case 'graphviz':
    case 'dot':
      return 'graphviz'
    case 'flow':
    case 'flowchart':
      return 'flowchart'
    case 'plantuml':
    case 'puml':
      return 'plantuml'
    case 'echarts':
      return 'echarts'
    case 'abc':
      return 'abc'
    case 'markmap':
      return 'markmap'
    case 'math':
    case 'katex':
    case 'latex-math':
      return 'math'
    default:
      return null
  }
}

export function diagramKey(lang: string, code: string, opts: DiagramOptions): string {
  const extra = lang === 'plantuml' ? opts.plantumlServer + opts.remote : ''
  return `${lang}\u0000${opts.dark ? 1 : 0}\u0000${extra}\u0000${code}`
}

export function cachedDiagram(key: string): DiagramResult | undefined {
  return results.get(key)
}

export function rememberDiagramHeight(key: string, height: number): void {
  if (height > 0) heights.set(key, height)
  if (heights.size > MAX_CACHE * 2) heights.delete(heights.keys().next().value!)
}

export function diagramHeight(key: string): number {
  return heights.get(key) ?? -1
}

let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

/** Renders a diagram (cached). All renderers run sequentially; several libraries keep global state. */
export function renderDiagram(lang: string, code: string, opts: DiagramOptions): Promise<DiagramResult> {
  const key = diagramKey(lang, code, opts)
  const hit = results.get(key)
  if (hit) return Promise.resolve(hit)
  const inflight = pending.get(key)
  if (inflight) return inflight
  const promise = enqueue(() => renderUncached(lang, code, opts))
    .catch((err): DiagramResult => ({ html: '', error: errorMessage(err) }))
    .then((res) => {
      pending.delete(key)
      results.set(key, res)
      if (results.size > MAX_CACHE) results.delete(results.keys().next().value!)
      return res
    })
  pending.set(key, promise)
  return promise
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

async function renderUncached(lang: string, code: string, opts: DiagramOptions): Promise<DiagramResult> {
  if (!code.trim()) return { html: '', error: t('Empty diagram') }
  switch (lang) {
    case 'mermaid':
      return renderMermaid(code, opts.dark)
    case 'graphviz':
      return renderGraphviz(code)
    case 'flowchart':
      return renderFlowchart(code)
    case 'plantuml':
      return renderPlantUml(code, opts)
    case 'echarts':
      return renderECharts(code, opts.dark)
    case 'abc':
      return renderAbc(code)
    case 'markmap':
      return renderMarkmap(code)
    case 'math': {
      const r = renderMath(code, true)
      return { html: r.html, error: r.error }
    }
    default:
      return { html: '', error: t('Unsupported diagram language “{0}”', lang) }
  }
}

function sanitizeSvg(svg: string): string {
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject', 'style'],
    FORBID_ATTR: ['onload', 'onerror']
  })
}

const LABEL_TAGS = ['div', 'span', 'p', 'strong', 'b', 'em', 'i', 'u', 'code', 'a', 'del', 's', 'mark', 'sub', 'sup', 'br', 'kbd']

/**
 * Sanitizes an SVG whose <foreignObject>s hold HTML labels, which DOMPurify drops from SVG:
 * the labels are cleaned separately with an inline-only allowlist and put back afterwards.
 */
function sanitizeSvgWithLabels(svg: SVGSVGElement): string {
  const labels: string[] = []
  for (const fo of svg.querySelectorAll('foreignObject')) {
    labels.push(DOMPurify.sanitize(fo.innerHTML, { ALLOWED_TAGS: LABEL_TAGS, ALLOWED_ATTR: ['href', 'class'] }))
    fo.replaceChildren()
    fo.setAttribute('data-mp-label', String(labels.length - 1))
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = sanitizeSvg(svg.outerHTML)
  for (const fo of tpl.content.querySelectorAll('[data-mp-label]')) {
    const html = labels[Number(fo.getAttribute('data-mp-label'))] ?? ''
    fo.removeAttribute('data-mp-label')
    const div = document.createElementNS('http://www.w3.org/1999/xhtml', 'div')
    div.innerHTML = html
    fo.appendChild(div)
  }
  return tpl.innerHTML
}

async function withScratch<T>(width: number, fn: (el: HTMLElement) => Promise<T> | T): Promise<T> {
  const host = document.createElement('div')
  host.className = 'mp-diagram-scratch markdown-body'
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;visibility:hidden;pointer-events:none;`
  document.body.appendChild(host)
  try {
    return await fn(host)
  } finally {
    host.remove()
  }
}

// ---------------------------------------------------------------------------
// Mermaid

type MermaidApi = (typeof import('mermaid'))['default']
let mermaidPromise: Promise<MermaidApi> | null = null
let mermaidTheme = ''
let mermaidSeq = 0

async function getMermaid(dark: boolean): Promise<MermaidApi> {
  mermaidPromise ??= import('mermaid').then((m) => m.default)
  const mermaid = await mermaidPromise
  const theme = dark ? 'dark' : 'default'
  if (theme !== mermaidTheme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif',
      flowchart: { htmlLabels: true },
      suppressErrorRendering: true
    } as Parameters<MermaidApi['initialize']>[0])
    mermaidTheme = theme
  }
  return mermaid
}

async function renderMermaid(code: string, dark: boolean): Promise<DiagramResult> {
  const mermaid = await getMermaid(dark)
  const id = `mp-mermaid-${++mermaidSeq}`
  try {
    await mermaid.parse(code)
    const { svg } = await mermaid.render(id, code)
    return { html: svg, error: null }
  } catch (err) {
    return { html: '', error: errorMessage(err).replace(/^Error:\s*/, '') }
  } finally {
    document.getElementById(id)?.remove()
    document.getElementById('d' + id)?.remove()
  }
}

// ---------------------------------------------------------------------------
// Graphviz (WASM)

type VizInstance = Awaited<ReturnType<(typeof import('@viz-js/viz'))['instance']>>
let vizPromise: Promise<VizInstance> | null = null

async function renderGraphviz(code: string): Promise<DiagramResult> {
  vizPromise ??= import('@viz-js/viz').then((m) => m.instance())
  const viz = await vizPromise
  const result = viz.render(code, { format: 'svg', engine: 'dot' })
  if (result.status !== 'success') {
    const msg = result.errors.map((e) => e.message).join('\n') || t('Graphviz could not render this graph.')
    return { html: '', error: msg }
  }
  let svg = result.output.replace(/<\?xml[^>]*>\s*/, '').replace(/<!DOCTYPE[^>]*>\s*/, '')
  // Make the default white page background transparent so the diagram follows the theme.
  svg = svg.replace(/(<g id="graph0"[^>]*>\s*(?:<title>[^<]*<\/title>\s*)?<polygon) fill="white"/, '$1 fill="transparent"')
  return { html: sanitizeSvg(svg), error: null, invertInDark: true }
}

// ---------------------------------------------------------------------------
// flowchart.js

async function renderFlowchart(code: string): Promise<DiagramResult> {
  const mod = (await import('flowchart.js')) as unknown as { default?: FlowchartLib } & FlowchartLib
  const flowchart = mod.default ?? mod
  return withScratch(900, (el) => {
    const chart = flowchart.parse(code)
    chart.drawSVG(el, { 'line-width': 1.5, 'font-size': 14, 'font-family': 'inherit', 'yes-text': 'yes', 'no-text': 'no' })
    const svg = el.querySelector('svg')
    if (!svg) throw new Error('flowchart.js produced no output')
    svg.removeAttribute('height')
    svg.style.maxWidth = '100%'
    svg.style.height = 'auto'
    const html = sanitizeSvg(el.innerHTML)
    chart.clean()
    return { html, error: null, invertInDark: true }
  })
}

interface FlowchartLib {
  parse(code: string): { drawSVG(el: HTMLElement, opts?: Record<string, unknown>): void; clean(): void }
}

// ---------------------------------------------------------------------------
// PlantUML (remote server)

async function renderPlantUml(code: string, opts: DiagramOptions): Promise<DiagramResult> {
  const server = (opts.plantumlServer || 'https://www.plantuml.com/plantuml').replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(server)) return { html: '', error: t('The PlantUML server must be an http(s) URL.') }
  if (opts.remote !== 'allow') return { html: '', error: null, blocked: { consent: opts.remote, server: new URL(server).host } }
  const mod = (await import('plantuml-encoder')) as unknown as { default?: { encode(s: string): string }; encode?: (s: string) => string }
  const encode = mod.default?.encode ?? mod.encode!
  let source = code
  if (!/@start\w+/.test(source)) source = `@startuml\n${source}\n@enduml`
  const url = `${server}/svg/${encode(source)}`
  const safe = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return { html: `<img class="mp-plantuml" src="${safe}" alt="PlantUML diagram" loading="lazy">`, error: null }
}

// ---------------------------------------------------------------------------
// ECharts (SVG server-side rendering, so the result is static and cacheable)

/** Parses JSON, tolerating comments, trailing commas, single quotes and unquoted keys. */
export function parseRelaxedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // fall through to the relaxed parser
  }
  let out = ''
  let i = 0
  const n = text.length
  while (i < n) {
    const ch = text[i]
    if (ch === '"' || ch === "'") {
      const quote = ch
      let s = ''
      i++
      while (i < n && text[i] !== quote) {
        if (text[i] === '\\' && i + 1 < n) {
          s += text[i] + text[i + 1]
          i += 2
        } else {
          s += text[i] === '"' ? '\\"' : text[i]
          i++
        }
      }
      i++
      out += `"${quote === "'" ? s.replace(/\\'/g, "'") : s}"`
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++
    } else if (ch === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2)
      i = i < 0 ? n : i + 2
    } else if (/[A-Za-z_$]/.test(ch)) {
      let word = ''
      while (i < n && /[\w$]/.test(text[i])) word += text[i++]
      let j = i
      while (j < n && /\s/.test(text[j])) j++
      if (text[j] === ':' && !['true', 'false', 'null'].includes(word)) out += `"${word}"`
      else out += word
    } else {
      out += ch
      i++
    }
  }
  out = out.replace(/,(\s*[}\]])/g, '$1')
  return JSON.parse(out)
}

async function renderECharts(code: string, dark: boolean): Promise<DiagramResult> {
  let option: Record<string, unknown>
  try {
    option = parseRelaxedJson(code) as Record<string, unknown>
  } catch (err) {
    return { html: '', error: t('ECharts option must be JSON: {0}', errorMessage(err)) }
  }
  if (!option || typeof option !== 'object') return { html: '', error: t('ECharts option must be a JSON object.') }
  const echarts = await import('echarts')
  const width = typeof option.width === 'number' ? option.width : 720
  const height = typeof option.height === 'number' ? option.height : 400
  const { width: _w, height: _h, ...rest } = option
  void _w
  void _h
  const chart = echarts.init(null, dark ? 'dark' : undefined, { renderer: 'svg', ssr: true, width, height })
  try {
    chart.setOption({ backgroundColor: 'transparent', animation: false, ...rest })
    let svg = chart.renderToSVGString()
    if (!/viewBox=/.test(svg)) svg = svg.replace('<svg', `<svg viewBox="0 0 ${width} ${height}"`)
    return { html: sanitizeSvg(svg), error: null }
  } finally {
    chart.dispose()
  }
}

// ---------------------------------------------------------------------------
// ABC music notation

async function renderAbc(code: string): Promise<DiagramResult> {
  const mod = (await import('abcjs')) as unknown as { default?: AbcLib } & AbcLib
  const abcjs = mod.default ?? mod
  return withScratch(760, (el) => {
    abcjs.renderAbc(el, code, { responsive: 'resize', add_classes: true, paddingleft: 0, paddingright: 0, paddingtop: 8, paddingbottom: 8 })
    const svg = el.querySelector('svg')
    if (!svg) throw new Error('abcjs produced no output')
    // Responsive mode positions the SVG absolutely inside a padded container; give it a plain size instead.
    const vb = svg.viewBox.baseVal
    svg.removeAttribute('style')
    if (vb && vb.width > 0 && vb.height > 0) {
      svg.setAttribute('width', String(Math.ceil(vb.width)))
      svg.setAttribute('height', String(Math.ceil(vb.height)))
    }
    // abcjs draws with currentColor, so it follows the theme without inverting.
    return { html: sanitizeSvg(svg.outerHTML), error: null }
  })
}

interface AbcLib {
  renderAbc(el: HTMLElement, code: string, opts?: Record<string, unknown>): unknown
}

// ---------------------------------------------------------------------------
// Markmap (mind maps from Markdown outlines)

async function renderMarkmap(code: string): Promise<DiagramResult> {
  const [{ Transformer }, { Markmap }] = await Promise.all([import('markmap-lib/no-plugins'), import('markmap-view')])
  const transformer = new Transformer()
  const { root } = transformer.transform(code)
  return withScratch(1000, async (el) => {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('width', '1000')
    svg.setAttribute('height', '600')
    el.appendChild(svg)
    const mm = Markmap.create(svg, { duration: 0, autoFit: false, fitRatio: 1, maxWidth: 280 } as never, root)
    await mm.fit()
    const rect = (mm as unknown as { state?: { rect?: { x1: number; x2: number; y1: number; y2: number } } }).state?.rect
    if (rect && rect.x2 > rect.x1 && rect.y2 > rect.y1) {
      const pad = 16
      const w = Math.ceil(rect.x2 - rect.x1 + pad * 2)
      const h = Math.ceil(rect.y2 - rect.y1 + pad * 2)
      const g = svg.querySelector('g')
      g?.setAttribute('transform', `translate(${pad - rect.x1},${pad - rect.y1})`)
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
      svg.setAttribute('width', String(w))
      svg.removeAttribute('height')
      svg.style.maxWidth = '100%'
      svg.style.height = 'auto'
    }
    svg.classList.add('markmap')
    const html = sanitizeSvgWithLabels(svg)
    mm.destroy()
    return { html, error: null }
  })
}
