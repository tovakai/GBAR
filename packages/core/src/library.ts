/** The author's own templates and pieces, in a folder outside the projects. Each is a project folder with a note of what it is. */
import { assetFiles, readRaw } from './backup.ts'
import { PIECE_KINDS, type Outside, type GamePiece, type PieceKind } from './pieces.ts'
import { loadProject, saveProject, type ProjectFS } from './project-io.ts'
import { slug, type Project } from './model.ts'

const INFO = 'about.json', enc = new TextEncoder(), dec = new TextDecoder()
export interface LibraryItem { format: 1; id: string; kind: 'project' | PieceKind; name: string; time: number; outside: Outside[] }
/** A folder below another one. */
export const folderOf = (fs: ProjectFS, dir: string): ProjectFS => ({ list: (d) => fs.list(d === '.' ? dir : `${dir}/${d}`), read: (p) => fs.read(`${dir}/${p}`), write: (p, b) => fs.write(`${dir}/${p}`, b), remove: (p) => fs.remove(`${dir}/${p}`) })

/** Writes a project with all its files. Every file is read first, so that nothing is left half done. */
export async function copyProject(p: Project, read: (file: string) => Promise<Uint8Array>, to: ProjectFS): Promise<void> {
  const files = new Map<string, Uint8Array>()
  for (const a of p.assets) { try { files.set(a.file, await read(a.file)) } catch (e) { throw new Error(`${a.name} (${a.file}) cannot be read: ${(e as Error).message}`) } }
  for (const [f, data] of files) await to.write(f, data)
  await saveProject(to, p)
}
/** Gives a copy of a project a name of its own. */
export function renameProject(p: Project, name: string): void {
  const old = p.meta.name
  p.meta.name = name; p.meta.id = slug(name, []); p.meta.romTitle = name.toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 12)
  if (p.meta.title?.heading === old) p.meta.title.heading = name
}

export class Library {
  private fs: ProjectFS
  constructor(fs: ProjectFS) { this.fs = fs }
  async list(): Promise<LibraryItem[]> {
    const out: LibraryItem[] = []
    for (const id of await this.fs.list('.')) {
      if (!/^[a-z0-9_]+$/.test(id) || !(await this.fs.list(id)).includes(INFO)) continue // not ours, or removed
      try { const i = JSON.parse(dec.decode(await this.fs.read(`${id}/${INFO}`))) as LibraryItem; if (i.format === 1 && (i.kind === 'project' || PIECE_KINDS.includes(i.kind))) out.push({ ...i, id, outside: i.outside ?? [] }) } catch { /* damaged: the others can still be used */ }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }
  private async add(kind: LibraryItem['kind'], name: string, p: Project, outside: Outside[], read: (file: string) => Promise<Uint8Array>): Promise<LibraryItem> {
    const id = slug(name, await this.fs.list('.')), item: LibraryItem = { format: 1, id, kind, name, time: Date.now(), outside }
    await copyProject(p, read, folderOf(this.fs, id)); await this.fs.write(`${id}/${INFO}`, enc.encode(JSON.stringify(item, null, 2) + '\n')) // last: listed once it is complete
    return item
  }
  addProject(name: string, p: Project, read: (file: string) => Promise<Uint8Array>) { return this.add('project', name, p, [], read) }
  addPiece(name: string, piece: GamePiece, read: (file: string) => Promise<Uint8Array>) { return this.add(piece.kind, name, piece.project, piece.outside, read) }
  read(item: LibraryItem) { return (file: string) => this.fs.read(`${item.id}/${file}`) }
  project(item: LibraryItem): Promise<Project> { return loadProject(folderOf(this.fs, item.id)) }
  async piece(item: LibraryItem): Promise<GamePiece> { if (item.kind === 'project') throw new Error(`${item.name} is a whole project`); return { kind: item.kind, project: await this.project(item), outside: item.outside } }
  async remove(item: LibraryItem): Promise<void> {
    const f = folderOf(this.fs, item.id); await f.remove(INFO)
    const raw = await readRaw(f); for (const p of [...await assetFiles(f, raw), ...raw.keys()]) await f.remove(p)
  }
}
