/** Compression for data the runtime unpacks a piece in each frame, see `unpack_run` in video.c. As in LZ4: a byte with the
 *  number of plain bytes (upper half) and the length of a repetition less 4 (lower half), each continued in further bytes
 *  while 15 or 255; the plain bytes; the distance back as u16. The data ends as soon as all of it is there. */
const MIN = 4, FAR = 65535, TRIES = 48, LONGEST = 1024

export function squeeze(src: Uint8Array): Uint8Array {
  const n = src.length, before = new Int32Array(n).fill(-1), last = new Map<number, number>()
  for (let i = 0; i + 3 < n; i++) { const h = src[i]! | src[i + 1]! << 8 | src[i + 2]! << 16 | src[i + 3]! << 24; before[i] = last.get(h) ?? -1; last.set(h, i) }
  // From the end: the cheapest way to write the rest, either one plain byte or a repetition.
  const cost = new Float64Array(n + 1), take = new Uint16Array(n), back = new Uint16Array(n)
  for (let i = n - 1; i >= 0; i--) {
    cost[i] = cost[i + 1]! + 1.01
    let longest = MIN - 1
    for (let j = before[i]!, t = 0; j >= 0 && i - j <= FAR && t < TRIES && longest < LONGEST; j = before[j]!, t++) {
      let l = 0; while (l < LONGEST && i + l < n && src[j + l] === src[i + l]) l++
      for (let k = longest + 1; k <= l; k++) { const c = cost[i + k]! + 3 + (k >= MIN + 15 ? 1 + Math.floor((k - MIN - 15) / 255) : 0); if (c < cost[i]!) { cost[i] = c; take[i] = k; back[i] = i - j } }
      if (l > longest) longest = l
    }
  }
  const out: number[] = [], more = (v: number) => { if (v < 15) return; for (v -= 15; v >= 255; v -= 255) out.push(255); out.push(v) }
  for (let i = 0; i < n;) {
    const from = i; while (i < n && !take[i]) i++
    const plain = i - from, l = i < n ? take[i]! : MIN
    out.push(Math.min(15, plain) << 4 | Math.min(15, l - MIN)); more(plain); for (let k = from; k < i; k++) out.push(src[k]!)
    if (i >= n) break
    out.push(back[i]! & 255, back[i]! >> 8); more(l - MIN); i += l
  }
  return Uint8Array.from(out)
}
/** The opposite, for tests and tools; `size` is how much was squeezed. */
export function unsqueeze(data: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size); let i = 0, o = 0
  const more = (v: number) => { if (v === 15) for (let b = 255; b === 255;) { b = data[i++]!; v += b } return v }
  while (o < size) {
    const t = data[i++]!, plain = more(t >> 4); out.set(data.subarray(i, i + plain), o); i += plain; o += plain
    if (o >= size) break
    const back = data[i]! | data[i + 1]! << 8; i += 2
    for (let l = more(t & 15) + MIN; l; l--, o++) out[o] = out[o - back]!
  }
  return out
}
