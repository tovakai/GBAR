/** Conversion of ordinary images to GBA tiles and palettes. Pure functions. */
import type { BlockAnimation } from './animation.ts'
import { decode, encode } from 'fast-png'

export interface Rgba { width: number; height: number; data: Uint8Array }
/** 15-bit colour, or -1 for transparent. */
export type Pixels = Int32Array

export function decodePng(bytes: Uint8Array): Rgba {
  const p = decode(bytes)
  const { width, height, channels } = p, out = new Uint8Array(width * height * 4)
  const pal = p.palette, shift = p.depth === 16 ? 8 : 0
  const scale = p.depth < 8 ? 255 / ((1 << p.depth) - 1) : 1
  const src = p.data, per = Math.ceil((width * p.depth * channels) / 8)
  const sample = (x: number, y: number, c: number) => {
    if (p.depth >= 8) return src[(y * width + x) * channels + c]! >> shift
    const bit = x * p.depth
    return (src[y * per + (bit >> 3)]! >> (8 - p.depth - (bit & 7))) & ((1 << p.depth) - 1)
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4
    let r: number, g: number, b: number, a = 255
    if (pal) {
      const e = pal[sample(x, y, 0)] ?? [0, 0, 0]
      r = e[0]!; g = e[1]!; b = e[2]!; a = e[3] ?? 255
    } else if (channels >= 3) {
      r = sample(x, y, 0); g = sample(x, y, 1); b = sample(x, y, 2)
      if (channels === 4) a = sample(x, y, 3)
    } else {
      r = g = b = Math.round(sample(x, y, 0) * scale)
      if (channels === 2) a = sample(x, y, 1)
    }
    out.set([r, g, b, a], o)
  }
  return { width, height, data: out }
}
export const encodePng = (i: Rgba) => encode({ width: i.width, height: i.height, data: i.data, channels: 4, depth: 8 })

const to5 = (v: number) => Math.round((v * 31) / 255)
export const rgb15 = (r: number, g: number, b: number) => to5(r) | (to5(g) << 5) | (to5(b) << 10)
export function hex15(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return rgb15((n >> 16) & 255, (n >> 8) & 255, n & 255)
}
const chan = (c: number): [number, number, number] => [c & 31, (c >> 5) & 31, (c >> 10) & 31]

export function toPixels(img: Rgba, transparent: boolean): Pixels {
  const out = new Int32Array(img.width * img.height)
  for (let i = 0; i < out.length; i++) {
    const d = img.data, o = i * 4
    out[i] = transparent && d[o + 3]! < 128 ? -1 : rgb15(d[o]!, d[o + 1]!, d[o + 2]!)
  }
  return out
}

/** Scales (box filter) and centre-crops to exactly w x h. */
export function cover(img: Rgba, w: number, h: number): Rgba {
  if (img.width === w && img.height === h) return img
  const s = Math.min(img.width / w, img.height / h)
  const ox = (img.width - w * s) / 2, oy = (img.height - h * s) / 2
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor(ox + x * s), x1 = Math.max(x0 + 1, Math.floor(ox + (x + 1) * s))
    const y0 = Math.floor(oy + y * s), y1 = Math.max(y0 + 1, Math.floor(oy + (y + 1) * s))
    const sum = [0, 0, 0, 0]; let n = 0
    for (let yy = y0; yy < y1 && yy < img.height; yy++) for (let xx = x0; xx < x1 && xx < img.width; xx++, n++)
      for (let c = 0; c < 4; c++) sum[c]! += img.data[(yy * img.width + xx) * 4 + c]!
    for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(sum[c]! / Math.max(1, n))
  }
  return { width: w, height: h, data: out }
}

/** Perceptually weighted squared distance in RGB555. */
function dist(a: number, b: number): number {
  const dr = (a & 31) - (b & 31), dg = ((a >> 5) & 31) - ((b >> 5) & 31), db = ((a >> 10) & 31) - ((b >> 10) & 31)
  return 3 * dr * dr + 6 * dg * dg + db * db
}
function nearest(c: number, pal: number[]): number {
  let best = 0, bd = Infinity
  for (let i = 0; i < pal.length; i++) { const d = dist(c, pal[i]!); if (d < bd) { bd = d; best = i } }
  return best
}

/** At most `max` colours representing `px`: exact if possible, otherwise
 *  median cut refined by k-means. Deterministic. */
export function buildPalette(px: Pixels, max: number): number[] {
  const hist = new Map<number, number>()
  for (const c of px) if (c >= 0) hist.set(c, (hist.get(c) ?? 0) + 1)
  return buildFrom(hist, max)
}
/** One palette for several pictures. Each counts the same, however large it is. */
export function buildShared(pictures: Pixels[], max: number): number[] {
  const hist = new Map<number, number>()
  for (const px of pictures) {
    const own = new Map<number, number>(); let all = 0
    for (const c of px) if (c >= 0) { own.set(c, (own.get(c) ?? 0) + 1); all++ }
    for (const [c, n] of own) hist.set(c, (hist.get(c) ?? 0) + Math.ceil((n * 100000) / all))
  }
  return buildFrom(hist, max)
}
/** At most `max` of the colours `only`, those that suit `px` best. With `all`, also those that are nearest to no pixel, as
 *  dithering can use them. */
export function choosePalette(px: Pixels, max: number, only: number[], all = false): number[] {
  const list = [...new Set(only)].sort((a, b) => a - b), cache = new Map<number, number>(), use = new Map<number, number>()
  if (all && list.length <= max) return list
  for (const c of px) if (c >= 0) { let e = cache.get(c); if (e === undefined) cache.set(c, (e = list[nearest(c, list)]!)); use.set(e, (use.get(e) ?? 0) + 1) }
  while (use.size > max) { // the one that is missed least goes to its neighbour
    let gone = -1, to = -1, least = Infinity
    for (const [c, n] of use) { let d = Infinity, near = -1; for (const o of use.keys()) if (o !== c) { const v = dist(c, o); if (v < d) { d = v; near = o } } if (d * n < least) { least = d * n; gone = c; to = near } }
    use.set(to, use.get(to)! + use.get(gone)!); use.delete(gone)
  }
  return [...use.keys()].sort((a, b) => a - b)
}
function buildFrom(hist: Map<number, number>, max: number): number[] {
  const colors = [...hist.keys()].sort((a, b) => a - b)
  if (colors.length <= max) return colors
  const boxes: number[][] = [colors]
  const spread = (b: number[]) => {
    let best = { ch: 0, range: -1 }
    for (let ch = 0; ch < 3; ch++) {
      let lo = 31, hi = 0
      for (const c of b) { const v = chan(c)[ch]!; if (v < lo) lo = v; if (v > hi) hi = v }
      const range = (hi - lo) * [1.7, 2.4, 1][ch]!
      if (range > best.range) best = { ch, range }
    }
    return best
  }
  while (boxes.length < max) {
    let bi = -1, score = 0
    boxes.forEach((b, i) => {
      if (b.length < 2) return
      const s = spread(b).range * Math.sqrt(b.reduce((n, c) => n + hist.get(c)!, 0))
      if (s > score) { score = s; bi = i }
    })
    if (bi < 0) break
    const b = boxes[bi]!, { ch } = spread(b)
    b.sort((x, y) => chan(x)[ch]! - chan(y)[ch]! || x - y)
    const half = b.reduce((n, c) => n + hist.get(c)!, 0) / 2
    let acc = 0, cut = 0
    while (cut < b.length - 1 && (acc += hist.get(b[cut]!)!) < half) cut++
    cut = Math.min(Math.max(cut, 1), b.length - 1)
    boxes.splice(bi, 1, b.slice(0, cut), b.slice(cut))
  }
  const mean = (cs: number[]) => {
    const s = [0, 0, 0]; let n = 0
    for (const c of cs) { const k = hist.get(c)!; chan(c).forEach((v, i) => (s[i]! += v * k)); n += k }
    return Math.round(s[0]! / n) | (Math.round(s[1]! / n) << 5) | (Math.round(s[2]! / n) << 10)
  }
  let pal = boxes.map(mean)
  for (let it = 0; it < 6; it++) {
    const groups: number[][] = pal.map(() => [])
    for (const c of colors) groups[nearest(c, pal)]!.push(c)
    pal = pal.map((p, i) => (groups[i]!.length ? mean(groups[i]!) : p))
  }
  return [...new Set(pal)].sort((a, b) => a - b)
}

/** Maps pixels to palette indices (+1; 0 = transparent), optionally with
 *  Floyd-Steinberg error diffusion. */
export function mapToPalette(px: Pixels, width: number, pal: number[], dither: boolean): Uint8Array {
  const out = new Uint8Array(px.length), cache = new Map<number, number>()
  const near = (c: number) => { let i = cache.get(c); if (i === undefined) cache.set(c, (i = nearest(c, pal))); return i }
  if (!dither) { px.forEach((c, i) => { out[i] = c < 0 ? 0 : near(c) + 1 }); return out }
  const err = new Float32Array((px.length + width + 1) * 3)
  px.forEach((c, i) => {
    if (c < 0) return
    const want = chan(c).map((v, k) => Math.max(0, Math.min(31, v + err[i * 3 + k]!)))
    const j = near(Math.round(want[0]!) | (Math.round(want[1]!) << 5) | (Math.round(want[2]!) << 10))
    out[i] = j + 1
    const got = chan(pal[j]!), x = i % width
    for (let k = 0; k < 3; k++) {
      const e = want[k]! - got[k]!
      if (x + 1 < width) err[(i + 1) * 3 + k]! += (e * 7) / 16
      if (x > 0) err[(i + width - 1) * 3 + k]! += (e * 3) / 16
      err[(i + width) * 3 + k]! += (e * 5) / 16
      if (x + 1 < width) err[(i + width + 1) * 3 + k]! += e / 16
    }
  })
  return out
}

/** Deduplicates tiles, optionally also against flipped copies. */
export class TileSet {
  tiles: Uint8Array[] = []
  private map = new Map<string, number>()
  private flips: boolean
  constructor(flips: boolean) { this.flips = flips }
  add(t: Uint8Array): { index: number; flip: number } {
    const variants = this.flips ? [0, 1, 2, 3] : [0]
    for (const f of variants) {
      const i = this.map.get(flipTile(t, f).join())
      if (i !== undefined) return { index: i, flip: f }
    }
    this.map.set(t.join(), this.tiles.length)
    this.tiles.push(t)
    return { index: this.tiles.length - 1, flip: 0 }
  }
}
function flipTile(t: Uint8Array, f: number): Uint8Array {
  if (!f) return t
  return t.map((_, i) => t[(f & 2 ? 7 - (i >> 3) : i >> 3) * 8 + (f & 1 ? 7 - (i & 7) : i & 7)]!)
}
export function pack4bpp(t: Uint8Array): Uint8Array {
  const o = new Uint8Array(32)
  for (let i = 0; i < 32; i++) o[i] = t[i * 2]! | (t[i * 2 + 1]! << 4)
  return o
}
export function tileAt<T extends Uint8Array | Int32Array>(src: T, width: number, tx: number, ty: number): T {
  const o = new (src.constructor as { new (n: number): T })(64)
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) o[y * 8 + x] = src[(ty * 8 + y) * width + tx * 8 + x]!
  return o
}
const concat = (parts: Uint8Array[]) => {
  const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0
  for (const p of parts) { o.set(p, i); i += p.length }
  return o
}

/** The colours `keep` stay exactly as they are, in entries of their own, so that they can be cycled. */
export interface ConvertedPicture { palette: number[]; tiles: Uint8Array; nTiles: number; map: number[]; preview: Pixels }
export function convertPicture(img: Rgba, colors: number, dither: boolean, keep: number[] = [], only?: number[]): ConvertedPicture {
  const px = toPixels(cover(img, 240, 160), false)
  const there = new Set(px), kept = [...new Set(keep)].filter((c) => there.has(c)), other = kept.length ? px.map((c) => (kept.includes(c) ? -1 : c)) : px
  const room = Math.max(2, Math.min(239, colors) - kept.length), rest = only ? choosePalette(other, room, only, dither) : buildPalette(other, room), pal = [...rest, ...kept]
  const idx = mapToPalette(other, 240, rest, dither)
  if (kept.length) px.forEach((c, i) => { const k = kept.indexOf(c); if (k >= 0) idx[i] = rest.length + k + 1 })
  const set = new TileSet(true), map: number[] = []
  for (let ty = 0; ty < 20; ty++) for (let tx = 0; tx < 30; tx++) {
    const { index, flip } = set.add(tileAt(idx, 240, tx, ty))
    map.push(index | (flip << 10))
  }
  return { palette: [0, ...pal], tiles: concat(set.tiles), nTiles: set.tiles.length, map, preview: Int32Array.from(idx, (i) => pal[i - 1]!) }
}

export interface Piece { x: number; y: number; tile: number; shape: number; size: number }
export interface ConvertedSprite { width: number; height: number; palette: number[]; tiles: Uint8Array; nTiles: number; pieces: Piece[]; preview: Pixels }
/** Cuts pictures of the same size, as palette entries, into the same hardware objects. `tiles` has a list for each picture. */
export function cutSprite(pictures: Uint8Array[], w: number, h: number): { pieces: Piece[]; tiles: Uint8Array[][] } {
  const tw = w / 8, th = h / 8
  const used = (tx: number, ty: number) => tx < tw && ty < th && pictures.some((idx) => tileAt(idx, w, tx, ty).some((v) => v))
  // Quadtree of square objects; an empty quadrant costs nothing. Splitting pays
  // only when it saves more tiles than the extra objects are worth.
  type Block = { cost: number; list: [number, number, number][] }
  const cut = (tx: number, ty: number, n: number): Block => {
    let any = false
    for (let y = 0; y < n && !any; y++) for (let x = 0; x < n && !any; x++) any = used(tx + x, ty + y)
    if (!any) return { cost: 0, list: [] }
    const whole: Block = { cost: n * n + 3, list: [[tx, ty, n]] }
    if (n === 1) return whole
    const q = n / 2, kids = [cut(tx, ty, q), cut(tx + q, ty, q), cut(tx, ty + q, q), cut(tx + q, ty + q, q)]
    const cost = kids.reduce((s, k) => s + k.cost, 0)
    return cost < whole.cost ? { cost, list: kids.flatMap((k) => k.list) } : whole
  }
  const pieces: Piece[] = [], tiles: Uint8Array[][] = pictures.map(() => []), blank = new Uint8Array(64)
  for (let ty = 0; ty < th; ty += 8) for (let tx = 0; tx < tw; tx += 8) for (const [bx, by, n] of cut(tx, ty, 8).list) {
    pieces.push({ x: bx * 8, y: by * 8, tile: tiles[0]!.length, shape: 0, size: Math.log2(n) })
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++)
      pictures.forEach((idx, i) => tiles[i]!.push(bx + x < tw && by + y < th ? tileAt(idx, w, bx + x, by + y) : blank))
  }
  return { pieces, tiles }
}
export function convertSprite(img: Rgba, dither: boolean, only?: number[]): ConvertedSprite {
  const w = Math.ceil(img.width / 8) * 8, h = Math.ceil(img.height / 8) * 8
  const padded = new Int32Array(w * h).fill(-1), src = toPixels(img, true)
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) padded[y * w + x] = src[y * img.width + x]!
  const pal = only ? choosePalette(padded, 15, only, dither) : buildPalette(padded, 15), idx = mapToPalette(padded, w, pal, dither)
  const { pieces, tiles } = cutSprite([idx], w, h)
  return { width: w, height: h, palette: [0, ...pal], tiles: concat(tiles[0]!.map(pack4bpp)), nTiles: tiles[0]!.length, pieces, preview: Int32Array.from(idx, (i) => (i ? pal[i - 1]! : -1)) }
}

const OBJ_SHAPES: Record<string, [number, number]> = {
  '8x8': [0, 0], '16x16': [0, 1], '32x32': [0, 2], '16x8': [1, 0], '32x8': [1, 1], '32x16': [1, 2],
  '8x16': [2, 0], '8x32': [2, 1], '16x32': [2, 2],
}
export const SHEET_SIZES = Object.keys(OBJ_SHAPES)
export interface ConvertedSheet { width: number; height: number; frames: number; directions: number; shape: number; size: number; tilesPerFrame: number; palette: number[]; tiles: Uint8Array; preview: Pixels }
export function convertSheet(img: Rgba, fw: number, fh: number, only?: number[]): ConvertedSheet {
  const os = OBJ_SHAPES[`${fw}x${fh}`]
  if (!os) throw new Error(`Frame size ${fw}x${fh} is not a hardware object size. Use one of: ${SHEET_SIZES.join(', ')}.`)
  const frames = Math.floor(img.width / fw), rows = Math.floor(img.height / fh)
  if (!frames || !rows) throw new Error(`Image ${img.width}x${img.height} is smaller than one ${fw}x${fh} frame.`)
  const directions = rows >= 4 ? 4 : 1
  const px = toPixels(img, true), pal = only ? choosePalette(px, 15, only) : buildPalette(px, 15), idx = mapToPalette(px, img.width, pal, false)
  const tiles: Uint8Array[] = []
  for (let d = 0; d < directions; d++) for (let f = 0; f < frames; f++)
    for (let y = 0; y < fh / 8; y++) for (let x = 0; x < fw / 8; x++) {
      const t = new Uint8Array(64)
      for (let i = 0; i < 64; i++) t[i] = idx[(d * fh + y * 8 + (i >> 3)) * img.width + f * fw + x * 8 + (i & 7)]!
      tiles.push(pack4bpp(t))
    }
  return { width: fw, height: fh, frames, directions, shape: os[0], size: os[1], tilesPerFrame: (fw * fh) / 64, palette: [0, ...pal], tiles: concat(tiles), preview: Int32Array.from(idx, (i) => (i ? pal[i - 1]! : -1)) }
}

/** Tiles that change at the same time: `count` tiles from `first` on, whose pictures follow each other in `data`. */
export interface TileGroup { first: number; count: number; steps: number; frames: number; data: Uint8Array }
export interface ConvertedTiles { palettes: number[][]; tiles: Uint8Array; nTiles: number; meta: number[][]; reducedTo: number | null; moving: TileGroup[] }
/** Converts the used 16x16 blocks of a tileset. Block 0 of the result is empty.
 *  Each 8x8 tile picks one of 15 banks of 15 colours; if the art needs more, the
 *  whole set is reduced step by step and `reducedTo` reports it. Animated blocks get tiles
 *  of their own, because those are overwritten while the map is shown. */
export function convertTileset(img: Rgba, blocks: number[], animations: BlockAnimation[] = []): ConvertedTiles {
  const cols = Math.floor(img.width / 16)
  const source = toPixels(img, true), runs = new Map(animations.map((a) => [a.blocks[0]!, a]))
  for (const limit of [Infinity, 160, 96, 64, 48, 32, 24, 15]) {
    let px = source
    if (limit !== Infinity) {
      const p = buildPalette(source, limit)
      const m = mapToPalette(source, img.width, p, false)
      px = Int32Array.from(m, (i) => (i ? p[i - 1]! : -1))
    }
    const quads: { pictures: Pixels[]; frames: number }[] = []
    for (const b of blocks) for (let q = 0; q < 4; q++) {
      const run = runs.get(b), pictures = (run?.blocks ?? [b]).map((k) => tileAt(px, img.width, (k % cols) * 2 + (q & 1), Math.floor(k / cols) * 2 + (q >> 1)))
      const still = pictures.every((t) => t.every((c, i) => c === pictures[0]![i]))
      quads.push({ pictures: still ? [pictures[0]!] : pictures, frames: run?.frames ?? 0 })
    }
    const sets = quads.map(({ pictures }) => { // all pictures of a tile share its bank
      const u = [...new Set(pictures.flatMap((t) => [...t]))].filter((c) => c >= 0)
      return u.length <= 15 ? u : buildPalette(Int32Array.from(pictures.flatMap((t) => [...t])), 15)
    })
    const order = sets.map((_, i) => i).sort((a, b) => sets[b]!.length - sets[a]!.length || a - b)
    const banks: Set<number>[] = [], bankOf: number[] = []
    let ok = true
    for (const i of order) {
      const s = sets[i]!
      let best = -1, score = Infinity
      banks.forEach((b, k) => {
        const extra = s.filter((c) => !b.has(c)).length
        if (b.size + extra <= 15 && extra < score) { score = extra; best = k }
      })
      if (best < 0) {
        if (banks.length === 15) { ok = false; break }
        banks.push(new Set()); best = banks.length - 1
      }
      s.forEach((c) => banks[best]!.add(c))
      bankOf[i] = best
    }
    if (!ok) continue
    const palettes = banks.map((b) => [...b].sort((x, y) => x - y))
    const set = new TileSet(true)
    set.add(new Uint8Array(64))
    const groups = new Map<string, { steps: number; frames: number; at: Map<string, number>; tiles: Uint8Array[][] }>(), later: [number, string, number][] = []
    const entries = quads.map(({ pictures, frames }, i) => {
      const bank = bankOf[i]!, drawn = pictures.map((t) => mapToPalette(t, 8, palettes[bank]!, false))
      if (drawn.length === 1) { const { index, flip } = set.add(drawn[0]!); return index | (flip << 10) | (bank << 12) }
      const timing = `${drawn.length}/${frames}`, key = drawn.map((t) => t.join()).join(';')
      let g = groups.get(timing); if (!g) { g = { steps: drawn.length, frames, at: new Map(), tiles: [] }; groups.set(timing, g) }
      let n = g.at.get(key); if (n === undefined) { n = g.tiles.length; g.at.set(key, n); g.tiles.push(drawn) }
      later.push([i, timing, n]); return bank << 12
    })
    const all = [...set.tiles], first = new Map<string, number>()
    const moving = [...groups].map(([timing, g]): TileGroup => {
      const from = all.length; first.set(timing, from); all.push(...g.tiles.map((t) => t[0]!))
      return { first: from, count: g.tiles.length, steps: g.steps, frames: g.frames, data: concat(Array.from({ length: g.steps }, (_, s) => g.tiles.map((t) => pack4bpp(t[s]!))).flat()) }
    })
    for (const [i, timing, n] of later) entries[i]! |= first.get(timing)! + n
    const meta = [[0, 0, 0, 0], ...blocks.map((_, i) => entries.slice(i * 4, i * 4 + 4))]
    return { palettes: palettes.map((p) => [0, ...p]), tiles: concat(all.map(pack4bpp)), nTiles: all.length, meta, reducedTo: limit === Infinity ? null : limit, moving }
  }
  throw new Error('Tileset cannot be reduced to the hardware palette limits')
}

export function pixelsToRgba(px: Pixels, width: number): Rgba {
  const data = new Uint8Array(px.length * 4)
  px.forEach((c, i) => {
    if (c < 0) return
    const [r, g, b] = chan(c)
    data.set([(r << 3) | (r >> 2), (g << 3) | (g >> 2), (b << 3) | (b >> 2), 255], i * 4)
  })
  return { width, height: px.length / width, data }
}
