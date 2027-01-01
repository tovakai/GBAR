/** A scene as plain text. Every valid state is applied to the project at once; text
 *  that is not valid yet stays here, is marked, and survives switching views. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { parseScreenplay, printScreenplay, walkCommands, type Command, type Scene, type ScriptProblem } from '@reverie/core'
import { edit, get, useProject } from './store.ts'

/** Unfinished text per scene, with the scene it was based on. Bound to the project folder. */
const drafts = new Map<string, { text: string; base: string }>()
/** Commands seen in each scene, so that a cut line can be pasted back. */
const seen = new Map<string, Map<string, Command>>()

function paint(text: string, names: Set<string>, bad: Set<number>): ReactNode[] {
  return text.split('\n').map((line, i) => {
    const lead = /^\s*/.exec(line)![0], t = line.slice(lead.length)
    let body: ReactNode = t
    const who = /^(?:\+?&? )?([^:()[\]\\]+?)(?: \([^()]+\))?:/.exec(t)
    if (t.startsWith('[[')) body = <span className="cmdline">{t}</span>
    else if (t.startsWith('//')) body = <span className="note-line">{t}</span>
    else if (/^[-|]( |$)/.test(t)) body = <span className="mark">{t}</span>
    else if (who && names.has(who[1]!)) body = <><span className="who">{who[0]}</span>{t.slice(who[0].length)}</>
    return <span key={i} className={bad.has(i + 1) ? 'badline' : undefined}>{lead}{body}{'\n'}</span>
  })
}

export function ScriptEditor({ scene }: { scene: Scene }) {
  const p = useProject(), key = `${get().path}\n${scene.id}`, now = JSON.stringify(scene.commands)
  const [text, setText] = useState(() => drafts.get(key)?.text ?? printScreenplay(scene.commands, p))
  const [problems, setProblems] = useState<ScriptProblem[]>(() => (drafts.has(key) ? parseScreenplay(text, scene.commands, p, seen.get(key)).problems : []))
  const [stale, setStale] = useState(() => drafts.has(key) && drafts.get(key)!.base !== now)
  const area = useRef<HTMLTextAreaElement>(null), applied = useRef(now), caret = useRef<number | null>(null)
  const names = useMemo(() => new Set(p.characters.flatMap((c) => [c.name, c.id])), [p.characters])

  useEffect(() => {
    const k = seen.get(key) ?? new Map<string, Command>(); seen.set(key, k)
    walkCommands(scene.commands, (c) => { k.set(c.id, c) })
    if (now === applied.current) return
    // Changed from outside, e.g. by undo: show that.
    applied.current = now; caret.current = area.current?.selectionStart ?? null
    drafts.delete(key); setProblems([]); setStale(false); setText(printScreenplay(scene.commands, get().project!))
  }, [now])
  useLayoutEffect(() => { if (caret.current !== null) { area.current?.setSelectionRange(caret.current, caret.current); caret.current = null } }, [text])

  const change = (t: string) => {
    setText(t)
    const r = parseScreenplay(t, scene.commands, p, seen.get(key)); setProblems(r.problems)
    if (r.problems.length) { drafts.set(key, { text: t, base: drafts.get(key)?.base ?? now }); return }
    drafts.delete(key); setStale(false)
    const next = JSON.stringify(r.commands)
    if (next === now) return
    applied.current = next
    edit((d) => { const s = d.scenes.find((x) => x.id === scene.id); if (s) s.commands = r.commands }, `script.${scene.id}`)
  }
  const discard = () => { drafts.delete(key); setProblems([]); setStale(false); setText(printScreenplay(scene.commands, p)) }
  /** Typing through the browser keeps its own undo history intact. */
  const type = (s: string) => { area.current!.focus(); document.execCommand('insertText', false, s) }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const a = e.currentTarget, from = a.selectionStart, start = a.value.lastIndexOf('\n', from - 1) + 1, mod = e.ctrlKey || e.metaKey
    // While the text is not applied, undo means the text and not the project.
    if (mod && problems.length && /^[zy]$/i.test(e.key)) { e.stopPropagation(); return }
    if (e.key === 'Escape') a.blur()
    else if (e.key === 'Enter' && !mod && !e.nativeEvent.isComposing) { e.preventDefault(); type(`\n${/^[ \t]*/.exec(a.value.slice(start, from))![0]}`) }
    else if (e.key === 'Tab') {
      e.preventDefault()
      const end = a.selectionEnd, block = a.value.slice(start, end)
      if (!e.shiftKey && !block.includes('\n')) { type('    '); return }
      const moved = block.split('\n').map((l) => (e.shiftKey ? l.replace(/^(?: {1,4}|\t)/, '') : l && `    ${l}`)).join('\n')
      if (moved === block) return
      a.setSelectionRange(start, end)
      if (moved) type(moved); else document.execCommand('delete')
      if (block.includes('\n')) a.setSelectionRange(start, start + moved.length)
    }
  }
  const jump = (line: number) => { const at = text.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0); area.current!.focus(); area.current!.setSelectionRange(at, at) }
  return <div className="script">
    <div><div className="paper">
      <pre aria-hidden="true">{paint(text, names, new Set(problems.map((x) => x.line)))}</pre>
      <textarea ref={area} aria-label="Screenplay" spellCheck={false} value={text} placeholder="" onChange={(e) => change(e.target.value)} onKeyDown={onKey} />
    </div></div>
    <aside className="inspector">
      {problems.length > 0 && <><p className="note error">Not applied yet: the game still uses the last version without mistakes.</p>
        {problems.map((x, i) => <button type="button" key={i} className="note error" onClick={() => jump(x.line)}>Line {x.line}: {x.message}</button>)}
        {stale && <p className="note warning">The scene was changed elsewhere after this text was written. Fixing the text replaces those changes.</p>}
        <p><button type="button" onClick={discard}>Discard this text</button></p></>}
      {p.characters.length > 0 && <><h3>Characters</h3><div className="cast">{p.characters.map((c) => <button type="button" key={c.id} title={c.expressions.length ? `Expressions: ${c.expressions.map((x) => x.name).join(', ')}` : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => type(`${/^\+?&? ?$/.test(text.slice(text.lastIndexOf('\n', (area.current?.selectionStart ?? 0) - 1) + 1, area.current?.selectionStart ?? 0).trimStart()) ? '' : '\n\n'}${c.name}: `)}>{c.name}</button>)}</div></>}
      <h3>How to write</h3>
      <dl><dt>Name: Hello.</dt><dd>dialogue</dd><dt>Name (sad): Hi.</dt><dd>with expression</dd><dt>It snowed.</dt><dd>narration</dd><dt>- Go in</dt><dd>a choice, one line per option; indent what follows (Tab)</dd><dt>+ And…</dt><dd>continues the text on screen</dd><dt>&amp; Look!</dt><dd>does not wait for A</dd><dt>// note</dt><dd>comment, not in the game</dd><dt>\- text</dt><dd>text that starts with a sign</dd></dl>
      <p className="hint">Leave an empty line between entries. Lines in [[ ]] are other commands: move, cut or delete them here, add and change them under Events.</p>
    </aside>
  </div>
}
