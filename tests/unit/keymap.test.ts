import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { myporaMarkdownExtensions } from '../../src/renderer/src/editor/markdownExt'
import { computeBackspace, computeDelete, computeEnter, listIndentChanges, type Edit } from '../../src/renderer/src/editor/keymap'

const CURSOR = '‸'

function stateOf(src: string): { state: EditorState; pos: number } {
  const pos = src.indexOf(CURSOR)
  const doc = src.slice(0, pos) + src.slice(pos + 1)
  let state = EditorState.create({
    doc,
    selection: { anchor: pos },
    extensions: [markdown({ base: markdownLanguage, extensions: myporaMarkdownExtensions })]
  })
  ensureSyntaxTree(state, doc.length, 5000)
  state = state.update({}).state
  return { state, pos }
}

function apply(src: string, fn: (state: EditorState, pos: number) => Edit | null): string {
  const { state, pos } = stateOf(src)
  const edit = fn(state, pos)
  if (!edit) return 'default'
  const set = state.changes(edit.changes)
  const cursor = edit.map !== undefined ? set.mapPos(edit.map, 1) : (edit.cursor ?? set.mapPos(pos, 1))
  const out = set.apply(state.doc).toString()
  return out.slice(0, cursor) + CURSOR + out.slice(cursor)
}

const enter = (src: string): string => apply(src, computeEnter)
const backspace = (src: string): string => apply(src, computeBackspace)
const del = (src: string): string => apply(src, computeDelete)

function tab(src: string, forward = true): string {
  const { state, pos } = stateOf(src)
  const changes = listIndentChanges(state, forward)
  if (!changes) return 'default'
  const set = state.changes(changes.sort((a, b) => a.from - b.from || (a.to ?? a.from) - (b.to ?? b.from)))
  const cursor = set.mapPos(pos, 1)
  const out = set.apply(state.doc).toString()
  return out.slice(0, cursor) + CURSOR + out.slice(cursor)
}

describe('Enter', () => {
  it('splits a paragraph into two', () => {
    expect(enter('Hello‸ world')).toBe('Hello\n\n‸world')
    expect(enter('Hello‸')).toBe('Hello\n\n‸')
  })
  it('pushes a paragraph down from its start', () => {
    expect(enter('a\n\n‸b')).toBe('a\n\n\n‸b')
  })
  it('continues lists', () => {
    expect(enter('- a‸')).toBe('- a\n- ‸')
    expect(enter('- ab‸cd')).toBe('- ab\n- ‸cd')
    expect(enter('* a‸')).toBe('* a\n* ‸')
    expect(enter('- [x] a‸')).toBe('- [x] a\n- [ ] ‸')
    expect(enter('- a\n\n- b‸')).toBe('- a\n\n- b\n\n- ‸')
  })
  it('renumbers ordered lists', () => {
    expect(enter('1. a‸\n2. b')).toBe('1. a\n2. ‸\n3. b')
    expect(enter('1. a‸\n1. b')).toBe('1. a\n1. ‸\n1. b')
  })
  it('inserts an item above from the start of the text', () => {
    expect(enter('- ‸a')).toBe('- \n- ‸a')
  })
  it('exits or outdents empty items', () => {
    expect(enter('- a\n- ‸')).toBe('- a\n\n‸')
    expect(enter('- a\n  - b\n  - ‸')).toBe('- a\n  - b\n- ‸')
    expect(enter('1. a\n   1. b\n   2. ‸\n2. c')).toBe('1. a\n   1. b\n2. ‸\n3. c')
  })
  it('continues and exits quotes', () => {
    expect(enter('> a‸')).toBe('> a\n>\n> ‸')
    expect(enter('> a\n>\n> ‸')).toBe('> a\n\n‸')
  })
  it('continues list items inside quotes', () => {
    expect(enter('> - a‸')).toBe('> - a\n> - ‸')
  })
  it('handles headings', () => {
    expect(enter('# Title‸')).toBe('# Title\n\n‸')
    expect(enter('# ‸Title')).toBe('\n# ‸Title')
    expect(enter('# ‸')).toBe('‸')
  })
  it('auto-closes fences', () => {
    expect(enter('```js‸')).toBe('```js\n‸\n```')
    expect(enter('$$‸')).toBe('$$\n‸\n$$')
  })
  it('adds lines inside code and leaves after the closing fence', () => {
    expect(enter('```\nfoo‸\n```')).toBe('```\nfoo\n‸\n```')
    expect(enter('```\n  foo‸\n```')).toBe('```\n  foo\n  ‸\n```')
    expect(enter('```\nfoo\n```‸')).toBe('```\nfoo\n```\n\n‸')
  })
})

describe('Backspace', () => {
  it('removes list markup', () => {
    expect(backspace('- ‸a')).toBe('‸a')
    expect(backspace('- a\n- ‸b')).toBe('- a\n  ‸b')
    expect(backspace('- [ ] ‸a')).toBe('- ‸a')
    expect(backspace('1. a\n2. ‸b\n3. c')).toBe('1. a\n   ‸b\n2. c')
  })
  it('leaves a quote from its first line', () => {
    expect(backspace('> ‸a')).toBe('‸a')
  })
  it('turns headings into paragraphs', () => {
    expect(backspace('# ‸Title')).toBe('‸Title')
    expect(backspace('‸# Title')).toBe('‸Title')
    expect(backspace('## T‸itle')).toBe('default')
  })
  it('removes blank lines, then joins', () => {
    expect(backspace('a\n\n‸b')).toBe('a\n‸b')
    expect(backspace('a\n‸')).toBe('a‸')
    expect(backspace('a\n‸b')).toBe('a‸b')
    expect(backspace('> a\n> ‸b')).toBe('> a‸b')
  })
  it('does not merge text into fences', () => {
    expect(backspace('```\n‸code\n```')).toBe('```\n‸code\n```')
    expect(backspace('```\ncode\n‸```')).toBe('```\ncode‸\n```')
    expect(backspace('```\n‸\n```')).toBe('‸')
    expect(backspace('a\n‸```\ncode\n```')).toBe('a‸\n```\ncode\n```')
  })
  it('keeps the blank line that separates a table from text', () => {
    expect(backspace('| a |\n| - |\n| 1 |\n\n‸text')).toBe('| a |\n| - |\n| 1 |\n‸\ntext')
  })
  it('defers to the default mid-line', () => {
    expect(backspace('ab‸c')).toBe('default')
  })
})

describe('Delete', () => {
  it('joins lines, dropping markup', () => {
    expect(del('a‸\nb')).toBe('a‸b')
    expect(del('- a‸\n- b')).toBe('- a‸b')
    expect(del('a‸\n# b')).toBe('a‸b')
  })
  it('removes a following blank line', () => {
    expect(del('a‸\n\nb')).toBe('a‸\nb')
  })
  it('does not join into fences', () => {
    expect(del('```js‸\ncode\n```')).toBe('```js\n‸code\n```')
    expect(del('```\ncode‸\n```')).toBe('```\ncode‸\n```')
  })
})

describe('Tab in lists', () => {
  it('indents under the previous item', () => {
    expect(tab('- a\n- ‸b')).toBe('- a\n  - ‸b')
    expect(tab('1. a\n2. ‸b\n3. c')).toBe('1. a\n   1. ‸b\n2. c')
    expect(tab('- a\n  - x\n- ‸b')).toBe('- a\n  - x\n  - ‸b')
  })
  it('does nothing for the first item', () => {
    expect(tab('- ‸a\n- b')).toBe('- ‸a\n- b')
  })
  it('moves continuation lines along', () => {
    expect(tab('- a\n- ‸b\n  more')).toBe('- a\n  - ‸b\n    more')
  })
  it('outdents', () => {
    expect(tab('- a\n  - ‸b', false)).toBe('- a\n- ‸b')
    expect(tab('1. a\n   1. ‸b\n2. c', false)).toBe('1. a\n2. ‸b\n3. c')
    expect(tab('- a\n  - ‸b\n  - c', false)).toBe('- a\n- ‸b\n  - c')
  })
  it('is not a list command outside lists', () => {
    expect(tab('‸text')).toBe('default')
  })
})
