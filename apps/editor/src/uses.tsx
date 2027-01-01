/** Where something is used, with a way there. */
import { findUses, usesOf, type Project, type Use, type UsedKind, type Uses } from '@reverie/core'
import { goTo, useProject } from './store.ts'

let last: { p: Project; uses: Uses } | null = null
export function useUses(): Uses { const p = useProject(); if (last?.p !== p) last = { p, uses: findUses(p) }; return last.uses }

export function UseList({ uses, variable }: { uses: Use[]; variable?: boolean }) {
  return <ul className="uses">{uses.slice(0, 200).map((u, i) => <li key={i}><button type="button" className="link" onClick={() => goTo(u.at)}>{u.what}</button>{variable && <span className="hint"> {u.how === 'write' ? 'changes it' : 'reads it'}</span>}</li>)}{uses.length > 200 && <li className="hint">and {uses.length - 200} more</li>}</ul>
}
export function UsedIn({ kind, id, none }: { kind: UsedKind; id: string; none: string }) {
  const l = usesOf(useUses(), kind, id)
  return l.length ? <details className="usedin"><summary>Used in {l.length} place{l.length === 1 ? '' : 's'}</summary><UseList uses={l} /></details> : <p className="hint">{none}</p>
}
