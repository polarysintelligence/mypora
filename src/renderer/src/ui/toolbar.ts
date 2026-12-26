import { t } from '@shared/i18n'
import type { MenuCommand } from '@shared/types'
import { h, icon, localized } from './dom'
import { popupMenu, type MenuEntry } from './menu'

/*
 * The format bar: the everyday formatting commands as buttons, so nobody has to know Markdown (or the
 * shortcuts) to use them. Every button runs the same command as its menu item.
 */

export interface ToolbarHost {
  run(command: MenuCommand): void
}

const HEADINGS: MenuCommand[] = ['heading-1', 'heading-2', 'heading-3', 'heading-4', 'heading-5', 'heading-6']

export class Toolbar {
  readonly el: HTMLElement
  private readonly buttons = new Map<MenuCommand, HTMLButtonElement>()
  private readonly styleLabel = h('span', { class: 'tb-style-label' })
  private active = new Set<MenuCommand>()

  constructor(private readonly host: ToolbarHost) {
    const style = this.button('tb-style', [this.styleLabel, icon('chevron', 'tb-caret')], () => t('Paragraph style'), (el) => popupMenu(this.styleEntries(), el, 'left'))
    style.setAttribute('aria-haspopup', 'menu')
    const more = this.button('tb-more', [icon('plus'), h('span', { class: 'tb-label' }), icon('chevron', 'tb-caret')], () => t('Insert something else'), (el) => popupMenu(this.insertEntries(), el, 'left'))
    more.setAttribute('aria-haspopup', 'menu')
    const pdf = this.button('tb-export', [icon('export'), h('span', { class: 'tb-label' })], () => t('Save a PDF copy to print or share'), () => host.run('export-pdf'))
    localized(() => {
      more.querySelector('.tb-label')!.textContent = t('Insert')
      pdf.querySelector('.tb-label')!.textContent = 'PDF'
    })
    const sep = (): HTMLElement => h('span', { class: 'tb-sep', attrs: { role: 'separator', 'aria-orientation': 'vertical' } })
    this.el = h('div', { class: 'toolbar', attrs: { id: 'toolbar', role: 'toolbar' } }, [
      style,
      sep(),
      this.command('bold', h('b', { text: 'B' }), () => t('Bold')),
      this.command('italic', h('i', { text: 'I' }), () => t('Italic')),
      this.command('underline', h('u', { text: 'U' }), () => t('Underline')),
      this.command('highlight', h('span', { class: 'tb-mark', text: 'A' }), () => t('Highlight')),
      sep(),
      this.command('bullet-list', icon('list-bullet'), () => t('Bulleted List')),
      this.command('ordered-list', icon('list-number'), () => t('Numbered List')),
      this.command('task-list', icon('list-task'), () => t('Task List')),
      this.command('quote', icon('quote'), () => t('Quote')),
      sep(),
      this.command('link', icon('link'), () => t('Link')),
      this.command('image-local', icon('image'), () => t('Image')),
      this.command('insert-table', icon('table'), () => t('Table')),
      more,
      h('span', { class: 'tb-space' }),
      pdf
    ])
    localized(() => {
      this.el.setAttribute('aria-label', t('Format Bar'))
      this.renderStyle()
    })
  }

  private button(cls: string, children: Node[], title: () => string, onClick: (el: HTMLButtonElement) => void): HTMLButtonElement {
    const el = h('button', { class: `tb-btn ${cls}`.trim(), attrs: { type: 'button' } }, children)
    // Keep the text selected: the commands act on it.
    el.addEventListener('mousedown', (e) => e.preventDefault())
    el.addEventListener('click', () => onClick(el))
    localized(() => {
      el.title = title()
      el.setAttribute('aria-label', title())
    })
    return el
  }

  private command(command: MenuCommand, content: Node, title: () => string): HTMLButtonElement {
    const el = this.button('', [content], title, () => this.host.run(command))
    el.dataset.command = command
    this.buttons.set(command, el)
    return el
  }

  private styleName(command: MenuCommand): string {
    if (command === 'paragraph') return t('Normal Text')
    return t('Heading {0}', command.slice(-1))
  }

  private currentStyle(): MenuCommand {
    return HEADINGS.find((c) => this.active.has(c)) ?? 'paragraph'
  }

  private styleEntries(): MenuEntry[] {
    const current = this.currentStyle()
    return (['paragraph', ...HEADINGS] as MenuCommand[]).map((command) => ({
      label: this.styleName(command),
      className: `tb-style-${command}`,
      checked: command === current,
      action: () => this.host.run(command)
    }))
  }

  private insertEntries(): MenuEntry[] {
    const item = (label: string, command: MenuCommand): MenuEntry => ({ label, action: () => this.host.run(command) })
    return [
      item(t('Horizontal Line'), 'hr'),
      item(t('Footnote'), 'footnote'),
      item(t('Table of Contents'), 'toc'),
      item(t('Callout Box'), 'callout-note'),
      'separator',
      item(t('Formula Block'), 'math-block'),
      item(t('Code Block'), 'code-block'),
      item(t('Flowchart'), 'diagram-flowchart'),
      item(t('Mind Map'), 'diagram-mindmap'),
      'separator',
      item(t('Clear Format'), 'clear-format')
    ]
  }

  private renderStyle(): void {
    this.styleLabel.textContent = this.styleName(this.currentStyle())
  }

  setActive(active: Set<MenuCommand>): void {
    this.active = active
    for (const [command, el] of this.buttons) {
      const on = active.has(command)
      el.classList.toggle('on', on)
      if (command !== 'image-local' && command !== 'insert-table') el.setAttribute('aria-pressed', String(on))
    }
    this.renderStyle()
  }
}
