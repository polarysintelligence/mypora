import { app, BrowserWindow, dialog } from 'electron'
import { unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { ExportRequest } from '@shared/types'
import { t } from '@shared/i18n'
import { getStore } from './settings'

async function withHtmlWindow<T>(html: string, fn: (win: BrowserWindow) => Promise<T>, show = false): Promise<T> {
  const tmp = join(app.getPath('temp'), `mypora-export-${process.pid}-${Date.now()}.html`)
  await writeFile(tmp, html, 'utf8')
  const win = new BrowserWindow({
    show,
    width: 900,
    height: 1100,
    title: t('Print'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  try {
    await win.loadFile(tmp)
    await win.webContents.executeJavaScript(
      `Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]).then(() => Promise.all([...document.querySelectorAll('img')].map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; setTimeout(r, 5000) })))).then(() => true)`,
      true
    )
    return await fn(win)
  } finally {
    if (!win.isDestroyed()) win.destroy()
    void unlink(tmp).catch(() => undefined)
  }
}

export async function exportDocument(parent: BrowserWindow | null, req: ExportRequest): Promise<string | null> {
  const ext = req.format === 'pdf' ? 'pdf' : 'html'
  const baseName = req.docPath ? basename(req.docPath, extname(req.docPath)) : req.title.replace(/[\\/:*?"<>|]/g, '-') || t('Untitled')
  const defaultDir = req.docPath ? dirname(req.docPath) : app.getPath('documents')
  const options = {
    title: req.format === 'pdf' ? t('Export as PDF') : t('Export as Web Page (HTML)'),
    defaultPath: join(defaultDir, `${baseName}.${ext}`),
    filters: req.format === 'pdf' ? [{ name: 'PDF', extensions: ['pdf'] }] : [{ name: t('Web page (HTML)'), extensions: ['html', 'htm'] }]
  }
  const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  const out = result.filePath
  if (req.format === 'html') {
    await writeFile(out, req.html, 'utf8')
    return out
  }
  const pageSize = getStore().settings.pdfPageSize
  const pdf = await withHtmlWindow(req.html, (win) =>
    win.webContents.printToPDF({
      pageSize,
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
      generateDocumentOutline: true,
      generateTaggedPDF: true
    })
  )
  await writeFile(out, pdf)
  return out
}

export async function printHtml(html: string): Promise<void> {
  await withHtmlWindow(html, (win) => {
    return new Promise<void>((resolve, reject) => {
      win.webContents.print({ printBackground: true }, (success, reason) => {
        if (success || reason === 'cancelled' || reason === 'Print job canceled') resolve()
        else reject(new Error(reason))
      })
    })
  })
}
