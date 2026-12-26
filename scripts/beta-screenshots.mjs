// Takes the screenshots in docs/beta/capturas (light and dark, Spanish and English) with made-up documents
// and a temporary profile.
//
//   node scripts/beta-screenshots.mjs [path/to/Mypora executable]     default: the built app (npm run build)
import { _electron as electron } from 'playwright'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const executable = process.argv[2] ? resolve(process.argv[2]) : null
const out = join(root, 'docs', 'beta', 'capturas')
mkdirSync(out, { recursive: true })

const CONTENT = {
  es: {
    names: { light: 'claro', dark: 'oscuro', document: 'documento', book: 'libro', welcome: 'bienvenida', permission: 'permiso-plantuml' },
    folder: 'Mis documentos',
    files: ['Viaje a Lisboa.md', 'Recetas de la abuela.md', 'Apuntes de Biología.md', 'El faro de sal.md'],
    trip: `# Viaje a Lisboa

Cuatro días en abril con **Marta** y **Julián**. Presupuesto: ==600 € por persona==.

## Antes de salir

- [x] Reservar el tren
- [x] Pedir los días libres
- [ ] Comprar un adaptador

## Plan

| Día | Mañana | Tarde |
| --- | --- | --- |
| Jueves | Llegada y paseo por Alfama | Mirador de Gracia |
| Viernes | Museo del Azulejo | Tranvía 28 |
| Sábado | Excursión a Sintra | Cena con fado |

> [!TIP]
> El tranvía va casi vacío antes de las nueve.
`,
    book: `# El faro de sal

*Novela. Segundo borrador*

[toc]

## Capítulo 1. La llegada

La barca dejó a Inés en el muelle cuando ya no quedaba luz. Llevaba una maleta, un paraguas roto y la carta de su tío, doblada en cuatro.[^1]

—Llega usted tarde —dijo una voz desde la escalera—. El faro se enciende a las siete.

## Capítulo 2. La lámpara

Durante la noche, el viento cambió tres veces de opinión. Inés contó los escalones: ciento doce.

### La carta

> Cuida la lámpara y no preguntes por el sótano.

## Capítulo 3. El sótano

Tardó seis días en preguntar.

[^1]: La carta aparece completa al final del libro.
`,
    uml: `# Pedido de la librería

Cómo funciona un pedido, paso a paso.

\`\`\`plantuml
Clienta -> Librería: Pide un libro
Librería --> Clienta: Avisa cuando llega
\`\`\`
`
  },
  en: {
    names: { light: 'light', dark: 'dark', document: 'document', book: 'book', welcome: 'welcome', permission: 'plantuml-permission' },
    folder: 'My documents',
    files: ['Trip to Lisbon.md', 'Grandma’s recipes.md', 'Biology notes.md', 'The Salt Lighthouse.md'],
    trip: `# Trip to Lisbon

Four days in April with **Martha** and **Julian**. Budget: ==€600 each==.

## Before we leave

- [x] Book the train
- [x] Ask for the days off
- [ ] Buy an adapter

## Plan

| Day | Morning | Afternoon |
| --- | --- | --- |
| Thursday | Arrive and walk around Alfama | Graça viewpoint |
| Friday | Tile Museum | Tram 28 |
| Saturday | Day trip to Sintra | Dinner with fado |

> [!TIP]
> The tram is almost empty before nine.
`,
    book: `# The Salt Lighthouse

*A novel. Second draft*

[toc]

## Chapter 1. The Arrival

The boat left Agnes on the pier when the light was gone. She carried a suitcase, a broken umbrella and her uncle’s letter, folded in four.[^1]

“You’re late,” said a voice from the stairs. “The lamp is lit at seven.”

## Chapter 2. The Lamp

During the night the wind changed its mind three times. Agnes counted the steps: a hundred and twelve.

### The letter

> Look after the lamp, and don’t ask about the cellar.

## Chapter 3. The Cellar

It took her six days to ask.

[^1]: The full letter is at the end of the book.
`,
    uml: `# Bookshop order

How an order works, step by step.

\`\`\`plantuml
Customer -> Bookshop: Orders a book
Bookshop --> Customer: Says when it arrives
\`\`\`
`
  }
}

for (const [language, c] of Object.entries(CONTENT)) {
  const tmp = mkdtempSync(join(tmpdir(), 'mypora-shots-'))
  const folder = join(tmp, c.folder)
  mkdirSync(folder)
  c.files.forEach((name, i) => writeFileSync(join(folder, name), i === 0 ? c.trip : i === 3 ? c.book : `# ${name.slice(0, -3)}\n`))
  const uml = join(tmp, language === 'es' ? 'Pedido.md' : 'Order.md')
  writeFileSync(uml, c.uml)
  for (const mode of ['light', 'dark']) {
    const shoot = async (name, args, settings, prepare = async () => {}) => {
      const profile = mkdtempSync(join(tmp, 'profile-'))
      writeFileSync(join(profile, 'mypora-settings.json'), JSON.stringify({ settings: { language, theme: mode === 'dark' ? 'night' : 'github', spellcheck: false, welcomeShown: true, ...settings } }))
      const app = await electron.launch({
        ...(executable ? { executablePath: executable, args } : { args: [root, ...args] }),
        env: { ...process.env, MYPORA_USER_DATA: profile, MYPORA_NO_SINGLE_INSTANCE: '1' },
        timeout: 60_000
      })
      const win = await app.firstWindow()
      await win.waitForSelector('html.mp-ready', { timeout: 60_000 })
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 780))
      await prepare(win)
      await win.waitForTimeout(900)
      await win.screenshot({ path: join(out, `${language}-${c.names[mode]}-${c.names[name]}.png`), caret: 'hide' })
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {})
      await app.close().catch(() => {})
    }
    const cursorIn = (text) => (win) => win.locator('.cm-line', { hasText: text }).last().click({ position: { x: 40, y: 12 } })
    await shoot('document', [join(folder, c.files[0])], { sidebarVisible: true }, cursorIn(language === 'es' ? 'Cuatro días' : 'Four days'))
    await shoot('book', [join(folder, c.files[3])], { sidebarVisible: true, sidebarTab: 'outline' }, cursorIn(language === 'es' ? 'La barca' : 'The boat'))
    await shoot('welcome', [], { welcomeShown: false })
    await shoot('permission', [uml], {}, async (win) => {
      await win.waitForSelector('.mp-permission')
      await cursorIn(language === 'es' ? 'Cómo funciona' : 'How an order')(win)
    })
  }
  rmSync(tmp, { recursive: true, force: true })
}
console.log(`Screenshots: ${out}`)
