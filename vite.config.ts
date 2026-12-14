import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// One self-contained artifact works on Pages subpaths and directly over file://.
export default defineConfig({
  root: 'src',
  base: './',
  plugins: [react(), viteSingleFile()],
  build: { outDir: '../dist', emptyOutDir: true },
})
