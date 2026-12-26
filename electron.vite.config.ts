import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import { thirdPartyLicenses } from './scripts/third-party-licenses'

const shared = { '@shared': resolve(__dirname, 'src/shared') }

export default defineConfig({
  main: {
    plugins: [thirdPartyLicenses({ expectNone: true })],
    resolve: { alias: shared }
  },
  preload: {
    plugins: [thirdPartyLicenses({ expectNone: true })],
    resolve: { alias: shared }
  },
  renderer: {
    plugins: [thirdPartyLicenses()],
    resolve: { alias: shared },
    build: {
      chunkSizeWarningLimit: 6000,
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html') }
      }
    }
  }
})
