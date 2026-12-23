import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { zipDirectory } from './zip-directory.mjs'

// Explicit config avoids Vite's private gateway and .env loading in this build.
const clientDirectory = path.resolve('build/public-client')
await build({
  configFile: false, envDir: false, plugins: [react()],
  define: { 'import.meta.env.VITE_PUBLIC_DEMO': JSON.stringify('true'), 'import.meta.env.VITE_GITHUB_REPOSITORY': JSON.stringify('NathanMabasa/veycord-sentinel') },
  build: { outDir: clientDirectory, emptyOutDir: true, sourcemap: false },
})

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.zip': 'application/zip' }
const publicGuides = ['WEB-APP-INTEGRATION.md', 'WORDPRESS-INTEGRATION.md', 'OSV-SCANNER-INTEGRATION.md', 'COLLECTORS.md', 'PRIVATE-WORKSPACE.md', 'PRIVATE-API.md']
await mkdir(path.join(clientDirectory, 'docs'), { recursive: true })
for (const guide of publicGuides) await copyFile(path.resolve('docs', guide), path.join(clientDirectory, 'docs', guide))
// Built from the committed plugin source so the published download always matches what is reviewed in Git.
const wordpressDownloadPath = path.join(clientDirectory, 'downloads', 'veycord-sentinel-wordpress-0.1.1.zip')
await mkdir(path.dirname(wordpressDownloadPath), { recursive: true })
await writeFile(wordpressDownloadPath, await zipDirectory('integrations/wordpress/veycord-sentinel', 'veycord-sentinel'))
types['.md'] = 'text/markdown; charset=utf-8'
types['.txt'] = 'text/plain; charset=utf-8'
await writeFile(path.join(clientDirectory, 'robots.txt'), 'User-agent: *\nDisallow: /api/\n')
// RFC 9116 asks for an expiry under a year; each deploy renews it, so a stale build is visible as expired.
const securityExpires = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
await mkdir(path.join(clientDirectory, '.well-known'), { recursive: true })
await writeFile(path.join(clientDirectory, '.well-known', 'security.txt'), [
  'Contact: https://github.com/NathanMabasa/veycord-sentinel/security/advisories/new',
  `Expires: ${securityExpires}`,
  'Policy: https://github.com/NathanMabasa/veycord-sentinel/blob/main/SECURITY.md',
  'Canonical: https://veycordsentinel.com/.well-known/security.txt',
  'Preferred-Languages: en',
  '',
].join('\n'))
const assets = Object.create(null)
async function collect(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = `${prefix}/${entry.name}`
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) await collect(filename, relative)
    else if (entry.isFile() && types[path.extname(entry.name)]) assets[relative] = { base64: (await readFile(filename)).toString('base64'), contentType: types[path.extname(entry.name)] }
    else if (entry.name !== '_headers') throw new Error(`Unsupported public asset: ${relative}`)
  }
}
await collect(clientDirectory)
await rm('dist', { recursive: true, force: true })
await build({
  configFile: false, envDir: false, publicDir: false,
  plugins: [{ name: 'public-assets', resolveId: id => id === 'virtual:sentinel-public-assets' ? '\0sentinel-public-assets' : undefined, load: id => id === '\0sentinel-public-assets' ? `export default ${JSON.stringify(assets)}` : undefined }],
  build: { outDir: 'dist/server', emptyOutDir: true, sourcemap: false, target: 'es2022', minify: true,
    lib: { entry: 'server/public-worker.ts', formats: ['es'], fileName: () => 'index.js' },
  },
})
const worker = await readFile('dist/server/index.js')
if (worker.length > 8 * 1024 * 1024) throw new Error('Public Worker exceeds the conservative 8 MiB artifact budget')
let manifest = { d1: null, r2: null }
try { manifest = JSON.parse(await readFile('.openai/hosting.json', 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
if (manifest.static) throw new Error('Public API deployment requires a Worker, not static-only hosting')
await mkdir('dist/.openai', { recursive: true })
await writeFile('dist/.openai/hosting.json', `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`Public Worker built: ${Object.keys(assets).length} assets, ${worker.length} bytes; no database bindings.`)
