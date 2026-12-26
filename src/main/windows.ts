import { app, BrowserWindow, dialog, Menu, screen, shell, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  BUILTIN_THEMES,
  type DocState,
  type InitialPayload,
  type MenuCommand,
  type OpenedFile,
  type UntitledDocument,
  type ViewState
} from '@shared/types'
import { t } from '@shared/i18n'
import { getStore } from './settings'
import { systemLanguage } from './language'
import { loadGuide, type Guide } from './guides'
import { readTextFile, samePath, UserFacingError } from './files'
import { licensePageUrl, localUrlToPath, rendererEntryUrl, type LicensePage } from './protocol'
import { listCustomThemes } from './themes'

export interface WindowContext {
  win: BrowserWindow
  id: number
  doc: DocState
  view: ViewState
  ready: boolean
  initialFile: OpenedFile | null
  initialUntitled: UntitledDocument | null
  initialFolder: string | null
  /** Shows an unedited guide (welcome, reference): opening a file may replace it. */
  showsGuide: boolean
  lastKnownContent: string | null
  fileWatcher: FSWatcher | null
  watchedPath: string | null
  fileCheckTimer: NodeJS.Timeout | null
  folderWatcher: FSWatcher | null
  folderTimers: Map<string, NodeJS.Timeout>
  forceClose: boolean
  prompting: boolean
  pendingSaves: Map<string, (ok: boolean) => void>
}

const contexts = new Map<number, WindowContext>()
let quitting = false
let onViewStateChange: ((ctx: WindowContext) => void) | null = null
let onRecentChange: (() => void) | null = null

export function setQuitting(v: boolean): void {
  quitting = v
}

export function setViewStateListener(fn: (ctx: WindowContext) => void): void {
  onViewStateChange = fn
}

export function setRecentListener(fn: () => void): void {
  onRecentChange = fn
}

export function addRecent(path: string): void {
  getStore().addRecent(path)
  onRecentChange?.()
}

export function contextFor(webContentsId: number): WindowContext | undefined {
  return contexts.get(webContentsId)
}

export function contextForWindow(win: BrowserWindow | null | undefined): WindowContext | undefined {
  if (!win || win.isDestroyed()) return undefined
  return contexts.get(win.webContents.id)
}

export function allContexts(): WindowContext[] {
  return [...contexts.values()]
}

export function focusedContext(): WindowContext | undefined {
  return contextForWindow(BrowserWindow.getFocusedWindow())
}

export function broadcast(channel: string, ...args: unknown[]): void {
  for (const ctx of contexts.values()) if (!ctx.win.isDestroyed()) ctx.win.webContents.send(channel, ...args)
}

export function sendCommand(win: BrowserWindow | null | undefined, command: MenuCommand, arg?: string): void {
  const ctx = contextForWindow(win) ?? focusedContext()
  if (ctx) ctx.win.webContents.send('menu:command', { command, arg })
  else if (command === 'new-file') createWindow({})
}

function themeIsDark(themeId: string): boolean {
  const builtin = BUILTIN_THEMES.find((t) => t.id === themeId)
  if (builtin) return builtin.dark
  return /dark|night/i.test(themeId)
}

function computeBounds(): { x?: number; y?: number; width: number; height: number } {
  const saved = getStore().settings.windowBounds
  const width = saved?.width ?? 1100
  const height = saved?.height ?? 760
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && !focused.isDestroyed() && !focused.isFullScreen()) {
    const b = focused.getBounds()
    return { x: b.x + 26, y: b.y + 26, width: b.width, height: b.height }
  }
  if (saved && saved.x !== undefined && saved.y !== undefined) {
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea
      return saved.x! < a.x + a.width - 80 && saved.x! + width > a.x + 80 && saved.y! >= a.y - 10 && saved.y! < a.y + a.height - 80
    })
    if (visible) return { x: saved.x, y: saved.y, width, height }
  }
  return { width, height }
}

export interface CreateWindowOptions {
  file?: OpenedFile | null
  untitled?: UntitledDocument | null
  folder?: string | null
  /** `untitled` is one of the bundled guides. */
  guide?: boolean
}

export function createWindow(opts: CreateWindowOptions): WindowContext {
  const store = getStore()
  const settings = store.settings
  const isMac = process.platform === 'darwin'
  const bounds = computeBounds()
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 420,
    minHeight: 300,
    show: false,
    title: opts.file ? basename(opts.file.path) : 'Mypora',
    backgroundColor: themeIsDark(settings.theme) ? '#1f2227' : '#ffffff',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 14, y: 12 } : undefined,
    // macOS uses the bundle icon and packaged Windows builds the executable's (multi-size) icon.
    icon: isMac || (app.isPackaged && process.platform === 'win32') ? undefined : join(app.getAppPath(), 'build', 'icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: settings.spellcheck
    }
  })

  const ctx: WindowContext = {
    win,
    id: win.webContents.id,
    doc: { path: opts.file?.path ?? null, dirty: false, empty: !opts.file, title: opts.file ? basename(opts.file.path) : 'Untitled' },
    view: {
      sourceMode: false,
      sidebar: settings.sidebarVisible,
      focusMode: settings.focusMode,
      typewriterMode: settings.typewriterMode,
      statusBar: settings.showStatusBar,
      toolbar: settings.showToolbar
    },
    ready: false,
    initialFile: opts.file ?? null,
    initialUntitled: opts.untitled ?? null,
    initialFolder: opts.folder ?? null,
    showsGuide: !!opts.guide,
    lastKnownContent: opts.file?.content ?? null,
    fileWatcher: null,
    watchedPath: null,
    fileCheckTimer: null,
    folderWatcher: null,
    folderTimers: new Map(),
    forceClose: false,
    prompting: false,
    pendingSaves: new Map()
  }
  contexts.set(ctx.id, ctx)
  if (opts.file) watchDocument(ctx, opts.file.path)

  win.once('ready-to-show', () => win.show())
  // Fallback in case ready-to-show never fires (e.g. renderer error).
  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.show()
  }, 4000)

  win.on('focus', () => onViewStateChange?.(ctx))
  win.on('close', (e) => handleClose(ctx, e))
  win.on('closed', () => {
    stopWatching(ctx)
    setFolderWatch(ctx, null)
    for (const resolveSave of ctx.pendingSaves.values()) resolveSave(false)
    contexts.delete(ctx.id)
  })
  const saveBounds = (): void => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen() || win.isMaximized()) return
    store.updateSettings({ windowBounds: win.getBounds() })
  }
  win.on('resized', saveBounds)
  win.on('moved', saveBounds)

  const wc = win.webContents
  wc.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (e, url) => {
    if (url !== wc.getURL()) {
      e.preventDefault()
      openExternalSafely(url)
    }
  })
  wc.on('will-attach-webview', (e) => e.preventDefault())
  wc.on('context-menu', (_e, params) => showContextMenu(ctx, params))
  wc.on('render-process-gone', async (_e, details) => {
    if (details.reason === 'clean-exit' || win.isDestroyed()) return
    const { response } = await dialog.showMessageBox(win, {
      type: 'error',
      message: t('The editor stopped unexpectedly.'),
      detail: t('Reason: {0}. Unsaved changes in this window may be lost.', details.reason),
      buttons: [t('Reload'), t('Close Window')]
    })
    ctx.doc.dirty = false
    if (response === 0) wc.reload()
    else {
      ctx.forceClose = true
      win.close()
    }
  })

  win.loadURL(rendererEntryUrl())
  return ctx
}

export async function buildInitialPayload(ctx: WindowContext): Promise<InitialPayload> {
  ctx.ready = true
  const store = getStore()
  const payload: InitialPayload = {
    windowId: ctx.id,
    platform: process.platform as InitialPayload['platform'],
    appVersion: app.getVersion(),
    isDev: !app.isPackaged,
    systemLanguage: systemLanguage(),
    settings: store.settings,
    file: ctx.initialFile,
    untitled: ctx.initialUntitled,
    folder: ctx.initialFolder,
    customThemes: await listCustomThemes(),
    recent: store.recent
  }
  ctx.initialFile = null
  ctx.initialUntitled = null
  ctx.initialFolder = null
  return payload
}

export function openExternalSafely(url: string): void {
  try {
    const u = new URL(url)
    if (['http:', 'https:', 'mailto:'].includes(u.protocol)) void shell.openExternal(url)
    else if (u.protocol === 'file:') {
      const p = decodeURIComponent(u.pathname.replace(/^\/([a-zA-Z]:)/, '$1'))
      void openPath(p)
    }
  } catch {
    // ignore malformed URLs
  }
}

// ---------------------------------------------------------------------------
// Document state, closing and saving

export function updateDocState(ctx: WindowContext, state: DocState): void {
  const prevPath = ctx.doc.path
  ctx.doc = state
  const { win } = ctx
  if (win.isDestroyed()) return
  const isMac = process.platform === 'darwin'
  win.setTitle(isMac ? state.title : `${state.dirty ? '● ' : ''}${state.title} - Mypora`)
  if (isMac) {
    win.setDocumentEdited(state.dirty)
    win.setRepresentedFilename(state.path ?? '')
  }
  if (!samePath(prevPath, state.path)) {
    if (state.path) {
      watchDocument(ctx, state.path)
      addRecent(state.path)
    } else stopWatching(ctx)
  }
}

export function updateViewState(ctx: WindowContext, view: ViewState): void {
  ctx.view = view
  onViewStateChange?.(ctx)
}

export function requestSave(ctx: WindowContext): Promise<boolean> {
  return new Promise((resolveSave) => {
    if (ctx.win.isDestroyed()) return resolveSave(false)
    const id = randomUUID()
    ctx.pendingSaves.set(id, resolveSave)
    ctx.win.webContents.send('doc:request-save', id)
  })
}

export function resolveSaveRequest(ctx: WindowContext, id: string, ok: boolean): void {
  const fn = ctx.pendingSaves.get(id)
  if (fn) {
    ctx.pendingSaves.delete(id)
    fn(ok)
  }
}

async function handleClose(ctx: WindowContext, e: Electron.Event): Promise<void> {
  const { win } = ctx
  if (ctx.forceClose || !ctx.doc.dirty || !ctx.ready) {
    if (!win.isFullScreen() && !win.isMaximized() && !win.isMinimized()) getStore().updateSettings({ windowBounds: win.getBounds() })
    return
  }
  e.preventDefault()
  if (ctx.prompting) return
  const wasQuitting = quitting
  ctx.prompting = true
  try {
    let proceed = false
    if (getStore().settings.autoSave && ctx.doc.path) {
      proceed = await requestSave(ctx)
    }
    if (!proceed) {
      if (win.isMinimized()) win.restore()
      win.focus()
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        message: t('Do you want to save the changes you made to “{0}”?', ctx.doc.title),
        detail: t('Your changes will be lost if you don’t save them.'),
        buttons: [t('Save'), t('Don’t Save'), t('Cancel')],
        defaultId: 0,
        cancelId: 2,
        noLink: true
      })
      if (response === 2) {
        quitting = false
        return
      }
      if (response === 0) {
        proceed = await requestSave(ctx)
        if (!proceed) {
          quitting = false
          return
        }
      }
    }
    ctx.forceClose = true
    if (!win.isDestroyed()) win.close()
    if (wasQuitting) setImmediate(() => app.quit())
  } finally {
    ctx.prompting = false
  }
}

// ---------------------------------------------------------------------------
// Opening files

function isReusable(ctx: WindowContext | undefined): ctx is WindowContext {
  return !!ctx && !ctx.win.isDestroyed() && !ctx.doc.path && !ctx.doc.dirty && (ctx.doc.empty || ctx.showsGuide) && !ctx.initialFile && !ctx.initialUntitled
}

export async function openPath(
  path: string,
  opts: { newWindow?: boolean; source?: WindowContext } = {}
): Promise<'opened' | 'focused' | 'here' | 'error'> {
  const abs = resolve(path)
  let isDir = false
  try {
    isDir = (await stat(abs)).isDirectory()
  } catch {
    await showError(opts.source, t('“{0}” could not be found.', basename(abs)), abs)
    return 'error'
  }
  if (isDir) {
    const target = opts.source ?? focusedContext()
    if (!opts.newWindow && target && target.ready && !target.doc.dirty) {
      target.win.webContents.send('folder:set', abs)
      target.win.focus()
      return 'here'
    }
    createWindow({ folder: abs })
    return 'opened'
  }
  for (const ctx of contexts.values()) {
    if (samePath(ctx.doc.path, abs) || samePath(ctx.initialFile?.path, abs)) {
      if (ctx.win.isMinimized()) ctx.win.restore()
      ctx.win.show()
      ctx.win.focus()
      return 'focused'
    }
  }
  let file: OpenedFile
  try {
    file = await readTextFile(abs)
  } catch (err) {
    await showError(opts.source, err instanceof UserFacingError ? err.message : t('“{0}” could not be opened.', basename(abs)), String((err as Error).message ?? err))
    return 'error'
  }
  addRecent(abs)
  const candidate = opts.newWindow ? undefined : (opts.source ?? focusedContext())
  if (isReusable(candidate)) {
    candidate.lastKnownContent = file.content
    candidate.showsGuide = false
    if (candidate.ready) {
      candidate.doc = { ...candidate.doc, path: abs, empty: false, title: basename(abs) }
      watchDocument(candidate, abs)
      candidate.win.webContents.send('file:load', file)
    } else {
      candidate.initialFile = file
    }
    candidate.win.focus()
    return 'here'
  }
  createWindow({ file })
  return 'opened'
}

async function showError(ctx: WindowContext | undefined, message: string, detail?: string): Promise<void> {
  const win = ctx?.win ?? BrowserWindow.getFocusedWindow()
  const options = { type: 'error' as const, message, detail }
  if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options)
  else await dialog.showMessageBox(options)
}

/** Opens a bundled guide as an unsaved copy, reusing the window when nothing has been written in it. */
export async function openGuide(guide: Guide): Promise<void> {
  const untitled = await loadGuide(guide)
  const current = focusedContext()
  if (isReusable(current) && current.ready) {
    current.showsGuide = true
    current.win.webContents.send('file:load-untitled', untitled)
    return
  }
  createWindow({ untitled, guide: true })
}

const licenseWindows = new Map<LicensePage, BrowserWindow>()

/** Shows the licenses of the bundled software in a plain, read-only window. */
export function openLicenses(page: LicensePage): void {
  const open = licenseWindows.get(page)
  if (open && !open.isDestroyed()) {
    open.show()
    return
  }
  const win = new BrowserWindow({
    width: 860,
    height: 720,
    title: t('Licenses'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false }
  })
  licenseWindows.set(page, win)
  win.on('closed', () => licenseWindows.delete(page))
  win.on('page-title-updated', (e) => e.preventDefault())
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url.split('#')[0] === licensePageUrl(page)) return
    e.preventDefault()
    if (/^https?:/i.test(url)) openExternalSafely(url)
  })
  void win.loadURL(licensePageUrl(page))
}

// ---------------------------------------------------------------------------
// Watching the open document and the sidebar folder

function stopWatching(ctx: WindowContext): void {
  ctx.fileWatcher?.close()
  ctx.fileWatcher = null
  ctx.watchedPath = null
  if (ctx.fileCheckTimer) clearTimeout(ctx.fileCheckTimer)
  ctx.fileCheckTimer = null
}

export function watchDocument(ctx: WindowContext, path: string): void {
  if (samePath(ctx.watchedPath, path) && ctx.fileWatcher) return
  stopWatching(ctx)
  const dir = dirname(path)
  try {
    ctx.fileWatcher = watch(dir, { persistent: false }, (_event, filename) => {
      if (filename && !samePath(join(dir, filename.toString()), path)) return
      if (ctx.fileCheckTimer) clearTimeout(ctx.fileCheckTimer)
      ctx.fileCheckTimer = setTimeout(() => void checkExternalChange(ctx), 200)
    })
    ctx.fileWatcher.on('error', () => stopWatching(ctx))
    ctx.watchedPath = path
  } catch {
    ctx.fileWatcher = null
  }
}

export function markContentWritten(ctx: WindowContext, content: string): void {
  ctx.lastKnownContent = content
}

async function checkExternalChange(ctx: WindowContext): Promise<void> {
  const path = ctx.doc.path
  if (!path || ctx.win.isDestroyed()) return
  try {
    const file = await readTextFile(path)
    if (file.content === ctx.lastKnownContent) return
    ctx.lastKnownContent = file.content
    ctx.win.webContents.send('file:external-change', file, path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' && ctx.lastKnownContent !== null) {
      ctx.lastKnownContent = null
      ctx.win.webContents.send('file:external-change', null, path)
    }
  }
}

const IGNORED_DIRS = /(^|[\\/])(\.git|node_modules|\.DS_Store)([\\/]|$)/

export function setFolderWatch(ctx: WindowContext, folder: string | null): void {
  ctx.folderWatcher?.close()
  ctx.folderWatcher = null
  for (const t of ctx.folderTimers.values()) clearTimeout(t)
  ctx.folderTimers.clear()
  if (!folder) return
  try {
    ctx.folderWatcher = watch(folder, { persistent: false, recursive: true }, (_event, filename) => {
      if (!filename) return
      const rel = filename.toString()
      if (IGNORED_DIRS.test(rel)) return
      const changedDir = dirname(join(folder, rel))
      const existing = ctx.folderTimers.get(changedDir)
      if (existing) clearTimeout(existing)
      ctx.folderTimers.set(
        changedDir,
        setTimeout(() => {
          ctx.folderTimers.delete(changedDir)
          if (!ctx.win.isDestroyed()) ctx.win.webContents.send('folder:changed', changedDir)
        }, 250)
      )
    })
    ctx.folderWatcher.on('error', () => setFolderWatch(ctx, null))
  } catch {
    ctx.folderWatcher = null
  }
}

// ---------------------------------------------------------------------------
// Context menu

function showContextMenu(ctx: WindowContext, params: ContextMenuParams): void {
  const { win } = ctx
  const wc = win.webContents
  const template: MenuItemConstructorOptions[] = []
  const inEditor = params.isEditable
  const cmd = (label: string, command: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: () => sendCommand(win, command)
  })

  if (params.misspelledWord) {
    for (const s of params.dictionarySuggestions.slice(0, 6)) template.push({ label: s, click: () => wc.replaceMisspelling(s) })
    if (!params.dictionarySuggestions.length) template.push({ label: t('No Guesses Found'), enabled: false })
    template.push({
      label: t('Learn Spelling'),
      click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord)
    })
    template.push({ type: 'separator' })
  }

  if (params.mediaType === 'image' && params.srcURL) {
    const localPath = localUrlToPath(params.srcURL)
    template.push({ label: t('Copy Image'), click: () => wc.copyImageAt(params.x, params.y) })
    if (localPath) {
      template.push({ label: process.platform === 'darwin' ? t('Reveal Image in Finder') : t('Show Image in Folder'), click: () => shell.showItemInFolder(localPath) })
      template.push({ label: t('Open Image in Default App'), click: () => void shell.openPath(localPath) })
    } else if (/^https?:/.test(params.srcURL)) {
      template.push({ label: t('Open Image in Browser'), click: () => openExternalSafely(params.srcURL) })
    }
    template.push({ type: 'separator' })
  }

  if (inEditor) {
    template.push(
      { role: 'cut', label: t('Cut'), enabled: params.editFlags.canCut },
      { role: 'copy', label: t('Copy'), enabled: params.editFlags.canCopy },
      { role: 'paste', label: t('Paste'), enabled: params.editFlags.canPaste },
      cmd(t('Paste Without Formatting'), 'paste-plain'),
      { type: 'separator' },
      cmd(t('Copy as Markdown'), 'copy-markdown'),
      cmd(t('Copy as HTML'), 'copy-html'),
      { type: 'separator' },
      {
        label: t('Format'),
        submenu: [
          cmd(t('Bold'), 'bold'),
          cmd(t('Italic'), 'italic'),
          cmd(t('Underline'), 'underline'),
          cmd(t('Strikethrough'), 'strike'),
          cmd(t('Highlight'), 'highlight'),
          cmd(t('Inline Code'), 'inline-code'),
          cmd(t('Inline Formula'), 'inline-math'),
          { type: 'separator' },
          cmd(t('Link…'), 'link'),
          cmd(t('Clear Format'), 'clear-format')
        ]
      },
      {
        label: t('Paragraph'),
        submenu: [
          cmd(t('Heading 1'), 'heading-1'),
          cmd(t('Heading 2'), 'heading-2'),
          cmd(t('Heading 3'), 'heading-3'),
          cmd(t('Normal Text'), 'paragraph'),
          { type: 'separator' },
          cmd(t('Quote'), 'quote'),
          cmd(t('Bulleted List'), 'bullet-list'),
          cmd(t('Numbered List'), 'ordered-list'),
          cmd(t('Task List'), 'task-list')
        ]
      },
      {
        label: t('Insert'),
        submenu: [
          cmd(t('Table…'), 'insert-table'),
          cmd(t('Code Block'), 'code-block'),
          cmd(t('Formula Block'), 'math-block'),
          cmd(t('Image…'), 'image-local'),
          cmd(t('Footnote'), 'footnote'),
          cmd(t('Horizontal Line'), 'hr'),
          cmd(t('Table of Contents'), 'toc'),
          { type: 'separator' },
          cmd(`${t('Flowchart')} (Mermaid)`, 'diagram-flowchart'),
          cmd(`${t('Sequence Diagram')} (Mermaid)`, 'diagram-sequence')
        ]
      }
    )
  } else if (params.selectionText) {
    template.push({ role: 'copy', label: t('Copy') })
  }

  if (!app.isPackaged) {
    template.push({ type: 'separator' }, { label: t('Inspect Element'), click: () => wc.inspectElement(params.x, params.y) })
  }
  if (template.length) Menu.buildFromTemplate(template).popup({ window: win })
}
