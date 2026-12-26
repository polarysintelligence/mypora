import { app } from 'electron'
import { copyFile, mkdir, readdir, readFile, stat, writeFile, access } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  isMarkdownPath,
  type DirEntry,
  type LineEnding,
  type OpenedFile,
  type SaveImageRequest,
  type Settings,
  type TextEncoding
} from '@shared/types'
import { t } from '@shared/i18n'

const MAX_FILE_SIZE = 64 * 1024 * 1024

export class UserFacingError extends Error {}

export async function readTextFile(path: string): Promise<OpenedFile> {
  const st = await stat(path)
  if (!st.isFile()) throw new UserFacingError(t('“{0}” is not a file.', basename(path)))
  if (st.size > MAX_FILE_SIZE) throw new UserFacingError(t('“{0}” is too large to open ({1} MB).', basename(path), Math.round(st.size / 1048576)))
  const buf = await readFile(path)
  let encoding: TextEncoding = 'utf8'
  let text: string
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    encoding = 'utf8bom'
    text = buf.subarray(3).toString('utf8')
  } else if (buf[0] === 0xff && buf[1] === 0xfe) {
    encoding = 'utf16le'
    text = buf.subarray(2, 2 + ((buf.length - 2) & ~1)).toString('utf16le')
  } else if (buf[0] === 0xfe && buf[1] === 0xff) {
    encoding = 'utf16be'
    const swapped = Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1)))
    swapped.swap16()
    text = swapped.toString('utf16le')
  } else {
    const probe = buf.subarray(0, 8000)
    if (probe.includes(0)) throw new UserFacingError(t('“{0}” is not a text document, so Mypora can’t open it.', basename(path)))
    text = buf.toString('utf8')
  }
  const crlf = text.match(/\r\n/g)?.length ?? 0
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf
  const eol: LineEnding = crlf > 0 && crlf >= lf ? '\r\n' : '\n'
  return { path, content: text.replace(/\r\n?/g, '\n'), mtimeMs: st.mtimeMs, encoding, eol }
}

export async function writeTextFile(path: string, content: string, encoding: TextEncoding = 'utf8', eol: LineEnding = '\n'): Promise<number> {
  const text = eol === '\r\n' ? content.replace(/\r?\n/g, '\r\n') : content
  let buf: Buffer
  switch (encoding) {
    case 'utf8bom':
      buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')])
      break
    case 'utf16le':
      buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
      break
    case 'utf16be': {
      const body = Buffer.from(text, 'utf16le')
      body.swap16()
      buf = Buffer.concat([Buffer.from([0xfe, 0xff]), body])
      break
    }
    default:
      buf = Buffer.from(text, 'utf8')
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, buf)
  return (await stat(path)).mtimeMs
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export async function listDirectory(dir: string, settings: Settings): Promise<DirEntry[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const out: DirEntry[] = []
  for (const e of entries) {
    if (!settings.showHiddenFiles && e.name.startsWith('.')) continue
    let isDirectory = e.isDirectory()
    const full = join(dir, e.name)
    if (e.isSymbolicLink()) {
      try {
        isDirectory = (await stat(full)).isDirectory()
      } catch {
        continue
      }
    } else if (!isDirectory && !e.isFile()) continue
    const isMarkdown = !isDirectory && isMarkdownPath(e.name)
    if (!isDirectory && !isMarkdown && !settings.showAllFiles) continue
    out.push({ name: e.name, path: full, isDirectory, isMarkdown })
  }
  out.sort((a, b) => (a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : collator.compare(a.name, b.name)))
  return out
}

export function validateFileName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || /[\\/:*?"<>|\u0000-\u001f]/.test(trimmed)) {
    throw new UserFacingError(t('“{0}” is not a valid file name.', name))
  }
  return trimmed
}

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function uniquePath(dir: string, fileName: string): Promise<string> {
  const ext = extname(fileName)
  const stem = fileName.slice(0, fileName.length - ext.length)
  let candidate = join(dir, fileName)
  for (let i = 1; await exists(candidate); i++) candidate = join(dir, `${stem}-${i}${ext}`)
  return candidate
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Formats a path for use as a Markdown link destination (forward slashes, spaces and parens escaped). */
export function toMarkdownPath(p: string): string {
  return p
    .split(sep)
    .join('/')
    .replace(/%/g, '%25')
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
}

function sanitizeImageName(name: string): string {
  let clean = basename(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim()
  if (!clean || clean.startsWith('.')) clean = 'image' + clean
  if (!extname(clean)) clean += '.png'
  return clean
}

export async function saveImage(req: SaveImageRequest, settings: Settings): Promise<{ markdownPath: string; absolutePath: string }> {
  const docDir = req.docPath ? dirname(req.docPath) : null
  if (req.sourcePath && docDir && isInside(resolve(req.sourcePath), docDir)) {
    return { markdownPath: toMarkdownPath(relative(docDir, req.sourcePath)), absolutePath: req.sourcePath }
  }
  let targetDir: string
  if (req.docPath && docDir) {
    const docName = basename(req.docPath, extname(req.docPath))
    const folder = settings.imageFolder.replace(/\$\{filename\}/g, docName)
    targetDir = isAbsolute(folder) ? folder : join(docDir, folder)
  } else {
    targetDir = join(app.getPath('userData'), 'Pasted Images')
  }
  await mkdir(targetDir, { recursive: true })
  const target = await uniquePath(targetDir, sanitizeImageName(req.fileName))
  if (req.data) await writeFile(target, Buffer.from(req.data))
  else if (req.sourcePath) await copyFile(req.sourcePath, target)
  else throw new UserFacingError(t('No image data to save.'))
  const markdownPath = docDir && isInside(target, docDir) ? toMarkdownPath(relative(docDir, target)) : toMarkdownPath(target)
  return { markdownPath, absolutePath: target }
}

export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const na = resolve(a)
  const nb = resolve(b)
  return process.platform === 'linux' ? na === nb : na.toLowerCase() === nb.toLowerCase()
}
