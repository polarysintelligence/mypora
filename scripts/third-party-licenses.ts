// Collects the licenses of everything the build bundles into `licenses.html` (Help › Licenses).
//
// npm packages are found from the modules that end up in the bundle, and their texts are read from the package.
// Software hidden inside those packages, fonts, Electron's frameworks and the Windows installer's plug-ins are
// listed by hand in licenses/components.json. The build fails if a package has no license text or a license that
// hasn't been reviewed: that means deciding whether it may be shipped, then adding it to REVIEWED.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

const root = process.cwd()

const REVIEWED = new Set(['MIT', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '(MPL-2.0 OR Apache-2.0)', 'EPL-2.0'])

/** Packages whose package.json has no license field, checked by hand. */
const LICENSE_FIELD: Record<string, string> = { khroma: 'MIT' }

/** Copyleft licenses ask to say where the source code is. */
const SOURCE: Record<string, { source: string; note: string }> = {
  elkjs: {
    source: 'https://github.com/kieler/elkjs/tree/0.9.3',
    note: 'Unmodified. The complete source code is available at the address above, and that of the Eclipse Layout Kernel it is built from at https://github.com/eclipse/elk.'
  }
}

interface Component {
  group: 'app' | 'fonts' | 'runtime' | 'installer'
  name: string
  version: string
  license: string
  url: string
  /** The component this one is part of. */
  inside?: string
  source?: string
  note?: string
  texts: string[]
}

const GROUPS: [Component['group'], string][] = [
  ['app', 'Libraries'],
  ['fonts', 'Fonts'],
  ['runtime', 'Electron'],
  ['installer', 'Windows installer']
]

const read = (path: string): string => readFileSync(path, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd()

function packageDir(id: string): string | null {
  const m = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id.replace(/^\0/, '').split('?')[0])
  return m && resolve(root, 'src', 'renderer', m[1])
}

function licenseFiles(dir: string): string[] {
  const own = readdirSync(dir)
    .filter((f) => /^(licen[sc]e|copying|notice|copyright)/i.test(f) && !/\.(m?js|ts)$/i.test(f) && !/^licenses$/i.test(f) && !/MPL/.test(f))
    .map((f) => join(dir, f))
  const nested = join(dir, 'licenses')
  return existsSync(nested) ? [...own, ...readdirSync(nested).map((f) => join(nested, f))] : own
}

function manualComponents(): Component[] {
  const list = JSON.parse(read(join(root, 'licenses', 'components.json'))) as Component[]
  return list.map((c) => ({ ...c, texts: c.texts.map((t) => read(join(root, 'licenses', 'texts', `${t}.txt`))) }))
}

function npmComponent(dir: string, manual: Component[]): Component | null {
  const pkg = JSON.parse(read(join(dir, 'package.json')))
  if (manual.some((c) => c.name === pkg.name && !c.inside)) return null
  const license = pkg.license ?? LICENSE_FIELD[pkg.name]
  if (!REVIEWED.has(license)) throw new Error(`${pkg.name}: license “${license}” has not been reviewed (scripts/third-party-licenses.ts)`)
  const texts = licenseFiles(dir).map(read)
  if (!texts.length) throw new Error(`${pkg.name}: no license text found; add it to licenses/components.json`)
  return { group: 'app', name: pkg.name, version: pkg.version, license, url: `https://www.npmjs.com/package/${pkg.name}`, texts, ...SOURCE[pkg.name] }
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const link = (url: string): string => `<a href="${esc(url)}">${esc(url)}</a>`

function page(components: Component[]): string {
  const electron = join(root, 'node_modules', 'electron')
  const own: Component = {
    group: 'runtime',
    name: 'Electron',
    version: JSON.parse(read(join(electron, 'package.json'))).version,
    license: 'MIT',
    url: 'https://www.electronjs.org',
    note: 'Chromium, Node.js, FFmpeg and the rest of the software in Electron have their own page: Help › Licenses › Electron and Chromium.',
    texts: [read(join(electron, 'LICENSE'))]
  }
  const all = [...components, own].sort((a, b) => a.name.replace(/^@/, '').localeCompare(b.name.replace(/^@/, ''), 'en'))
  let toc = ''
  let body = ''
  let n = 0
  for (const [group, title] of GROUPS) {
    toc += `<h2>${title}</h2><ul>`
    body += `<h2>${title}</h2>`
    for (const c of all.filter((x) => x.group === group)) {
      const id = `c${++n}`
      const name = esc(`${c.name} ${c.version}`.trim())
      toc += `<li><a href="#${id}">${name}</a> <small>${esc(c.license)}</small></li>`
      body +=
        `<section id="${id}"><h3>${name}</h3><p>${esc(c.license)}${c.inside ? ` · part of ${esc(c.inside)}` : ''}<br>${link(c.url)}` +
        `${c.source ? `<br>Source code: ${link(c.source)}` : ''}${c.note ? `<br>${esc(c.note)}` : ''}</p>` +
        `${c.texts.map((t) => `<pre>${esc(t)}</pre>`).join('')}</section>\n`
    }
    toc += '</ul>'
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Licenses</title><style>
:root { color-scheme: light dark }
body { font: 14px/1.5 system-ui, sans-serif; max-width: 760px; margin: 0 auto; padding: 24px; overflow-wrap: anywhere }
ul { columns: 2; padding-left: 18px } small { opacity: .7 }
pre { white-space: pre-wrap; font-size: 12px; padding: 12px; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 6px }
</style></head><body>
<h1>Licenses</h1>
<p>Mypora is free software under the MIT license. It includes the software and fonts listed here, each under its own license.</p>
<section id="mypora"><h2>Mypora</h2><pre>${esc(read(join(root, 'LICENSE')))}</pre></section>
<nav>${toc}</nav>
${body}</body></html>
`
}

export function thirdPartyLicenses(options: { expectNone?: boolean } = {}): Plugin {
  return {
    name: 'third-party-licenses',
    apply: 'build',
    generateBundle(_output, bundle) {
      const dirs = new Set<string>()
      for (const file of Object.values(bundle)) {
        const ids =
          file.type === 'asset'
            ? file.originalFileNames
            : Object.entries(file.modules).filter(([, m]) => m.renderedLength > 0).map(([id]) => id)
        for (const id of ids) {
          const dir = packageDir(id)
          if (dir) dirs.add(dir)
        }
      }
      if (options.expectNone) {
        if (dirs.size) throw new Error(`Bundled without a license notice: ${[...dirs].join(', ')}`)
        return
      }
      if (dirs.size < 50) throw new Error('Too few packages found: the license list would be incomplete')
      const manual = manualComponents()
      const seen = new Map<string, Component>()
      for (const dir of dirs) {
        const c = npmComponent(dir, manual)
        if (c) seen.set(`${c.name}@${c.version}`, c)
      }
      this.emitFile({ type: 'asset', fileName: 'licenses.html', source: page([...manual, ...seen.values()]) })
    }
  }
}
