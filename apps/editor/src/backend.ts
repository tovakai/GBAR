/** Where projects live: the native shell, or the dev server in a browser. */
import type { ProjectFS } from '@reverie/core'

export interface Backend {
  desktop: boolean
  recent(): Promise<string[]>
  open(path: string): Promise<ProjectFS>
  /** Desktop only: folder dialog; null when cancelled. */
  pick(): Promise<string | null>
  launchMgba(path: string): Promise<void>
  /** Command line request: project to open, and whether to self-test and quit. */
  startup(): Promise<[string | null, boolean]>
  smokeDone(ok: boolean, message: string): Promise<void>
}

const tauri = (): Backend => {
  const core = import('@tauri-apps/api/core')
  const call = async <T>(cmd: string, args?: any, opt?: any): Promise<T> => {
    try { return await (await core).invoke<T>(cmd, args, opt) } catch (e) { throw new Error(String(e)) }
  }
  const key = 'reverie.recent'
  const list = (): string[] => { try { return JSON.parse(localStorage.getItem(key) ?? '[]') } catch { return [] } }
  return {
    desktop: true, recent: async () => list(), pick: () => call('pick_folder'),
    async open(path) {
      await call('open_root', { path })
      localStorage.setItem(key, JSON.stringify([path, ...list().filter((p) => p !== path)].slice(0, 8)))
      return {
        list: (dir) => call('list_dir', { path: dir }),
        read: async (p) => new Uint8Array(await call<ArrayBuffer>('read_file', { path: p })),
        write: (p, data) => call('write_file', data, { headers: { path: encodeURIComponent(p) } }),
        remove: (p) => call('remove_file', { path: p }),
      }
    },
    launchMgba: () => call('launch_mgba'), startup: () => call('startup'), smokeDone: (ok, message) => call('smoke_done', { ok, message }),
  }
}

const dev = (): Backend => {
  const post = async (op: string, project: string, path = '', body?: Uint8Array) => {
    const r = await fetch(`/__reverie/${op}?${new URLSearchParams({ project, path })}`, { method: 'POST', headers: { 'x-reverie': '1' }, body: body as BodyInit | undefined })
    if (!r.ok) throw new Error((await r.text()) || r.statusText)
    return r
  }
  return {
    desktop: false, recent: async () => (await post('projects', '')).json(), pick: async () => null,
    async open(project) {
      return {
        list: async (d) => (await post('list', project, d)).json(), read: async (p) => new Uint8Array(await (await post('read', project, p)).arrayBuffer()),
        write: async (p, data) => { await post('write', project, p, data) }, remove: async (p) => { await post('remove', project, p) },
      }
    },
    startup: async () => [null, false], smokeDone: async () => {},
    launchMgba: async (project) => { await post('mgba', project) },
  }
}

export const backend: Backend = '__TAURI_INTERNALS__' in window ? tauri() : dev()
