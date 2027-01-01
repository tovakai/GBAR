/** Where projects live: the native shell, or the dev server in a browser. */
import type { ProjectFS } from '@reverie/core'

export interface Backend {
  desktop: boolean
  recent(): Promise<string[]>
  open(path: string): Promise<ProjectFS>
  /** Folder of the author's own templates and pieces, outside the projects. */
  library: ProjectFS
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
  const files = (library: boolean): ProjectFS => ({
    list: (dir) => call('list_dir', { path: dir, library }),
    read: async (p) => new Uint8Array(await call<ArrayBuffer>('read_file', { path: p, library })),
    write: (p, data) => call('write_file', data, { headers: { path: encodeURIComponent(p), library: library ? '1' : '0' } }),
    remove: (p) => call('remove_file', { path: p, library }),
  })
  const key = 'reverie.recent'
  const list = (): string[] => { try { return JSON.parse(localStorage.getItem(key) ?? '[]') } catch { return [] } }
  return {
    desktop: true, recent: async () => list(), pick: () => call('pick_folder'),
    async open(path) {
      await call('open_root', { path })
      localStorage.setItem(key, JSON.stringify([path, ...list().filter((p) => p !== path)].slice(0, 8)))
      return files(false)
    },
    library: files(true),
    launchMgba: () => call('launch_mgba'), startup: () => call('startup'), smokeDone: (ok, message) => call('smoke_done', { ok, message }),
  }
}

const dev = (): Backend => {
  const post = async (op: string, project: string, path = '', body?: Uint8Array) => {
    const r = await fetch(`/__reverie/${op}?${new URLSearchParams({ project, path })}`, { method: 'POST', headers: { 'x-reverie': '1' }, body: body as BodyInit | undefined })
    if (!r.ok) throw new Error((await r.text()) || r.statusText)
    return r
  }
  const files = (project: string): ProjectFS => ({
    list: async (d) => (await post('list', project, d)).json(), read: async (p) => new Uint8Array(await (await post('read', project, p)).arrayBuffer()),
    write: async (p, data) => { await post('write', project, p, data) }, remove: async (p) => { await post('remove', project, p) },
  })
  return {
    desktop: false, recent: async () => (await post('projects', '')).json(), pick: async () => null,
    open: async (project) => files(project), library: files('.library'),
    startup: async () => [null, false], smokeDone: async () => {},
    launchMgba: async (project) => { await post('mgba', project) },
  }
}

export const backend: Backend = '__TAURI_INTERNALS__' in window ? tauri() : dev()
