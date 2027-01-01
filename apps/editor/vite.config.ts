import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { nodeFS } from '../../packages/core/src/node.ts'

const repo = resolve(import.meta.dirname, '../..')
/** Folder the browser version may read and write. The desktop app has no such limit. */
const projects = resolve(process.env.REVERIE_PROJECTS ?? join(repo, 'examples'))

/** Development-only file access, so the editor also runs in a normal browser. */
function devBackend(): Plugin {
  return {
    name: 'reverie-dev-backend', apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__reverie/', async (req, res) => {
        const done = (code: number, body: string | Uint8Array = '') => { res.statusCode = code; res.end(body) }
        try {
          // A custom header cannot be sent cross-site without CORS approval.
          if (req.method !== 'POST' || req.headers['x-reverie'] !== '1') return done(403)
          const url = new URL(req.url!, 'http://localhost'), op = url.pathname.slice(1), path = url.searchParams.get('path') ?? ''
          const dir = resolve(projects, url.searchParams.get('project') || '.')
          if (dir !== projects && !dir.startsWith(projects + sep)) return done(403, 'Outside the projects folder')
          const fs = nodeFS(dir), chunks: Buffer[] = []
          for await (const c of req) chunks.push(c as Buffer)
          if (op === 'projects') {
            const out: string[] = []
            for (const d of await nodeFS(projects).list('.')) if (await access(join(projects, d, 'project.json')).then(() => true, () => false)) out.push(d)
            return done(200, JSON.stringify(out))
          }
          if (op === 'list') return done(200, JSON.stringify(await fs.list(path)))
          if (op === 'read') return done(200, await fs.read(path))
          if (op === 'write') { await fs.write(path, Buffer.concat(chunks)); return done(200) }
          if (op === 'remove') { await fs.remove(path); return done(200) }
          if (op === 'mgba') {
            const child = spawn(process.env.MGBA ?? 'mgba-qt', [join(dir, 'build/game.gba')], { stdio: 'ignore', detached: true })
            child.on('error', (e) => done(500, `Could not start mGBA: ${e.message}`)); child.on('spawn', () => { child.unref(); done(200) })
            return
          }
          done(404)
        } catch (e) { done(500, (e as Error).message) }
      })
    },
  }
}

const port = Number(process.env.REVERIE_PORT ?? 5199)
export default defineConfig({
  // One cache per port: servers running side by side must not rewrite each other's.
  cacheDir: join(repo, `node_modules/.vite-${port}`), optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-dev-runtime', 'immer', '@xyflow/react', 'fast-png'] },
  root: import.meta.dirname, plugins: [react(), devBackend()], clearScreen: false,
  server: { host: '127.0.0.1', port, strictPort: true, fs: { allow: [repo] }, watch: { ignored: ['**/src-tauri/**'] } },
  worker: { format: 'es' },
  build: { target: 'es2023', outDir: 'dist', emptyOutDir: true },
})
