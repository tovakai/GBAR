/** Where things are used, and the fullest moments of a game, in the editor. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { COMMANDS, Canvas, emptyMap, emptyPage, emptyProject, encodePng, findUses, loadProject, saveProject, usesOf, type Command } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5328
const present = await access(CHROMIUM).then(() => true, () => false)

test('uses and limits in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')), tram = join(dir, 'tram'), full = join(dir, 'full'); await cp(demoDir, tram, { recursive: true })
  // A second game: five characters as wide as the screen, in front of ten figures in a row.
  const q = emptyProject('Full'), m = emptyMap('m', 'Square', 'tiles'), solid = (w: number, h: number) => { const c = new Canvas(w, h); c.rect(0, 0, w, h, '#40a0d0'); return encodePng(c) }, who = ['v', 'w', 'x', 'y', 'z']
  const cmd = (type: string, f: Record<string, unknown>): Command => ({ id: `${type}_${Object.values(f)[0]}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
  q.assets = [{ id: 'tiles', name: 'Tiles', file: 'assets/tiles.png', kind: 'tileset' }, { id: 'walk', name: 'Walk', file: 'assets/walk.png', kind: 'sheet', frameWidth: 32, frameHeight: 32, stride: 8 }, { id: 'wide', name: 'Wide', file: 'assets/wide.png', kind: 'sprite', dither: false }]
  m.layers.ground = m.layers.ground.map((r) => r.map(() => 0)); m.objects = Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, name: `O${i}`, x: 2 + i, y: 7, width: 1, height: 1, pages: [{ ...emptyPage(), sheet: 'walk' }] })); q.maps = [m]; q.meta.player.sheet = 'walk'
  q.characters = who.map((id) => ({ id, name: id.toUpperCase(), displayName: id, color: '#ffffff', expressions: [{ id: 'e', name: 'E', asset: 'wide' }] }))
  const commands = (k: number) => [cmd('changeMap', { map: 'm', x: 7, y: 8, transition: 'cut' }), ...who.slice(0, k).map((c) => cmd('showCharacter', { character: c, expression: 'e', position: 'custom', x: 120, y: 132 })), cmd('wait', { frames: 3600 })]
  const write = async (k: number) => { q.scenes = [{ id: 'opening', name: 'Opening', commands: commands(k) }]; await saveProject(nodeFS(full), q) }
  await mkdir(join(full, 'assets'), { recursive: true }); for (const [f, w, h] of [['tiles', 16, 16], ['walk', 32, 32], ['wide', 240, 48]] as const) await writeFile(join(full, `assets/${f}.png`), solid(w, h)); await write(5)
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const t = await loadProject(nodeFS(tram)), uses = findUses(t), tab = (name: string) => p.click(`role=tab[name="${name}"]`)
    // A variable: the list, and the way to a command in a scene.
    await p.click('button:text-is("tram")'); await p.locator('.tabs').waitFor(); await tab('Variables')
    const v = t.variables.find((x) => usesOf(uses, 'variable', x.id).some((k) => k.at.kind === 'scene' && k.at.command))!, l = usesOf(uses, 'variable', v.id), i = l.findIndex((k) => k.at.kind === 'scene' && k.at.command)
    await p.getByLabel(new RegExp(`^(Read|Changed) in [1-9]\\d* places: ${v.name.replace(/[()]/g, '\\$&')}$`)).first().click(); assert.equal(await p.locator('.uses li').count(), l.length); await p.screenshot({ path: join(repo, 'build/uses.png') })
    await p.locator('.uses li button').nth(i).click(); await p.locator('.cmd.selected, .cmd.sel, .cmd[aria-selected="true"]').first().waitFor(); assert.ok(await p.locator('.inspector').count())
    // A character and a picture.
    await tab('Characters'); const c = t.characters[0]!; await p.locator(`.side >> text="${c.name}"`).first().click(); await p.locator('.usedin summary', { hasText: `Used in ${usesOf(uses, 'character', c.id).length} place` }).click(); assert.ok(await p.locator('.usedin .uses li').count())
    await tab('Assets'); const a = t.assets.find((x) => x.kind === 'picture' && usesOf(uses, 'asset', x.id).length)!; await p.locator(`.side >> text="${a.name}"`).first().click(); await p.locator('.usedin summary', { hasText: `Used in ${usesOf(uses, 'asset', a.id).length} place` }).waitFor()
    // The fullest moment of the demo, with a way there.
    await tab('Build and Test'); await p.locator('h3', { hasText: 'At once on the screen' }).waitFor(); assert.match(await p.locator('main').innerText(), /Characters\s+1 of 4/); await p.screenshot({ path: join(repo, 'build/on-screen.png') }); await p.locator('text=Show where').first().click(); await p.locator('.inspector').waitFor()
    // Too many: an error at the command; with one less, a warning, and a note while it plays.
    await p.click('.brand'); await p.click('button:text-is("full")'); await p.locator('.tabs').waitFor(); await tab('Build and Test'); await p.locator('text=Z does not fit on the screen here').first().waitFor(); assert.ok(await p.locator('.tabs .flag.error').count()); assert.equal(await p.locator('h3', { hasText: 'At once on the screen' }).count(), 0)
    await p.click('.brand'); await write(4); await p.click('button:text-is("full")'); await p.locator('.tabs').waitFor(); await tab('Build and Test'); await p.locator('text=V, W, X and Y with the figures on the map can be 1312 pixels wide').first().waitFor()
    assert.match(await p.locator('main').innerText(), /Characters\s+4 of 4[\s\S]*Widest line\s+1312 of 1210/); await p.screenshot({ path: join(repo, 'build/full.png') })
    await p.keyboard.press('F5'); await p.locator('.note.warning', { hasText: 'Parts of characters are missing' }).waitFor(); await p.screenshot({ path: join(repo, 'build/crowded.png') })
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
