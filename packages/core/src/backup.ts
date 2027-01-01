/** Copies of a project inside its own folder: a list of files per copy, and every version of a file once. */
import { DIRS, loadProject, type ProjectFS } from './project-io.ts'
import type { Character, GameMap, Project, Scene } from './model.ts'
import { walkCommands } from './commands.ts'

export type BackupReason = 'open' | 'work' | 'upgrade' | 'restore' | 'own'
type Entry = [hash: string, bytes: number]
export interface Backup {
  id: string; time: number; reason: BackupReason; /** The author's name for it. */ note: string
  /** Never removed automatically. */
  keep: boolean
  /** Project format the files are in. */
  format: number; files: Record<string, Entry>
  /** Files the project names that could not be read. */
  missing?: string[]
}
/** What is on disk: project files by path, read but not interpreted. */
export type RawProject = Map<string, Uint8Array>

const HOME = '.reverie', DIR = `${HOME}/backups`, OBJECTS = `${DIR}/objects`
const ROOT_FILES = ['project.json', 'variables.json', 'assets.json', 'tests.json', 'story-graph.json']
const HOUR = 3600_000, DAY = 24 * HOUR
const dec = new TextDecoder(), enc = new TextEncoder()
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
export const fileHash = async (b: Uint8Array): Promise<string> => hex(await globalThis.crypto.subtle.digest('SHA-256', b as BufferSource))
const isProjectFile = (p: string) => ROOT_FILES.includes(p) || DIRS.some((d) => p.startsWith(`${d}/`) && p.endsWith('.json') && !p.slice(d.length + 1).includes('/'))
/** Files named by the project itself, never ours or the parent folder's. */
const isAssetFile = (p: unknown): p is string => typeof p === 'string' && !!p && !p.startsWith('/') && !p.startsWith(HOME) && !p.split(/[\\/]/).includes('..') && !isProjectFile(p)

export async function readRaw(fs: ProjectFS): Promise<RawProject> {
  const out: RawProject = new Map(), top = await fs.list('.')
  for (const f of ROOT_FILES) if (top.includes(f)) out.set(f, await fs.read(f))
  for (const d of DIRS) for (const f of (await fs.list(d)).sort()) if (f.endsWith('.json')) out.set(`${d}/${f}`, await fs.read(`${d}/${f}`))
  return out
}
/** Files as a project folder that can only be read. */
export function viewOf(names: Iterable<string>, read: (path: string) => Promise<Uint8Array>): ProjectFS {
  const all = [...names], no = async () => { throw new Error('This copy cannot be changed') }
  return { list: async (d) => [...new Set(all.flatMap((p) => d === '.' ? [p.split('/')[0]!] : p.startsWith(`${d}/`) ? [p.slice(d.length + 1).split('/')[0]!] : []))], read, write: no, remove: no }
}
export const rawView = (raw: RawProject) => viewOf(raw.keys(), async (p) => { const b = raw.get(p); if (!b) throw new Error('The file is missing'); return b })
export function rawFormat(raw: RawProject): number { try { const v = JSON.parse(dec.decode(raw.get('project.json'))).version; return Number.isInteger(v) ? v : 0 } catch { return 0 } }
/** Assets the project names; with a damaged list, everything in assets/. */
export async function assetFiles(fs: ProjectFS, raw: RawProject): Promise<string[]> {
  try { return [...new Set((JSON.parse(dec.decode(raw.get('assets.json'))) as { file?: unknown }[]).map((a) => a.file).filter(isAssetFile))] }
  catch { return (await fs.list('assets')).filter((f) => !f.endsWith('.tmp')).map((f) => `assets/${f}`) }
}

/** Copies that are no longer needed: everything from the last two hours stays, then one per hour for two
 *  days, one per day for two months, one per week after that. */
export function outdated(list: Backup[], now: number): Backup[] {
  const sorted = [...list].sort((a, b) => b.time - a.time), seen = new Set<string>()
  return sorted.filter((b, i) => {
    const age = now - b.time
    if (!i || b.keep || age < 2 * HOUR || (b.reason === 'restore' && age < 30 * DAY)) return false
    const [n, unit] = age < 2 * DAY ? ['h', HOUR] as const : age < 60 * DAY ? ['d', DAY] as const : ['w', 7 * DAY] as const, k = n + Math.floor(b.time / unit)
    if (seen.has(k)) return true
    seen.add(k); return false
  })
}

export class Backups {
  private fs: ProjectFS
  private now: () => number
  /** Checksums of asset files that have not changed since they were last read. */
  private known = new Map<string, Entry>()
  constructor(fs: ProjectFS, now: () => number = Date.now) { this.fs = fs; this.now = now }

  /** An asset file was written or read again. */
  forget(path: string) { this.known.delete(path) }

  private async read(): Promise<{ list: Backup[]; damaged: number }> {
    const list: Backup[] = []; let damaged = 0
    for (const f of await this.fs.list(DIR)) {
      if (!f.endsWith('.json')) continue
      try { const b = JSON.parse(dec.decode(await this.fs.read(`${DIR}/${f}`))) as Backup; if (!b.files || `${b.id}.json` !== f) throw new Error(); list.push(b) } catch { damaged++ }
    }
    return { list: list.sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1)), damaged }
  }
  /** Newest first. */
  async list(): Promise<Backup[]> { return (await this.read()).list }
  /** Bytes on disk; files shared by several copies count once. */
  static size(list: Backup[]): number { return [...new Map(list.flatMap((b) => Object.values(b.files))).values()].reduce((n, v) => n + v, 0) }

  private put(b: Backup) { return this.fs.write(`${DIR}/${b.id}.json`, enc.encode(JSON.stringify(b) + '\n')) }

  /** Returns null if a copy with the same content exists already. */
  async make(raw: RawProject, reason: BackupReason, note = '', read: (file: string) => Promise<Uint8Array> = (f) => this.fs.read(f)): Promise<Backup | null> {
    const { list } = await this.read(), there = new Set(await this.fs.list(OBJECTS)), files: Backup['files'] = {}, missing: string[] = []
    const store = async (path: string, data: Uint8Array): Promise<Entry> => {
      const e: Entry = [await fileHash(data), data.length]
      if (!there.has(e[0])) { await this.fs.write(`${OBJECTS}/${e[0]}`, data); there.add(e[0]) }
      return (files[path] = e)
    }
    if (!(await this.fs.list(HOME)).includes('.gitignore')) await this.fs.write(`${HOME}/.gitignore`, enc.encode('*\n'))
    for (const [path, data] of raw) await store(path, data)
    for (const path of await assetFiles(this.fs, raw)) {
      const k = this.known.get(path)
      if (k && there.has(k[0])) { files[path] = k; continue }
      let data: Uint8Array
      try { data = await read(path) } catch { missing.push(path); continue }
      this.known.set(path, await store(path, data))
    }
    const keep = reason === 'upgrade' || reason === 'own', names = Object.keys(files)
    const same = list.find((b) => Object.keys(b.files).length === names.length && names.every((p) => b.files[p]?.[0] === files[p]![0]))
    if (same) {
      if (keep && (!same.keep || (note && !same.note))) await this.put({ ...same, keep: true, note: note || same.note, reason: reason === 'own' ? 'own' : same.reason })
      return null
    }
    const time = this.now(), base = new Date(time).toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').slice(0, 19)
    let id = base; for (let n = 2; list.some((b) => b.id === id); n++) id = `${base}-${n}`
    const b: Backup = { id, time, reason, note, keep, format: rawFormat(raw), files, ...(missing.length ? { missing } : {}) }
    await this.put(b) // last: a copy is listed only when all of its files are there
    const old = outdated([b, ...list], time)
    if (old.length) await this.remove(old.map((x) => x.id))
    return b
  }

  /** Removes copies, then file versions no other copy needs. */
  async remove(ids: string[]): Promise<void> {
    for (const id of ids) await this.fs.remove(`${DIR}/${id}.json`)
    const { list, damaged } = await this.read()
    if (damaged) return // it may still need some of them
    const used = new Set(list.flatMap((b) => Object.values(b.files).map((e) => e[0])))
    for (const o of await this.fs.list(OBJECTS)) if (!used.has(o)) await this.fs.remove(`${OBJECTS}/${o}`)
  }
  async change(b: Backup, to: { keep?: boolean; note?: string }): Promise<void> { await this.put({ ...b, ...to }) }

  async file(b: Backup, path: string): Promise<Uint8Array> {
    const e = b.files[path]
    if (!e) throw new Error(`${path} is not part of this backup`)
    let data: Uint8Array
    try { data = await this.fs.read(`${OBJECTS}/${e[0]}`) } catch { throw new Error(`This backup is damaged: ${path} is missing`) }
    if (await fileHash(data) !== e[0]) throw new Error(`This backup is damaged: ${path} has changed on disk`)
    return data
  }
  /** The project as it was, brought to the present format. */
  load(b: Backup): Promise<Project> { return loadProject(viewOf(Object.keys(b.files), (p) => this.file(b, p))) }

  /** Puts all files back. Everything is read and checked before anything is written, and the present state is copied first. */
  async restore(b: Backup): Promise<void> {
    const then = new Map<string, Uint8Array>()
    for (const p of Object.keys(b.files)) { if (!isProjectFile(p) && !isAssetFile(p)) throw new Error(`This backup is damaged: unexpected file ${p}`); then.set(p, await this.file(b, p)) }
    this.known.clear()
    const now = await readRaw(this.fs); await this.make(now, 'restore')
    // project.json last: until it is there, a stopped restore is still recognised by its copy.
    for (const [p, data] of [...then].sort(([a], [c]) => Number(a === 'project.json') - Number(c === 'project.json'))) await this.fs.write(p, data)
    for (const p of now.keys()) if (!then.has(p)) await this.fs.remove(p)
    this.known.clear()
  }
}

// --- What is different ------------------------------------------------------
export type ItemKind = 'scene' | 'map' | 'character' | 'language' | 'asset' | 'variable' | 'settings'
/** Seen from the backup: `gone` is only in the backup, `new` only in the project. */
export interface Change { kind: ItemKind; id: string; name: string; how: 'changed' | 'gone' | 'new' }

const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v
const equal = (a: unknown, b: unknown) => a === b || JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
/** `files`: asset files whose content differs. */
export function compareProjects(old: Project, now: Project, files: ReadonlySet<string> = new Set()): Change[] {
  const out: Change[] = []
  const each = <T extends { id: string; name: string }>(kind: ItemKind, a: T[], b: T[], differs = (x: T, y: T) => !equal(x, y)) => {
    const there = new Map(b.map((x) => [x.id, x]))
    for (const x of a) { const y = there.get(x.id); if (!y) out.push({ kind, id: x.id, name: x.name, how: 'gone' }); else if (differs(x, y)) out.push({ kind, id: x.id, name: y.name, how: 'changed' }); there.delete(x.id) }
    for (const y of there.values()) out.push({ kind, id: y.id, name: y.name, how: 'new' })
  }
  each('scene', old.scenes, now.scenes); each('map', old.maps, now.maps); each('character', old.characters, now.characters)
  each('asset', old.assets, now.assets, (x, y) => !equal(x, y) || files.has(y.file)); each('variable', old.variables, now.variables); each('language', old.languages, now.languages)
  if (!equal({ ...old.meta, version: 0 }, { ...now.meta, version: 0 }) || !equal(old.tests, now.tests)) out.push({ kind: 'settings', id: '', name: 'Settings, interface, palettes and test setups', how: 'changed' })
  return out
}

/** Puts one scene, map or character of `old` into `p`, in place of what has its id now. Translations of its texts that
 *  are gone come back with it; other things it uses are not touched. */
export function bringBack(p: Project, old: Project, kind: 'scene' | 'map' | 'character', id: string): void {
  const put = <T extends { id: string }>(from: T[], to: T[]): T => {
    const x = from.find((v) => v.id === id); if (!x) throw new Error(`The backup has no ${kind} "${id}"`)
    const i = to.findIndex((v) => v.id === id), copy = structuredClone(x)
    if (i >= 0) to[i] = copy; else to.splice(Math.min(from.indexOf(x), to.length), 0, copy)
    return x
  }
  const ids = new Set<string>(), collect = (l: Scene['commands']) => walkCommands(l, (c) => { ids.add(c.id) })
  if (kind === 'scene') collect((put(old.scenes, p.scenes) as Scene).commands)
  else if (kind === 'map') { const m = put(old.maps, p.maps) as GameMap; collect(m.onEnter); for (const o of m.objects) for (const g of o.pages) collect(g.commands) }
  else put(old.characters, p.characters) as Character
  for (const l of p.languages) {
    const before = old.languages.find((x) => x.id === l.id)?.texts ?? {}
    for (const [k, t] of Object.entries(before)) if (!(k in l.texts) && (kind === 'character' ? k === `character/${id}` : ids.has(k.split('/')[0]!))) l.texts[k] = { ...t }
  }
}
