/** Fonts of a project: from a picture with a grid of characters, or from a BDF file. */
import { BUILTIN, FONT_LIMITS, type FontData, type Glyph } from './font.ts'
import { decodePng, type Rgba } from './image.ts'
import type { FontAsset } from './model.ts'

const isBdf = (file: string) => /\.bdf$/i.test(file)
export function convertFont(a: FontAsset, bytes: Uint8Array): FontData {
  const raw = isBdf(a.file) ? readBdf(new TextDecoder().decode(bytes)) : readGrid(a, decodePng(bytes))
  // Rows that no character uses would only push the lines apart.
  let top = 99, bottom = -1
  for (const g of raw.glyphs.values()) g.rows.forEach((r, y) => { if (r) { top = Math.min(top, y); bottom = Math.max(bottom, y) } })
  if (bottom < 0) throw new Error('No characters were found. Each needs pixels that differ from the background')
  const height = bottom - top + 1
  if (height > FONT_LIMITS.height) throw new Error(`The characters are ${height} pixels high; the limit is ${FONT_LIMITS.height}`)
  const glyphs = new Map<string, Glyph>()
  for (const [c, g] of raw.glyphs) {
    if (g.width > FONT_LIMITS.width) throw new Error(`"${c}" is ${g.width} pixels wide; the limit is ${FONT_LIMITS.width}`)
    glyphs.set(c, { width: g.width, rows: g.rows.slice(top, bottom + 1) })
  }
  const foot = ['H', 'A', 'x', '0'].map((c) => glyphs.get(c)?.rows.findLastIndex((r) => r !== 0) ?? -1).find((y) => y >= 0)
  return { height, lineHeight: height + a.lineGap, baseline: foot ?? (raw.baseline === null ? height - 2 : raw.baseline - top), glyphs }
}

interface Raw { glyphs: Map<string, Glyph>; baseline: number | null }
function readGrid(a: FontAsset, img: Rgba): Raw {
  const w = a.cellWidth, h = a.cellHeight, chars = [...a.characters.normalize('NFC').replace(/[\r\n]/g, '')], cols = Math.floor(img.width / w), rows = Math.floor(img.height / h)
  if (!(w >= 1 && w <= 32 && h >= 1 && h <= 32)) throw new Error('A cell must be 1 to 32 pixels wide and high')
  if (!chars.length) throw new Error('List the characters in the order in which they stand in the picture')
  if (cols * rows < chars.length) throw new Error(`The picture has ${cols * rows} cells of ${w}×${h} pixels, but ${chars.length} characters are listed`)
  const twice = chars.find((c, i) => chars.indexOf(c) !== i); if (twice !== undefined) throw new Error(`"${twice}" is listed twice`)
  // Ink is whatever is opaque and differs from the most common colour.
  const at = (x: number, y: number) => { const o = (y * img.width + x) * 4, d = img.data; return d[o + 3]! < 128 ? -1 : d[o]! << 16 | d[o + 1]! << 8 | d[o + 2]! }, seen = new Map<number, number>()
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const c = at(x, y); seen.set(c, (seen.get(c) ?? 0) + 1) }
  const paper = seen.has(-1) ? -1 : [...seen].sort((p, q) => q[1] - p[1])[0]![0], glyphs = new Map<string, Glyph>()
  chars.forEach((c, i) => {
    const x0 = (i % cols) * w, y0 = Math.floor(i / cols) * h; let left = w, right = -1
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x0 + x, y0 + y) !== paper) { left = Math.min(left, x); right = Math.max(right, x) }
    const from = a.proportional && right >= 0 ? left : 0, last = Math.min(right, from + 31)
    const g = Array.from({ length: h }, (_, y) => { let r = 0; for (let x = from; x <= last; x++) if (at(x0 + x, y0 + y) !== paper) r |= 1 << (x - from); return r >>> 0 })
    glyphs.set(c, { width: right < 0 ? a.spaceWidth : a.proportional ? right - left + 1 + a.spacing : w, rows: g })
  })
  return { glyphs, baseline: null }
}

/** Glyph Bitmap Distribution Format, the text format of most free pixel fonts. */
function readBdf(text: string): Raw {
  const lines = text.split(/\r?\n/), glyphs = new Map<string, Glyph>(), head = (k: string) => { const l = lines.find((x) => x.startsWith(k + ' ')); return l?.slice(k.length + 1).trim().replace(/^"|"$/g, '').split(/\s+/) ?? [] }
  if (!lines[0]?.startsWith('STARTFONT')) throw new Error('This is not a BDF font')
  const box = head('FONTBOUNDINGBOX').map(Number), ascent = Number(head('FONT_ASCENT')[0] ?? box[1]! + box[3]!), descent = Number(head('FONT_DESCENT')[0] ?? -box[3]!), set = (head('CHARSET_REGISTRY')[0] ?? 'ISO10646').toUpperCase()
  if (!(ascent + descent > 0 && ascent + descent <= 64)) throw new Error('The font is too large or its size is missing')
  if (!/^ISO(10646|8859)/.test(set)) throw new Error(`The font is arranged by ${set}. Only BDF fonts arranged by Unicode (ISO10646) can be used`)
  let code = -1, advance = 0, b = [0, 0, 0, 0], tall = ascent + descent
  for (let i = 0; i < lines.length; i++) {
    const [k, ...v] = lines[i]!.split(/\s+/)
    if (k === 'ENCODING') code = Number(v[0])
    else if (k === 'DWIDTH') advance = Number(v[0])
    else if (k === 'BBX') b = v.map(Number)
    else if (k === 'BITMAP') {
      const [w, h, xo, yo] = b as [number, number, number, number], rows = Array<number>(tall).fill(0), shift = Math.max(0, xo)
      for (let y = 0; y < h; y++) {
        const hex = lines[++i] ?? '', to = ascent - yo - h + y
        for (let x = 0; x < w && x < 32; x++) if (parseInt(hex[x >> 2] ?? '0', 16) >> (3 - (x & 3)) & 1 && to >= 0 && to < tall && x + shift < 32) rows[to] = (rows[to]! | 1 << (x + shift)) >>> 0
      }
      if (code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000)) glyphs.set(String.fromCodePoint(code), { width: Math.max(advance, 1), rows })
      code = -1
    }
  }
  if (!glyphs.size) throw new Error('The font contains no characters')
  return { glyphs, baseline: ascent - 1 }
}

/** The built-in font as a picture to draw on, 16 characters a row. */
export const TEMPLATE = { cellWidth: 10, cellHeight: 13, characters: [...BUILTIN.glyphs.keys()].join('').replace(/(.{16})/gsu, '$1\n') }
export function fontTemplate(): Rgba {
  const { cellWidth: w, cellHeight: h } = TEMPLATE, all = [...BUILTIN.glyphs.values()], width = 16 * w, height = Math.ceil(all.length / 16) * h, data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([255, 255, 255, 255], i * 4)
  all.forEach((g, i) => g.rows.forEach((r, y) => { for (let x = 0; x < 8; x++) if (r >> x & 1) data.set([0, 0, 0, 255], ((Math.floor(i / 16) * h + y + 1) * width + (i % 16) * w + x) * 4) }))
  return { width, height, data }
}
