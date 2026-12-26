import { describe, expect, it } from 'vitest'
import { EditorState, Transaction, type TransactionSpec } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import type { EditorView } from '@codemirror/view'
import type { MenuCommand } from '../../src/shared/types'
import { myporaMarkdownExtensions } from '../../src/renderer/src/editor/markdownExt'
import { applyLink, linkTarget, normalizeLinkUrl, runEditorCommand } from '../../src/renderer/src/editor/commands'
import { activeFormats } from '../../src/renderer/src/editor/activeFormats'

// ‸ = cursor; «…» = selection.
function parsed(state: EditorState): EditorState {
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state.update({}).state
}

function mockView(src: string): EditorView {
  let anchor: number
  let head: number
  let doc: string
  if (src.includes('‸')) {
    anchor = head = src.indexOf('‸')
    doc = src.replace('‸', '')
  } else {
    anchor = src.indexOf('«')
    head = src.indexOf('»') - 1
    doc = src.replace('«', '').replace('»', '')
  }
  const view = {
    state: parsed(
      EditorState.create({
        doc,
        selection: { anchor, head },
        extensions: [markdown({ base: markdownLanguage, extensions: myporaMarkdownExtensions })]
      })
    ),
    dispatch(...specs: (Transaction | TransactionSpec)[]) {
      const tr = specs[0] instanceof Transaction ? specs[0] : view.state.update(...(specs as TransactionSpec[]))
      view.state = parsed(tr.state)
    },
    focus() {}
  }
  return view as unknown as EditorView
}

function show(state: EditorState): string {
  const doc = state.doc.toString()
  const { from, to, empty } = state.selection.main
  if (empty) return doc.slice(0, from) + '‸' + doc.slice(from)
  return doc.slice(0, from) + '«' + doc.slice(from, to) + '»' + doc.slice(to)
}

function run(src: string, command: MenuCommand): string {
  const view = mockView(src)
  runEditorCommand(view, command)
  return show(view.state)
}

describe('headings', () => {
  it('sets, changes and toggles off the heading level', () => {
    expect(run('‸Hello', 'heading-2')).toBe('## ‸Hello')
    expect(run('# He‸llo', 'heading-3')).toBe('### He‸llo')
    expect(run('# He‸llo', 'heading-1')).toBe('He‸llo')
    expect(run('## Title ##‸', 'paragraph')).toBe('Title‸')
    expect(run('‸', 'heading-1')).toBe('# ‸')
  })
  it('promotes and demotes', () => {
    expect(run('‸a', 'heading-up')).toBe('###### ‸a')
    expect(run('### ‸a', 'heading-up')).toBe('## ‸a')
    expect(run('# ‸a', 'heading-up')).toBe('# ‸a')
    expect(run('## ‸a', 'heading-down')).toBe('### ‸a')
    expect(run('###### ‸a', 'heading-down')).toBe('‸a')
  })
  it('converts setext headings', () => {
    expect(run('Hello\n===‸', 'heading-2')).toBe('## Hello‸')
    expect(run('Hel‸lo\n---', 'heading-2')).toBe('## Hel‸lo')
  })
  it('applies to every selected paragraph but not blank lines', () => {
    expect(run('«a\n\nb»', 'heading-2')).toBe('## «a\n\n## b»')
  })
  it('works inside containers', () => {
    expect(run('- ‸item', 'heading-1')).toBe('- # ‸item')
    expect(run('> ‸quote', 'heading-2')).toBe('> ## ‸quote')
  })
  it('leaves code blocks alone', () => {
    expect(run('```\nco‸de\n```', 'heading-1')).toBe('```\nco‸de\n```')
  })
})

describe('lists', () => {
  it('creates lists', () => {
    expect(run('‸a', 'bullet-list')).toBe('- ‸a')
    expect(run('‸a', 'ordered-list')).toBe('1. ‸a')
    expect(run('‸a', 'task-list')).toBe('- [ ] ‸a')
    expect(run('a\n\n‸b', 'bullet-list')).toBe('a\n\n- ‸b')
    expect(run('«a\nb»', 'ordered-list')).toBe('1. «a\n2. b»')
    expect(run('«a\n\nb»', 'bullet-list')).toBe('- «a\n- b»')
  })
  it('removes a list of the same kind', () => {
    expect(run('- a‸\n- b', 'bullet-list')).toBe('a‸\n\nb')
    expect(run('1. a‸\n2. b', 'ordered-list')).toBe('a‸\n\nb')
    expect(run('- [ ] a‸', 'task-list')).toBe('a‸')
    expect(run('- a\n  - b‸', 'bullet-list')).toBe('- a\n\n  b‸')
  })
  it('converts between kinds', () => {
    expect(run('- a‸\n- b', 'ordered-list')).toBe('1. a‸\n2. b')
    expect(run('1. a\n   b‸', 'bullet-list')).toBe('- a\n  b‸')
    expect(run('- a\n  b‸', 'ordered-list')).toBe('1. a\n   b‸')
    expect(run('- [x] a‸', 'bullet-list')).toBe('- a‸')
    expect(run('* a‸\n* b', 'task-list')).toBe('* [ ] a‸\n* [ ] b')
  })
})

describe('quotes', () => {
  it('toggles block quotes', () => {
    expect(run('‸a', 'quote')).toBe('> ‸a')
    expect(run('> a‸', 'quote')).toBe('a‸')
    expect(run('«a\n\nb»', 'quote')).toBe('> «a\n>\n> b»')
    expect(run('> a\n>\n> b‸', 'quote')).toBe('a\n\nb‸')
  })
  it('quotes a whole list', () => {
    expect(run('- a‸\n- b', 'quote')).toBe('> - a‸\n> - b')
  })
})

describe('code and math blocks', () => {
  it('inserts an empty block on a blank line', () => {
    expect(run('‸', 'code-block')).toBe('```‸\n\n```')
    expect(run('‸', 'math-block')).toBe('$$\n‸\n$$')
    expect(run('a\n‸', 'code-block')).toBe('a\n\n```‸\n\n```')
  })
  it('wraps the current paragraph or selection', () => {
    expect(run('a‸', 'code-block')).toBe('```‸\na\n```')
    expect(run('«x = 1\ny = 2»', 'math-block')).toBe('$$‸\nx = 1\ny = 2\n$$')
  })
  it('unwraps an existing block', () => {
    expect(run('```\na‸\n```', 'code-block')).toBe('a‸')
    expect(run('$$\nx‸\n$$', 'math-block')).toBe('x‸')
  })
})

describe('inserts', () => {
  it('adds footnotes', () => {
    expect(run('a‸', 'footnote')).toBe('a[^1]\n\n[^1]: ‸')
    expect(run('a[^1]‸ b\n\n[^1]: x', 'footnote')).toBe('a[^1][^2] b\n\n[^1]: x\n[^2]: ‸')
  })
  it('adds front matter', () => {
    expect(run('‸# T', 'front-matter')).toBe('---\ntitle: ‸\n---\n\n# T')
  })
  it('adds callouts', () => {
    expect(run('‸', 'callout-note')).toBe('> [!NOTE]\n> ‸')
    expect(run('> a‸', 'callout-tip')).toBe('> [!TIP]\n> a‸')
    expect(run('> [!NOTE]\n> a‸', 'callout-warning')).toBe('> [!WARNING]\n> a‸')
    expect(run('a‸', 'callout-note')).toBe('> [!NOTE]\n> a‸')
  })
  it('adds horizontal rules and TOC after the current block', () => {
    expect(run('a‸', 'hr')).toBe('a\n\n---\n‸')
    expect(run('‸', 'toc')).toBe('[toc]\n‸')
  })
  it('adds diagram templates', () => {
    const out = run('‸', 'diagram-pie')
    expect(out.startsWith('```mermaid\npie title')).toBe(true)
    expect(out.endsWith('"Fish" : 20‸\n```')).toBe(true)
  })
})

describe('inline formats', () => {
  it('wraps and unwraps selections', () => {
    expect(run('a «b» c', 'bold')).toBe('a **«b»** c')
    expect(run('a **«b»** c', 'bold')).toBe('a «b» c')
    expect(run('a «b» c', 'underline')).toBe('a <u>«b»</u> c')
    expect(run('a <u>«b»</u> c', 'underline')).toBe('a «b» c')
    expect(run('«a *b* c»', 'italic')).toBe('*«a b c»*')
  })
  it('wraps the word at the cursor or inserts empty markers', () => {
    expect(run('hel‸lo', 'bold')).toBe('**hel‸lo**')
    expect(run('a ‸', 'inline-code')).toBe('a `‸`')
    expect(run('**hel‸lo**', 'bold')).toBe('hel‸lo')
  })
  it('clears formatting', () => {
    expect(run('«**a** *b* ~~c~~ <u>d</u>»', 'clear-format')).toBe('«a b c d»')
  })
})

describe('link dialog', () => {
  const link = async (src: string, answer: { text: string; url: string } | 'remove'): Promise<string> => {
    const view = mockView(src)
    applyLink(view, await linkTarget(view), answer)
    return view.state.doc.toString()
  }

  it('turns the selection or word into a link', async () => {
    expect(await link('see «the site» now', { text: 'the site', url: 'example.com' })).toBe('see [the site](https://example.com) now')
    expect(await link('see si‸te now', { text: 'site', url: 'https://a.org' })).toBe('see [site](https://a.org) now')
    expect(await link('‸', { text: 'a [b]', url: 'https://a.org' })).toBe('[a \\[b\\]](https://a.org)')
  })

  it('edits and removes the link at the cursor', async () => {
    const target = await linkTarget(mockView('a [**b** c‸](https://a.org) d'))
    expect(target).toMatchObject({ text: '**b** c', url: 'https://a.org', existing: true })
    expect(await link('a [**b** c‸](https://a.org) d', { text: '**b** c', url: 'https://b.org' })).toBe('a [**b** c](https://b.org) d')
    expect(await link('a [**b** c‸](https://a.org) d', 'remove')).toBe('a **b** c d')
  })

  it('completes and escapes addresses', () => {
    expect(normalizeLinkUrl('www.example.com/a b(c)')).toBe('www.example.com/a%20b%28c%29')
    expect(normalizeLinkUrl('example.com/a')).toBe('https://example.com/a')
    expect(normalizeLinkUrl('ana@example.com')).toBe('mailto:ana@example.com')
    expect(normalizeLinkUrl('notes.md')).toBe('notes.md')
    expect(normalizeLinkUrl('#tables')).toBe('#tables')
  })
})

describe('active formats', () => {
  const active = (src: string): string[] => [...activeFormats(mockView(src).state)].sort()
  it('reports what the cursor is in', () => {
    expect(active('pl‸ain')).toEqual([])
    expect(active('## a **b‸b**')).toEqual(['bold', 'heading-2'])
    expect(active('- [ ] ta‸sk')).toEqual(['task-list'])
    expect(active('1. a\n   - b‸b')).toEqual(['bullet-list'])
    expect(active('> a <u>b‸b</u>')).toEqual(['quote', 'underline'])
    expect(active('«a **b**»')).toEqual([])
  })
})
