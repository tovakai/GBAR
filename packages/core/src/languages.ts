/** Translations: every text the player sees has a key, and a language maps keys to text.
 *  Keys are `<command id>` for dialogue and large text, `<command id>/<n>` for the options of
 *  a choice, `character/<id>` for names and `title/<field>`, `settings/<field>` and
 *  `gallery/<field>` for the screens made in the Interface tab. */
import { COMMANDS, walkCommands } from './commands.ts'
import type { Location } from './compiler.ts'
import type { Command, Language, Project } from './model.ts'

export const MAX_LANGUAGES = 6
export interface TextItem { key: string; source: string; kind: 'dialogue' | 'line'; where: string; who: string; at: Location }

/** All texts of the game in reading order. */
export function collectTexts(p: Project): TextItem[] {
  const out: TextItem[] = [], name = new Map(p.characters.map((c) => [c.id, c.displayName]))
  const add = (key: string, source: unknown, kind: TextItem['kind'], where: string, who: string, at: Location) => { if (String(source ?? '').trim()) out.push({ key, source: String(source), kind, where, who, at }) }
  const list = (cmds: Command[], where: string, at: Location) => walkCommands(cmds, (c) => {
    for (const f of COMMANDS.get(c.type)?.fields ?? []) {
      if (f.shown) add(c.id, c[f.key], f.kind === 'longtext' ? 'dialogue' : 'line', where, name.get(String(c.speaker)) ?? '', { ...at, command: c.id })
      if (f.kind === 'options') ((c[f.key] as { text: string }[]) ?? []).forEach((o, i) => add(`${c.id}/${i}`, o.text, 'line', where, '(answer)', { ...at, command: c.id }))
    }
  })
  const t = p.meta.title, title: Location = { kind: 'ui', id: 'title' }
  if (t) for (const k of ['heading', 'newGame', 'continueGame', ...(p.meta.saves.slots > 1 ? ['slot', 'back'] as const : []), ...(p.languages.length ? ['language'] as const : [])] as const) add(`title/${k}`, t[k], 'line', 'Title screen', '', title)
  const s = p.meta.settings, g = p.meta.gallery; let asked = !!t && s.title
  if (!asked) for (const l of [...p.scenes.map((x) => x.commands), ...p.maps.flatMap((m) => [m.onEnter, ...m.objects.flatMap((o) => o.pages.map((x) => x.commands))])]) walkCommands(l, (c) => { asked ||= c.type === 'settingsMenu' })
  if (asked) for (const k of [...(t && s.title ? ['label'] as const : []), ...(s.textSpeed.trim() ? ['textSpeed', 'slow', 'normal', 'fast', 'instant'] as const : []), 'music', 'sound', 'back'] as const) add(`settings/${k}`, s[k], 'line', 'Settings menu', '', { kind: 'ui', id: 'settings' })
  if (t && g?.pictures.length) for (const k of ['label', 'locked'] as const) add(`gallery/${k}`, g[k], 'line', 'Gallery', '', { kind: 'ui', id: 'gallery' })
  for (const c of p.characters) add(`character/${c.id}`, c.displayName, 'line', 'Names', '', { kind: 'character', id: c.id })
  for (const s of p.scenes) list(s.commands, s.name, { kind: 'scene', id: s.id })
  for (const m of p.maps) { list(m.onEnter, m.name, { kind: 'map', id: m.id }); for (const o of m.objects) for (const g of o.pages) list(g.commands, `${m.name}: ${o.name}`, { kind: 'map', id: m.id, object: o.id, page: g.id }) }
  return out
}

export type TextState = 'ok' | 'missing' | 'old'
const group = (key: string) => (/^(title|character|settings|gallery)\//.test(key) || !key.includes('/') ? null : key.slice(0, key.lastIndexOf('/') + 1))
/** More answers than a choice can have; those of one choice are looked up by number. */
const OPTIONS = 64
/** The translation of a text. Options may have been reordered, so their neighbours are searched too.
 *  `old` means the original has changed since it was translated. */
export function translation(l: Language, key: string, source: string): { text: string; state: TextState; source: string } {
  const own = l.texts[key], g = group(key)
  if (own?.text && own.source === source) return { ...own, state: 'ok' }
  if (g) for (let i = 0; i < OPTIONS; i++) { const t = l.texts[`${g}${i}`]; if (t?.text && t.source === source) return { ...t, state: 'ok' } }
  return own?.text ? { ...own, state: 'old' } : { text: '', state: 'missing', source }
}
/** Stores a translation made from `source`; an empty one removes it. */
export function translate(l: Language, items: TextItem[], key: string, source: string, text: string): void {
  const g = group(key)
  if (g) { // settle reordered options first, so that none loses its text
    const now = items.filter((i) => group(i.key) === g).map((i) => [i.key, translation(l, i.key, i.source)] as const)
    for (const k of Object.keys(l.texts)) if (k.startsWith(g)) delete l.texts[k]
    for (const [k, t] of now) if (t.state !== 'missing') l.texts[k] = { source: t.source, text: t.text }
  }
  if (text) l.texts[key] = { source, text }; else delete l.texts[key]
}
export const unusedTexts = (l: Language, items: TextItem[]): string[] => { const k = new Set(items.map((i) => i.key)); return Object.keys(l.texts).filter((x) => !k.has(x)) }

// --- Spreadsheets -----------------------------------------------------------
/** Spreadsheet programs take text starting like this for a formula; an apostrophe prevents it. */
const FORMULA = /^'*[=+\-@]/, GUARDED = /^'+[=+\-@]/
const cell = (s: string) => { const t = FORMULA.test(s) ? `'${s}` : s; return /[",;\t\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
const uncell = (s: string) => (GUARDED.test(s) ? s.slice(1) : s).replace(/\r\n?/g, '\n')

export function exportTexts(p: Project): string {
  const rows = [['id', 'where', 'who', p.meta.language, ...p.languages.map((l) => l.name)]]
  for (const i of collectTexts(p)) rows.push([i.key, i.where, i.who, i.source, ...p.languages.map((l) => translation(l, i.key, i.source).text)])
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** RFC 4180 with the separators spreadsheet programs use: comma, semicolon or tab. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\ufeff/, ''), head = s.slice(0, s.search(/[\r\n]|$/)), sep = [',', ';', '\t'].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0]
  const rows: string[][] = []; let row: string[] = [], v = '', quoted = false, i = 0
  const end = () => { row.push(v); v = '' }
  for (; i < s.length; i++) {
    const c = s[i]!
    if (quoted) { if (c !== '"') v += c; else if (s[i + 1] === '"') { v += '"'; i++ } else quoted = false }
    else if (c === '"' && !v) quoted = true
    else if (c === sep) end()
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; end(); rows.push(row); row = [] }
    else v += c
  }
  if (quoted) throw new Error('The file ends inside a quoted cell; it may be damaged')
  if (v || row.length) { end(); rows.push(row) }
  return rows.filter((r) => r.some((x) => x !== ''))
}

export interface ImportResult { changed: number; same: number; /** Rows whose text no longer exists. */ unknown: string[]; /** The original was changed after the export. */ old: number; /** Columns that are no language of the project. */ columns: string[] }
/** Reads translations back into `p`. Empty cells change nothing. */
export function importTexts(p: Project, csv: string): ImportResult {
  const [head, ...rows] = parseCsv(csv), names = (head ?? []).map((h) => h.trim().toLowerCase()), key = names.indexOf('id'), from = Math.max(names.indexOf(p.meta.language.trim().toLowerCase()), -1)
  if (key < 0 || from < 0) throw new Error(`The first row must contain “id” and “${p.meta.language}”. Export the texts to get a file in the right form`)
  const targets = p.languages.map((l) => ({ l, at: names.indexOf(l.name.trim().toLowerCase()) })).filter((t) => t.at >= 0)
  const known = new Set([key, from, names.indexOf('where'), names.indexOf('who'), ...targets.map((t) => t.at)])
  const r: ImportResult = { changed: 0, same: 0, unknown: [], old: 0, columns: head!.filter((h, i) => h.trim() && !known.has(i)) }
  if (!targets.length) throw new Error(`No column has the name of a translation. This project has: ${p.languages.map((l) => l.name).join(', ') || 'none yet; add a language first'}`)
  const items = collectTexts(p), byKey = new Map(items.map((i) => [i.key, i])), groups = new Map<string | null, TextItem[]>()
  for (const i of items) { const g = group(i.key), l = groups.get(g); if (l) l.push(i); else groups.set(g, [i]) }
  for (const row of rows) {
    const k = (row[key] ?? '').trim(), item = byKey.get(k), source = uncell(row[from] ?? '')
    if (!item) { r.unknown.push(k || source); continue }
    if (item.source !== source) r.old++
    for (const { l, at } of targets) {
      const text = uncell(row[at] ?? ''); if (!text.trim()) continue
      const now = translation(l, k, item.source)
      if (now.text === text && now.source === source) { r.same++; continue }
      translate(l, groups.get(group(k)) ?? [], k, source, text); r.changed++
    }
  }
  return r
}
