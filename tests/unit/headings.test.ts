import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { myporaMarkdownExtensions } from '../../src/renderer/src/editor/markdownExt'
import { collectHeadings } from '../../src/renderer/src/editor/headings'

const extensions = [markdown({ base: markdownLanguage, extensions: myporaMarkdownExtensions })]

function fullyParsed(doc: string): EditorState {
  const state = EditorState.create({ doc, extensions })
  ensureSyntaxTree(state, doc.length, 5000)
  return state.update({}).state
}

function section(i: number): string {
  return [
    `## Section ${i} with **bold** and \`code\``,
    '',
    'Some text that is long enough to spread the document out over many lines of source.',
    '',
    '```bash',
    '# not a heading',
    '```',
    '',
    `> ### Quoted ${i}`,
    '',
    '~~~',
    '## also not a heading',
    '~~~~',
    ''
  ].join('\n')
}

describe('collectHeadings', () => {
  it('finds ATX, setext and nested headings with unique slugs', () => {
    const state = fullyParsed('# Title\n\nIntro\n===\n\n- ## In a list\n\n> # Quoted\n\n## Title\n\n```\n# code\n```')
    expect(collectHeadings(state).map((h) => [h.level, h.text, h.slug])).toEqual([
      [1, 'Title', 'title'],
      [1, 'Intro', 'intro'],
      [2, 'In a list', 'in-a-list'],
      [1, 'Quoted', 'quoted'],
      [2, 'Title', 'title-1']
    ])
  })

  it('covers the whole of a long document before the parser has reached its end', () => {
    const doc = '---\ntitle: x\n# yaml comment\n---\n\n# Long\n\n' + Array.from({ length: 400 }, (_, i) => section(i)).join('\n')
    const partial = EditorState.create({ doc, extensions })
    expect(syntaxTree(partial).length).toBeLessThan(doc.length)
    const full = collectHeadings(fullyParsed(doc))
    expect(full).toHaveLength(801)
    expect(collectHeadings(partial)).toEqual(full)
  })
})
