# Mypora

A seamless live-preview Markdown editor for macOS and Windows. You write in a single pane and the Markdown renders in place as you type. There's no split view: the syntax (`**`, `#`, `` ` ``, `$$`…) only appears around the cursor, so you edit the formatted document directly, as in Typora.

![Mypora with the outline sidebar](docs/screenshots/outline.png)

> [!NOTE]
> Typora was never open source. It was free during its beta and became a paid app with version 1.0. Mypora is an independent, MIT-licensed editor built around the same idea and shares no code with Typora.

## Features

**Easy to start**

- **Format bar** with the everyday formatting, a link dialog and a PDF button: no Markdown needed.
- **Welcome document** on first launch, and an interface in English and Spanish (it follows the system; change it in Settings).

**Writing**

- **Live preview in place.** Headings, emphasis, links, images, lists, tables, math and diagrams render while you edit. Moving the cursor into an element reveals its Markdown. Press <kbd>⌘/</kbd> (<kbd>Ctrl+/</kbd>) to switch to plain source code mode.
- **Visual table editing.** <kbd>Tab</kbd> moves between cells. The Insert › Edit Table menu inserts and deletes rows and columns, sets column alignment and tidies the source. A size picker inserts new tables.
- **Smart editing.** Lists, quotes and callouts continue on <kbd>Enter</kbd>, and <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> indent and outdent list items. Brackets auto-pair; Markdown markers can too (Settings). The Format, Paragraph and Insert menus have shortcuts for everything.
- **Images.** Pasted or dropped images are copied into `./assets` (configurable) and linked with relative paths.
- **Paste from the web.** Rich text is converted to Markdown when you paste. <kbd>⌘⇧V</kbd> pastes plain text.
- **Focus and typewriter modes**, find and replace, spell checking, and an optional auto-save.
- **Files and outline sidebar**, recent files and multiple windows. `.md`, `.markdown` and similar files open from Finder or Explorer.

**Everything Markdown can render**

- CommonMark and GitHub Flavored Markdown: tables, task lists, strikethrough and autolinks.
- Footnotes, `==highlight==`, `~sub~` / `^sup^` and `:emoji:` shortcodes.
- YAML front matter, and `[toc]` for a live table of contents.
- GitHub-style alerts and Obsidian-style callouts (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`…).
- **Math** with KaTeX: inline `$…$` and display `$$…$$`, including matrices, `aligned` and chemistry (`\ce{…}`).
- **Diagrams** from fenced code blocks:
  - [Mermaid](https://mermaid.js.org): flowcharts, sequence, class, state, ER, Gantt, pie, mind maps, timelines and more.
  - Graphviz (`dot`), [flowchart.js](https://flowchart.js.org), [ECharts](https://echarts.apache.org) (JSON options), [Markmap](https://markmap.js.org) mind maps and [ABC](https://abcnotation.com) music notation.
  - PlantUML, rendered by a PlantUML server (plantuml.com by default). Nothing is sent until you allow it, for one document or always. You can set your own server or turn it off in Settings.
- **Syntax highlighting** for over 100 languages, with a copy button on every code block.
- **HTML.** Inline and block HTML render in place, including `<details>`, `<kbd>`, `<video>`, `<audio>` and `<iframe>` embeds, and HTML that wraps Markdown. Scripts, forms and styles that could break the editor are removed.

**Output**

- **HTML export** writes a single self-contained file: themed, with diagrams pre-rendered and local images and math fonts embedded.
- **PDF export and printing**, with a choice of page size.
- **Copy as Markdown or as HTML.**

**Look and feel**

- Five built-in themes: GitHub, Night, Nord, Paper and Academic. Diagrams and code follow light or dark.
- Custom CSS themes (see [Custom themes](#custom-themes)).
- Configurable fonts, font size and line width.

<table>
  <tr>
    <td><img src="docs/screenshots/dark-diagrams.png" alt="Mermaid diagrams in the Night theme"></td>
    <td><img src="docs/screenshots/math.png" alt="KaTeX math"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/callouts.png" alt="Blockquotes and callouts"></td>
    <td>
      Everything shown here is the editor itself, not a preview pane.<br><br>
      <b>Help › Markdown Reference</b> opens a document that uses every feature. It's a good way to explore them.
    </td>
  </tr>
</table>

## Download and install

Download the build for your platform. The build artifacts are listed below.

| Platform | File |
| --- | --- |
| macOS, Apple Silicon | `Mypora-<version>-mac-arm64.dmg` (or `.zip`) |
| macOS, Intel | `Mypora-<version>-mac-x64.dmg` (or `.zip`) |
| Windows installer (x64 and ARM64) | `Mypora-<version>-win-setup.exe` |
| Windows portable (x64) | `Mypora-<version>-win-portable.exe` |
| Windows zip | `Mypora-<version>-win-x64.zip`, `Mypora-<version>-win-arm64.zip` |

The **portable** Windows build runs without installation. It keeps its settings in a `Mypora Data` folder next to the `.exe`, so you can carry it on a USB stick. If that folder can't be written, it falls back to the normal user profile.

**Unsigned builds.** Unless you sign them (see [Code signing](#code-signing-and-notarization)), the apps show a warning the first time they run:

- **macOS** builds are ad-hoc signed, so macOS says it can't verify the developer. On macOS 15 and later, allow it under **System Settings › Privacy & Security › Open Anyway**. On earlier versions, right-click the app, choose **Open**, then **Open** again.
- **Windows** SmartScreen may say "Windows protected your PC". Click **More info › Run anyway**.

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

In the app, **Help › Keyboard Shortcuts** shows this table.

## Custom themes

**Themes › Open Themes Folder…** opens the folder Mypora loads `.css` themes from. It also writes an `example.css.txt` there to start from. Themes are reloaded when their files change. A theme mostly overrides CSS variables such as `--bg`, `--fg`, `--accent`, `--link`, `--font-body` and `--code-bg` (see [`vars.css`](src/renderer/src/styles/vars.css) for the full list). It can also add any other CSS rules.

- A theme is treated as **dark** if its file name contains "dark" or "night", or its first lines contain an `@dark` comment. An `@light` comment forces light. Dark themes get matching diagram and code colours.
- To build on a built-in theme, put a comment like `/* @base nord */` at the top. Dark custom themes without a base build on Night.

## Development

You need Node.js 20.19+ or 22.12+ (CI uses Node 24).

```bash
npm install
npm run dev          # run the app with hot reload
npm run typecheck    # TypeScript, main and renderer
npm test             # unit tests (vitest)
npm run test:e2e     # build, then drive the real app with Playwright (screenshots in test-results/e2e)
```

The project uses Electron with [electron-vite](https://electron-vite.org), TypeScript and no UI framework.

- **The editor** is [CodeMirror 6](https://codemirror.net) with a custom live-preview layer (`src/renderer/src/editor/livePreview`). The Markdown text stays the document. Decorations and widgets render it in place, and syntax is revealed around the selection.
- **Export, print and clipboard HTML** use [markdown-it](https://github.com/markdown-it/markdown-it) with the same renderers (`src/renderer/src/render`).
- **Translations** live in `src/shared/locales`, keyed by the English text; the bundled guides are in `resources/<language>`. A unit test checks that nothing is missing.
- **`src/main`** holds the main process: windows, menus, file access, settings, themes and export to PDF. `src/preload` holds the IPC bridge.

## Building installers

```bash
npm run dist:mac     # .dmg and .zip for Apple Silicon and Intel
npm run dist:win     # installer, portable .exe and zips for x64 and ARM64
npm run dist:dir     # unpacked app for the current platform (quick check)
npm run test:packaged [path/to/executable]   # smoke-test a packaged build
```

Output goes to `release/<version>/`. Windows builds can be made on a Mac, since electron-builder needs neither Wine nor Windows for them. The macOS apps must be built on macOS. `npm run icons` regenerates the app icons in `build/` from `scripts/make-icons.mjs`.

The GitHub Actions workflow (`.github/workflows/build.yml`) runs the type check, unit tests and end-to-end test on pushes to `main` and on pull requests. For `v*` tags or manual runs, it also builds and smoke-tests the macOS and Windows packages on their own runners. Tag builds are attached to a draft GitHub release.

### Code signing and notarization

Signing is optional. Without it, macOS builds are ad-hoc signed and Windows builds are unsigned. To sign, set these environment variables when running `electron-builder` (locally, or as repository secrets for CI):

| Purpose | Local environment variables | CI secrets |
| --- | --- | --- |
| macOS Developer ID certificate (`.p12`, base64 or path) | `CSC_LINK`, `CSC_KEY_PASSWORD` | `MAC_CERTIFICATE`, `MAC_CERTIFICATE_PASSWORD` |
| macOS notarization | `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | same names |
| Windows code signing certificate (`.pfx`) | `CSC_LINK`, `CSC_KEY_PASSWORD` | `WIN_CERTIFICATE`, `WIN_CERTIFICATE_PASSWORD` |

When a Developer ID certificate is available, the app is signed with the hardened runtime. If the Apple credentials are also set, it's notarized as well.

## License

[MIT](LICENSE). The software and fonts it includes keep their own licenses: see **Help › Licenses** in the app. The page is generated on each build by [`scripts/third-party-licenses.ts`](scripts/third-party-licenses.ts), which stops the build if a package has no license text or one that hasn't been reviewed. Texts that npm packages leave out are in [`licenses`](licenses).
