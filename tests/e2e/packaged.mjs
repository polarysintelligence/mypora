// Smoke test for a packaged build (npm run dist:dir): checks what only breaks once the app is packaged —
// resources inside the asar, lazy-loaded renderers (WebAssembly, workers), fonts, and exporting.
//
//   node tests/e2e/packaged.mjs [path/to/Mypora executable]
import { _electron as electron } from 'playwright'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

function defaultExecutable() {
  const release = join(root, 'release', version)
  if (process.platform === 'darwin') return join(release, process.arch === 'x64' ? 'mac' : `mac-${process.arch}`, 'Mypora.app', 'Contents', 'MacOS', 'Mypora')
  if (process.platform === 'win32') return join(release, process.arch === 'x64' ? 'win-unpacked' : `win-${process.arch}-unpacked`, 'Mypora.exe')
  return join(release, process.arch === 'x64' ? 'linux-unpacked' : `linux-${process.arch}-unpacked`, 'mypora')
}

const executable = process.argv[2] ? resolve(process.argv[2]) : defaultExecutable()
if (!existsSync(executable)) {
  console.error(`Packaged app not found: ${executable}\nBuild it first: npm run dist:dir`)
  process.exit(1)
}

const shotsDir = join(root, 'test-results', 'packaged')
rmSync(shotsDir, { recursive: true, force: true })
mkdirSync(shotsDir, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'mypora-packaged-'))
const docPath = join(tmp, 'Reference.md')
copyFileSync(join(root, 'resources', 'en', 'reference.md'), docPath)

// The checks look for English text, whatever the system language is.
mkdirSync(join(tmp, 'profile'), { recursive: true })
writeFileSync(join(join(tmp, 'profile'), 'mypora-settings.json'), JSON.stringify({ settings: { language: 'en', welcomeShown: true } }))

const results = []
const errors = []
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
  executablePath: executable,
  args: [docPath],
  env: { ...process.env, MYPORA_USER_DATA: join(tmp, 'profile'), MYPORA_NO_SINGLE_INSTANCE: '1' },
  timeout: 30_000
})
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(String(e?.stack ?? e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
}
app.on('window', watch)
const win = await app.firstWindow()
watch(win)

await app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows()[0]
  w.setContentSize(1280, 860)
  w.center()
})

const sendCommand = (command) =>
  app.evaluate(({ BrowserWindow }, command) => {
    BrowserWindow.getAllWindows()[0].webContents.send('menu:command', { command })
  }, command)

// Save dialogs are answered with a file of the requested type, so a slow export can't land in another step's file.
const exportPaths = { html: join(tmp, 'export.html'), pdf: join(tmp, 'export.pdf') }
await app.evaluate(({ dialog }, paths) => {
  // The reference has a PlantUML diagram: answer the permission question with "Export Without Sending".
  dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
  dialog.showSaveDialog = async (...args) => {
    const ext = args.find((a) => a?.filters)?.filters[0]?.extensions[0]
    return paths[ext] ? { canceled: false, filePath: paths[ext] } : { canceled: true, filePath: '' }
  }
}, exportPaths)

async function waitForFile(path, minBytes, timeout) {
  const start = Date.now()
  while ((!existsSync(path) || readFileSync(path).length < minBytes) && Date.now() - start < timeout) await new Promise((r) => setTimeout(r, 200))
  assert.ok(existsSync(path), `${path} written`)
  return readFileSync(path)
}

await step('window opens the document', async () => {
  await win.waitForSelector('html.mp-ready', { timeout: 20_000 })
  await win.waitForSelector('.cm-editor.mp-live')
  assert.ok((await win.locator('.cm-content').textContent()).includes('Markdown Reference'), 'document content')
})

// Scroll through the whole document so every lazily rendered block gets drawn once.
const features = {
  'syntax highlighting': '.mp-code-line [class*="tok-"]',
  'KaTeX math': '.mp-math-block .katex',
  image: '.mp-image img',
  table: '.mp-td',
  Mermaid: '.mp-diagram-mermaid svg',
  Graphviz: '.mp-diagram-graphviz svg',
  'flowchart.js': '.mp-diagram-flowchart svg',
  ECharts: '.mp-diagram-echarts svg, .mp-diagram-echarts canvas',
  Markmap: '.mp-diagram-markmap svg',
  'ABC notation': '.mp-diagram-abc svg',
  'HTML block': '.mp-html-block details'
}
const found = new Set()
const renderErrors = []

// Waits until CodeMirror has handled the scroll and drawn the new viewport, however long that takes.
// The timer is a fallback for windows that don't get animation frames (e.g. occluded on a CI desktop).
const settle = () =>
  win.evaluate(
    () =>
      new Promise((r) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))
        setTimeout(r, 2000)
      })
  )
const scrollHeight = () => win.evaluate(() => document.querySelector('.cm-scroller').scrollHeight)

await step('every block type renders', async () => {
  const missing = () => Object.keys(features).filter((f) => !found.has(f))
  // CodeMirror parses in the background on a time budget. On a slow machine the first pass can scroll past
  // blocks before they are parsed, so a second pass looks for whatever is still missing.
  for (let pass = 0; pass < 2 && missing().length; pass++) {
    // Rendered diagrams make the document taller, so the height is read again on every step.
    for (let top = 0; top < (await scrollHeight()) + 800; top += 500) {
      await win.evaluate((top) => (document.querySelector('.cm-scroller').scrollTop = top), top)
      await settle()
      // Renderers compile on first use, which can take a while on slow CI runners or under emulation.
      await win.waitForFunction(() => !document.querySelector('.mp-diagram-loading'), null, { timeout: 120_000 })
      await settle()
      const state = await win.evaluate((features) => {
        const hit = Object.entries(features)
          .filter(([, sel]) => document.querySelector(sel))
          .map(([name]) => name)
        const errs = [...document.querySelectorAll('.mp-diagram:not(.mp-diagram-plantuml) .mp-render-error, .mp-math-error')].map((e) => e.textContent)
        return { hit, errs }
      }, features)
      state.hit.forEach((f) => found.add(f))
      renderErrors.push(...state.errs)
    }
  }
  assert.deepEqual(missing(), [], `not rendered: ${missing().join(', ')}`)
  assert.deepEqual([...new Set(renderErrors)], [], 'render errors')
})

await step('KaTeX fonts load from the package', async () => {
  const loaded = await win.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].filter((f) => f.family.includes('KaTeX') && f.status === 'loaded').length
  })
  assert.ok(loaded > 0, 'KaTeX fonts loaded')
})

await step('export HTML', async () => {
  await sendCommand('export-html')
  const html = String(await waitForFile(exportPaths.html, 1000, 120_000))
  assert.match(html, /<h1[^>]*>Markdown Reference<\/h1>/)
  assert.match(html, /class="katex/)
  assert.match(html, /<svg/)
})

await step('export PDF', async () => {
  await sendCommand('export-pdf')
  const pdf = await waitForFile(exportPaths.pdf, 10_000, 120_000)
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
})

await step('Help › Markdown Reference opens from the package', async () => {
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu().getMenuItemById('help:reference').click()
  })
  const start = Date.now()
  while (app.windows().length < 2 && Date.now() - start < 15_000) await new Promise((r) => setTimeout(r, 200))
  const ref = app.windows().find((w) => w !== win)
  assert.ok(ref, 'reference window opened')
  await ref.waitForSelector('html.mp-ready', { timeout: 20_000 })
  const text = await ref.evaluate(() => document.querySelector('.cm-content').textContent)
  assert.ok(text.includes('Inline formatting'), 'reference content loaded')
  assert.ok(!text.includes('could not be found'), 'reference file found in the package')
  await ref.screenshot({ path: join(shotsDir, 'reference.png') })
})

await step('no errors', async () => {
  const relevant = errors.filter((e) => !/plantuml|Autofill|net::ERR_INTERNET_DISCONNECTED/i.test(e))
  assert.deepEqual(relevant, [])
})

await win.screenshot({ path: join(shotsDir, 'document.png') }).catch(() => {})
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {})
await app.close().catch(() => {})
rmSync(tmp, { recursive: true, force: true })

console.log(`Packaged app: ${executable}`)
console.log(results.join('\n'))
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
