/** Regenerates examples/last-tram: art and project files. The output is an
 *  ordinary project; nothing in the engine knows about this game. */
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Canvas, mix, rng } from './draw.ts'
import { MUSIC, SOUNDS } from './music.ts'
import { encodePng } from '../packages/core/src/image.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { saveProject } from '../packages/core/src/project-io.ts'
import { COMMANDS } from '../packages/core/src/commands.ts'
import { SWEDISH } from './demo-sv.ts'
import { collectTexts } from '../packages/core/src/languages.ts'
import { DEFAULT_SETTINGS, DEFAULT_THEME, DEFAULT_UI, newGallery, LAYERS, PROJECT_VERSION, type Command, type Direction, type Expr, type GameMap, type MapObject, type ObjectPage, type Project, type Trigger } from '../packages/core/src/model.ts'

const root = fileURLToPath(new URL('./last-tram', import.meta.url))
await rm(root, { recursive: true, force: true })
const fs = nodeFS(root)

// ---------------------------------------------------------------- tileset
const COLS = 8
const blocks: [string, (c: Canvas) => void][] = [
  ['floor', (c) => { c.rect(0, 0, 16, 16, '#6b4a3a'); for (const y of [3, 7, 11, 15]) c.rect(0, y, 16, 1, '#543828'); c.rect(5, 0, 1, 3, '#543828'); c.rect(12, 4, 1, 3, '#543828'); c.rect(2, 8, 1, 3, '#543828'); c.rect(9, 12, 1, 3, '#543828'); c.rect(1, 1, 3, 1, '#7c5846'); c.rect(7, 9, 4, 1, '#7c5846') }],
  ['wall', (c) => { c.rect(0, 0, 16, 16, '#3c4a62'); for (let x = 2; x < 16; x += 8) c.rect(x, 0, 1, 16, '#46566f'); c.px(6, 5, '#5a6a84'); c.px(14, 11, '#5a6a84') }],
  ['wallbase', (c) => { c.rect(0, 0, 16, 11, '#3c4a62'); for (let x = 2; x < 16; x += 8) c.rect(x, 0, 1, 11, '#46566f'); c.rect(0, 11, 16, 4, '#2a2430'); c.rect(0, 11, 16, 1, '#544a58'); c.rect(0, 15, 16, 1, '#17131c') }],
  ['void', (c) => c.rect(0, 0, 16, 16, '#08080c')],
  ['window', (c) => { c.rect(1, 1, 14, 13, '#d8c8a0'); c.vgrad(2, 2, 12, 11, '#101838', '#304878'); c.rect(7, 2, 2, 11, '#d8c8a0'); c.rect(2, 7, 12, 1, '#d8c8a0'); c.px(4, 4, '#f8f8f0'); c.px(11, 3, '#f8f8f0'); c.px(12, 10, '#c8d0f0'); c.rect(0, 14, 16, 1, '#a89870') }],
  ['window_eye', (c) => { c.rect(1, 1, 14, 13, '#d8c8a0'); c.rect(2, 2, 12, 11, '#200810'); c.ellipse(8, 7.5, 5, 3.5, '#e8d8c8'); c.ellipse(8, 7.5, 2, 3, '#a01828'); c.rect(7, 6, 2, 3, '#080404'); c.rect(0, 14, 16, 1, '#a89870') }],
  ['door', (c) => { c.rect(1, 0, 14, 16, '#241810'); c.rect(2, 1, 12, 15, '#8a5a30'); c.rect(4, 3, 8, 5, '#6e4424'); c.rect(4, 10, 8, 5, '#6e4424'); c.rect(4, 3, 8, 1, '#a87444'); c.rect(12, 8, 1, 2, '#f8d060') }],
  ['exit', (c) => { c.rect(1, 0, 14, 16, '#181c20'); c.rect(2, 1, 12, 15, '#4a5a60'); c.rect(4, 3, 8, 6, '#203040'); c.rect(4, 3, 8, 1, '#7090a0'); c.rect(3, 11, 10, 1, '#90a0a8'); c.rect(5, 0, 6, 1, '#50e080') }],
  ['bed_head', (c) => { c.rect(1, 1, 14, 15, '#40281c'); c.rect(2, 4, 12, 12, '#d8d8e0'); c.rect(3, 5, 10, 5, '#f8f8f8'); c.rect(3, 9, 10, 1, '#b0b0c0'); c.rect(2, 12, 12, 4, '#8a3040') }],
  ['bed_foot', (c) => { c.rect(1, 0, 14, 15, '#40281c'); c.rect(2, 0, 12, 12, '#8a3040'); c.rect(2, 4, 12, 1, '#a84858'); c.rect(2, 9, 12, 1, '#6c2030'); c.rect(1, 12, 14, 3, '#5c3c28') }],
  ['table', (c) => { c.rect(1, 3, 14, 8, '#a07040'); c.rect(1, 3, 14, 1, '#c89058'); c.rect(1, 10, 14, 2, '#70481f'); c.rect(2, 12, 2, 4, '#5c3a18'); c.rect(12, 12, 2, 4, '#5c3a18') }],
  ['clock', (c) => { c.rect(3, 1, 10, 14, '#4c2c18'); c.rect(4, 2, 8, 12, '#74482a'); c.ellipse(8, 6, 3.5, 3.5, '#f0e8d0'); c.line(8, 6, 8, 4, '#101010'); c.line(8, 6, 9, 7, '#101010'); c.rect(6, 11, 4, 2, '#d8b050') }],
  ['photo', (c) => { c.rect(2, 3, 12, 9, '#c8a050'); c.rect(3, 4, 10, 7, '#c8c0a8'); c.ellipse(6, 7, 1.5, 1.5, '#584838'); c.rect(5, 9, 3, 2, '#584838'); c.ellipse(10, 7, 1.5, 1.5, '#7a4038'); c.rect(9, 9, 3, 2, '#7a4038') }],
  ['photo_one', (c) => { c.rect(2, 3, 12, 9, '#c8a050'); c.rect(3, 4, 10, 7, '#c8c0a8'); c.ellipse(6, 7, 1.5, 1.5, '#584838'); c.rect(5, 9, 3, 2, '#584838'); c.rect(9, 5, 3, 6, '#a8a090') }],
  ['rug', (c) => { c.rect(0, 0, 16, 16, '#5a3050'); c.rect(1, 1, 14, 14, '#7a4468'); c.rect(3, 3, 10, 10, '#5a3050'); c.rect(6, 6, 4, 4, '#c89058') }],
  ['shelf', (c) => { c.rect(1, 0, 14, 16, '#40281c'); c.rect(2, 1, 12, 6, '#201410'); c.rect(2, 9, 12, 6, '#201410');['#a03030', '#3060a0', '#c0a040', '#408050', '#a03030', '#8058a0'].forEach((k, i) => { c.rect(2 + i * 2, 2 + (i % 2), 1, 5 - (i % 2), k); c.rect(3 + i * 2 - (i > 4 ? 1 : 0), 10 + (i % 3 ? 0 : 1), 1, 4, k) }) }],
  ['crack', (c) => { c.rect(0, 0, 16, 16, '#4a2c30'); for (const y of [3, 7, 11, 15]) c.rect(0, y, 16, 1, '#2c161c'); c.line(2, 0, 7, 6, '#08080c'); c.line(7, 6, 5, 11, '#08080c'); c.line(7, 6, 14, 9, '#08080c'); c.line(5, 11, 9, 15, '#08080c') }],
  ['wall_bad', (c) => { c.rect(0, 0, 16, 16, '#40263c'); for (let x = 2; x < 16; x += 8) for (let y = 0; y < 16; y++) c.px(x + Math.round(Math.sin(y / 2.5) * 1.5), y, '#5a3450'); c.rect(11, 0, 1, 7, '#701828'); c.px(11, 7, '#a02838') }],
  ['base_bad', (c) => { c.rect(0, 0, 16, 11, '#40263c'); for (let x = 2; x < 16; x += 8) for (let y = 0; y < 11; y++) c.px(x + Math.round(Math.sin(y / 2.5) * 1.5), y, '#5a3450'); c.rect(0, 11, 16, 4, '#2a1420'); c.rect(0, 11, 16, 1, '#542a40'); c.rect(0, 15, 16, 1, '#17080c') }],
  ['hall', (c) => { c.rect(0, 0, 16, 16, '#505868'); c.rect(0, 0, 8, 8, '#5c6476'); c.rect(8, 8, 8, 8, '#5c6476'); c.px(3, 3, '#687084'); c.px(12, 11, '#687084') }],
  ['hall_dark', (c) => { c.rect(0, 0, 16, 16, '#20222e'); c.rect(0, 0, 8, 8, '#262938'); c.rect(8, 8, 8, 8, '#262938') }],
  ['hallwall', (c) => { c.rect(0, 0, 16, 9, '#a89878'); c.rect(0, 9, 16, 7, '#586848'); c.rect(0, 9, 16, 1, '#38442c'); c.rect(0, 15, 16, 1, '#28301c') }],
  ['hallwall_dark', (c) => { c.rect(0, 0, 16, 9, '#3a3638'); c.rect(0, 9, 16, 7, '#222a26'); c.rect(0, 9, 16, 1, '#161c18'); c.rect(0, 15, 16, 1, '#101410') }],
  ['switch_off', (c) => { c.rect(4, 2, 8, 11, '#282c30'); c.rect(5, 3, 6, 9, '#808890'); c.rect(7, 7, 2, 4, '#303438'); c.rect(6, 9, 4, 2, '#c0c8d0'); c.px(8, 4, '#602020') }],
  ['switch_on', (c) => { c.rect(4, 2, 8, 11, '#282c30'); c.rect(5, 3, 6, 9, '#808890'); c.rect(7, 5, 2, 4, '#303438'); c.rect(6, 5, 4, 2, '#f0f0a0'); c.px(8, 4, '#50f070') }],
  ['pave', (c) => { c.rect(0, 0, 16, 16, '#485068'); c.rect(0, 7, 16, 1, '#363c50'); c.rect(0, 15, 16, 1, '#363c50'); c.rect(4, 0, 1, 7, '#363c50'); c.rect(12, 8, 1, 7, '#363c50'); c.px(8, 3, '#e8f0ff'); c.px(2, 11, '#e8f0ff') }],
  ['snow', (c) => { c.rect(0, 0, 16, 16, '#a8b8d8'); c.rect(2, 3, 5, 1, '#c8d8f0'); c.rect(9, 9, 5, 1, '#c8d8f0'); c.px(12, 3, '#e8f0ff'); c.px(4, 12, '#8898c0') }],
  ['road', (c) => { c.rect(0, 0, 16, 16, '#242838'); c.px(3, 5, '#343a50'); c.px(11, 2, '#343a50'); c.px(7, 12, '#343a50') }],
  ['rail', (c) => { c.rect(0, 0, 16, 16, '#242838'); c.rect(0, 3, 16, 2, '#8890a8'); c.rect(0, 5, 16, 1, '#101420'); c.rect(0, 11, 16, 2, '#8890a8'); c.rect(0, 13, 16, 1, '#101420') }],
  ['brick', (c) => { c.rect(0, 0, 16, 16, '#5a2c34'); for (const y of [3, 7, 11, 15]) c.rect(0, y, 16, 1, '#3c1c26'); for (const [x, y] of [[4, 0], [12, 0], [0, 4], [8, 4], [4, 8], [12, 8], [0, 12], [8, 12]] as const) c.rect(x, y, 1, 3, '#3c1c26') }],
  ['brickwin', (c) => { c.rect(0, 0, 16, 16, '#5a2c34'); for (const y of [3, 7, 11, 15]) c.rect(0, y, 16, 1, '#3c1c26'); c.rect(3, 2, 10, 11, '#201018'); c.rect(4, 3, 8, 9, '#f0c060'); c.rect(7, 3, 1, 9, '#201018'); c.rect(4, 7, 8, 1, '#201018') }],
  ['lamp_top', (c) => { c.rect(7, 6, 2, 10, '#181c28'); c.rect(3, 4, 10, 2, '#181c28'); c.ellipse(8, 9, 4, 3, '#f8e8a0'); c.ellipse(8, 9, 2, 1.5, '#fffbe0') }],
  ['lamp_base', (c) => { c.rect(7, 0, 2, 13, '#181c28'); c.rect(5, 12, 6, 3, '#181c28'); c.rect(7, 0, 1, 12, '#3c4460') }],
  ['bench', (c) => { c.rect(0, 4, 16, 3, '#8a5a30'); c.rect(0, 8, 16, 3, '#a87444'); c.rect(2, 11, 2, 4, '#181c28'); c.rect(12, 11, 2, 4, '#181c28') }],
  ['sign', (c) => { c.rect(7, 7, 2, 9, '#707890'); c.rect(2, 1, 12, 7, '#2858a8'); c.rect(3, 2, 10, 5, '#f8f8f8'); c.rect(5, 3, 6, 1, '#2858a8'); c.rect(7, 3, 2, 3, '#2858a8') }],
  ['suitcase', (c) => { c.rect(2, 6, 12, 8, '#5c3418'); c.rect(3, 7, 10, 6, '#8a5428'); c.rect(6, 4, 4, 2, '#3c200c'); c.rect(5, 7, 1, 6, '#d8b050'); c.rect(10, 7, 1, 6, '#d8b050') }],
  ['lamp_off', (c) => { c.rect(7, 6, 2, 10, '#181c28'); c.rect(3, 4, 10, 2, '#181c28'); c.ellipse(8, 9, 4, 3, '#585868'); c.ellipse(8, 9, 2, 1.5, '#484858') }],
]
const T = Object.fromEntries(blocks.map(([n], i) => [n, i])) as Record<string, number>
const tiles = new Canvas(COLS * 16, Math.ceil(blocks.length / COLS) * 16)
blocks.forEach(([, d], i) => tiles.cell((i % COLS) * 16, Math.floor(i / COLS) * 16, 16, 16, () => d(tiles)))

// ---------------------------------------------------------------- walking sheets
interface Look { hair: string; hairDark: string; skin: string; top: string; topDark: string; legs: string; long: boolean; cap?: string }
function sheet(l: Look): Canvas {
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

// ---------------------------------------------------------------- standing sprites
function bust(l: Look & { eye: string }, mood: 'neutral' | 'worried' | 'smile'): Canvas {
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
const player: Look = { hair: '#584038', hairDark: '#38241c', skin: '#e8b898', top: '#c89838', topDark: '#906820', legs: '#38405c', long: false }
const mira = { hair: '#a04030', hairDark: '#702820', skin: '#f0c8a8', top: '#386858', topDark: '#244840', legs: '#282838', long: true, eye: '#508850' }
const ake = { hair: '#b0b0b8', hairDark: '#787884', skin: '#d8a888', top: '#304878', topDark: '#203054', legs: '#181c30', long: false, cap: '#283c68', eye: '#5888b0' }

// ---------------------------------------------------------------- illustrations
/** Lamps of the sign above the tram's windows; they move along, see its colour cycle. */
const SIGN = ['#ffd048', '#c88020', '#784010', '#402008']
function tramNight(empty: boolean): Canvas {
  const c = new Canvas(240, 160), r = rng(7)
  c.vgrad(0, 0, 240, 110, '#080c28', '#50486c'); c.vgrad(0, 80, 240, 40, '#40406c', '#8c6470')
  for (let i = 0; i < 70; i++) c.px(r() * 240, r() * 70, r() > 0.6 ? '#ffffff' : '#8890c0')
  for (let k = 14; k > 0; k--) c.ellipse(196, 28, 12 + k, 12 + k, mix('#c8c8e0', '#1c2148', 0.6 + k / 35))
  c.ellipse(196, 28, 12, 12, '#f4f0dc'); c.ellipse(192, 25, 3, 2, '#d8d4c4'); c.ellipse(200, 32, 2, 2, '#d8d4c4')
  for (let x = 0; x < 240;) { const w = 18 + r() * 22, h = 34 + r() * 42; c.vgrad(x, 112 - h, w, h, '#181834', '#24203c'); for (let wy = 118 - h; wy < 104; wy += 9) for (let wx = x + 4; wx < x + w - 5; wx += 8) c.rect(wx, wy, 3, 5, r() > 0.75 ? '#e8b860' : '#2c2c50'); x += Math.floor(w) }
  c.vgrad(0, 112, 240, 48, '#6878a8', '#c0cce8')
  for (let i = 0; i < 160; i++) c.px(r() * 240, 114 + r() * 46, r() > 0.5 ? '#e8f0ff' : '#8898c4')
  c.rect(0, 136, 240, 2, '#303858'); c.rect(0, 148, 240, 3, '#303858'); c.line(0, 44, 240, 38, '#0c0c18')
  if (!empty) {
    c.poly([[110, 40], [120, 52], [130, 40]], '#101020')
    c.rect(38, 56, 158, 78, '#101020'); c.vgrad(40, 58, 154, 74, '#2c6c60', '#184038'); c.rect(40, 100, 154, 5, '#d8b858'); c.rect(40, 58, 154, 4, '#48988a')
    for (let i = 0; i < 5; i++) { const x = 48 + i * 29; c.rect(x, 67, 23, 28, '#101020'); c.vgrad(x + 1, 68, 21, 26, '#fff0b0', '#e8a848'); if (i === 1) { c.ellipse(x + 11, 80, 4, 5, '#38242c'); c.rect(x + 5, 85, 13, 9, '#38242c') } }
    c.rect(168, 66, 20, 66, '#101020'); c.vgrad(169, 67, 18, 64, '#ffecb0', '#c08840'); c.rect(177, 67, 2, 64, '#101020')
    c.rect(94, 48, 44, 9, '#101020'); for (let x = 97, k = 0; x < 135; x += 4, k++) c.rect(x, 51, 2, 3, SIGN[k % SIGN.length]!)
    for (const x of [66, 84, 146, 164]) { c.ellipse(x, 135, 8, 8, '#101018'); c.ellipse(x, 135, 4, 4, '#606880') }
    for (let k = 0; k < 14; k++) c.rect(168 - k * 2, 133 + k, 24 + k * 3, 1, mix('#f8e0a0', '#a8b4d8', k / 14))
  } else for (const x of [70, 86, 102, 118]) { c.ellipse(x, 142, 3, 1.5, '#7080b0'); c.ellipse(x + 7, 145, 3, 1.5, '#7080b0') }
  for (let i = 0; i < 90; i++) { const x = r() * 240, y = r() * 160; c.px(x, y, '#ffffff'); if (r() > 0.7) c.px(x + 1, y, '#d8e0ff') }
  return c
}
function apartmentNight(): Canvas {
  const c = new Canvas(240, 160)
  c.vgrad(0, 0, 240, 118, '#1c2238', '#343a58'); c.vgrad(0, 118, 240, 42, '#4a3028', '#281814')
  for (let y = 122; y < 160; y += 7) c.rect(0, y, 240, 1, '#20120e')
  c.rect(138, 18, 74, 74, '#705848'); c.vgrad(142, 22, 66, 66, '#0c1438', '#38507c'); c.ellipse(190, 38, 8, 8, '#f0ecd8'); c.rect(173, 22, 4, 66, '#705848'); c.rect(142, 53, 66, 3, '#705848')
  for (let k = 0; k < 40; k++) for (let x = 142 - k; x < 208 - k; x++) if ((x + k) % 2) c.px(x - 10, 119 + k, mix('#4a5a80', '#30283c', k / 40))
  c.rect(28, 26, 34, 88, '#24140e'); c.rect(31, 29, 28, 82, '#4c2c1c'); c.ellipse(45, 48, 11, 11, '#e8dcc0'); c.ellipse(45, 48, 9.5, 9.5, '#f8f0dc'); c.line(45, 48, 45, 41, '#201010'); c.line(45, 48, 50, 51, '#201010'); c.rect(37, 68, 16, 34, '#180c08'); c.ellipse(45, 92, 5, 5, '#c89838'); c.line(45, 69, 45, 88, '#c89838')
  c.rect(84, 60, 30, 22, '#a88848'); c.rect(87, 63, 24, 16, '#b8b098'); c.ellipse(94, 69, 2.5, 3, '#4c3c30'); c.rect(91, 72, 7, 7, '#4c3c30'); c.ellipse(104, 69, 2.5, 3, '#803c30'); c.rect(101, 72, 7, 7, '#803c30')
  return c
}

const write = (n: string, c: Canvas) => fs.write(`assets/${n}.png`, encodePng(c))
await write('tiles', tiles)
await write('walk_player', sheet(player)); await write('walk_mira', sheet(mira)); await write('walk_ake', sheet(ake))
for (const m of ['neutral', 'worried', 'smile'] as const) await write(`mira_${m}`, bust(mira, m))
for (const m of ['neutral', 'smile'] as const) await write(`ake_${m}`, bust(ake, m))
await write('apartment_night', apartmentNight()); await write('tram_night', tramNight(false)); await write('empty_street', tramNight(true))

// ---------------------------------------------------------------- authoring helpers
let n = 0
/** Builds a command with registry defaults, exactly like the editor does. */
const c = (type: string, fields: Record<string, unknown> = {}): Command => {
  const def = COMMANDS.get(type)!
  for (const k of Object.keys(fields)) if (!def.fields.some((f) => f.key === k)) throw new Error(`${type}.${k}`)
  return { id: `d${String(++n).padStart(4, '0')}`, type, ...Object.fromEntries(def.fields.map((f) => [f.key, structuredClone(f.default)])), ...fields }
}
const say = (speaker: string, text: string, expression = '') => c('say', { speaker, text, expression })
const tell = (text: string) => c('narration', { text })
const set = (variable: string, value = 1) => c('setVariable', { variable, value })
const cond = (condition: Expr, then: Command[], other: Command[] = []) => c('if', { condition, then, else: other })
const v = (id: string): Expr => ({ var: id })
const not = (e: Expr): Expr => ({ op: 'not', args: [e] })
const and = (...args: Expr[]): Expr => ({ op: 'and', args })
const choice = (...options: [string, Command[], Expr?][]) => c('choice', { options: options.map(([text, commands, condition]) => ({ text, commands, condition: condition ?? null })) })
const page = (o: Partial<ObjectPage> & { commands: Command[] }): ObjectPage => ({ id: `p${String(++n).padStart(4, '0')}`, condition: null, sheet: null, direction: 'down', trigger: 'action', solid: false, facePlayer: false, movement: 'still', speed: 1, ...o })
const obj = (id: string, name: string, x: number, y: number, pages: ObjectPage[], width = 1, height = 1): MapObject => ({ id, name, x, y, width, height, pages })
const door = (map: string, x: number, y: number, direction: Direction, trigger: Trigger = 'enter') => page({ trigger, commands: [c('changeMap', { map, x, y, direction })] })

/** ASCII art -> layers. '#'-style legend maps to [ground, detail, foreground, solid]. */
type Cell = [string | null, string | null, string | null, 0 | 1]
function map(id: string, name: string, rows: string[], legend: Record<string, Cell>, rest: Partial<GameMap>): GameMap {
  const cells = rows.map((r) => [...r].map((k) => { const x = legend[k]; if (!x) throw new Error(`${id}: ${k}`); return x }))
  if (new Set(rows.map((r) => r.length)).size > 1) throw new Error(`${id}: ragged rows`)
  const layer = (i: 0 | 1 | 2) => cells.map((r) => r.map((x) => (x[i] ? T[x[i]!]! : -1)))
  return { id, name, tileset: 'tiles', width: rows[0]!.length, height: rows.length, layers: { ground: layer(0), detail: layer(1), foreground: layer(2) }, collision: cells.map((r) => r.map((x) => x[3])), objects: [], patches: [], onEnter: [], ...rest }
}

// ---------------------------------------------------------------- maps
const apartment = map('apartment', 'Apartment', [
  'vvvvvvvvvvvvvvv',
  'vwwwwWwwwwwwwwv',
  'vbcbpbbbbsbDbbv',
  'vh....rrr.....v',
  'vf....rrr.t...v',
  'v.....rrr.....v',
  'v.............v',
  'v............uv',
  'v.............v',
  'vvvvvvvvvvvvvvv',
], {
  v: ['void', null, null, 1], w: ['wall', null, null, 1], W: ['wall', 'window', null, 1], b: ['wallbase', null, null, 1], c: ['wallbase', 'clock', null, 1], p: ['wallbase', 'photo', null, 1],
  s: ['wallbase', 'shelf', null, 1], D: ['wallbase', 'door', null, 0], '.': ['floor', null, null, 0], r: ['rug', null, null, 0], h: ['floor', 'bed_head', null, 1], f: ['floor', 'bed_foot', null, 1], t: ['floor', 'table', null, 1], u: ['floor', 'suitcase', null, 1],
}, {})
apartment.patches = [
  { id: 'photo_changed', name: 'Mira is gone from the photograph', condition: v('talked_to_mira'), cells: [{ layer: 'detail', x: 4, y: 2, tile: T.photo_one! }] },
  { id: 'distorted', name: 'The room after the lights return', condition: v('power_on'), cells: [
    ...Array.from({ length: 13 }, (_, i) => ({ layer: 'ground' as const, x: i + 1, y: 1, tile: T.wall_bad! })),
    ...Array.from({ length: 13 }, (_, i) => ({ layer: 'ground' as const, x: i + 1, y: 2, tile: T.base_bad! })),
    { layer: 'detail', x: 5, y: 1, tile: T.window_eye! }, { layer: 'detail', x: 10, y: 4, tile: -1 }, { layer: 'collision', x: 10, y: 4, tile: 0 },
    ...([[3, 5], [4, 6], [8, 7], [11, 5], [5, 8], [12, 6]] as const).map(([x, y]) => ({ layer: 'ground' as const, x, y, tile: T.crack! })),
  ] },
]
apartment.objects = [
  obj('door', 'Door to hallway', 11, 2, [door('hallway', 2, 2, 'down')]),
  obj('clock', 'Clock', 2, 2, [
    page({ commands: [tell('The clock stopped at five past three.\nIt has been five past three for hours.')] }),
    page({ condition: v('power_on'), commands: [c('shake', { strength: 1, frames: 30 }), tell('It is ticking now.{pause 40} {shake on}Backwards.')] }),
  ]),
  obj('photo', 'Photograph', 4, 2, [
    page({ commands: [tell('A photograph of Mira and me, by the fuse box. Three switches behind us.'), tell('Left one up. Middle one {color accent}down{color text}. Right one up.'),
      cond(not(v('kept_photo')), [choice(['Take the photograph', [set('kept_photo'), tell('I slip it into my pocket. The frame stays full, somehow.')]], ['Leave it', [tell('Some things belong on a wall.')]])])] }),
    page({ condition: v('talked_to_mira'), commands: [tell('I am alone in the photograph.'), cond(v('kept_photo'), [tell('The one in my pocket still has both of us.')])] }),
  ]),
  obj('window', 'Window', 5, 2, [
    page({ commands: [tell('Snow over Södra Ängby. No footprints anywhere.')] }),
    page({ condition: v('power_on'), commands: [c('flash', { frames: 10 }), tell('I do not look at the window.')] }),
  ]),
  obj('shelf', 'Bookshelf', 9, 2, [page({ commands: [tell('Timetables. Every book is a timetable.')] })]),
  obj('bed', 'Bed', 1, 3, [page({ commands: [tell('Still warm. I was sure I had not slept.')] })], 1, 2),
  obj('table', 'Table', 10, 4, [page({ condition: not(v('power_on')), commands: [tell('Two cups. One is still full.')] })]),
  obj('suitcase', 'Suitcase', 13, 7, [page({ commands: [tell('Packed.{pause 30} I do not remember packing.'), c('setVariable', { variable: 'suitcase_looks', operation: 'add', value: 1 }),
    cond({ op: 'ge', args: [v('suitcase_looks'), 3] }, [tell('I have checked it {suitcase_looks} times. It gets lighter.')])] })]),
]

const switchObj = (id: string, name: string, x: number, flag: string): MapObject => obj(id, name, x, 1, [
  page({ commands: [c('setVariable', { variable: flag, operation: 'toggle' }), c('playSound', { sound: 'switch' }), cond(v(flag), [tell('Click. Up.')], [tell('Click. Down.')]), c('callScene', { scene: 'check_fuses' })] }),
  page({ condition: v('power_on'), commands: [tell('The switches hum. Better leave them alone.')] }),
])
const hallway = map('hallway', 'Hallway', [
  'vvvvvvvvvvvvvvvvvvvv',
  'vwwwwwwLMRwwwwwwwwwv',
  'v.D.............X..v',
  'v..................v',
  'v..................v',
  'vvvvvvvvvvvvvvvvvvvv',
], {
  v: ['void', null, null, 1], w: ['hallwall_dark', null, null, 1], L: ['hallwall_dark', 'switch_off', null, 1], M: ['hallwall_dark', 'switch_off', null, 1], R: ['hallwall_dark', 'switch_off', null, 1],
  '.': ['hall_dark', null, null, 0], D: ['hall_dark', null, null, 0], X: ['hall_dark', null, null, 0],
}, {})
hallway.layers.detail[1]![2] = T.door!; hallway.collision[1]![2] = 0
hallway.layers.detail[1]![16] = T.exit!; hallway.collision[1]![16] = 1
hallway.patches = [
  { id: 'lit', name: 'Lights on', condition: v('power_on'), cells: [
    ...Array.from({ length: 18 }, (_, i) => ({ layer: 'ground' as const, x: i + 1, y: 1, tile: T.hallwall! })),
    ...[2, 3, 4].flatMap((y) => Array.from({ length: 18 }, (_, i) => ({ layer: 'ground' as const, x: i + 1, y, tile: T.hall! }))),
    { layer: 'collision', x: 16, y: 1, tile: 0 },
  ] },
  ...(['left', 'middle', 'right'] as const).map((k, i) => ({ id: `${k}_up`, name: `Switch ${k} up`, condition: v(`switch_${k}`), cells: [{ layer: 'detail' as const, x: 7 + i, y: 1, tile: T.switch_on! }] })),
]
hallway.objects = [
  obj('home', 'Door to apartment', 2, 1, [door('apartment', 11, 3, 'down')]),
  switchObj('fuse_left', 'Left switch', 7, 'switch_left'), switchObj('fuse_middle', 'Middle switch', 8, 'switch_middle'), switchObj('fuse_right', 'Right switch', 9, 'switch_right'),
  obj('exit', 'Street door', 16, 1, [
    page({ commands: [tell('The lock is electric, and the power is out.')] }),
    page({ condition: v('power_on'), trigger: 'enter', commands: [c('changeMap', { map: 'street', x: 4, y: 4, direction: 'down' })] }),
  ]),
  obj('mira', 'Mira', 12, 3, [
    page({ sheet: 'walk_mira', solid: true, facePlayer: true, commands: [c('callScene', { scene: 'mira_talk' })] }),
    page({ condition: v('talked_to_mira'), sheet: 'walk_mira', solid: true, facePlayer: true, movement: 'wander', commands: [say('mira', 'Left, middle, right. You always forget the middle one.')] }),
    page({ condition: v('power_on'), commands: [] }),
  ]),
]

const street = map('street', 'Tram stop', [
  'BGBBGBBGBBGBBGBBGBBGBBGB',
  'BGBBGBBGBBGBBGBBGBBGBBGB',
  'BBBBDBBBBBBBBBBBBBBBBBBB',
  'ppppppppTpppppppTppppppp',
  'pppppppplppppppplppppppp',
  'ppppppppppbbpppSpppppppp',
  'ssssssssssssssssssssssss',
  'rrrrrrrrrrrrrrrrrrrrrrrr',
  'RRRRRRRRRRRRRRRRRRRRRRRR',
  'rrrrrrrrrrrrrrrrrrrrrrrr',
  'ssssssssssssssssssssssss',
], {
  B: ['brick', null, null, 1], G: ['brickwin', null, null, 1], D: ['brick', 'exit', null, 0], p: ['pave', null, null, 0], T: ['pave', null, 'lamp_top', 0], l: ['pave', 'lamp_base', null, 1],
  b: ['pave', 'bench', null, 1], S: ['pave', 'sign', null, 1], s: ['snow', null, null, 0], r: ['road', null, null, 1], R: ['rail', null, null, 1],
}, {})
street.objects = [
  obj('home', 'Back inside', 4, 2, [door('hallway', 16, 2, 'down')]),
  obj('ake', 'Åke', 13, 5, [page({ sheet: 'walk_ake', solid: true, facePlayer: true, commands: [c('callScene', { scene: 'ake_talk' })] })]),
  obj('sign', 'Tram sign', 15, 5, [page({ commands: [tell('Line 0. Last departure {garble 40}03:05{garble off}.')] })]),
  obj('bench', 'Bench', 10, 5, [page({ commands: [tell('Somebody has carved two names here. Snow covers one of them.')] })], 2, 1),
  obj('edge', 'Edge of the platform', 0, 6, [page({ condition: not(v('saw_rails')), trigger: 'enter', commands: [set('saw_rails'), tell('The rails are singing. Something is close.')] })], 24, 1),
]
street.onEnter = [c('weather', { kind: 'snow', amount: 'light' }), c('playMusic', { music: 'stop', frames: 40 }), cond(not(v('saw_street')), [set('saw_street'), c('wait', { frames: 30 }), tell('Outside. The cold feels like someone else\'s.')])]

// ---------------------------------------------------------------- scenes
const scenes = [
  { id: 'menu', name: 'START menu', commands: [
    choice(
      ['Back', []],
      ['Save', [c('saveGame', { slot: 1, saved: [tell('You can close your eyes now.')], failed: [tell('Nothing was written down. This cartridge cannot save.')] })]],
      ['Return to the last save', [c('loadGame', { slot: 1, failed: [tell('There is nothing to return to.')] })]],
      ['Settings', [c('settingsMenu')]],
    ),
  ] },
  { id: 'opening', name: 'Opening', commands: [
    c('fade', { direction: 'out', frames: 0 }), c('background', { picture: 'apartment_night', transition: 'cut' }), c('playMusic', { music: 'night', frames: 0 }), c('wait', { frames: 20 }), c('fade', { direction: 'in', frames: 50 }),
    cond(v('been_here'), [tell('The clock had stopped three hours ago.{pause 30} Again.')], [tell('The clock had stopped three hours ago.')]), tell('I only noticed when the silence woke me.'),
    c('showCharacter', { character: 'mira', expression: 'neutral', position: 'right', entrance: 'from right' }),
    say('mira', 'You\'re still awake?'), say('mira', 'The power is out in the whole building. Come find me in the hallway, okay?', 'worried'),
    c('hideCharacter', { character: 'mira' }), c('flash', { frames: 16 }), c('wait', { frames: 30 }),
    c('waves', { kind: 'waves', strength: 3, size: 'large', speed: 'slow', frames: 90 }), tell('Mira moved away {color accent}four years ago{color text}.'), c('waves', { kind: 'none', frames: 20 }),
    c('changeMap', { map: 'apartment', x: 6, y: 6, direction: 'up' }),
  ] },
  { id: 'check_fuses', name: 'Fuse puzzle', commands: [
    cond(and(v('switch_left'), not(v('switch_middle')), v('switch_right')), [
      c('hideBox'), c('wait', { frames: 20 }), c('flash', { frames: 20 }), c('playSound', { sound: 'power' }), c('shake', { strength: 3, frames: 40 }), set('power_on'), c('wait', { frames: 20 }), c('flicker', { strength: 70, frames: 90 }), c('wait', { frames: 90 }),
      tell('Light. Far down the hall, a lock lets go.'),
      cond(v('talked_to_mira'), [tell('Mira is not in the hallway anymore.')]),
    ]),
  ] },
  { id: 'mira_talk', name: 'Mira in the hallway', commands: [
    c('fade', { direction: 'out', frames: 12 }), c('background', { picture: 'apartment_night', transition: 'cut' }), c('showCharacter', { character: 'mira', expression: 'neutral', position: 'left' }), c('wait', { frames: 2 }), c('fade', { direction: 'in', frames: 12 }),
    say('mira', 'There you are. Did you hear that? The tram.', 'worried'),
    tell('There has been no tram on this street since we were children.'),
    choice(
      ['"You\'re not really here."', [say('mira', 'No.{pause 40} But you came out anyway.', 'smile'), c('setVariable', { variable: 'trust', operation: 'add', value: 2 })]],
      ['"Let\'s fix the lights."', [say('mira', 'Practical. As always.', 'neutral'), c('setVariable', { variable: 'trust', operation: 'add', value: 1 })]],
      ['"I kept our photograph."', [say('mira', 'Then hold on to it. Åke will ask.', 'smile'), set('mira_knows'), c('setVariable', { variable: 'trust', operation: 'add', value: 3 })], v('kept_photo')],
    ),
    say('mira', 'The fuse box is by the wall. Three switches. Look at the picture if you forget.', 'neutral'),
    set('talked_to_mira'), c('enterExploration'),
  ] },
  { id: 'ake_talk', name: 'Åke at the tram stop', commands: [
    c('background', { picture: 'tram_night', transition: 'fade' }),
    c('playSound', { sound: 'bell' }), tell('The tram is simply there, as if the street had always been drawn around it.'),
    c('showCharacter', { character: 'ake', expression: 'neutral', position: 'left', entrance: 'from left' }),
    say('ake', 'Line zero. Last departure. You\'re expected.'),
    choice(
      ['Board the tram', [c('gotoScene', { scene: 'ending_tram' })]],
      ['Show him the photograph', [c('gotoScene', { scene: 'ending_morning' })], and(v('kept_photo'), v('mira_knows'))],
      ['Not yet', [say('ake', 'It is always five past three. Take your time.', 'smile'), c('enterExploration')]],
    ),
  ] },
  { id: 'ending_tram', name: 'Ending: Line Zero', commands: [
    say('ake', 'Mind the step.'), c('hideBox'), c('characterFlicker', { character: 'ake', frames: 50 }), c('wait', { frames: 50 }), c('hideCharacter'), c('glitch', { strength: 'light', frames: 50 }), c('wait', { frames: 60 }), c('playSound', { sound: 'bell' }), c('shake', { strength: 1, frames: 90 }), c('wait', { frames: 90 }), c('background', { picture: 'empty_street' }),
    tell('In the morning there were no tracks in the snow, and no one to look for them.'), c('stopMusic', { frames: 60 }), c('fade', { frames: 60 }), set('been_here'), tell('{color accent}ENDING 1 – Line Zero'), c('endGame'),
  ] },
  { id: 'ending_morning', name: 'Ending: Five Past Seven', commands: [
    say('ake', 'Hm. Two passengers in this one.{pause 30} Then you already trav–{cut 30}elled.', 'smile'), c('fade', { color: 'white', frames: 60 }), c('hideCharacter'), c('background', { picture: 'empty_street', transition: 'cut' }), c('wait', { frames: 30 }), c('fade', { direction: 'in', color: 'white', frames: 60 }),
    tell('Footprints. Two pairs, leading away from the stop.'), tell('Upstairs a clock begins to strike seven.'), c('stopMusic', { frames: 60 }), c('fade', { frames: 60 }), set('been_here'), tell('{color accent}ENDING 2 – Five Past Seven'), c('endGame'),
  ] },
]

const GALLERY = ['apartment_night', 'tram_night', 'empty_street']
const flag = (id: string, name: string) => ({ id, name, kind: 'flag' as const, initial: 0 })
const lamp = (tile: string, ...wait: number[]) => [c('changeTile', { x: 16, y: 3, layer: 'foreground', tile: T[tile]! }), ...wait.map((frames) => c('wait', { frames }))]
street.objects.push(obj('lamp', 'Broken lamp', 16, 3, [page({ trigger: 'beside', commands: [...lamp('lamp_off', 5), ...lamp('lamp_top', 9), ...lamp('lamp_off', 4), ...lamp('lamp_top', 90),
  c('random', { branches: [{ weight: 2, commands: [c('wait', { frames: 70 })] }, { weight: 1, commands: [...lamp('lamp_off', 40), ...lamp('lamp_top')] }] })] })]))
const project: Project = {
  meta: { format: 'reverie-project', version: PROJECT_VERSION, id: 'last_tram', name: 'The Last Tram', romTitle: 'LAST TRAM', gameCode: 'BLTE', startScene: 'opening', player: { sheet: 'walk_player', speed: 2 }, text: { framesPerChar: 2 }, theme: { ...DEFAULT_THEME }, ui: { ...DEFAULT_UI, menu: 'center' }, font: null, title: { picture: 'empty_street', music: null, heading: 'The Last Tram', headingSize: 2, headingY: 2, menuY: 11, newGame: 'Begin', continueGame: 'Continue', slot: 'Save', back: 'Back', language: 'Language' }, settings: { ...DEFAULT_SETTINGS, title: true }, gallery: { ...newGallery(), pictures: GALLERY }, language: 'English', askLanguage: false, reading: { skip: 'read', auto: 'select', autoDelay: 60, history: 'l' }, saves: { slots: 1 }, menuScene: 'menu' },
  variables: [
    flag('kept_photo', 'Kept the photograph (hidden)'), flag('talked_to_mira', 'Talked to Mira'), flag('mira_knows', 'Told Mira about the photograph'), flag('power_on', 'Power restored'),
    flag('switch_left', 'Left switch up'), flag('switch_middle', 'Middle switch up'), flag('switch_right', 'Right switch up'), flag('saw_street', 'Has been outside'), flag('saw_rails', 'Heard the rails'),
    { id: 'trust', name: 'Mira\'s trust', kind: 'number', initial: 0 }, { id: 'suitcase_looks', name: 'Times suitcase checked', kind: 'number', initial: 0 },
    { ...flag('been_here', 'Has finished the game before'), persistent: true },
  ],
  characters: [
    { id: 'mira', name: 'Mira', displayName: 'Mira', color: '#f09080', expressions: ['neutral', 'worried', 'smile'].map((e) => ({ id: e, name: e, asset: `mira_${e}` })) },
    { id: 'ake', name: 'Åke', displayName: 'Åke', color: '#80b0f0', expressions: ['neutral', 'smile'].map((e) => ({ id: e, name: e, asset: `ake_${e}` })) },
  ],
  tests: [
    { id: 'photograph', name: 'Talking to Mira with the photograph', place: { kind: 'scene', id: 'mira_talk' }, values: { kept_photo: 1 }, emptySaves: false },
    { id: 'tram_stop', name: 'Tram stop, everything known', place: { kind: 'scene', id: 'ake_talk' }, values: { kept_photo: 1, mira_knows: 1 }, emptySaves: false },
  ],
  graph: {}, languages: [{ id: 'sv', name: 'Svenska', texts: {} }], scenes, maps: [apartment, hallway, street],
  assets: [
    ...([['apartment_night', 'Apartment at night'], ['tram_night', 'The tram'], ['empty_street', 'Empty street']] as const).map(([id, name]) => ({ id, name, file: `assets/${id}.png`, kind: 'picture' as const, dither: true, colors: 239, ...(id === 'tram_night' ? { cycles: [{ colors: SIGN, frames: 10 }] } : {}) })),
    ...['mira_neutral', 'mira_worried', 'mira_smile', 'ake_neutral', 'ake_smile'].map((id) => ({ id, name: id.replace('_', ' '), file: `assets/${id}.png`, kind: 'sprite' as const, dither: false })),
    ...['walk_player', 'walk_mira', 'walk_ake'].map((id) => ({ id, name: id.replace('_', ' '), file: `assets/${id}.png`, kind: 'sheet' as const, frameWidth: 16, frameHeight: 32, stride: 8 })),
    { id: 'tiles', name: 'Demo tiles', file: 'assets/tiles.png', kind: 'tileset' },
    ...Object.entries(MUSIC).map(([id, m]) => ({ id, name: m.name, file: `assets/${id}.xm`, kind: 'music' as const, loop: true, volume: 80 })),
    ...Object.entries(SOUNDS).map(([id, m]) => ({ id, name: m.name, file: `assets/${id}.wav`, kind: 'sound' as const, volume: 80 })),
  ],
}
const swedish = project.languages[0]!
for (const t of collectTexts(project)) { const text = SWEDISH[t.source]; if (!text) throw new Error(`No Swedish text for: ${t.source}`); swedish.texts[t.key] = { source: t.source, text } }
for (const m of project.maps) for (const l of LAYERS) if (m.layers[l].length !== m.height) throw new Error(m.id)
for (const [id, m] of Object.entries(MUSIC)) await fs.write(`assets/${id}.xm`, m.data)
for (const [id, m] of Object.entries(SOUNDS)) await fs.write(`assets/${id}.wav`, m.data)
await saveProject(fs, project)
console.log(`Wrote ${root}`)
