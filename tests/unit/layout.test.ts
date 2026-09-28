import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { myporaMarkdownExtensions } from '../../src/renderer/src/editor/markdownExt'
import { lineLayout } from '../../src/renderer/src/editor/livePreview/layout'

function layoutOf(doc: string, lineNo = 1): ReturnType<typeof lineLayout> {
  let state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage, extensions: myporaMarkdownExtensions })] })
  ensureSyntaxTree(state, doc.length, 5000)
  state = state.update({}).state
  return lineLayout(state, state.doc.line(lineNo))
}

describe('lineLayout', () => {
  it('handles containers opened on the same line', () => {
    expect(layoutOf('> > a')).toMatchObject({ prefixEnd: 4, quoteDepth: 2 })
    expect(layoutOf('> - a')).toMatchObject({ prefixEnd: 4, quoteDepth: 1, listDepth: 1, marker: { kind: 'bullet' } })
    expect(layoutOf('- - a')).toMatchObject({ prefixEnd: 4, listDepth: 2, marker: { levels: 2 } })
    expect(layoutOf('- > a')).toMatchObject({ prefixEnd: 4, quoteDepth: 1, listDepth: 1 })
  })
  it('finds continuation and blank lines', () => {
    expect(layoutOf('- a\n  b', 2)).toMatchObject({ prefixEnd: 6, listDepth: 1, marker: null, lazy: false })
    expect(layoutOf('> a\n>\n> b', 2)).toMatchObject({ prefixEnd: 5, quoteDepth: 1 })
    expect(layoutOf('> a\nb', 2)).toMatchObject({ lazy: true })
    expect(layoutOf('- a\n\nb', 2)).toBeNull()
  })
  it('detects tasks', () => {
    expect(layoutOf('- [x] done')).toMatchObject({ prefixEnd: 6, marker: { kind: 'task', checked: true, taskFrom: 2 } })
  })
  it('extends quote and callout backgrounds through the margin of nested lists', () => {
    expect(layoutOf('> a', 1)).toMatchObject({ innerQuote: true, bars: [], bgFrom: -1, callout: null })
    expect(layoutOf('> - a')).toMatchObject({ innerQuote: false, bars: [0], bgFrom: 0, calloutBar: -1, callout: null })
    const note = '> [!NOTE]\n> text\n> - item\n>\n> > plain'
    expect(layoutOf(note, 2)).toMatchObject({ innerQuote: true, callout: 'note', calloutBody: true, bars: [], bgFrom: -1 })
    expect(layoutOf(note, 3)).toMatchObject({ innerQuote: false, callout: 'note', calloutBody: true, calloutBar: 0, bgFrom: 0 })
    // A plain quote inside a callout: the callout's bar and background are drawn in the margin.
    expect(layoutOf(note, 5)).toMatchObject({ innerQuote: true, callout: 'note', calloutBody: false, calloutBar: 0, bgFrom: 0 })
    // A callout inside a plain quote only colours its own bar.
    expect(layoutOf('> > [!TIP]\n> > - x', 2)).toMatchObject({ bars: [0, 1.125], calloutBar: 1, bgFrom: 1.125 })
  })
  it('draws the bar of a quote holding a code block in the margin', () => {
    const doc = '> ```js\n> code\n>\n> ```\n>     indented'
    for (const n of [1, 2, 3, 4]) expect(layoutOf(doc, n)).toMatchObject({ innerQuote: false, bars: [0], margin: 1.125, bgFrom: 0 })
    expect(layoutOf('> a\n>\n>     indented', 3)).toMatchObject({ innerQuote: false, bars: [0] })
    expect(layoutOf('- ```\n  code\n  ```', 2)).toMatchObject({ innerQuote: false, bars: [], bgFrom: -1 })
  })
})
