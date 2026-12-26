import type { Language, LanguageSetting } from './i18n'

export type Platform = 'darwin' | 'win32' | 'linux'

/** Whether PlantUML diagrams may be sent to the rendering server: ask first, always, or never. */
export type RemoteConsent = 'ask' | 'allow' | 'deny'

export interface Settings {
  /** Interface language; `auto` follows the system. */
  language: LanguageSetting
  theme: string
  fontSize: number
  lineWidth: number
  editorFont: string
  codeFont: string
  spellcheck: boolean
  autoSave: boolean
  showStatusBar: boolean
  showToolbar: boolean
  sidebarVisible: boolean
  sidebarTab: 'files' | 'outline'
  sidebarWidth: number
  focusMode: boolean
  typewriterMode: boolean
  autoPairBrackets: boolean
  autoPairMarkdown: boolean
  /** Where pasted/dropped images go. Supports ${filename} placeholder. Relative to the document folder unless absolute. */
  imageFolder: string
  pasteRichTextAsMarkdown: boolean
  plantumlServer: string
  plantumlConsent: RemoteConsent
  pdfPageSize: 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5'
  showHiddenFiles: boolean
  showAllFiles: boolean
  lastFolder: string | null
  /** The welcome document was opened on first launch. */
  welcomeShown: boolean
  windowBounds: { x?: number; y?: number; width: number; height: number } | null
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'auto',
  theme: 'github',
  fontSize: 16,
  lineWidth: 860,
  editorFont: '',
  codeFont: '',
  spellcheck: true,
  autoSave: false,
  showStatusBar: true,
  showToolbar: true,
  sidebarVisible: false,
  sidebarTab: 'files',
  sidebarWidth: 260,
  focusMode: false,
  typewriterMode: false,
  autoPairBrackets: true,
  autoPairMarkdown: false,
  imageFolder: './assets',
  pasteRichTextAsMarkdown: true,
  plantumlServer: 'https://www.plantuml.com/plantuml',
  plantumlConsent: 'ask',
  pdfPageSize: 'A4',
  showHiddenFiles: false,
  showAllFiles: false,
  lastFolder: null,
  welcomeShown: false,
  windowBounds: null
}

export interface ThemeInfo {
  id: string
  name: string
  dark: boolean
  builtin: boolean
}

export interface InitialPayload {
  windowId: number
  platform: Platform
  appVersion: string
  isDev: boolean
  /** The language used when the setting is `auto`. */
  systemLanguage: Language
  settings: Settings
  file: OpenedFile | null
  untitled: UntitledDocument | null
  folder: string | null
  customThemes: ThemeInfo[]
  recent: string[]
}

export type TextEncoding = 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be'
export type LineEnding = '\n' | '\r\n'

export interface OpenedFile {
  path: string
  content: string
  mtimeMs: number
  encoding: TextEncoding
  eol: LineEnding
}

export interface UntitledDocument {
  title: string
  content: string
}

export interface DirEntry {
  name: string
  path: string
  isDirectory: boolean
  isMarkdown: boolean
}

export interface SaveRequest {
  path: string | null
  content: string
  saveAs?: boolean
  suggestedName?: string
  encoding?: TextEncoding
  eol?: LineEnding
}

export interface SaveResult {
  path: string
  mtimeMs: number
}

export interface DocState {
  path: string | null
  dirty: boolean
  empty: boolean
  title: string
}

export interface ViewState {
  sourceMode: boolean
  sidebar: boolean
  focusMode: boolean
  typewriterMode: boolean
  statusBar: boolean
  toolbar: boolean
}

export interface SaveImageRequest {
  docPath: string | null
  fileName: string
  data?: ArrayBuffer
  sourcePath?: string
}

export interface MessageBoxOptions {
  type?: 'none' | 'info' | 'error' | 'question' | 'warning'
  message: string
  detail?: string
  buttons?: string[]
  defaultId?: number
  cancelId?: number
}

export interface ExportRequest {
  html: string
  format: 'html' | 'pdf'
  docPath: string | null
  title: string
}

export interface ClipboardData {
  text: string
  html: string
}

/** Menu / context-menu command identifiers sent from main to renderer. */
export type MenuCommand =
  | 'new-file'
  | 'save'
  | 'save-as'
  | 'export-html'
  | 'export-pdf'
  | 'print'
  | 'select-all'
  | 'paste-plain'
  | 'copy-markdown'
  | 'copy-html'
  | 'select-line'
  | 'select-word'
  | 'find'
  | 'find-next'
  | 'find-prev'
  | 'replace'
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'heading-4'
  | 'heading-5'
  | 'heading-6'
  | 'paragraph'
  | 'heading-up'
  | 'heading-down'
  | 'insert-table'
  | 'table-row-above'
  | 'table-row-below'
  | 'table-col-left'
  | 'table-col-right'
  | 'table-delete-row'
  | 'table-delete-col'
  | 'table-align-left'
  | 'table-align-center'
  | 'table-align-right'
  | 'table-format'
  | 'table-delete'
  | 'code-block'
  | 'math-block'
  | 'quote'
  | 'ordered-list'
  | 'bullet-list'
  | 'task-list'
  | 'hr'
  | 'footnote'
  | 'toc'
  | 'front-matter'
  | 'callout-note'
  | 'callout-tip'
  | 'callout-important'
  | 'callout-warning'
  | 'callout-caution'
  | 'diagram-flowchart'
  | 'diagram-sequence'
  | 'diagram-gantt'
  | 'diagram-class'
  | 'diagram-state'
  | 'diagram-pie'
  | 'diagram-mindmap'
  | 'diagram-graphviz'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'inline-code'
  | 'strike'
  | 'highlight'
  | 'superscript'
  | 'subscript'
  | 'inline-math'
  | 'link'
  | 'image'
  | 'image-local'
  | 'clear-format'
  | 'toggle-source'
  | 'toggle-sidebar'
  | 'show-outline'
  | 'show-files'
  | 'toggle-focus'
  | 'toggle-typewriter'
  | 'toggle-statusbar'
  | 'toggle-toolbar'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'preferences'
  | 'open-folder-in-sidebar'
  | 'reload-from-disk'
  | 'rename-file'
  | 'reveal-file'

export interface MenuCommandMessage {
  command: MenuCommand
  arg?: string
}

/** The API exposed on window.mypora by the preload script. */
export interface MyporaAPI {
  init(): Promise<InitialPayload>
  readFile(path: string): Promise<OpenedFile>
  saveFile(req: SaveRequest): Promise<SaveResult | null>
  reportState(state: DocState): void
  reportViewState(state: ViewState): void
  openFileDialog(): Promise<void>
  openPath(path: string, options?: { newWindow?: boolean }): Promise<'opened' | 'focused' | 'here' | 'error'>
  openFolderDialog(): Promise<string | null>
  listDir(path: string): Promise<DirEntry[]>
  watchFolder(path: string | null): Promise<void>
  createFile(dir: string, name: string): Promise<string>
  createFolder(dir: string, name: string): Promise<string>
  renamePath(path: string, newName: string): Promise<string>
  trashPath(path: string): Promise<void>
  revealPath(path: string): Promise<void>
  saveImage(req: SaveImageRequest): Promise<{ markdownPath: string; absolutePath: string }>
  pickImages(): Promise<string[]>
  showMessageBox(options: MessageBoxOptions): Promise<number>
  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  listCustomThemes(): Promise<ThemeInfo[]>
  readCustomTheme(id: string): Promise<string>
  openThemesFolder(): Promise<void>
  exportDocument(req: ExportRequest): Promise<string | null>
  print(html: string): Promise<void>
  openExternal(url: string): Promise<void>
  readClipboard(): Promise<ClipboardData>
  writeClipboard(data: Partial<ClipboardData>): Promise<void>
  setZoom(delta: number | null): Promise<number>
  openMarkdownReference(): Promise<void>
  getPathForFile(file: File): string
  onMenuCommand(cb: (msg: MenuCommandMessage) => void): () => void
  onLoadFile(cb: (file: OpenedFile) => void): () => void
  onLoadUntitled(cb: (doc: UntitledDocument) => void): () => void
  onExternalChange(cb: (file: OpenedFile | null, path: string) => void): () => void
  onFolderChanged(cb: (dir: string) => void): () => void
  onSettingsChanged(cb: (settings: Settings) => void): () => void
  onThemesChanged(cb: (themes: ThemeInfo[]) => void): () => void
  onSetFolder(cb: (folder: string) => void): () => void
  onRequestSave(cb: (requestId: string) => void): () => void
  respondSave(requestId: string, ok: boolean): void
}

export const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkdn', 'mkd', 'mdwn', 'mdtxt', 'mdtext', 'txt', 'text', 'rmd', 'qmd']

export function isMarkdownPath(p: string): boolean {
  const m = /\.([^./\\]+)$/.exec(p)
  return !!m && MARKDOWN_EXTENSIONS.includes(m[1].toLowerCase())
}

export const BUILTIN_THEMES: ThemeInfo[] = [
  { id: 'github', name: 'GitHub', dark: false, builtin: true },
  { id: 'paper', name: 'Paper', dark: false, builtin: true },
  { id: 'academic', name: 'Academic', dark: false, builtin: true },
  { id: 'night', name: 'Night', dark: true, builtin: true },
  { id: 'nord', name: 'Nord', dark: true, builtin: true }
]

export const LOCAL_FILE_SCHEME = 'mypora-file'
export const APP_SCHEME = 'app'
export const APP_HOST = 'mypora'
