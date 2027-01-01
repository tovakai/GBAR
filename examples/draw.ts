/** Tiny raster toolkit used to draw the demo's original placeholder art. */
import type { Rgba } from '../packages/core/src/image.ts'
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
