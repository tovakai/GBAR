/** The interface's side of the compiler, which runs in a worker of its own. */
import { type CompileOptions, type CompileResult, type Project } from '@reverie/core'
import { SHARED, type Answer, type Ask, type Ref } from './compile.worker.ts'

type Options = Omit<Partial<CompileOptions>, 'readAsset' | 'cache'>
export class Compiling {
  private worker: Worker | null = null
  private next = 1
  /** What the worker has of the open project, by number. */
  private sent = new Map<object, number>()
  private open = new Map<number, { done(r: CompileResult): void; fail(e: Error): void }>()
  private read: (file: string) => Promise<Uint8Array>
  constructor(read: (file: string) => Promise<Uint8Array>) { this.read = read }

  private tell(m: Ask) { this.worker?.postMessage(m) }
  private start(): Worker {
    if (this.worker) return this.worker
    const w = new Worker(new URL('./compile.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = ({ data: m }: MessageEvent<Answer>) => {
      if ('file' in m) { void this.read(m.file).then((data) => this.tell({ ask: 'file', file: m.file, data }), (e: Error) => this.tell({ ask: 'file', file: m.file, error: e.message })); return }
      const o = this.open.get(m.id); this.open.delete(m.id)
      if ('result' in m) o?.done(m.result); else o?.fail(new Error(m.error))
    }
    // The next build starts a new one.
    w.onerror = (e) => { e.preventDefault(); w.terminate(); this.worker = null; this.sent.clear(); const l = [...this.open.values()]; this.open.clear(); for (const o of l) o.fail(new Error(`The compiler stopped: ${e.message || 'it could not be started'}`)) }
    return (this.worker = w)
  }
  /** `own`: the open project, whose parts the worker keeps until they change. */
  compile(p: Project, own: boolean, options: Options = {}): Promise<CompileResult> {
    this.start()
    const add: [number, object][] = [], now = new Map<object, number>()
    const lists = SHARED.map((k) => p[k].map((item): Ref => {
      let n = this.sent.get(item) ?? now.get(item)
      if (n === undefined) { if (!own) return { item }; n = this.next++; add.push([n, item]) }
      now.set(item, n); return n
    }))
    const drop = own ? [...this.sent].filter(([x]) => !now.has(x)).map(([, n]) => n) : []
    const project: Record<string, unknown> = { ...p }; for (const k of SHARED) delete project[k]
    const id = this.next++, r = new Promise<CompileResult>((done, fail) => this.open.set(id, { done, fail }))
    try { this.worker!.postMessage({ ask: 'compile', id, project: project as never, lists, add, drop, options } satisfies Ask) } catch (e) { this.open.delete(id); return Promise.reject(e) }
    if (own) this.sent = now
    return r
  }
  /** A file has changed. */
  forget(file: string) { this.tell({ ask: 'forget', file }) }
  /** Another project will be opened. */
  clear() { this.sent.clear(); this.tell({ ask: 'clear' }) }
}
