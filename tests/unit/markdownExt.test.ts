import { describe, expect, it } from 'vitest'
import { parser as baseParser, GFM, Subscript, Superscript, Emoji } from '@lezer/markdown'
import { IterMode } from '@lezer/common'
import { myporaMarkdownExtensions } from '../../src/renderer/src/editor/markdownExt'

const parser = baseParser.configure([GFM, Subscript, Superscript, Emoji, ...myporaMarkdownExtensions])

function nodes(src: string, names?: string[]): string[] {
  const out: string[] = []
  parser.parse(src).iterate({
    mode: IterMode.IgnoreMounts,
    enter(n) {
      if (!names || names.includes(n.name)) out.push(`${n.name}:${src.slice(n.from, n.to)}`)
    }
  })
  return out
}

describe('inline math', () => {
  it('parses $...$', () => {
    expect(nodes('a $x^2$ b', ['InlineMath'])).toEqual(['InlineMath:$x^2$'])
  })
  it('parses $$...$$ inline', () => {
    expect(nodes('a $$\\sum x$$ b', ['InlineMath'])).toEqual(['InlineMath:$$\\sum x$$'])
  })
  it('ignores currency-like dollars', () => {
    expect(nodes('costs $5 and $10 total', ['InlineMath'])).toEqual([])
  })
  it('respects escapes', () => {
    expect(nodes('\\$x$ and $a\\$b$', ['InlineMath'])).toEqual(['InlineMath:$a\\$b$'])
  })
  it('does not parse markdown inside math', () => {
    expect(nodes('$a*b*c$', ['Emphasis', 'InlineMath'])).toEqual(['InlineMath:$a*b*c$'])
  })
  it('does not open after a word char', () => {
    expect(nodes('a$x$', ['InlineMath'])).toEqual([])
  })
})

describe('block math', () => {
  it('parses multi-line blocks', () => {
    const src = '$$\nx = 1\n$$\n\npara'
    expect(nodes(src, ['BlockMath', 'Paragraph'])).toEqual(['BlockMath:$$\nx = 1\n$$', 'Paragraph:para'])
  })
  it('parses single-line blocks', () => {
    expect(nodes('$$ x = 1 $$\n', ['BlockMath'])).toEqual(['BlockMath:$$ x = 1 $$'])
  })
  it('interrupts paragraphs', () => {
    expect(nodes('text\n$$\ny\n$$', ['BlockMath', 'Paragraph'])).toEqual(['Paragraph:text', 'BlockMath:$$\ny\n$$'])
  })
  it('runs to the end when unclosed', () => {
    expect(nodes('$$\na\nb', ['BlockMath'])).toEqual(['BlockMath:$$\na\nb'])
  })
  it('works inside block quotes', () => {
    const out = nodes('> $$\n> a\n> $$\n\nafter', ['BlockMath', 'QuoteMark', 'Paragraph'])
    expect(out[0]).toBe('QuoteMark:>')
    expect(out).toContain('BlockMath:$$\n> a\n> $$')
    expect(out).toContain('Paragraph:after')
  })
  it('ends at the end of a quote', () => {
    expect(nodes('> $$\n> a\n\nb', ['BlockMath', 'Paragraph'])).toEqual(['BlockMath:$$\n> a', 'Paragraph:b'])
  })
  it('treats text after $$x$$ as a paragraph', () => {
    expect(nodes('$$x$$ is inline', ['BlockMath', 'InlineMath'])).toEqual(['InlineMath:$$x$$'])
  })
})

describe('highlight', () => {
  it('parses ==mark==', () => {
    expect(nodes('a ==hi there== b', ['Highlight'])).toEqual(['Highlight:==hi there=='])
  })
  it('ignores ===', () => {
    expect(nodes('a === b === c', ['Highlight'])).toEqual([])
  })
})

describe('footnotes', () => {
  it('parses references', () => {
    expect(nodes('text[^1] more', ['FootnoteReference', 'Link'])).toEqual(['FootnoteReference:[^1]'])
  })
  it('parses definitions', () => {
    const out = nodes('para\n\n[^1]: the *note*\n[^b]: second', ['FootnoteDefinition', 'FootnoteDefinitionLabel', 'Emphasis', 'LinkReference'])
    expect(out).toEqual([
      'FootnoteDefinition:[^1]: the *note*',
      'FootnoteDefinitionLabel:[^1]:',
      'Emphasis:*note*',
      'FootnoteDefinition:[^b]: second',
      'FootnoteDefinitionLabel:[^b]:'
    ])
  })
})

describe('front matter', () => {
  it('parses front matter at the document start', () => {
    const out = nodes('---\ntitle: x\ntags: [a]\n---\n# Hi', ['FrontMatter', 'FrontMatterContent', 'ATXHeading1'])
    expect(out).toEqual(['FrontMatter:---\ntitle: x\ntags: [a]\n---', 'FrontMatterContent:title: x\ntags: [a]', 'ATXHeading1:# Hi'])
  })
  it('treats an unclosed --- as a horizontal rule', () => {
    expect(nodes('---\ntext', ['FrontMatter', 'HorizontalRule'])).toEqual(['HorizontalRule:---'])
  })
  it('does not treat later --- as front matter', () => {
    expect(nodes('a\n\n---\nb\n---\n', ['FrontMatter'])).toEqual([])
  })
})

describe('toc', () => {
  it('parses [toc]', () => {
    expect(nodes('[TOC]\n\n# A', ['TableOfContents', 'Link'])).toEqual(['TableOfContents:[TOC]'])
  })
})

describe('gfm basics still work', () => {
  it('parses tables, tasks, strikethrough, sub/sup and emoji', () => {
    const src = '| a |\n|---|\n| 1 |\n\n- [x] done ~~no~~ ~sub~ ^sup^ :smile:'
    const out = nodes(src, ['Table', 'Task', 'Strikethrough', 'Subscript', 'Superscript', 'Emoji'])
    expect(out.map((s) => s.split(':')[0])).toEqual(['Table', 'Task', 'Strikethrough', 'Subscript', 'Superscript', 'Emoji'])
  })
})
