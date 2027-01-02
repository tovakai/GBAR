import { DEFAULT_SETTINGS, DEFAULT_UI, type Language, OLD_READING, PROJECT_VERSION, type Asset, type Character, type GameMap, type Project, type ProjectMeta, type Scene, type Variable } from './model.ts'

/** Minimal storage interface. Implemented by Node, Tauri and the dev server.
 *  Paths are relative to the project folder and always use '/'. */
export interface ProjectFS {
  list(dir: string): Promise<string[]>
  read(path: string): Promise<Uint8Array>
  write(path: string, data: Uint8Array): Promise<void>
  remove(path: string): Promise<void>
}

const dec = new TextDecoder(), enc = new TextEncoder()

/** Deterministic, diff-friendly JSON: arrays of numbers stay on one line, so a
 *  map row is one line and painting a tile is a one-line diff. */
export function stableJson(value: unknown): string {
  const go = (v: unknown, ind: string): string => {
    if (Array.isArray(v)) {
      if (!v.length) return '[]'
      if (v.every((x) => typeof x === 'number')) return `[${v.join(', ')}]`
      return `[\n${v.map((x) => ind + '  ' + go(x, ind + '  ')).join(',\n')}\n${ind}]`
    }
    if (v && typeof v === 'object') {
      const keys = Object.entries(v).filter(([, x]) => x !== undefined)
      if (!keys.length) return '{}'
      return `{\n${keys.map(([k, x]) => `${ind}  ${JSON.stringify(k)}: ${go(x, ind + '  ')}`).join(',\n')}\n${ind}}`
    }
    return JSON.stringify(v)
  }
  return go(value, '') + '\n'
}

type Json = Record<string, any>
/** migrations[n] upgrades raw project files from version n to n+1. */
export const migrations: Record<number, (files: Map<string, Json>) => void> = {
  // 2: saved games, the START menu and story graph positions
  1(files) { files.set('story-graph.json', {}); Object.assign(files.get('project.json')!, { saves: { slots: 3 }, menuScene: null }) },
  // 3: music and sound assets; nothing existing changes
  2() {},
  // 4: commands for labels, map objects, tiles and the camera; `hidePlayer` on changeMap is optional
  3() {},
  // 5: test setups
  4(files) { files.set('tests.json', []) },
  // 6: layout of text box and menus, title screen
  5(files) { Object.assign(files.get('project.json')!, { ui: structuredClone(DEFAULT_UI), title: null }) },
  // 7: skipping, auto-advance and dialogue history
  6(files) { Object.assign(files.get('project.json')!, { reading: { ...OLD_READING } }) },
  // 8: translations in languages/
  7(files) { const m = files.get('project.json')!; Object.assign(m, { language: 'English', askLanguage: true }); if (m.title) m.title.language = 'Language' },
  // 9: fonts
  8(files) { files.get('project.json')!.font = null },
  // 10: settings menu and gallery
  9(files) { Object.assign(files.get('project.json')!, { settings: { ...DEFAULT_SETTINGS }, gallery: null }) },
  // 11: frame pictures
  10(files) { const m = files.get('project.json')!; m.ui = { ...m.ui, framePicture: null } },
  // 12: colour filters, weather, more ways to cover the screen
  // 22: ways of walking
  21(files) { const m = files.get('project.json')!; m.player = { ...m.player, walking: 'grid' } },
  // 21: paths of objects on maps; nothing existing changes
  20() {},
  // 20: background sounds and sounds for text; nothing existing changes
  19() {},
  // 19: palettes shared by several pictures
  18(files) { files.get('project.json')!.palettes = [] },
  // 18: replaced colours in pictures, characters, sheets and tilesets; nothing existing changes
  17() {},
  // 17: layers in expressions; nothing existing changes
  16() {},
  // 16: animations in tilesets; nothing existing changes
  15() {},
  // 15: flickering, blackout, sliding, glitches and {cut}; nothing existing changes
  14() {},
  // 14: events that run beside the story; nothing existing changes
  13() {},
  // 13: waves, colour cycling, shaking text; walking pictures follow the distance instead of the time
  12(files) {
    const walk = (v: any): void => { if (!v || typeof v !== 'object') return; if (v.type === 'shake' && typeof v.id === 'string') v.target ??= 'picture'; Object.values(v).forEach(walk) }
    for (const [name, v] of files) if (/^(scenes|maps)\//.test(name)) walk(v)
    const player = files.get('project.json')?.player
    for (const a of (files.get('assets.json') as any[] | undefined) ?? []) if (a.kind === 'sheet') {
      // 7 was what every new sheet got; a number chosen by the author keeps its look at the speed it was chosen for.
      a.stride = a.frameTime === 7 || !a.frameTime ? 8 : Math.max(1, Math.min(60, a.frameTime * (player?.sheet === a.id ? player.speed : 1))); delete a.frameTime
    }
  },
  11(files) { const walk = (v: any): void => { if (!v || typeof v !== 'object') return; if (v.type === 'fade' && typeof v.id === 'string') v.style ??= 'plain'; Object.values(v).forEach(walk) }; for (const [name, v] of files) if (/^(scenes|maps)\//.test(name)) walk(v) },
}

const SAFE_ID = /^[a-z0-9_]+$/
export const DIRS = ['characters', 'scenes', 'maps', 'languages'] as const

export async function loadProject(fs: ProjectFS): Promise<Project> {
  const files = new Map<string, Json>()
  const load = async (p: string) => {
    try { files.set(p, JSON.parse(dec.decode(await fs.read(p)))) }
    catch (e) { throw new Error(`${p}: ${(e as Error).message}`) }
  }
  await load('project.json')
  const meta = files.get('project.json') as ProjectMeta & Json
  if (meta.format !== 'reverie-project') throw new Error('project.json is not a Reverie project')
  if (meta.version > PROJECT_VERSION) throw new Error(`Project uses format ${meta.version}; this version supports up to ${PROJECT_VERSION}. Please update Reverie.`)
  await load('variables.json')
  await load('assets.json')
  for (const d of DIRS) for (const f of (await fs.list(d)).filter((f) => f.endsWith('.json')).sort()) await load(`${d}/${f}`)
  for (let v = meta.version; v < PROJECT_VERSION; v++) {
    const m = migrations[v]
    if (!m) throw new Error(`No migration from project format ${v}`)
    m(files)
  }
  if (!files.has('story-graph.json')) await load('story-graph.json')
  if (!files.has('tests.json')) await load('tests.json')
  meta.version = PROJECT_VERSION
  const all = <T>(d: string) => [...files].filter(([p]) => p.startsWith(d + '/')).map(([p, j]) => {
    if (`${d}/${j.id}.json` !== p) throw new Error(`${p}: id "${j.id}" does not match the file name`)
    return j as T
  })
  return {
    meta, variables: files.get('variables.json') as unknown as Variable[], assets: files.get('assets.json') as unknown as Asset[],
    characters: all<Character>('characters'), scenes: all<Scene>('scenes'), maps: all<GameMap>('maps'), languages: all<Language>('languages'),
    tests: files.get('tests.json') as unknown as Project['tests'],
    graph: files.get('story-graph.json') as Project['graph'],
  }
}

/** Serialises to path -> text. Used for saving, backups and change detection. */
/** `written` keeps the text of scenes, maps, characters and languages by object, for callers that never change one in place. */
export function serializeProject(p: Project, written?: WeakMap<object, string>): Map<string, string> {
  const out = new Map<string, string>(), text = (x: object) => { let t = written?.get(x); if (t === undefined) { t = stableJson(x); written?.set(x, t) } return t }
  out.set('project.json', stableJson(p.meta))
  out.set('variables.json', stableJson(p.variables))
  out.set('assets.json', stableJson(p.assets))
  out.set('tests.json', stableJson(p.tests))
  out.set('story-graph.json', stableJson(p.graph))
  for (const d of DIRS) for (const item of p[d]) {
    if (!SAFE_ID.test(item.id)) throw new Error(`Invalid id "${item.id}"`)
    out.set(`${d}/${item.id}.json`, text(item))
  }
  return out
}

/** Writes changed files only, then deletes files of removed items.
 *  Returns the new snapshot to pass as `previous` next time. */
export async function saveProject(fs: ProjectFS, p: Project, previous?: Map<string, string>, written?: WeakMap<object, string>): Promise<Map<string, string>> {
  const next = serializeProject(p, written)
  for (const [path, text] of next) if (previous?.get(path) !== text) await fs.write(path, enc.encode(text))
  if (previous) for (const path of previous.keys()) if (!next.has(path)) await fs.remove(path)
  return next
}
