import { build } from 'esbuild'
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
await build({
  entryPoints: ['app/main.js'],
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  drop: ['console'],
  define: { 'process.env.NODE_ENV': '"production"' },
})
