import { BUILTIN_THEMES, DEFAULT_SETTINGS, type Platform, type RemoteConsent, type Settings, type ThemeInfo } from '@shared/types'
import { LANGUAGE_NAMES, t, type LanguageSetting } from '@shared/i18n'
import { errorMessage, h } from './dom'
import { showModal, toast } from './dialogs'

export interface PreferencesContext {
  platform: Platform
  settings(): Settings
  themes(): ThemeInfo[]
}

const WIDTHS: [number, () => string][] = [
  [680, () => t('Narrow')],
  [860, () => t('Normal')],
  [1040, () => t('Wide')],
  [1280, () => t('Extra wide')],
  [2400, () => t('Full window')]
]

const PAGE_SIZES: Settings['pdfPageSize'][] = ['A4', 'Letter', 'Legal', 'A3', 'A5']

function fontSuggestions(platform: Platform, mono: boolean): string[] {
  if (mono) {
    return platform === 'darwin'
      ? ['SF Mono', 'Menlo', 'Monaco', 'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'IBM Plex Mono']
      : ['Cascadia Code', 'Cascadia Mono', 'Consolas', 'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'IBM Plex Mono']
  }
  return platform === 'darwin'
    ? ['-apple-system', 'Helvetica Neue', 'Avenir Next', 'Charter', 'Georgia', 'Iowan Old Style', 'Palatino', 'New York', 'Inter']
    : ['Segoe UI', 'Calibri', 'Cambria', 'Georgia', 'Palatino Linotype', 'Book Antiqua', 'Inter', 'Arial']
}

let open: { close(): void } | null = null

/** Rebuilds the open dialog, e.g. after the language changed. */
export function refreshPreferences(ctx: PreferencesContext): void {
  if (!open) return
  open.close()
  openPreferences(ctx)
}

export function openPreferences(ctx: PreferencesContext): void {
  if (open) return
  const s = ctx.settings()
  const apply = (patch: Partial<Settings>): void => {
    window.mypora.setSettings(patch).catch((err) => toast(errorMessage(err), 'error'))
  }

  const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
    h('label', { class: 'pref-field' }, [h('span', { class: 'pref-label', text: label }), h('span', { class: 'pref-control' }, [control, hint ? h('span', { class: 'ui-hint', text: hint }) : null])])

  const toggle = (key: keyof Settings, label: string, hint?: string): HTMLElement => {
    const input = h('input', { attrs: { type: 'checkbox' } })
    input.checked = !!s[key]
    input.addEventListener('change', () => apply({ [key]: input.checked } as Partial<Settings>))
    return h('label', { class: 'pref-toggle' }, [input, h('span', {}, [h('span', { class: 'pref-toggle-label', text: label }), hint ? h('span', { class: 'ui-hint', text: hint }) : null])])
  }

  const select = <T extends string | number>(value: T, options: [T, string][], onChange: (v: T) => void): HTMLSelectElement => {
    const el = h(
      'select',
      { class: 'ui-input' },
      options.map(([v, text]) => h('option', { text, attrs: { value: String(v), selected: v === value } }))
    )
    if (!options.some(([v]) => v === value)) {
      el.prepend(h('option', { text: t('Custom ({0})', value), attrs: { value: String(value), selected: true } }))
    }
    el.addEventListener('change', () => onChange((typeof value === 'number' ? Number(el.value) : el.value) as T))
    return el
  }

  const text = (key: keyof Settings, placeholder: string, list?: string[], validate?: (v: string) => string | null): HTMLInputElement => {
    const listId = list ? `pref-list-${key}` : null
    const input = h('input', { class: 'ui-input', attrs: { type: 'text', placeholder, spellcheck: 'false', list: listId } })
    input.value = String(s[key] ?? '')
    input.addEventListener('change', () => {
      const v = input.value.trim()
      const problem = validate?.(v)
      if (problem) {
        toast(problem, 'error')
        input.value = String(ctx.settings()[key] ?? '')
        return
      }
      apply({ [key]: v } as Partial<Settings>)
    })
    if (list && listId) {
      const dl = h('datalist', { attrs: { id: listId } }, list.map((f) => h('option', { attrs: { value: f } })))
      queueMicrotask(() => input.parentElement?.appendChild(dl))
    }
    return input
  }

  // Appearance ---------------------------------------------------------------
  const themes = [...BUILTIN_THEMES, ...ctx.themes()]
  const themeSelect = select<string>(
    s.theme,
    themes.map((th) => [th.id, `${th.builtin ? t(th.name) : th.name} (${th.dark ? t('dark') : t('light')})`]),
    (v) => apply({ theme: v })
  )
  const themesFolder = h('button', { class: 'btn btn-small', text: t('Open Themes Folder…'), attrs: { type: 'button' }, on: { click: () => void window.mypora.openThemesFolder() } })

  const fontSize = h('input', { class: 'ui-input ui-input-num', attrs: { type: 'number', min: 10, max: 32, step: 1 } })
  fontSize.value = String(s.fontSize)
  fontSize.addEventListener('change', () => {
    const v = Math.round(Number(fontSize.value))
    if (Number.isFinite(v) && v >= 10 && v <= 32) apply({ fontSize: v })
    else fontSize.value = String(ctx.settings().fontSize)
  })

  const width = select<number>(s.lineWidth, WIDTHS.map(([w, name]) => [w, name()]), (v) => apply({ lineWidth: v }))

  // Diagrams -------------------------------------------------------------------
  const plantuml = text('plantumlServer', DEFAULT_SETTINGS.plantumlServer, undefined, (v) => (v && !/^https?:\/\/\S+$/.test(v) ? t('The PlantUML server must be an http(s) URL.') : null))

  const plantumlConsent = select<RemoteConsent>(
    s.plantumlConsent,
    [
      ['ask', t('Ask before sending')],
      ['allow', t('Always allow')],
      ['deny', t('Never send')]
    ],
    (v) => apply({ plantumlConsent: v })
  )
  plantumlConsent.dataset.setting = 'plantumlConsent'

  const language = select<LanguageSetting>(s.language, [['auto', t('Same as the system')], ['en', LANGUAGE_NAMES.en], ['es', LANGUAGE_NAMES.es]], (v) => apply({ language: v }))
  language.dataset.setting = 'language'

  const pageSize = select<Settings['pdfPageSize']>(
    s.pdfPageSize,
    PAGE_SIZES.map((p) => [p, p]),
    (v) => apply({ pdfPageSize: v })
  )

  const section = (title: string, children: (HTMLElement | null)[]): HTMLElement => h('section', { class: 'pref-section' }, [h('h3', { text: title }), ...children])

  const body = h('div', { class: 'pref-body' }, [
    section(t('Language'), [field(t('Interface language'), language)]),
    section(t('Appearance'), [
      field(t('Theme'), h('span', { class: 'pref-row' }, [themeSelect, themesFolder]), t('Put .css files in the themes folder to add your own themes.')),
      field(t('Font size'), h('span', { class: 'pref-row' }, [fontSize, h('span', { class: 'ui-hint', text: 'px' })])),
      field(t('Line width'), width),
      field(t('Text font'), text('editorFont', t('Theme default'), fontSuggestions(ctx.platform, false))),
      field(t('Code font'), text('codeFont', t('Theme default'), fontSuggestions(ctx.platform, true)))
    ]),
    section(t('Editor'), [
      toggle('autoSave', t('Save automatically'), t('Once a document has been saved for the first time, changes are saved while you type.')),
      toggle('spellcheck', t('Check spelling while typing')),
      toggle('autoPairBrackets', t('Close brackets and quotes automatically')),
      toggle('autoPairMarkdown', t('Close Markdown symbols automatically'), t('Typing *, _ or ` inserts the closing symbol too.')),
      toggle('pasteRichTextAsMarkdown', t('Keep formatting when pasting'), t('Bold, headings, lists and links copied from the web or Word are kept. Otherwise only the plain text is pasted.'))
    ]),
    section(t('Images'), [
      field(t('Folder for images'), text('imageFolder', './assets'), t('Images you insert are copied here, next to your document. ${filename} is replaced with the document name, e.g. ./${filename}.assets')),
    ]),
    section(t('Diagrams'), [
      field(t('PlantUML diagrams'), plantumlConsent, t('They are drawn by an external server, which receives the text of the diagram. All other diagrams are drawn on this computer.')),
      field(t('PlantUML server'), plantuml)
    ]),
    section(t('Files'), [toggle('showAllFiles', t('Show all files in the sidebar'), t('Normally only documents Mypora can edit are listed.')), toggle('showHiddenFiles', t('Show hidden files and folders'))]),
    section(t('Export'), [field(t('PDF page size'), pageSize)])
  ])

  const header = h('div', { class: 'pref-header' }, [
    h('h2', { class: 'ui-dialog-title', text: t('Settings') }),
    h('button', { class: 'btn primary', text: t('Done'), attrs: { type: 'button' }, on: { click: () => modal.close() } })
  ])
  const modal = showModal([header, body], {
    className: 'ui-preferences',
    label: t('Settings'),
    onClose: () => {
      // Commit a text field that still has focus.
      const active = document.activeElement
      if (active instanceof HTMLInputElement && body.contains(active)) active.dispatchEvent(new Event('change'))
      open = null
    }
  })
  open = modal
}
