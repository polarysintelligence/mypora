import { describe, expect, it, vi } from 'vitest'

// DOMPurify needs a DOM; sanitizing is exercised by the end-to-end test.
vi.mock('dompurify', () => ({ default: { sanitize: (s: string) => s, addHook: () => undefined } }))

import { renderMarkdown } from '../../src/renderer/src/render/markdown'

const render = (src: string, diagrams = false): ReturnType<typeof renderMarkdown> => renderMarkdown(src, { docPath: null, diagrams })
const html = (src: string): string => render(src).html

describe('renderMarkdown', () => {
  it('renders CommonMark and GFM', () => {
    expect(html('# Hi')).toContain('<h1 id="hi">Hi</h1>')
    expect(html('**b** *i* ~~s~~')).toContain('<strong>b</strong> <em>i</em> <s>s</s>')
    expect(html('| a | b |\n|:--|--:|\n| 1 | 2 |')).toContain('<th style="text-align:left">a</th>')
    expect(html('www.example.com')).toContain('<a href="http://www.example.com">')
    expect(html('see README.md or a@b.co')).toBe('<p>see README.md or <a href="mailto:a@b.co">a@b.co</a></p>\n')
  })
  it('supports Typora extensions', () => {
    expect(html('==mark== H~2~O x^2^')).toContain('<mark>mark</mark> H<sub>2</sub>O x<sup>2</sup>')
    expect(html(':smile:')).toContain('😄')
    expect(html('a[^1]\n\n[^1]: note')).toContain('class="footnotes"')
  })
  it('renders inline and block math with the editor delimiter rules', () => {
    expect(html('$x^2$')).toContain('class="katex"')
    expect(html('costs $5 and $6')).not.toContain('katex')
    expect(html('$$\n\\frac{a}{b}\n$$')).toContain('class="math-block"')
    expect(html('$$E=mc^2$$')).toContain('katex-display')
    expect(html('> $$\n> x\n> $$')).toMatch(/<blockquote>\s*<div class="math-block">/)
  })
  it('renders task lists', () => {
    const out = html('- [ ] todo\n- [x] done')
    expect(out).toContain('<ul class="contains-task-list">')
    expect(out).toContain('<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> todo</li>')
    expect(out).toContain('disabled checked> done')
  })
  it('renders callouts', () => {
    const out = html('> [!WARNING]\n> Be careful')
    expect(out).toContain('<blockquote class="callout callout-warning">')
    expect(out).toContain('<div class="callout-title"><span class="callout-icon"></span><span>Warning</span></div>')
    expect(out).toContain('<p>Be careful</p>')
    expect(html('> [!tip] Custom *title*\n> body')).toContain('<span>Custom <em>title</em></span>')
    expect(html('> [!NOTE]\n>\n> - item')).toContain('<li>item</li>')
  })
  it('renders a table of contents with unique heading ids', () => {
    const out = html('[toc]\n\n# A\n\n## B\n\n## B')
    expect(out).toContain('<a href="#a">A</a>')
    expect(out).toContain('<a href="#b-1">B</a>')
    expect(out).toContain('<h2 id="b-1">B</h2>')
  })
  it('hides front matter and takes the title from it', () => {
    const r = render('---\ntitle: "My doc"\ntags: [a]\n---\n\n# Heading')
    expect(r.html).not.toContain('tags')
    expect(r.title).toBe('My doc')
    expect(render('# First\n\ntext').title).toBe('First')
  })
  it('turns diagram fences into slots', () => {
    const r = render('```mermaid\ngraph TD; A-->B\n```\n\n```js\nlet a = 1\n```', true)
    expect(r.diagrams).toHaveLength(1)
    expect(r.diagrams[0].lang).toBe('mermaid')
    expect(r.html).toContain(r.diagrams[0].slot)
    expect(r.html).toContain('<pre class="md-fences" data-lang="js"><code class="language-js">let a = 1')
    expect(html('```mermaid\ngraph TD\n```')).toContain('language-mermaid')
  })
})
