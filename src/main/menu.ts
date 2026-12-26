import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { basename } from 'node:path'
import { BUILTIN_THEMES, type MenuCommand, type ThemeInfo } from '@shared/types'
import { t } from '@shared/i18n'
import { getStore } from './settings'
import { createWindow, focusedContext, openGuide, openLicenses, openPath, sendCommand, type WindowContext } from './windows'
import { openThemesFolder } from './themes'
import { showOpenDialog, applySettingsPatch } from './ipc'

const isMac = process.platform === 'darwin'

let customThemes: ThemeInfo[] = []

export function setMenuCustomThemes(themes: ThemeInfo[]): void {
  customThemes = themes
  buildMenu()
}

function acc(mac: string, other: string): string {
  return isMac ? mac : other
}

function cmd(label: string, command: MenuCommand, accelerator?: string, extra: Partial<MenuItemConstructorOptions> = {}): MenuItemConstructorOptions {
  return {
    label,
    accelerator,
    click: (_item, win) => sendCommand(win as BrowserWindow | undefined, command),
    ...extra
  }
}

function check(id: MenuCommand, label: string, accelerator: string | undefined, checked: boolean): MenuItemConstructorOptions {
  return {
    id,
    label,
    accelerator,
    type: 'checkbox',
    checked,
    click: (item, win) => {
      // The renderer reports the real state back; revert the automatic toggle until then.
      item.checked = !item.checked
      sendCommand(win as BrowserWindow | undefined, id)
    }
  }
}

export function buildMenu(ctx?: WindowContext): void {
  const store = getStore()
  const settings = store.settings
  const view = (ctx ?? focusedContext())?.view ?? {
    sourceMode: false,
    sidebar: settings.sidebarVisible,
    focusMode: settings.focusMode,
    typewriterMode: settings.typewriterMode,
    statusBar: settings.showStatusBar,
    toolbar: settings.showToolbar
  }

  const recent: MenuItemConstructorOptions[] = store.recent.length
    ? [
        ...store.recent.map((p) => ({ label: basename(p), sublabel: p, toolTip: p, click: () => void openPath(p) })),
        { type: 'separator' as const },
        {
          label: t('Clear Items'),
          click: () => {
            store.clearRecent()
            buildMenu()
          }
        }
      ]
    : [{ label: t('No Recent Files'), enabled: false }]

  const themeItems: MenuItemConstructorOptions[] = [...BUILTIN_THEMES, ...customThemes].map((theme) => ({
    id: `theme:${theme.id}`,
    label: `${theme.builtin ? t(theme.name) : theme.name} (${theme.dark ? t('dark') : t('light')})`,
    type: 'radio' as const,
    checked: settings.theme === theme.id,
    click: () => applySettingsPatch({ theme: theme.id })
  }))

  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about', label: t('About Mypora') },
        { type: 'separator' },
        cmd(t('Settings…'), 'preferences', 'Cmd+,'),
        { type: 'separator' },
        { role: 'services', label: t('Services') },
        { type: 'separator' },
        { role: 'hide', label: t('Hide Mypora') },
        { role: 'hideOthers', label: t('Hide Others') },
        { role: 'unhide', label: t('Show All') },
        { type: 'separator' },
        { role: 'quit', label: t('Quit Mypora') }
      ]
    })
  }

  template.push({
    label: t('File'),
    submenu: [
      { label: t('New Document'), accelerator: 'CmdOrCtrl+N', click: () => createWindow({}) },
      { label: t('New Window'), accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow({}) },
      { type: 'separator' },
      { label: t('Open…'), accelerator: 'CmdOrCtrl+O', click: (_i, win) => void showOpenDialog(win as BrowserWindow | undefined) },
      cmd(t('Open Folder…'), 'open-folder-in-sidebar', 'CmdOrCtrl+Shift+O'),
      { label: t('Open Recent'), submenu: recent },
      { type: 'separator' },
      cmd(t('Save'), 'save', 'CmdOrCtrl+S'),
      cmd(t('Save As…'), 'save-as', 'CmdOrCtrl+Shift+S'),
      cmd(t('Rename…'), 'rename-file'),
      cmd(isMac ? t('Reveal in Finder') : t('Show in Folder'), 'reveal-file'),
      cmd(t('Reload from Disk'), 'reload-from-disk'),
      { type: 'separator' },
      cmd(t('Export as PDF…'), 'export-pdf', acc('Cmd+Alt+E', 'Ctrl+Alt+E')),
      cmd(t('Export as Web Page (HTML)…'), 'export-html'),
      cmd(t('Print…'), 'print', 'CmdOrCtrl+P'),
      { type: 'separator' },
      ...(isMac ? [] : [cmd(t('Settings…'), 'preferences', 'Ctrl+,'), { type: 'separator' as const }]),
      { role: 'close', label: t('Close Window'), accelerator: 'CmdOrCtrl+W' },
      ...(isMac ? [] : [{ role: 'quit' as const, label: t('Exit') }])
    ]
  })

  template.push({
    label: t('Edit'),
    submenu: [
      { role: 'undo', label: t('Undo') },
      { role: 'redo', label: t('Redo'), accelerator: acc('Cmd+Shift+Z', 'Ctrl+Y') },
      { type: 'separator' },
      { role: 'cut', label: t('Cut') },
      { role: 'copy', label: t('Copy') },
      { role: 'paste', label: t('Paste') },
      cmd(t('Paste Without Formatting'), 'paste-plain', 'CmdOrCtrl+Shift+V'),
      { type: 'separator' },
      cmd(t('Copy as Markdown'), 'copy-markdown', 'CmdOrCtrl+Shift+C'),
      cmd(t('Copy as HTML'), 'copy-html'),
      { type: 'separator' },
      cmd(t('Select All'), 'select-all', 'CmdOrCtrl+A'),
      cmd(t('Select Line'), 'select-line', 'CmdOrCtrl+L'),
      cmd(t('Select Word'), 'select-word', 'CmdOrCtrl+D'),
      { type: 'separator' },
      cmd(t('Find…'), 'find', 'CmdOrCtrl+F'),
      cmd(t('Find Next'), 'find-next', acc('Cmd+G', 'F3')),
      cmd(t('Find Previous'), 'find-prev', acc('Cmd+Shift+G', 'Shift+F3')),
      cmd(t('Replace…'), 'replace', acc('Cmd+Alt+F', 'Ctrl+H')),
      ...(isMac
        ? [
            { type: 'separator' as const },
            {
              label: t('Speech'),
              submenu: [
                { role: 'startSpeaking' as const, label: t('Start Speaking') },
                { role: 'stopSpeaking' as const, label: t('Stop Speaking') }
              ]
            }
          ]
        : [])
    ]
  })

  template.push({
    label: t('Format'),
    submenu: [
      cmd(t('Bold'), 'bold', 'CmdOrCtrl+B'),
      cmd(t('Italic'), 'italic', 'CmdOrCtrl+I'),
      cmd(t('Underline'), 'underline', 'CmdOrCtrl+U'),
      cmd(t('Strikethrough'), 'strike', acc('Ctrl+Shift+`', 'Alt+Shift+5')),
      cmd(t('Highlight'), 'highlight', 'CmdOrCtrl+Shift+H'),
      cmd(t('Superscript'), 'superscript'),
      cmd(t('Subscript'), 'subscript'),
      cmd(t('Inline Code'), 'inline-code', acc('Ctrl+`', 'Ctrl+Shift+`')),
      { type: 'separator' },
      cmd(t('Clear Format'), 'clear-format', 'CmdOrCtrl+\\')
    ]
  })

  template.push({
    label: t('Paragraph'),
    submenu: [
      cmd(t('Normal Text'), 'paragraph', 'CmdOrCtrl+0'),
      cmd(t('Heading 1'), 'heading-1', 'CmdOrCtrl+1'),
      cmd(t('Heading 2'), 'heading-2', 'CmdOrCtrl+2'),
      cmd(t('Heading 3'), 'heading-3', 'CmdOrCtrl+3'),
      cmd(t('Heading 4'), 'heading-4', 'CmdOrCtrl+4'),
      cmd(t('Heading 5'), 'heading-5', 'CmdOrCtrl+5'),
      cmd(t('Heading 6'), 'heading-6', 'CmdOrCtrl+6'),
      { type: 'separator' },
      cmd(t('Increase Heading Level'), 'heading-up', 'CmdOrCtrl+='),
      cmd(t('Decrease Heading Level'), 'heading-down', 'CmdOrCtrl+-'),
      { type: 'separator' },
      cmd(t('Bulleted List'), 'bullet-list', acc('Cmd+Alt+U', 'Ctrl+Shift+]')),
      cmd(t('Numbered List'), 'ordered-list', acc('Cmd+Alt+O', 'Ctrl+Shift+[')),
      cmd(t('Task List'), 'task-list', acc('Cmd+Alt+X', 'Ctrl+Shift+X')),
      { type: 'separator' },
      cmd(t('Quote'), 'quote', acc('Cmd+Alt+Q', 'Ctrl+Shift+Q'))
    ]
  })

  template.push({
    label: t('Insert'),
    submenu: [
      cmd(t('Link…'), 'link', 'CmdOrCtrl+K'),
      cmd(t('Image…'), 'image-local', acc('Ctrl+Cmd+I', 'Ctrl+Shift+I')),
      cmd(t('Table…'), 'insert-table', acc('Cmd+Alt+T', 'Ctrl+T')),
      {
        label: t('Edit Table'),
        submenu: [
          cmd(t('Insert Row Above'), 'table-row-above', acc('Cmd+Alt+Up', 'Ctrl+Alt+Up')),
          cmd(t('Insert Row Below'), 'table-row-below', acc('Cmd+Alt+Down', 'Ctrl+Alt+Down')),
          cmd(t('Insert Column Left'), 'table-col-left', acc('Cmd+Alt+Left', 'Ctrl+Alt+Left')),
          cmd(t('Insert Column Right'), 'table-col-right', acc('Cmd+Alt+Right', 'Ctrl+Alt+Right')),
          { type: 'separator' },
          cmd(t('Delete Row'), 'table-delete-row', acc('Cmd+Alt+Backspace', 'Ctrl+Alt+Backspace')),
          cmd(t('Delete Column'), 'table-delete-col'),
          { type: 'separator' },
          cmd(t('Align Left'), 'table-align-left'),
          cmd(t('Align Center'), 'table-align-center'),
          cmd(t('Align Right'), 'table-align-right'),
          { type: 'separator' },
          cmd(t('Tidy Up Source'), 'table-format'),
          cmd(t('Delete Table'), 'table-delete')
        ]
      },
      { type: 'separator' },
      cmd(t('Horizontal Line'), 'hr'),
      cmd(t('Footnote'), 'footnote', acc('Cmd+Alt+R', 'Ctrl+Alt+R')),
      cmd(t('Table of Contents'), 'toc'),
      {
        label: t('Callout Box'),
        submenu: [
          cmd(t('Note'), 'callout-note'),
          cmd(t('Tip'), 'callout-tip'),
          cmd(t('Important'), 'callout-important'),
          cmd(t('Warning'), 'callout-warning'),
          cmd(t('Caution'), 'callout-caution')
        ]
      },
      { type: 'separator' },
      cmd(t('Inline Formula'), 'inline-math', 'Ctrl+M'),
      cmd(t('Formula Block'), 'math-block', acc('Cmd+Alt+B', 'Ctrl+Shift+M')),
      cmd(t('Code Block'), 'code-block', acc('Cmd+Alt+C', 'Ctrl+Shift+K')),
      {
        label: t('Diagram'),
        submenu: [
          cmd(`${t('Flowchart')} (Mermaid)`, 'diagram-flowchart'),
          cmd(`${t('Sequence Diagram')} (Mermaid)`, 'diagram-sequence'),
          cmd(`${t('Class Diagram')} (Mermaid)`, 'diagram-class'),
          cmd(`${t('State Diagram')} (Mermaid)`, 'diagram-state'),
          cmd(`${t('Gantt Chart')} (Mermaid)`, 'diagram-gantt'),
          cmd(`${t('Pie Chart')} (Mermaid)`, 'diagram-pie'),
          cmd(`${t('Mind Map')} (Mermaid)`, 'diagram-mindmap'),
          cmd('Graphviz (DOT)', 'diagram-graphviz')
        ]
      },
      cmd(t('Document Properties (YAML)'), 'front-matter')
    ]
  })

  template.push({
    label: t('View'),
    submenu: [
      check('toggle-toolbar', t('Format Bar'), undefined, view.toolbar),
      check('toggle-sidebar', t('Sidebar'), 'CmdOrCtrl+Shift+L', view.sidebar),
      cmd(t('Outline'), 'show-outline', acc('Ctrl+Cmd+1', 'Ctrl+Shift+1')),
      cmd(t('Files'), 'show-files', acc('Ctrl+Cmd+3', 'Ctrl+Shift+3')),
      check('toggle-statusbar', t('Status Bar'), undefined, view.statusBar),
      { type: 'separator' },
      check('toggle-focus', t('Focus Mode'), 'F8', view.focusMode),
      check('toggle-typewriter', t('Typewriter Mode'), 'F9', view.typewriterMode),
      check('toggle-source', t('Source Code Mode (Markdown)'), 'CmdOrCtrl+/', view.sourceMode),
      { type: 'separator' },
      cmd(t('Actual Size'), 'zoom-reset', 'CmdOrCtrl+Shift+9'),
      cmd(t('Zoom In'), 'zoom-in', 'CmdOrCtrl+Shift+='),
      cmd(t('Zoom Out'), 'zoom-out', 'CmdOrCtrl+Shift+-'),
      { type: 'separator' },
      { role: 'togglefullscreen', label: t('Full Screen'), accelerator: acc('Ctrl+Cmd+F', 'F11') }
    ]
  })

  template.push({
    label: t('Themes'),
    submenu: [
      ...themeItems,
      { type: 'separator' },
      { label: t('Open Themes Folder…'), click: () => void openThemesFolder() }
    ]
  })

  template.push({
    role: 'window',
    label: t('Window'),
    submenu: isMac
      ? [
          { role: 'minimize', label: t('Minimize') },
          { role: 'zoom', label: t('Zoom') },
          { type: 'separator' },
          { role: 'front', label: t('Bring All to Front') }
        ]
      : [
          { role: 'minimize', label: t('Minimize') },
          { role: 'close', label: t('Close Window') }
        ]
  })

  template.push({
    role: 'help',
    label: t('Help'),
    submenu: [
      { id: 'help:welcome', label: t('Getting Started'), click: () => void openGuide('welcome') },
      { id: 'help:shortcuts', label: t('Keyboard Shortcuts'), click: () => void openGuide('shortcuts') },
      { id: 'help:reference', label: t('Markdown Reference'), click: () => void openGuide('reference') },
      { type: 'separator' },
      {
        label: t('Advanced'),
        submenu: [
          { label: t('Mermaid Documentation'), click: () => void shell.openExternal('https://mermaid.js.org/intro/') },
          { label: t('KaTeX Supported Functions'), click: () => void shell.openExternal('https://katex.org/docs/supported.html') },
          { type: 'separator' },
          { role: 'toggleDevTools', label: t('Developer Tools'), accelerator: acc('Alt+Cmd+I', 'F12') },
          ...(app.isPackaged ? [] : [{ role: 'forceReload' as const }])
        ]
      },
      {
        label: t('Licenses'),
        submenu: [
          { id: 'help:licenses', label: t('Mypora and Its Components'), click: () => openLicenses('licenses.html') },
          { id: 'help:licenses-chromium', label: t('Electron and Chromium'), click: () => openLicenses('chromium-licenses.html') }
        ]
      },
      ...(isMac ? [] : [{ type: 'separator' as const }, { role: 'about' as const, label: t('About Mypora') }])
    ]
  })

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** Updates checkbox states for the focused window without rebuilding the menu. */
export function syncMenuChecks(ctx: WindowContext): void {
  const menu = Menu.getApplicationMenu()
  if (!menu) return
  const set = (id: string, v: boolean): void => {
    const item = menu.getMenuItemById(id)
    if (item) item.checked = v
  }
  set('toggle-source', ctx.view.sourceMode)
  set('toggle-sidebar', ctx.view.sidebar)
  set('toggle-focus', ctx.view.focusMode)
  set('toggle-typewriter', ctx.view.typewriterMode)
  set('toggle-statusbar', ctx.view.statusBar)
  set('toggle-toolbar', ctx.view.toolbar)
}

export function syncThemeChecks(themeId: string): void {
  const menu = Menu.getApplicationMenu()
  const item = menu?.getMenuItemById(`theme:${themeId}`)
  if (item) item.checked = true
}
