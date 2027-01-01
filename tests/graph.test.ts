import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyProject, layoutGraph, loadProject, storyGraph } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { demoDir } from './harness.ts'

test('story graph of the demo: links, labels, reachability and a layout without overlaps', async () => {
  const p = await loadProject(nodeFS(demoDir)), g = storyGraph(p)
  const edge = (a: string, b: string) => g.edges.find((e) => e.from === a && e.to === b)
  assert.ok(g.nodes.every((n) => n.reachable))
  assert.ok(edge('scene/opening', 'map/apartment') && edge('map/apartment', 'map/hallway') && edge('map/hallway', 'map/apartment'))
  const end = edge('scene/ake_talk', 'scene/ending_morning')!
  assert.equal(end.links[0]!.label, '“Show him the photograph”'); assert.equal(end.links[0]!.how, 'goto')
  const fuses = edge('map/hallway', 'scene/check_fuses')!
  assert.deepEqual(fuses.links.map((l) => l.label), ['Left switch', 'Middle switch', 'Right switch']); assert.ok(fuses.links.every((l) => l.how === 'call' && l.at.object))
  assert.deepEqual(g.nodes.filter((n) => n.ends).map((n) => n.id).sort(), ['ending_morning', 'ending_tram'])
  const pos = Object.values(layoutGraph(g))
  assert.equal(pos.length, g.nodes.length); assert.equal(new Set(pos.map((x) => x.join())).size, pos.length)
  pos.forEach((a, i) => pos.slice(i + 1).forEach((b) => assert.ok(Math.abs(a[0] - b[0]) >= 200 || Math.abs(a[1] - b[1]) >= 60)))
})
test('story graph: islands, self references and broken links', () => {
  const p = emptyProject('G'); p.scenes[0]!.commands = [{ id: 'a', type: 'gotoScene', scene: 'opening' }, { id: 'b', type: 'gotoScene', scene: 'gone' }]
  p.scenes.push({ id: 'island', name: 'Island', commands: [] })
  const g = storyGraph(p)
  assert.deepEqual(g.edges.map((e) => [e.from, e.to]), [['scene/opening', 'scene/opening']]); assert.equal(g.nodes[1]!.reachable, false)
  assert.equal(Object.keys(layoutGraph(g)).length, 2)
  const big = emptyProject('B'); big.scenes = Array.from({ length: 2000 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, commands: [1, 2].map((k) => ({ id: `c${i}_${k}`, type: 'gotoScene', scene: `s${(i * 2 + k) % 2000}` })) })); big.meta.startScene = 's0'
  const t = performance.now(); layoutGraph(storyGraph(big)); const ms = performance.now() - t
  console.log(`graph of 2000 scenes: ${ms.toFixed(0)} ms`); assert.ok(ms < 2000)
})
