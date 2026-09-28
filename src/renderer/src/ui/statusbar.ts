import type { DocStats } from '../editor/stats'
import { h, iconButton } from './dom'

export type CountMode = 'words' | 'characters' | 'lines' | 'minutes'

const MODES: CountMode[] = ['words', 'characters', 'lines', 'minutes']

export interface StatusBarHost {
  toggleSidebar(): void
  toggleSource(): void
  countMode(): CountMode
  setCountMode(mode: CountMode): void
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`
}

function format(stats: DocStats, mode: CountMode): string {
  switch (mode) {
    case 'characters':
      return plural(stats.characters, 'character')
    case 'lines':
      return plural(stats.lines, 'line')
    case 'minutes':
      return `${stats.minutes} min read`
    default:
      return plural(stats.words, 'word')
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
    this.sidebarBtn = iconButton('sidebar', 'Toggle Sidebar', () => host.toggleSidebar(), 'status-btn')
    this.sourceBtn = iconButton('source', 'Toggle Source Code Mode', () => host.toggleSource(), 'status-btn')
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
    this.render()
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
    this.count.textContent = sel ? `${format(sel, mode)} selected` : format(s, mode)
    const lines = [
      `${plural(s.words, 'word')}`,
      `${plural(s.characters, 'character')}`,
      `${plural(s.lines, 'line')}`,
      `Reading time: about ${plural(s.minutes, 'minute')}`
    ]
    if (sel) lines.unshift(`Selection: ${plural(sel.words, 'word')}, ${plural(sel.characters, 'character')}`, '')
    this.count.title = `${lines.join('\n')}\n\nClick to change what is counted.`
  }
}
