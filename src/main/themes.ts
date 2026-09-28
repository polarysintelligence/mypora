import { app, shell } from 'electron'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import { basename, join } from 'node:path'
import type { ThemeInfo } from '@shared/types'

export function themesDir(): string {
  return join(app.getPath('userData'), 'themes')
}

const SAMPLE_THEME = `/*
 * Mypora custom theme example.
 *
 * Copy this file, rename it (e.g. "my-theme.css") and edit the variables below.
 * Add the word "dark" to the file name (or a comment containing @dark) for dark themes
 * so diagrams and code highlighting pick matching colors.
 * Themes can also contain any extra CSS rules, e.g. targeting .cm-content or .mp-h1.
 */
:root {
  --bg: #fdfdfd;
  --fg: #2c2c2c;
  --accent: #d9480f;
  --link: #d9480f;
  --font-body: "Georgia", serif;
}
`

export async function listCustomThemes(): Promise<ThemeInfo[]> {
  const dir = themesDir()
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out: ThemeInfo[] = []
  for (const name of names.sort()) {
    if (!name.toLowerCase().endsWith('.css') || name.startsWith('.') || name === 'example.css.txt') continue
    const stem = basename(name, '.css')
    let dark = /dark|night/i.test(stem)
    try {
      const head = (await readFile(join(dir, name), 'utf8')).slice(0, 2000)
      if (/@dark\b/.test(head)) dark = true
      if (/@light\b/.test(head)) dark = false
    } catch {
      continue
    }
    const pretty = stem.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    out.push({ id: `custom:${stem}`, name: pretty, dark, builtin: false })
  }
  return out
}

export async function readCustomTheme(id: string): Promise<string> {
  const stem = id.replace(/^custom:/, '')
  if (!stem || /[\\/]/.test(stem) || stem.startsWith('.')) throw new Error('Invalid theme id')
  return readFile(join(themesDir(), `${stem}.css`), 'utf8')
}

export async function openThemesFolder(): Promise<void> {
  const dir = themesDir()
  await mkdir(dir, { recursive: true })
  try {
    await writeFile(join(dir, 'example.css.txt'), SAMPLE_THEME, { flag: 'wx' })
  } catch {
    // already exists
  }
  await shell.openPath(dir)
}

let watcher: FSWatcher | null = null
let timer: NodeJS.Timeout | null = null

export async function watchThemes(onChange: (themes: ThemeInfo[]) => void, onFileChange: (id: string) => void): Promise<void> {
  const dir = themesDir()
  try {
    await mkdir(dir, { recursive: true })
    watcher?.close()
    watcher = watch(dir, { persistent: false }, (_event, filename) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(async () => {
        onChange(await listCustomThemes())
        if (filename && filename.toString().toLowerCase().endsWith('.css')) onFileChange(`custom:${basename(filename.toString(), '.css')}`)
      }, 200)
    })
    watcher.on('error', () => undefined)
  } catch {
    // theme watching is best-effort
  }
}
