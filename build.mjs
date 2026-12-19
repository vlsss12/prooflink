import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { copyFileSync, mkdirSync } from 'node:fs'
mkdirSync('dist', { recursive: true })
for (const [file, name] of Object.entries({
  'app/index.html': 'index.html',
  'app/style.css': 'style.css',
  'assets/link.png': 'link.png',
  'assets/icon.svg': 'icon.svg',
  'node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2':
    'manrope.woff2',
}))
  copyFileSync(file, 'dist/' + name)
execFileSync(fileURLToPath(new URL('./node_modules/.bin/esbuild', import.meta.url)), [
  'app/main.js', '--bundle', '--splitting', '--format=esm', '--outdir=dist',
  '--minify', '--target=es2022', '--drop:console', '--define:process.env.NODE_ENV="production"',
], { stdio: 'inherit' })
