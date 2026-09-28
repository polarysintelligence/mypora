import { EditorState, RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { leafBlockAt, lineInfo } from './keymap'

/*
 * Focus mode (dims everything except the block being edited) and typewriter mode (keeps the line being
 * edited vertically centred).
 */

const activeLine = Decoration.line({ class: 'mp-focus-active' })

function activeRange(state: EditorState): { from: number; to: number } {
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  const leaf = leafBlockAt(state, head, lineInfo(state, line))
  if (!leaf) return { from: line.from, to: line.to }
  return { from: Math.min(leaf.from, line.from), to: Math.max(Math.min(leaf.to, state.doc.length), line.to) }
}

function focusDecorations(state: EditorState): DecorationSet {
  const { from, to } = activeRange(state)
  const b = new RangeSetBuilder<Decoration>()
  const doc = state.doc
  for (let pos = from; pos <= to; ) {
    const line = doc.lineAt(pos)
    b.add(line.from, line.from, activeLine)
    if (line.to >= to || line.number === doc.lines) break
    pos = line.to + 1
  }
  return b.finish()
}

const focusPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = focusDecorations(view.state)
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.selectionSet) this.decorations = focusDecorations(u.state)
    }
  },
  { decorations: (p) => p.decorations }
)

export function focusMode(): Extension {
  return [focusPlugin, EditorView.editorAttributes.of({ class: 'mp-focus' })]
}

const typewriterScroll = EditorState.transactionExtender.of((tr) => {
  if (!tr.selection && !tr.docChanged) return null
  const keyboard =
    tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('undo') || tr.isUserEvent('redo') || (tr.isUserEvent('select') && !tr.isUserEvent('select.pointer'))
  if (!keyboard) return null
  return { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) }
})

export function typewriterMode(): Extension {
  return [typewriterScroll, EditorView.editorAttributes.of({ class: 'mp-typewriter' })]
}
