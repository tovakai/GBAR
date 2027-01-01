/** Inline markup, line wrapping, pagination and encoding of dialogue text.
 *  Markup: {variable_id}  {pause 30}  {speed 2}  {color accent}  {color text} */
import { FONT, LINE_HEIGHT, glyphIndex, glyphWidth } from './font.ts'
import { DEFAULT_UI, type UiLayout } from './model.ts'

/** Room for text inside the dialogue box. */
export interface TextArea { width: number; lines: number }
export const textArea = (b: UiLayout['box']): TextArea => ({ width: b.width * 8 - 2 * b.padX, lines: Math.floor((b.height * 8 - 2 * b.padY) / LINE_HEIGHT) })
/** Size in tiles of a menu whose widest option has this many pixels; mirrors choice_show(). */
export const menuSize = (width: number, options: number) => ({ width: Math.min(26, (width + 23) >> 3), height: (options * 12 + 16) >> 3 })
/** Tiles left for menus beside this dialogue box; mirrors text_init(). */
export const menuTiles = (b: UiLayout['box']) => 512 - 1 - Math.max(120, b.width * b.height + 26)
export const CHOICE_TEXT_WIDTH = 192
export const NAME_TEXT_WIDTH = 92
const COLORS: Record<string, number> = { text: 2, dim: 4, accent: 6, name: 14 }
/** Space reserved when wrapping around an inserted number: "-9999". */
const VAR_WIDTH = 25

type Token = { width: number; bytes: number[]; space?: boolean; newline?: boolean }
export interface TextResult { bytes: number[]; pages: string[][]; problems: string[]; endX: number; endLine: number; /** Inserted numbers. */ values: number }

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

const count = (b: number[]) => { let n = 0; for (let i = 0; i < b.length; i++) { if (b[i] === 5) { n++; i += 2 } else if (b[i] === 3 || b[i] === 4 || b[i] === 6) i++ } return n }
const plain = (bytes: number[], chars: string[]) => {
  let s = ''
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!
    if (b >= 0x20) s += chars[b - 0x20]
    else if (b === 5) { s += '###'; i += 2 } else if (b === 3 || b === 4 || b === 6) i++
  }
  return s
}

export function layoutDialogue(text: string, varIndex: (id: string) => number | undefined, start = { x: 0, line: 0 }, area = textArea(DEFAULT_UI.box)): TextResult {
  const problems: string[] = [], bytes: number[] = []
  const pages: string[][] = [['']]
  let x = start.x, line = start.line, spaces: number[] = [], spaceW = 0, values = 0
  const breakLine = () => {
    if (++line >= area.lines) { bytes.push(2); line = 0; pages.push(['']) }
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
    if (t.width > area.width) problems.push(`"${plain(t.bytes, FONT.chars).slice(0, 20)}..." is wider than the dialogue box`)
    if (x > 0 && x + spaceW + t.width > area.width) breakLine()
    if (t.bytes.length) values += count(t.bytes)
    emit([...spaces, ...t.bytes], spaceW + t.width)
    spaces = []; spaceW = 0
  }
  if (spaces.length && x + spaceW <= area.width) emit(spaces, spaceW) // matters when text is appended
  bytes.push(0)
  return { bytes, pages, problems, endX: x, endLine: line, values }
}

export function encodeLine(text: string, maxWidth: number, varIndex: (id: string) => number | undefined): { bytes: number[]; width: number; problems: string[] } {
  const problems: string[] = [], bytes: number[] = []
  let width = 0
  for (const t of tokenize(text.replace(/\n/g, ' '), varIndex, problems)) { bytes.push(...t.bytes); width += t.width }
  if (width > maxWidth) problems.push(`"${text}" is ${width - maxWidth} pixels too wide`)
  bytes.push(0)
  return { bytes, width, problems }
}
