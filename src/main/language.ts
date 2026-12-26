import { app } from 'electron'
import { resolveLanguage, setLanguage, type Language } from '@shared/i18n'
import { getStore } from './settings'

export function systemLanguage(): Language {
  return resolveLanguage('auto', app.getPreferredSystemLanguages())
}

/** Applies the language setting to the main process (menus and native dialogs). */
export function applyLanguage(): void {
  setLanguage(resolveLanguage(getStore().settings.language, app.getPreferredSystemLanguages()))
}
