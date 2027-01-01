/** Node-only helpers: file-backed ProjectFS and access to the prebuilt runtime. */
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ProjectFS } from './project-io.ts'

export function nodeFS(root: string): ProjectFS {
  const base = resolve(root)
  const abs = (p: string) => {
    const full = resolve(base, p)
    if (full !== base && !full.startsWith(base + sep)) throw new Error(`Path escapes the project: ${p}`)
    return full
  }
  return {
    async list(d) {
      try { return await readdir(abs(d)) }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e }
    },
    async read(p) { return new Uint8Array(await readFile(abs(p))) },
    async write(p, data) { // atomic: a crash never leaves a half-written file
      const f = abs(p)
      await mkdir(dirname(f), { recursive: true })
      await writeFile(f + '.tmp', data)
      await rename(f + '.tmp', f)
    },
    async remove(p) { await rm(abs(p), { force: true }) },
  }
}

const rt = (f: string) => fileURLToPath(new URL(`../runtime/${f}`, import.meta.url))
export const runtimeBin = async () => new Uint8Array(await readFile(rt('runtime.bin')))
export const runtimeWasm = async () => new Uint8Array(await readFile(rt('runtime.wasm')))
