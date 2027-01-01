/** Creates a complete small game using only the editor's user interface, then
 *  plays the exported ROM in mGBA. No project file is written by the test. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { KEY } from '../packages/core/src/index.ts'
import { Player, compileDir, demoDir, pixelDiff, replay, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', PORT = 5312
const present = await access(CHROMIUM).then(() => true, () => false)

test('a game made in the editor runs on the GBA', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-'))
  const stub = join(dir, 'mgba.sh'); await writeFile(stub, `#!/bin/sh\necho "$1" > "${dir}/launched"\n`); await chmod(stub, 0o755)
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(PORT), MGBA: stub }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1500, height: 900 } }); p.setDefaultTimeout(5000)
    const problems: string[] = []
    p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) }); p.on('dialog', (d) => void d.accept())
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${PORT}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const tab = (n: string) => p.click(`role=tab[name=/^${n}/]`), inspect = p.locator('.inspector'), field = (l: string) => p.locator('.row', { hasText: l }).locator('input,select,textarea').first()
    const add = async (n: string) => { await p.locator('.palette').getByRole('button', { name: n, exact: true }).click() }

    await p.fill('[aria-label="Project name"]', 'Tiny Tale'); await p.click('text=New project')
    await tab('Assets')
    await p.setInputFiles('input[type=file]', ['tiles', 'walk_player', 'mira_neutral', 'apartment_night'].map((f) => join(demoDir, `assets/${f}.png`)))
    await p.locator('.side li').nth(3).waitFor()
    await p.locator('figcaption', { hasText: 'On the GBA' }).waitFor()

    await tab('Characters'); await p.click('[title="Add to Characters"]'); await field('Name shown in the game').fill('Örjan'); await p.click('text=+ Add expression')
    await tab('Variables'); await p.click('text=+ Flag')
    await tab('Project Settings'); await field('Walking sheet').selectOption('walk_player')

    await tab('Maps'); await p.click('[title="Add to Maps"]')
    const map = p.getByTestId('map'), cell = (x: number, y: number) => ({ position: { x: x * 32 + 16, y: y * 32 + 16 } })
    await p.locator('.mapside .picker canvas').waitFor()
    await p.click('.toolbar >> text=Fill'); await map.click(cell(5, 5))
    await p.getByTestId('tiles').click({ position: { x: 48, y: 16 } }); await p.click('.toolbar >> text=Brush') // block 1: wall
    const box = (await map.boundingBox())!; const at = (x: number, y: number) => [box.x + x * 32 + 16, box.y + y * 32 + 16] as const
    await p.mouse.move(...at(0, 0)); await p.mouse.down(); await p.mouse.move(...at(14, 0), { steps: 4 }); await p.mouse.up()
    await p.click('.toolbar >> text=Walls'); await p.mouse.move(...at(0, 0)); await p.mouse.down(); await p.mouse.move(...at(14, 0), { steps: 4 }); await p.mouse.up()
    // Undo takes back the whole stroke, redo restores it.
    const file = async (f: string) => JSON.parse(await readFile(join(dir, 'tiny-tale', f), 'utf8')), saved = () => p.locator('.save.saved').waitFor()
    await p.keyboard.press('Control+z'); await saved(); assert.equal((await file('maps/map.json')).collision[0][3], 0); assert.deepEqual((await file('maps/map.json')).layers.ground[0], Array(15).fill(1))
    await p.keyboard.press('Control+Shift+z'); await saved(); assert.deepEqual((await file('maps/map.json')).collision[0], Array(15).fill(1))
    await p.click('.toolbar >> text=Objects'); await map.dblclick(cell(7, 3)); await p.locator('.pagetabs').waitFor()
    await add('Set variable'); await add('Dialogue'); await inspect.locator('textarea').fill('You found me, {new_flag}!')

    await tab('Story'); await p.click('.cmd'); await inspect.locator('textarea').fill('Det var en gång…')
    await add('Show character'); await add('Choice')
    await inspect.locator('.branch input').first().fill('Gå ut'); await inspect.locator('.branch input').nth(1).fill('Stanna')
    await p.locator('.block .hint').first().click(); await add('Change map')
    await inspect.locator('.row', { hasText: 'X (cell)' }).locator('input').fill('7'); await inspect.locator('.row', { hasText: 'Y (cell)' }).locator('input').fill('5')
    await p.locator('.block .hint').first().click(); await add('Narration'); await inspect.locator('textarea').fill('The end.')

    // The built-in preview runs the same story.
    await p.click('text=▶ Play scene'); await p.getByTestId('status').waitFor()
    await p.waitForFunction(() => { const c = document.querySelector<HTMLCanvasElement>('[data-testid=screen]')!; return c.getContext('2d')!.getImageData(0, 0, 240, 160).data.some((v, i) => i % 4 !== 3 && v > 100) })
    await tab('Build'); await p.locator('text=No problems found').waitFor(); await p.click('text=Build and open in mGBA')
    await p.locator('.toast', { hasText: 'opened it in mGBA' }).waitFor()
    await p.screenshot({ path: join(repo, 'build/editor-e2e.png') })
    assert.deepEqual(problems, [])

    const rom = join(dir, 'tiny-tale/build/game.gba')
    for (let i = 0; i < 40 && !(await access(join(dir, 'launched')).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 50))
    assert.equal((await readFile(join(dir, 'launched'), 'utf8')).trim(), rom)

    // Rebuilding from the saved files gives the same bytes the editor exported.
    const { project, result } = await compileDir(join(dir, 'tiny-tale')), bytes = new Uint8Array(await readFile(rom))
    assert.ok(Buffer.from(bytes).includes(Buffer.from(result.pack!)), 'editor and command line builds agree')
    const g = await Player.start(project, result)
    g.toChoice(); g.shot('choice'); g.pick(0); g.free(); g.frame(0, 20); g.shot('map')
    assert.equal(g.sim.debug().mode, 'explore')
    g.walk('U1'); g.tap(KEY.A); g.frame(0, 60); g.shot('object'); assert.equal(g.get('new_flag'), 1)
    const got = await replay(g, join(repo, 'build/e2e'))
    g.shots.forEach((s, i) => { assert.equal(got[i]!.error, 0); assert.deepEqual([got[i]!.x, got[i]!.y, got[i]!.vars[0]], [s.x, s.y, s.vars[0]]); assert.equal(pixelDiff(s, got[i]!, 0), 0, s.name) })
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
