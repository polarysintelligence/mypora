import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadSettings, patchSettings } from '@shared/settings'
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
      this.data.settings = loadSettings(raw.settings ?? {})
      this.data.recent = Array.isArray(raw.recent) ? raw.recent.filter((p) => typeof p === 'string').slice(0, MAX_RECENT) : []
    } catch {
      // first run or unreadable file: keep defaults
    }
  }

  get settings(): Settings {
    return this.data.settings
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = patchSettings(this.data.settings, patch)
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

let store: Store | null = null

export function getStore(): Store {
  if (!store) store = new Store()
  return store
}
