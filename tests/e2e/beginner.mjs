// First-use test, with the mouse and keyboard only: a new user starts Mypora, follows the welcome document,
// formats text without Markdown, exports a PDF and meets a PlantUML diagram. No request may leave the
// computer without permission (all http(s) requests are recorded and cancelled).
//
//   node tests/e2e/beginner.mjs                     the built app (npm run build)
//   node tests/e2e/beginner.mjs path/to/executable  a packaged app
import { _electron as electron } from 'playwright'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const executable = process.argv[2] ? resolve(process.argv[2]) : null
const shotsDir = join(root, 'test-results', executable ? 'beginner-packaged' : 'beginner')
rmSync(shotsDir, { recursive: true, force: true })
mkdirSync(shotsDir, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'mypora-beginner-'))
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const errors = []
let failed = 0

async function step(name, fn) {
  try {
    await fn()
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failed++
    console.log(`  ✗ ${name}\n      ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n      ')}`)
  }
}

async function launch(profile, args = []) {
  const app = await electron.launch({
    ...(executable ? { executablePath: executable, args } : { args: [root, ...args] }),
    env: { ...process.env, MYPORA_USER_DATA: join(tmp, profile), MYPORA_NO_SINGLE_INSTANCE: '1' },
    timeout: 60_000
  })
  await app.evaluate(({ session }) => {
    globalThis.requests = []
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, done) => {
      globalThis.requests.push(d.url)
      done({ cancel: true })
    })
  })
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push(String(e?.stack ?? e)))
  await win.waitForSelector('html.mp-ready', { timeout: 60_000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 800))
  return { app, win }
}
const requests = (app) => app.evaluate(() => globalThis.requests)
const clickMenu = (app, id) => app.evaluate(({ Menu, BrowserWindow }, id) => {
  const item = Menu.getApplicationMenu().getMenuItemById(id)
  item.click(undefined, BrowserWindow.getAllWindows()[0])
}, id)
const topMenus = (app) => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label))
const quit = async (app) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {})
  await app.close().catch(() => {})
}
async function until(check, timeout = 60_000) {
  const start = Date.now()
  while (!(await check())) {
    if (Date.now() - start > timeout) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 200))
  }
}
/** What is saved is what counts: the document's Markdown, read back from the file. */
async function saveTo(app, win, path) {
  await app.evaluate(({ dialog }, path) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })), path)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', { command: 'save' }))
  await until(() => existsSync(path))
  await win.waitForTimeout(400)
  return readFileSync(path, 'utf8')
}
const press = (win, command) => win.click(`#toolbar [data-command="${command}"]`)

console.log('First launch')
{
  let { app, win } = await launch('new')
  const system = await app.evaluate(({ app }) => app.getPreferredSystemLanguages())
  await step('shows the welcome document, in the system language', async () => {
    const spanish = /^es/i.test(system.find((l) => /^(es|en)/i.test(l)) ?? 'en')
    const heading = await win.locator('.cm-line.mp-h1').first().textContent()
    assert.match(heading, spanish ? /Te damos la bienvenida/ : /Welcome to Mypora/)
    assert.equal(await win.evaluate(() => document.documentElement.lang), spanish ? 'es' : 'en')
    assert.doesNotMatch(heading, /#/, 'no Markdown symbols in sight')
    assert.ok(await win.locator('#toolbar').isVisible(), 'format bar')
    await win.screenshot({ path: join(shotsDir, '01-welcome.png') })
  })
  await step('language changes at once in Settings: menus, bar and document chrome', async () => {
    await win.locator('.cm-line.mp-h1').first().click()
    const choose = (lang) => win.selectOption('[data-setting="language"]', lang)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', { command: 'preferences' }))
    await win.waitForSelector('.ui-preferences')
    await choose('en')
    await win.locator('.ui-backdrop:not(.ui-closing) .ui-preferences .ui-dialog-title', { hasText: 'Settings' }).waitFor()
    await until(async () => (await topMenus(app)).includes('Insert'))
    await win.locator('.tb-style-label', { hasText: 'Heading 1' }).waitFor()
    await win.waitForTimeout(300)
    await choose('es')
    await win.locator('.ui-backdrop:not(.ui-closing) .ui-preferences .ui-dialog-title', { hasText: 'Ajustes' }).waitFor()
    await until(async () => (await topMenus(app)).includes('Insertar'))
    assert.equal(await win.locator('.tb-style-label').textContent(), 'Título 1')
    await win.waitForTimeout(300)
    await win.screenshot({ path: join(shotsDir, '02-settings.png') })
    await win.keyboard.press('Escape')
    await win.waitForSelector('.ui-preferences', { state: 'detached' })
  })
  await step('nothing was sent anywhere', async () => assert.deepEqual(await requests(app), []))
  await win.waitForTimeout(600)
  await quit(app)

  ;({ app, win } = await launch('new'))
  await step('second launch starts with an empty page and keeps the language', async () => {
    assert.equal(await win.locator('.cm-placeholder').textContent(), 'Empieza a escribir…')
  })
  await step('formats text with buttons only', async () => {
    await win.click('.cm-content')
    await win.click('.tb-style')
    await win.locator('.ui-menu-item', { hasText: 'Título 1' }).click()
    await win.keyboard.type('Viaje a Lisboa')
    await win.keyboard.press('Enter')
    await win.keyboard.type('Un texto importante')
    await win.keyboard.press('Shift+Alt+ArrowLeft')
    if (process.platform !== 'darwin') await win.keyboard.press('Shift+Control+ArrowLeft')
    await press(win, 'bold')
    await win.waitForTimeout(150)
    assert.ok(await win.locator('#toolbar [data-command="bold"].on').count(), 'bold is shown as active')
    await win.keyboard.press('End')
    await win.keyboard.press('Enter')
    await press(win, 'bullet-list')
    await win.keyboard.type('Pasteles')
    await win.keyboard.press('Enter')
    await win.keyboard.type('Tranvía')
    await win.keyboard.press('Enter')
    await win.keyboard.press('Enter')
    await press(win, 'link')
    await win.waitForSelector('.ui-link-form')
    await win.fill('.ui-link-form [name=text]', 'Más ideas')
    await win.fill('.ui-link-form [name=url]', 'example.com/lisboa')
    await win.screenshot({ path: join(shotsDir, '03-link.png') })
    await win.keyboard.press('Enter')
    await win.waitForSelector('.ui-link-form', { state: 'detached' })
    await win.waitForTimeout(150)
    await win.screenshot({ path: join(shotsDir, '04-formatted.png') })
  })
  await step('saves what was formatted', async () => {
    const text = await saveTo(app, win, join(tmp, 'Viaje.md'))
    assert.equal(text.trim(), '# Viaje a Lisboa\n\nUn texto **importante**\n\n- Pasteles\n- Tranvía\n\n[Más ideas](https://example.com/lisboa)')
  })
  await step('edits and removes a link with the dialog', async () => {
    await win.keyboard.press('ArrowLeft')
    await press(win, 'link')
    assert.equal(await win.inputValue('.ui-link-form [name=url]'), 'https://example.com/lisboa')
    await win.click('.ui-link-remove')
    await win.waitForSelector('.ui-link-form', { state: 'detached' })
    assert.match(await saveTo(app, win, join(tmp, 'Viaje.md')), /\n\nMás ideas\s*$/)
    await win.keyboard.press(`${mod}+z`)
  })
  await step('PDF button writes a PDF and offers to open it', async () => {
    const pdf = join(tmp, 'Viaje.pdf')
    await app.evaluate(({ dialog }, path) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })), pdf)
    await win.click('.tb-export')
    await until(() => existsSync(pdf) && readFileSync(pdf).length > 1000, 180_000)
    assert.equal(readFileSync(pdf).subarray(0, 5).toString(), '%PDF-')
    await win.locator('.ui-toast', { hasText: 'Viaje.pdf' }).getByRole('button', { name: 'Abrir' }).waitFor()
    await win.screenshot({ path: join(shotsDir, '05-pdf.png') })
  })
  await step('format bar can be hidden', async () => {
    await clickMenu(app, 'toggle-toolbar')
    await win.locator('#toolbar').waitFor({ state: 'hidden' })
    await clickMenu(app, 'toggle-toolbar')
    await win.locator('#toolbar').waitFor({ state: 'visible' })
  })
  await step('Help shows the licenses of everything included', async () => {
    const open = async (id, page, expected) => {
      await clickMenu(app, id)
      await until(() => app.evaluate(({ BrowserWindow }, page) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith(page) && !w.webContents.isLoading()), page))
      const { html, png } = await app.evaluate(async ({ BrowserWindow, net }, page) => {
        const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith(page))
        const html = await (await net.fetch(w.webContents.getURL())).text()
        await new Promise((r) => setTimeout(r, 1500))
        const png = (await w.webContents.capturePage()).toPNG().toString('base64')
        w.destroy()
        return { html, png }
      }, page)
      writeFileSync(join(shotsDir, `07${page.replace("/", "-")}.png`), Buffer.from(png, 'base64'))
      for (const text of expected) assert.ok(html.includes(text), `${page}: ${text}`)
    }
    await open('help:licenses', '/licenses.html', ['SIL OPEN FONT LICENSE', 'Eclipse Public License - v 2.0', 'GNU LESSER GENERAL PUBLIC LICENSE', 'Apache License', 'Electron contributors', 'KaTeX_Main'])
    await open('help:licenses-chromium', '/chromium-licenses.html', ['Chromium', 'FFmpeg', 'Node.js'])
  })
  await quit(app)
}

console.log('PlantUML permission')
{
  const doc = join(tmp, 'Diagrama.md')
  writeFileSync(doc, '# Diagrama\n\nTexto\n\n```plantuml\nAna -> Luis: secreto\n```\n')
  const profile = join(tmp, 'old')
  mkdirSync(profile)
  // A profile of an earlier version, where sending was on by default.
  writeFileSync(join(profile, 'mypora-settings.json'), JSON.stringify({ settings: { language: 'es', enableRemoteDiagrams: true }, recent: [] }))
  const { app, win } = await launch('old', [doc])
  const answerWith = (response) => app.evaluate(({ dialog }, response) => {
    globalThis.asked = []
    dialog.showMessageBox = async (...args) => {
      globalThis.asked.push(args.at(-1).message)
      return { response, checkboxChecked: false }
    }
  }, response)
  const exportHtml = async (name) => {
    const path = join(tmp, name)
    await app.evaluate(({ dialog }, path) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })), path)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', { command: 'export-html' }))
    return path
  }
  await step('asks before sending, even with a profile of an earlier version', async () => {
    await win.waitForSelector('.mp-permission')
    await win.waitForTimeout(1500)
    assert.match(await win.locator('.mp-permission').textContent(), /www\.plantuml\.com/)
    assert.equal(await win.locator('.mp-diagram img').count(), 0)
    assert.deepEqual(await requests(app), [])
    await win.screenshot({ path: join(shotsDir, '06-permission.png') })
  })
  await step('cancelling the export exports and sends nothing', async () => {
    await answerWith(2)
    const path = await exportHtml('cancelled.html')
    await until(() => app.evaluate(() => globalThis.asked.length === 1))
    await win.waitForTimeout(800)
    assert.ok(!existsSync(path))
    assert.deepEqual(await requests(app), [])
  })
  await step('exporting without permission keeps the text and sends nothing', async () => {
    await answerWith(0)
    const path = await exportHtml('private.html')
    await until(() => existsSync(path) && readFileSync(path, 'utf8').includes('</html>'))
    const html = readFileSync(path, 'utf8')
    assert.match(html, /Ana -&gt; Luis: secreto/)
    assert.doesNotMatch(html, /plantuml\.com/)
    assert.deepEqual(await requests(app), [])
  })
  await step('"this document" sends it, but the next document asks again', async () => {
    await win.click('.mp-permission [data-scope="document"]')
    await until(async () => (await requests(app)).length > 0)
    const urls = await requests(app)
    assert.ok(urls.every((u) => u.startsWith('https://www.plantuml.com/plantuml/svg/')), String(urls))
    assert.equal((await win.evaluate(() => window.mypora.getSettings())).plantumlConsent, 'ask')
    const n = urls.length
    writeFileSync(join(tmp, 'Otro.md'), '# Otro\n\n```plantuml\nEva -> Leo: otro\n```\n')
    await app.evaluate(({ BrowserWindow }, file) => BrowserWindow.getAllWindows()[0].webContents.send('file:load', file), { path: join(tmp, 'Otro.md'), content: readFileSync(join(tmp, 'Otro.md'), 'utf8'), mtimeMs: 0, encoding: 'utf8', eol: '\n' })
    await win.locator('.cm-line', { hasText: 'Otro' }).first().waitFor()
    await win.waitForSelector('.mp-permission')
    await win.waitForTimeout(800)
    assert.equal((await requests(app)).length, n)
  })
  await step('"always" is remembered, "never" sends nothing', async () => {
    await win.click('.mp-permission [data-scope="always"]')
    await until(async () => (await win.evaluate(() => window.mypora.getSettings())).plantumlConsent === 'allow')
    await until(async () => (await win.locator('.mp-permission').count()) === 0)
    await win.evaluate(() => window.mypora.setSettings({ plantumlConsent: 'deny' }))
    await win.waitForSelector('.mp-permission')
    assert.equal(await win.locator('.mp-permission button').count(), 0)
  })
  await quit(app)
}

await step('no page errors', async () => assert.deepEqual(errors, []))
rmSync(tmp, { recursive: true, force: true })
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
