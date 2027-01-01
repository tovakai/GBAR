import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { backend } from './backend.ts'
import { AudioTab } from './audio.tsx'
import { PieceDialog, StartFrom } from './pieces.tsx'
import { Rescue } from './backups.tsx'
import { MapsTab } from './maps.tsx'
import { AssetsTab, BuildTab, CharactersTab, SettingsTab, StoryTab, VariablesTab } from './panels.tsx'
import { Preview, selfTest } from './preview.tsx'
import { backupNow, listBackups, sinceBackup, buildGame, closeProject, errorsOf, get, guard, openProject, play, playSetup, redo, save, set, undo, useStore, type Origin, type Tab } from './store.ts'
import './styles.css'

import { LanguagesTab } from './languages.tsx'
import { InterfaceTab } from './interface.tsx'

const TABS: [Tab, string, () => React.JSX.Element][] = [['story', 'Story', StoryTab], ['maps', 'Maps', MapsTab], ['characters', 'Characters', CharactersTab], ['assets', 'Assets', AssetsTab], ['audio', 'Audio', AudioTab], ['variables', 'Variables', VariablesTab], ['ui', 'Interface', InterfaceTab], ['languages', 'Languages', LanguagesTab], ['settings', 'Project Settings', SettingsTab], ['build', 'Build and Test', BuildTab]]

function Welcome() {
  const [recent, setRecent] = useState<string[]>([]), [name, setName] = useState('My Game'), [from, setFrom] = useState<Origin>('empty')
  useEffect(() => { backend.recent().then(setRecent).catch(() => {}) }, [])
  const open = guard((p: string) => openProject(p))
  const pick = guard(async (create: boolean) => {
    if (backend.desktop) { const dir = await backend.pick(); if (dir) await openProject(dir, create ? name : undefined, from) }
    else if (create) await openProject(name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game', name, from)
  })
  return <div className="welcome"><h1>Reverie Engine</h1><p>Narrative games for the Game Boy Advance.</p>
    <div className="condhead"><input type="text" aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} /><button type="button" className="primary" disabled={!name.trim()} onClick={() => pick(true)}>New project{backend.desktop ? '…' : ''}</button>{backend.desktop && <button type="button" onClick={() => pick(false)}>Open folder…</button>}</div>
    <StartFrom value={from} onChange={setFrom} />
    {recent.length > 0 && <><h3>{backend.desktop ? 'Recent projects' : 'Projects'}</h3><ul>{recent.map((r) => <li key={r}><button type="button" onClick={() => open(r)}>{r}</button></li>)}</ul></>}
  </div>
}

function App() {
  const loaded = useStore((s) => !!s.project), rescue = useStore((s) => !!s.rescue), message = useStore((s) => s.message)
  return <>{loaded ? <Workspace /> : rescue ? <div className="welcome"><h1>Reverie Engine</h1><Rescue /></div> : <Welcome />}{message && <div role="status" className={`toast${message.error ? ' error' : ''}`} onClick={() => set({ message: null })}>{message.text}</div>}</>
}
function Workspace() {
  const tab = useStore((s) => s.tab), name = useStore((s) => s.project!.meta.name), saveState = useStore((s) => s.saveState), result = useStore((s) => s.result), canUndo = useStore((s) => s.canUndo), canRedo = useStore((s) => s.canRedo), building = useStore((s) => s.building), tests = useStore((s) => s.project!.tests)
  const [dock, setDock] = useState(() => Number(localStorage.getItem('reverie.dock')) || 500)
  const View = TABS.find((t) => t[0] === tab)![2], errors = errorsOf(result?.diagnostics), warnings = (result?.diagnostics.length ?? 0) - errors
  return <div className="app" style={{ gridTemplateColumns: `minmax(0,1fr) 5px ${dock}px` }}>
    <header className="top"><button type="button" className="brand" title="Close project" onClick={guard(closeProject)}>◐ {name}</button>
      <div className="tabs" role="tablist">{TABS.map(([id, label]) => <button type="button" role="tab" aria-selected={tab === id} key={id} onClick={() => set({ tab: id })}>{label}{id === 'build' && errors > 0 && <em className="flag error">{errors}</em>}{id === 'build' && !errors && warnings > 0 && <em className="flag warning">{warnings}</em>}</button>)}</div>
      <button type="button" disabled={!canUndo} title="Undo (Ctrl+Z)" onClick={undo}>↶</button><button type="button" disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" onClick={redo}>↷</button>
      <span className={`save ${saveState}`}>{{ saved: 'Saved', pending: 'Editing…', saving: 'Saving…', failed: 'Not saved!' }[saveState]}</span>
      <button type="button" title="Preview (F5)" onClick={() => play({ kind: 'start' })}>▶ Play</button>{tests.length > 0 && <select aria-label="Play a test setup" className="setups" title="Play a test setup" value="" onChange={(e) => { const t = tests.find((x) => x.id === e.target.value); if (t) playSetup(t) }}><option value="">Setups</option>{tests.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}<button type="button" className="primary" disabled={building} title="Build and open in mGBA (F9)" onClick={guard(() => buildGame(true))}>{building ? 'Building…' : 'Run in mGBA'}</button></header>
    <div className="work"><View /></div>
    <div className="split" onPointerDown={(e) => { const x = e.clientX, w = dock, el = e.currentTarget; el.setPointerCapture(e.pointerId); el.onpointermove = (m) => setDock(Math.max(260, Math.min(760, w + x - m.clientX))); el.onpointerup = () => { el.onpointermove = null; setDock((d) => { localStorage.setItem('reverie.dock', String(d)); return d }) } }} />
    <Preview /><PieceDialog />
  </div>
}

window.addEventListener('keydown', (e) => {
  if (!get().project || get().piece) return
  const mod = e.ctrlKey || e.metaKey, typing = (e.target as HTMLElement).matches('input,textarea,select')
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
  else if (mod && e.key === 'y') { e.preventDefault(); redo() }
  else if (mod && e.key === 's') { e.preventDefault(); void save() }
  else if (e.key === 'F5') { e.preventDefault(); play({ kind: 'start' }) }
  else if (e.key === 'F9') { e.preventDefault(); guard(() => buildGame(true))() }
  else if (e.key === '/' && !typing) { const i = document.getElementById('palette-search'); if (i) { e.preventDefault(); i.focus() } }
})
window.addEventListener('beforeunload', (e) => { if (get().project && get().saveState !== 'saved') { void save(); e.preventDefault() } })

/** Backups and the library use the native file access; the library is left as it was. */
async function storageTest() {
  await save(); await backupNow('')
  const probe = `self-test-${Date.now()}.txt`, data = new Uint8Array([0, 1, 254, 255]), copies = await listBackups()
  await backend.library.write(probe, data); const back = await backend.library.read(probe), there = (await backend.library.list('.')).includes(probe); await backend.library.remove(probe)
  if (!there || back.join() !== data.join() || (await backend.library.list('.')).includes(probe)) throw new Error('the library folder does not work')
  if (!copies.length || (await sinceBackup(copies[0]!)).length) throw new Error('the backup differs from the project')
  return `${copies.length} backup${copies.length === 1 ? '' : 's'}`
}
void backend.startup().then(async ([project, smoke]) => {
  try {
    if (project) await openProject(project)
    if (smoke) { const result = `${await selfTest()}, ${await storageTest()}`; await buildGame(false); await backend.smokeDone(true, result) }
  } catch (e) { guard(async () => { throw e })(); if (smoke) await backend.smokeDone(false, (e as Error).message) }
})
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
