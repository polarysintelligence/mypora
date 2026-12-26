import { es } from './locales/es'

/*
 * Interface translations. The English text is the key, so the code stays readable and a missing
 * translation falls back to English. tests/unit/i18n.test.ts checks that every t('…') has one.
 */

export type Language = 'en' | 'es'
export type LanguageSetting = 'auto' | Language

/** Languages in their own name (never translated, so anyone can find theirs). */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', es: 'Español' }

let current: Language = 'en'

export function getLanguage(): Language {
  return current
}

export function setLanguage(lang: Language): void {
  current = lang
}

/** The interface language for a setting; `auto` follows the first system language Mypora is translated to. */
export function resolveLanguage(setting: LanguageSetting, systemLanguages: readonly string[]): Language {
  if (setting !== 'auto') return setting
  for (const tag of systemLanguages) {
    const base = tag.toLowerCase().split(/[-_]/)[0]
    if (base === 'es' || base === 'en') return base
  }
  return 'en'
}

/** Translates `text`, replacing {0}, {1}… with the arguments. */
export function t(text: string, ...args: (string | number)[]): string {
  const template = current === 'es' ? (es[text] ?? text) : text
  return args.length ? template.replace(/\{(\d)\}/g, (whole, i: string) => (args[+i] === undefined ? whole : String(args[+i]))) : template
}
