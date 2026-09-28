import katex from 'katex'
import 'katex/contrib/mhchem'

const MAX_CACHE = 800
const cache = new Map<string, { html: string; error: string | null }>()

export interface MathResult {
  html: string
  error: string | null
}

/** Renders TeX to HTML with KaTeX. Results are cached; errors are returned rather than thrown. */
export function renderMath(tex: string, display: boolean): MathResult {
  const key = (display ? 'D' : 'I') + tex
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  let result: MathResult
  try {
    const html = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
      maxExpand: 2000,
      maxSize: 200
    })
    result = { html, error: null }
  } catch (err) {
    const message = err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/, '') : String(err)
    let html: string
    try {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' })
    } catch {
      html = ''
    }
    result = { html, error: message }
  }
  cache.set(key, result)
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!)
  return result
}
