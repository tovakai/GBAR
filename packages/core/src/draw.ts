/** Tiny raster toolkit for original placeholder art. */
import type { Rgba } from './image.ts'
export class Canvas implements Rgba {
  data: Uint8Array
  width: number; height: number
  private ox = 0; private oy = 0; private cw: number; private ch: number
  constructor(width: number, height: number) { this.width = width; this.height = height; this.cw = width; this.ch = height; this.data = new Uint8Array(width * height * 4) }
  /** Restricts drawing to a cell with its own origin. */
  cell(x: number, y: number, w: number, h: number, draw: () => void) { [this.ox, this.oy, this.cw, this.ch] = [x, y, w, h]; draw(); [this.ox, this.oy, this.cw, this.ch] = [0, 0, this.width, this.height] }
  px(x: number, y: number, c: string) {
    x = Math.floor(x); y = Math.floor(y)
    if (x < 0 || y < 0 || x >= this.cw || y >= this.ch) return
    const n = parseInt(c.slice(1), 16), o = ((y + this.oy) * this.width + x + this.ox) * 4
    this.data.set([n >> 16, (n >> 8) & 255, n & 255, 255], o)
  }
  clear(x: number, y: number) { this.data[((y + this.oy) * this.width + x + this.ox) * 4 + 3] = 0 }
  rect(x: number, y: number, w: number, h: number, c: string) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, c) }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: string, keep: (x: number, y: number) => boolean = () => true) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++)
      if (((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1 && keep(x, y)) this.px(x, y, c)
  }
  poly(pts: [number, number][], c: string) {
    const ys = pts.map((p) => p[1])
    for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
      const xs: number[] = []
      pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]!; if (a[1] <= y + 0.5 !== b[1] <= y + 0.5) xs.push(a[0] + ((y + 0.5 - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) })
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.round(xs[i]!); x < Math.round(xs[i + 1]!); x++) this.px(x, y, c)
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, c: string) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let i = 0; i <= n; i++) this.px(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), c)
  }
  vgrad(x: number, y: number, w: number, h: number, a: string, b: string) { for (let j = 0; j < h; j++) this.rect(x, y + j, w, 1, mix(a, b, j / Math.max(1, h - 1))) }
}
export function mix(a: string, b: string, t: number): string {
  const p = (s: string, k: number) => parseInt(s.slice(1 + k * 2, 3 + k * 2), 16)
  return '#' + [0, 1, 2].map((k) => Math.round(p(a, k) + (p(b, k) - p(a, k)) * Math.max(0, Math.min(1, t))).toString(16).padStart(2, '0')).join('')
}
export function rng(seed: number) { return () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff } }

/** Colours and hair of a figure. */
export interface Look { hair: string; hairDark: string; skin: string; top: string; topDark: string; legs: string; long: boolean; cap?: string }
/** Walking sheet, 48×128: three steps in four directions. */
export function sheet(l: Look): Canvas {
  const c = new Canvas(48, 128), K = '#141018'
  for (let d = 0; d < 4; d++) for (let f = 0; f < 3; f++) c.cell(f * 16, d * 32, 16, 32, () => {
    const bob = f ? 1 : 0, y = 9 + bob, side = d === 1 || d === 2
    const la = f === 1 ? -2 : 0, lb = f === 2 ? -2 : 0
    c.rect(side && f ? 3 : 4, 31, side && f ? 10 : 8, 1, '#181420') // on the ground, so that nobody floats
    if (side) { // a stride: one leg ahead, one behind with the heel up, changing places
      const ahead = d === 1 ? -1 : 1, leg = (way: number, color: string, up: number) => { for (let k = 0; k < 6 - up; k++) c.rect(7 + Math.round((way * (k + 1)) / 2), 24 + k, 3, 1, color); c.rect(7 + way * 3 + (way ? (ahead < 0 ? -1 : 0) : 0), 30 - up, way ? 4 : 3, 1, K) }
      const far = mix(l.legs, '#000000', 0.35)
      if (!f) { c.rect(6, 24, 3, 6, far); c.rect(8, 24, 3, 6, l.legs); c.rect(6, 30, 3, 1, K); c.rect(8, 30, 3, 1, K) } else { leg(f === 1 ? -ahead : ahead, far, f === 1 ? 1 : 0); leg(f === 1 ? ahead : -ahead, l.legs, f === 1 ? 0 : 1) }
    }
    else { c.rect(5, 24, 3, 6 + la, l.legs); c.rect(8, 24, 3, 6 + lb, l.legs); c.rect(5, 30 + la, 3, 1, K); c.rect(8, 30 + lb, 3, 1, K) }
    c.rect(4, y + 9, 8, 8, l.top); c.rect(4, y + 15, 8, 2, l.topDark); c.rect(3, y + 10, 1, 5, l.topDark); c.rect(12, y + 10, 1, 5, l.topDark); c.px(3, y + 15, l.skin); c.px(12, y + 15, l.skin)
    c.ellipse(8, y + 4.5, 5, 5, l.hair)
    if (l.long) c.rect(3, y + 4, 10, 7, l.hair)
    if (d === 0) { c.rect(4, y + 4, 8, 5, l.skin); c.rect(4, y + 3, 3, 2, l.hair); c.rect(10, y + 3, 2, 2, l.hair); c.rect(5, y + 6, 1, 2, K); c.rect(10, y + 6, 1, 2, K) }
    if (d === 3) { c.rect(5, y + 2, 6, 1, l.hairDark); c.rect(4, y + 7, 8, 1, l.hairDark) }
    if (d === 1) { c.rect(3, y + 4, 6, 5, l.skin); c.rect(3, y + 3, 6, 1, l.hair); c.rect(5, y + 6, 1, 2, K) }
    if (d === 2) { c.rect(7, y + 4, 6, 5, l.skin); c.rect(7, y + 3, 6, 1, l.hair); c.rect(10, y + 6, 1, 2, K) }
    if (l.cap) { c.rect(3, y, 10, 3, l.cap); c.rect(d === 1 ? 1 : d === 2 ? 5 : 3, y + 3, 10, 1, K) }
  })
  return c
}

/** Patches that `bust` can blink and talk with, and where they go. Closed eyes come half closed first. */
export const FACE_PLACES = { eyes: [26, 41], mouth: [34, 57] } as const
export function bustFace(l: Look): { lids: [Canvas, Canvas]; mouths: [Canvas, Canvas] } {
  const K = '#181018', fold = mix(l.skin, '#904050', 0.3)
  const lid = (shut: boolean) => { const c = new Canvas(29, 11); for (const x of [5, 23]) { c.rect(x - 5, 0, 11, shut ? 11 : 6, l.skin); c.rect(x - 4, shut ? 7 : 5, 9, 1, K); if (shut) c.rect(x - 3, 8, 7, 1, fold) } return c }
  const mouth = (wide: boolean) => { const c = new Canvas(14, 8); c.rect(0, 0, 14, 8, l.skin); if (wide) { c.rect(4, 2, 6, 5, '#803038'); c.rect(5, 3, 4, 3, K) } else { c.rect(4, 3, 6, 3, '#803038'); c.rect(5, 4, 4, 1, K) } return c }
  return { lids: [lid(false), lid(true)], mouths: [mouth(false), mouth(true)] }
}

/** Standing figure for conversations, 80×120. */
export function bust(l: Look & { eye: string }, mood: 'neutral' | 'worried' | 'smile'): Canvas {
  const c = new Canvas(80, 120), K = '#181018', shade = mix(l.skin, '#904050', 0.3)
  if (l.long) { c.ellipse(40, 38, 26, 30, l.hairDark); c.rect(15, 38, 50, 38, l.hairDark) }
  c.poly([[8, 120], [12, 88], [28, 76], [52, 76], [68, 88], [72, 120]], K)
  c.poly([[10, 120], [14, 89], [29, 78], [51, 78], [66, 89], [70, 120]], l.top)
  c.poly([[10, 120], [14, 89], [22, 84], [20, 120]], l.topDark); c.poly([[60, 120], [58, 84], [66, 89], [70, 120]], l.topDark)
  c.rect(34, 64, 12, 14, shade); c.poly([[30, 77], [40, 90], [50, 77]], l.skin)
  c.line(30, 77, 40, 90, l.topDark); c.line(50, 77, 40, 90, l.topDark)
  c.ellipse(40, 44, 20, 24, K); c.ellipse(40, 44, 19, 23, l.skin)
  c.ellipse(30, 55, 4, 2, mix(l.skin, '#e06060', 0.35)); c.ellipse(50, 55, 4, 2, mix(l.skin, '#e06060', 0.35))
  for (const [x, s] of [[31, -1], [49, 1]] as const) {
    if (mood === 'smile') { c.line(x - 4, 47, x, 44, K); c.line(x, 44, x + 4, 47, K); c.line(x - 4, 48, x, 45, K); c.line(x, 45, x + 4, 48, K) }
    else { const h = mood === 'worried' ? 4.5 : 4; c.ellipse(x, 47, 4.5, h, '#f8f8f8'); c.ellipse(x, 47, 2.5, h - 0.5, l.eye); c.rect(x - 1, 46, 2, 3, K); c.px(x + 1, 45, '#f8f8f8'); c.rect(x - 4, 42, 9, 2, K) }
    const by = 37
    if (mood === 'worried') c.line(x + s * 5, by + 1, x - s * 4, by - 3, l.hairDark)
    else c.line(x - 4, by, x + 4, by, l.hairDark)
  }
  c.px(40, 53, shade); c.px(41, 54, shade); c.px(40, 54, shade)
  if (mood === 'neutral') c.rect(37, 60, 7, 1, '#803038')
  if (mood === 'worried') { c.rect(38, 60, 5, 3, '#803038'); c.rect(39, 61, 3, 1, K) }
  if (mood === 'smile') { c.line(35, 58, 38, 61, '#803038'); c.rect(38, 61, 5, 1, '#803038'); c.line(43, 61, 46, 58, '#803038') }
  c.ellipse(40, 30, 22, 17, l.hair, (_, y) => y < 34)
  c.poly([[18, 30], [18, 48], [24, 40], [30, 32], [38, 30], [52, 32], [58, 42], [62, 48], [62, 30]], l.hair)
  if (l.long) { c.rect(16, 34, 5, 40, l.hair); c.rect(59, 34, 5, 40, l.hair); c.line(18, 36, 18, 72, l.hairDark); c.line(61, 36, 61, 72, l.hairDark) }
  c.line(28, 18, 40, 15, mix(l.hair, '#ffffff', 0.35)); c.line(27, 20, 38, 17, mix(l.hair, '#ffffff', 0.35))
  if (l.cap) { c.poly([[17, 28], [20, 10], [60, 10], [63, 28]], l.cap); c.rect(15, 26, 50, 4, K); c.rect(36, 16, 8, 6, '#e8c050'); c.rect(18, 24, 44, 2, mix(l.cap, '#000000', 0.4)) }
  return c
}
