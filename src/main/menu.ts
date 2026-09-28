import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { basename } from 'node:path'
import { BUILTIN_THEMES, type MenuCommand, type ThemeInfo } from '@shared/types'
import { getStore } from './settings'
import { createWindow, focusedContext, openMarkdownReference, openPath, sendCommand, type WindowContext } from './windows'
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
    statusBar: settings.showStatusBar
  }

  const recent: MenuItemConstructorOptions[] = store.recent.length
    ? [
        ...store.recent.map((p) => ({ label: basename(p), sublabel: p, toolTip: p, click: () => void openPath(p) })),
        { type: 'separator' as const },
        {
          label: 'Clear Items',
          click: () => {
            store.clearRecent()
            buildMenu()
          }
        }
      ]
    : [{ label: 'No Recent Files', enabled: false }]

  const themeItems: MenuItemConstructorOptions[] = [...BUILTIN_THEMES, ...customThemes].map((t) => ({
    id: `theme:${t.id}`,
    label: t.name,
    type: 'radio' as const,
    checked: settings.theme === t.id,
    click: () => applySettingsPatch({ theme: t.id })
  }))

  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        cmd('Settings…', 'preferences', 'Cmd+,'),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    })
  }

  template.push({
    label: 'File',
    submenu: [
      { label: 'New', accelerator: 'CmdOrCtrl+N', click: () => createWindow({}) },
      { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow({}) },
      { type: 'separator' },
      { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: (_i, win) => void showOpenDialog(win as BrowserWindow | undefined) },
      cmd('Open Folder…', 'open-folder-in-sidebar', 'CmdOrCtrl+Shift+O'),
      { label: 'Open Recent', submenu: recent },
      { type: 'separator' },
      cmd('Save', 'save', 'CmdOrCtrl+S'),
      cmd('Save As…', 'save-as', 'CmdOrCtrl+Shift+S'),
      cmd('Rename…', 'rename-file'),
      cmd(isMac ? 'Reveal in Finder' : 'Show in Folder', 'reveal-file'),
      cmd('Reload from Disk', 'reload-from-disk'),
      { type: 'separator' },
      {
        label: 'Export',
        submenu: [cmd('HTML…', 'export-html'), cmd('PDF…', 'export-pdf', acc('Cmd+Alt+E', 'Ctrl+Alt+E'))]
      },
      cmd('Print…', 'print', 'CmdOrCtrl+P'),
      { type: 'separator' },
      ...(isMac ? [] : [cmd('Settings…', 'preferences', 'Ctrl+,'), { type: 'separator' as const }]),
      { role: 'close', label: 'Close Window', accelerator: 'CmdOrCtrl+W' },
      ...(isMac ? [] : [{ role: 'quit' as const, label: 'Exit' }])
    ]
  })

  template.push({
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo', accelerator: acc('Cmd+Shift+Z', 'Ctrl+Y') },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      cmd('Paste as Plain Text', 'paste-plain', 'CmdOrCtrl+Shift+V'),
      { type: 'separator' },
      cmd('Copy as Markdown', 'copy-markdown', 'CmdOrCtrl+Shift+C'),
      cmd('Copy as HTML', 'copy-html'),
      { type: 'separator' },
      cmd('Select All', 'select-all', 'CmdOrCtrl+A'),
      cmd('Select Line', 'select-line', 'CmdOrCtrl+L'),
      cmd('Select Word', 'select-word', 'CmdOrCtrl+D'),
      { type: 'separator' },
      cmd('Find…', 'find', 'CmdOrCtrl+F'),
      cmd('Find Next', 'find-next', acc('Cmd+G', 'F3')),
      cmd('Find Previous', 'find-prev', acc('Cmd+Shift+G', 'Shift+F3')),
      cmd('Replace…', 'replace', acc('Cmd+Alt+F', 'Ctrl+H')),
      ...(isMac
        ? [
            { type: 'separator' as const },
            { label: 'Speech', submenu: [{ role: 'startSpeaking' as const }, { role: 'stopSpeaking' as const }] }
          ]
        : [])
    ]
  })

  template.push({
    label: 'Paragraph',
    submenu: [
      cmd('Heading 1', 'heading-1', 'CmdOrCtrl+1'),
      cmd('Heading 2', 'heading-2', 'CmdOrCtrl+2'),
      cmd('Heading 3', 'heading-3', 'CmdOrCtrl+3'),
      cmd('Heading 4', 'heading-4', 'CmdOrCtrl+4'),
      cmd('Heading 5', 'heading-5', 'CmdOrCtrl+5'),
      cmd('Heading 6', 'heading-6', 'CmdOrCtrl+6'),
      { type: 'separator' },
      cmd('Paragraph', 'paragraph', 'CmdOrCtrl+0'),
      cmd('Increase Heading Level', 'heading-up', 'CmdOrCtrl+='),
      cmd('Decrease Heading Level', 'heading-down', 'CmdOrCtrl+-'),
      { type: 'separator' },
      cmd('Table', 'insert-table', acc('Cmd+Alt+T', 'Ctrl+T')),
      {
        label: 'Table Editing',
        submenu: [
          cmd('Insert Row Above', 'table-row-above', acc('Cmd+Alt+Up', 'Ctrl+Alt+Up')),
          cmd('Insert Row Below', 'table-row-below', acc('Cmd+Alt+Down', 'Ctrl+Alt+Down')),
          cmd('Insert Column Left', 'table-col-left', acc('Cmd+Alt+Left', 'Ctrl+Alt+Left')),
          cmd('Insert Column Right', 'table-col-right', acc('Cmd+Alt+Right', 'Ctrl+Alt+Right')),
          { type: 'separator' },
          cmd('Delete Row', 'table-delete-row', acc('Cmd+Alt+Backspace', 'Ctrl+Alt+Backspace')),
          cmd('Delete Column', 'table-delete-col'),
          { type: 'separator' },
          cmd('Align Left', 'table-align-left'),
          cmd('Align Center', 'table-align-center'),
          cmd('Align Right', 'table-align-right'),
          { type: 'separator' },
          cmd('Tidy Up Source', 'table-format'),
          cmd('Delete Table', 'table-delete')
        ]
      },
      cmd('Code Fences', 'code-block', acc('Cmd+Alt+C', 'Ctrl+Shift+K')),
      cmd('Math Block', 'math-block', acc('Cmd+Alt+B', 'Ctrl+Shift+M')),
      { type: 'separator' },
      cmd('Quote', 'quote', acc('Cmd+Alt+Q', 'Ctrl+Shift+Q')),
      cmd('Ordered List', 'ordered-list', acc('Cmd+Alt+O', 'Ctrl+Shift+[')),
      cmd('Unordered List', 'bullet-list', acc('Cmd+Alt+U', 'Ctrl+Shift+]')),
      cmd('Task List', 'task-list', acc('Cmd+Alt+X', 'Ctrl+Shift+X')),
      { type: 'separator' },
      {
        label: 'Callout',
        submenu: [
          cmd('Note', 'callout-note'),
          cmd('Tip', 'callout-tip'),
          cmd('Important', 'callout-important'),
          cmd('Warning', 'callout-warning'),
          cmd('Caution', 'callout-caution')
        ]
      },
      {
        label: 'Diagram',
        submenu: [
          cmd('Flowchart (Mermaid)', 'diagram-flowchart'),
          cmd('Sequence Diagram (Mermaid)', 'diagram-sequence'),
          cmd('Class Diagram (Mermaid)', 'diagram-class'),
          cmd('State Diagram (Mermaid)', 'diagram-state'),
          cmd('Gantt Chart (Mermaid)', 'diagram-gantt'),
          cmd('Pie Chart (Mermaid)', 'diagram-pie'),
          cmd('Mind Map (Mermaid)', 'diagram-mindmap'),
          cmd('Graphviz (DOT)', 'diagram-graphviz')
        ]
      },
      cmd('Link Reference / Footnote', 'footnote', acc('Cmd+Alt+R', 'Ctrl+Alt+R')),
      cmd('Horizontal Line', 'hr'),
      cmd('Table of Contents', 'toc'),
      cmd('YAML Front Matter', 'front-matter')
    ]
  })

  template.push({
    label: 'Format',
    submenu: [
      cmd('Strong', 'bold', 'CmdOrCtrl+B'),
      cmd('Emphasis', 'italic', 'CmdOrCtrl+I'),
      cmd('Underline', 'underline', 'CmdOrCtrl+U'),
      cmd('Code', 'inline-code', acc('Ctrl+`', 'Ctrl+Shift+`')),
      cmd('Strikethrough', 'strike', acc('Ctrl+Shift+`', 'Alt+Shift+5')),
      cmd('Highlight', 'highlight', 'CmdOrCtrl+Shift+H'),
      cmd('Superscript', 'superscript'),
      cmd('Subscript', 'subscript'),
      cmd('Inline Math', 'inline-math', 'Ctrl+M'),
      { type: 'separator' },
      cmd('Hyperlink', 'link', 'CmdOrCtrl+K'),
      cmd('Image…', 'image-local', acc('Ctrl+Cmd+I', 'Ctrl+Shift+I')),
      { type: 'separator' },
      cmd('Clear Format', 'clear-format', 'CmdOrCtrl+\\')
    ]
  })

  template.push({
    label: 'View',
    submenu: [
      check('toggle-source', 'Source Code Mode', 'CmdOrCtrl+/', view.sourceMode),
      { type: 'separator' },
      check('toggle-sidebar', 'Sidebar', 'CmdOrCtrl+Shift+L', view.sidebar),
      cmd('Outline', 'show-outline', acc('Ctrl+Cmd+1', 'Ctrl+Shift+1')),
      cmd('Files', 'show-files', acc('Ctrl+Cmd+3', 'Ctrl+Shift+3')),
      { type: 'separator' },
      check('toggle-focus', 'Focus Mode', 'F8', view.focusMode),
      check('toggle-typewriter', 'Typewriter Mode', 'F9', view.typewriterMode),
      { type: 'separator' },
      check('toggle-statusbar', 'Status Bar', undefined, view.statusBar),
      { type: 'separator' },
      cmd('Actual Size', 'zoom-reset', 'CmdOrCtrl+Shift+9'),
      cmd('Zoom In', 'zoom-in', 'CmdOrCtrl+Shift+='),
      cmd('Zoom Out', 'zoom-out', 'CmdOrCtrl+Shift+-'),
      { type: 'separator' },
      { role: 'togglefullscreen', accelerator: acc('Ctrl+Cmd+F', 'F11') },
      { type: 'separator' },
      { role: 'toggleDevTools', accelerator: acc('Alt+Cmd+I', 'F12') },
      ...(app.isPackaged ? [] : [{ role: 'forceReload' as const }])
    ]
  })

  template.push({
    label: 'Themes',
    submenu: [
      ...themeItems,
      { type: 'separator' },
      { label: 'Open Theme Folder…', click: () => void openThemesFolder() }
    ]
  })

  template.push({
    role: 'window',
    submenu: isMac
      ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
      : [{ role: 'minimize' }, { role: 'close' }]
  })

  template.push({
    role: 'help',
    submenu: [
      { label: 'Markdown Reference', click: () => void openMarkdownReference() },
      { label: 'Keyboard Shortcuts', click: () => void openMarkdownReference() },
      { type: 'separator' },
      { label: 'Mermaid Documentation', click: () => void shell.openExternal('https://mermaid.js.org/intro/') },
      { label: 'KaTeX Supported Functions', click: () => void shell.openExternal('https://katex.org/docs/supported.html') },
      ...(isMac ? [] : [{ type: 'separator' as const }, { role: 'about' as const, label: 'About Mypora' }])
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
}

export function syncThemeChecks(themeId: string): void {
  const menu = Menu.getApplicationMenu()
  const item = menu?.getMenuItemById(`theme:${themeId}`)
  if (item) item.checked = true
}
