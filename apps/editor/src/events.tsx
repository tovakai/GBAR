/** Vertical event list with nested blocks, command palette and inspector. */
import { reachableObjects } from './pieces.tsx'
import { CHUNK, Chunk } from './chunk.tsx'
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useFace } from './art.ts'
import { NodeView } from './nodes.tsx'
import { besideProblem, unsaid, COMMANDS, COMMAND_LIST, childLists, disconnect, slotList, type Slot, layoutDialogue, newId, textArea, walkCommands, type Command, type CommandDef, type Field } from '@reverie/core'
import { ConditionEditor, FieldInput, Num, Row, STRUCTURAL, Text } from './fields.tsx'
import { get, locate, notify, select, set, useProject, useStore } from './store.ts'

export type Mutate = (fn: (list: Command[]) => void, merge?: string) => void

export function createCommand(def: CommandDef): Command {
  const c: Command = { id: newId(), type: def.type }
  for (const f of def.fields) c[f.key] = structuredClone(f.default)
  const p = get().project!
  if (def.type === 'choice') c.options = [{ text: 'Yes', condition: null, commands: [] }, { text: 'No', condition: null, commands: [] }]
  if (def.type === 'switch') c.cases = [{ value: 0, commands: [] }, { value: 1, commands: [] }]
  if (def.type === 'random') c.branches = [{ weight: 1, commands: [] }, { weight: 1, commands: [] }]
  if (get().tab !== 'maps') { // scenes belong to no map
    if (def.fields.some((f) => f.kind === 'object') && c.object === 'self') c.object = 'player'
    if (def.type === 'changeTile') c.map = p.maps[0]?.id ?? ''
  }
  for (const f of def.fields) {
    if (f.optional || c[f.key] !== '') continue
    if (f.kind === 'character') c[f.key] = p.characters[0]?.id ?? ''
    if (f.kind === 'variable') c[f.key] = p.variables[0]?.id ?? ''
    if (f.kind === 'music' || f.kind === 'sound') c[f.key] = p.assets.find((a) => a.kind === f.kind)?.id ?? ''
    if (f.kind === 'map') c[f.key] = p.maps[0]?.id ?? ''
    if (f.kind === 'expression') c[f.key] = p.characters.find((x) => x.id === (c.character ?? c.speaker))?.expressions[0]?.id ?? ''
  }
  if (def.fields.some((f) => f.kind === 'condition') && p.variables[0]) c.condition = { var: p.variables[0].id }
  return c
}
const withNewIds = (c: Command): Command => { const x = structuredClone(c); walkCommands([x], (k) => { k.id = newId() }); return x }

/** `nodes` shows boxes and arrows; without it the view has a switch of its own. */
/** Heights in the list, for the parts not drawn: a command with the gap above it, the frame of a branch, an empty one. */
const ROW = 33.8, BLOCK = 29, EMPTY = 21

export function EventEditor({ list, mutate, empty, nodes, beside }: { list: Command[]; mutate: Mutate; empty: string; nodes?: boolean; /** Runs beside the story: offer only what can. */ beside?: boolean }) {
  const own = useStore((s) => s.eventNodes), boxes = nodes ?? own
  const selected = useStore((s) => s.sel.command), running = useStore((s) => s.running), ran = useStore((s) => s.ran), result = useStore((s) => s.result)
  const [slot, setSlot] = useState<Slot | null>(null), [collapsed, setCollapsed] = useState<Set<string>>(new Set()), [drop, setDrop] = useState('')
  const root = useRef<HTMLDivElement>(null), drag = useRef<string | null>(null)
  const problems = useMemo(() => new Map(result?.diagnostics.filter((d) => d.at.command).map((d) => [d.at.command!, d])), [result])
  useEffect(() => { if (!boxes) root.current?.querySelector('.cmd.running')?.scrollIntoView({ block: 'nearest' }) }, [running, boxes])
  // Twice, because parts of a long list take their real height only when they are drawn.
  useEffect(() => {
    if (boxes || !selected) return
    const show = () => root.current?.querySelector('.cmd.sel')?.scrollIntoView({ block: 'nearest' }); show()
    const t = setTimeout(show, 60); return () => clearTimeout(t)
  }, [selected, boxes])
  const current = selected ? locate(list, selected) : null

  const insertAll = (added: Command[], merge = '') => {
    if (!added.length) return
    mutate((l) => {
      const target = slot && slotList(l, slot)
      if (target) { target.splice(slot.index, 0, ...added); return }
      const at = selected ? locate(l, selected) : null
      if (at) at.list.splice(at.index + 1, 0, ...added); else l.push(...added)
    }, merge)
    setSlot(null); select({ command: added[0]!.id })
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.inspector [data-main-text]')?.focus())
  }
  const insert = (c: Command) => insertAll([c])
  const keep = () => { if (current) { const { tab, sel } = get(); set({ piece: { mode: 'save', from: { kind: 'commands', commands: current.list.slice(current.index), ...(tab === 'maps' ? { map: sel.map } : {}) }, name: COMMANDS.get(current.list[current.index]!.type)?.label ?? 'Commands' } }) } }
  const fetchPiece = () => set({ piece: { mode: 'insert', kind: 'commands', objects: reachableObjects(), place: (r, merge) => insertAll(r.commands, merge) } })
  const nextLine = () => {
    const c = current?.list[current.index]; if (!c) return
    const n = createCommand(COMMANDS.get(c.type)!)
    if (c.type === 'say') n.speaker = c.speaker
    n.text = ''; insert(n)
  }
  const move = (delta: number) => selected && mutate((l) => {
    const at = locate(l, selected); if (!at) return
    const to = at.index + delta; if (to < 0 || to >= at.list.length) return
    const [c] = at.list.splice(at.index, 1); at.list.splice(to, 0, c!)
  })
  const removeSelected = () => {
    if (!current) return
    const next = current.list[current.index + 1] ?? current.list[current.index - 1]
    mutate((l) => { const at = locate(l, selected!); if (at?.list[at.index]!.type === 'jump') disconnect(l, selected!); else at?.list.splice(at.index, 1) }); select({ command: next?.id })
  }
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).matches('input,textarea,select')) return
    const mod = e.ctrlKey || e.metaKey, cmd = current?.list[current.index]
    const hit = () => { e.preventDefault(); e.stopPropagation() }
    if (e.key === 'Delete' || e.key === 'Backspace') { hit(); removeSelected() }
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { hit(); move(e.key === 'ArrowUp' ? -1 : 1) }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      hit()
      const shown = (l: Command[]): string[] => l.flatMap((c) => [c.id, ...(collapsed.has(c.id) ? [] : childLists(c).flatMap((k) => shown(k.commands)))])
      const ids = boxes ? [...root.current!.querySelectorAll<HTMLElement>('.cmd')].map((x) => x.dataset.id!) : shown(list), i = ids.indexOf(selected ?? '')
      const id = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowUp' ? -1 : 1)))]
      if (id) { select({ command: id }); setSlot(null) }
    } else if (e.key === 'Enter') { hit(); document.querySelector<HTMLElement>('.inspector textarea, .inspector input, .inspector select')?.focus() }
    else if (mod && e.key === 'c' && cmd) { hit(); set({ clipboard: cmd }) }
    else if (mod && e.key === 'x' && cmd) { hit(); set({ clipboard: cmd }); removeSelected() }
    else if (mod && e.key === 'v' && get().clipboard) { hit(); insert(withNewIds(get().clipboard!)) }
    else if (mod && e.key === 'd' && cmd) { hit(); insert(withNewIds(cmd)) }
  }
  const dropAt = (s: Slot) => {
    const id = drag.current; drag.current = null; setDrop('')
    if (!id) return
    mutate((l) => {
      const from = locate(l, id); if (!from) return
      const moved = from.list[from.index]!
      if (s.parent && (s.parent === id || locate(childLists(moved).flatMap((x) => x.commands), s.parent))) return // not into itself
      const to = slotList(l, s); if (!to) return
      const index = to === from.list && from.index < s.index ? s.index - 1 : s.index
      from.list.splice(from.index, 1); to.splice(index, 0, moved)
    })
  }
  const gap = (s: Slot, text?: string) => {
    const key = `${s.parent}/${s.path}/${s.index}`, active = slot && key === `${slot.parent}/${slot.path}/${slot.index}`
    return <div className={`gap${active ? ' active' : ''}${drop === key ? ' drop' : ''}${text ? ' wide' : ''}`} title="Click to insert here" onClick={(e) => { e.stopPropagation(); setSlot(active ? null : s) }}
      onDragOver={(e: DragEvent) => { if (drag.current) { e.preventDefault(); setDrop(key) } }} onDragLeave={() => setDrop('')} onDrop={(e) => { e.preventDefault(); dropAt(s) }}>{text}</div>
  }
  const row = (c: Command, fold?: ReactNode) => {
    const def = COMMANDS.get(c.type), bad = problems.get(c.id)
    return <div className={`cmd nodrag nopan g-${def?.group ?? 'Unknown'}${selected === c.id ? ' sel' : ''}${running === c.id ? ' running' : ''}`} data-id={c.id} draggable
      onDragStart={(e) => { drag.current = c.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id) }} onDragEnd={() => { drag.current = null; setDrop('') }}
      onClick={(e) => { e.stopPropagation(); select({ command: c.id }); setSlot(null); root.current?.focus({ preventScroll: true }) }}>
      {fold}<b>{def?.label ?? `Unknown command: ${c.type}`}</b><span className="sum" title={boxes ? def?.summary(c) : undefined}>{def?.summary(c)}</span>
      {ran.has(c.id) && <span className="ran" title="Has run in the preview">✓</span>}
      {bad && <span className={`flag ${bad.severity}`} title={bad.message}>!</span>}
    </div>
  }
  const one = (c: Command, i: number, parent: string | null, path: (string | number)[]) => {
    const kids = childLists(c), closed = collapsed.has(c.id)
    return <Fragment key={c.id}>
      {gap({ parent, path, index: i })}
      {row(c, kids.length > 0 && <button type="button" className="icon fold" title={closed ? 'Expand' : 'Collapse'} onClick={(e) => { e.stopPropagation(); const n = new Set(collapsed); if (closed) n.delete(c.id); else n.add(c.id); setCollapsed(n) }}>{closed ? '▸' : '▾'}</button>)}
      {!closed && kids.map((k, n) => <div className="block" key={n}>
        <div className="blockhead">{k.label}</div>
        {render(k.commands, c.id, k.path)}
      </div>)}
    </Fragment>
  }
  /** What a list takes up on the screen, without drawing it. */
  const tall = (cmds: Command[]): number => cmds.reduce((h, c) => h + ROW + (collapsed.has(c.id) ? 0 : childLists(c).reduce((s, k) => s + BLOCK + (k.commands.length ? tall(k.commands) : EMPTY), 0)), 0)
  const render = (cmds: Command[], parent: string | null, path: (string | number)[]): ReactNode => <>
    {cmds.length <= CHUNK * 1.5 ? cmds.map((c, i) => one(c, i, parent, path)) : Array.from({ length: Math.ceil(cmds.length / CHUNK) }, (_, n) => {
      const part = cmds.slice(n * CHUNK, (n + 1) * CHUNK), has = (id: string | null | undefined) => !!id && locate(part, id) !== null
      return <Chunk key={n} height={tall(part)} keep={has(selected) || has(running)} busy={() => drag.current !== null}>{() => part.map((c, i) => one(c, n * CHUNK + i, parent, path))}</Chunk>
    })}
    {gap({ parent, path, index: cmds.length })}
    {!cmds.length && parent && <div className="hint" onClick={(e) => { e.stopPropagation(); setSlot({ parent, path, index: 0 }) }}>empty – click, then add a command</div>}
  </>

  return <div className="events">
    <div className={`eventlist${boxes ? ' flow' : ''}`} ref={root} tabIndex={0} onKeyDown={onKey} onClick={() => { select({ command: undefined }); setSlot(null) }}>
      {nodes === undefined && <div className="segment small">{[false, true].map((v) => <button type="button" key={String(v)} className={own === v ? 'on' : ''} onClick={(e) => { e.stopPropagation(); set({ eventNodes: v }) }}>{v ? 'Nodes' : 'Events'}</button>)}</div>}
      {!list.length && <p className="hint">{empty}</p>}
      {boxes ? <NodeView list={list} mutate={mutate} selected={selected} running={running} row={row} gap={gap} slot={slot} onSlot={(s) => { setSlot(s); select({ command: undefined }); document.querySelector<HTMLInputElement>('#palette-search')?.select(); notify('Now pick a command') }} /> : render(list, null, [])}
    </div>
    <Palette beside={!!beside} onAdd={(d) => insert(createCommand(d))} onPiece={fetchPiece} where={slot ? 'at the marked position' : current ? 'after the selected command' : 'at the end'} />
    <Inspector list={list} mutate={mutate} onNext={nextLine} onKeep={keep} />
  </div>
}

function Palette({ onAdd, onPiece, where, beside }: { onAdd(d: CommandDef): void; onPiece(): void; where: string; beside: boolean }) {
  const [q, setQ] = useState('')
  const hits = COMMAND_LIST.filter((d) => d.label.toLowerCase().includes(q.toLowerCase()) && !(beside && besideProblem(d)))
  const groups = [...new Set(hits.map((d) => d.group))]
  return <div className="palette">
    <input type="search" id="palette-search" placeholder="Add command… ( / )" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { onAdd(hits[0]); setQ('') } if (e.key === 'Escape') { setQ(''); e.currentTarget.blur() } }} />
    <div className="hint">Adds {where}</div>
    <button type="button" title="Inserts commands saved from another game" onClick={onPiece}>Insert saved…</button>
    {groups.map((g) => <div key={g} className="pgroup"><h4>{g}</h4>{hits.filter((d) => d.group === g).map((d) => <button type="button" key={d.type} className={`g-${g}`} onClick={() => onAdd(d)}>{d.label}</button>)}</div>)}
  </div>
}

function Inspector({ list, mutate, onNext, onKeep }: { list: Command[]; mutate: Mutate; onNext(): void; onKeep(): void }) {
  const id = useStore((s) => s.sel.command), result = useStore((s) => s.result), p = useProject(), face = useFace()
  const hit = id ? locate(list, id) : null, c = hit?.list[hit.index], def = c && COMMANDS.get(c.type)
  if (!c || !def) return <aside className="inspector"><p className="hint">Select a command to edit it.<br /><br />↑↓ select · Alt+↑↓ move · Ctrl+D duplicate · Ctrl+C/X/V copy, cut, paste · Del remove · drag to rearrange</p></aside>
  const change = (key: string, v: unknown) => mutate((l) => { const h = locate(l, c.id); if (h) h.list[h.index]![key] = v }, `${c.id}.${key}`)
  const long = def.fields.some((f) => f.kind === 'longtext') && c.type !== 'comment'
  const vars = new Map(p.variables.map((v, i) => [v.id, i])), lay = long ? layoutDialogue(String(c.text ?? ''), (v) => vars.get(v), undefined, textArea(p.meta.ui.box, face.data.lineHeight), face) : null
  return <aside className="inspector" key={c.id}>
    <h3>{def.label}</h3>
    {result?.diagnostics.filter((d) => d.at.command === c.id).map((d, i) => <p key={i} className={`note ${d.severity}`}>{d.message}</p>)}
    {def.fields.filter((f) => !f.when || f.when(c)).map((f) => STRUCTURAL.has(f.kind)
      ? f.kind !== 'commands' && <Branches key={f.key} field={f} value={(c[f.key] as any[]) ?? []} onChange={(v) => change(f.key, v)} />
      : f.kind === 'condition' || f.kind === 'expr' || f.kind === 'tile' ? <div className="stack" key={f.key}><span>{f.label}</span><FieldInput field={f} command={c} onChange={(v) => change(f.key, v)} /></div>
      : <Row key={f.key} label={f.label}><FieldInput field={f} command={c} onChange={(v) => change(f.key, v)} onNext={onNext} /></Row>)}
    {def.hint && <p className="hint">{def.hint}</p>}
    {lay && <>
      <div className="pages" aria-label="Line breaks on screen">{lay.pages.map((pg, i) => <pre key={i}>{pg.join('\n') || ' '}</pre>)}</div>
      <p className="hint">{lay.pages.length > 1 ? `${lay.pages.length} pages; the player presses A between them. ` : ''}Ctrl+Enter adds the next line.<br />Insert values with {'{variable_id}'}, and {'{pause 30}'}, {'{speed 4}'}, {'{color accent}'}, {'{color text}'}, {'{shake on}'}, {'{shake off}'}, {'{garble 30}'}, {'{garble off}'}. {'{cut}'} breaks the line off there, and the next command cuts in without a key.</p>
      {unsaid(String(c.text ?? '')) && <p className="hint">Never shown, because the line breaks off before: “{unsaid(String(c.text))}”</p>}
    </>}
    <button type="button" title="Saves this command and, if you like, those after it, to insert them in other games" onClick={onKeep}>Save for other games…</button>
  </aside>
}

function Branches({ field, value, onChange }: { field: Field; value: any[]; onChange(v: any[]): void }) {
  const patch = (i: number, o: object) => onChange(value.map((x, k) => (k === i ? { ...x, ...o } : x)))
  const swap = (i: number, j: number) => { const n = [...value];[n[i], n[j]] = [n[j], n[i]]; onChange(n) }
  const full = field.kind === 'options' && value.length >= 6
  return <div className="stack"><span>{field.label}</span>
    {value.map((o, i) => <div className="branch" key={i}>
      <div className="condhead">
        {field.kind === 'options' && <Text aria-label={`Option ${i + 1}`} value={o.text} onChange={(text) => patch(i, { text })} />}
        {field.kind === 'cases' && <>When it is <Num aria-label="Case value" value={o.value} onChange={(v) => patch(i, { value: v })} /></>}
        {field.kind === 'branches' && <>Weight <Num aria-label="Weight" min={0} max={1000} value={o.weight} onChange={(v) => patch(i, { weight: Math.max(0, v) })} /></>}
        <button type="button" className="icon" title="Move up" disabled={!i} onClick={() => swap(i, i - 1)}>↑</button>
        <button type="button" className="icon" title="Remove" disabled={value.length < 2} onClick={() => { if (!o.commands.length || confirm('Remove this branch and the commands in it?')) onChange(value.filter((_, k) => k !== i)) }}>✕</button>
      </div>
      {field.kind === 'options' && (o.condition === null || o.condition === undefined
        ? <button type="button" className="link" onClick={() => patch(i, { condition: { var: get().project!.variables[0]?.id ?? '' } })}>Only show if…</button>
        : <ConditionEditor value={o.condition} onChange={(condition) => patch(i, { condition })} onRemove={() => patch(i, { condition: null })} />)}
    </div>)}
    <button type="button" disabled={full} onClick={() => onChange([...value, { ...(field.kind === 'options' ? { text: 'Option', condition: null } : field.kind === 'cases' ? { value: Math.max(-1, ...value.map((x) => x.value)) + 1 } : { weight: 1 }), commands: [] }])}>+ Add</button>
  </div>
}
