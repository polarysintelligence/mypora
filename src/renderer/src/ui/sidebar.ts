import type { DirEntry, Platform } from '@shared/types'
import { t } from '@shared/i18n'
import type { Heading } from '../editor/headings'
import { basename, dirname, errorMessage, h, icon, iconButton, isInside, localized, setButtonTitle } from './dom'
import { popupMenu, type MenuEntry } from './menu'
import { promptText, toast } from './dialogs'

export type SidebarTab = 'files' | 'outline'

export interface SidebarHost {
  platform: Platform
  /** Path of the current document (highlighted in the tree). */
  currentPath(): string | null
  openFile(path: string, newWindow: boolean): void
  jumpTo(pos: number): void
  onTabChange(tab: SidebarTab): void
  onWidthChange(width: number, done: boolean): void
  /** A file or folder was renamed; update the document path if it was affected. */
  onRenamed(oldPath: string, newPath: string): void
  /** The folder shown in the file tree changed (null when closed). */
  onFolderChange(folder: string | null): void
  showAllFiles(): boolean
  showHiddenFiles(): boolean
  toggleSetting(key: 'showAllFiles' | 'showHiddenFiles'): void
}

export const SIDEBAR_MIN = 200
export const SIDEBAR_MAX = 560

export class Sidebar {
  readonly el: HTMLElement
  private tab: SidebarTab = 'files'
  private folder: string | null = null
  /** The folder was derived from the open document rather than chosen by the user. */
  private implicitFolder = false
  private readonly expanded = new Set<string>()
  private readonly children = new Map<string, DirEntry[]>()
  private readonly errors = new Map<string, string>()
  private generation = 0
  private readonly tabButtons: Record<SidebarTab, HTMLButtonElement>
  private readonly panels: Record<SidebarTab, HTMLElement>
  private readonly folderName: HTMLElement
  private readonly folderHeader: HTMLElement
  private readonly tree: HTMLElement
  private readonly filesEmpty: HTMLElement
  private readonly outline: HTMLElement
  private readonly outlineEmpty: HTMLElement
  private headings: Heading[] = []
  private activeHeading = -1
  private readonly caseInsensitive: boolean
  private visible = false

  constructor(private readonly host: SidebarHost) {
    this.caseInsensitive = host.platform !== 'linux'
    const tabButton = (tab: SidebarTab, iconName: string): HTMLButtonElement =>
      h('button', { class: 'sidebar-tab', attrs: { type: 'button', role: 'tab', 'data-tab': tab }, on: { click: () => this.setTab(tab, true) } }, [icon(iconName), h('span')])
    this.tabButtons = { files: tabButton('files', 'files'), outline: tabButton('outline', 'outline') }

    this.folderName = h('span', { class: 'folder-name' })
    const newFile = iconButton('plus', '', () => void this.newFile(this.folder!))
    const more = iconButton('more', '', (e) => this.showFolderMenu(e.currentTarget as HTMLElement))
    this.folderHeader = h('div', { class: 'folder-header' }, [
      this.folderName,
      newFile,
      more
    ])
    this.tree = h('div', { class: 'tree', attrs: { role: 'tree', tabindex: 0 } })
    const noFolder = h('p')
    const noFolderHint = h('p', { class: 'ui-hint' })
    const openFolder = h('button', { class: 'btn btn-small', attrs: { type: 'button' }, on: { click: () => void this.chooseFolder() } })
    this.filesEmpty = h('div', { class: 'sidebar-empty' }, [noFolder, noFolderHint, openFolder])
    this.outline = h('div', { class: 'outline', attrs: { role: 'tree', tabindex: 0 } })
    const noHeadings = h('p')
    const noHeadingsHint = h('p', { class: 'ui-hint' })
    this.outlineEmpty = h('div', { class: 'sidebar-empty' }, [noHeadings, noHeadingsHint])

    this.panels = {
      files: h('div', { class: 'sidebar-panel', attrs: { role: 'tabpanel', 'data-panel': 'files' } }, [this.folderHeader, this.tree, this.filesEmpty]),
      outline: h('div', { class: 'sidebar-panel', attrs: { role: 'tabpanel', 'data-panel': 'outline' } }, [this.outline, this.outlineEmpty])
    }
    const resizer = h('div', { class: 'sidebar-resizer', attrs: { role: 'separator', 'aria-orientation': 'vertical' } })
    this.el = h('aside', { class: 'sidebar', attrs: { id: 'sidebar' } }, [
      h('div', { class: 'sidebar-header' }, [h('div', { class: 'sidebar-tabs', attrs: { role: 'tablist' } }, [this.tabButtons.files, this.tabButtons.outline])]),
      this.panels.files,
      this.panels.outline,
      resizer
    ])

    this.tree.addEventListener('click', (e) => this.onTreeClick(e))
    this.tree.addEventListener('auxclick', (e) => {
      const row = this.rowOf(e.target)
      if (e.button === 1 && row && row.dataset.dir !== '1') this.host.openFile(row.dataset.path!, true)
    })
    this.tree.addEventListener('contextmenu', (e) => this.onTreeContextMenu(e))
    this.tree.addEventListener('keydown', (e) => this.onTreeKey(e))
    this.outline.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('.outline-item')
      if (item) this.host.jumpTo(this.headings[Number(item.dataset.index)]?.from ?? 0)
    })
    this.outline.addEventListener('keydown', (e) => this.onOutlineKey(e))
    this.el.addEventListener('contextmenu', (e) => {
      // No native context menu in the sidebar chrome.
      if (!(e.target as HTMLElement).closest('input, textarea')) e.preventDefault()
    })
    this.initResizer(resizer)
    this.setTab('files', false)
    localized(() => {
      this.tabButtons.files.lastElementChild!.textContent = t('Files')
      this.tabButtons.outline.lastElementChild!.textContent = t('Outline')
      this.tree.setAttribute('aria-label', t('Files'))
      this.outline.setAttribute('aria-label', t('Outline'))
      resizer.setAttribute('aria-label', t('Resize sidebar'))
      setButtonTitle(newFile, t('New Document'))
      setButtonTitle(more, t('More'))
      noFolder.textContent = t('No folder open')
      noFolderHint.textContent = t('Open the folder where you keep your documents to see them all here.')
      openFolder.textContent = t('Open Folder…')
      noHeadings.textContent = t('No headings')
      noHeadingsHint.textContent = t('Headings you add appear here.')
      this.renderFiles()
      this.renderOutline()
    })
  }

  // -------------------------------------------------------------------------
  // Tabs and visibility

  get currentTab(): SidebarTab {
    return this.tab
  }

  setTab(tab: SidebarTab, user: boolean): void {
    this.tab = tab
    for (const t of ['files', 'outline'] as const) {
      this.tabButtons[t].classList.toggle('active', t === tab)
      this.tabButtons[t].setAttribute('aria-selected', String(t === tab))
      this.panels[t].hidden = t !== tab
    }
    if (user) this.host.onTabChange(tab)
    if (tab === 'outline') this.scrollActiveHeadingIntoView()
  }

  setVisible(visible: boolean): void {
    const was = this.visible
    this.visible = visible
    if (visible && !was) {
      if (this.folder) void this.refreshAll()
      this.scrollActiveHeadingIntoView()
    }
  }

  focusPanel(): void {
    ;(this.tab === 'files' ? this.tree : this.outline).focus()
  }

  // -------------------------------------------------------------------------
  // Folder

  get currentFolder(): string | null {
    return this.folder
  }

  get isImplicitFolder(): boolean {
    return this.implicitFolder
  }

  private key(p: string): string {
    const s = p.replace(/\\/g, '/').replace(/(.)\/+$/, '$1')
    return this.caseInsensitive ? s.toLowerCase() : s
  }

  /** Opens `folder` in the file tree. `implicit` folders follow the open document. */
  setFolder(folder: string | null, implicit = false): void {
    if (folder && this.folder && this.key(folder) === this.key(this.folder)) {
      if (!implicit) this.implicitFolder = false
      return
    }
    this.folder = folder
    this.implicitFolder = !!folder && implicit
    this.generation++
    this.expanded.clear()
    this.children.clear()
    this.errors.clear()
    this.tree.scrollTop = 0
    this.renderFiles()
    this.host.onFolderChange(folder)
    if (folder) void this.loadDir(folder).then(() => this.revealCurrent())
  }

  /** Called when a document is opened: an implicit (or missing) folder follows the document. */
  documentOpened(path: string | null): void {
    if (path && (!this.folder || (this.implicitFolder && !isInside(path, this.folder, this.caseInsensitive)))) {
      this.setFolder(dirname(path), true)
      return
    }
    this.markActive()
    void this.revealCurrent()
  }

  private async chooseFolder(): Promise<void> {
    const folder = await window.mypora.openFolderDialog()
    if (folder) this.setFolder(folder)
  }

  private async loadDir(dir: string): Promise<void> {
    const gen = this.generation
    try {
      const entries = await window.mypora.listDir(dir)
      if (gen !== this.generation) return
      this.children.set(this.key(dir), entries)
      this.errors.delete(this.key(dir))
    } catch (err) {
      if (gen !== this.generation) return
      if (this.folder && this.key(dir) === this.key(this.folder)) {
        this.children.delete(this.key(dir))
        this.errors.set(this.key(dir), errorMessage(err))
      } else {
        // The directory disappeared: forget it.
        this.children.delete(this.key(dir))
        this.expanded.delete(this.key(dir))
      }
    }
    this.renderFiles()
  }

  /** The folder watcher reported a change inside `dir`. */
  folderChanged(dir: string): void {
    if (!this.folder) return
    const k = this.key(dir)
    if (this.children.has(k) || k === this.key(this.folder)) void this.loadDir(dir)
    // A removed directory: its parent listing changes as well.
    const parent = dirname(dir)
    if (parent !== dir && this.children.has(this.key(parent)) && !this.children.has(k)) void this.loadDir(parent)
  }

  async refreshAll(): Promise<void> {
    if (!this.folder) return
    const dirs = [this.folder, ...[...this.expanded].map((k) => this.findDirPath(k)).filter((p): p is string => !!p)]
    await Promise.all(dirs.map((d) => this.loadDir(d)))
  }

  private findDirPath(k: string): string | null {
    for (const entries of this.children.values()) {
      for (const e of entries) if (e.isDirectory && this.key(e.path) === k) return e.path
    }
    return null
  }

  /** Expands the ancestors of the current document and scrolls it into view. */
  private async revealCurrent(): Promise<void> {
    const path = this.host.currentPath()
    if (!path || !this.folder || !isInside(path, this.folder, this.caseInsensitive)) {
      this.markActive()
      return
    }
    const chain: string[] = []
    for (let d = dirname(path); this.key(d) !== this.key(this.folder) && d !== dirname(d); d = dirname(d)) chain.unshift(d)
    for (const d of chain) {
      this.expanded.add(this.key(d))
      if (!this.children.has(this.key(d))) await this.loadDir(d)
    }
    this.renderFiles()
    this.tree.querySelector<HTMLElement>('.tree-row.active')?.scrollIntoView({ block: 'nearest' })
  }

  // -------------------------------------------------------------------------
  // Tree rendering

  private renderFiles(): void {
    const folder = this.folder
    this.folderHeader.hidden = !folder
    this.tree.hidden = !folder
    this.filesEmpty.hidden = !!folder
    if (!folder) {
      this.tree.replaceChildren()
      return
    }
    this.folderName.textContent = basename(folder)
    this.folderName.title = folder
    const scroll = this.tree.scrollTop
    const focusedPath = (document.activeElement as HTMLElement | null)?.closest?.('.tree-row') ? (document.activeElement as HTMLElement).dataset.path : null
    const frag = document.createDocumentFragment()
    const rootKey = this.key(folder)
    const error = this.errors.get(rootKey)
    if (error) {
      frag.appendChild(h('div', { class: 'tree-message', text: error }))
    } else if (!this.children.has(rootKey)) {
      frag.appendChild(h('div', { class: 'tree-message', text: t('Loading…') }))
    } else {
      this.renderEntries(this.children.get(rootKey)!, 0, frag)
      if (!this.children.get(rootKey)!.length) frag.appendChild(h('div', { class: 'tree-message', text: this.host.showAllFiles() ? t('This folder is empty') : t('No documents here yet') }))
    }
    this.tree.replaceChildren(frag)
    this.tree.scrollTop = scroll
    this.markActive()
    if (focusedPath) this.rowFor(focusedPath)?.focus()
  }

  private renderEntries(entries: DirEntry[], depth: number, parent: Node): void {
    for (const e of entries) {
      const k = this.key(e.path)
      const open = e.isDirectory && this.expanded.has(k)
      const row = h(
        'div',
        {
          class: `tree-row${e.isDirectory ? ' is-dir' : e.isMarkdown ? ' is-md' : ' is-other'}${open ? ' open' : ''}`,
          title: e.path,
          style: `--depth: ${depth}`,
          attrs: { role: 'treeitem', tabindex: -1, 'data-path': e.path, 'data-dir': e.isDirectory ? '1' : null, 'aria-level': depth + 1, 'aria-expanded': e.isDirectory ? String(open) : null }
        },
        [e.isDirectory ? icon('chevron', 'tree-chevron') : h('span', { class: 'tree-chevron' }), icon(e.isDirectory ? 'folder' : 'file', 'tree-icon'), h('span', { class: 'tree-name', text: e.name })]
      )
      parent.appendChild(row)
      if (open) {
        const kids = this.children.get(k)
        if (kids) {
          if (kids.length) {
            const group = h('div', { class: 'tree-group', attrs: { role: 'group' } })
            this.renderEntries(kids, depth + 1, group)
            parent.appendChild(group)
          } else {
            parent.appendChild(h('div', { class: 'tree-message', style: `--depth: ${depth + 1}`, text: t('Empty') }))
          }
        }
      }
    }
  }

  private markActive(): void {
    const current = this.host.currentPath()
    const k = current ? this.key(current) : null
    for (const row of this.tree.querySelectorAll<HTMLElement>('.tree-row')) {
      const on = !!k && this.key(row.dataset.path!) === k
      row.classList.toggle('active', on)
      if (on) row.setAttribute('aria-selected', 'true')
      else row.removeAttribute('aria-selected')
    }
  }

  private rowOf(target: EventTarget | null): HTMLElement | null {
    return (target as HTMLElement | null)?.closest?.<HTMLElement>('.tree-row') ?? null
  }

  private rowFor(path: string): HTMLElement | null {
    const k = this.key(path)
    for (const row of this.tree.querySelectorAll<HTMLElement>('.tree-row')) if (this.key(row.dataset.path!) === k) return row
    return null
  }

  private toggleDir(path: string, open?: boolean): void {
    const k = this.key(path)
    const next = open ?? !this.expanded.has(k)
    if (next) {
      this.expanded.add(k)
      if (!this.children.has(k)) {
        void this.loadDir(path)
        return
      }
    } else {
      this.expanded.delete(k)
    }
    this.renderFiles()
  }

  private activateRow(row: HTMLElement, newWindow: boolean): void {
    const path = row.dataset.path!
    if (row.dataset.dir === '1') {
      this.toggleDir(path)
      return
    }
    if (row.classList.contains('is-md')) this.host.openFile(path, newWindow)
    else void window.mypora.openExternal(path).catch((err) => toast(errorMessage(err), 'error'))
  }

  private onTreeClick(e: MouseEvent): void {
    const row = this.rowOf(e.target)
    if (!row) return
    row.focus()
    this.activateRow(row, e.metaKey || e.ctrlKey)
  }

  private onTreeKey(e: KeyboardEvent): void {
    const rows = [...this.tree.querySelectorAll<HTMLElement>('.tree-row')]
    if (!rows.length) return
    const cur = this.rowOf(document.activeElement)
    const idx = cur ? rows.indexOf(cur) : -1
    const focus = (i: number): void => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, i))]
      r.focus()
      r.scrollIntoView({ block: 'nearest' })
    }
    switch (e.key) {
      case 'ArrowDown':
        focus(idx + 1)
        break
      case 'ArrowUp':
        focus(idx < 0 ? 0 : idx - 1)
        break
      case 'Home':
        focus(0)
        break
      case 'End':
        focus(rows.length - 1)
        break
      case 'ArrowRight':
        if (cur?.dataset.dir === '1') {
          if (cur.getAttribute('aria-expanded') !== 'true') this.toggleDir(cur.dataset.path!, true)
          else focus(idx + 1)
        }
        break
      case 'ArrowLeft':
        if (cur?.dataset.dir === '1' && cur.getAttribute('aria-expanded') === 'true') this.toggleDir(cur.dataset.path!, false)
        else if (cur) {
          const parentRow = this.rowFor(dirname(cur.dataset.path!))
          if (parentRow) focus(rows.indexOf(parentRow))
        }
        break
      case 'Enter':
        if (cur) this.activateRow(cur, e.metaKey || e.ctrlKey)
        break
      case 'F2':
        if (cur) void this.rename(cur.dataset.path!)
        break
      case 'Delete':
        if (cur) void this.trash(cur.dataset.path!)
        break
      case 'Backspace':
        if (cur && (e.metaKey || e.ctrlKey)) void this.trash(cur.dataset.path!)
        else return
        break
      default:
        return
    }
    e.preventDefault()
  }

  private onTreeContextMenu(e: MouseEvent): void {
    e.preventDefault()
    if (!this.folder) return
    const row = this.rowOf(e.target)
    const at = { x: e.clientX, y: e.clientY }
    if (!row) {
      popupMenu(this.folderMenuEntries(), at)
      return
    }
    row.focus()
    const path = row.dataset.path!
    const isDir = row.dataset.dir === '1'
    const dir = isDir ? path : dirname(path)
    const revealLabel = this.host.platform === 'darwin' ? t('Reveal in Finder') : t('Show in Explorer')
    const entries: MenuEntry[] = [
      !isDir && { label: t('Open'), action: () => this.activateRow(row, false) },
      !isDir && row.classList.contains('is-md') && { label: t('Open in New Window'), action: () => this.host.openFile(path, true) },
      !isDir && 'separator',
      { label: t('New Document'), action: () => void this.newFile(dir) },
      { label: t('New Folder'), action: () => void this.newFolder(dir) },
      'separator',
      { label: t('Rename…'), action: () => void this.rename(path) },
      { label: t('Move to Trash'), danger: true, action: () => void this.trash(path) },
      'separator',
      { label: revealLabel, action: () => void window.mypora.revealPath(path) },
      { label: t('Copy Path'), action: () => void window.mypora.writeClipboard({ text: path }) }
    ]
    popupMenu(entries, at)
  }

  private folderMenuEntries(): MenuEntry[] {
    const folder = this.folder
    const revealLabel = this.host.platform === 'darwin' ? t('Reveal in Finder') : t('Show in Explorer')
    return [
      folder ? { label: t('New Document'), action: () => void this.newFile(folder) } : null,
      folder ? { label: t('New Folder'), action: () => void this.newFolder(folder) } : null,
      'separator',
      folder ? { label: t('Refresh'), action: () => void this.refreshAll() } : null,
      folder ? { label: revealLabel, action: () => void window.mypora.revealPath(folder) } : null,
      'separator',
      { label: t('Show All Files'), checked: this.host.showAllFiles(), action: () => this.host.toggleSetting('showAllFiles') },
      { label: t('Show Hidden Files'), checked: this.host.showHiddenFiles(), action: () => this.host.toggleSetting('showHiddenFiles') },
      'separator',
      { label: t('Open Folder…'), action: () => void this.chooseFolder() },
      folder ? { label: t('Close Folder'), action: () => this.setFolder(null) } : null
    ]
  }

  private showFolderMenu(anchor: HTMLElement): void {
    popupMenu(this.folderMenuEntries(), anchor)
  }

  // -------------------------------------------------------------------------
  // File operations

  private async newFile(dir: string): Promise<void> {
    const name = await promptText({ title: t('New Document'), message: t('Create a document in “{0}”.', basename(dir)), value: `${t('Untitled')}.md`, selectStem: true, okLabel: t('Create') })
    if (!name) return
    try {
      const path = await window.mypora.createFile(dir, name)
      if (this.folder && this.key(dir) !== this.key(this.folder)) this.expanded.add(this.key(dir))
      await this.loadDir(dir)
      this.host.openFile(path, false)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  private async newFolder(dir: string): Promise<void> {
    const name = await promptText({ title: t('New Folder'), message: t('Create a folder in “{0}”.', basename(dir)), value: t('New Folder'), okLabel: t('Create') })
    if (!name) return
    try {
      const path = await window.mypora.createFolder(dir, name)
      if (this.folder && this.key(dir) !== this.key(this.folder)) this.expanded.add(this.key(dir))
      this.expanded.add(this.key(path))
      await this.loadDir(dir)
      await this.loadDir(path)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  async rename(path: string): Promise<void> {
    const old = basename(path)
    const name = await promptText({ title: t('Rename'), value: old, selectStem: true, okLabel: t('Rename') })
    if (!name || name === old) return
    try {
      const next = await window.mypora.renamePath(path, name)
      const k = this.key(path)
      if (this.expanded.delete(k)) this.expanded.add(this.key(next))
      this.children.delete(k)
      this.host.onRenamed(path, next)
      await this.loadDir(dirname(path))
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  private async trash(path: string): Promise<void> {
    const name = basename(path)
    const trashName = this.host.platform === 'win32' ? t('Recycle Bin') : t('Trash')
    const response = await window.mypora.showMessageBox({
      type: 'warning',
      message: t('Move “{0}” to the {1}?', name, trashName),
      buttons: [t('Move to {0}', trashName), t('Cancel')],
      defaultId: 0,
      cancelId: 1
    })
    if (response !== 0) return
    try {
      await window.mypora.trashPath(path)
      await this.loadDir(dirname(path))
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  // -------------------------------------------------------------------------
  // Outline

  setHeadings(headings: Heading[]): void {
    const same =
      headings.length === this.headings.length && headings.every((hd, i) => hd.level === this.headings[i].level && hd.text === this.headings[i].text && hd.from === this.headings[i].from)
    this.headings = headings
    if (!same) this.renderOutline()
  }

  private renderOutline(): void {
    const hs = this.headings
    this.outlineEmpty.hidden = hs.length > 0
    this.outline.hidden = hs.length === 0
    const min = hs.reduce((m, hd) => Math.min(m, hd.level), 6)
    const frag = document.createDocumentFragment()
    hs.forEach((hd, i) => {
      frag.appendChild(
        h(
          'div',
          {
            class: `outline-item outline-h${hd.level}${i === this.activeHeading ? ' active' : ''}`,
            title: hd.text,
            style: `--depth: ${hd.level - min}`,
            attrs: { role: 'treeitem', tabindex: -1, 'data-index': i, 'aria-level': hd.level - min + 1 }
          },
          [h('span', { class: 'outline-text', text: hd.text || t('(empty heading)') })]
        )
      )
    })
    this.outline.replaceChildren(frag)
  }

  /** Highlights the heading containing `pos` (the cursor or top of the viewport). */
  setActivePosition(pos: number): void {
    let idx = -1
    for (let i = 0; i < this.headings.length; i++) {
      if (this.headings[i].from <= pos) idx = i
      else break
    }
    if (idx === this.activeHeading) return
    this.activeHeading = idx
    for (const item of this.outline.querySelectorAll<HTMLElement>('.outline-item')) item.classList.toggle('active', Number(item.dataset.index) === idx)
    if (this.visible && this.tab === 'outline') this.scrollActiveHeadingIntoView()
  }

  private scrollActiveHeadingIntoView(): void {
    this.outline.querySelector<HTMLElement>('.outline-item.active')?.scrollIntoView({ block: 'nearest' })
  }

  private onOutlineKey(e: KeyboardEvent): void {
    const items = [...this.outline.querySelectorAll<HTMLElement>('.outline-item')]
    if (!items.length) return
    const cur = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.outline-item')
    const idx = cur ? items.indexOf(cur) : -1
    const focus = (i: number): void => items[Math.max(0, Math.min(items.length - 1, i))].focus()
    if (e.key === 'ArrowDown') focus(idx + 1)
    else if (e.key === 'ArrowUp') focus(idx < 0 ? 0 : idx - 1)
    else if (e.key === 'Home') focus(0)
    else if (e.key === 'End') focus(items.length - 1)
    else if (e.key === 'Enter' && cur) this.host.jumpTo(this.headings[Number(cur.dataset.index)]?.from ?? 0)
    else return
    e.preventDefault()
  }

  // -------------------------------------------------------------------------
  // Resizing

  private initResizer(handle: HTMLElement): void {
    let startX = 0
    let startW = 0
    let width = 0
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      startX = e.clientX
      startW = this.el.getBoundingClientRect().width
      width = startW
      handle.setPointerCapture(e.pointerId)
      document.documentElement.classList.add('resizing-sidebar')
    })
    handle.addEventListener('pointermove', (e) => {
      if (!handle.hasPointerCapture(e.pointerId)) return
      width = Math.round(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, startW + e.clientX - startX)))
      this.host.onWidthChange(width, false)
    })
    const end = (e: PointerEvent): void => {
      if (!handle.hasPointerCapture(e.pointerId)) return
      handle.releasePointerCapture(e.pointerId)
      document.documentElement.classList.remove('resizing-sidebar')
      if (width !== startW) this.host.onWidthChange(width, true)
    }
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
    handle.addEventListener('dblclick', () => this.host.onWidthChange(260, true))
  }
}
