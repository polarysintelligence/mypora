import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import {
  MARKDOWN_EXTENSIONS,
  type ClipboardData,
  type DocState,
  type ExportRequest,
  type MessageBoxOptions,
  type SaveImageRequest,
  type SaveRequest,
  type SaveResult,
  type Settings,
  type ViewState
} from '@shared/types'
import { t } from '@shared/i18n'
import { getStore } from './settings'
import { applyLanguage } from './language'
import {
  broadcast,
  buildInitialPayload,
  contextFor,
  markContentWritten,
  openExternalSafely,
  openGuide,
  openPath,
  resolveSaveRequest,
  setFolderWatch,
  updateDocState,
  updateViewState,
  watchDocument,
  addRecent,
  type WindowContext
} from './windows'
import { exists, listDirectory, readTextFile, saveImage, samePath, UserFacingError, validateFileName, writeTextFile } from './files'
import { listCustomThemes, openThemesFolder, readCustomTheme } from './themes'
import { exportDocument, printHtml } from './export'
import { buildMenu, syncThemeChecks } from './menu'

function ctxOf(e: IpcMainInvokeEvent | Electron.IpcMainEvent): WindowContext {
  const ctx = contextFor(e.sender.id)
  if (!ctx) throw new Error('Unknown window')
  return ctx
}

function winOf(e: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(e.sender)
}

const markdownFilters = (): Electron.FileFilter[] => [
  { name: t('Documents (Markdown and text)'), extensions: MARKDOWN_EXTENSIONS },
  { name: t('All Files'), extensions: ['*'] }
]

export async function showOpenDialog(win?: BrowserWindow | null): Promise<void> {
  const settings = getStore().settings
  const options: Electron.OpenDialogOptions = {
    title: t('Open'),
    properties: ['openFile', 'multiSelections'],
    filters: markdownFilters(),
    defaultPath: settings.lastFolder ?? undefined
  }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (res.canceled) return
  const source = win ? contextFor(win.webContents.id) : undefined
  for (const p of res.filePaths) await openPath(p, { source })
}

export function applySettingsPatch(patch: Partial<Settings>): Settings {
  const store = getStore()
  const prev = store.settings
  const next = store.updateSettings(patch)
  if (patch.spellcheck !== undefined && patch.spellcheck !== prev.spellcheck) {
    session.defaultSession.setSpellCheckerEnabled(next.spellcheck)
  }
  if (patch.theme && patch.theme !== prev.theme) syncThemeChecks(next.theme)
  if (next.language !== prev.language) {
    applyLanguage()
    buildMenu()
  }
  broadcast('settings:changed', next)
  return next
}

async function wrapUserError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof UserFacingError) throw new Error(err.message)
    const e = err as NodeJS.ErrnoException
    if (e.code === 'EACCES' || e.code === 'EPERM') throw new Error(t('Permission denied.'))
    if (e.code === 'ENOENT') throw new Error(t('The file or folder no longer exists.'))
    if (e.code === 'EEXIST') throw new Error(t('A file with that name already exists.'))
    throw err
  }
}

export function registerIpc(): void {
  ipcMain.handle('app:init', async (e) => buildInitialPayload(ctxOf(e)))

  ipcMain.handle('file:read', async (e, path: string) =>
    wrapUserError(async () => {
      const ctx = ctxOf(e)
      const file = await readTextFile(path)
      ctx.lastKnownContent = file.content
      return file
    })
  )

  ipcMain.handle('file:save', async (e, req: SaveRequest): Promise<SaveResult | null> =>
    wrapUserError(async () => {
      const ctx = ctxOf(e)
      const win = winOf(e)
      let target = req.path
      if (!target || req.saveAs) {
        const settings = getStore().settings
        const baseDir = req.path ? dirname(req.path) : (settings.lastFolder ?? app.getPath('documents'))
        let suggested = req.path ? basename(req.path) : (req.suggestedName || t('Untitled')).replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)
        if (!extname(suggested)) suggested += '.md'
        const options: Electron.SaveDialogOptions = {
          title: req.saveAs ? t('Save As') : t('Save'),
          defaultPath: join(baseDir, suggested),
          filters: markdownFilters(),
          properties: ['createDirectory', 'showOverwriteConfirmation']
        }
        const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
        if (res.canceled || !res.filePath) return null
        target = res.filePath
      }
      ctx.lastKnownContent = req.content
      const mtimeMs = await writeTextFile(target, req.content, req.encoding, req.eol)
      markContentWritten(ctx, req.content)
      if (!samePath(ctx.doc.path, target)) {
        ctx.doc = { ...ctx.doc, path: target, title: basename(target) }
        watchDocument(ctx, target)
      }
      addRecent(target)
      return { path: target, mtimeMs }
    })
  )

  ipcMain.on('doc:state', (e, state: DocState) => {
    const ctx = contextFor(e.sender.id)
    if (ctx) updateDocState(ctx, state)
  })

  ipcMain.on('view:state', (e, state: ViewState) => {
    const ctx = contextFor(e.sender.id)
    if (ctx) updateViewState(ctx, state)
  })

  ipcMain.on('doc:save-response', (e, id: string, ok: boolean) => {
    const ctx = contextFor(e.sender.id)
    if (ctx) resolveSaveRequest(ctx, id, ok)
  })

  ipcMain.handle('dialog:open-file', async (e) => showOpenDialog(winOf(e)))

  ipcMain.handle('path:open', async (e, path: string, opts?: { newWindow?: boolean }) =>
    openPath(path, { newWindow: opts?.newWindow, source: contextFor(e.sender.id) })
  )

  ipcMain.handle('dialog:open-folder', async (e) => {
    const win = winOf(e)
    const options: Electron.OpenDialogOptions = {
      title: t('Open Folder'),
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: getStore().settings.lastFolder ?? undefined
    }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (res.canceled || !res.filePaths[0]) return null
    getStore().updateSettings({ lastFolder: res.filePaths[0] })
    return res.filePaths[0]
  })

  ipcMain.handle('fs:list-dir', async (_e, path: string) => wrapUserError(() => listDirectory(path, getStore().settings)))

  ipcMain.handle('fs:watch-folder', async (e, path: string | null) => {
    const ctx = ctxOf(e)
    setFolderWatch(ctx, path)
    if (path) getStore().updateSettings({ lastFolder: path })
  })

  ipcMain.handle('fs:create-file', async (_e, dir: string, name: string) =>
    wrapUserError(async () => {
      let clean = validateFileName(name)
      if (!extname(clean)) clean += '.md'
      const target = join(dir, clean)
      await writeFile(target, '', { flag: 'wx' })
      return target
    })
  )

  ipcMain.handle('fs:create-folder', async (_e, dir: string, name: string) =>
    wrapUserError(async () => {
      const target = join(dir, validateFileName(name))
      if (await exists(target)) throw new UserFacingError(t('A file or folder with that name already exists.'))
      await mkdir(target)
      return target
    })
  )

  ipcMain.handle('fs:rename', async (_e, path: string, newName: string) =>
    wrapUserError(async () => {
      const target = join(dirname(path), validateFileName(newName))
      if (samePath(target, path) && target !== path) {
        await rename(path, target)
        return target
      }
      if (await exists(target)) throw new UserFacingError(t('A file or folder with that name already exists.'))
      await rename(path, target)
      return target
    })
  )

  ipcMain.handle('fs:trash', async (_e, path: string) => wrapUserError(() => shell.trashItem(path)))
  ipcMain.handle('fs:reveal', async (_e, path: string) => shell.showItemInFolder(path))

  ipcMain.handle('image:save', async (_e, req: SaveImageRequest) => wrapUserError(() => saveImage(req, getStore().settings)))

  ipcMain.handle('dialog:pick-images', async (e) => {
    const win = winOf(e)
    const options: Electron.OpenDialogOptions = {
      title: t('Insert Image'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: t('Images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('dialog:message', async (e, opts: MessageBoxOptions) => {
    const win = winOf(e)
    const options: Electron.MessageBoxOptions = { noLink: true, ...opts }
    const res = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    return res.response
  })

  ipcMain.handle('settings:get', async () => getStore().settings)
  ipcMain.handle('settings:set', async (_e, patch: Partial<Settings>) => applySettingsPatch(patch))

  ipcMain.handle('themes:list', async () => listCustomThemes())
  ipcMain.handle('themes:read', async (_e, id: string) => readCustomTheme(id))
  ipcMain.handle('themes:open-folder', async () => openThemesFolder())

  ipcMain.handle('export:document', async (e, req: ExportRequest) => wrapUserError(() => exportDocument(winOf(e), req)))
  ipcMain.handle('print', async (_e, html: string) => printHtml(html))

  ipcMain.handle('shell:open-external', async (e, url: string) => {
    if (/^(https?:|mailto:)/i.test(url)) return void (await shell.openExternal(url))
    const ctx = contextFor(e.sender.id)
    if (/^file:/i.test(url)) return openExternalSafely(url)
    // Local non-markdown file: open with the default application.
    if (ctx) {
      const err = await shell.openPath(url)
      if (err) throw new Error(err)
    }
  })

  ipcMain.handle('clipboard:read', async (): Promise<ClipboardData> => {
    const text = await clipboard.readText()
    let html = ''
    try {
      for (const item of await clipboard.read()) {
        if (item.types.includes('text/html')) {
          html = await ((await item.getType('text/html')) as Blob).text()
          break
        }
      }
    } catch {
      // no html flavour
    }
    return { text, html }
  })
  ipcMain.handle('clipboard:write', async (_e, data: Partial<ClipboardData>) => {
    const entries: Record<string, string> = {}
    if (data.text !== undefined) entries['text/plain'] = data.text
    if (data.html !== undefined) entries['text/html'] = data.html
    if (Object.keys(entries).length) await clipboard.write([new ClipboardItem(entries)])
  })

  ipcMain.handle('zoom:set', async (e, delta: number | null) => {
    const wc = e.sender
    const level = delta === null ? 0 : Math.max(-4, Math.min(5, wc.getZoomLevel() + delta))
    wc.setZoomLevel(level)
    return level
  })

  ipcMain.handle('help:reference', async () => openGuide('reference'))
}
