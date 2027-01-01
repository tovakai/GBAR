/** Screenplay view: writing, unfinished text, undo and the other views. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5315
const present = await access(CHROMIUM).then(() => true, () => false)

test('screenplay view in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-'))
  await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const disk = async (id: string) => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor(); return JSON.parse(await readFile(join(dir, `tram/scenes/${id}.json`), 'utf8')).commands as any[] }
    const area = p.getByLabel('Screenplay', { exact: true }), view = (n: string) => p.click(`.segment >> text=${n}`), scenes = await readFile(join(dir, 'tram/scenes/mira_talk.json'), 'utf8')
    await p.click('button:text-is("tram")')
    // Opening a scene as text changes nothing.
    await p.locator('.side li', { hasText: /mira/i }).first().click(); await view('Screenplay'); await area.waitFor()
    assert.match(await area.inputValue(), /Mira \(worried\): There you are/); await p.screenshot({ path: join(repo, 'build/screenplay.png') })
    await p.waitForTimeout(1000); assert.equal(await readFile(join(dir, 'tram/scenes/mira_talk.json'), 'utf8'), scenes)
    // The coloured copy lies exactly under the text being typed.
    const [a, b] = await p.evaluate(() => { const t = document.querySelector('.paper textarea')!, q = document.querySelector('.paper pre')!; return [[t.clientWidth, t.scrollHeight], [q.clientWidth, t.clientHeight]] }); assert.equal(a![0], b![0]); assert.ok(a![1]! <= b![1]!)
    // A new scene, typed.
    await p.click('.side header button'); await area.waitFor(); await area.click()
    await p.keyboard.type('Snow fell.\n\nMira (worried): Are you there?\n\n- Yes\n'); await p.keyboard.press('Tab'); await p.keyboard.type('Mira: Good.\n\nShe smiled.\n'); await p.keyboard.press('Shift+Tab'); await p.keyboard.type('- No')
    const typed = await disk('scene'), strip = (c: any): any => (Array.isArray(c) ? c.map(strip) : c.type === 'choice' ? c.options.map((o: any) => [o.text, strip(o.commands)]) : `${c.speaker ?? ''}|${c.expression ?? ''}|${c.text}`)
    assert.deepEqual(strip(typed), ['||Snow fell.', 'mira|worried|Are you there?', [['Yes', ['mira||Good.', '||She smiled.']], ['No', []]]])
    // Unfinished text is kept and marked, the project keeps the last good version.
    await p.keyboard.type('\n\n[[Shake]]'); await p.locator('.note.error', { hasText: 'Line 11' }).waitFor(); assert.deepEqual(await disk('scene'), typed)
    await view('Events'); await p.locator('.cmd', { hasText: 'She smiled' }).waitFor(); await view('Screenplay'); assert.match(await area.inputValue(), /\[\[Shake\]\]$/)
    await area.click(); await p.keyboard.press('Control+End'); for (let i = 0; i < 9; i++) await p.keyboard.press('Backspace'); await p.locator('.note.error').first().waitFor({ state: 'detached' })
    // Edited lines keep their ids; undo goes through the project and updates the text.
    await p.keyboard.press('Control+Home'); await p.keyboard.type('Heavy '); const edited = await disk('scene')
    assert.equal(edited[0].text, 'Heavy Snow fell.'); assert.deepEqual(edited.map((c) => c.id), typed.map((c) => c.id))
    await p.keyboard.press('Control+z'); await p.waitForFunction(() => !document.querySelector<HTMLTextAreaElement>('.paper textarea')!.value.startsWith('Heavy'))
    // Cutting a command out and pasting it back somewhere else.
    await p.locator('.side li', { hasText: /mira/i }).first().click(); const first = (await disk('mira_talk'))[0]
    await area.click(); await p.keyboard.press('Control+Home'); await p.keyboard.press('Shift+End'); const line = await p.evaluate(() => getSelection()!.toString()); await p.keyboard.press('Delete')
    assert.ok(!(await disk('mira_talk')).some((c) => c.id === first.id)); await p.keyboard.press('Control+End'); await p.keyboard.insertText(`\n\n${line}`)
    assert.deepEqual((await disk('mira_talk')).at(-1), first)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
