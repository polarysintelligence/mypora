import { DEFAULT_SETTINGS, type Settings } from './types'

/** Settings as stored by any version of the app. */
type StoredSettings = Partial<Settings> & { enableRemoteDiagrams?: unknown }

const PAGE_SIZES: Settings['pdfPageSize'][] = ['A4', 'Letter', 'Legal', 'A3', 'A5']

function oneOf<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

export function sanitizeSettings(s: Settings): Settings {
  const clamp = (v: unknown, min: number, max: number, dflt: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt
  return {
    ...s,
    language: oneOf(s.language, ['auto', 'en', 'es'] as const, 'auto'),
    fontSize: clamp(s.fontSize, 10, 32, DEFAULT_SETTINGS.fontSize),
    lineWidth: clamp(s.lineWidth, 480, 2400, DEFAULT_SETTINGS.lineWidth),
    sidebarWidth: clamp(s.sidebarWidth, 160, 600, DEFAULT_SETTINGS.sidebarWidth),
    sidebarTab: s.sidebarTab === 'outline' ? 'outline' : 'files',
    theme: typeof s.theme === 'string' && s.theme ? s.theme : DEFAULT_SETTINGS.theme,
    imageFolder: typeof s.imageFolder === 'string' && s.imageFolder.trim() ? s.imageFolder.trim() : DEFAULT_SETTINGS.imageFolder,
    plantumlServer: typeof s.plantumlServer === 'string' && /^https?:\/\//.test(s.plantumlServer) ? s.plantumlServer.replace(/\/+$/, '') : DEFAULT_SETTINGS.plantumlServer,
    plantumlConsent: oneOf(s.plantumlConsent, ['ask', 'allow', 'deny'] as const, 'ask'),
    pdfPageSize: oneOf(s.pdfPageSize, PAGE_SIZES, DEFAULT_SETTINGS.pdfPageSize)
  }
}

/** Reads settings saved by this or an earlier version. */
export function loadSettings(raw: StoredSettings): Settings {
  const { enableRemoteDiagrams, ...rest } = raw
  const merged: Settings = { ...DEFAULT_SETTINGS, ...rest }
  // Someone who already used the app doesn't need the welcome document.
  if (raw.welcomeShown === undefined) merged.welcomeShown = true
  // Earlier versions sent PlantUML diagrams without asking. "Off" is kept, but "on" was only the default, not permission.
  if (raw.plantumlConsent === undefined && enableRemoteDiagrams === false) merged.plantumlConsent = 'deny'
  return sanitizeSettings(merged)
}

export function patchSettings(prev: Settings, patch: Partial<Settings>): Settings {
  const next = sanitizeSettings({ ...prev, ...patch })
  // Permission was given for one server; another one has to be allowed again.
  if (next.plantumlServer !== prev.plantumlServer && patch.plantumlConsent === undefined && next.plantumlConsent === 'allow') next.plantumlConsent = 'ask'
  return next
}
