/** Scenes as plain text and back. Dialogue, narration, comments and choices are
 *  written out; every other command is one [[line #id]] that stands for the original.
 *
 *    Mira (worried): You're still awake?     a line, optionally with an expression
 *    The clock had stopped.                  narration; blank lines separate entries
 *    + And then it started.                  continues the previous text
 *    & Quick.                                does not wait for A
 *    - Open the door                         a choice: one line per option,
 *        It was never locked.                what follows is indented by four spaces
 *    // note                                 comment
 *    | Then                                  a branch of the command above
 *    \- text                                 text that would otherwise mean something */
import { COMMANDS, childLists } from './commands.ts'
import { newId, type Character, type Command, type Project } from './model.ts'

export interface ScriptProblem { line: number; message: string }
type Cast = Pick<Project, 'characters'>
const PAD = '    '
/** A name can stand for a person only if it is unambiguous. */
const shown = <T extends { id: string; name: string }>(x: T, all: T[]) => (x.name.trim() === x.name && x.name && !/[:()[\]\n]/.test(x.name) && all.filter((y) => y.name === x.name || y.id === x.name).length === (x.id === x.name ? 1 : all.some((y) => y.id === x.name) ? 99 : 1) ? x.name : x.id)
const find = <T extends { id: string; name: string }>(name: string, all: T[]) => all.find((x) => shown(x, all) === name) ?? all.find((x) => x.id === name || x.name === name)

const SPEAKER = /^([^:()[\]]+?)(?: \(([^()]+)\))?:(?: |$)/
function speaker(line: string, cast: Character[]): { who: Character; expression: string; rest: string } | null {
  const m = SPEAKER.exec(line), who = m && find(m[1]!, cast)
  if (!m || !who) return null
  return { who, expression: m[2] ?? '', rest: line.slice(m[0].length) }
}
const special = (line: string) => line === '' || /^(?:[-+&|\\\s]|\/\/|\[\[|\[$)/.test(line)
const escape = (line: string, cast?: Character[]) => (special(line) || (cast && SPEAKER.test(line) && speaker(line, cast)) ? `\\${line}` : line)
const bool = (v: unknown) => v === true || v === false || v === undefined

export function printScreenplay(list: Command[], p: Cast): string {
  const out: string[] = [], cast = p.characters
  const go = (cmds: Command[], ind: string) => {
    for (const c of cmds) {
      const put = (...l: string[]) => out.push(...l.map((x) => ind + x), '')
      if ((c.type === 'say' || c.type === 'narration') && typeof c.text === 'string' && !c.text.includes('\r') && bool(c.append) && bool(c.noWait)) {
        const who = c.type === 'say' ? cast.find((x) => x.id === c.speaker) : undefined, face = who && c.expression ? who.expressions.find((x) => x.id === c.expression) : undefined
        if (c.type === 'narration' || (who && (!c.expression || face))) {
          const [first = '', ...rest] = c.text.split('\n'), mark = `${c.append ? '+' : ''}${c.noWait ? '&' : ''}`
          put(`${mark ? `${mark} ` : ''}${who ? `${shown(who, cast)}${face ? ` (${shown(face, who.expressions)})` : ''}: ${first}` : escape(first, cast)}`, ...rest.map((x) => escape(x, cast)))
          continue
        }
      }
      if (c.type === 'comment' && typeof c.text === 'string' && !/[\n\r]/.test(c.text)) { put(`// ${c.text}`); continue }
      const def = COMMANDS.get(c.type), head = `[[${`${def?.label ?? c.type}${def && c.type !== 'choice' && c.type !== 'comment' ? `: ${def.summary(c)}` : ''}`.replace(/[\r\n#]+/g, ' ')} #${c.id}]]`
      const kids = childLists(c)
      if (!kids.length || (c.type === 'choice' && (c.options as { text: string }[]).some((o) => /[\r\n]/.test(o.text)))) { put(head); continue }
      out.push(ind + head)
      kids.forEach((k, i) => {
        if (c.type === 'choice') {
          const o = (c.options as { text: string; condition?: unknown }[])[i]!, when = o.condition !== null && o.condition !== undefined
          out.push(`${ind}- ${o.text}${when ? ` [if #${i + 1}${k.label.slice(k.label.lastIndexOf('” if ') + 4).replace(/[[\]\r\n]/g, ' ')}]` : /\[if #\d+.*\]$/.test(o.text) ? ' [if #0]' : ''}`)
        } else out.push(`${ind}| ${k.label.replace(/[\r\n]+/g, ' ')}`)
        if (k.commands.length) { go(k.commands, ind + PAD) }
      })
      if (out.at(-1) !== '') out.push('')
    }
  }
  go(list, '')
  while (out.at(-1) === '') out.pop()
  return out.length ? out.join('\n') + '\n' : ''
}

interface Line { n: number; indent: number; text: string }
/** `before` is the scene the text was made from: it supplies the [[…]] commands,
 *  and lines that are still recognisable keep their ids, which saved games need.
 *  `known` holds commands that were in the scene earlier, so that a line that was cut
 *  out can be pasted back. */
export function parseScreenplay(text: string, before: Command[], p: Cast, known: ReadonlyMap<string, Command> = new Map()): { commands: Command[]; problems: ScriptProblem[] } {
  const problems: ScriptProblem[] = [], bad = (line: number, message: string) => { problems.push({ line: line + 1, message }) }
  const lines: (Line | null)[] = text.replace(/\r\n?/g, '\n').split('\n').map((raw, n) => {
    if (!raw.trim()) return null
    const lead = /^[ \t]*/.exec(raw)![0].replace(/\t/g, PAD)
    return { n, indent: lead.length, text: raw.trimStart() === '' ? '' : raw.slice(/^[ \t]*/.exec(raw)![0].length) }
  })
  const old = new Map<string, Command>(), flat: Command[] = []
  const index = (l: Command[]) => { for (const c of l) { old.set(c.id, c); flat.push(c); childLists(c).forEach((k) => index(k.commands)) } }
  index(before)
  const used = new Set<string>(), fresh: Command[] = []
  let at = 0
  const skip = () => { while (at < lines.length && !lines[at]) at++ }

  function block(indent: number): Command[] {
    const out: Command[] = []
    for (;;) {
      skip()
      const l = lines[at]
      if (!l || l.indent < indent) return out
      if (l.indent > indent) { bad(l.n, `This line is indented too far; expected ${indent} spaces`); at++; continue }
      if (l.text.startsWith('| ') || l.text === '|') { if (indent) return out; bad(l.n, 'This branch does not belong to a command'); at++; continue }
      const c = entry(l, indent)
      if (c) out.push(c)
    }
  }
  /** Indented lists under marker lines, e.g. the options of a choice. */
  function branches(mark: string, indent: number): { text: string; n: number; commands: Command[] }[] {
    const out: { text: string; n: number; commands: Command[] }[] = []
    for (;;) {
      const back = at; skip()
      const l = lines[at]
      if (!l || l.indent !== indent || !(l.text.startsWith(`${mark} `) || l.text === mark)) { at = back; return out }
      // A blank line between options is fine only after something nested.
      if (mark === '-' && back !== at && out.length && !out.at(-1)!.commands.length && lines[back] === null) { at = back; return out }
      at++; skip()
      const next = lines[at], deeper = next && next.indent > indent
      out.push({ text: l.text.slice(2), n: l.n, commands: deeper ? block(next.indent) : [] })
      if (!deeper) { at = lines.indexOf(l) + 1 }
    }
  }
  function options(c: Command | null, indent: number): Command[] | object[] {
    const source = (c?.options ?? []) as { condition?: unknown }[]
    return branches('-', indent).map((o) => {
      const m = /^(.*) \[if #(\d+)[^[]*\]$/.exec(o.text), k = m ? Number(m[2]) : 0 // the last marker counts
      if (k && !source[k - 1]) bad(o.n, `There is no condition #${k} to keep. Set conditions in the Events view`)
      if (k && source[k - 1] && (source[k - 1]!.condition ?? null) === null) bad(o.n, `Option ${k} had no condition`)
      return { text: m ? m[1]! : o.text, condition: (k && source[k - 1]?.condition) || null, commands: o.commands }
    })
  }
  function entry(l: Line, indent: number): Command | null {
    if (l.text === '[') { at++; bad(l.n, 'Unfinished [[ ]]. Write \\[ for a bracket alone'); return null }
    if (l.text.startsWith('[[')) {
      const m = /#([^\s#\]]+)\]\]\s*$/.exec(l.text), c = m && (old.get(m[1]!) ?? known.get(m[1]!))
      at++
      if (!c) { bad(l.n, m ? 'This command is not part of the scene. Use the Events view to add commands' : 'Commands in [[ ]] can be moved or deleted here, but not written. Use the Events view to add them'); return null }
      if (used.has(c.id)) { bad(l.n, 'This command appears twice. Duplicate it in the Events view'); return null }
      used.add(c.id)
      const n = lines[at]
      if (c.type === 'choice') return n?.indent === indent && n.text.startsWith('-') ? { ...c, options: options(c, indent) } : keep(c, l.n)
      const kids = childLists(c)
      if (!kids.length) return c
      const got = branches('|', indent)
      if (!got.length) return keep(c, l.n)
      if (got.length !== kids.length) { bad(l.n, `This command has ${kids.length} branches marked with |, but ${got.length} are left. Add or remove branches in the Events view`); return null }
      const copy = structuredClone(c)
      kids.forEach((k, i) => { let v: any = copy; for (const s of k.path.slice(0, -1)) v = v[s]; v[k.path.at(-1)!] = got[i]!.commands })
      return copy
    }
    if (l.text.startsWith('- ') || l.text === '-') { const c: Command = { id: '', type: 'choice', options: [], timeout: 0, fallback: 1 }; fresh.push(c); c.options = options(null, indent); return c } // listed before its contents, as in `flat`
    if (l.text.startsWith('//')) { at++; const c: Command = { id: '', type: 'comment', text: l.text.slice(l.text[2] === ' ' ? 3 : 2) }; fresh.push(c); return c }
    // Text runs to the next blank line, or to a line that starts something else.
    const ends = (x: Line) => x.indent < indent || /^(?:[-|+&](?: |$)|\+& |\/\/|\[\[|\[$)/.test(x.text) || speaker(x.text, p.characters) !== null
    const m = /^(\+?&?) /.exec(l.text), mark = m && m[1] ? m[1] : '', body: string[] = []
    let first = mark ? l.text.slice(mark.length + 1) : l.text
    at++
    for (let x = lines[at]; x && !ends(x); x = lines[++at]) body.push(x.text.startsWith('\\') ? x.text.slice(1) : x.text)
    const who = first.startsWith('\\') ? null : speaker(first, p.characters), flags = { append: mark.includes('+'), noWait: mark.includes('&') }
    let c: Command
    if (who) {
      const face = who.expression ? find(who.expression, who.who.expressions) : undefined
      if (who.expression && !face) bad(l.n, `${who.who.name} has no expression “${who.expression}”. Available: ${who.who.expressions.map((x) => x.name).join(', ') || 'none'}`)
      c = { id: '', type: 'say', speaker: who.who.id, expression: face?.id ?? '', text: [who.rest, ...body].join('\n'), ...flags }
    } else {
      if (first.startsWith('\\')) first = first.slice(1)
      c = { id: '', type: 'narration', text: [first, ...body].join('\n'), ...flags }
    }
    fresh.push(c)
    return c
  }
  /** A command left folded keeps everything inside it. */
  function keep(c: Command, n: number): Command {
    const inside = (x: Command) => childLists(x).forEach((k) => k.commands.forEach((y) => {
      if (used.has(y.id)) bad(n, 'Something from inside this command was moved elsewhere. Put its lines back below it, or delete it')
      used.add(y.id); inside(y)
    }))
    inside(c); return c
  }

  const commands = block(0)
  identify(flat.filter((c) => !used.has(c.id) && ['say', 'narration', 'comment', 'choice'].includes(c.type)), fresh, [...known.values()].filter((c) => !used.has(c.id) && !old.has(c.id)))
  return { commands, problems }
}

const content = (c: Command) => (c.type === 'choice' ? `choice ${(c.options as { text: string }[]).map((o) => o.text).join('|')}` : JSON.stringify([c.type, c.speaker ?? '', c.expression ?? '', c.text, !!c.append, !!c.noWait]))
const kind = (c: Command) => (c.type === 'narration' ? 'say' : c.type)
/** Gives written entries the ids of the old entries they most likely are. */
function identify(old: Command[], now: Command[], earlier: Command[]): void {
  const a = old.map(content), b = now.map(content), match = (i: number, j: number) => { now[j]!.id = old[i]!.id; if (now[j]!.type === 'choice') { now[j]!.timeout = old[i]!.timeout; now[j]!.fallback = old[i]!.fallback } }
  let lo = 0, ea = a.length, eb = b.length
  while (lo < ea && lo < eb && a[lo] === b[lo]) { match(lo, lo); lo++ }
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) match(--ea, --eb)
  const n = ea - lo, m = eb - lo, t = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i]![j] = a[lo + i] === b[lo + j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!)
  // Between lines that stayed the same, edited ones are paired in order.
  const gap = (i0: number, i1: number, j0: number, j1: number) => { let j = j0; for (let i = i0; i < i1; i++) { let k = j; while (k < j1 && kind(now[k]!) !== kind(old[i]!)) k++; if (k < j1) { match(i, k); j = k + 1 } } }
  let i = 0, j = 0, gi = lo, gj = lo
  while (i < n && j < m) {
    if (a[lo + i] === b[lo + j]) { gap(gi, lo + i, gj, lo + j); match(lo + i, lo + j); i++; j++; gi = lo + i; gj = lo + j }
    else if (t[i + 1]![j]! >= t[i]![j + 1]!) i++; else j++
  }
  gap(gi, ea, gj, eb)
  const back = new Map(earlier.map((c) => [content(c), c]))
  now.forEach((c, k) => {
    if (c.id) return
    const was = back.get(b[k]!); back.delete(b[k]!)
    c.id = was?.id ?? newId()
    if (was && c.type === 'choice') { c.timeout = was.timeout; c.fallback = was.fallback }
  })
}
