/** Built-in proportional font, drawn for this project. Each glyph lists its
 *  rows top to bottom starting at row 2 of an 11-row cell (rows 0-1 hold accents,
 *  caps fill rows 2-8, descenders reach row 10). A trailing blank column is implied. */
export const FONT_HEIGHT = 11
export const LINE_HEIGHT = 12

const ASCII = String.raw`
! #/#/#/#/#/./#
" #.#/#.#
# ....../.#.#./#####/.#.#./#####/.#.#.
$ ..#../.####/#.#../.###./..#.#/####./..#..
% ##..#/##.#./...#./..#../.#.../.#.##/#..##
& .##../#..#./#.#../.#.../#.#.#/#..#./.##.#
' #/#
( .#/#./#./#./#./#./.#
) #./.#/.#/.#/.#/.#/#.
* .../#.#/.#./#.#
+ ...../...../..#../..#../#####/..#../..#..
, ../../../../../.#/.#/#.
- .../.../.../.../###
. ./././././#/#
/ ...#/...#/..#./..#./.#../#.../#...
0 .##./#..#/#..#/#..#/#..#/#..#/.##.
1 .#/##/.#/.#/.#/.#/.#
2 .##./#..#/...#/..#./.#../#.../####
3 .##./#..#/...#/.##./...#/#..#/.##.
4 #..#/#..#/#..#/####/...#/...#/...#
5 ####/#.../###./...#/...#/#..#/.##.
6 .##./#.../###./#..#/#..#/#..#/.##.
7 ####/...#/...#/..#./..#./.#../.#..
8 .##./#..#/#..#/.##./#..#/#..#/.##.
9 .##./#..#/#..#/#..#/.###/...#/.##.
: ././#/#/./#/#
; ../../.#/.#/../.#/.#/#.
< .../..#/.#./#../.#./..#
= .../.../###/.../###
> .../#../.#./..#/.#./#..
? .##./#..#/...#/..#./.#../..../.#..
@ .####./#....#/#.##.#/#.##.#/#.###./#...../.####.
A .##./#..#/#..#/####/#..#/#..#/#..#
B ###./#..#/#..#/###./#..#/#..#/###.
C .##./#..#/#.../#.../#.../#..#/.##.
D ###./#..#/#..#/#..#/#..#/#..#/###.
E ####/#.../#.../###./#.../#.../####
F ####/#.../#.../###./#.../#.../#...
G .##./#..#/#.../#.##/#..#/#..#/.###
H #..#/#..#/#..#/####/#..#/#..#/#..#
I ###/.#./.#./.#./.#./.#./###
J ..##/...#/...#/...#/#..#/#..#/.##.
K #..#/#..#/#.#./##../#.#./#..#/#..#
L #.../#.../#.../#.../#.../#.../####
M #...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#
N #...#/##..#/#.#.#/#..##/#...#/#...#/#...#
O .##./#..#/#..#/#..#/#..#/#..#/.##.
P ###./#..#/#..#/###./#.../#.../#...
Q .##./#..#/#..#/#..#/#..#/#.##/.###
R ###./#..#/#..#/###./#.#./#..#/#..#
S .###/#.../#.../.##./...#/...#/###.
T #####/..#../..#../..#../..#../..#../..#..
U #..#/#..#/#..#/#..#/#..#/#..#/.##.
V #...#/#...#/#...#/.#.#./.#.#./..#../..#..
W #...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#
X #...#/#...#/.#.#./..#../.#.#./#...#/#...#
Y #...#/#...#/.#.#./..#../..#../..#../..#..
Z ####/...#/..#./..#./.#../#.../####
[ ##/#./#./#./#./#./##
\ #.../#.../.#../.#../..#./...#/...#
] ##/.#/.#/.#/.#/.#/##
^ .#./#.#
_ ..../..../..../..../..../..../..../####
${'`'} #./.#
a ..../..../.##./...#/.###/#..#/.###
b #.../#.../###./#..#/#..#/#..#/###.
c .../.../.##/#../#../#../.##
d ...#/...#/.###/#..#/#..#/#..#/.###
e ..../..../.##./#..#/####/#.../.###
f .##/#../###/#../#../#../#..
g ..../..../.###/#..#/#..#/#..#/.###/...#/.##.
h #.../#.../###./#..#/#..#/#..#/#..#
i #/./#/#/#/#/#
j .#/../.#/.#/.#/.#/.#/.#/#.
k #.../#.../#..#/#.#./##../#.#./#..#
l #./#./#./#./#./#./.#
m ...../...../####./#.#.#/#.#.#/#.#.#/#.#.#
n ..../..../###./#..#/#..#/#..#/#..#
o ..../..../.##./#..#/#..#/#..#/.##.
p ..../..../###./#..#/#..#/#..#/###./#.../#...
q ..../..../.###/#..#/#..#/#..#/.###/...#/...#
r .../.../#.#/##./#../#../#..
s .../.../.##/#../.#./..#/##.
t .#./.#./###/.#./.#./.#./.##
u ..../..../#..#/#..#/#..#/#..#/.###
v .../.../#.#/#.#/#.#/#.#/.#.
w ...../...../#.#.#/#.#.#/#.#.#/#.#.#/.#.#.
x .../.../#.#/#.#/.#./#.#/#.#
y ..../..../#..#/#..#/#..#/#..#/.###/...#/.##.
z ..../..../####/..#./.#../#.../####
{ ..#/.#./.#./#../.#./.#./..#
| #/#/#/#/#/#/#
} #../.#./.#./..#/.#./.#./#..
~ ...../...../...../.#..#/#.##.
`

const EXTRA = String.raw`
ı ././#/#/#/#/#
Æ .#####/#.#.../#.#.../#####./#.#.../#.#.../#.####
æ ....../....../.####./..#.##/.#####/#.#.../.#.###
Ø .####/#..##/#..##/#.#.#/##..#/##..#/####.
ø ...../...../.####/#.#.#/#.#.#/##..#/####.
ß .##./#..#/#..#/#.#./#..#/#..#/#.#.
¿ .#../..../.#../#.../#.../#..#/.##.
¡ #/./#/#/#/#/#
« ...../...../.#.#./#.#../.#.#.
» ...../...../#.#../.#.#./#.#..
… ...../...../...../...../...../#.#.#/#.#.#
– ..../..../..../..../####
— ....../....../....../....../######
♥ ...../.#.#./#####/#####/.###./..#..
♪ ..#./..##/..#./..#./###./###.
`

/** char, base glyph, accent rows, first accent row */
const MARKS: [string, string[], number][] = []
const addMarks = (chars: string, bases: string, upper: string[], lower: string[], lowerRow = 1) => {
  ;[...chars].forEach((c, i) => {
    const b = [...bases][i]!, isUp = b === b.toUpperCase() && b !== 'ı'
    MARKS.push([c + b, isUp ? upper : lower, isUp ? 0 : lowerRow])
  })
}
addMarks('ÄÖÜËÏäöüëï', 'AOUEIaoueı', ['#..#'], ['#..#'], 2)
addMarks('ÅåŮů', 'AaUu', ['.##.', '#..#'], ['.#.', '#.#', '.#.'], 0)
addMarks('ÁÉÍÓÚÝáéíóúý', 'AEIOUYaeıouy', ['..#', '.#.'], ['..#', '.#.'])
addMarks('ÀÈÌÒÙàèìòù', 'AEIOUaeıou', ['#..', '.#.'], ['#..', '.#.'])
addMarks('ÂÊÎÔÛâêîôû', 'AEIOUaeıou', ['.#.', '#.#'], ['.#.', '#.#'])
addMarks('ÑÃÕñãõ', 'NAOnao', ['.#.#', '#.#.'], ['.#.#', '#.#.'])

export interface Glyph { width: number; rows: number[] }

function parse(src: string, out: Map<string, Glyph>) {
  for (const l of src.split('\n')) {
    if (!l) continue
    const ch = [...l][0]!
    const rows = l.slice(ch.length + 1).split('/')
    const g: Glyph = { width: Math.max(...rows.map((r) => r.length)) + 1, rows: Array(FONT_HEIGHT).fill(0) }
    rows.forEach((r, y) => [...r].forEach((p, x) => { if (p === '#') g.rows[y + 2]! |= 1 << x }))
    out.set(ch, g)
  }
}

function build(): { chars: string[]; glyphs: Glyph[] } {
  const m = new Map<string, Glyph>()
  parse(ASCII, m); parse(EXTRA, m)
  m.set(' ', { width: 4, rows: Array(FONT_HEIGHT).fill(0) })
  for (const [pair, mark, row] of MARKS) {
    const [c, b] = [...pair] as [string, string]
    const base = m.get(b)!, w = base.width - 1
    let mw = Math.max(...mark.map((r) => r.length)), art = mark
    if (mw > w && mark[0] === '#..#') { art = ['#.#']; mw = 3 }
    const width = Math.max(w, mw), shift = (width - w) >> 1, off = (width - mw) >> 1
    const rows = base.rows.map((r) => r << shift)
    art.forEach((r, y) => [...r].forEach((p, x) => { if (p === '#') rows[row + y]! |= 1 << (x + off) }))
    m.set(c, { width: width + 1, rows })
  }
  // Glyph index = ASCII - 0x20 for the ASCII range; the runtime prints digits this way.
  const chars: string[] = []
  for (let c = 0x20; c < 0x7f; c++) chars.push(String.fromCharCode(c))
  for (const c of m.keys()) if (!chars.includes(c)) chars.push(c)
  const glyphs = chars.map((c) => { const g = m.get(c); if (!g) throw new Error(`font: missing glyph ${c}`); return g })
  if (chars.length > 224) throw new Error('font: too many glyphs')
  return { chars, glyphs }
}

export const FONT = build()
const ALIAS: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u00a0': ' ', '\u3000': ' ', '\u2212': '-', '\t': ' ' }

/** `height` includes descenders; `baseline` is the last row of a capital letter. */
export interface FontData { height: number; lineHeight: number; baseline: number; glyphs: Map<string, Glyph> }
export const BUILTIN: FontData = { height: FONT_HEIGHT, lineHeight: LINE_HEIGHT, baseline: 8, glyphs: new Map(FONT.chars.map((c, i) => [c, FONT.glyphs[i]!])) }
/** Two-byte characters end at 208 + 16 * 255. */
export const FONT_LIMITS = { width: 16, height: 12, glyphs: 4288, short: 208 }

/** The characters one game uses. ASCII always comes first, because the runtime prints numbers
 *  by itself; others get a number when a text first needs them. What the font of the project
 *  lacks is taken from the built-in one. */
export class Face {
  chars: string[] = []; glyphs: Glyph[] = []
  /** Used characters that came from the built-in font. */
  borrowed = new Set<string>()
  data: FontData
  private index = new Map<string, number>()
  constructor(data: FontData = BUILTIN) {
    this.data = data
    for (const c of data === BUILTIN ? FONT.chars : FONT.chars.slice(0, 95)) this.take(c)
  }
  private take(c: string): number | undefined {
    let g = this.data.glyphs.get(c)
    if (!g) {
      const b = BUILTIN.glyphs.get(c); if (!b) return undefined
      const shift = this.data.baseline - BUILTIN.baseline, rows = Array<number>(this.data.height).fill(0); let cut = false
      b.rows.forEach((r, y) => { if (r) { if (y + shift >= 0 && y + shift < rows.length) rows[y + shift] = r; else cut = true } })
      if (cut && c > '~') return undefined
      g = { width: b.width, rows }
    }
    const i = this.glyphs.length; this.chars.push(c); this.glyphs.push(g); this.index.set(c, i); return i
  }
  /** Number of the glyph, or undefined if no font has it. */
  find(ch: string): number | undefined {
    const c = this.data.glyphs.has(ch) ? ch : ALIAS[ch] ?? ch, i = this.index.get(c) ?? this.take(c)
    if (i !== undefined && c !== ' ' && !this.data.glyphs.has(c)) this.borrowed.add(c)
    return i
  }
  width(i: number): number { return this.glyphs[i]!.width }
  /** Room kept for an inserted number when wrapping: "-9999". */
  get numberWidth(): number { return Math.max(25, 4 * Math.max(...this.glyphs.slice(0x10, 0x1a).map((g) => g.width)) + this.width(0x0d)) }
  get wide(): boolean { return this.glyphs.some((g) => g.rows.some((r) => r > 255)) }
}
/** Mirrored by next_glyph() in text.c. */
export const glyphBytes = (i: number): number[] => (i < FONT_LIMITS.short ? [0x20 + i] : [0xf0 + Math.floor((i - FONT_LIMITS.short) / 255), 1 + ((i - FONT_LIMITS.short) % 255)])
const PLAIN = new Face()
export const glyphIndex = (ch: string): number | undefined => PLAIN.find(ch)
