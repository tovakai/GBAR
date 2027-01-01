/** Languages: add translations, write them here or exchange them with a spreadsheet. */
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { MAX_LANGUAGES, collectTexts, exportTexts, importTexts, layoutDialogue, slug, textArea, translate, translation, unusedTexts, type ImportResult, type TextItem } from '@reverie/core'
import { useFace } from './art.ts'
import { Check, Pick, Row, Text } from './fields.tsx'
import { edit, endMerge, get, goTo, guard, notify, play, select, set, useProject, useStore, writeFile } from './store.ts'

const FILE = 'texts.csv', PAGE = 150
type Filter = 'all' | 'missing' | 'old' | 'problem'
function report(r: ImportResult): string {
  const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return [`${s(r.changed, 'translation', 'translations')} changed, ${r.same} unchanged.`, r.old ? `${s(r.old, 'row was', 'rows were')} made from an earlier version of the text.` : '', r.unknown.length ? `${s(r.unknown.length, 'row belongs', 'rows belong')} to no text in the game: ${r.unknown.slice(0, 5).join(', ')}${r.unknown.length > 5 ? '…' : ''}.` : '', r.columns.length ? `Ignored columns: ${r.columns.join(', ')}.` : ''].filter(Boolean).join(' ')
}

export function LanguagesTab() {
  const face = useFace(), p = useProject(), picked = useStore((s) => s.sel.language), target = useStore((s) => s.sel.command), result = useStore((s) => s.result), input = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState<Filter>('all'), [query, setQuery] = useState(''), [shown, setShown] = useState(PAGE), /** Texts shown before those around the one looked for. */ [earlier, setEarlier] = useState(0), [focus, setFocus] = useState(''), [note, setNote] = useState(''), [fresh, setFresh] = useState('')
  const l = p.languages.find((x) => x.id === picked) ?? p.languages[0], at = l ? p.languages.indexOf(l) : -1
  const items = useMemo(() => collectTexts(p), [p.scenes, p.maps, p.characters, p.meta.title, p.meta.saves, p.languages.length]), search = useDeferredValue(query.trim().toLowerCase())
  const done = useMemo(() => new Map(l ? items.map((i) => [i.key, translation(l, i.key, i.source)]) : []), [items, l])
  const problems = new Map((result?.diagnostics ?? []).filter((d) => d.severity === 'error' && d.at.kind === 'language' && d.at.id === l?.id && d.at.command).map((d) => [d.at.command!, d.message]))
  const count = (s: string) => [...done.values()].filter((t) => t.state === s).length, unused = l ? unusedTexts(l, items) : []
  const match = (i: TextItem) => { const t = done.get(i.key)!; return (filter === 'all' || (filter === 'problem' ? problems.has(i.key) : t.state === filter) || i.key === focus) && (!search || `${i.source}\n${t.text}\n${i.where}\n${i.who}`.toLowerCase().includes(search)) }
  const list = l ? items.filter(match) : [], jump = target ? list.findIndex((i) => i.key === target) : -1, first = jump >= PAGE ? Math.max(0, jump - 20 - earlier) : 0, rows = list.slice(first, first ? first + shown + earlier : Math.max(shown, jump + 20))
  const vars = new Map(p.variables.map((v, i) => [v.id, i]))
  const add = () => {
    const name = fresh.trim(); if (!name) return
    if ([p.meta.language, ...p.languages.map((x) => x.name)].some((n) => n.trim().toLowerCase() === name.toLowerCase())) { notify(`There already is a language called ${name}`, true); return }
    const id = slug(name, p.languages.map((x) => x.id)); edit((d) => { d.languages.push({ id, name, texts: {} }); d.languages.sort((a, b) => (a.id < b.id ? -1 : 1)) }); select({ language: id }); setFresh('')
  }
  const save = guard(async () => { await writeFile(FILE, exportTexts(p)); setNote(`Wrote ${FILE} into the project folder${get().path ? ` (${get().path})` : ''}. Columns “where” and “who” are there to help; only the columns of the translations are read back.`) })
  const load = guard(async (f: File) => { const text = await f.text(); let r: ImportResult | null = null; edit((d) => { r = importTexts(d, text) }); setNote(report(r!)) })
  const write = (i: TextItem, text: string) => edit((d) => translate(d.languages[at]!, items, i.key, i.source, text), `text.${l!.id}.${i.key}`)

  return <main className="languages">
    <div className="form wide">
      <Row label="The project is written in"><Text aria-label="Original language" value={p.meta.language} onChange={(v) => edit((d) => { d.meta.language = v }, 'meta.language')} /></Row>
      {p.languages.length > 0 && <Row label="Ask for the language at the very first start"><Check aria-label="Ask at the first start" value={p.meta.askLanguage} onChange={(v) => edit((d) => { d.meta.askLanguage = v })} /></Row>}
      <div className="toolbar">{p.languages.map((x) => <button type="button" key={x.id} className={x === l ? 'on' : ''} aria-pressed={x === l} onClick={() => select({ language: x.id, command: undefined })}>{x.name}</button>)}
        {p.languages.length + 1 < MAX_LANGUAGES && <form onSubmit={(e) => { e.preventDefault(); add() }}><input type="text" aria-label="New language" placeholder="Svenska, Deutsch…" value={fresh} onChange={(e) => setFresh(e.target.value)} /><button type="submit" disabled={!fresh.trim()}>+ Add language</button></form>}
        <span className="push" />{l && <><button type="button" onClick={save}>Export spreadsheet</button><button type="button" onClick={() => input.current?.click()}>Import spreadsheet…</button></>}
        <input ref={input} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = '' }} /></div>
      {note && <p className="note" role="status">{note}</p>}
      {!l && <p className="hint">Give the game more languages: write the name of one as its speakers call it, and translate here or in a spreadsheet. The player chooses at the first start, on the title screen, or with the command Choose language.</p>}
    </div>
    {l && <>
      <div className="toolbar"><Text aria-label="Name of the language" value={l.name} onChange={(v) => edit((d) => { d.languages[at]!.name = v }, `language.${l.id}`)} />
        <Pick aria-label="Show" value={filter} options={[{ id: 'all', name: `All ${items.length} texts` }, { id: 'missing', name: `Not translated (${count('missing')})` }, { id: 'old', name: `Original changed (${count('old')})` }, { id: 'problem', name: `Problems (${problems.size})` }]} onChange={(v) => { setFilter(v as Filter); setFocus(''); setShown(PAGE) }} />
        <input type="search" aria-label="Search texts" placeholder="Search" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE) }} />
        <progress max={items.length} value={count('ok')} title={`${count('ok')} of ${items.length} translated`} />
        <button type="button" onClick={() => { set({ language: l.id }); play({ kind: 'start' }) }}>▶ Play in {l.name}</button>
        {unused.length > 0 && <button type="button" title="Translations of texts that were deleted" onClick={() => edit((d) => { for (const k of unused) delete d.languages[at]!.texts[k] })}>Remove {unused.length} unused</button>}
        <button type="button" onClick={() => { if (confirm(`Delete ${l.name} with ${Object.keys(l.texts).length} translations?`)) edit((d) => { d.languages.splice(at, 1) }) }}>Delete language</button></div>
      {first > 0 && <button type="button" onClick={() => setEarlier(earlier + PAGE)}>Show earlier ({first})</button>}
      <table className="texts"><thead><tr><th>Where</th><th>{p.meta.language}</th><th>{l.name}</th></tr></thead><tbody>{rows.map((i) => {
        const t = done.get(i.key)!, bad = problems.get(i.key), pages = focus === i.key && i.kind === 'dialogue' && t.text ? layoutDialogue(t.text, (v) => vars.get(v), undefined, textArea(p.meta.ui.box, face.data.lineHeight), face).pages : null
        return <tr key={i.key} className={i.key === target ? 'sel' : ''} ref={i.key === target ? (e) => e?.scrollIntoView({ block: 'nearest' }) : undefined}>
          <td><button type="button" className="link" title="Show where it is used" onClick={() => goTo(i.at)}>{i.where}</button>{i.who && <div className="hint">{i.who}</div>}</td><td className="source">{i.source}</td>
          <td><textarea aria-label={`${l.name}: ${i.source}`} rows={Math.max(1, Math.ceil(i.source.length / 48))} className={t.state} spellCheck={false} value={t.text} onFocus={() => setFocus(i.key)} onBlur={endMerge} onChange={(e) => write(i, i.kind === 'line' ? e.target.value.replace(/\n/g, ' ') : e.target.value)} />
            {bad && <p className="note error">{bad}</p>}
            {t.state === 'old' && <p className="note">Was translated from: “{t.source}” <button type="button" className="link" onClick={() => write(i, t.text)}>It still fits</button></p>}
            {pages && <div className="pages">{pages.map((g, n) => <pre key={n}>{g.join('\n') || ' '}</pre>)}</div>}</td></tr>
      })}</tbody></table>
      {list.length > first + rows.length && <button type="button" onClick={() => setShown((first ? shown : rows.length) + PAGE)}>Show more ({list.length - first - rows.length})</button>}
      {!list.length && <p className="hint">{search ? 'Nothing found.' : 'Nothing here.'}</p>}
    </>}
  </main>
}
