/** Inline markup, line wrapping, pagination and encoding of dialogue text.
 *  Markup: {variable_id}  {pause 30}  {speed 2}  {color accent}  {color text} */
import { FONT, glyphIndex, glyphWidth } from './font.ts'

export const BOX_TEXT_WIDTH = 220
export const LINES_PER_PAGE = 3
export const CHOICE_TEXT_WIDTH = 192
export const NAME_TEXT_WIDTH = 92
const COLORS: Record<string, number> = { text: 2, dim: 4, accent: 6, name: 14 }
/** Space reserved when wrapping around an inserted number: "-9999". */
const VAR_WIDTH = 25

type Token = { width: number; bytes: number[]; space?: boolean; newline?: boolean }
export interface TextResult { bytes: number[]; pages: string[][]; problems: string[]; endX: number; endLine: number }

function tokenize(text: string, varIndex: (id: string) => number | undefined, problems: string[]): Token[] {
  const out: Token[] = []
  let word: Token | null = null
  const push = (width: number, bytes: number[]) => {
    if (!word) out.push((word = { width: 0, bytes: [] }))
    word.width += width; word.bytes.push(...bytes)
  }
  const chars = [...text.normalize('NFC').replace(/\r\n?/g, '\n')]
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!
    if (c === '\n') { word = null; out.push({ width: 0, bytes: [], newline: true }); continue }
    if (c === '{') {
      const end = chars.indexOf('}', i)
      if (end < 0) { problems.push('Unclosed { in text'); continue }
      const tag = chars.slice(i + 1, end).join('').trim(), [cmd, arg] = tag.split(/\s+/)
      i = end
      const n = Number(arg)
      if (cmd === 'pause' && n >= 1 && n <= 255) push(0, [3, Math.round(n)])
      else if (cmd === 'speed' && n >= 0 && n <= 60) push(0, [6, Math.round(n)])
      else if (cmd === 'color' && arg && arg in COLORS) push(0, [4, COLORS[arg]!])
      else {
        const v = arg === undefined ? varIndex(cmd!) : undefined
        if (v === undefined) problems.push(`Unknown tag or variable {${tag}}`)
        else push(VAR_WIDTH, [5, v & 255, v >> 8])
      }
      continue
    }
    const g = glyphIndex(c)
    if (g === undefined) { problems.push(`The font has no character "${c}" (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`); continue }
    if (c === ' ') { word = null; out.push({ width: glyphWidth(g), bytes: [g + 0x20], space: true }) }
    else push(glyphWidth(g), [g + 0x20])
  }
  return out
}

const plain = (bytes: number[], chars: string[]) => {
  let s = ''
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!
    if (b >= 0x20) s += chars[b - 0x20]
    else if (b === 5) { s += '###'; i += 2 } else if (b === 3 || b === 4 || b === 6) i++
  }
  return s
}

export function layoutDialogue(text: string, varIndex: (id: string) => number | undefined, start = { x: 0, line: 0 }): TextResult {
  const problems: string[] = [], bytes: number[] = []
  const pages: string[][] = [['']]
  let x = start.x, line = start.line, spaces: number[] = [], spaceW = 0
  const breakLine = () => {
    if (++line === LINES_PER_PAGE) { bytes.push(2); line = 0; pages.push(['']) }
    else { bytes.push(1); pages.at(-1)!.push('') }
    x = 0; spaces = []; spaceW = 0
  }
  const emit = (b: number[], w: number) => {
    bytes.push(...b); x += w
    const p = pages.at(-1)!; p[p.length - 1] += plain(b, FONT.chars)
  }
  for (const t of tokenize(text, varIndex, problems)) {
    if (t.newline) { breakLine(); continue }
    if (t.space) { spaces.push(...t.bytes); spaceW += t.width; continue }
    if (t.width > BOX_TEXT_WIDTH) problems.push(`"${plain(t.bytes, FONT.chars).slice(0, 20)}..." is wider than the dialogue box`)
    if (x > 0 && x + spaceW + t.width > BOX_TEXT_WIDTH) breakLine()
    emit([...spaces, ...t.bytes], spaceW + t.width)
    spaces = []; spaceW = 0
  }
  if (spaces.length && x + spaceW <= BOX_TEXT_WIDTH) emit(spaces, spaceW) // matters when text is appended
  bytes.push(0)
  return { bytes, pages, problems, endX: x, endLine: line }
}

export function encodeLine(text: string, maxWidth: number, varIndex: (id: string) => number | undefined): { bytes: number[]; width: number; problems: string[] } {
  const problems: string[] = [], bytes: number[] = []
  let width = 0
  for (const t of tokenize(text.replace(/\n/g, ' '), varIndex, problems)) { bytes.push(...t.bytes); width += t.width }
  if (width > maxWidth) problems.push(`"${text}" is ${width - maxWidth} pixels too wide`)
  bytes.push(0)
  return { bytes, width, problems }
}
