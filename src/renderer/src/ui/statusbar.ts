import type { DocStats } from '../editor/stats'
import { getLanguage, t } from '@shared/i18n'
import { h, iconButton, localized, setButtonTitle } from './dom'

export type CountMode = 'words' | 'characters' | 'lines' | 'minutes'

const MODES: CountMode[] = ['words', 'characters', 'lines', 'minutes']

export interface StatusBarHost {
  toggleSidebar(): void
  toggleSource(): void
  countMode(): CountMode
  setCountMode(mode: CountMode): void
}

function number(n: number): string {
  return n.toLocaleString(getLanguage())
}

const words = (n: number): string => (n === 1 ? t('1 word') : t('{0} words', number(n)))
const characters = (n: number): string => (n === 1 ? t('1 character') : t('{0} characters', number(n)))
const linesText = (n: number): string => (n === 1 ? t('1 line') : t('{0} lines', number(n)))

function format(stats: DocStats, mode: CountMode): string {
  switch (mode) {
    case 'characters':
      return characters(stats.characters)
    case 'lines':
      return linesText(stats.lines)
    case 'minutes':
      return t('{0} min read', number(stats.minutes))
    default:
      return words(stats.words)
  }
}

export class StatusBar {
  readonly el: HTMLElement
  private readonly sidebarBtn: HTMLButtonElement
  private readonly sourceBtn: HTMLButtonElement
  private readonly count: HTMLButtonElement
  private readonly info: HTMLElement
  private stats: DocStats = { words: 0, characters: 0, lines: 0, minutes: 0 }
  private selection: DocStats | null = null

  constructor(private readonly host: StatusBarHost) {
    this.sidebarBtn = iconButton('sidebar', '', () => host.toggleSidebar(), 'status-btn')
    this.sourceBtn = iconButton('source', '', () => host.toggleSource(), 'status-btn')
    this.info = h('span', { class: 'status-info' })
    this.count = h('button', {
      class: 'status-count',
      attrs: { type: 'button' },
      on: {
        click: () => {
          const next = MODES[(MODES.indexOf(host.countMode()) + 1) % MODES.length]
          host.setCountMode(next)
          this.render()
        }
      }
    })
    this.el = h('footer', { class: 'statusbar', attrs: { id: 'statusbar' } }, [
      h('div', { class: 'status-left' }, [this.sidebarBtn, this.sourceBtn]),
      h('div', { class: 'status-right' }, [this.info, this.count])
    ])
    localized(() => {
      setButtonTitle(this.sidebarBtn, t('Show or hide the sidebar'))
      setButtonTitle(this.sourceBtn, t('Show or hide the Markdown code'))
      this.render()
    })
  }

  setView(sidebar: boolean, source: boolean): void {
    this.sidebarBtn.classList.toggle('on', sidebar)
    this.sidebarBtn.setAttribute('aria-pressed', String(sidebar))
    this.sourceBtn.classList.toggle('on', source)
    this.sourceBtn.setAttribute('aria-pressed', String(source))
  }

  /** Short transient/extra info shown to the left of the counter (e.g. line endings, "Saved"). */
  setInfo(text: string, title = ''): void {
    this.info.textContent = text
    this.info.title = title
  }

  setStats(stats: DocStats, selection: DocStats | null): void {
    this.stats = stats
    this.selection = selection
    this.render()
  }

  private render(): void {
    const mode = this.host.countMode()
    const s = this.stats
    const sel = this.selection
    this.count.textContent = sel ? t('{0} selected', format(sel, mode)) : format(s, mode)
    const lines = [words(s.words), characters(s.characters), linesText(s.lines), s.minutes === 1 ? t('Reading time: about 1 minute') : t('Reading time: about {0} minutes', number(s.minutes))]
    if (sel) lines.unshift(t('Selection: {0}', `${words(sel.words)}, ${characters(sel.characters)}`), '')
    this.count.title = `${lines.join('\n')}\n\n${t('Click to change what is counted.')}`
  }
}
