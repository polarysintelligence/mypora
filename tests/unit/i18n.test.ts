import { afterEach, describe, expect, it } from 'vitest'
import { resolveLanguage, setLanguage, t } from '@shared/i18n'
import { es } from '@shared/locales/es'
import { BUILTIN_THEMES } from '@shared/types'

const sources = import.meta.glob<string>('../../src/**/*.ts', { query: '?raw', import: 'default', eager: true })

const used = new Set<string>()
for (const [file, text] of Object.entries(sources)) {
  if (file.endsWith('i18n.ts')) continue
  for (const m of text.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) used.add(m[1].replace(/\\'/g, "'"))
  // Lists whose entries are translated when they are shown.
  const phrases = /const SEARCH_PHRASES = \[([^\]]*)\]/.exec(text)?.[1] ?? ''
  for (const m of phrases.matchAll(/'([^']+)'/g)) used.add(m[1])
  const callouts = /const CALLOUT_TITLES[^{]*\{([^}]*)\}/.exec(text)?.[1] ?? ''
  for (const m of callouts.matchAll(/: '([^']+)'/g)) used.add(m[1])
}
for (const theme of BUILTIN_THEMES) used.add(theme.name)

describe('translations', () => {
  afterEach(() => setLanguage('en'))

  it('cover every text in the interface', () => {
    expect(used.size).toBeGreaterThan(250)
    expect([...used].filter((key) => !(key in es))).toEqual([])
  })

  it('have no leftovers', () => {
    expect(Object.keys(es).filter((key) => !used.has(key))).toEqual([])
  })

  it('keep the placeholders', () => {
    const marks = (s: string): string[] => (s.match(/\{\d\}|\$\{\w+\}|\$(?!\{)/g) ?? []).sort()
    for (const [key, value] of Object.entries(es)) expect(marks(value), key).toEqual(marks(key))
  })

  it('fill in arguments and fall back to English', () => {
    expect(t('Move “{0}” to the {1}?', 'a.md', 'Trash')).toBe('Move “a.md” to the Trash?')
    setLanguage('es')
    expect(t('Could not save “{0}”: {1}', 'a.md', '{0}')).toBe('No se ha podido guardar «a.md»: {0}')
    expect(t('not translated')).toBe('not translated')
  })

  it('follow the system language unless one is chosen', () => {
    expect(resolveLanguage('auto', ['es-MX', 'en-US'])).toBe('es')
    expect(resolveLanguage('auto', ['fr-FR', 'es-ES'])).toBe('es')
    expect(resolveLanguage('auto', ['de-DE'])).toBe('en')
    expect(resolveLanguage('en', ['es-ES'])).toBe('en')
  })
})
