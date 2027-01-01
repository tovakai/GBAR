/** Every place in a project where a variable, character, scene, map or file is used. */
import { COMMANDS, walkCommands } from './commands.ts'
import type { Location } from './compiler.ts'
import type { Command, Expr, Project } from './model.ts'

export type UsedKind = 'variable' | 'character' | 'scene' | 'map' | 'asset'
/** `write` changes a variable; everything else is `read`. `what` says where, for people. */
export interface Use { at: Location; how: 'read' | 'write'; what: string }
export type Uses = Map<string, Use[]>
export const usesOf = (u: Uses, kind: UsedKind, id: string): Use[] => u.get(`${kind}/${id}`) ?? []

export function findUses(p: Project): Uses {
  const out: Uses = new Map()
  const use = (kind: UsedKind, id: unknown, at: Location, what: string, how: Use['how'] = 'read') => {
    if (typeof id !== 'string' || !id) return
    const k = `${kind}/${id}`; let l = out.get(k); if (!l) { l = []; out.set(k, l) }
    const last = l.at(-1); if (last && last.at === at && last.how === how) return // twice in one command
    l.push({ at, how, what })
  }
  const expr = (e: Expr | null | undefined, at: Location, what: string): void => { if (e && typeof e === 'object') { if ('var' in e) use('variable', e.var, at, what); else e.args.forEach((x) => expr(x, at, what)) } }
  const text = (t: unknown, at: Location, what: string) => { for (const x of String(t ?? '').matchAll(/\{\s*([a-z0-9_]+)\s*\}/g)) use('variable', x[1], at, what) }
  const list = (cmds: Command[], base: Location, where: string) => walkCommands(cmds, (c) => {
    const def = COMMANDS.get(c.type), at = { ...base, command: c.id }, what = `${where}: ${def?.label ?? c.type}`
    for (const f of def?.fields ?? []) {
      const v = c[f.key]; if (f.when && !f.when(c)) continue
      switch (f.kind) {
        case 'variable': { const sets = c.type === 'setVariable'; if (sets && c.operation !== 'set') use('variable', v, at, what); use('variable', v, at, what, sets || f.writes ? 'write' : 'read'); break }
        case 'character': case 'scene': case 'map': use(f.kind, v, at, what); break
        case 'picture': case 'music': case 'sound': use('asset', v, at, what); break
        case 'expr': case 'condition': expr(v as Expr, at, what); break
        case 'options': for (const o of (v as { text: string; condition: Expr | null }[]) ?? []) { expr(o.condition, at, what); text(o.text, at, what) } break
        default: if (f.shown || (f.kind === 'longtext' && c.type !== 'comment')) text(v, at, what)
      }
    }
  })
  const m = p.meta, settings: Location = { kind: 'project', id: m.id }, ui = (id: string): Location => ({ kind: 'ui', id })
  use('scene', m.startScene, settings, 'First scene'); use('scene', m.menuScene, settings, 'START menu'); use('asset', m.player.sheet, settings, 'Player on maps'); use('asset', m.font, ui('font'), 'Font of the game')
  if (m.text.sound) use('asset', m.text.sound.sound, ui('reading'), 'Text sound of the narration')
  if (m.ui.frame === 'picture') use('asset', m.ui.framePicture, ui('box'), 'Frame of the windows')
  if (m.title) { const at = ui('title'); use('asset', m.title.picture, at, 'Title screen'); use('asset', m.title.music, at, 'Title screen'); for (const t of Object.values(m.title)) if (typeof t === 'string') text(t, at, 'Title screen') }
  for (const id of m.gallery?.pictures ?? []) use('asset', id, ui('gallery'), 'Gallery')
  for (const c of p.characters) { const at: Location = { kind: 'character', id: c.id }; for (const x of c.expressions) { use('asset', x.asset, at, `${c.name}: ${x.name}`); for (const l of x.layers ?? []) for (const id of [l.asset, ...l.others]) use('asset', id, at, `${c.name}: ${x.name}, layer`) } text(c.displayName, at, c.name); if (c.textSound) use('asset', c.textSound.sound, at, `${c.name}: text sound`) }
  for (const s of p.scenes) list(s.commands, { kind: 'scene', id: s.id }, s.name)
  for (const x of p.maps) {
    const at: Location = { kind: 'map', id: x.id }; use('asset', x.tileset, at, `${x.name}: tileset`); list(x.onEnter, at, `${x.name}, on entering`)
    for (const q of x.patches) expr(q.condition, at, `${x.name}: variation ${q.name}`)
    for (const o of x.objects) o.pages.forEach((g, i) => {
      const here: Location = { ...at, object: o.id, page: g.id }, name = `${x.name}: ${o.name}${o.pages.length > 1 ? `, state ${i + 1}` : ''}`
      expr(g.condition, here, `${name}, condition`); use('asset', g.sheet, here, `${name}, appearance`); list(g.commands, here, name)
    })
  }
  return out
}
