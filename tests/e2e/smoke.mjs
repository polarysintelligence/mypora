// End-to-end smoke test: launches the built app (npm run build) with a temporary profile,
// opens a copy of the Markdown Reference and exercises live preview, diagrams, math,
// tables, source mode, themes, saving and exporting. Screenshots go to test-results/e2e.
//
//   node tests/e2e/smoke.mjs            run all checks
//   node tests/e2e/smoke.mjs --keep     keep the temp folder for inspection
import { _electron as electron } from 'playwright'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const shotsDir = join(root, 'test-results', 'e2e')
const keep = process.argv.includes('--keep')
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

if (!existsSync(join(root, 'out', 'main', 'index.js'))) {
  console.error('Build the app first: npm run build')
  process.exit(1)
}

rmSync(shotsDir, { recursive: true, force: true })
mkdirSync(shotsDir, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'mypora-e2e-'))
const userData = join(tmp, 'profile')
const workspace = join(tmp, 'workspace')
mkdirSync(join(workspace, 'notes'), { recursive: true })
const docPath = join(workspace, 'Reference.md')
copyFileSync(join(root, 'resources', 'en', 'reference.md'), docPath)
writeFileSync(join(workspace, 'notes', 'todo.md'), '# Todo\n\n- [ ] Write more\n')
writeFileSync(join(workspace, 'notes', 'ideas.markdown'), '# Ideas\n')
writeFileSync(join(workspace, 'image.png'), Buffer.from('89504e470d0a1a0a', 'hex'))

// The checks look for English text, whatever the system language is.
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, 'mypora-settings.json'), JSON.stringify({ settings: { language: 'en', welcomeShown: true } }))

const results = []
const pageErrors = []
const consoleErrors = []
let failed = 0

async function step(name, fn) {
  const t = Date.now()
  try {
    await fn()
    results.push(`  ✓ ${name} (${Date.now() - t}ms)`)
  } catch (err) {
    failed++
    results.push(`  ✗ ${name}\n      ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n      ')}`)
  }
}

const app = await electron.launch({
  args: [root, docPath],
  cwd: root,
  env: { ...process.env, MYPORA_USER_DATA: userData, MYPORA_NO_SINGLE_INSTANCE: '1', ELECTRON_ENABLE_LOGGING: '' },
  timeout: 30_000
})
app.process().stderr?.on('data', (d) => {
  const s = String(d)
  if (/error/i.test(s) && !/Autofill|DevTools|GPU|gpu_|viz_main|sandbox|SharedImage/i.test(s)) consoleErrors.push(`[main] ${s.trim()}`)
})

const win = await app.firstWindow()
win.on('pageerror', (e) => pageErrors.push(String(e?.stack ?? e)))
win.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text())
})

await app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows()[0]
  w.setContentSize(1280, 860)
  w.center()
})

const shot = (name) => win.screenshot({ path: join(shotsDir, `${name}.png`) })
const text = () => win.evaluate(() => window.__myporaApp.editor.getText())
const cmd = (c) =>
  win.evaluate((c) => {
    // Don't await: commands like insert-table wait for a dialog to close.
    void window.__myporaApp.command(c)
  }, c)
/** Scrolls the editor so that the first line matching `needle` is at the top. */
async function scrollToText(needle, offset = 0) {
  await win.evaluate(
    ({ needle, offset }) => {
      const view = window.__myporaApp.editor.view
      const pos = view.state.doc.toString().indexOf(needle)
      if (pos < 0) throw new Error(`text not found: ${needle}`)
      const block = view.lineBlockAt(pos)
      view.scrollDOM.scrollTop = Math.max(0, block.top - offset)
    },
    { needle, offset }
  )
  await win.waitForTimeout(250)
  await win.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
}
/** Waits for pending view updates (measure cycles, scroll restoration) to finish. */
const settle = () => win.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
async function waitForDiagrams(timeout = 20_000) {
  await win.waitForFunction(() => !document.querySelector('.mp-diagram-loading'), null, { timeout })
  await win.waitForTimeout(150)
}

await step('window becomes ready', async () => {
  await win.waitForSelector('html.mp-ready', { timeout: 20_000 })
  const title = await win.title()
  assert.ok(title.length > 0)
})

await step('document opened from the command line', async () => {
  const t = await text()
  assert.ok(t.startsWith('---\ntitle: Markdown Reference'), 'document text')
  const winTitle = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())
  assert.match(winTitle, /Reference\.md/)
})

await step('live preview hides Markdown syntax', async () => {
  await win.waitForSelector('.cm-editor.mp-live')
  const h1 = await win.locator('.cm-line.mp-h1').first().textContent()
  assert.equal(h1.trim(), 'Markdown Reference', 'H1 rendered without #')
  await win.waitForSelector('.mp-strong')
  await shot('01-top')
})

await step('front matter and table of contents', async () => {
  const toc = await win.locator('.mp-toc .mp-toc-item').count()
  assert.ok(toc > 10, `toc entries: ${toc}`)
})

await step('inline formatting table renders', async () => {
  await scrollToText('## Inline formatting', 10)
  assert.ok((await win.locator('.mp-highlight').count()) > 0, 'highlight')
  assert.ok((await win.locator('.mp-strike').count()) > 0, 'strike')
  assert.ok((await win.locator('.mp-math-inline .katex').count()) > 0, 'inline math')
  assert.ok((await win.locator('.mp-td').count()) > 10, 'table cells')
  assert.ok((await win.locator('.mp-td .mp-math-inline').count()) > 0, 'math inside a table cell')
  const wrapped = await win.evaluate(() => {
    // No cell of the inline-formatting table should wrap its (short) content.
    const cells = [...document.querySelectorAll('.mp-td')].filter((c) => c.textContent.includes('**bold**'))
    return cells.map((c) => c.getBoundingClientRect().height)
  })
  assert.ok(wrapped.length > 0 && wrapped.every((h) => h < 40), `cells don't wrap: ${wrapped}`)
  await shot('02-inline')
})

await step('links, images and lists', async () => {
  await scrollToText('## Images', 10)
  await win.waitForSelector('.mp-image img')
  const ok = await win.evaluate(() => {
    const img = document.querySelector('.mp-image img')
    return img.complete && img.naturalWidth > 0
  })
  assert.ok(ok, 'data-URI image loaded')
  await shot('03-images-lists')
})

await step('quotes and callouts', async () => {
  await scrollToText('## Blockquotes', 10)
  assert.ok((await win.locator('.mp-callout').count()) > 0, 'callouts')
  await shot('04-quotes-callouts')
})

await step('code blocks are highlighted', async () => {
  await scrollToText('## Code', 10)
  assert.ok((await win.locator('.mp-code-line').count()) > 5, 'code lines')
  assert.ok((await win.locator('.mp-code-line .tok-keyword, .mp-code-line [class*="tok-"]').count()) > 5, 'code tokens')
  await shot('05-code')
})

await step('tables', async () => {
  await scrollToText('## Tables', 10)
  await shot('06-tables')
})

await step('math blocks render with KaTeX', async () => {
  await scrollToText('## Math', 10)
  await win.waitForSelector('.mp-math-block .katex-display, .mp-math-block .katex')
  assert.equal(await win.locator('.mp-math-error').count(), 0, 'no math errors')
  await shot('07-math')
})

const diagramShots = [
  ['### Mermaid', 'mermaid-flowchart', 'flowchart LR'],
  ['sequenceDiagram', 'mermaid-sequence', 'sequenceDiagram'],
  ['classDiagram', 'mermaid-class', 'classDiagram'],
  ['gantt', 'mermaid-gantt', 'gantt'],
  ['mindmap', 'mermaid-mindmap', 'mindmap'],
  ['### Graphviz', 'graphviz', 'digraph'],
  ['### Charts (ECharts)', 'echarts', '"xAxis"'],
  ['### Mind maps (Markmap)', 'markmap', '# Mypora'],
  ['### Music (ABC notation)', 'abc', 'X:1']
]
for (const [needle, name] of diagramShots) {
  await step(`diagram: ${name}`, async () => {
    await scrollToText(needle, 10)
    await waitForDiagrams()
    const visible = await win.evaluate(() => {
      const r = document.querySelector('.cm-scroller').getBoundingClientRect()
      return [...document.querySelectorAll('.mp-diagram')]
        .filter((d) => {
          const b = d.getBoundingClientRect()
          return b.bottom > r.top && b.top < r.bottom
        })
        .map((d) => ({ cls: d.className, error: d.querySelector('.mp-render-error')?.textContent ?? null, svg: !!d.querySelector('svg, canvas, img') }))
    })
    assert.ok(visible.length > 0, 'a diagram is visible')
    if (name === 'markmap') assert.ok(await win.evaluate(() => {
      const labels = [...document.querySelectorAll('.mp-diagram-markmap foreignObject')].map((f) => f.textContent.trim())
      return ['Mypora', 'Writing', 'Live preview', 'PDF'].every((l) => labels.includes(l))
    }), 'markmap labels')
    for (const d of visible) {
      if (/plantuml/.test(d.cls)) continue
      assert.equal(d.error, null, `${d.cls}: ${d.error}`)
      assert.ok(d.svg, `${d.cls} rendered`)
    }
    await shot(`08-${name}`)
  })
}

await step('footnotes, emoji and HTML', async () => {
  await scrollToText('## Footnotes', 10)
  await win.waitForTimeout(200)
  await shot('09-footnotes-html')
  await scrollToText('## HTML', 10)
  const details = win.locator('.mp-html-block details')
  await details.first().waitFor({ timeout: 3000 })
  assert.match(await details.first().innerHTML(), /Hidden content, with <strong>Markdown<\/strong> inside/, 'details groups its Markdown')
  assert.equal(await win.locator('.cm-line', { hasText: '</details>' }).count(), 0, 'closing tag hidden')
  await details.first().locator('summary').click()
  await win.waitForTimeout(200)
  assert.equal(await details.first().evaluate((d) => d.open), true, 'details opens on click')
  await shot('09b-html-details')
  await scrollToText('## Keyboard shortcuts', 10)
  await shot('10-shortcuts')
})

await step('typing renders Markdown in place', async () => {
  await win.evaluate(() => {
    const ed = window.__myporaApp.editor
    const end = ed.view.state.doc.length
    ed.view.dispatch({ selection: { anchor: end }, scrollIntoView: true })
    ed.focusEditor()
  })
  // The document ends with an empty line; Enter at the end of a paragraph or heading starts a new paragraph.
  await win.keyboard.press('Enter')
  await win.keyboard.type('## Typed heading', { delay: 5 })
  await win.keyboard.press('Enter')
  await win.keyboard.type('Some **bold** and *italic* and `code` and ==mark== text.', { delay: 5 })
  await win.keyboard.press('Enter')
  await win.keyboard.type('- first item', { delay: 5 })
  await win.keyboard.press('Enter')
  await win.keyboard.type('second item', { delay: 5 })
  await win.keyboard.press('Enter')
  await win.keyboard.press('Enter')
  await win.keyboard.type('Done.', { delay: 5 })
  const t = await text()
  assert.ok(t.endsWith('| Print | ⌘P | Ctrl+P |\n\n## Typed heading\n\nSome **bold** and *italic* and `code` and ==mark== text.\n\n- first item\n- second item\n\nDone.'), JSON.stringify(t.slice(-160)))
  const heading = await win.locator('.cm-line.mp-h2', { hasText: 'Typed heading' }).last().textContent()
  assert.equal(heading, 'Typed heading')
  const para = await win.locator('.cm-line', { hasText: 'Some bold and' }).last().textContent()
  assert.equal(para, 'Some bold and italic and code and mark text.')
  await shot('11-typed')
})

await step('dirty state is reported and saving writes the file', async () => {
  const edited = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isDocumentEdited())
  if (process.platform === 'darwin') assert.equal(edited, true, 'window marked edited')
  // Synthesized key events don't reach native menu accelerators, so run the menu command directly.
  await cmd('save')
  const start = Date.now()
  while (!readFileSync(docPath, 'utf8').includes('Done.') && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 100))
  await win.waitForTimeout(200)
  const saved = readFileSync(docPath, 'utf8')
  assert.ok(saved.endsWith('Done.\n') || saved.endsWith('Done.'), 'saved to disk')
  const editedAfter = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isDocumentEdited())
  assert.equal(editedAfter, false, 'clean after save')
})

await step('external changes reload a clean document', async () => {
  const current = readFileSync(docPath, 'utf8')
  writeFileSync(docPath, current.replace('Done.', 'Changed on disk.'))
  await win.waitForFunction(() => window.__myporaApp.editor.getText().includes('Changed on disk.'), null, { timeout: 8000 })
})

await step('undo and redo', async () => {
  await win.evaluate(() => {
    const ed = window.__myporaApp.editor
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } })
    ed.focusEditor()
  })
  await win.keyboard.type(' More', { delay: 5 })
  assert.ok((await text()).endsWith('Changed on disk. More'))
  await win.keyboard.press(`${mod}+z`)
  assert.ok((await text()).endsWith('Changed on disk.'), 'undo')
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y')
  assert.ok((await text()).endsWith('Changed on disk. More'), 'redo')
  await win.keyboard.press(`${mod}+z`)
})

await step('source code mode', async () => {
  await cmd('toggle-source')
  await win.waitForSelector('.cm-editor.mp-source')
  await settle()
  await scrollToText('## Inline formatting', 10)
  await win.locator('.cm-line', { hasText: '## Inline formatting' }).first().waitFor({ timeout: 3000 })
  await win.locator('.cm-line', { hasText: '| `**bold**` or `__bold__` | **bold** |' }).first().waitFor({ timeout: 3000 })
  await shot('12-source-mode')
  await cmd('toggle-source')
  await win.waitForSelector('.cm-editor.mp-live')
  await settle()
})

await step('sidebar: files and outline', async () => {
  await cmd('show-files')
  await win.waitForSelector('#sidebar .tree-row, #sidebar [role="treeitem"]', { timeout: 5000 })
  await win.waitForTimeout(300)
  await shot('13-sidebar-files')
  await cmd('show-outline')
  await win.waitForTimeout(300)
  await shot('14-sidebar-outline')
})

await step('focus and typewriter modes', async () => {
  await cmd('toggle-focus')
  await win.waitForSelector('.cm-editor.mp-focus')
  await shot('15-focus-mode')
  await cmd('toggle-focus')
})

await step('night theme', async () => {
  await win.evaluate(() => window.mypora.setSettings({ theme: 'night' }))
  await win.waitForSelector('html.mp-theme-dark', { timeout: 5000 })
  await scrollToText('## Callouts', 10)
  await win.waitForTimeout(300)
  await shot('16-night-callouts')
  await scrollToText('### Mermaid', 10)
  await waitForDiagrams()
  await shot('17-night-mermaid')
  await scrollToText('### Graphviz', 10)
  await waitForDiagrams()
  await shot('18-night-graphviz')
})

for (const theme of ['paper', 'academic', 'nord']) {
  await step(`theme: ${theme}`, async () => {
    await win.evaluate((theme) => window.mypora.setSettings({ theme }), theme)
    await win.waitForFunction((theme) => document.documentElement.dataset.theme === theme, theme, { timeout: 5000 })
    await scrollToText('# Markdown Reference', 0)
    await win.waitForTimeout(300)
    await shot(`19-theme-${theme}`)
  })
}

await step('preferences dialog', async () => {
  await win.evaluate(() => window.mypora.setSettings({ theme: 'github' }))
  await win.waitForFunction(() => document.documentElement.dataset.theme === 'github')
  await cmd('preferences')
  await win.waitForSelector('.ui-preferences')
  await win.waitForTimeout(250)
  await shot('20-preferences')
  await win.keyboard.press('Escape')
  await win.waitForSelector('.ui-preferences', { state: 'detached' })
})

await step('table picker dialog', async () => {
  await win.evaluate(() => {
    const ed = window.__myporaApp.editor
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length }, scrollIntoView: true })
    ed.focusEditor()
  })
  await win.keyboard.press('Enter')
  await win.keyboard.press('Enter')
  await cmd('insert-table')
  await win.waitForSelector('.ui-dialog')
  await win.waitForTimeout(200)
  await shot('21-table-picker')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.ui-dialog', { state: 'detached' })
  await win.waitForTimeout(200)
  const t = await text()
  assert.match(t, /\|\s*\|\s*\|\s*\|\n\|\s*[-:]+\s*\|/, 'table inserted')
  await win.keyboard.type('Name', { delay: 5 })
  await win.keyboard.press('Tab')
  await win.keyboard.type('Value', { delay: 5 })
  await win.waitForTimeout(200)
  await shot('22-table-editing')
})

// The reference has a PlantUML diagram: answer the permission question with "Export Without Sending".
await app.evaluate(({ dialog }) => {
  dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
})

await step('export HTML', async () => {
  const out = join(tmp, 'export.html')
  await app.evaluate(({ dialog }, out) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: out })
  }, out)
  await cmd('export-html')
  const start = Date.now()
  while (!existsSync(out) && Date.now() - start < 30_000) await new Promise((r) => setTimeout(r, 200))
  assert.ok(existsSync(out), 'html written')
  const html = readFileSync(out, 'utf8')
  assert.match(html, /<h1[^>]*>Markdown Reference<\/h1>/)
  assert.match(html, /class="katex/)
  assert.match(html, /<svg/)
})

await step('export PDF', async () => {
  const out = join(tmp, 'export.pdf')
  await app.evaluate(({ dialog }, out) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: out })
  }, out)
  await cmd('export-pdf')
  const start = Date.now()
  while ((!existsSync(out) || readFileSync(out).length < 1000) && Date.now() - start < 60_000) await new Promise((r) => setTimeout(r, 300))
  assert.ok(existsSync(out), 'pdf written')
  assert.equal(readFileSync(out).subarray(0, 5).toString(), '%PDF-')
})

await step('no uncaught errors', async () => {
  assert.deepEqual(pageErrors, [])
})

// Close without prompting.
await app.evaluate(({ BrowserWindow }) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.session && w.destroy()
})
await app.close().catch(() => {})

console.log(results.join('\n'))
if (consoleErrors.length) console.log(`\nConsole errors (${consoleErrors.length}):\n  ` + consoleErrors.slice(0, 30).join('\n  '))
console.log(`\nScreenshots: ${shotsDir}`)
if (keep) console.log(`Temp folder: ${tmp}`)
else rmSync(tmp, { recursive: true, force: true })
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
