#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { buildRom, compile } from './compiler.ts'
import { exportTexts, importTexts } from './languages.ts'
import { copyProject, renameProject } from './library.ts'
import { nodeFS, runtimeBin } from './node.ts'
import { loadProject, saveProject } from './project-io.ts'
import { STARTERS, starter } from './starters.ts'

const [cmd, dir, ...rest] = process.argv.slice(2)
const flag = (n: string) => { const i = rest.indexOf(n); return i < 0 ? undefined : rest[i + 1] }
const usage = `Usage:
  reverie new <folder> [--name "My Game"] [--template ${STARTERS.map((s) => s.id).join('|')}|<project folder>]
  reverie check <folder>
  reverie build <folder> [-o game.gba]
  reverie run <folder>             build, then open in mGBA
  reverie texts <folder> [-o texts.csv]     all texts and translations as a spreadsheet
  reverie translate <folder> <texts.csv>    read translations back`

async function build(root: string, out: string | null): Promise<string | null> {
  const fs = nodeFS(root), project = await loadProject(fs)
  const r = await compile(project, { readAsset: (f) => fs.read(f) })
  for (const d of r.diagnostics) {
    const where = [d.at.kind, d.at.id, d.at.object, d.at.command].filter(Boolean).join('/')
    console.log(`${d.severity}: ${d.message}  [${where}]`)
  }
  if (!r.ok) { process.exitCode = 1; return null }
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KiB`
  for (const [k, v] of Object.entries(r.report!.sections)) console.log(`  ${k.padEnd(20)} ${kb(v).padStart(12)}`)
  if (!out) return null
  const rom = buildRom(await runtimeBin(), r.pack!, project.meta.romTitle, project.meta.gameCode)
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, rom)
  console.log(`  ${'ROM'.padEnd(20)} ${kb(rom.length).padStart(12)}   ${out}`)
  return out
}

if (cmd === 'new' && dir) {
  const fs = nodeFS(dir)
  if ((await fs.list('.')).length) throw new Error(`${dir} is not empty`)
  const name = flag('--name') ?? resolve(dir).split('/').at(-1)!, from = flag('--template') ?? 'empty', own = STARTERS.find((s) => s.id === from)
  if (own) { const { project, files } = starter(own.id, name); await copyProject(project, async (f) => files.get(f)!, fs) }
  else { const there = nodeFS(from), project = await loadProject(there); renameProject(project, name); await copyProject(project, (f) => there.read(f), fs) }
  console.log(`Created ${dir}`)
} else if (cmd === 'check' && dir) await build(dir, null)
else if (cmd === 'build' && dir) await build(dir, resolve(flag('-o') ?? `${dir}/build/game.gba`))
else if (cmd === 'run' && dir) {
  const rom = await build(dir, resolve(`${dir}/build/game.gba`))
  if (rom) spawn(process.env.MGBA ?? 'mgba-qt', [rom], { stdio: 'ignore', detached: true }).unref()
} else if (cmd === 'texts' && dir) {
  const out = resolve(flag('-o') ?? `${dir}/texts.csv`); await writeFile(out, exportTexts(await loadProject(nodeFS(dir)))); console.log(`Wrote ${out}`)
} else if (cmd === 'translate' && dir && rest[0]) {
  const fs = nodeFS(dir), p = await loadProject(fs), r = importTexts(p, await readFile(rest[0], 'utf8')); await saveProject(fs, p)
  console.log(`${r.changed} changed, ${r.same} unchanged`)
  if (r.old) console.log(`${r.old} rows were made from an earlier version of the text`)
  if (r.unknown.length) console.log(`${r.unknown.length} rows belong to no text in the game: ${r.unknown.slice(0, 10).join(', ')}`)
  if (r.columns.length) console.log(`Ignored columns: ${r.columns.join(', ')}`)
} else { console.log(usage); process.exitCode = 1 }
