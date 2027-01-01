/** Test setups, execution history and coverage in the editor. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5318
const present = await access(CHROMIUM).then(() => true, () => false)

test('test setups and history in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const tests = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor(); return JSON.parse(await readFile(join(dir, 'tram/tests.json'), 'utf8')) as any[] }
    const live = (name: string) => p.locator('.live').getByLabel(name, { exact: true }), log = p.locator('.history li'), screen = p.getByTestId('screen')
    await p.click('button:text-is("tram")')
    // A setup starts at its place with its values.
    await p.getByLabel('Play a test setup').selectOption('photograph'); await log.filter({ hasText: 'There you are' }).first().waitFor()
    const names = JSON.parse(await readFile(join(dir, 'tram/variables.json'), 'utf8')) as { id: string; name: string }[], kept = names.find((v) => v.id === 'kept_photo')!.name, trust = names.find((v) => v.id === 'trust')!.name
    assert.equal(await live(kept).inputValue(), '1'); await screen.focus()
    for (let i = 0; i < 40 && !(await log.filter({ hasText: 'Choice' }).count()); i++) { await screen.press('KeyZ', { delay: 50 }); await p.waitForTimeout(80) }
    await p.waitForTimeout(300); await screen.press('ArrowDown', { delay: 50 }); await p.waitForTimeout(80); await screen.press('KeyZ', { delay: 50 })
    await log.filter({ hasText: "Let's fix the lights." }).waitFor(); for (let i = 0; i < 30 && !(await log.filter({ hasText: 'trust += 1' }).count()); i++) { await screen.press('KeyZ', { delay: 50 }); await p.waitForTimeout(80) }
    assert.match(await log.filter({ hasText: 'trust += 1' }).innerText(), /= 1$/); await p.screenshot({ path: join(repo, 'build/history.png') })
    // An entry leads to its command; what has run is marked.
    await log.filter({ hasText: 'trust += 1' }).click(); await p.locator('.cmd.sel', { hasText: 'trust += 1' }).waitFor(); assert.equal(await p.locator('.cmd.sel .ran').count(), 1); assert.equal(await p.locator('.cmd', { hasText: 'trust += 3' }).locator('.ran').count(), 0)
    // The present moment becomes a setup, with the values it has now.
    await p.click('text=Keep as setup'); const all = await tests(), made = all.at(-1); assert.equal(all.length, 3); assert.deepEqual([made.place, made.values.trust, made.values.kept_photo], [{ kind: 'scene', id: 'mira_talk' }, 1, 1])
    await p.click('role=tab[name=/^Build/]'); const row = p.locator('.setup').nth(2); await row.getByLabel('Value of trust').fill('9'); await row.getByLabel('Begin at').selectOption({ label: 'Map: Apartment' }); await row.getByLabel('Cell X').fill('5'); await row.getByLabel('Cell Y').fill('5')
    assert.deepEqual((await tests())[2].place, { kind: 'map', id: 'apartment', x: 5, y: 5 }); await p.getByText('Tried in the preview').scrollIntoViewIfNeeded(); await p.screenshot({ path: join(repo, 'build/setups.png') })
    await row.getByRole('button', { name: '▶ Play' }).click(); await p.getByTestId('status').filter({ hasText: 'Apartment (5, 5)' }).waitFor(); assert.equal(await live(trust).inputValue(), '9')
    await p.locator('tr', { hasText: 'Mira in the hallway' }).locator('text=first one not run').click(); await p.locator('.cmd.sel').waitFor(); assert.equal(await p.locator('.cmd.sel .ran').count(), 0)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
