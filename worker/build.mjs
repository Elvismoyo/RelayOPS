// Package the Vite output for the private edge host. Firebase uses dist/ directly.
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { build } from '../server/node_modules/esbuild/lib/main.js'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const output = resolve(root, 'dist')
const mime = {
  '.html': 'text/html;charset=utf-8',
  '.woff': 'font/woff',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.css': 'text/css',
  '.js': 'text/javascript',
}
const assets = {}
for (const file of await readdir(output, { recursive: true })) {
  const type = mime[extname(file)]
  if (!type || file.startsWith('server/')) continue
  assets['/' + file] = [type, (await readFile(resolve(output, file))).toString('base64')]
}
if (!assets['/index.html']) throw Error('Build the frontend first.')
const bundle = await build({
  entryPoints: [resolve(root, 'worker/index.ts')],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  minify: true,
  target: 'es2022',
  define: { __ASSETS__: JSON.stringify(assets) },
  write: false,
})
await mkdir(resolve(output, 'server'), { recursive: true })
await writeFile(resolve(output, 'server/index.js'), bundle.outputFiles[0].contents)
