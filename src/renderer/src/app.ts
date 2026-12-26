import type { Text } from '@codemirror/state'
import type { ViewUpdate } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import {
  isMarkdownPath,
  type InitialPayload,
  type LineEnding,
  type MenuCommand,
  type OpenedFile,
  type Platform,
  type RemoteConsent,
  type Settings,
  type TextEncoding,
  type ThemeInfo,
  type UntitledDocument
} from '@shared/types'
import { resolveLanguage, getLanguage, setLanguage, t } from '@shared/i18n'
import { MyporaEditor } from './editor/setup'
import { collectHeadings, plainInlineText } from './editor/headings'
import { activeFormats } from './editor/activeFormats'
import { applyLink, linkTarget } from './editor/commands'
import { docStats } from './editor/stats'
import { copyAs, pasteConfig, pastePlain } from './editor/paste'
import { insertTable, type DocContext } from './editor/livePreview'
import { remotePermission } from './render/diagrams'
import { buildExportHtml, usesPlantUml, type ExportTarget } from './render/export'
import { builtinThemeCss, loadTheme, type LoadedTheme } from './themes'
import { Sidebar, SIDEBAR_MAX, SIDEBAR_MIN, type SidebarTab } from './ui/sidebar'
import { StatusBar, type CountMode } from './ui/statusbar'
import { Toolbar } from './ui/toolbar'
import { openPreferences, refreshPreferences, type PreferencesContext } from './ui/settings'
import { isModalOpen, pickTableSize, promptLink, showBanner, toast, type BannerAction, type BannerHandle } from './ui/dialogs'
import { basename, debounce, errorMessage, h, isInside, relocalize, samePath } from './ui/dom'

interface DocumentState {
  path: string | null
  /** Title of an unsaved document ("Untitled", "Markdown Reference"). */
  untitledTitle: string
  encoding: TextEncoding
  eol: LineEnding
  /** The document text as last loaded or saved; the document is dirty when it differs. */
  saved: Text
  /** The file was deleted or moved on disk. */
  deleted: boolean
}

interface ViewFlags {
  sidebar: boolean
  focusMode: boolean
  typewriterMode: boolean
  statusBar: boolean
  toolbar: boolean
}

/** Commands that still make sense while typing in a text field (search panel, dialogs). */
const INPUT_SAFE_COMMANDS = new Set<MenuCommand>(['find', 'find-next', 'find-prev', 'replace'])

const DEFAULT_BODY_FONTS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji'"
const DEFAULT_MONO_FONTS = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"

/** A font setting as a CSS font-family list (a single name is quoted and gets fallbacks). */
function fontStack(name: string, mono: boolean): string | null {
  const v = name.trim()
  if (!v) return null
  if (v.includes(',')) return v
  const quoted = /^['"].*['"]$/.test(v) || /^[\w-]+$/.test(v) ? v : `"${v.replace(/["\\]/g, '')}"`
  return `${quoted}, ${mono ? DEFAULT_MONO_FONTS : DEFAULT_BODY_FONTS}`
}

function encodingLabel(enc: TextEncoding): string {
  return { utf8: 'UTF-8', utf8bom: 'UTF-8 with BOM', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE' }[enc]
}

export class App {
  private settings: Settings
  private customThemes: ThemeInfo[]
  private theme: LoadedTheme = { id: 'github', name: 'GitHub', css: '', dark: false }
  private themeSeq = 0
  private readonly platform: Platform
  private readonly caseInsensitive: boolean
  private readonly themeStyle: HTMLStyleElement
  private editor!: MyporaEditor
  private doc!: DocumentState
  private sidebar!: Sidebar
  private statusbar!: StatusBar
  private toolbar!: Toolbar
  /** PlantUML was allowed for the current document only. */
  private documentConsent = false
  private appEl!: HTMLElement
  private titleEl!: HTMLElement
  private editedEl!: HTMLElement
  private bannerHost!: HTMLElement
  private banner: BannerHandle | null = null
  private lastReported = ''
  private view: ViewFlags
  private countMode: CountMode
  private saving: Promise<boolean> | null = null
  private activeHeadingFrame = 0

  constructor(private readonly payload: InitialPayload) {
    this.settings = payload.settings
    this.customThemes = payload.customThemes
    this.platform = payload.platform
    this.caseInsensitive = payload.platform !== 'linux'
    const s = payload.settings
    this.applyLanguage(s)
    this.view = { sidebar: s.sidebarVisible, focusMode: s.focusMode, typewriterMode: s.typewriterMode, statusBar: s.showStatusBar, toolbar: s.showToolbar }
    const storedMode = localStorage.getItem('mypora.countMode')
    this.countMode = storedMode === 'characters' || storedMode === 'lines' || storedMode === 'minutes' ? storedMode : 'words'
    this.themeStyle = h('style', { attrs: { id: 'mp-theme' } })
    document.head.appendChild(this.themeStyle)
    const root = document.documentElement
    root.classList.add(`platform-${payload.platform}`)
  }

  // -------------------------------------------------------------------------
  // Startup

  async mount(): Promise<void> {
    const p = this.payload
    this.applyUserStyles(this.settings)
    pasteConfig.richTextAsMarkdown = this.settings.pasteRichTextAsMarkdown
    await this.applyTheme()

    this.appEl = document.getElementById('app') ?? document.body.appendChild(h('div', { attrs: { id: 'app' } }))
    this.appEl.className = 'app'
    this.titleEl = h('span', { class: 'titlebar-title' })
    this.editedEl = h('span', { class: 'titlebar-edited' })
    const titlebar = h('div', { class: 'titlebar', attrs: { id: 'titlebar' } }, [this.titleEl, this.editedEl])
    this.bannerHost = h('div', { class: 'banner-host' })
    const editorHost = h('div', { class: 'editor-host', attrs: { id: 'editor-host' } })

    this.sidebar = new Sidebar({
      platform: this.platform,
      currentPath: () => this.doc?.path ?? null,
      openFile: (path, newWindow) => void this.openFromSidebar(path, newWindow),
      jumpTo: (pos) => this.editor.jumpTo(pos),
      onTabChange: (tab) => this.persist({ sidebarTab: tab }),
      onWidthChange: (width, done) => {
        this.setSidebarWidth(width)
        if (done) this.persist({ sidebarWidth: width })
      },
      onRenamed: (oldPath, newPath) => this.pathRenamed(oldPath, newPath),
      onFolderChange: (folder) => void window.mypora.watchFolder(folder),
      showAllFiles: () => this.settings.showAllFiles,
      showHiddenFiles: () => this.settings.showHiddenFiles,
      toggleSetting: (key) => this.persist({ [key]: !this.settings[key] })
    })
    this.statusbar = new StatusBar({
      toggleSidebar: () => this.setSidebarVisible(!this.view.sidebar),
      toggleSource: () => this.setSourceMode(!this.editor.sourceMode),
      countMode: () => this.countMode,
      setCountMode: (mode) => {
        this.countMode = mode
        localStorage.setItem('mypora.countMode', mode)
      }
    })
    this.toolbar = new Toolbar({ run: (command) => void this.command(command) })
    remotePermission.grant = (scope) => this.allowRemote(scope)
    const workspace = h('main', { class: 'workspace', attrs: { id: 'workspace' } }, [titlebar, this.toolbar.el, this.bannerHost, editorHost, this.statusbar.el])
    this.appEl.replaceChildren(this.sidebar.el, workspace)

    // Initial document
    let content = ''
    this.doc = { path: null, untitledTitle: 'Untitled', encoding: 'utf8', eol: '\n', saved: null as unknown as Text, deleted: false }
    if (p.file) {
      content = p.file.content
      this.doc = { ...this.doc, path: p.file.path, untitledTitle: basename(p.file.path), encoding: p.file.encoding, eol: p.file.eol }
    } else if (p.untitled) {
      content = p.untitled.content
      this.doc.untitledTitle = p.untitled.title
    }
    const s = this.settings
    this.editor = new MyporaEditor(
      editorHost,
      content,
      {
        sourceMode: false,
        spellcheck: s.spellcheck,
        autoPairBrackets: s.autoPairBrackets,
        autoPairMarkdown: s.autoPairMarkdown,
        focusMode: s.focusMode,
        typewriterMode: s.typewriterMode
      },
      this.docContext(),
      { onUpdate: (u) => this.onEditorUpdate(u) }
    )
    this.doc.saved = this.editor.doc
    if (p.untitled && !p.file) this.editor.startAtBlankLine()

    // Sidebar
    this.setSidebarWidth(s.sidebarWidth)
    this.sidebar.setTab(s.sidebarTab, false)
    if (p.folder) this.sidebar.setFolder(p.folder)
    else if (this.doc.path) this.sidebar.documentOpened(this.doc.path)
    else if (s.lastFolder) this.sidebar.setFolder(s.lastFolder, true)
    this.applyViewFlags()

    this.wireEvents()
    this.refreshOutline()
    this.refreshStats()
    this.toolbarSoon()
    this.updateInfo()
    this.updateDocState()
    this.reportViewState()
    document.documentElement.classList.add('mp-ready')
    this.editor.focusEditor()
  }

  private wireEvents(): void {
    const api = window.mypora
    this.editor.view.scrollDOM.addEventListener('scroll', () => this.scheduleActiveHeading(true), { passive: true })
    window.addEventListener('blur', () => this.autosaveNow())
    window.addEventListener('dragover', (e) => {
      if (e.defaultPrevented) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'none'
    })
    window.addEventListener('drop', (e) => {
      if (e.defaultPrevented) return
      e.preventDefault()
      const dt = e.dataTransfer
      if (!dt) return
      const items = [...dt.items]
      ;[...dt.files].forEach((file, i) => {
        const path = api.getPathForFile(file)
        if (!path) return
        const isDir = items[i]?.webkitGetAsEntry?.()?.isDirectory ?? false
        if (isDir && (e.target as HTMLElement).closest?.('.sidebar')) this.sidebar.setFolder(path)
        else if (isDir || isMarkdownPath(path)) void api.openPath(path)
      })
    })
    document.addEventListener('keydown', (e) => {
      // Escape in the sidebar returns to the document.
      if (e.key === 'Escape' && !isModalOpen() && (e.target as HTMLElement).closest?.('.sidebar')) {
        e.preventDefault()
        this.editor.focusEditor()
      }
    })
  }

  // -------------------------------------------------------------------------
  // Editor updates

  private onEditorUpdate(u: ViewUpdate): void {
    if (u.docChanged) {
      this.updateDocState()
      this.outlineSoon()
      this.statsSoon()
      if (this.settings.autoSave && this.doc.path) this.autosaveSoon()
    } else if (syntaxTree(u.state) !== syntaxTree(u.startState)) {
      // Background parsing reached more of a long document.
      this.outlineSoon()
    }
    if (u.selectionSet || u.docChanged) {
      this.scheduleActiveHeading(false)
      if (!u.docChanged) this.selectionStatsSoon()
      this.toolbarSoon()
    }
  }

  private readonly toolbarSoon = debounce(() => this.toolbar.setActive(activeFormats(this.editor.state)), 60)
  private readonly outlineSoon = debounce(() => this.refreshOutline(), 250)
  private readonly statsSoon = debounce(() => this.refreshStats(true), 300)
  private readonly selectionStatsSoon = debounce(() => this.refreshStats(false), 120)
  private readonly autosaveSoon = debounce(() => this.autosaveNow(), 1500)
  private docStatsCache = docStats('')

  private refreshOutline(): void {
    this.sidebar.setHeadings(collectHeadings(this.editor.state))
    this.scheduleActiveHeading(false)
  }

  private refreshStats(includeDocument = true): void {
    const state = this.editor.state
    if (includeDocument) this.docStatsCache = docStats(state.doc.toString())
    const sel = state.selection.ranges.filter((r) => !r.empty)
    const selected = sel.length ? docStats(sel.map((r) => state.sliceDoc(r.from, r.to)).join('\n')) : null
    this.statusbar.setStats(this.docStatsCache, selected)
  }

  /** Highlights the outline entry for the cursor (or, after scrolling, the top of the viewport). */
  private scheduleActiveHeading(fromScroll: boolean): void {
    if (this.activeHeadingFrame) cancelAnimationFrame(this.activeHeadingFrame)
    this.activeHeadingFrame = requestAnimationFrame(() => {
      this.activeHeadingFrame = 0
      const view = this.editor.view
      let pos = view.state.selection.main.head
      if (fromScroll) {
        const rect = view.scrollDOM.getBoundingClientRect()
        const height = rect.top - view.documentTop + Math.min(120, rect.height / 4)
        pos = view.lineBlockAtHeight(Math.max(0, height)).from
      }
      this.sidebar.setActivePosition(pos)
    })
  }

  private updateInfo(): void {
    const parts: string[] = []
    if (this.doc.encoding !== 'utf8') parts.push(encodingLabel(this.doc.encoding))
    if (this.doc.eol === '\r\n') parts.push('CRLF')
    this.statusbar.setInfo(parts.join(' · '), parts.length ? t('The file’s encoding and line endings are kept when saving.') : '')
  }

  // -------------------------------------------------------------------------
  // Document state

  private isDirty(): boolean {
    return this.doc.deleted || !this.editor.doc.eq(this.doc.saved)
  }

  private title(): string {
    if (this.doc.path) return basename(this.doc.path)
    return this.doc.untitledTitle === 'Untitled' ? t('Untitled') : this.doc.untitledTitle
  }

  private updateDocState(): void {
    const dirty = this.isDirty()
    const title = this.title()
    const empty = this.editor.doc.length === 0
    const key = JSON.stringify([this.doc.path, dirty, empty, title, this.doc.deleted])
    if (key === this.lastReported) return
    this.lastReported = key
    window.mypora.reportState({ path: this.doc.path, dirty, empty, title })
    this.titleEl.textContent = title
    this.titleEl.title = this.doc.path ?? ''
    this.editedEl.textContent = this.doc.deleted ? `— ${t('Deleted')}` : dirty ? `— ${t('Edited')}` : ''
  }

  private docContext(): DocContext {
    return {
      docPath: this.doc?.path ?? null,
      dark: this.theme.dark,
      plantumlServer: this.settings.plantumlServer,
      remote: this.remoteConsent()
    }
  }

  // -------------------------------------------------------------------------
  // PlantUML permission (its diagrams are drawn by an external server)

  private remoteConsent(): RemoteConsent {
    const { plantumlConsent } = this.settings
    return plantumlConsent === 'ask' && this.documentConsent ? 'allow' : plantumlConsent
  }

  private allowRemote(scope: 'document' | 'always'): void {
    if (scope === 'always') {
      this.persist({ plantumlConsent: 'allow' })
      return
    }
    this.documentConsent = true
    this.editor.setContext(this.docContext())
  }

  /** Asks before an export sends diagrams to the server. Resolves null to cancel the export. */
  private async exportConsent(source: string): Promise<RemoteConsent | null> {
    const consent = this.remoteConsent()
    if (consent !== 'ask' || !usesPlantUml(source)) return consent
    const response = await window.mypora.showMessageBox({
      type: 'question',
      message: t('This document has PlantUML diagrams. Send them to an external server to draw them?'),
      detail: t('The text of the diagrams would be sent to {0}. Without permission, the exported document shows their text instead.', new URL(this.settings.plantumlServer).host),
      buttons: [t('Export Without Sending'), t('Allow in this document'), t('Cancel')],
      defaultId: 0,
      cancelId: 2
    })
    if (response === 2) return null
    if (response === 0) return 'deny'
    this.allowRemote('document')
    return 'allow'
  }

  private setDocument(content: string, doc: Omit<DocumentState, 'saved'>): void {
    this.banner?.close()
    this.banner = null
    this.doc = { ...doc, saved: null as unknown as Text }
    this.documentConsent = false
    this.editor.setDocument(content, this.docContext())
    this.doc.saved = this.editor.doc
    this.sidebar.documentOpened(this.doc.path)
    this.refreshOutline()
    this.refreshStats()
    this.toolbarSoon()
    this.updateInfo()
    this.updateDocState()
    this.editor.focusEditor()
  }

  loadFile(file: OpenedFile): void {
    this.setDocument(file.content, { path: file.path, untitledTitle: basename(file.path), encoding: file.encoding, eol: file.eol, deleted: false })
  }

  loadUntitled(doc: UntitledDocument): void {
    this.setDocument(doc.content, { path: null, untitledTitle: doc.title, encoding: 'utf8', eol: '\n', deleted: false })
    this.editor.startAtBlankLine()
  }

  folderChanged(dir: string): void {
    this.sidebar.folderChanged(dir)
  }

  /** Main asked this window to show a folder (e.g. a folder was opened from the OS). */
  setFolder(folder: string): void {
    this.sidebar.setFolder(folder)
    this.showSidebarTab('files')
  }

  /** Asks whether to save a modified document before it is replaced. Resolves false to cancel. */
  private async confirmReplace(): Promise<boolean> {
    if (!this.isDirty()) return true
    if (this.settings.autoSave && this.doc.path && !this.doc.deleted && (await this.save(false, true))) return true
    const response = await window.mypora.showMessageBox({
      type: 'warning',
      message: t('Do you want to save the changes you made to “{0}”?', this.title()),
      detail: t('Your changes will be lost if you don’t save them.'),
      buttons: [t('Save'), t('Don’t Save'), t('Cancel')],
      defaultId: 0,
      cancelId: 2
    })
    if (response === 2) return false
    if (response === 0) return this.save(false)
    return true
  }

  private async openFromSidebar(path: string, newWindow: boolean): Promise<void> {
    const api = window.mypora
    if (newWindow) {
      await api.openPath(path, { newWindow: true })
      return
    }
    if (samePath(path, this.doc.path, this.caseInsensitive)) {
      this.editor.focusEditor()
      return
    }
    if (!(await this.confirmReplace())) return
    try {
      this.loadFile(await api.readFile(path))
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  private pathRenamed(oldPath: string, newPath: string): void {
    const cur = this.doc.path
    if (!cur) return
    let next: string
    if (samePath(cur, oldPath, this.caseInsensitive)) next = newPath
    else if (isInside(cur, oldPath, this.caseInsensitive)) next = newPath + cur.slice(oldPath.replace(/[\\/]+$/, '').length)
    else return
    this.doc.path = next
    this.doc.untitledTitle = basename(next)
    this.editor.setContext(this.docContext())
    this.updateDocState()
    this.sidebar.documentOpened(next)
  }

  // -------------------------------------------------------------------------
  // Saving

  /** Saves the document (asking for a location if needed). Resolves true when it was written. */
  save(saveAs: boolean, quiet = false): Promise<boolean> {
    if (this.saving) return this.saving.then(() => (saveAs || this.isDirty() || !this.doc.path ? this.save(saveAs, quiet) : true))
    const run = async (): Promise<boolean> => {
      const text = this.editor.doc
      try {
        const res = await window.mypora.saveFile({
          path: this.doc.path,
          content: text.toString(),
          saveAs,
          suggestedName: this.suggestedName(),
          encoding: this.doc.encoding,
          eol: this.doc.eol
        })
        if (!res) return false
        const moved = res.path !== this.doc.path
        this.doc.saved = text
        this.doc.deleted = false
        this.banner?.close()
        this.banner = null
        if (moved) {
          this.doc.path = res.path
          this.doc.untitledTitle = basename(res.path)
          this.editor.setContext(this.docContext())
          this.sidebar.documentOpened(res.path)
        }
        this.updateDocState()
        return true
      } catch (err) {
        if (quiet) toast(t('Could not save “{0}”: {1}', this.title(), errorMessage(err)), 'error')
        else await window.mypora.showMessageBox({ type: 'error', message: t('“{0}” could not be saved.', this.title()), detail: errorMessage(err) })
        return false
      }
    }
    const promise = run().finally(() => {
      if (this.saving === promise) this.saving = null
    })
    this.saving = promise
    return promise
  }

  private autosaveNow(): void {
    this.autosaveSoon.cancel()
    if (!this.settings.autoSave || !this.doc.path || this.doc.deleted || this.saving || !this.isDirty()) return
    void this.save(false, true)
  }

  private suggestedName(): string {
    if (this.doc.path) return basename(this.doc.path)
    if (this.doc.untitledTitle && this.doc.untitledTitle !== 'Untitled') return this.doc.untitledTitle
    const headings = collectHeadings(this.editor.state)
    const h1 = headings.find((hd) => hd.level === 1) ?? headings[0]
    let name = h1?.text ?? ''
    if (!name) {
      const doc = this.editor.doc
      for (let i = 1; i <= Math.min(doc.lines, 50) && !name; i++) {
        const line = doc.line(i).text.trim()
        if (line && !/^(?:---|\.\.\.|```|~~~|\$\$|<)/.test(line)) name = plainInlineText(line.replace(/^(?:[#>*+-]|\d+[.)])\s*/g, ''))
      }
    }
    name = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim()
    return name || t('Untitled')
  }

  async respondToSaveRequest(id: string): Promise<void> {
    let ok = false
    try {
      ok = await this.save(false)
    } finally {
      window.mypora.respondSave(id, ok)
    }
  }

  // -------------------------------------------------------------------------
  // External changes

  private showBanner(message: string, actions: BannerAction[]): void {
    this.banner?.close()
    this.banner = showBanner(this.bannerHost, message, actions)
  }

  externalChange(file: OpenedFile | null, path: string): void {
    if (!this.doc.path || !samePath(path, this.doc.path, this.caseInsensitive)) return
    const name = basename(path)
    if (!file) {
      this.doc.deleted = true
      this.updateDocState()
      this.showBanner(t('“{0}” was deleted or moved by another application. Save it to keep this document.', name), [
        { label: t('Save'), primary: true, run: () => void this.save(false) },
        { label: t('Save As…'), run: () => void this.save(true) },
        { label: t('Dismiss'), run: () => undefined }
      ])
      return
    }
    if (file.content === this.editor.getText()) {
      this.doc.saved = this.editor.doc
      this.doc.deleted = false
      this.doc.encoding = file.encoding
      this.doc.eol = file.eol
      this.banner?.close()
      this.banner = null
      this.updateInfo()
      this.updateDocState()
      return
    }
    if (!this.isDirty()) {
      this.applyReload(file)
      return
    }
    this.showBanner(t('“{0}” was changed by another application.', name), [
      { label: t('Reload'), primary: true, run: () => void this.reloadFromDisk(true) },
      { label: t('Keep My Version'), run: () => undefined }
    ])
  }

  private applyReload(file: OpenedFile): void {
    this.editor.replaceText(file.content)
    this.doc.saved = this.editor.doc
    this.doc.deleted = false
    this.doc.encoding = file.encoding
    this.doc.eol = file.eol
    this.banner?.close()
    this.banner = null
    this.refreshOutline()
    this.refreshStats()
    this.updateInfo()
    this.updateDocState()
  }

  private async reloadFromDisk(confirmed = false): Promise<void> {
    const path = this.doc.path
    if (!path) return
    if (!confirmed && this.isDirty()) {
      const response = await window.mypora.showMessageBox({
        type: 'warning',
        message: t('Discard your changes to “{0}” and reload it from disk?', this.title()),
        buttons: [t('Reload'), t('Cancel')],
        defaultId: 0,
        cancelId: 1
      })
      if (response !== 0) return
    }
    try {
      this.applyReload(await window.mypora.readFile(path))
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  // -------------------------------------------------------------------------
  // Settings and themes

  private applyLanguage(s: Settings): void {
    setLanguage(resolveLanguage(s.language, [this.payload.systemLanguage]))
    document.documentElement.lang = getLanguage()
  }

  private preferencesContext(): PreferencesContext {
    return { platform: this.platform, settings: () => this.settings, themes: () => this.customThemes }
  }

  private languageChanged(): void {
    relocalize()
    this.editor.relocalize()
    this.updateDocState()
    this.updateInfo()
    refreshPreferences(this.preferencesContext())
  }

  applySettings(next: Settings): void {
    const prev = this.settings
    this.settings = next
    if (next.language !== prev.language) {
      this.applyLanguage(next)
      this.languageChanged()
    }
    this.applyUserStyles(next)
    pasteConfig.richTextAsMarkdown = next.pasteRichTextAsMarkdown
    // View state (sidebar, focus mode, …) is per window: other windows' toggles are persisted for new
    // windows but not applied here.
    this.editor.update({ spellcheck: next.spellcheck, autoPairBrackets: next.autoPairBrackets, autoPairMarkdown: next.autoPairMarkdown })
    // Custom theme files may have been edited (main re-broadcasts the settings then), so always reload those.
    if (next.theme !== prev.theme || next.theme.startsWith('custom:')) void this.applyTheme()
    else this.editor.setContext(this.docContext())
    if (next.showAllFiles !== prev.showAllFiles || next.showHiddenFiles !== prev.showHiddenFiles) void this.sidebar.refreshAll()
    if (next.autoSave && !prev.autoSave) this.autosaveNow()
  }

  themesChanged(themes: ThemeInfo[]): void {
    this.customThemes = themes
    if (this.settings.theme.startsWith('custom:')) void this.applyTheme()
  }

  private applyUserStyles(s: Settings): void {
    const style = document.documentElement.style
    style.setProperty('--font-size', `${s.fontSize}px`)
    style.setProperty('--content-width', `${s.lineWidth}px`)
    const body = fontStack(s.editorFont, false)
    const mono = fontStack(s.codeFont, true)
    if (body) style.setProperty('--font-body', body)
    else style.removeProperty('--font-body')
    if (mono) style.setProperty('--font-mono', mono)
    else style.removeProperty('--font-mono')
  }

  private userCss(target: ExportTarget): string {
    const s = this.settings
    const vars = [`--font-size: ${s.fontSize}px`]
    if (target === 'html') vars.push(`--content-width: ${s.lineWidth}px`)
    const body = fontStack(s.editorFont, false)
    const mono = fontStack(s.codeFont, true)
    if (body) vars.push(`--font-body: ${body}`)
    if (mono) vars.push(`--font-mono: ${mono}`)
    return `:root { ${vars.join('; ')}; }`
  }

  private async applyTheme(): Promise<void> {
    const seq = ++this.themeSeq
    const theme = await loadTheme(this.settings.theme, this.customThemes)
    if (seq !== this.themeSeq) return
    this.theme = theme
    this.themeStyle.textContent = theme.css
    const root = document.documentElement
    root.classList.toggle('mp-theme-dark', theme.dark)
    root.dataset.theme = theme.id
    this.editor?.setContext(this.docContext())
  }

  // -------------------------------------------------------------------------
  // View state

  private persist(patch: Partial<Settings>): void {
    window.mypora.setSettings(patch).catch(() => undefined)
  }

  private reportViewState(): void {
    window.mypora.reportViewState({
      sourceMode: this.editor.sourceMode,
      sidebar: this.view.sidebar,
      focusMode: this.view.focusMode,
      typewriterMode: this.view.typewriterMode,
      statusBar: this.view.statusBar,
      toolbar: this.view.toolbar
    })
  }

  private applyViewFlags(): void {
    this.appEl.classList.toggle('sidebar-visible', this.view.sidebar)
    this.appEl.classList.toggle('statusbar-hidden', !this.view.statusBar)
    this.toolbar.el.hidden = !this.view.toolbar
    this.sidebar.setVisible(this.view.sidebar)
    this.statusbar.setView(this.view.sidebar, this.editor.sourceMode)
  }

  private setSidebarWidth(width: number): void {
    const w = Math.round(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, width || 260)))
    this.appEl.style.setProperty('--sidebar-width', `${w}px`)
  }

  private setSidebarVisible(visible: boolean): void {
    if (visible === this.view.sidebar) return
    const hadFocus = this.sidebar.el.contains(document.activeElement)
    this.view.sidebar = visible
    this.applyViewFlags()
    this.reportViewState()
    this.persist({ sidebarVisible: visible })
    if (!visible && hadFocus) this.editor.focusEditor()
  }

  /** Shows the sidebar on `tab`, or hides it when it already shows that tab. */
  private toggleSidebarTab(tab: SidebarTab): void {
    if (this.view.sidebar && this.sidebar.currentTab === tab) {
      this.setSidebarVisible(false)
      return
    }
    this.showSidebarTab(tab)
  }

  private showSidebarTab(tab: SidebarTab): void {
    if (this.sidebar.currentTab !== tab) {
      this.sidebar.setTab(tab, false)
      this.persist({ sidebarTab: tab })
    }
    this.setSidebarVisible(true)
  }

  private setSourceMode(on: boolean): void {
    this.editor.setSourceMode(on)
    this.applyViewFlags()
    this.reportViewState()
    this.editor.focusEditor()
  }

  private setMode(key: 'focusMode' | 'typewriterMode' | 'statusBar' | 'toolbar', on: boolean): void {
    this.view[key] = on
    if (key === 'statusBar' || key === 'toolbar') {
      this.applyViewFlags()
      this.persist(key === 'toolbar' ? { showToolbar: on } : { showStatusBar: on })
    } else {
      this.editor.update({ [key]: on })
      this.persist({ [key]: on })
    }
    this.reportViewState()
  }

  // -------------------------------------------------------------------------
  // Export

  private async exportDocument(target: ExportTarget): Promise<void> {
    let { id: themeId, css: themeCss, dark } = this.theme
    // Paper output is always light.
    if (target !== 'html' && dark) {
      themeId = 'github'
      themeCss = builtinThemeCss('github')
      dark = false
    }
    const source = this.editor.getText()
    const remote = await this.exportConsent(source)
    if (!remote) return
    this.statusbar.setInfo(target === 'print' ? t('Preparing to print…') : t('Exporting…'))
    try {
      const fallbackTitle = this.doc.path ? basename(this.doc.path).replace(/\.[^.]+$/, '') : this.suggestedName()
      const { html, title } = await buildExportHtml({
        source,
        docPath: this.doc.path,
        fallbackTitle,
        target,
        themeId,
        themeCss,
        dark,
        userCss: this.userCss(target),
        plantumlServer: this.settings.plantumlServer,
        remote
      })
      if (target === 'print') {
        await window.mypora.print(html)
      } else {
        const out = await window.mypora.exportDocument({ html, format: target, docPath: this.doc.path, title })
        if (out) {
          const failed = (err: unknown): void => toast(errorMessage(err), 'error')
          toast(t('Saved “{0}”', basename(out)), 'success', [
            { label: t('Open'), run: () => void window.mypora.openExternal(out).catch(failed) },
            { label: this.platform === 'darwin' ? t('Reveal in Finder') : t('Show in Folder'), run: () => void window.mypora.revealPath(out).catch(failed) }
          ])
        }
      }
    } catch (err) {
      await window.mypora.showMessageBox({ type: 'error', message: target === 'print' ? t('The document could not be printed.') : t('The document could not be exported.'), detail: errorMessage(err) })
    } finally {
      this.updateInfo()
    }
  }

  // -------------------------------------------------------------------------
  // Menu commands

  async command(command: MenuCommand): Promise<void> {
    const api = window.mypora
    const active = document.activeElement
    const inField = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement
    if (command === 'select-all' && inField) {
      if (!(active instanceof HTMLSelectElement)) active.select()
      return
    }
    const modal = isModalOpen()
    switch (command) {
      case 'save':
        if (!modal) void this.save(false)
        return
      case 'save-as':
        if (!modal) void this.save(true)
        return
      case 'export-html':
      case 'export-pdf':
      case 'print':
        if (!modal) void this.exportDocument(command === 'print' ? 'print' : command === 'export-pdf' ? 'pdf' : 'html')
        return
      case 'toggle-source':
        this.setSourceMode(!this.editor.sourceMode)
        return
      case 'toggle-sidebar':
        this.setSidebarVisible(!this.view.sidebar)
        return
      case 'show-outline':
        this.toggleSidebarTab('outline')
        return
      case 'show-files':
        this.toggleSidebarTab('files')
        return
      case 'toggle-focus':
        this.setMode('focusMode', !this.view.focusMode)
        return
      case 'toggle-typewriter':
        this.setMode('typewriterMode', !this.view.typewriterMode)
        return
      case 'toggle-statusbar':
        this.setMode('statusBar', !this.view.statusBar)
        return
      case 'toggle-toolbar':
        this.setMode('toolbar', !this.view.toolbar)
        return
      case 'zoom-in':
        void api.setZoom(1)
        return
      case 'zoom-out':
        void api.setZoom(-1)
        return
      case 'zoom-reset':
        void api.setZoom(null)
        return
      case 'preferences':
        if (!modal) openPreferences(this.preferencesContext())
        return
      case 'open-folder-in-sidebar': {
        if (modal) return
        const folder = await api.openFolderDialog()
        if (folder) {
          this.sidebar.setFolder(folder)
          this.showSidebarTab('files')
        }
        return
      }
      case 'reload-from-disk':
        if (!modal) void this.reloadFromDisk()
        return
      case 'rename-file':
        if (modal) return
        if (this.doc.path) void this.sidebar.rename(this.doc.path)
        else void this.save(true)
        return
      case 'reveal-file':
        if (this.doc.path) void api.revealPath(this.doc.path)
        return
      case 'new-file':
        return
    }

    // Commands that edit the document.
    if (modal || (inField && !INPUT_SAFE_COMMANDS.has(command))) return
    const view = this.editor.view
    switch (command) {
      case 'copy-markdown':
        void copyAs(view, 'markdown')
        return
      case 'copy-html':
        void copyAs(view, 'html')
        return
      case 'paste-plain':
        void pastePlain(view)
        return
      case 'link': {
        // Source mode is for writing Markdown: there the link syntax is inserted directly.
        if (this.editor.sourceMode) break
        const target = await linkTarget(view)
        const answer = await promptLink({ text: target.text, url: target.url }, target.existing)
        if (answer) applyLink(view, target, answer)
        else this.editor.focusEditor()
        return
      }
      case 'insert-table': {
        const size = await pickTableSize()
        if (size) insertTable(view, size.cols, size.rows - 1)
        this.editor.focusEditor()
        return
      }
    }
    const handled = this.editor.runCommand(command)
    if (handled && !INPUT_SAFE_COMMANDS.has(command) && !view.hasFocus && !isModalOpen()) this.editor.focusEditor()
  }
}

/** Boots the renderer: subscribes to main-process events (queued until the UI exists), then mounts the app. */
export async function startApp(): Promise<void> {
  const api = window.mypora
  let app: App | null = null
  const queue: ((a: App) => void)[] = []
  const deliver = (fn: (a: App) => void): void => {
    if (app) fn(app)
    else queue.push(fn)
  }
  api.onMenuCommand((msg) => deliver((a) => void a.command(msg.command)))
  api.onLoadFile((file) => deliver((a) => a.loadFile(file)))
  api.onLoadUntitled((doc) => deliver((a) => a.loadUntitled(doc)))
  api.onExternalChange((file, path) => deliver((a) => a.externalChange(file, path)))
  api.onFolderChanged((dir) => deliver((a) => a.folderChanged(dir)))
  api.onSetFolder((folder) => deliver((a) => a.setFolder(folder)))
  api.onSettingsChanged((settings) => deliver((a) => a.applySettings(settings)))
  api.onThemesChanged((themes) => deliver((a) => a.themesChanged(themes)))
  api.onRequestSave((id) => deliver((a) => void a.respondToSaveRequest(id)))

  const payload = await api.init()
  const instance = new App(payload)
  await instance.mount()
  app = instance
  // Debug/test handle for unpackaged builds only.
  if (payload.isDev) (window as unknown as { __myporaApp?: App }).__myporaApp = instance
  for (const fn of queue.splice(0)) fn(instance)
}
