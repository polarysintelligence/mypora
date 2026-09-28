import { BUILTIN_THEMES, DEFAULT_SETTINGS, type Platform, type Settings, type ThemeInfo } from '@shared/types'
import { errorMessage, h } from './dom'
import { showModal, toast } from './dialogs'

export interface PreferencesContext {
  platform: Platform
  settings(): Settings
  themes(): ThemeInfo[]
}

const WIDTHS: [number, string][] = [
  [680, 'Narrow (680 px)'],
  [860, 'Default (860 px)'],
  [1040, 'Wide (1040 px)'],
  [1280, 'Extra wide (1280 px)'],
  [2400, 'Full window']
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
      el.prepend(h('option', { text: `Custom (${value})`, attrs: { value: String(value), selected: true } }))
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
    themes.map((t) => [t.id, t.builtin ? t.name : `${t.name} (custom)`]),
    (v) => apply({ theme: v })
  )
  const themesFolder = h('button', { class: 'btn btn-small', text: 'Open Themes Folder', attrs: { type: 'button' }, on: { click: () => void window.mypora.openThemesFolder() } })

  const fontSize = h('input', { class: 'ui-input ui-input-num', attrs: { type: 'number', min: 10, max: 32, step: 1 } })
  fontSize.value = String(s.fontSize)
  fontSize.addEventListener('change', () => {
    const v = Math.round(Number(fontSize.value))
    if (Number.isFinite(v) && v >= 10 && v <= 32) apply({ fontSize: v })
    else fontSize.value = String(ctx.settings().fontSize)
  })

  const width = select<number>(s.lineWidth, WIDTHS, (v) => apply({ lineWidth: v }))

  // Diagrams -------------------------------------------------------------------
  const plantuml = text('plantumlServer', DEFAULT_SETTINGS.plantumlServer, undefined, (v) => (v && !/^https?:\/\/\S+$/.test(v) ? 'The PlantUML server must be an http(s) URL.' : null))

  const pageSize = select<Settings['pdfPageSize']>(
    s.pdfPageSize,
    PAGE_SIZES.map((p) => [p, p]),
    (v) => apply({ pdfPageSize: v })
  )

  const section = (title: string, children: (HTMLElement | null)[]): HTMLElement => h('section', { class: 'pref-section' }, [h('h3', { text: title }), ...children])

  const body = h('div', { class: 'pref-body' }, [
    section('Appearance', [
      field('Theme', h('span', { class: 'pref-row' }, [themeSelect, themesFolder]), 'Put .css files in the themes folder to add your own themes.'),
      field('Font size', h('span', { class: 'pref-row' }, [fontSize, h('span', { class: 'ui-hint', text: 'px' })])),
      field('Line width', width),
      field('Text font', text('editorFont', 'Theme default', fontSuggestions(ctx.platform, false))),
      field('Code font', text('codeFont', 'Theme default', fontSuggestions(ctx.platform, true)))
    ]),
    section('Editor', [
      toggle('autoSave', 'Save automatically', 'Saves files that already exist on disk while you type and when the window loses focus.'),
      toggle('spellcheck', 'Check spelling while typing'),
      toggle('autoPairBrackets', 'Auto-pair brackets and quotes'),
      toggle('autoPairMarkdown', 'Auto-pair Markdown symbols', 'Typing *, _ or ` inserts the closing symbol too.'),
      toggle('pasteRichTextAsMarkdown', 'Convert rich text to Markdown when pasting', 'Otherwise only the plain text is pasted.')
    ]),
    section('Images', [
      field('Copy pasted images to', text('imageFolder', './assets'), 'Relative to the document’s folder. ${filename} is replaced with the document name, e.g. ./${filename}.assets'),
    ]),
    section('Diagrams', [
      toggle('enableRemoteDiagrams', 'Render PlantUML diagrams with a server', 'Mermaid, Graphviz, flowchart.js, ECharts, Markmap and ABC notation always render offline.'),
      field('PlantUML server', plantuml)
    ]),
    section('Files', [toggle('showAllFiles', 'Show all files in the sidebar', 'By default only Markdown files are listed.'), toggle('showHiddenFiles', 'Show hidden files and folders')]),
    section('Export', [field('PDF page size', pageSize)])
  ])

  const header = h('div', { class: 'pref-header' }, [
    h('h2', { class: 'ui-dialog-title', text: 'Settings' }),
    h('button', { class: 'btn primary', text: 'Done', attrs: { type: 'button' }, on: { click: () => modal.close() } })
  ])
  const modal = showModal([header, body], {
    className: 'ui-preferences',
    label: 'Settings',
    onClose: () => {
      // Commit a text field that still has focus.
      const active = document.activeElement
      if (active instanceof HTMLInputElement && body.contains(active)) active.dispatchEvent(new Event('change'))
      open = null
    }
  })
  open = modal
}
