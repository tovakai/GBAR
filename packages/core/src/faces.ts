/** Expressions drawn in layers: a picture with smaller ones on top, some of which blink or talk. */
import { buildPalette, choosePalette, mapToPalette, pack4bpp, toPixels, cutSprite, type ConvertedSprite, type Pixels, type Rgba } from './image.ts'
import type { ExpressionLayer } from './model.ts'

/** Pictures a moving layer has besides its first; and how many copies a change of the eyes or the mouth takes at most;
 *  three times `runs` and the animated tiles must fit into the runtime's queue. */
export const FACE = { others: 4, runs: 8 }
/** What a layer shows, `null` for nothing. The first picture is the one at rest. */
export interface DrawnLayer { x: number; y: number; moves: ExpressionLayer['moves']; pictures: (Rgba | null)[] }

/** How many different looks the eyes and the mouth have. */
export const looks = (layers: DrawnLayer[]) => ({ eyes: Math.max(1, ...layers.filter((l) => l.moves === 'blinks').map((l) => l.pictures.length)), mouth: Math.max(1, ...layers.filter((l) => l.moves === 'talks').map((l) => l.pictures.length)) })

/** The picture with the eyes and the mouth at the given steps. Layers never reach beyond the picture below. */
export function drawFace(body: Rgba, layers: DrawnLayer[], eyes = 0, mouth = 0): Rgba {
  const out: Rgba = { width: body.width, height: body.height, data: Uint8Array.from(body.data) }
  for (const l of layers) {
    const at = l.moves === 'blinks' ? eyes : l.moves === 'talks' ? mouth : 0, p = l.pictures[Math.min(at, l.pictures.length - 1)]
    if (!p) continue
    for (let y = Math.max(0, -l.y); y < p.height && y + l.y < body.height; y++) for (let x = Math.max(0, -l.x); x < p.width && x + l.x < body.width; x++) {
      const from = (y * p.width + x) * 4; if (p.data[from + 3]! >= 128) out.data.set(p.data.subarray(from, from + 4), ((y + l.y) * body.width + x + l.x) * 4)
    }
  }
  return out
}

/** Tiles that depend on the eyes (0), the mouth (1) or both (2): for every look, the tiles of all runs one after another. */
export interface FacePart { by: 0 | 1 | 2; runs: [first: number, count: number][]; tiles: number; data: Uint8Array }
export interface ConvertedFace extends ConvertedSprite { eyes: number; mouth: number; parts: FacePart[] }

export function convertFace(body: Rgba, layers: DrawnLayer[], dither: boolean, shared = false): ConvertedFace {
  const n = looks(layers), w = Math.ceil(body.width / 8) * 8, h = Math.ceil(body.height / 8) * 8
  const pixels = (e: number, m: number): Pixels => {
    const src = toPixels(drawFace(body, layers, e, m), true), out = new Int32Array(w * h).fill(-1)
    for (let y = 0; y < body.height; y++) out.set(src.subarray(y * body.width, (y + 1) * body.width), y * w)
    return out
  }
  const views = Array.from({ length: n.eyes * n.mouth }, (_, i) => pixels(Math.floor(i / n.mouth), i % n.mouth)), rest = views[0]!
  // Pixels at rest once, and those that change as often as they do.
  const seen = [...rest]; for (const v of views.slice(1)) for (let i = 0; i < v.length; i++) if (v[i] !== rest[i]) seen.push(v[i]!)
  // Colours of a shared palette are not mixed, some are left out instead.
  const px = Int32Array.from(seen), there = shared ? [...new Set(seen)].filter((c) => c >= 0) : [], pal = shared && there.length <= 256 ? choosePalette(px, 15, there) : buildPalette(px, 15), first = mapToPalette(rest, w, pal, dither)
  // Dithering must not make the rest of the picture tremble.
  const drawn = views.map((v, k) => { if (!k) return first; const m = mapToPalette(v, w, pal, dither); return m.map((c, i) => (v[i] === rest[i] ? first[i]! : c)) })
  const { pieces, tiles } = cutSprite(drawn, w, h)
  const packed = tiles.map((l) => l.map(pack4bpp)), same = (a: Uint8Array, b: Uint8Array) => a.every((v, i) => v === b[i]), sort: number[][] = [[], [], []]
  tiles[0]!.forEach((_, t) => {
    let eyes = false, mouth = false
    for (let e = 0; e < n.eyes; e++) for (let m = 0; m < n.mouth; m++) { const at = packed[e * n.mouth + m]![t]!; eyes ||= !same(at, packed[m]![t]!); mouth ||= !same(at, packed[e * n.mouth]![t]!) }
    if (eyes || mouth) sort[eyes && mouth ? 2 : mouth ? 1 : 0]!.push(t)
  })
  const join = (l: Uint8Array[]) => { const o = new Uint8Array(l.length * 32); l.forEach((t, i) => o.set(t, i * 32)); return o }
  const runsOf = (list: number[]) => { // near ones are joined until there are few enough
    for (let gap = 0; ; gap++) { const runs: [number, number][] = []; for (const t of list) { const r = runs.at(-1); if (r && t <= r[0] + r[1] + gap) r[1] = t - r[0] + 1; else runs.push([t, 1]) } if (runs.length <= FACE.runs) return runs }
  }
  let parts = sort.flatMap((list, by): FacePart[] => (list.length ? [{ by: by as 0 | 1 | 2, runs: runsOf(list), tiles: 0, data: new Uint8Array() }] : []))
  // A run may take in tiles in between. If another part changes those, everything is copied together instead.
  if (parts.some((p) => p.runs.some(([a, c]) => sort.some((l, by) => by !== p.by && l.some((t) => t >= a && t < a + c))))) parts = [{ by: 2, runs: runsOf(sort.flat().sort((a, b) => a - b)), tiles: 0, data: new Uint8Array() }]
  for (const p of parts) {
    const list = p.runs.flatMap(([a, c]) => Array.from({ length: c }, (_, i) => a + i)); p.tiles = list.length
    const views = p.by === 0 ? Array.from({ length: n.eyes }, (_, e) => e * n.mouth) : p.by === 1 ? Array.from({ length: n.mouth }, (_, m) => m) : packed.map((_, i) => i)
    p.data = join(views.flatMap((v) => list.map((t) => packed[v]![t]!)))
  }
  return { width: w, height: h, palette: [0, ...pal], tiles: join(packed[0]!), nTiles: packed[0]!.length, pieces, preview: Int32Array.from(first, (i) => (i ? pal[i - 1]! : -1)), ...n, parts }
}
