/** Parts of a game for use in other games. A piece is a small project that holds the part and what it uses,
 *  so it is stored, upgraded and read like any other project. Its main scene is the first scene of the game;
 *  a map object is the only object of its only map. */
import { COMMANDS, walkCommands } from './commands.ts'
import { emptyMap, emptyProject, newId, slug, type Asset, type Character, type Command, type Expr, type Expression, type MapObject, type Project, type Scene, type SharedPalette } from './model.ts'

export const PIECE_KINDS = ['scene', 'commands', 'object'] as const
export type PieceKind = (typeof PIECE_KINDS)[number]
export type RefKind = 'variable' | 'character' | 'scene' | 'map' | 'object' | 'asset'
/** Something a piece refers to that is not part of it. */
export interface Outside { kind: 'scene' | 'map' | 'object'; id: string; name: string }
export interface GamePiece { kind: PieceKind; project: Project; outside: Outside[] }

/** Calls `v` for every reference and puts its answer in the place of it. */
type Visit = (kind: RefKind, id: string) => string
const isSpecial = (object: string) => object === 'self' || object === 'player'
function mapExpr(e: Expr, v: Visit): Expr {
  if (e === null || typeof e !== 'object') return e
  return 'var' in e ? { var: v('variable', e.var) } : { op: e.op, args: e.args.map((a) => mapExpr(a, v)) }
}
const mapText = (t: unknown, v: Visit) => String(t ?? '').replace(/\{(\s*)([a-z0-9_]+)(\s*)\}/g, (_, a: string, id: string, b: string) => `{${a}${v('variable', id)}${b}}`)
function mapCommands(list: Command[], v: Visit): void {
  walkCommands(list, (c) => {
    for (const f of COMMANDS.get(c.type)?.fields ?? []) {
      const x = c[f.key]
      if (f.when && !f.when(c)) continue
      if (f.kind === 'picture' || f.kind === 'music' || f.kind === 'sound') { if (x) c[f.key] = v('asset', String(x)) }
      else if (f.kind === 'variable' || f.kind === 'character' || f.kind === 'scene' || f.kind === 'map') { if (x) c[f.key] = v(f.kind, String(x)) }
      else if (f.kind === 'object') { if (x && !isSpecial(String(x))) c[f.key] = v('object', String(x)) }
      else if (f.kind === 'expr' || f.kind === 'condition') c[f.key] = mapExpr(x as Expr, v)
      else if ((f.kind === 'longtext' && c.type !== 'comment') || f.shown) c[f.key] = mapText(x, v)
      else if (f.kind === 'options') c[f.key] = ((x as { text: string; condition: Expr | null }[]) ?? []).map((o) => ({ ...o, text: mapText(o.text, v), condition: o.condition && mapExpr(o.condition, v) }))
    }
  })
}
/** The states of an object without their commands. */
function mapStates(o: MapObject, v: Visit): void {
  for (const g of o.pages) { if (g.condition) g.condition = mapExpr(g.condition, v); if (g.sheet) g.sheet = v('asset', g.sheet) }
}
/** Every picture an expression needs. */
const artOf = (x: Expression) => [x.asset, ...(x.layers ?? []).flatMap((l) => [l.asset, ...l.others])].filter(Boolean)
/** Expressions the commands ask for, by character. */
function usedExpressions(lists: Command[][]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const l of lists) walkCommands(l, (c) => { const who = String(c.character ?? c.speaker ?? ''), x = String(c.expression ?? ''); if (who && x) out.set(who, (out.get(who) ?? new Set()).add(x)) })
  return out
}
const listsOf = (piece: GamePiece): Command[][] => [...piece.project.scenes.map((s) => s.commands), ...piece.project.maps.flatMap((m) => m.objects.flatMap((o) => o.pages.map((g) => g.commands)))]

export type PieceSource = { kind: 'scene'; id: string } | { kind: 'commands'; commands: Command[]; map?: string } | { kind: 'object'; map: string; id: string }
/** Takes a part out of a project, with the variables, characters, files, called scenes and translations it needs. */
export function takePiece(p: Project, from: PieceSource, name: string): GamePiece {
  const out = emptyProject(name), need = { variable: new Set<string>(), character: new Set<string>(), scene: new Set<string>(), map: new Set<string>(), object: new Set<string>(), asset: new Set<string>() }
  const see: Visit = (k, id) => { need[k].add(id); return id }
  let main: Scene, own = ''
  out.scenes = []
  if (from.kind === 'object') {
    const m = p.maps.find((x) => x.id === from.map), o = m?.objects.find((x) => x.id === from.id); if (!o) throw new Error('The object no longer exists')
    const copy = structuredClone(o); copy.x = copy.y = 0; own = o.id
    out.maps = [{ ...emptyMap('piece', name, '', o.width, o.height), objects: [copy] }]; mapStates(copy, see); for (const g of copy.pages) mapCommands(g.commands, see)
    main = { id: slug('piece', p.scenes.map((s) => s.id)), name, commands: [] }
  } else {
    const s = from.kind === 'scene' ? p.scenes.find((x) => x.id === from.id) : { id: slug('piece', p.scenes.map((x) => x.id)), name, commands: from.commands }
    if (!s) throw new Error('The scene no longer exists')
    main = structuredClone(s); mapCommands(main.commands, see)
  }
  out.scenes.push(main); out.meta.startScene = main.id
  // Scenes that are called come along, and what they call; those the game moves on to do not.
  const calls = (lists: Command[][]) => { const ids = new Set<string>(); for (const l of lists) walkCommands(l, (c) => { if (c.type === 'callScene') ids.add(String(c.scene)) }); return ids }
  const pending = [...calls(listsOf({ kind: from.kind, project: out, outside: [] }))]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const s = p.scenes.find((x) => x.id === id); if (!s || out.scenes.some((x) => x.id === id)) continue
    const copy = structuredClone(s); mapCommands(copy.commands, see); out.scenes.push(copy); pending.push(...calls([copy.commands]))
  }
  out.variables = structuredClone(p.variables.filter((v) => need.variable.has(v.id)))
  out.characters = structuredClone(p.characters.filter((c) => need.character.has(c.id)))
  for (const c of out.characters) { for (const x of c.expressions) for (const id of artOf(x)) need.asset.add(id); if (c.textSound) need.asset.add(c.textSound.sound) }
  out.assets = structuredClone(p.assets.filter((a) => need.asset.has(a.id)))
  out.meta.palettes = structuredClone(p.meta.palettes.filter((x) => out.assets.some((a) => 'palette' in a && a.palette === x.id)))
  const ids = new Set<string>(); for (const l of listsOf({ kind: from.kind, project: out, outside: [] })) walkCommands(l, (c) => { ids.add(c.id) })
  out.meta.language = p.meta.language
  out.languages = p.languages.map((l) => ({ id: l.id, name: l.name, texts: structuredClone(Object.fromEntries(Object.entries(l.texts).filter(([k]) => ids.has(k.split('/')[0]!) || (k.startsWith('character/') && need.character.has(k.slice(10)))))) })).filter((l) => Object.keys(l.texts).length)
  const places = from.kind === 'object' ? p.maps.filter((m) => m.id === from.map) : from.kind === 'commands' && from.map ? p.maps.filter((m) => m.id === from.map) : p.maps, named = <T extends { id: string; name: string }>(l: T[], id: string) => l.find((x) => x.id === id)?.name ?? id
  const outside: Outside[] = [
    ...[...need.scene].filter((id) => !out.scenes.some((s) => s.id === id)).map((id) => ({ kind: 'scene' as const, id, name: named(p.scenes, id) })),
    ...[...need.map].map((id) => ({ kind: 'map' as const, id, name: named(p.maps, id) })),
    ...[...need.object].filter((id) => id !== own).map((id) => ({ kind: 'object' as const, id, name: named(places.flatMap((m) => m.objects), id) })),
  ]
  return { kind: from.kind, project: out, outside }
}

/** A thing the piece refers to and what stands for it in the game: an id there, or null for the piece's own. */
export interface Link { kind: Exclude<RefKind, 'asset'>; id: string; name: string; /** The piece brings it along. */ own: boolean; use: string | null }
const bare = (l: Command[]): string => { const c = structuredClone(l); walkCommands(c, (x) => { x.id = '' }); return JSON.stringify(c) }
/** What there is to decide before a piece is inserted, with the likely answer: the same id means the same thing. */
export function linksOf(piece: GamePiece, p: Project, objects: MapObject[]): Link[] {
  const q = piece.project, same = <T extends { id: string }>(l: T[], id: string, ok: (x: T) => boolean) => { const x = l.find((k) => k.id === id); return x && ok(x) ? id : null }
  return [
    ...q.variables.map((v) => ({ kind: 'variable' as const, id: v.id, name: v.name, own: true, use: same(p.variables, v.id, (x) => x.kind === v.kind && JSON.stringify(x.values) === JSON.stringify(v.values)) })),
    ...q.characters.map((c) => ({ kind: 'character' as const, id: c.id, name: c.name, own: true, use: same(p.characters, c.id, (x) => x.displayName === c.displayName) })),
    ...q.scenes.filter((s) => s.id !== q.meta.startScene).map((s) => ({ kind: 'scene' as const, id: s.id, name: s.name, own: true, use: same(p.scenes, s.id, (x) => bare(x.commands) === bare(s.commands)) })),
    ...piece.outside.map((o) => ({ ...o, own: false, use: same<{ id: string; name: string }>(o.kind === 'scene' ? p.scenes : o.kind === 'map' ? p.maps : objects, o.id, (x) => x.name === o.name) })),
  ]
}

export interface Insertion {
  /** Files to write before `apply`. */
  files: Map<string, Uint8Array>
  /** Adds everything the piece brings. A scene is added too; commands and objects are for the caller to place. */
  apply(p: Project): void
  commands: Command[]; object: MapObject | null; scene: string
  /** What the author should know. */
  notes: string[]
}
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
type Read = (file: string) => Promise<Uint8Array>
/** Prepares a piece for `p`; neither is changed. `present`: files in assets/ now, whether the game uses them or not. */
export async function preparePiece(piece: GamePiece, p: Project, links: Link[], objects: MapObject[], readHere: Read, readPiece: Read, present: string[]): Promise<Insertion> {
  const q = structuredClone(piece.project), notes: string[] = [], files = new Map<string, Uint8Array>()
  const to = { variable: new Map<string, string>(), character: new Map<string, string>(), scene: new Map<string, string>(), map: new Map<string, string>(), object: new Map<string, string>(), asset: new Map<string, string>() }
  const taken = { variable: p.variables.map((x) => x.id), character: p.characters.map((x) => x.id), scene: p.scenes.map((x) => x.id), map: p.maps.map((x) => x.id), object: objects.map((x) => x.id), asset: p.assets.map((x) => x.id) }
  const fresh = (k: RefKind, id: string) => { const n = slug(id, taken[k]); taken[k].push(n); to[k].set(id, n); return n }
  for (const l of links) if (l.use !== null) to[l.kind].set(l.id, l.use); else fresh(l.kind, l.id) // what is not there keeps a name that is not there, and shows up as missing
  const isNew = (k: Link['kind'], id: string) => links.some((l) => l.kind === k && l.id === id && l.own && l.use === null)
  const main = q.scenes.find((s) => s.id === q.meta.startScene)!, object = q.maps[0]?.objects[0] ?? null
  if (piece.kind === 'scene') fresh('scene', main.id)
  if (object) fresh('object', object.id)
  const scenes = q.scenes.filter((s) => (s === main ? piece.kind === 'scene' : isNew('scene', s.id)))
  const lists = [...(piece.kind === 'commands' ? [main.commands] : []), ...scenes.map((s) => s.commands), ...(object?.pages.map((g) => g.commands) ?? [])]

  // Characters the game has already get only the expressions they lack.
  const wanted = new Set<string>(), used = usedExpressions(lists), characters: Character[] = [], more: [string, Character['expressions']][] = []
  for (const c of q.characters) {
    if (isNew('character', c.id)) { characters.push(c); for (const x of c.expressions) for (const id of artOf(x)) wanted.add(id); if (c.textSound) wanted.add(c.textSound.sound); continue }
    const there = p.characters.find((x) => x.id === to.character.get(c.id)), add = c.expressions.filter((x) => used.get(c.id)?.has(x.id) && !there?.expressions.some((y) => y.id === x.id))
    if (there && add.length) { more.push([there.id, add]); for (const x of add) for (const id of artOf(x)) wanted.add(id); notes.push(`${there.name} gets ${add.map((x) => x.name).join(', ')}`) }
  }
  const find: Visit = (k, id) => { if (k === 'asset') wanted.add(id); return id }
  for (const l of lists) mapCommands(l, find)
  if (object) mapStates(object, find)

  // Shared palettes: one with the same colours does for both.
  const palettes: SharedPalette[] = [], paletteOf = new Map<string, string>(), colours = (x: SharedPalette) => JSON.stringify([x.colors, x.recolor ?? []])
  for (const a of q.assets) {
    if (!wanted.has(a.id) || !('palette' in a) || !a.palette) continue
    const s = q.meta.palettes.find((x) => x.id === a.palette); if (!s) continue
    if (!paletteOf.has(s.id)) {
      const hit = p.meta.palettes.find((x) => colours(x) === colours(s)), id = hit?.id ?? slug(s.id, [...p.meta.palettes, ...palettes].map((x) => x.id))
      paletteOf.set(s.id, id); if (!hit) palettes.push({ ...s, id })
    }
    a.palette = paletteOf.get(s.id)!
  }
  // Pictures and sounds that are in the game already, with the same options, are not added again.
  const assets: Asset[] = [], names = new Set([...p.assets.map((a) => a.file), ...present.map((f) => `assets/${f}`)]), plain = (a: Asset) => JSON.stringify(Object.entries({ ...a, id: '', name: '', file: '' }).sort(([x], [y]) => (x < y ? -1 : 1)))
  for (const a of q.assets) {
    if (!wanted.has(a.id)) continue
    const data = await readPiece(a.file); let hit: Asset | undefined
    for (const x of p.assets) if (x.kind === a.kind && plain(x) === plain(a) && sameBytes(await readHere(x.file).catch(() => new Uint8Array()), data)) { hit = x; break }
    if (hit) { to.asset.set(a.id, hit.id); continue }
    const id = fresh('asset', a.id), ext = /\.[a-z0-9]+$/i.exec(a.file)?.[0] ?? ''
    let file = `assets/${id}${ext}`; for (let n = 2; names.has(file); n++) file = `assets/${id}_${n}${ext}`
    names.add(file); files.set(file, data); assets.push({ ...a, id, file })
  }

  const unique = (l: { name: string }[], name: string) => { const all = new Set(l.map((x) => x.name)); let n = name; for (let i = 2; all.has(n); i++) n = `${name} ${i}`; return n }
  const swap: Visit = (k, id) => to[k].get(id) ?? id, commandIds = new Map<string, string>()
  for (const l of lists) { mapCommands(l, swap); walkCommands(l, (c) => { const n = newId(); commandIds.set(c.id, n); c.id = n; if (c.type === 'changeTile') notes.push('It changes tiles of a map: check that they are the right ones in your tileset') }) }
  const swapArt = (x: Expression): Expression => ({ ...x, asset: swap('asset', x.asset), ...(x.layers && { layers: x.layers.map((l) => ({ ...l, asset: l.asset && swap('asset', l.asset), others: l.others.map((id) => swap('asset', id)) })) }) })
  for (const c of characters) { c.expressions = c.expressions.map(swapArt); if (c.textSound) c.textSound.sound = swap('asset', c.textSound.sound); c.name = unique(p.characters, c.name); c.id = swap('character', c.id) }
  for (const [, l] of more) l.splice(0, l.length, ...l.map(swapArt))
  const variables = q.variables.filter((v) => isNew('variable', v.id)).map((v) => ({ ...v, id: swap('variable', v.id), name: unique(p.variables, v.name) }))
  for (const s of scenes) { s.id = swap('scene', s.id); s.name = unique(p.scenes, s.name) }
  if (object) { mapStates(object, swap); object.id = swap('object', object.id); object.name = unique(objects, object.name); for (const g of object.pages) g.id = newId() }

  if (object?.pages.length && object.pages.every((g) => !g.sheet)) notes.push('It has no figure of its own: paint what it should look like on the map')

  const texts = new Map<string, Record<string, { source: string; text: string }>>()
  for (const l of q.languages) {
    const t = Object.fromEntries(Object.entries(l.texts).flatMap(([k, v]) => { const [a, ...rest] = k.split('/'), n = a === 'character' ? (isNew('character', rest[0]!) ? swap('character', rest[0]!) : undefined) : commandIds.get(a!); return !n ? [] : [[a === 'character' ? `character/${n}` : [n, ...rest].join('/'), { source: mapText(v.source, swap), text: mapText(v.text, swap) }]] }))
    if (!Object.keys(t).length) continue
    if (p.languages.some((x) => x.id === l.id)) texts.set(l.id, t); else notes.push(`The game has no ${l.name}, so those translations are left out`)
  }
  return {
    files, commands: piece.kind === 'commands' ? main.commands : [], object, scene: piece.kind === 'scene' ? main.id : '', notes: [...new Set(notes)],
    apply(d) {
      d.meta.palettes.push(...palettes.map((x) => ({ ...x, name: unique(d.meta.palettes, x.name) })))
      d.variables.push(...variables); d.characters.push(...characters); d.assets.push(...assets); d.scenes.push(...scenes)
      for (const [id, l] of more) d.characters.find((c) => c.id === id)?.expressions.push(...l)
      for (const l of d.languages) Object.assign(l.texts, texts.get(l.id))
    },
  }
}
