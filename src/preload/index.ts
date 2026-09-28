import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { MyporaAPI } from '@shared/types'

function listen<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: MyporaAPI = {
  init: () => ipcRenderer.invoke('app:init'),
  readFile: (path) => ipcRenderer.invoke('file:read', path),
  saveFile: (req) => ipcRenderer.invoke('file:save', req),
  reportState: (state) => ipcRenderer.send('doc:state', state),
  reportViewState: (state) => ipcRenderer.send('view:state', state),
  openFileDialog: () => ipcRenderer.invoke('dialog:open-file'),
  openPath: (path, options) => ipcRenderer.invoke('path:open', path, options),
  openFolderDialog: () => ipcRenderer.invoke('dialog:open-folder'),
  listDir: (path) => ipcRenderer.invoke('fs:list-dir', path),
  watchFolder: (path) => ipcRenderer.invoke('fs:watch-folder', path),
  createFile: (dir, name) => ipcRenderer.invoke('fs:create-file', dir, name),
  createFolder: (dir, name) => ipcRenderer.invoke('fs:create-folder', dir, name),
  renamePath: (path, newName) => ipcRenderer.invoke('fs:rename', path, newName),
  trashPath: (path) => ipcRenderer.invoke('fs:trash', path),
  revealPath: (path) => ipcRenderer.invoke('fs:reveal', path),
  saveImage: (req) => ipcRenderer.invoke('image:save', req),
  pickImages: () => ipcRenderer.invoke('dialog:pick-images'),
  showMessageBox: (options) => ipcRenderer.invoke('dialog:message', options),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  listCustomThemes: () => ipcRenderer.invoke('themes:list'),
  readCustomTheme: (id) => ipcRenderer.invoke('themes:read', id),
  openThemesFolder: () => ipcRenderer.invoke('themes:open-folder'),
  exportDocument: (req) => ipcRenderer.invoke('export:document', req),
  print: (html) => ipcRenderer.invoke('print', html),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (data) => ipcRenderer.invoke('clipboard:write', data),
  setZoom: (delta) => ipcRenderer.invoke('zoom:set', delta),
  openMarkdownReference: () => ipcRenderer.invoke('help:reference'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  onMenuCommand: (cb) => listen('menu:command', cb),
  onLoadFile: (cb) => listen('file:load', cb),
  onLoadUntitled: (cb) => listen('file:load-untitled', cb),
  onExternalChange: (cb) => listen('file:external-change', cb),
  onFolderChanged: (cb) => listen('folder:changed', cb),
  onSettingsChanged: (cb) => listen('settings:changed', cb),
  onThemesChanged: (cb) => listen('themes:changed', cb),
  onSetFolder: (cb) => listen('folder:set', cb),
  onRequestSave: (cb) => listen('doc:request-save', cb),
  respondSave: (requestId, ok) => ipcRenderer.send('doc:save-response', requestId, ok)
}

contextBridge.exposeInMainWorld('mypora', api)
