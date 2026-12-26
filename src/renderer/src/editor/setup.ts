import { t } from '@shared/i18n'
import { Compartment, EditorState, Prec, type Extension, type Text } from '@codemirror/state'
import { EditorView, drawSelection, dropCursor, keymap, placeholder, rectangularSelection, type KeyBinding, type ViewUpdate } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { indentUnit, syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { search, searchKeymap } from '@codemirror/search'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { classHighlighter, tagHighlighter, tags } from '@lezer/highlight'
import type { MenuCommand } from '@shared/types'
import { myporaMarkdownExtensions } from './markdownExt'
import { livePreview, livePreviewBase, setDocContext, type DocContext } from './livePreview'
import { livePreviewKeymap, sourceKeymap } from './keymap'
import { clipboard } from './paste'
import { focusMode, typewriterMode } from './modes'
import { runEditorCommand } from './commands'

export interface EditorConfig {
  sourceMode: boolean
  spellcheck: boolean
  autoPairBrackets: boolean
  autoPairMarkdown: boolean
  focusMode: boolean
  typewriterMode: boolean
}

export interface EditorCallbacks {
  onUpdate?(update: ViewUpdate): void
}

/** CodeMirror bindings whose keys belong to menu commands (the menu handles them, in both modes). */
const MENU_KEYS = new Set([
  'Mod-a',
  'Mod-i',
  'Mod-/',
  'Ctrl-m',
  'Shift-Alt-m',
  'Mod-Alt-\\',
  'Mod-[',
  'Mod-]',
  'Mod-d',
  'Mod-Shift-l',
  'Shift-Mod-l',
  'Mod-f',
  'Mod-g',
  'Shift-Mod-g',
  'Mod-Shift-g',
  'F3',
  'Shift-F3'
])

function withoutMenuKeys(bindings: readonly KeyBinding[]): KeyBinding[] {
  const out: KeyBinding[] = []
  for (const b of bindings) {
    const copy: KeyBinding = { ...b }
    for (const field of ['key', 'mac', 'win', 'linux'] as const) if (copy[field] && MENU_KEYS.has(copy[field]!)) delete copy[field]
    if (copy.key || copy.mac || copy.win || copy.linux) out.push(copy)
  }
  return out
}

const baseKeymap = keymap.of(withoutMenuKeys([...defaultKeymap, ...historyKeymap, ...searchKeymap]))

/** Token classes classHighlighter doesn't emit (used by source mode styling). */
const extraHighlighter = tagHighlighter([
  { tag: tags.monospace, class: 'tok-monospace' },
  { tag: tags.quote, class: 'tok-quote' },
  { tag: tags.strikethrough, class: 'tok-strikethrough' }
])

function modeExtension(source: boolean): Extension {
  return source ? [sourceKeymap(), EditorView.editorAttributes.of({ class: 'mp-source' })] : [livePreview(), livePreviewKeymap()]
}

function spellExtension(on: boolean): Extension {
  return EditorView.contentAttributes.of({ spellcheck: on ? 'true' : 'false', autocorrect: 'off', autocapitalize: 'off', 'aria-label': t('Document') })
}

/** With Markdown auto-pairing, `*`, `_` and `` ` `` only pair mid-line after whitespace/punctuation (not for list markers or fences). */
const markdownPairGuard = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to || (text !== '*' && text !== '_' && text !== '`')) return false
  const line = view.state.doc.lineAt(from)
  const before = view.state.sliceDoc(line.from, from)
  const prev = before.slice(-1)
  const plain = !/[^\s>]/.test(before) || /^\s*(?:[-*+]|\d+[.)])\s*$/.test(before.replace(/^[\s>]*/, '')) || /[\p{L}\p{N}]/u.test(prev) || prev === text
  if (!plain) return false
  view.dispatch({ changes: { from, insert: text }, selection: { anchor: from + 1 }, userEvent: 'input.type' })
  return true
})

const SEARCH_PHRASES = [
  'Find',
  'Replace',
  'next',
  'previous',
  'all',
  'match case',
  'regexp',
  'by word',
  'replace',
  'replace all',
  'close',
  'current match',
  'on line',
  'replaced match on line $',
  'replaced $ matches'
]

function languageExtension(): Extension {
  return [placeholder(t('Start writing…')), EditorState.phrases.of(Object.fromEntries(SEARCH_PHRASES.map((p) => [p, t(p)])))]
}

function pairsExtension(brackets: boolean, md: boolean): Extension {
  if (!brackets && !md) return []
  const chars = [...(brackets ? ['(', '[', '{', '"'] : []), ...(md ? ['`', '*', '_'] : [])]
  return [
    markdownLanguage.data.of({ closeBrackets: { brackets: chars, before: ')]}:;>.,!?*_`~' } }),
    closeBrackets(),
    keymap.of(closeBracketsKeymap),
    md ? Prec.highest(markdownPairGuard) : []
  ]
}

/** The Mypora editor: a CodeMirror view configured for seamless live preview (or source mode). */
export class MyporaEditor {
  readonly view: EditorView
  private config: EditorConfig
  private context: DocContext
  private readonly mode = new Compartment()
  private readonly spell = new Compartment()
  private readonly pairs = new Compartment()
  private readonly focus = new Compartment()
  private readonly typewriter = new Compartment()
  private readonly language = new Compartment()

  constructor(
    parent: HTMLElement,
    doc: string,
    config: EditorConfig,
    context: DocContext,
    private readonly callbacks: EditorCallbacks = {}
  ) {
    this.config = { ...config }
    this.context = context
    this.view = new EditorView({ parent, state: this.createState(doc) })
  }

  private extensions(): Extension {
    const c = this.config
    return [
      history(),
      drawSelection(),
      dropCursor(),
      rectangularSelection(),
      EditorState.allowMultipleSelections.of(true),
      EditorView.lineWrapping,
      EditorState.tabSize.of(4),
      indentUnit.of('    '),
      markdown({
        base: markdownLanguage,
        codeLanguages: languages,
        extensions: myporaMarkdownExtensions,
        addKeymap: false,
        completeHTMLTags: false,
        pasteURLAsLink: false
      }),
      syntaxHighlighting(classHighlighter),
      syntaxHighlighting(extraHighlighter),
      this.language.of(languageExtension()),
      search({ top: true }),
      livePreviewBase(),
      clipboard(),
      this.mode.of(modeExtension(c.sourceMode)),
      this.spell.of(spellExtension(c.spellcheck)),
      this.pairs.of(pairsExtension(c.autoPairBrackets, c.autoPairMarkdown)),
      this.focus.of(c.focusMode ? focusMode() : []),
      this.typewriter.of(c.typewriterMode ? typewriterMode() : []),
      baseKeymap,
      EditorView.updateListener.of((u) => this.callbacks.onUpdate?.(u))
    ]
  }

  private createState(doc: string): EditorState {
    const state = EditorState.create({ doc, extensions: this.extensions() })
    return state.update({ effects: setDocContext.of(this.context) }).state
  }

  get state(): EditorState {
    return this.view.state
  }

  get doc(): Text {
    return this.view.state.doc
  }

  getText(): string {
    return this.view.state.doc.toString()
  }

  /** Loads a new document (clears undo history and scrolls to the top). */
  setDocument(text: string, context: DocContext): void {
    this.context = context
    this.view.setState(this.createState(text))
    this.view.scrollDOM.scrollTop = 0
  }

  /** Puts the cursor on the first empty line, so a guide opens fully formatted (no syntax shown around the cursor). */
  startAtBlankLine(): void {
    const { doc } = this.view.state
    for (let i = 2; i <= Math.min(doc.lines, 50); i++) {
      const line = doc.line(i)
      if (line.length) continue
      this.view.dispatch({ selection: { anchor: line.from } })
      return
    }
  }

  /** Replaces the text in place, keeping the cursor and scroll position where possible (external changes). */
  replaceText(text: string): void {
    const cur = this.view.state.doc.toString()
    if (cur === text) return
    let start = 0
    const max = Math.min(cur.length, text.length)
    while (start < max && cur.charCodeAt(start) === text.charCodeAt(start)) start++
    let endCur = cur.length
    let endNew = text.length
    while (endCur > start && endNew > start && cur.charCodeAt(endCur - 1) === text.charCodeAt(endNew - 1)) {
      endCur--
      endNew--
    }
    this.view.dispatch({ changes: { from: start, to: endCur, insert: text.slice(start, endNew) }, userEvent: 'reload' })
  }

  setContext(context: DocContext): void {
    const prev = this.context
    this.context = context
    if (prev.docPath === context.docPath && prev.dark === context.dark && prev.plantumlServer === context.plantumlServer && prev.remote === context.remote) return
    this.view.dispatch({ effects: setDocContext.of(context) })
  }

  get sourceMode(): boolean {
    return this.config.sourceMode
  }

  setSourceMode(on: boolean): void {
    if (on === this.config.sourceMode) return
    this.config.sourceMode = on
    const view = this.view
    const head = view.state.selection.main.head
    const box = view.scrollDOM.getBoundingClientRect()
    const caret = view.coordsAtPos(head)
    // Keep the caret at the same height on screen, or (when it's scrolled away) the reading position.
    const scroll =
      caret && caret.top >= box.top && caret.bottom <= box.bottom
        ? EditorView.scrollIntoView(head, { y: 'start', yMargin: caret.top - box.top })
        : view.scrollSnapshot()
    view.dispatch({ effects: [this.mode.reconfigure(modeExtension(on)), scroll] })
  }

  update(config: Partial<EditorConfig>): void {
    const next = { ...this.config, ...config }
    const prev = this.config
    this.config = next
    const effects = []
    if (next.sourceMode !== prev.sourceMode) effects.push(this.mode.reconfigure(modeExtension(next.sourceMode)))
    if (next.spellcheck !== prev.spellcheck) effects.push(this.spell.reconfigure(spellExtension(next.spellcheck)))
    if (next.autoPairBrackets !== prev.autoPairBrackets || next.autoPairMarkdown !== prev.autoPairMarkdown) {
      effects.push(this.pairs.reconfigure(pairsExtension(next.autoPairBrackets, next.autoPairMarkdown)))
    }
    if (next.focusMode !== prev.focusMode) effects.push(this.focus.reconfigure(next.focusMode ? focusMode() : []))
    if (next.typewriterMode !== prev.typewriterMode) {
      effects.push(this.typewriter.reconfigure(next.typewriterMode ? typewriterMode() : []))
      if (next.typewriterMode) effects.push(EditorView.scrollIntoView(this.view.state.selection.main.head, { y: 'center' }))
    }
    if (effects.length) this.view.dispatch({ effects })
  }

  /** Redraws everything after the interface language changed (text, undo history and cursor stay). */
  relocalize(): void {
    this.view.dispatch({ effects: [this.language.reconfigure(languageExtension()), this.spell.reconfigure(spellExtension(this.config.spellcheck))] })
    const scroll = this.view.scrollSnapshot()
    this.view.setState(this.view.state)
    this.view.dispatch({ effects: scroll })
  }

  runCommand(command: MenuCommand): boolean {
    return runEditorCommand(this.view, command)
  }

  focusEditor(): void {
    this.view.focus()
  }

  /** Scrolls to a document position and puts the cursor there. */
  jumpTo(pos: number): void {
    const at = Math.max(0, Math.min(pos, this.view.state.doc.length))
    this.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 80 }), userEvent: 'select.jump' })
    this.view.focus()
  }

  destroy(): void {
    this.view.destroy()
  }
}
