import { defineConfig, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import pkg from './package.json'

const BUILD = new Date().toISOString()
/** Verze nahoře u názvu (1.0.0 → 1.0). Při každé úpravě aplikace ji zvyš v package.json. */
const VERSION = pkg.version.replace(/\.0$/, '')

/** version.json vedle aplikace: podle něj se aplikace na ploše iPhonu sama obnoví. */
const versionFile = (): Plugin => ({
  name: 'version-file',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD }) }) },
})

// PREVIEW=1 sestaví vše do jednoho HTML souboru (náhled jako artifact).
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD), __VERSION__: JSON.stringify(VERSION) },
  plugins: process.env.PREVIEW ? [react(), viteSingleFile()] : [react(), versionFile()],
  build: { outDir: process.env.PREVIEW ? 'dist-preview' : 'dist' },
  test: { globals: true, environment: 'node' },
})
