import { copyFile } from 'node:fs/promises'
// GitHub Pages serves the root of main in this repository.
await copyFile('dist/index.html', 'index.html')
