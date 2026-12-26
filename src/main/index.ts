import { app, BrowserWindow, session } from 'electron'
import { join, resolve } from 'node:path'
import { accessSync, constants, mkdirSync, statSync } from 'node:fs'
import { registerProtocolHandlers, registerSchemesAsPrivileged } from './protocol'
import { registerIpc } from './ipc'
import { buildMenu, setMenuCustomThemes, syncMenuChecks } from './menu'
import { getStore } from './settings'
import { applyLanguage } from './language'
import { loadGuide } from './guides'
import { broadcast, createWindow, focusedContext, openPath, setQuitting, setRecentListener, setViewStateListener } from './windows'
import { listCustomThemes, watchThemes } from './themes'

app.setName('Mypora')
// Must match electron-builder's appId so taskbar pinning and grouping work on Windows.
if (process.platform === 'win32') app.setAppUserModelId('app.mypora.editor')
registerSchemesAsPrivileged()

if (process.env['MYPORA_USER_DATA']) app.setPath('userData', resolve(process.env['MYPORA_USER_DATA']))
else if (process.env['PORTABLE_EXECUTABLE_DIR']) usePortableData(process.env['PORTABLE_EXECUTABLE_DIR'])

/** The portable Windows build keeps its settings next to the executable (when that folder is writable). */
function usePortableData(exeDir: string): void {
  const dir = join(exeDir, 'Mypora Data')
  try {
    mkdirSync(dir, { recursive: true })
    accessSync(dir, constants.W_OK)
    app.setPath('userData', dir)
  } catch {
    // read-only location: fall back to the per-user folder
  }
}

/** Extracts file/folder paths from a command line (skipping the executable, app path and switches). */
function pathsFromArgv(argv: string[], cwd: string): string[] {
  let args = argv.slice(1)
  if (process.defaultApp) {
    // `electron [switches] <app> [files]`: switches may precede the app path.
    const appIndex = args.findIndex((a) => !a.startsWith('-'))
    args = appIndex < 0 ? [] : args.slice(appIndex + 1)
  }
  const out: string[] = []
  for (const arg of args) {
    if (!arg || arg.startsWith('-')) continue
    const p = resolve(cwd, arg)
    try {
      statSync(p)
      out.push(p)
    } catch {
      // not a path
    }
  }
  return out
}

const gotLock = process.env['MYPORA_NO_SINGLE_INSTANCE'] ? true : app.requestSingleInstanceLock()

if (!gotLock) {
  app.quit()
} else {
  const pending: string[] = []

  app.on('open-file', (e, path) => {
    e.preventDefault()
    if (app.isReady()) void openPath(path)
    else pending.push(path)
  })

  app.on('second-instance', (_e, argv, cwd) => {
    const paths = pathsFromArgv(argv, cwd)
    if (paths.length) {
      for (const p of paths) void openPath(p)
      return
    }
    const ctx = focusedContext() ?? undefined
    const win = ctx?.win ?? BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    } else createWindow({})
  })

  app.on('before-quit', () => {
    setQuitting(true)
  })

  app.on('will-quit', () => {
    getStore().flush()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow({})
  })

  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (ev) => ev.preventDefault())
  })

  void app.whenReady().then(async () => {
    applyLanguage()
    registerProtocolHandlers()
    registerIpc()
    session.defaultSession.setSpellCheckerEnabled(getStore().settings.spellcheck)
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'clipboard-sanitized-write' || permission === 'clipboard-read')
    })

    setViewStateListener((ctx) => syncMenuChecks(ctx))
    setRecentListener(() => buildMenu())
    buildMenu()

    void watchThemes(
      (themes) => {
        setMenuCustomThemes(themes)
        broadcast('themes:changed', themes)
      },
      (id) => {
        if (getStore().settings.theme === id) broadcast('settings:changed', getStore().settings)
      }
    )
    setMenuCustomThemes(await listCustomThemes())

    const initial = [...pending, ...pathsFromArgv(process.argv, process.cwd())]
    pending.length = 0
    if (initial.length) {
      for (const p of initial) await openPath(p)
      if (BrowserWindow.getAllWindows().length === 0) createWindow({})
    } else if (!getStore().settings.welcomeShown) {
      getStore().updateSettings({ welcomeShown: true })
      createWindow({ untitled: await loadGuide('welcome'), guide: true })
    } else {
      createWindow({})
    }
  })
}
