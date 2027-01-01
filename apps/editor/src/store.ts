import { produce, setAutoFreeze } from 'immer'
import { useSyncExternalStore } from 'react'
import { Library, copyProject, preparePiece, renameProject, starter, takePiece, type GamePiece, type Insertion, type LibraryItem, type Link, type PieceKind, type PieceSource, type StarterId, Backups, PROJECT_VERSION, bringBack, buildRom, compareProjects, fileHash, rawFormat, rawView, readRaw, type Backup, type Change, loadProject, saveProject, childLists, type Asset, type Command, type CompileOptions, type CompileResult, type Diagnostic, type GameMap, type MapObject, type Location, type Project, type ProjectFS, type TestSetup } from '@reverie/core'
import runtimeUrl from '@reverie/core/runtime/runtime.bin?url'
import { backend } from './backend.ts'
import { Compiling } from './compiling.ts'

setAutoFreeze(true)
export type Tab = 'story' | 'maps' | 'characters' | 'assets' | 'audio' | 'variables' | 'ui' | 'languages' | 'settings' | 'build'
export interface Selection { scene?: string; map?: string; object?: string; page?: string; character?: string; asset?: string; /** Shown instead of the asset. */ palette?: string; command?: string; language?: string }
export interface PlayTarget { kind: 'start' | 'scene' | 'map'; id?: string; x?: number; y?: number; token: number
  /** From a test setup; otherwise the test values of the Variables tab apply. */
  setup?: TestSetup }
export type PieceTask = { mode: 'save'; from: PieceSource; name: string }
  | { mode: 'insert'; kind: PieceKind; /** Objects its commands can name. */ objects: MapObject[]; /** Puts commands or an object in place; `merge` joins it to the same undo step. */ place(r: Insertion, merge: string): void }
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
  /** A project that could not be opened, and the copies there are of it. */
  rescue: { path: string; error: string; backups: Backup[] } | null
  /** Saving a part of the game for other games, or inserting one. */
  piece: PieceTask | null
  clipboard: Command | null; canUndo: boolean; canRedo: boolean
}

let state: State = {
  project: null, path: '', tab: 'story', storyView: 'list', eventNodes: false, sel: {}, saveState: 'saved', result: null, building: false, overrides: {}, language: '', ran: new Set(),
  play: null, running: undefined, message: null, rescue: null, piece: null, clipboard: null, canUndo: false, canRedo: false,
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
const assetBytes = new Map<string, Uint8Array>(), written = new WeakMap<object, string>()
export async function readAsset(file: string): Promise<Uint8Array> {
  let b = assetBytes.get(file)
  if (!b) assetBytes.set(file, (b = await fs!.read(file)))
  return b
}
/** After the file was changed by another program. */
export async function reloadAsset(file: string) {
  const b = await fs!.read(file); assetBytes.set(file, b); backups?.forget(file)
  compiler.forget(file)
  await check()
}
/** Ids and file names: a copy may outlive the asset its file is named after. */
export const takenNames = (p: Project) => p.assets.flatMap((a) => [a.id, a.file.replace(/^assets\/|\.[^.]+$/g, '')])
export function setAssetFile(file: string, data: Uint8Array) {
  assetBytes.set(file, data); backups?.forget(file)
  compiler.forget(file)
  return fs!.write(file, data)
}
function scheduleSave() { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void save(), 800) }
export function save(): Promise<void> {
  clearTimeout(saveTimer)
  saving = saving.then(async () => {
    const p = state.project
    if (!p || !fs) return
    set({ saveState: 'saving' })
    try { snapshot = await saveProject(fs, p, snapshot, written); set({ saveState: state.project === p ? 'saved' : 'pending' }); await backupWork() }
    catch (e) { set({ saveState: 'failed' }); notify(`Could not save: ${(e as Error).message}`, true) }
  })
  return saving
}
// --- Templates and pieces ---------------------------------------------------
export const library = new Library(backend.library)
export type Origin = StarterId | LibraryItem
async function create(f: ProjectFS, name: string, from: Origin) {
  if (typeof from === 'string') { const { project, files } = starter(from, name); return copyProject(project, async (x) => files.get(x)!, f) }
  const p = await library.project(from); renameProject(p, name); await copyProject(p, library.read(from), f)
}
export const saveTemplate = (name: string) => library.addProject(name, state.project!, readAsset)
export const savePiece = (name: string, from: PieceSource) => library.addPiece(name, takePiece(state.project!, from, name), readAsset)
export async function insertPiece(item: LibraryItem, piece: GamePiece, links: Link[], task: PieceTask & { mode: 'insert' }): Promise<Insertion> {
  const r = await preparePiece(piece, state.project!, links, task.objects, readAsset, library.read(item), await fs!.list('assets'))
  for (const [file, data] of r.files) await setAssetFile(file, data)
  const step = `piece.${Date.now()}`
  endMerge(); edit((d) => r.apply(d), step); task.place(r, step); endMerge()
  return r
}

// --- Backups ----------------------------------------------------------------
let backups: Backups | null = null, lastBackup = 0
const MINUTES = 'reverie.backupMinutes'
export const backupMinutes = () => Number(localStorage.getItem(MINUTES)) || 10
export const setBackupMinutes = (n: number) => localStorage.setItem(MINUTES, String(n))
const savedFiles = () => new Map([...snapshot!].map(([p, t]) => [p, new TextEncoder().encode(t)]))
/** A failed copy must not stop the author from working, but they have to know. */
async function backupSafely(make: () => Promise<unknown>) {
  lastBackup = Date.now()
  try { await make() } catch (e) { notify(`Could not make a backup: ${(e as Error).message}`, true) }
}
async function backupWork() {
  if (backups && snapshot && Date.now() - lastBackup >= backupMinutes() * 60_000) await backupSafely(() => backups!.make(savedFiles(), 'work', '', readAsset))
}
/** Runs after all saving so far; further saving waits for it. */
function afterSaving<T>(fn: (b: Backups) => Promise<T>): Promise<T> {
  const run = save().then(() => { if (!backups) throw new Error('No project is open'); return fn(backups) })
  saving = run.then(() => {}, () => {})
  return run
}
export const listBackups = () => backups!.list()
/** False if there is a copy of exactly this already. */
export const backupNow = (note: string) => afterSaving(async (b) => { if (state.saveState === 'failed') throw new Error('The project could not be saved, so there is nothing to copy'); return (await b.make(savedFiles(), 'own', note, readAsset)) !== null })
export const changeBackup = (b: Backup, to: { keep?: boolean; note?: string }) => afterSaving((all) => all.change(b, to))
export const removeBackup = (b: Backup) => afterSaving((all) => all.remove([b.id]))
/** What has changed since the copy was made. */
export async function sinceBackup(b: Backup): Promise<Change[]> {
  const old = await backups!.load(b), now = state.project!, differ = new Set<string>()
  for (const a of now.assets) { const e = b.files[a.file]; if (e && await readAsset(a.file).then(fileHash, () => '') !== e[0]) differ.add(a.file) }
  return compareProjects(old, now, differ)
}
/** One step that can be undone, as any other edit. */
export async function bringBackItem(b: Backup, kind: 'scene' | 'map' | 'character', id: string) {
  const old = await backups!.load(b); endMerge(); edit((d) => bringBack(d, old, kind, id)); endMerge()
}
export async function restoreBackup(b: Backup, path = state.path) {
  if (state.rescue) await new Backups(await backend.open(path)).restore(b)
  else {
    try { await afterSaving((all) => { set({ project: null, play: null, result: null }); return all.restore(b) }) }
    catch (e) { await openProject(path); throw e }
  }
  await openProject(path)
}

export async function openProject(path: string, createNamed?: string, from: Origin = 'empty') {
  const f = await backend.open(path)
  if (createNamed) {
    if ((await f.list('.')).length) throw new Error('That folder is not empty. Choose an empty folder for a new project.')
    await create(f, createNamed, from)
  }
  const copies = new Backups(f)
  let raw, project: Project
  try { raw = await readRaw(f); project = await loadProject(rawView(raw)) }
  catch (e) {
    const list = await copies.list().catch(() => [])
    if (!list.length) throw e
    set({ rescue: { path, error: (e as Error).message, backups: list } }); return
  }
  await saving.catch(() => {})
  fs = f; backups = copies; past = []; future = []; assetBytes.clear(); compiler.clear(); opened++
  snapshot = await saveProject({ ...f, write: async () => {} }, project, undefined, written) // baseline without touching disk
  set({ project, path, tab: 'story', sel: { scene: project.meta.startScene, map: project.maps[0]?.id, character: project.characters[0]?.id, asset: project.assets[0]?.id }, saveState: 'saved', overrides: {}, language: '', ran: new Set(), play: null, result: null, rescue: null, canUndo: false, canRedo: false })
  // The files as they were before this session, and before a newer format is written over them.
  const upgrade = rawFormat(raw) < PROJECT_VERSION
  saving = saving.then(() => backupSafely(() => copies.make(raw, upgrade ? 'upgrade' : 'open')))
  scheduleCompile()
}
export async function closeProject() { await save(); await saving; if (state.saveState !== 'failed') set({ project: null, play: null, result: null }) }

// --- Building ---------------------------------------------------------------
let compileTimer = 0, checking = false, again = false, opened = 0
function scheduleCompile() { clearTimeout(compileTimer); compileTimer = window.setTimeout(() => void check(), 350) }
/** Writes a file into the project folder and returns its name. */
export async function writeFile(path: string, text: string) { await fs!.write(path, new TextEncoder().encode(text)) }
type Extra = Omit<Partial<CompileOptions>, 'readAsset' | 'cache'>
const compiler = new Compiling(readAsset)
export const compileNow = (extra: Extra = {}) => compiler.compile(state.project!, true, extra)
/** One at a time. What was typed meanwhile is compiled right after; the older result is shown until then. */
async function check() {
  if (checking) { again = true; return }
  checking = true
  try {
    do {
      again = false
      if (!state.project) return // closed meanwhile
      const at = opened, result = await compileNow()
      if (at === opened && state.project) set({ result })
    } while (again)
  } catch (e) { notify((e as Error).message, true) } finally { checking = false }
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
export const compileOther = (p: Project, extra: Extra = {}) => compiler.compile(p, false, { overrides: state.overrides, ...extra })
export const play = (t: Omit<PlayTarget, 'token'>) => set({ play: { ...t, token: Date.now() } })

export const playSetup = (t: TestSetup) => play({ ...t.place, setup: t })

// --- Navigation -------------------------------------------------------------
export function goTo(at: Location) {
  const tab: Record<Location['kind'], Tab> = { project: 'settings', scene: 'story', map: 'maps', character: 'characters', asset: 'assets', palette: 'assets', variable: 'variables', ui: 'ui', language: 'languages' }
  const s: Selection = { command: at.command }
  if (at.kind === 'scene') s.scene = at.id
  if (at.kind === 'map') { s.map = at.id; s.object = at.object; s.page = at.page }
  if (at.kind === 'character') s.character = at.id
  if (at.kind === 'asset') { s.asset = at.id; s.palette = undefined }
  if (at.kind === 'palette') s.palette = at.id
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
