import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, childLists, loadProject, parseScreenplay, printScreenplay, walkCommands, type Character, type Command } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { demoDir } from './harness.ts'

const cast = { characters: [
  { id: 'mira', name: 'Mira', displayName: 'Mira', color: '#fff', expressions: [{ id: 'sad', name: 'very sad', asset: '' }, { id: 'n', name: 'neutral', asset: '' }] },
  { id: 'ake', name: 'Åke', displayName: 'Å', color: '#fff', expressions: [] }, { id: 'x1', name: 'Twin', displayName: 'T', color: '#fff', expressions: [] }, { id: 'x2', name: 'Twin', displayName: 'T', color: '#fff', expressions: [] }, { id: 'odd', name: 'a: b', displayName: '', color: '#fff', expressions: [] },
] as Character[] }
const parse = (t: string, before: Command[] = []) => { const r = parseScreenplay(t, before, cast); assert.deepEqual(r.problems, []); return r.commands }
const bare = (c: Command[]): unknown => JSON.parse(JSON.stringify(c, (k, v) => (k === 'id' ? undefined : v)))

test('screenplay: writing a scene from nothing', () => {
  const c = parse('Snow fell.\nAll night.\n\nMira (very sad): Are you\n  there?\n\n+ Hello?\n\n// check this\n\n- Yes\n    Åke: Good.\n\n    - Deeper\n    - Still deeper\n\n- No\n\nThe end: nobody came.')
  assert.deepEqual(bare(c), [
    { type: 'narration', text: 'Snow fell.\nAll night.', append: false, noWait: false }, { type: 'say', speaker: 'mira', expression: 'sad', text: 'Are you\nthere?', append: false, noWait: false },
    { type: 'narration', text: 'Hello?', append: true, noWait: false }, { type: 'comment', text: 'check this' },
    { type: 'choice', timeout: 0, fallback: 1, options: [{ text: 'Yes', condition: null, commands: [{ type: 'say', speaker: 'ake', expression: '', text: 'Good.', append: false, noWait: false }, { type: 'choice', timeout: 0, fallback: 1, options: [{ text: 'Deeper', condition: null, commands: [] }, { text: 'Still deeper', condition: null, commands: [] }] }] }, { text: 'No', condition: null, commands: [] }] },
    { type: 'narration', text: 'The end: nobody came.', append: false, noWait: false },
  ])
  assert.equal(new Set(c.map((x) => x.id)).size, c.length)
  // Empty lines may be left out where the next line clearly starts something new.
  assert.deepEqual(bare(parse('Mira: Hi.\nÅke: Hello.\n- Yes\n    Good.\n- No\n// end')), bare(parse('Mira: Hi.\n\nÅke: Hello.\n\n- Yes\n    Good.\n\n- No\n\n// end')))
})

test('screenplay: every scene and event of the demo survives the round trip unchanged', async () => {
  const p = await loadProject(nodeFS(demoDir)); let n = 0
  for (const list of [...p.scenes.map((s) => s.commands), ...p.maps.flatMap((m) => [m.onEnter, ...m.objects.flatMap((o) => o.pages.map((g) => g.commands))])]) {
    const t = printScreenplay(list, p), r = parseScreenplay(t, list, p)
    assert.deepEqual(r.problems, []); assert.deepEqual(r.commands, list); assert.equal(printScreenplay(r.commands, p), t); n++
  }
  assert.ok(n > 30)
  console.log(printScreenplay(p.scenes.find((s) => s.id === 'mira_talk')!.commands, p).split('\n').slice(0, 24).join('\n'))
})

test('screenplay: 3000 random scenes with awkward text survive unchanged', () => {
  let seed = 5, id = 0; const r = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n }, pick = <T,>(l: readonly T[]) => l[r(l.length)]!
  const bits = ['', ' ', 'Mira: hi', 'Mira (very sad): x', '- no', '+ plus', '+& both', '& and', '| bar', '\\', '\\\\x', '// c', '[[x #k1]]', '[if #2 x]', '  lead', 'tail  ', 'åäö', 'Twin: y', 'x1: z', '#', 'a', '\t', 'Nobody: q', '-', '|', '+', '[', 'text [if #1]', '...', ':', 'mira: low']
  const text = () => Array.from({ length: 1 + r(3) }, () => pick(bits)).join('\n'), line = () => pick(bits)
  const cmd = (d: number): Command => {
    const c: Command = { id: `k${id++}`, type: '' }, flags = { append: !r(4), noWait: !r(4) }
    switch (r(d > 2 ? 5 : 8)) {
      case 0: case 1: return { ...c, type: 'narration', text: text(), ...flags }
      case 2: return { ...c, type: 'say', speaker: pick(['mira', 'ake', 'x1', 'x2', 'odd', 'gone']), expression: pick(['', '', 'sad', 'n', 'nope']), text: text(), ...flags }
      case 3: return { ...c, type: 'comment', text: text() }
      case 4: return { ...c, type: 'wait', frames: r(99) }
      case 5: return { ...c, type: 'if', condition: { var: 'a' }, then: list(d + 1), else: list(d + 1) }
      case 6: return { ...c, type: 'switch', variable: 'a', cases: [{ value: 1, commands: list(d + 1) }, { value: 2, commands: list(d + 1) }], default: list(d + 1) }
      default: return { ...c, type: 'choice', timeout: r(2) * 30, fallback: 1, options: Array.from({ length: 1 + r(3) }, () => ({ text: line(), condition: r(3) ? null : { op: 'eq', args: [{ var: 'a' }, r(9)] }, commands: list(d + 1) })) }
    }
  }
  const list = (d: number): Command[] => Array.from({ length: r(d ? 3 : 6) }, () => cmd(d))
  for (let i = 0; i < 3000; i++) { const l = list(0), t = printScreenplay(l, cast), q = parseScreenplay(t, l, cast); assert.deepEqual(q.problems, [], t); assert.deepEqual(q.commands, l, t) }
  assert.ok(COMMANDS.has('switch') && childLists)
})

test('screenplay: edits keep ids, conditions and hidden settings', () => {
  const before: Command[] = [
    { id: 'n1', type: 'narration', text: 'One.', append: false, noWait: false }, { id: 'w', type: 'wait', frames: 9 }, { id: 'n2', type: 'narration', text: 'Two.', append: false, noWait: false },
    { id: 'ch', type: 'choice', timeout: 60, fallback: 2, options: [{ text: 'A', condition: { var: 'a' }, commands: [{ id: 'n3', type: 'narration', text: 'Inside.', append: false, noWait: false }] }, { text: 'B', condition: null, commands: [] }] }]
  const t = printScreenplay(before, cast)
  const c = parse(t.replace('One.', 'One, edited.').replace('Two.', 'New.\n\nTwo.').replace('- A [', '- A longer [').replace('Inside.', 'Inside!') + '\nMira: End.\n', before)
  assert.deepEqual(c.map((x) => x.id).slice(0, 2), ['n1', 'w']); assert.equal(c[3]!.id, 'n2'); assert.ok(!['n1', 'n2', 'n3'].includes(c[2]!.id))
  const ch = c[4] as any; assert.deepEqual([ch.id, ch.timeout, ch.options[0].text, ch.options[0].condition, ch.options[0].commands[0].id], ['ch', 60, 'A longer', { var: 'a' }, 'n3'])
  // Options swapped with their blocks keep their own conditions.
  const swapped = parse('[[Choice #ch]]\n- B\n- A [if #1 a]\n    Inside.\n', before)[0] as any; assert.deepEqual(swapped.options.map((o: any) => o.condition), [null, { var: 'a' }])
  // A choice typed without a header keeps its id while the writer goes on typing.
  const first = parse('- Yes\n- No\n'), second = parse('- Yes\n- No way\n', first); assert.equal(first[0]!.id, second[0]!.id)
  // Typing letter by letter never changes the id of anything already written.
  const full = 'Snow.\n\n- Yes\n    Mira: Good.\n\n    - In\n        Deep.\n    - Out\n\n- No\n\nThe end.'; let now: Command[] = [], ids: string[] = []
  for (let i = 1; i <= full.length; i++) { const r = parseScreenplay(full.slice(0, i), now, cast); if (r.problems.length) continue; const next: string[] = []; walkCommands(r.commands, (k) => { next.push(k.id) }); for (const id of ids) assert.ok(next.includes(id), `${JSON.stringify(full.slice(0, i))} lost an id`); now = r.commands; ids = next }
  assert.equal(ids.length, 6)
})

test('screenplay: cut lines can be pasted back, and nothing is ever in two places', () => {
  const before: Command[] = [{ id: 'n1', type: 'narration', text: 'One.', append: false, noWait: false }, { id: 'i', type: 'if', condition: 1, then: [{ id: 'w', type: 'wait', frames: 9 }], else: [] }]
  const known = new Map<string, Command>(); walkCommands(before, (c) => { known.set(c.id, c) })
  const t = printScreenplay(before, cast), empty = parseScreenplay('', before, cast, known); assert.deepEqual(empty, { commands: [], problems: [] })
  assert.deepEqual(parseScreenplay(t, empty.commands, cast, known), { commands: before, problems: [] })
  assert.match(parseScreenplay('[[Wait #w]]\n\n[[If #i]]\n', before, cast, known).problems.map((x) => x.message).join(), /moved elsewhere/)
})

test('screenplay: mistakes are explained with a line number', () => {
  const before: Command[] = [{ id: 'i', type: 'if', condition: 1, then: [], else: [] }]
  const p = (t: string) => parseScreenplay(t, before, cast).problems.map((x) => `${x.line}: ${x.message}`).join()
  assert.match(p('\n[[Wait 30]]'), /^2: .*Events view/); assert.match(p('[[If #i]]\n| Then\n'), /^1: .*2 branches/); assert.match(p('[[x #i]]\n\n[[x #i]]'), /^3: .*twice/)
  assert.match(p('a\n['), /^2: Unfinished/); assert.match(p('Mira (happy): x'), /^1: .*very sad, neutral/); assert.match(p('a\n\n    b'), /^3: .*indented/); assert.match(p('| Then'), /does not belong/); assert.match(p('- a [if #4 x]'), /no condition #4/)
})
