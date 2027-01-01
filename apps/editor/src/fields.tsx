/** Form controls shared by all inspectors, including the visual expression editor. */
import { useMemo, useRef, type ReactNode } from 'react'
import { type Expr, type ExprOp, type Field, type Command, type GameMap, type Project } from '@reverie/core'
import { toCanvas, useImage } from './art.ts'
import { TilePicker } from './maps.tsx'
import { endMerge, findAsset, findMap, get, useProject } from './store.ts'

export const Row = ({ label, children }: { label: string; children: ReactNode }) => <label className="row"><span>{label}</span>{children}</label>
export function Text({ value, onChange, ...rest }: { value: string; onChange(v: string): void; placeholder?: string; maxLength?: number; 'aria-label'?: string }) {
  return <input type="text" value={value} onChange={(e) => onChange(e.target.value)} onBlur={endMerge} {...rest} />
}
export function Num({ value, onChange, min, max, ...rest }: { value: number; onChange(v: number): void; min?: number; max?: number; 'aria-label'?: string }) {
  return <input type="number" value={Number.isFinite(value) ? value : ''} min={min} max={max} step={1} onBlur={endMerge} {...rest}
    onChange={(e) => { const v = Math.round(Number(e.target.value)); if (e.target.value !== '' && Number.isFinite(v)) onChange(v) }} />
}
export const Check = ({ value, onChange, ...rest }: { value: boolean; onChange(v: boolean): void; 'aria-label'?: string }) => <input type="checkbox" {...rest} checked={value} onChange={(e) => onChange(e.target.checked)} />
export function Pick({ value, options, none, onChange, ...rest }: { value: string | null | undefined; options: readonly (string | { id: string; name: string })[]; none?: string; onChange(v: string): void; 'aria-label'?: string }) {
  const list = options.map((o) => (typeof o === 'string' ? { id: o, name: o } : o)), v = value ?? ''
  const known = v === '' ? none !== undefined : list.some((o) => o.id === v)
  return <select value={v} onChange={(e) => onChange(e.target.value)} className={known ? '' : 'bad'} {...rest}>
    {none !== undefined ? <option value="">{none}</option> : v === '' && <option value="">– choose –</option>}
    {!known && v !== '' && <option value={v}>{v} (missing)</option>}
    {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
  </select>
}

const CMP: [ExprOp, string][] = [['eq', '='], ['ne', '≠'], ['lt', '<'], ['le', '≤'], ['gt', '>'], ['ge', '≥']]
const MATH: [ExprOp, string][] = [['add', '+'], ['sub', '−'], ['mul', '×'], ['div', '÷'], ['mod', 'mod']]
const firstVar = (p: Project): Expr => ({ var: p.variables[0]?.id ?? '' })

/** A number, a variable, arithmetic on two values, or a random number. */
export function ValueEditor({ value, onChange }: { value: Expr; onChange(e: Expr): void }) {
  const p = useProject()
  const kind = typeof value === 'number' ? 'number' : 'var' in value ? 'var' : value.op === 'rand' ? 'rand' : 'math'
  const swap = (k: string) => onChange(k === 'number' ? 0 : k === 'var' ? firstVar(p) : k === 'rand' ? { op: 'rand', args: [6] } : { op: 'add', args: [typeof value === 'object' && 'op' in value ? 0 : value, 1] })
  return <span className="expr">
    <Pick aria-label="Value type" value={kind} options={[{ id: 'number', name: 'Number' }, { id: 'var', name: 'Variable' }, { id: 'math', name: 'Maths' }, { id: 'rand', name: 'Random below' }]} onChange={swap} />
    {typeof value === 'number' ? <Num aria-label="Number" value={value} onChange={onChange} />
      : 'var' in value ? <Pick aria-label="Variable" value={value.var} options={p.variables} onChange={(v) => onChange({ var: v })} />
      : value.op === 'rand' ? <ValueEditor value={value.args[0]!} onChange={(a) => onChange({ op: 'rand', args: [a] })} />
      : <span className="expr nest">
        <ValueEditor value={value.args[0] ?? 0} onChange={(a) => onChange({ op: value.op, args: [a, value.args[1] ?? 0] })} />
        <Pick aria-label="Operator" value={value.op} options={MATH.map(([id, name]) => ({ id, name }))} onChange={(op) => onChange({ op: op as ExprOp, args: value.args })} />
        <ValueEditor value={value.args[1] ?? 0} onChange={(a) => onChange({ op: value.op, args: [value.args[0] ?? 0, a] })} />
      </span>}
  </span>
}

/** Flags, comparisons, and nested ALL / ANY / NOT groups. */
export function ConditionEditor({ value, onChange, onRemove }: { value: Expr; onChange(e: Expr): void; onRemove?(): void }) {
  const p = useProject()
  const op = typeof value === 'object' && 'op' in value ? value.op : null
  const kind = typeof value === 'number' ? 'always' : 'var' in value ? 'on' : op === 'and' || op === 'or' ? op : op === 'not' && typeof value.args[0] === 'object' && 'var' in value.args[0]! ? 'off' : op === 'not' ? 'not' : 'compare'
  const args = typeof value === 'object' && 'op' in value ? value.args : []
  const v0 = (e: Expr): Expr => (typeof e === 'object' && 'var' in e ? e : typeof e === 'object' && 'op' in e && e.args[0] !== undefined ? v0(e.args[0]) : firstVar(p))
  const swap = (k: string) => {
    if ((k === 'and' || k === 'or') && (op === 'and' || op === 'or')) return onChange({ op: k, args })
    onChange(k === 'on' ? v0(value) : k === 'off' ? { op: 'not', args: [v0(value)] } : k === 'compare' ? { op: 'ge', args: [v0(value), 1] } : k === 'not' ? { op: 'not', args: [{ op: 'and', args: [value] }] } : k === 'always' ? 1 : { op: k as ExprOp, args: [value] })
  }
  const inner = args[0] as Expr
  return <div className="cond">
    <div className="condhead">
      <Pick aria-label="Condition type" value={kind} onChange={swap} options={[{ id: 'on', name: 'Flag is on' }, { id: 'off', name: 'Flag is off' }, { id: 'compare', name: 'Compare' }, { id: 'and', name: 'All of' }, { id: 'or', name: 'Any of' }, { id: 'not', name: 'Not' }, { id: 'always', name: 'Always' }]} />
      {kind === 'on' && <Pick aria-label="Variable" value={(value as { var: string }).var} options={p.variables} onChange={(v) => onChange({ var: v })} />}
      {kind === 'off' && <Pick aria-label="Variable" value={(inner as { var: string }).var} options={p.variables} onChange={(v) => onChange({ op: 'not', args: [{ var: v }] })} />}
      {onRemove && <button type="button" className="icon" title="Remove condition" onClick={onRemove}>✕</button>}
    </div>
    {kind === 'compare' && op && <span className="expr nest">
      <ValueEditor value={args[0] ?? 0} onChange={(a) => onChange({ op, args: [a, args[1] ?? 0] })} />
      <Pick aria-label="Comparison" value={op} options={CMP.map(([id, name]) => ({ id, name }))} onChange={(o) => onChange({ op: o as ExprOp, args })} />
      <ValueEditor value={args[1] ?? 0} onChange={(a) => onChange({ op, args: [args[0] ?? 0, a] })} />
    </span>}
    {kind === 'not' && <div className="nest"><ConditionEditor value={inner} onChange={(e) => onChange({ op: 'not', args: [e] })} /></div>}
    {(kind === 'and' || kind === 'or') && <div className="nest">
      {args.map((a, i) => <ConditionEditor key={i} value={a} onChange={(e) => onChange({ op: kind, args: args.map((x, k) => (k === i ? e : x)) })} onRemove={args.length > 1 ? () => onChange({ op: kind, args: args.filter((_, k) => k !== i) }) : undefined} />)}
      <button type="button" onClick={() => onChange({ op: kind, args: [...args, firstVar(p)] })}>+ Add condition</button>
    </div>}
  </div>
}

function LongText({ value, onChange, onNext }: { value: string; onChange(v: string): void; onNext?(): void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  return <textarea ref={ref} data-main-text rows={4} spellCheck value={value} onChange={(e) => onChange(e.target.value)} onBlur={endMerge}
    onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onNext) { e.preventDefault(); onNext() } }} />
}

function TileField({ value, map, onChange }: { value: number; map: GameMap | undefined; onChange(v: number): void }) {
  const p = useProject(), img = useImage(findAsset(p, map?.tileset)?.file), sheet = useMemo(() => (img ? toCanvas(img) : null), [img])
  if (!img || !sheet) return <span className="hint">{map ? 'This map has no tileset.' : 'Choose the map first.'}</span>
  return <div><button type="button" className={value < 0 ? 'on' : ''} onClick={() => onChange(-1)}>Empty</button><TilePicker sheet={sheet} cols={Math.floor(img.width / 16)} rows={Math.floor(img.height / 16)} tile={value} onPick={onChange} /></div>
}

/** Renders the control for a registry field. Structural kinds are drawn by the event list. */
export function FieldInput({ field, command, onChange, onNext }: { field: Field; command: Command; onChange(v: unknown): void; onNext?(): void }) {
  const p = useProject(), v = command[field.key]
  const none = field.optional ? '– none –' : undefined
  switch (field.kind) {
    case 'text': return <Text value={String(v ?? '')} onChange={onChange} />
    case 'longtext': return <LongText value={String(v ?? '')} onChange={onChange} onNext={onNext} />
    case 'number': return <Num value={Number(v)} min={field.min} max={field.max} onChange={onChange} />
    case 'bool': return <Check value={!!v} onChange={onChange} />
    case 'color': return <input type="color" aria-label={field.label} value={String(v ?? '#ffffff')} onChange={(e) => onChange(e.target.value)} />
    case 'enum': return <Pick value={String(v ?? '')} options={field.options ?? []} onChange={onChange} />
    case 'character': return <Pick value={v as string} options={p.characters} none={none} onChange={onChange} />
    case 'expression': return <Pick value={v as string} none={none} options={p.characters.find((c) => c.id === (command.speaker ?? command.character))?.expressions ?? []} onChange={onChange} />
    case 'music': case 'sound': return <Pick value={v as string} none={none} options={p.assets.filter((a) => a.kind === field.kind)} onChange={onChange} />
    case 'picture': return <Pick value={v as string} none={none} options={p.assets.filter((a) => a.kind === 'picture')} onChange={onChange} />
    case 'scene': return <Pick value={v as string} options={p.scenes} onChange={onChange} />
    case 'tile': return <TileField value={Number(v)} map={findMap(p, (command.map as string) || (get().tab === 'maps' ? get().sel.map : undefined))} onChange={onChange} />
    case 'map': return <Pick value={v as string} none={field.optional ? (get().tab === 'maps' ? '– this map –' : '– choose –') : undefined} options={p.maps} onChange={onChange} />
    case 'variable': return <Pick value={v as string} options={p.variables} onChange={onChange} />
    case 'object': {
      const s = get(), here = s.tab === 'maps' ? findMap(p, s.sel.map) : undefined
      const list = here ? [{ id: 'self', name: 'This object' }, ...here.objects] : p.maps.flatMap((m) => m.objects.map((o) => ({ id: `${m.id}/${o.id}`, name: `${m.name}: ${o.name}` })))
      return <Pick value={v as string} options={[{ id: 'player', name: 'Player' }, ...list]} onChange={onChange} />
    }
    case 'expr': return <ValueEditor value={v as Expr} onChange={onChange} />
    case 'condition': return <ConditionEditor value={v as Expr} onChange={onChange} />
    default: return null
  }
}
export const STRUCTURAL = new Set(['commands', 'options', 'cases', 'branches'])
