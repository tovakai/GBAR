/** Choosing what a new project starts from, and saving and inserting parts of a game. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { STARTERS, linksOf, takePiece, type GamePiece, type LibraryItem, type Link } from '@reverie/core'
import { Num, Row, Text } from './fields.tsx'
import { get, guard, insertPiece, library, notify, savePiece, saveTemplate, set, useProject, useStore, type Origin, type PieceTask } from './store.ts'

const KINDS: Record<Link['kind'], string> = { variable: 'Variable', character: 'Character', scene: 'Scene', map: 'Map', object: 'Object' }
const day = (i: LibraryItem) => new Date(i.time).toLocaleDateString(undefined, { dateStyle: 'medium' })

export function StartFrom({ value, onChange }: { value: Origin; onChange(v: Origin): void }) {
  const [own, setOwn] = useState<LibraryItem[]>([]), refresh = () => library.list().then((l) => setOwn(l.filter((i) => i.kind === 'project')))
  useEffect(() => { refresh().catch(() => {}) }, [])
  const option = (v: Origin, name: string, text: string, extra?: ReactNode) => { const on = typeof value === 'string' ? value === v : typeof v !== 'string' && v.id === value.id; return <div key={typeof v === 'string' ? v : `own/${v.id}`} className={`origin${on ? ' on' : ''}`}><label><input type="radio" name="origin" checked={on} onChange={() => onChange(v)} /><b>{name}</b><span className="hint">{text}</span></label>{extra}</div> }
  return <fieldset className="origins"><legend>Start from</legend>{STARTERS.map((s) => option(s.id, s.name, s.text))}
    {own.map((i) => option(i, i.name, `Your template, saved ${day(i)}`, <button type="button" className="icon" title={`Delete the template ${i.name}`} onClick={() => { if (confirm(`Delete the template “${i.name}”? Projects made from it are not touched. This cannot be undone.`)) guard(async () => { await library.remove(i); if (typeof value !== 'string' && value.id === i.id) onChange('empty'); await refresh() })() }}>✕</button>))}</fieldset>
}

export function TemplateForm() {
  const name = useProject().meta.name, [v, setV] = useState(name), [busy, setBusy] = useState(false)
  return <><h3>Template</h3><p className="hint">Saves a copy of this whole project that new projects can start from. Later changes to this project do not change the template.</p>
    <form className="condhead" onSubmit={(e) => { e.preventDefault(); setBusy(true); guard(async () => { try { await saveTemplate(v.trim()); notify(`${v.trim()} can now be chosen when you make a new project`) } finally { setBusy(false) } })() }}><Text aria-label="Name of the template" value={v} onChange={setV} /><button type="submit" disabled={busy || !v.trim()}>Save as template</button></form></>
}

export function PieceDialog() {
  const task = useStore((s) => s.piece); if (!task) return null
  const close = () => set({ piece: null })
  return <div className="backdrop" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close() }}><div className="dialog" role="dialog" aria-modal="true" aria-label={task.mode === 'save' ? 'Save for other games' : 'Insert a piece'}>
    {task.mode === 'save' ? <Save task={task} close={close} /> : <Insert task={task} close={close} />}</div></div>
}
const names = (l: { name: string }[]) => l.slice(0, 8).map((x) => x.name).join(', ') + (l.length > 8 ? ` and ${l.length - 8} more` : '')

function Save({ task, close }: { task: PieceTask & { mode: 'save' }; close(): void }) {
  const p = useProject(), [name, setName] = useState(task.name), [count, setCount] = useState(1), [busy, setBusy] = useState(false), all = task.from.kind === 'commands' ? task.from.commands : []
  const from = useMemo(() => (task.from.kind === 'commands' ? { ...task.from, commands: task.from.commands.slice(0, count) } : task.from), [task, count]), piece = useMemo(() => takePiece(p, from, name), [p, from, name]), q = piece.project
  const save = guard(async () => { setBusy(true); try { await savePiece(name.trim(), from); close(); notify(`${name.trim()} can now be inserted in your other games`) } finally { setBusy(false) } })
  const brings = [['Variables', q.variables], ['Characters', q.characters], ['Scenes it calls', q.scenes.filter((s) => s.id !== q.meta.startScene)], ['Files', q.assets]] as const
  return <form onSubmit={(e) => { e.preventDefault(); save() }}><h3>Save for other games</h3>
    <Row label="Name"><input type="text" aria-label="Name of the piece" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Row>
    {all.length > 1 && <Row label="Commands, from the selected one"><Num aria-label="Number of commands" min={1} max={all.length} value={count} onChange={(v) => setCount(Math.max(1, Math.min(all.length, v)))} /></Row>}
    {brings.filter(([, l]) => l.length).map(([label, l]) => <p key={label}><b>{label}:</b> {names(l)}</p>)}
    {piece.outside.length > 0 && <p className="note warning">Not part of it: {piece.outside.map((o) => `${KINDS[o.kind].toLowerCase()} ${o.name}`).join(', ')}. You choose what stands for them when you insert it.</p>}
    {task.from.kind === 'object' && <p className="hint">Tiles and variations of the map are not part of an object.</p>}
    <div className="toolbar"><button type="submit" className="primary" disabled={busy || !name.trim()}>Save</button><button type="button" onClick={close}>Cancel</button></div></form>
}

function Insert({ task, close }: { task: PieceTask & { mode: 'insert' }; close(): void }) {
  const p = useProject(), [list, setList] = useState<LibraryItem[] | null>(null), [item, setItem] = useState<LibraryItem | null>(null), [piece, setPiece] = useState<GamePiece | null>(null), [links, setLinks] = useState<Link[]>([]), [busy, setBusy] = useState(false)
  const refresh = () => library.list().then((l) => setList(l.filter((i) => i.kind === task.kind)))
  useEffect(() => { refresh().catch((e) => notify((e as Error).message, true)) }, [])
  const choose = guard(async (i: LibraryItem) => { setPiece(null); setItem(i); const x = await library.piece(i); setLinks(linksOf(x, p, task.objects)); setPiece(x) })
  const options = (l: Link): { id: string; name: string }[] => l.kind === 'variable' ? p.variables.filter((v) => v.kind === piece!.project.variables.find((x) => x.id === l.id)?.kind) : l.kind === 'character' ? p.characters : l.kind === 'scene' ? p.scenes : l.kind === 'map' ? p.maps : task.objects
  const insert = guard(async () => { setBusy(true); try { const r = await insertPiece(item!, piece!, links, task); close(); notify([`${item!.name} is inserted. Undo with Ctrl+Z.`, ...r.notes].join(' ')) } finally { setBusy(false) } })
  return <><h3>Insert a {task.kind === 'scene' ? 'scene' : task.kind === 'object' ? 'map object' : 'group of commands'}</h3>
    {list && !list.length && <p className="hint">{task.kind === 'scene' ? 'Nothing is saved yet. Open a scene in any project and choose Save for other games.' : task.kind === 'object' ? 'Nothing is saved yet. Select an object on a map in any project and choose Save for other games.' : 'Nothing is saved yet. Select a command in any project and choose Save for other games.'}</p>}
    <ul className="pieces">{list?.map((i) => <li key={i.id} className={i.id === item?.id ? 'on' : ''}><button type="button" onClick={() => choose(i)}>{i.name} <span className="hint">{day(i)}</span></button><button type="button" className="icon" title={`Delete ${i.name}`} onClick={() => { if (confirm(`Delete “${i.name}” from your pieces? Games it was inserted in are not touched. This cannot be undone.`)) guard(async () => { await library.remove(i); if (item?.id === i.id) { setItem(null); setPiece(null) } await refresh() })() }}>✕</button></li>)}</ul>
    {piece && links.length > 0 && <><p className="hint">What should stand for these in this game?</p><div className="links">{links.map((l, n) => <Row key={`${l.kind}/${l.id}`} label={`${KINDS[l.kind]} ${l.name}`}><select aria-label={`${KINDS[l.kind]} ${l.name}`} value={l.use ?? ''} onChange={(e) => setLinks(links.map((x, k) => (k === n ? { ...x, use: e.target.value || null } : x)))}>
      <option value="">{l.own ? 'Add it as a new one' : 'Nothing yet: choose later'}</option>{options(l).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Row>)}</div></>}
    {links.some((l) => !l.own && l.use === null) && <p className="note warning">What is left open is listed as an error in Build and Test until you choose something.</p>}
    <div className="toolbar"><button type="button" className="primary" disabled={!piece || busy} onClick={insert}>Insert</button><button type="button" onClick={close}>Cancel</button></div></>
}

/** Objects that commands in the open tab can name. */
export function reachableObjects() { const { project, tab, sel } = get(); return project!.maps.filter((m) => tab !== 'maps' || m.id === sel.map).flatMap((m) => m.objects) }
