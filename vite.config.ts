import { resolve, sep } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { loadCourse, loadLibrary } from './scripts/course.ts'

// Compile the Markdown library at build time so Pages and offline readers need no file requests.
function courseContent(): Plugin {
  const folder = resolve('content')
  const library = resolve('library')
  const id = '\0virtual:course'
  return {
    name: 'course-content',
    resolveId(source) {
      if (source === 'virtual:course') return id
    },
    load(source) {
      if (source !== id) return
      const course = loadCourse(folder)
      return (
        'export default ' +
        JSON.stringify(course) +
        '; export const library=' +
        JSON.stringify(loadLibrary(library, course))
      )
    },
    configureServer(server) {
      server.watcher.add([folder, library])
      server.watcher.on('all', (_, file) => {
        if ((!file.startsWith(folder + sep) && !file.startsWith(library + sep)) || !file.endsWith('.md'))
          return
        const mod = server.moduleGraph.getModuleById(id)
        if (mod) server.moduleGraph.invalidateModule(mod)
        server.ws.send({ type: 'full-reload' })
      })
    },
  }
}
export default defineConfig({
  root: 'src',
  base: './',
  plugins: [courseContent(), react(), viteSingleFile()],
  build: { outDir: '../dist', emptyOutDir: true },
})
