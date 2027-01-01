/** Compiles away from the interface, which stays usable meanwhile. Only `compiling.ts` talks to this. */
import { compile, type CompileOptions, type CompileResult, type Project } from '@reverie/core'

/** Scenes, maps and languages are sent once and named by number afterwards, as long as they do not change. */
export const SHARED = ['scenes', 'maps', 'languages'] as const
export type Ref = number | { item: object }
export type Ask =
  | { ask: 'compile'; id: number; project: Omit<Project, (typeof SHARED)[number]>; lists: Ref[][]; add: [number, object][]; drop: number[]; options: Partial<CompileOptions> }
  | { ask: 'file'; file: string; data?: Uint8Array; error?: string } | { ask: 'forget'; file: string } | { ask: 'clear' }
export type Answer = { id: number; result: CompileResult } | { id: number; error: string } | { file: string }

const self_ = self as unknown as { postMessage(m: Answer, move?: Transferable[]): void; onmessage: ((e: MessageEvent<Ask>) => void) | null }
let cache = new Map<string, unknown>(), last: Promise<void> = Promise.resolve()
const items = new Map<number, object>(), files = new Map<string, Promise<Uint8Array>>(), waiting = new Map<string, { done(b: Uint8Array): void; fail(e: Error): void }>()
function readAsset(file: string): Promise<Uint8Array> {
  let b = files.get(file)
  if (!b) { b = new Promise((done, fail) => waiting.set(file, { done, fail })); b.catch(() => files.delete(file)); files.set(file, b); self_.postMessage({ file }) }
  return b
}
self_.onmessage = ({ data: m }) => {
  if (m.ask === 'file') { const w = waiting.get(m.file); waiting.delete(m.file); if (m.data) w?.done(m.data); else w?.fail(new Error(m.error)) }
  // A build that is running keeps the cache it began with, so that nothing old gets into the new one.
  else if (m.ask === 'forget') { if (!waiting.has(m.file)) files.delete(m.file); cache = new Map([...cache].filter(([k]) => !k.startsWith(`${m.file}|`))) }
  else if (m.ask === 'clear') { cache = new Map(); files.clear(); items.clear() }
  else {
    for (const [n, x] of m.add) items.set(n, x)
    const project = { ...m.project, ...Object.fromEntries(SHARED.map((k, i) => [k, m.lists[i]!.map((r) => (typeof r === 'number' ? items.get(r)! : r.item))])) } as unknown as Project
    for (const n of m.drop) items.delete(n)
    last = last.then(async () => {
      try { const result = await compile(project, { ...m.options, readAsset, cache }); self_.postMessage({ id: m.id, result }, result.pack ? [result.pack.buffer as ArrayBuffer] : []) }
      catch (e) { self_.postMessage({ id: m.id, error: (e as Error).message }) }
    })
  }
}
