/** Copies of the project: what there is, what has changed since, and bringing it back. */
import { useCallback, useEffect, useState } from 'react'
import { Backups, type Backup, type Change } from '@reverie/core'
import { Row, Text } from './fields.tsx'
import { backupMinutes, backupNow, bringBackItem, changeBackup, guard, listBackups, notify, removeBackup, restoreBackup, set, setBackupMinutes, sinceBackup, useStore } from './store.ts'

const WHY: Record<Backup['reason'], string> = { open: 'When the project was opened', work: 'While working', upgrade: 'Before the upgrade to a newer format', restore: 'Before going back to another backup', own: 'Made by you' }
const KINDS: Record<Change['kind'], string> = { scene: 'Scene', map: 'Map', character: 'Character', language: 'Language', asset: 'Asset', variable: 'Variable', settings: '' }
const HOW: Record<Change['how'], string> = { changed: 'changed since', gone: 'no longer in the project', new: 'added since' }
export const when = (b: Backup) => new Date(b.time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const size = (n: number) => n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KiB` : `${(n / 1048576).toFixed(1)} MiB`

/** For a project that cannot be opened. */
export function Rescue() {
  const r = useStore((s) => s.rescue)!
  return <div className="rescue"><p className="note error">{r.path} cannot be opened: {r.error}</p>
    <p>There are backups of this project. Going back to one keeps a copy of the damaged files too.</p>
    <ul>{r.backups.slice(0, 20).map((b) => <li key={b.id}><button type="button" onClick={guard(() => restoreBackup(b, r.path))}>{when(b)} <span className="hint">{b.note || WHY[b.reason]}</span></button></li>)}</ul>
    <button type="button" onClick={() => set({ rescue: null })}>Close</button></div>
}

export function BackupList() {
  const [list, setList] = useState<Backup[]>([]), [note, setNote] = useState(''), [open, setOpen] = useState(''), [minutes, setMinutes] = useState(backupMinutes), project = useStore((s) => s.project)
  const refresh = useCallback(() => { listBackups().then(setList).catch(() => {}) }, [])
  const saved = useStore((s) => s.saveState)
  useEffect(() => { if (saved === 'saved') refresh() }, [refresh, saved])
  const act = (fn: () => Promise<unknown>) => guard(async () => { await fn(); refresh() })
  return <>
    <h3>Backups</h3>
    <p className="hint">Copies are made when you open the project and while you work, before it is upgraded to a newer format, and before you go back to another copy. They are in the folder .reverie/backups of the project, on this computer only: copy the whole project folder to another disk now and then.</p>
    <Row label="While working, every"><select aria-label="Time between backups" value={minutes} onChange={(e) => { const n = Number(e.target.value); setBackupMinutes(n); setMinutes(n) }}>{[...new Set([5, 10, 30, 60, minutes])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} minutes</option>)}</select></Row>
    <form className="condhead" onSubmit={(e) => { e.preventDefault(); act(async () => { notify(await backupNow(note.trim()) ? 'Backup made' : 'There was a backup of exactly this already. It is kept now'); setNote('') })() }}>
      <Text aria-label="Name of the backup" placeholder="Name, for example: before the new ending" value={note} onChange={setNote} /><button type="submit">Back up now</button></form>
    <ul className="backups">{list.map((b) => <li key={b.id} className={open === b.id ? 'on' : ''}>
      <button type="button" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? '' : b.id)}>{when(b)} <b>{b.note}</b> <span className="hint">{b.note && b.reason === 'own' ? '' : WHY[b.reason]}{b.keep ? ' · kept' : ''}</span></button>
      {open === b.id && project && <Details key={b.id} b={b} act={act} />}</li>)}</ul>
    {list.length > 0 && <p className="hint">{list.length} backups, {size(Backups.size(list))}. Everything from the last two hours stays; older copies are thinned out to one per hour, day and week. Those marked as kept stay until you delete them.</p>}
  </>
}

function Details({ b, act }: { b: Backup; act(fn: () => Promise<unknown>): () => void }) {
  const project = useStore((s) => s.project), [changes, setChanges] = useState<Change[] | string>([]), [busy, setBusy] = useState(true)
  useEffect(() => {
    let on = true
    const t = setTimeout(() => sinceBackup(b).then((c) => { if (on) { setChanges(c); setBusy(false) } }, (e) => { if (on) { setChanges((e as Error).message); setBusy(false) } }), 50)
    return () => { on = false; clearTimeout(t) }
  }, [b, project])
  if (typeof changes === 'string') return <div className="details"><p className="note error">{changes}</p><button type="button" onClick={act(() => removeBackup(b))}>Delete</button></div>
  return <div className="details">
    {b.missing && <p className="note warning">Could not be read when this copy was made: {b.missing.join(', ')}</p>}
    {busy ? <p className="hint">Comparing…</p> : !changes.length ? <p className="hint">Nothing has changed since.</p> : <table><tbody>{changes.map((c) => <tr key={`${c.kind}/${c.id}`}><td>{KINDS[c.kind]} {c.name}</td><td className="hint">{HOW[c.how]}</td>
      <td>{c.how !== 'new' && (c.kind === 'scene' || c.kind === 'map' || c.kind === 'character') && <button type="button" title={`Puts this ${c.kind} back as it was. Ctrl+Z undoes it.`} onClick={guard(async () => { await bringBackItem(b, c.kind as 'scene', c.id); notify(`${c.name} is back as it was. Undo with Ctrl+Z. Build and Test lists anything it misses.`) })}>Bring back</button>}</td></tr>)}</tbody></table>}
    <div className="toolbar"><button type="button" className="primary" disabled={busy || !changes.length} onClick={() => { if (confirm(`Go back to the whole project as it was on ${when(b)}? The present state is kept as a backup first.`)) guard(async () => { await restoreBackup(b); set({ tab: 'settings' }); notify(`The project is as it was on ${when(b)}`) })() }}>Restore everything</button>
      <button type="button" onClick={act(() => changeBackup(b, { keep: !b.keep }))}>{b.keep ? 'May be thinned out' : 'Keep'}</button>
      <button type="button" onClick={() => { if (confirm(`Delete the backup of ${when(b)}? This cannot be undone.`)) act(() => removeBackup(b))() }}>Delete</button></div>
  </div>
}
