import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types'

const MAX_RECENT = 15

interface StoreShape {
  settings: Settings
  recent: string[]
}

class Store {
  private data: StoreShape
  private file: string
  private writeTimer: NodeJS.Timeout | null = null

  constructor() {
    const dir = app.getPath('userData')
    mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'mypora-settings.json')
    this.data = { settings: { ...DEFAULT_SETTINGS }, recent: [] }
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<StoreShape>
      this.data.settings = sanitizeSettings({ ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) })
      this.data.recent = Array.isArray(raw.recent) ? raw.recent.filter((p) => typeof p === 'string').slice(0, MAX_RECENT) : []
    } catch {
      // first run or unreadable file: keep defaults
    }
  }

  get settings(): Settings {
    return this.data.settings
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = sanitizeSettings({ ...this.data.settings, ...patch })
    this.scheduleWrite()
    return this.data.settings
  }

  get recent(): string[] {
    return this.data.recent
  }

  addRecent(path: string): void {
    this.data.recent = [path, ...this.data.recent.filter((p) => p !== path)].slice(0, MAX_RECENT)
    if (process.platform !== 'linux') app.addRecentDocument(path)
    this.scheduleWrite()
  }

  clearRecent(): void {
    this.data.recent = []
    app.clearRecentDocuments()
    this.scheduleWrite()
  }

  flush(): void {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer)
      this.writeTimer = null
    }
    try {
      const tmp = this.file + '.tmp'
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8')
      renameSync(tmp, this.file)
    } catch (err) {
      console.error('Failed to write settings', err)
    }
  }

  private scheduleWrite(): void {
    if (this.writeTimer) clearTimeout(this.writeTimer)
    this.writeTimer = setTimeout(() => this.flush(), 300)
  }
}

function sanitizeSettings(s: Settings): Settings {
  const clamp = (v: unknown, min: number, max: number, dflt: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt
  return {
    ...s,
    fontSize: clamp(s.fontSize, 10, 32, DEFAULT_SETTINGS.fontSize),
    lineWidth: clamp(s.lineWidth, 480, 2400, DEFAULT_SETTINGS.lineWidth),
    sidebarWidth: clamp(s.sidebarWidth, 160, 600, DEFAULT_SETTINGS.sidebarWidth),
    sidebarTab: s.sidebarTab === 'outline' ? 'outline' : 'files',
    theme: typeof s.theme === 'string' && s.theme ? s.theme : DEFAULT_SETTINGS.theme,
    imageFolder: typeof s.imageFolder === 'string' && s.imageFolder.trim() ? s.imageFolder.trim() : DEFAULT_SETTINGS.imageFolder,
    plantumlServer: typeof s.plantumlServer === 'string' && /^https?:\/\//.test(s.plantumlServer) ? s.plantumlServer.replace(/\/+$/, '') : DEFAULT_SETTINGS.plantumlServer
  }
}

let store: Store | null = null

export function getStore(): Store {
  if (!store) store = new Store()
  return store
}
