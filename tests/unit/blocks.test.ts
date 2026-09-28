import { describe, expect, it, vi } from 'vitest'

// DOMPurify needs a DOM; sanitizing is exercised by the end-to-end test.
vi.mock('dompurify', () => ({ default: { sanitize: (s: string) => s, addHook: () => undefined } }))

import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { myporaMarkdownExtensions } from '../../src/renderer/src/editor/markdownExt'
import { blocksField } from '../../src/renderer/src/editor/livePreview/blocks'
import { docContextField } from '../../src/renderer/src/editor/livePreview/shared'
import { HtmlBlockWidget } from '../../src/renderer/src/editor/livePreview/widgets'

function stateOf(doc: string, cursor = doc.length): EditorState {
  let state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage, extensions: myporaMarkdownExtensions }), docContextField, blocksField]
  })
  ensureSyntaxTree(state, doc.length, 5000)
  state = state.update({}).state
  return state
}

interface HtmlWidgetRange {
  from: number
  to: number
  html: string
  preview: boolean
}

function htmlWidgets(state: EditorState): HtmlWidgetRange[] {
  const out: HtmlWidgetRange[] = []
  state.field(blocksField).reveal.between(0, state.doc.length, (from, to, deco) => {
    const w = deco.spec.widget
    if (w instanceof HtmlBlockWidget) out.push({ from, to, html: w.html, preview: w.preview })
  })
  return out
}

function sourceLines(state: EditorState): number[] {
  const lines: number[] = []
  state.field(blocksField).reveal.between(0, state.doc.length, (from, _to, deco) => {
    if (deco.spec.class === 'mp-html-src-line') lines.push(state.doc.lineAt(from).number)
  })
  return lines
}

const DETAILS = '<details>\n<summary>More</summary>\n\nHidden with **Markdown**.\n\n</details>'

describe('HTML block grouping', () => {
  it('renders an element spanning blank lines as one block, Markdown included', () => {
    const doc = `${DETAILS}\n\nAfter.`
    const widgets = htmlWidgets(stateOf(doc))
    expect(widgets).toHaveLength(1)
    expect(widgets[0]).toMatchObject({ from: 0, to: DETAILS.length, preview: false })
    expect(widgets[0].html).toContain('<summary>More</summary>')
    expect(widgets[0].html).toContain('<strong>Markdown</strong>')
    expect(widgets[0].html).not.toContain('After')
  })

  it('groups nested containers under the outermost one', () => {
    const doc = `<div align="center">\n\n${DETAILS}\n\n</div>\n\nAfter.`
    const widgets = htmlWidgets(stateOf(doc))
    expect(widgets).toHaveLength(1)
    expect(widgets[0].to).toBe(doc.indexOf('</div>') + '</div>'.length)
    expect(widgets[0].html).toMatch(/<div align="center">[\s\S]*<details>[\s\S]*<\/details>[\s\S]*<\/div>/)
  })

  it('leaves unclosed and single-line elements as separate blocks', () => {
    const unclosed = htmlWidgets(stateOf('<details>\n<summary>Open</summary>\n\nNever closed.'))
    expect(unclosed).toHaveLength(1)
    expect(unclosed[0].html).toBe('<details>\n<summary>Open</summary>')

    const inline = htmlWidgets(stateOf('<p align="center">One line</p>\n\n<div>Two</div>'))
    expect(inline.map((w) => w.html)).toEqual(['<p align="center">One line</p>', '<div>Two</div>'])
  })

  it('shows only the HTML lines as source while the cursor is inside', () => {
    const doc = `${DETAILS}\n\nAfter.`
    const state = stateOf(doc, doc.indexOf('Hidden') + 2)
    expect(sourceLines(state)).toEqual([1, 2, 6])
    const widgets = htmlWidgets(state)
    expect(widgets).toHaveLength(1)
    expect(widgets[0]).toMatchObject({ from: DETAILS.length, to: DETAILS.length, preview: true })
  })

  it('does not group elements inside list items', () => {
    const doc = '- <details>\n\n  text\n\n  </details>'
    expect(htmlWidgets(stateOf(doc, 0)).some((w) => w.html.includes('text'))).toBe(false)
  })
})
