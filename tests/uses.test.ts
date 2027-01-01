/** The list of places where things are used. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, emptyMap, emptyPage, emptyProject, findUses, loadProject, usesOf, type Command } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { demoDir } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `u${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })

test('reads and changes are found in commands, conditions, texts, objects and map variations', () => {
  const p = emptyProject('T'), v = { var: 'v' }; p.variables = [{ id: 'v', name: 'V', kind: 'number', initial: 0 }, { id: 'w', name: 'W', kind: 'number', initial: 0 }]
  const set = cmd('setVariable', { variable: 'v', operation: 'set', value: 1 }), add = cmd('setVariable', { variable: 'v', operation: 'add', value: { var: 'w' } }), inner = cmd('narration', { text: 'You have { v } and {v}.' }), branch = cmd('if', { condition: { op: 'gt', args: [v, 2] }, then: [inner], else: [] })
  const choice = cmd('choice', { options: [{ text: 'Pay {v}', condition: null, commands: [] }, { text: 'Leave', condition: { var: 'w' }, commands: [] }] }), note = cmd('comment', { text: '{v}' })
  p.scenes = [{ id: 'opening', name: 'Opening', commands: [set, add, branch, choice, note] }]
  const m = emptyMap('m', 'House', 't'); m.patches = [{ ...(m.patches[0] ?? {}), id: 'q', name: 'Snow', condition: v } as any]; m.objects = [{ id: 'o', name: 'Door', x: 0, y: 0, width: 1, height: 1, pages: [emptyPage(), { ...emptyPage(), condition: v }] }]; p.maps = [m]
  const u = findUses(p), got = (id: string) => usesOf(u, 'variable', id).map((x) => `${x.how} ${x.at.command ?? x.at.object ?? x.at.id}`)
  assert.deepEqual(got('v'), [`write ${set.id}`, `read ${add.id}`, `write ${add.id}`, `read ${branch.id}`, `read ${inner.id}`, `read ${choice.id}`, 'read m', 'read o'])
  assert.deepEqual(got('w'), [`read ${add.id}`, `read ${choice.id}`]); assert.equal(usesOf(u, 'variable', 'v').at(-1)!.what, 'House: Door, state 2, condition'); assert.match(usesOf(u, 'variable', 'v')[0]!.what, /^Opening: /)
})

test('in the demo every reference the project files contain is listed', async () => {
  const p = await loadProject(nodeFS(demoDir)), u = findUses(p)
  // Ids as they stand in the commands, found without knowing the commands.
  const ids = { variable: p.variables, character: p.characters, scene: p.scenes, map: p.maps, asset: p.assets }
  const raw = (x: unknown, hit: (s: string) => void): void => { if (typeof x === 'string') { hit(x); for (const k of x.matchAll(/\{\s*([a-z0-9_]+)\s*\}/g)) hit(k[1]!) } else if (Array.isArray(x)) x.forEach((k) => raw(k, hit)); else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) if (!['id', 'type', 'name', 'expression'].includes(k)) raw(y, hit) }
  const found = new Set<string>(); raw([p.scenes, p.maps, p.characters.map((c) => c.expressions.map((e) => e.asset))], (s) => found.add(s)); let count = 0
  for (const [kind, list] of Object.entries(ids)) for (const x of list) if (found.has(x.id)) { count++; assert.ok(usesOf(u, kind as 'map', x.id).length, `${kind} ${x.id} is used, but not listed`) }
  assert.ok(count > 20, `${count}`)
})
