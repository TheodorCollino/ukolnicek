import { defineConfig, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

const BUILD = new Date().toISOString()
/** Verze nahoře u názvu: 1.<číslo nasazení>, při každém nasazení se zvýší sama. */
const VERSION = process.env.GITHUB_RUN_NUMBER ? `1.${process.env.GITHUB_RUN_NUMBER}` : 'dev'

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
