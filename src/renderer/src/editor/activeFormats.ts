import type { EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import type { MenuCommand } from '@shared/types'

const NODE_COMMANDS: Record<string, MenuCommand> = {
  StrongEmphasis: 'bold',
  Emphasis: 'italic',
  Highlight: 'highlight',
  Strikethrough: 'strike',
  Link: 'link',
  Blockquote: 'quote',
  SetextHeading1: 'heading-1',
  SetextHeading2: 'heading-2'
}

/** The formatting commands already in effect at the cursor (shown as pressed in the format bar). */
export function activeFormats(state: EditorState): Set<MenuCommand> {
  const out = new Set<MenuCommand>()
  const { from, to, head, empty } = state.selection.main
  const tree = syntaxTree(state)
  let list: MenuCommand | null = null
  for (const side of [-1, 1] as const) {
    for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(empty ? head : from, side); n; n = n.parent) {
      if (n.from > from || n.to < to) continue
      const command = NODE_COMMANDS[n.name]
      if (command) out.add(command)
      const atx = /^ATXHeading([1-6])$/.exec(n.name)
      if (atx) out.add(`heading-${atx[1]}` as MenuCommand)
      if (!list && n.name === 'ListItem') {
        const task = n.getChild('Task') !== null
        list = task ? 'task-list' : n.parent?.name === 'OrderedList' ? 'ordered-list' : 'bullet-list'
      }
    }
  }
  if (list) out.add(list)
  const line = state.doc.lineAt(from)
  if (to <= line.to) {
    // Underline is `<u>…</u>`, which has no node of its own.
    const before = line.text.slice(0, from - line.from)
    if (before.lastIndexOf('<u>') > before.lastIndexOf('</u>') && line.text.indexOf('</u>', to - line.from) >= 0) out.add('underline')
  }
  return out
}
