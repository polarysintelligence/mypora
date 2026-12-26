---
title: Markdown Reference
description: Everything Mypora can render, in one document.
tags: [markdown, reference]
---

# Markdown Reference

Mypora is a **seamless live-preview** Markdown editor: what you type is rendered in place, and the Markdown syntax of whatever you are editing appears only while your cursor is inside it. Click into any formatted text below to see (and change) the Markdown behind it, or press <kbd>⌘</kbd> <kbd>/</kbd> (<kbd>Ctrl</kbd> <kbd>/</kbd> on Windows) to switch to source code mode.

This document is a scratch copy — edit it freely, then save it anywhere with <kbd>⌘</kbd> <kbd>S</kbd>.

[toc]

## Headings

Start a line with one to six `#` characters (`# Heading 1` … `###### Heading 6`), or underline a line with `===` (level 1) or `---` (level 2). The headings of this document are level 1 and 2; the smaller levels look like this:

### Heading 3
#### Heading 4
##### Heading 5
###### Heading 6

Use <kbd>⌘</kbd> <kbd>1</kbd> … <kbd>⌘</kbd> <kbd>6</kbd> to turn a paragraph into a heading and <kbd>⌘</kbd> <kbd>0</kbd> to turn it back into a paragraph. Headings appear in the outline (<kbd>⌃</kbd> <kbd>⌘</kbd> <kbd>1</kbd>) and in the table of contents above.

## Paragraphs and line breaks

Paragraphs are separated by a blank line. Pressing <kbd>Enter</kbd> starts a new paragraph; <kbd>Shift</kbd> <kbd>Enter</kbd> inserts a line break inside one.
A line that ends with two spaces or a backslash\
continues on a new line.

## Inline formatting

| You type | You get |
| --- | --- |
| `**bold**` or `__bold__` | **bold** |
| `*italic*` or `_italic_` | *italic* |
| `***bold italic***` | ***bold italic*** |
| `~~strikethrough~~` | ~~strikethrough~~ |
| `==highlight==` | ==highlight== |
| `<u>underline</u>` | <u>underline</u> |
| `` `inline code` `` | `inline code` |
| `H~2~O` (subscript) | H~2~O |
| `x^2^` (superscript) | x^2^ |
| `<kbd>Ctrl</kbd>` | <kbd>Ctrl</kbd> |
| `$e^{i\pi} + 1 = 0$` | $e^{i\pi} + 1 = 0$ |
| `:tada:` | :tada: |

Characters with a special meaning can be escaped with a backslash: \*not italic\*, \`not code\`, \# not a heading.

## Links

- Inline link: [Mypora on GitHub](https://github.com "An optional title")
- Autolinks: <https://example.com> and www.example.com and hello@example.com
- Reference link: [CommonMark][commonmark] and [GFM]
- Link to a heading in this document: [jump to Tables](#tables)
- Links to local files are relative to the document: `[notes](notes/todo.md)`

[commonmark]: https://commonmark.org "CommonMark"
[GFM]: https://github.github.com/gfm/

Hold <kbd>⌘</kbd> (<kbd>Ctrl</kbd> on Windows) and click a link to open it. Links to other Markdown files open in Mypora.

## Images

![Mypora banner](data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='480'%20height='120'%20viewBox='0%200%20480%20120'%3E%3Cdefs%3E%3ClinearGradient%20id='g'%20x1='0'%20x2='1'%20y1='0'%20y2='1'%3E%3Cstop%20offset='0'%20stop-color='%234f8cff'/%3E%3Cstop%20offset='1'%20stop-color='%23a855f7'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect%20width='480'%20height='120'%20rx='16'%20fill='url%28%23g%29'/%3E%3Ctext%20x='240'%20y='72'%20font-family='Helvetica,%20Arial,%20sans-serif'%20font-size='40'%20font-weight='700'%20fill='white'%20text-anchor='middle'%3EMypora%3C/text%3E%3C/svg%3E "Images can have a title")

Use `![alt text](path/to/image.png "optional title")`. Paste or drag an image into the document and Mypora copies it next to your file (see *Settings → Images*). Local paths, `https://` URLs and `data:` URIs all work. For more control over size, use HTML: `<img src="image.png" width="200">`.

## Lists

- Bullet lists start with `-`, `*` or `+`
- Press <kbd>Tab</kbd> / <kbd>Shift</kbd> <kbd>Tab</kbd> to indent or outdent
  - Nested item
    - Deeper still
- Press <kbd>Enter</kbd> twice to end a list

1. Ordered lists start with a number
2. The numbers are kept in sequence as you edit
   1. They nest too
   2. Like this

- [x] Task lists use `- [ ]` and `- [x]`
- [x] Click a checkbox to toggle it
- [ ] Unfinished task

## Blockquotes

> A quote starts with `>`.
>
> > Quotes can be nested,
> > and contain other **Markdown**:
> >
> > - even lists
>
> — Somebody famous

## Callouts

GitHub-style alerts (also known as admonitions or callouts):

> [!NOTE]
> Useful information that users should know, even when skimming.

> [!TIP]
> Helpful advice for doing things better or more easily.

> [!IMPORTANT]
> Key information users need to know to achieve their goal.

> [!WARNING]
> Urgent info that needs immediate user attention to avoid problems.

> [!CAUTION]
> Advises about risks or negative outcomes of certain actions.

## Code

Inline `code` uses backticks. Fenced code blocks name their language for syntax highlighting:

```javascript
// Fibonacci with memoisation
const fib = (n, memo = new Map()) => {
  if (n < 2) return n
  if (!memo.has(n)) memo.set(n, fib(n - 1, memo) + fib(n - 2, memo))
  return memo.get(n)
}
console.log(fib(90)) // 2880067194370816000
```

```python
from dataclasses import dataclass

@dataclass
class Point:
    x: float
    y: float

    def length(self) -> float:
        return (self.x ** 2 + self.y ** 2) ** 0.5
```

```rust
fn main() {
    let words = ["live", "preview", "markdown"];
    for (i, w) in words.iter().enumerate() {
        println!("{i}: {}", w.to_uppercase());
    }
}
```

```diff
- removed line
+ added line
```

    Indented code (four spaces) works too.

Type ` ``` ` followed by a language name and press <kbd>Enter</kbd> to start a code block. Every block has a copy button.

## Tables

| Left aligned | Centered | Right aligned |
| :----------- | :------: | ------------: |
| Apples       | 🍎       | 1.20          |
| Bananas      | 🍌       | 0.55          |
| **Cherries** | 🍒       | 12.00         |

Click into a table to edit cells directly. <kbd>Tab</kbd> moves to the next cell, <kbd>Enter</kbd> adds a row, and the toolbar above the table adds or removes rows and columns and sets the alignment. Insert a new table with <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>T</kbd> (<kbd>Ctrl</kbd> <kbd>T</kbd>).

## Math

Inline math goes between single dollar signs: $\sqrt{a^2 + b^2}$. Display math uses a `$$` block:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
\qquad
\mathbf{A} = \begin{pmatrix} a & b \\ c & d \end{pmatrix}
$$

$$
\sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}
$$

Math is rendered with KaTeX, which supports most of LaTeX's math mode, including `\begin{aligned}`, `\cases`, `\frac`, matrices and chemistry (`\ce{H2O}`).

## Diagrams

Diagrams are code blocks too: click one to edit its source.

### Mermaid

```mermaid
flowchart LR
    A[Write Markdown] --> B{Looks good?}
    B -- Yes --> C[Export to PDF]
    B -- No --> D[Keep editing]
    D --> B
```

```mermaid
sequenceDiagram
    participant U as You
    participant M as Mypora
    participant D as Disk
    U->>M: Type text
    M-->>U: Render it in place
    U->>M: ⌘S
    M->>D: Save file.md
    D-->>M: OK
```

```mermaid
classDiagram
    class Document {
        +String path
        +String text
        +save()
    }
    class Editor {
        +Document doc
        +render()
    }
    Editor --> Document
```

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Review : submit
    Review --> Draft : changes requested
    Review --> Published : approve
    Published --> [*]
```

```mermaid
gantt
    title Release plan
    dateFormat YYYY-MM-DD
    section Design
    Sketches      :done,    d1, 2025-01-06, 5d
    Prototype     :active,  d2, after d1, 7d
    section Build
    Editor        :         b1, after d2, 14d
    Export        :         b2, after b1, 5d
```

```mermaid
pie showData
    title Time spent writing
    "Drafting" : 45
    "Editing" : 30
    "Formatting" : 5
    "Procrastinating" : 20
```

```mermaid
mindmap
  root((Markdown))
    Text
      Emphasis
      Links
    Blocks
      Lists
      Tables
      Code
    Extras
      Math
      Diagrams
```

Mermaid also draws ER diagrams, user journeys, git graphs, timelines, quadrant charts, Sankey diagrams, XY charts, block diagrams, architecture diagrams and more — see [mermaid.js.org](https://mermaid.js.org).

### Graphviz

```dot
digraph G {
    rankdir=LR
    node [shape=box, style="rounded,filled", fillcolor="#e8f0fe", fontname="Helvetica"]
    Markdown -> HTML -> PDF
    Markdown -> "Live preview"
}
```

### Flowchart.js

```flow
st=>start: Start
op=>operation: Write something
cond=>condition: Finished?
e=>end: Publish
st->op->cond
cond(yes)->e
cond(no)->op
```

### Charts (ECharts)

```echarts
{
  "xAxis": { "type": "category", "data": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
  "yAxis": { "type": "value" },
  "series": [{ "data": [820, 932, 901, 934, 1290, 1330, 1320], "type": "line", "smooth": true }],
  "height": 300
}
```

### Mind maps (Markmap)

```markmap
# Mypora
## Writing
- Live preview
- Source mode
## Output
- HTML
- PDF
```

### Music (ABC notation)

```abc
X:1
T:Twinkle, Twinkle
M:4/4
L:1/4
K:C
C C G G | A A G2 | F F E E | D D C2 |
```

### PlantUML

PlantUML diagrams are drawn by an external server, so Mypora asks for permission before sending anything. You can allow it always, turn it off or use your own server in *Settings → Diagrams*:

```plantuml
Alice -> Bob: Hello
Bob --> Alice: Hi!
```

## Footnotes

Footnotes keep the text readable.[^1] They can be named, too.[^note]

[^1]: This is the first footnote.
[^note]: Footnotes can contain **formatting** and [links](https://example.com).

## Emoji

Type `:name:` — :smile: :rocket: :sparkles: :thumbsup: :heart: :warning: — or use any Unicode emoji directly 🎉.

## HTML

Markdown can contain HTML for anything it has no syntax for:

<details>
<summary>Click to expand</summary>

Hidden content, with **Markdown** inside.

</details>

<p align="center">Centered text with <mark>marked</mark> words, <sup>superscript</sup>, <sub>subscript</sub> and <span style="color: #d9480f">colored text</span>.</p>

Videos, audio and embeds work as well:

```html
<video src="clip.mp4" controls width="480"></video>
<iframe width="560" height="315" src="https://www.youtube.com/embed/VIDEO_ID"></iframe>
```

Scripts, forms and styles that could break the editor are removed.

## Horizontal rules

Three or more `-`, `*` or `_` on a line of their own:

---

## Front matter

A YAML block between `---` lines at the very top of a document holds metadata (like the one at the top of this file). Its `title` is used for exported documents.

## Table of contents

Type `[toc]` on a line of its own to insert a table of contents that stays up to date, like the one at the top of this document.

## Keyboard shortcuts

| Action | macOS | Windows |
| --- | --- | --- |
| Bold / Italic / Underline | ⌘B / ⌘I / ⌘U | Ctrl+B / Ctrl+I / Ctrl+U |
| Inline code | ⌃\` | Ctrl+Shift+\` |
| Strikethrough | ⌃⇧\` | Alt+Shift+5 |
| Highlight | ⌘⇧H | Ctrl+Shift+H |
| Inline math | ⌃M | Ctrl+M |
| Link | ⌘K | Ctrl+K |
| Heading 1–6 / Paragraph | ⌘1–⌘6 / ⌘0 | Ctrl+1–Ctrl+6 / Ctrl+0 |
| Increase / decrease heading level | ⌘= / ⌘- | Ctrl+= / Ctrl+- |
| Table | ⌘⌥T | Ctrl+T |
| Code block | ⌘⌥C | Ctrl+Shift+K |
| Math block | ⌘⌥B | Ctrl+Shift+M |
| Quote | ⌘⌥Q | Ctrl+Shift+Q |
| Ordered / bullet / task list | ⌘⌥O / ⌘⌥U / ⌘⌥X | Ctrl+Shift+[ / Ctrl+Shift+] / Ctrl+Shift+X |
| Source code mode | ⌘/ | Ctrl+/ |
| Sidebar | ⌘⇧L | Ctrl+Shift+L |
| Outline / Files | ⌃⌘1 / ⌃⌘3 | Ctrl+Shift+1 / Ctrl+Shift+3 |
| Focus mode / Typewriter mode | F8 / F9 | F8 / F9 |
| Find / Replace | ⌘F / ⌘⌥F | Ctrl+F / Ctrl+H |
| Copy as Markdown | ⌘⇧C | Ctrl+Shift+C |
| Paste as plain text | ⌘⇧V | Ctrl+Shift+V |
| Export PDF | ⌘⌥E | Ctrl+Alt+E |
| Print | ⌘P | Ctrl+P |
