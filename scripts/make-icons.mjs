// Generates the app icons from an SVG: `npm run icons` (runs under Electron to rasterize).
//   build/icon.svg      source artwork
//   build/icon.png      1024×1024 macOS-style icon (inset squircle with shadow); electron-builder makes the .icns
//   build/icon-win.png  1024×1024 full-bleed icon for Windows; electron-builder makes the .ico
import { app, BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'build')

// The Markdown mark ("M↓", public domain), in a 155×68 box starting at (30, 30).
const MARK = 'M30 98V30h20l20 25 20-25h20v68H90V59L70 84 50 59v39zM155 98l-30-33h20V30h20v35h20z'

function iconSvg({ inset, radius, markWidth, shadow }) {
  const size = 1024 - inset * 2
  const scale = markWidth / 155
  const tx = 512 - 107.5 * scale
  const ty = 512 - 64 * scale
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#7c6cff"/>
      <stop offset="1" stop-color="#4f46e5"/>
    </linearGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".35"/>
      <stop offset=".25" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#1e1b4b" flood-opacity=".35"/>
    </filter>
  </defs>
  <rect x="${inset}" y="${inset}" width="${size}" height="${size}" rx="${radius}" fill="url(#bg)"${shadow ? ' filter="url(#shadow)"' : ''}/>
  <rect x="${inset + 2}" y="${inset + 2}" width="${size - 4}" height="${size - 4}" rx="${radius - 2}" fill="none" stroke="url(#rim)" stroke-width="4"/>
  <path d="${MARK}" fill="#fff" transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(4)})"/>
</svg>
`
}

const mac = iconSvg({ inset: 100, radius: 185, markWidth: 500, shadow: true })
const win = iconSvg({ inset: 32, radius: 180, markWidth: 600, shadow: false })

async function rasterize(page, svg, size) {
  const dataUrl = await page.executeJavaScript(`(async () => {
    const img = new Image()
    img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))}
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ${size}
    canvas.getContext('2d').drawImage(img, 0, 0, ${size}, ${size})
    return canvas.toDataURL('image/png')
  })()`)
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
}

app.whenReady().then(async () => {
  try {
    mkdirSync(outDir, { recursive: true })
    const window = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
    await window.loadURL('data:text/html,<!doctype html><title>icons</title>')
    writeFileSync(join(outDir, 'icon.svg'), mac)
    writeFileSync(join(outDir, 'icon.png'), await rasterize(window.webContents, mac, 1024))
    writeFileSync(join(outDir, 'icon-win.png'), await rasterize(window.webContents, win, 1024))
    console.log(`Icons written to ${outDir}`)
    app.exit(0)
  } catch (err) {
    console.error(err)
    app.exit(1)
  }
})
