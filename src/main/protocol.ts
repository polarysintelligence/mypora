import { app, net, protocol } from 'electron'
import { dirname, extname, join, normalize, relative, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { APP_HOST, APP_SCHEME, LOCAL_FILE_SCHEME } from '@shared/types'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.pjpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.apng': 'image/apng',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.cur': 'image/x-icon',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.txt': 'text/plain; charset=utf-8'
}

/** Extensions that documents may reference through the local-file scheme. */
const LOCAL_ALLOWED = new Set(
  Object.keys(MIME).filter((ext) => !['.html', '.js', '.mjs', '.css', '.json', '.map', '.wasm', '.txt'].includes(ext))
)

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https: http: ${LOCAL_FILE_SCHEME}:`,
  `media-src 'self' data: blob: https: http: ${LOCAL_FILE_SCHEME}:`,
  "font-src 'self' data:",
  `connect-src 'self' data: blob: ${LOCAL_FILE_SCHEME}:`,
  'frame-src https:',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

export function registerSchemesAsPrivileged(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true }
    },
    {
      scheme: LOCAL_FILE_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
    }
  ])
}

function mimeFor(path: string): string {
  return MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

/** Converts the pathname of a `mypora-file://local/...` URL back into an absolute file-system path. */
export function localUrlToPath(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== `${LOCAL_FILE_SCHEME}:`) return null
    let p = decodeURIComponent(u.pathname)
    if (process.platform === 'win32') {
      if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1)
      else if (p.startsWith('//')) p = '\\\\' + p.slice(2)
      p = p.replace(/\//g, '\\')
    }
    return normalize(p)
  } catch {
    return null
  }
}

async function serveFile(path: string, request: Request, extraHeaders?: Record<string, string>): Promise<Response> {
  try {
    const range = request.headers.get('range')
    const res = await net.fetch(pathToFileURL(path).toString(), range ? { headers: { Range: range } } : undefined)
    if (!res.ok) return new Response('Not found', { status: 404 })
    if (!extraHeaders && res.headers.get('content-type')) return res
    const headers = new Headers(res.headers)
    headers.set('Content-Type', mimeFor(path))
    for (const [k, v] of Object.entries(extraHeaders ?? {})) headers.set(k, v)
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}

/** Licenses of Chromium and everything in it, as shipped with Electron. */
function chromiumLicensesPath(): string {
  const name = 'LICENSES.chromium.html'
  if (!app.isPackaged) return join(app.getAppPath(), 'node_modules', 'electron', 'dist', name)
  return join(process.platform === 'darwin' ? process.resourcesPath : dirname(process.execPath), name)
}

export type LicensePage = 'licenses.html' | 'chromium-licenses.html'

export function licensePageUrl(page: LicensePage): string {
  return `${APP_SCHEME}://${APP_HOST}/${page}`
}

export function registerProtocolHandlers(): void {
  const rendererRoot = normalize(join(__dirname, '../renderer'))

  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 })
    let pathname = decodeURIComponent(url.pathname)
    if (pathname === '/' || pathname === '') pathname = '/index.html'
    if (pathname === '/chromium-licenses.html') {
      return serveFile(chromiumLicensesPath(), request, { 'Content-Security-Policy': CONTENT_SECURITY_POLICY })
    }
    const full = normalize(join(rendererRoot, pathname))
    const rel = relative(rendererRoot, full)
    if (rel.startsWith('..') || isAbsolute(rel)) return new Response('Forbidden', { status: 403 })
    const headers = full.endsWith('.html')
      ? { 'Content-Security-Policy': CONTENT_SECURITY_POLICY, 'Cache-Control': 'no-cache' }
      : undefined
    return serveFile(full, request, headers)
  })

  protocol.handle(LOCAL_FILE_SCHEME, async (request) => {
    const path = localUrlToPath(request.url)
    if (!path) return new Response('Bad request', { status: 400 })
    if (!LOCAL_ALLOWED.has(extname(path).toLowerCase())) return new Response('Forbidden', { status: 403 })
    return serveFile(path, request)
  })
}

export function rendererEntryUrl(): string {
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) return process.env['ELECTRON_RENDERER_URL']
  return `${APP_SCHEME}://${APP_HOST}/index.html`
}
