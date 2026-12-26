import { describe, expect, it } from 'vitest'
import { loadSettings, patchSettings } from '@shared/settings'
import { DEFAULT_SETTINGS } from '@shared/types'

describe('PlantUML permission', () => {
  it('asks by default', () => {
    expect(DEFAULT_SETTINGS.plantumlConsent).toBe('ask')
  })

  it('does not take the old default for permission, but keeps an explicit "off"', () => {
    expect(loadSettings({ enableRemoteDiagrams: true }).plantumlConsent).toBe('ask')
    expect(loadSettings({ enableRemoteDiagrams: false }).plantumlConsent).toBe('deny')
    expect(loadSettings({ enableRemoteDiagrams: true })).not.toHaveProperty('enableRemoteDiagrams')
  })

  it('asks again when the value is unknown or the server changes', () => {
    expect(loadSettings({ plantumlConsent: 'yes' as never }).plantumlConsent).toBe('ask')
    const allowed = patchSettings({ ...DEFAULT_SETTINGS, plantumlServer: 'https://uml.example.org' }, { plantumlConsent: 'allow' })
    expect(allowed.plantumlConsent).toBe('allow')
    expect(patchSettings(allowed, { fontSize: 18 }).plantumlConsent).toBe('allow')
    // Clearing the field goes back to plantuml.com, which was never allowed.
    const cleared = patchSettings(allowed, { plantumlServer: '' })
    expect(cleared.plantumlServer).toBe(DEFAULT_SETTINGS.plantumlServer)
    expect(cleared.plantumlConsent).toBe('ask')
    expect(patchSettings({ ...allowed, plantumlConsent: 'deny' }, { plantumlServer: '' }).plantumlConsent).toBe('deny')
  })
})

describe('welcome document', () => {
  it('is only for new users', () => {
    expect(DEFAULT_SETTINGS.welcomeShown).toBe(false)
    expect(loadSettings({ theme: 'nord' }).welcomeShown).toBe(true)
  })
})
