/** Reads song files (.rvsong): samples and what each voice does over time, written by
 *  composing tools that play the song themselves. Format: PROJECT_FORMAT.md, "Song files". */
import type { Pcm, Performance, VoiceTick } from './tracker.ts'

const START = 1, OFFSET = 2, RATE = 4, VOLUME = 8, STOP = 16

export const isSongFile = (b: Uint8Array) => String.fromCharCode(...b.subarray(0, 4)) === 'RVSG'
export function readSongFile(b: Uint8Array): Performance {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), bad = (why: string): never => { throw new Error(`the song file is damaged: ${why}`) }
  let at = 4
  const take = (n: number) => { if (at + n > b.length) bad('it ends too early'); return (at += n) - n }
  const u8 = () => v.getUint8(take(1)), u16 = () => v.getUint16(take(2), true), u32 = () => v.getUint32(take(4), true)
  if (u16() !== 1) throw new Error('this song file was made for a newer version of Reverie')
  const voices = u16(), count = u16(), name = u16(), length = u32(), loop = u32()
  if (!voices || voices > 31) bad('it has no voices or too many')
  if (loop !== 0xffffffff && loop >= length) bad('it goes on after its end')
  take(name)
  const samples: Pcm[] = []
  for (let i = 0; i < count; i++) {
    const n = u32(), from = u32(), o = take(n)
    if (!n || (from !== 0xffffffff && from >= n)) bad(`sample ${i} is empty or repeats after its end`)
    samples.push({ data: Float32Array.from(new Int8Array(b.buffer, b.byteOffset + o, n), (x) => x / 127), loop: from === 0xffffffff ? -1 : from })
  }
  const ticks: Performance['ticks'] = [], now = Array.from({ length: voices }, (): VoiceTick => ({ start: -1, offset: 0, sample: 0, rate: 1, left: 0, right: 0, on: false }))
  let seconds = 0
  for (let t = 0; t < length; t++) {
    const mask = u32()
    if (mask & 0x80000000) seconds = u32() / 1e9
    if (!seconds) bad('a step has no length')
    now.forEach((n, i) => {
      n.start = -1; n.offset = 0
      if (!(mask >>> i & 1)) return
      const f = u8()
      if (f & STOP) n.on = false
      if (f & START) { n.start = n.sample = u16(); n.on = true; if (n.sample >= count) bad(`sample ${n.sample} is missing`) }
      if (f & OFFSET) { n.offset = u32(); if (n.offset >= samples[n.sample]!.data.length) bad(`a note starts after the end of sample ${n.sample}`) }
      if (f & RATE) { n.rate = v.getFloat32(take(4), true); if (!(n.rate > 0 && n.rate < 1e7)) bad('a note has no pitch') }
      if (f & VOLUME) { n.left = u16() / 65535; n.right = u16() / 65535 }
    })
    ticks.push({ seconds, voices: now.map((n) => ({ ...n })) })
  }
  return { voices, samples, ticks, loop: loop === 0xffffffff ? -1 : loop, end: length, notes: [] }
}
