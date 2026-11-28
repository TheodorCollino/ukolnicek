import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// PREVIEW=1 sestaví vše do jednoho HTML souboru (náhled jako artifact).
export default defineConfig({
  base: './',
  plugins: process.env.PREVIEW ? [react(), viteSingleFile()] : [react()],
  build: { outDir: process.env.PREVIEW ? 'dist-preview' : 'dist' },
  test: { globals: true, environment: 'node' },
})
