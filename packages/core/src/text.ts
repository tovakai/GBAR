/** Inline markup, line wrapping, pagination and encoding of dialogue text.
 *  Markup: {variable_id}  {pause 30}  {speed 2}  {color accent}  {color text}
 *  {shake on}  {shake off}  {garble 30}  {garble off}  {cut}  {cut 40} */
import { Face, LINE_HEIGHT, glyphBytes } from './font.ts'
import { DEFAULT_UI, type UiLayout } from './model.ts'

/** Room for text inside the dialogue box. */
export interface TextArea { width: number; lines: number }
export const textArea = (b: UiLayout['box'], lineHeight = LINE_HEIGHT): TextArea => ({ width: b.width * 8 - 2 * b.padX, lines: Math.floor((b.height * 8 - 2 * b.padY) / lineHeight) })
/** Size in tiles of a menu whose widest option has this many pixels; mirrors choice_show(). */
export const menuSize = (width: number, options: number, lineHeight = LINE_HEIGHT) => ({ width: Math.min(26, (width + 23) >> 3), height: (options * lineHeight + 16) >> 3 })
/** Tiles left for menus beside this dialogue box; mirrors text_init(). */
export const menuTiles = (b: UiLayout['box']) => 512 - 1 - Math.max(120, b.width * b.height + 26)
export const CHOICE_TEXT_WIDTH = 192
export const NAME_TEXT_WIDTH = 92
/** Control byte of shaking and wrong letters, see TC_FX. */
const FX = 7
/** The line breaks off here and stays at least this many frames, see TC_CUT. */
const CUT = 8, CUT_FRAMES = 20
const COLORS: Record<string, number> = { text: 2, dim: 4, accent: 6, name: 14 }
/** Scripts written without spaces: a line may end after any of these, except before CLOSING and after OPENING. */
const FREE = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/, CLOSING = /[、。，．・：；！？）」』】〉》〕ー～…ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]/, OPENING = /[（「『【〈《〔]/

type Token = { width: number; bytes: number[]; space?: boolean; newline?: boolean }
export interface TextResult { bytes: number[]; pages: string[][]; problems: string[]; endX: number; endLine: number; /** Inserted numbers. */ values: number; /** Breaks off with {cut}. */ cuts: boolean }

function tokenize(text: string, varIndex: (id: string) => number | undefined, problems: string[], face: Face): Token[] {
  const out: Token[] = []
  let open = false // directly after an opening bracket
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
      if (cmd === 'cut' && (arg === undefined ? varIndex('cut') === undefined : n >= 1 && n <= 250)) { push(0, [CUT, arg === undefined ? CUT_FRAMES : Math.round(n)]); return out } // the rest is never said
      if (cmd === 'pause' && n >= 1 && n <= 255) push(0, [3, Math.round(n)])
      else if (cmd === 'speed' && n >= 0 && n <= 60) push(0, [6, Math.round(n)])
      else if (cmd === 'shake' && (arg === 'on' || arg === 'off')) push(0, [FX, arg === 'on' ? 129 : 128])
      else if (cmd === 'garble' && (arg === 'off' || (n >= 1 && n <= 100))) push(0, [FX, arg === 'off' ? 0 : Math.round(n)])
      else if (cmd === 'color' && arg && arg in COLORS) push(0, [4, COLORS[arg]!])
      else {
        const v = arg === undefined ? varIndex(cmd!) : undefined
        if (v === undefined) problems.push(cmd === 'shake' ? `{${tag}} must be {shake on} or {shake off}` : cmd === 'garble' ? `{${tag}} must be {garble 30}, with 1 to 100 percent, or {garble off}` : cmd === 'cut' ? `{${tag}} must be {cut}, or {cut 40} with 1 to 250 frames` : `Unknown tag or variable {${tag}}`)
        else push(face.numberWidth, [5, v & 255, v >> 8])
      }
      continue
    }
    const g = face.find(c)
    if (g === undefined) { problems.push(`The font has no character "${c}" (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`); continue }
    if (face.chars[g] === ' ') { word = null; out.push({ width: face.width(g), bytes: glyphBytes(g), space: true }); continue }
    const free = FREE.test(c)
    if (free && !open && !CLOSING.test(c)) word = null
    push(face.width(g), glyphBytes(g))
    open = OPENING.test(c)
    if (free && !open && !CLOSING.test(chars[i + 1] ?? '')) word = null
  }
  return out
}

/** What a line with {cut} leaves unsaid; null if it does not break off. */
export const unsaid = (text: string): string | null => /\{\s*cut(?:\s+\d+)?\s*\}([\s\S]*)$/.exec(text)?.[1]?.trim() ?? null

/** Number of inserted values, and the text without its codes. */
function inspect(bytes: number[], chars: string[]): { values: number; text: string } {
  let values = 0, text = ''
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!
    if (b >= 0xf0) text += chars[208 + (b - 0xf0) * 255 + bytes[++i]! - 1]
    else if (b >= 0x20) text += chars[b - 0x20]
    else if (b === 5) { text += '###'; values++; i += 2 } else if (b === 3 || b === 4 || b === 6 || b === FX || b === CUT) i++
  }
  return { values, text }
}

export function layoutDialogue(text: string, varIndex: (id: string) => number | undefined, start = { x: 0, line: 0 }, area?: TextArea, face = new Face()): TextResult {
  area ??= textArea(DEFAULT_UI.box, face.data.lineHeight)
  const { width, lines } = area
  const problems: string[] = [], bytes: number[] = []
  const pages: string[][] = [['']]
  let x = start.x, line = start.line, spaces: number[] = [], spaceW = 0, values = 0
  const breakLine = () => {
    if (++line >= lines) { bytes.push(2); line = 0; pages.push(['']) }
    else { bytes.push(1); pages.at(-1)!.push('') }
    x = 0; spaces = []; spaceW = 0
  }
  const emit = (b: number[], w: number) => {
    bytes.push(...b); x += w
    const p = pages.at(-1)!; p[p.length - 1] += inspect(b, face.chars).text
  }
  const tokens = tokenize(text, varIndex, problems, face)
  for (const t of tokens) {
    if (t.newline) { breakLine(); continue }
    if (t.space) { spaces.push(...t.bytes); spaceW += t.width; continue }
    if (t.width > width) problems.push(`"${inspect(t.bytes, face.chars).text.slice(0, 20)}..." is wider than the dialogue box`)
    if (x > 0 && x + spaceW + t.width > width) breakLine()
    if (t.bytes.length) values += inspect(t.bytes, face.chars).values
    emit([...spaces, ...t.bytes], spaceW + t.width)
    spaces = []; spaceW = 0
  }
  if (spaces.length && x + spaceW <= width) emit(spaces, spaceW) // matters when text is appended
  const cuts = tokens.at(-1)?.bytes.at(-2) === CUT
  bytes.push(0)
  return { bytes, pages, problems, endX: x, endLine: line, values, cuts }
}

export function encodeLine(text: string, maxWidth: number, varIndex: (id: string) => number | undefined, face = new Face()): { bytes: number[]; width: number; problems: string[] } {
  const problems: string[] = [], bytes: number[] = []
  let width = 0
  if (/\{\s*(shake|garble)\s/.test(text)) problems.push('Letters can only shake or change in dialogue and narration, not in names, options and large text. Remove the tag')
  if (/\{\s*cut\s*\d*\s*\}/.test(text) && (varIndex('cut') === undefined || /\{\s*cut\s+\d/.test(text))) problems.push('Only dialogue and narration can break off. Remove {cut}')
  for (const t of tokenize(text.replace(/\n/g, ' '), varIndex, problems, face)) { bytes.push(...t.bytes); width += t.width }
  if (width > maxWidth) problems.push(`"${text}" is ${width - maxWidth} pixels too wide`)
  bytes.push(0)
  return { bytes, width, problems }
}
