import { produce, setAutoFreeze } from 'immer'
import { useSyncExternalStore } from 'react'
import { buildRom, compile, emptyProject, loadProject, saveProject, childLists, type Asset, type Command, type CompileOptions, type CompileResult, type Diagnostic, type GameMap, type Location, type Project, type ProjectFS, type TestSetup } from '@reverie/core'
import runtimeUrl from '@reverie/core/runtime/runtime.bin?url'
import { backend } from './backend.ts'

setAutoFreeze(true)
export type Tab = 'story' | 'maps' | 'characters' | 'assets' | 'audio' | 'variables' | 'ui' | 'languages' | 'settings' | 'build'
export interface Selection { scene?: string; map?: string; object?: string; page?: string; character?: string; asset?: string; command?: string; language?: string }
export interface PlayTarget { kind: 'start' | 'scene' | 'map'; id?: string; x?: number; y?: number; token: number
  /** From a test setup; otherwise the test values of the Variables tab apply. */
  setup?: TestSetup }
export interface State {
  project: Project | null; path: string; tab: Tab; storyView: 'list' | 'nodes' | 'script' | 'graph'; /** Map events as boxes and arrows. */ eventNodes: boolean; sel: Selection
  saveState: 'saved' | 'pending' | 'saving' | 'failed'
  result: CompileResult | null; building: boolean
  /** Variable values forced when testing and when previewing world states. */
  overrides: Record<string, number>
  /** Language id the preview starts in; '' = what the player chose, '-' = the original. */
  language: string
  /** Commands the preview has executed since the project was opened. */
  ran: Set<string>
  play: PlayTarget | null; running: string | undefined; message: { text: string; error: boolean } | null
  clipboard: Command | null; canUndo: boolean; canRedo: boolean
}

let state: State = {
  project: null, path: '', tab: 'story', storyView: 'list', eventNodes: false, sel: {}, saveState: 'saved', result: null, building: false, overrides: {}, language: '', ran: new Set(),
  play: null, running: undefined, message: null, clipboard: null, canUndo: false, canRedo: false,
}
const listeners = new Set<() => void>()
export const get = () => state
export function set(p: Partial<State>) { state = { ...state, ...p }; listeners.forEach((l) => l()) }
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => pick(state))
}
export const useProject = () => useStore((s) => s.project)!
export const select = (sel: Selection) => set({ sel: { ...state.sel, ...sel } })

let messageTimer = 0
export function notify(text: string, error = false) {
  set({ message: { text, error } }); clearTimeout(messageTimer)
  messageTimer = window.setTimeout(() => set({ message: null }), error ? 9000 : 3000)
}
export const guard = <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) => (...a: A) => { fn(...a).catch((e) => notify((e as Error).message, true)) }

// --- Editing and history ----------------------------------------------------
let past: Project[] = [], future: Project[] = [], mergeKey = '', mergeTime = 0

/** The only way to change the project. Consecutive edits with the same `merge`
 *  key (typing in one field, one brush stroke) form a single undo step. */
export function edit(fn: (p: Project) => void, merge = '') {
  const before = state.project
  if (!before) return
  const after = produce(before, (d) => { fn(d as Project) })
  if (after === before) return
  const now = Date.now()
  if (!merge || merge !== mergeKey || now - mergeTime > 1200) { past.push(before); if (past.length > 300) past.shift() }
  mergeKey = merge; mergeTime = now; future = []
  changed(after)
}
export const endMerge = () => { mergeKey = '' }
function changed(project: Project) {
  set({ project, saveState: 'pending', canUndo: past.length > 0, canRedo: future.length > 0 })
  scheduleSave(); scheduleCompile()
}
export function undo() { const p = past.pop(); if (p) { future.push(state.project!); mergeKey = ''; changed(p) } }
export function redo() { const p = future.pop(); if (p) { past.push(state.project!); mergeKey = ''; changed(p) } }

// --- Files ------------------------------------------------------------------
let fs: ProjectFS | null = null, snapshot: Map<string, string> | undefined, saveTimer = 0, saving: Promise<void> = Promise.resolve()
const assetBytes = new Map<string, Uint8Array>(), cache = new Map<string, unknown>()
export async function readAsset(file: string): Promise<Uint8Array> {
  let b = assetBytes.get(file)
  if (!b) assetBytes.set(file, (b = await fs!.read(file)))
  return b
}
/** After the file was changed by another program. */
export async function reloadAsset(file: string) {
  const b = await fs!.read(file); assetBytes.set(file, b)
  for (const k of cache.keys()) if (k.startsWith(`${file}|`)) cache.delete(k)
  await check()
}
export function setAssetFile(file: string, data: Uint8Array) {
  assetBytes.set(file, data)
  for (const k of cache.keys()) if (k.startsWith(`${file}|`)) cache.delete(k)
  return fs!.write(file, data)
}
function scheduleSave() { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void save(), 800) }
export function save(): Promise<void> {
  clearTimeout(saveTimer)
  saving = saving.then(async () => {
    const p = state.project
    if (!p || !fs) return
    set({ saveState: 'saving' })
    try { snapshot = await saveProject(fs, p, snapshot); set({ saveState: state.project === p ? 'saved' : 'pending' }) }
    catch (e) { set({ saveState: 'failed' }); notify(`Could not save: ${(e as Error).message}`, true) }
  })
  return saving
}
export async function openProject(path: string, createNamed?: string) {
  const f = await backend.open(path)
  if (createNamed) {
    if ((await f.list('.')).length) throw new Error('That folder is not empty. Choose an empty folder for a new project.')
    await saveProject(f, emptyProject(createNamed))
  }
  const project = await loadProject(f)
  fs = f; past = []; future = []; assetBytes.clear(); cache.clear()
  snapshot = await saveProject({ ...f, write: async () => {} }, project) // baseline without touching disk
  set({ project, path, tab: 'story', sel: { scene: project.meta.startScene, map: project.maps[0]?.id, character: project.characters[0]?.id, asset: project.assets[0]?.id }, saveState: 'saved', overrides: {}, language: '', ran: new Set(), play: null, result: null, canUndo: false, canRedo: false })
  scheduleCompile()
}
export async function closeProject() { await save(); if (state.saveState !== 'failed') set({ project: null, play: null, result: null }) }

// --- Building ---------------------------------------------------------------
let compileTimer = 0, compileRun = 0
function scheduleCompile() { clearTimeout(compileTimer); compileTimer = window.setTimeout(() => void check(), 350) }
/** Writes a file into the project folder and returns its name. */
export async function writeFile(path: string, text: string) { await fs!.write(path, new TextEncoder().encode(text)) }
export const compileNow = (extra: Partial<CompileOptions> = {}) => compile(state.project!, { readAsset, cache, ...extra })
async function check() {
  const run = ++compileRun
  const result = await compileNow()
  if (run === compileRun) set({ result })
}
export async function buildGame(launch: boolean) {
  set({ building: true })
  try {
    await save()
    const result = await compileNow()
    set({ result })
    if (!result.ok) { set({ tab: 'build' }); throw new Error('The game has errors. Fix them and build again.') }
    const runtime = new Uint8Array(await (await fetch(runtimeUrl)).arrayBuffer())
    const { romTitle, gameCode } = state.project!.meta
    const rom = buildRom(runtime, result.pack!, romTitle, gameCode)
    await fs!.write('build/game.gba', rom)
    if (launch) await backend.launchMgba(state.path)
    notify(`Built build/game.gba (${(rom.length / 1024).toFixed(0)} KiB)${launch ? ' and opened it in mGBA' : ''}`)
  } finally { set({ building: false }) }
}
/** Compiles something other than the open project, with its files and test values. */
export const compileOther = (p: Project, extra: { sampleTitle?: boolean } = {}) => compile(p, { readAsset, cache, overrides: state.overrides, ...extra })
export const play = (t: Omit<PlayTarget, 'token'>) => set({ play: { ...t, token: Date.now() } })

export const playSetup = (t: TestSetup) => play({ ...t.place, setup: t })

// --- Navigation -------------------------------------------------------------
export function goTo(at: Location) {
  const tab: Record<Location['kind'], Tab> = { project: 'settings', scene: 'story', map: 'maps', character: 'characters', asset: 'assets', variable: 'variables', ui: 'ui', language: 'languages' }
  const s: Selection = { command: at.command }
  if (at.kind === 'scene') s.scene = at.id
  if (at.kind === 'map') { s.map = at.id; s.object = at.object; s.page = at.page }
  if (at.kind === 'character') s.character = at.id
  if (at.kind === 'asset') s.asset = at.id
  if (at.kind === 'language') s.language = at.id
  if (at.kind === 'asset' && ['music', 'sound'].includes(findAsset(state.project!, at.id)?.kind ?? '')) tab.asset = 'audio'
  set({ ...(at.kind === 'scene' ? { storyView: state.storyView === 'nodes' ? 'nodes' as const : 'list' as const } : {}), tab: tab[at.kind], sel: { ...state.sel, ...s } })
}
export const errorsOf = (d: Diagnostic[] | undefined) => d?.filter((x) => x.severity === 'error').length ?? 0

// --- Command lists ----------------------------------------------------------
/** Finds a command anywhere below `list`. */
export function locate(list: Command[], id: string): { list: Command[]; index: number } | null {
  const index = list.findIndex((c) => c.id === id)
  if (index >= 0) return { list, index }
  for (const c of list) for (const l of childLists(c)) { const hit = locate(l.commands, id); if (hit) return hit }
  return null
}
export const findAsset = (p: Project, id: string | null | undefined): Asset | undefined => p.assets.find((a) => a.id === id)
export const findMap = (p: Project, id: string | undefined): GameMap | undefined => p.maps.find((m) => m.id === id)
