/** What a new project can start from. Everything is drawn and written here, so that it can be used freely. */
import { COMMANDS } from './commands.ts'
import { Canvas, bust, rng, sheet, type Look } from './draw.ts'
import { encodePng, type Rgba } from './image.ts'
import { emptyMap, emptyPage, emptyProject, newId, newTitle, type Asset, type Command, type Direction, type Expr, type GameMap, type MapObject, type ObjectPage, type Project } from './model.ts'

export const STARTERS = [
  { id: 'empty', name: 'Empty', text: 'One scene with one line of text.' },
  { id: 'novel', name: 'Visual novel', text: 'Two characters, a choice and two endings, with a title screen.' },
  { id: 'map', name: 'Map to walk around in', text: 'A garden and a house, with a door, a sign, a chest and somebody to talk to.' },
  { id: 'both', name: 'Story and map', text: 'A conversation that leads into the garden, a small task, and an ending.' },
] as const
export type StarterId = (typeof STARTERS)[number]['id']

const c = (type: string, fields: Record<string, unknown> = {}): Command => ({ id: newId(), type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((f) => [f.key, structuredClone(f.default)])), ...fields })
const say = (speaker: string, expression: string, text: string) => c('say', { speaker, expression, text })
const tell = (text: string) => c('narration', { text })
const note = (text: string) => c('comment', { text })
const choice = (...options: [string, Command[]][]) => c('choice', { options: options.map(([text, commands]) => ({ text, condition: null, commands })) })
const page = (o: Partial<ObjectPage>): ObjectPage => ({ ...emptyPage(), solid: false, facePlayer: false, ...o })
const object = (id: string, name: string, x: number, y: number, ...pages: ObjectPage[]): MapObject => ({ id, name, x, y, width: 1, height: 1, pages })
const is = (id: string): Expr => ({ var: id })

// --- Graphics ---------------------------------------------------------------
const robin: Look & { eye: string } = { hair: '#3c2c50', hairDark: '#281c38', skin: '#d8a078', top: '#d07848', topDark: '#a05430', legs: '#404868', long: true, eye: '#604020' }
const sam: Look & { eye: string } = { hair: '#d8b060', hairDark: '#a07c38', skin: '#f0c8a8', top: '#4878a8', topDark: '#305880', legs: '#383848', long: false, eye: '#4070a0' }
function room(): Canvas {
  const p = new Canvas(240, 160)
  p.vgrad(0, 0, 240, 112, '#e0c8a0', '#d0b088'); for (let x = 8; x < 240; x += 24) p.rect(x, 0, 1, 104, '#c8a880'); p.rect(0, 104, 240, 8, '#8c6040'); p.rect(0, 104, 240, 1, '#b08058')
  p.vgrad(0, 112, 240, 48, '#a87850', '#805434'); for (let y = 120; y < 160; y += 10) p.rect(0, y, 240, 1, '#704828')
  p.rect(70, 14, 100, 66, '#7c5438'); p.vgrad(74, 18, 92, 58, '#88c0e8', '#d8ecf4'); p.ellipse(98, 34, 12, 5, '#ffffff'); p.ellipse(107, 31, 9, 6, '#ffffff'); p.poly([[74, 76], [74, 64], [100, 54], [130, 62], [166, 52], [166, 76]], '#70a858'); p.rect(118, 18, 4, 58, '#7c5438'); p.rect(74, 46, 92, 3, '#7c5438')
  p.poly([[60, 8], [82, 8], [76, 50], [64, 86], [58, 86]], '#b84848'); p.poly([[180, 8], [158, 8], [164, 50], [176, 86], [182, 86]], '#b84848'); p.rect(54, 7, 132, 3, '#604028')
  p.rect(14, 30, 34, 74, '#6c4630'); for (let k = 0; k < 3; k++) { p.rect(17, 34 + k * 23, 28, 19, '#3c2418'); for (let i = 0; i < 6; i++) p.rect(18 + i * 4, 37 + k * 23 + (i % 3), 3, 16 - (i % 3), ['#c05048', '#4878a8', '#d8b050', '#609060'][(i + k) % 4]!) }
  p.rect(198, 84, 30, 4, '#8c5c38'); p.rect(201, 88, 3, 24, '#704828'); p.rect(222, 88, 3, 24, '#704828'); p.rect(208, 74, 10, 10, '#c87850'); p.ellipse(213, 66, 9, 9, '#508048'); p.ellipse(210, 63, 4, 4, '#70a058')
  return p
}
function evening(): Canvas {
  const p = new Canvas(240, 160), r = rng(5)
  p.vgrad(0, 0, 240, 70, '#303068', '#a06080'); p.vgrad(0, 70, 240, 40, '#a06080', '#f0a868'); for (let i = 0; i < 40; i++) p.px(r() * 240, r() * 48, '#e8e0f8')
  p.ellipse(168, 96, 15, 15, '#ffe0a0'); p.poly([[0, 110], [0, 92], [50, 74], [110, 98], [170, 82], [240, 100], [240, 110]], '#584870')
  p.vgrad(0, 104, 240, 56, '#486048', '#243828'); p.poly([[96, 160], [150, 104], [156, 104], [150, 160]], '#a88868')
  for (const [x, s] of [[30, 1], [214, 1.2], [66, 0.7]] as const) { p.rect(x - 2, 104 - 8 * s, 5, 22 * s, '#382830'); p.ellipse(x, 88 - 6 * s, 17 * s, 20 * s, '#284030'); p.ellipse(x - 4, 82 - 6 * s, 9 * s, 10 * s, '#385840') }
  for (let i = 0; i < 90; i++) { const x = r() * 240, y = 112 + r() * 48; p.rect(x, y, 1, 2, '#608058') }
  return p
}
const grass = (p: Canvas) => { p.rect(0, 0, 16, 16, '#68a850'); for (const [x, y] of [[2, 3], [9, 1], [13, 7], [5, 9], [11, 13], [1, 14]] as const) { p.px(x, y, '#88c068'); p.px(x + 1, y + 1, '#508c40') } }
const wood = (p: Canvas) => { p.rect(0, 0, 16, 16, '#b08858'); for (const y of [3, 7, 11, 15]) p.rect(0, y, 16, 1, '#8c6840'); for (const [x, y] of [[4, 0], [11, 4], [6, 8], [13, 12]] as const) p.rect(x, y, 1, 3, '#8c6840') }
const plaster = (p: Canvas) => { p.rect(0, 0, 16, 16, '#e0d0b0'); p.rect(0, 13, 16, 3, '#906848'); p.px(4, 4, '#c8b898'); p.px(11, 8, '#c8b898') }
const chest = (open: boolean) => (p: Canvas) => { p.rect(1, 4, 14, 11, '#402818'); p.rect(2, 8, 12, 6, '#a06830'); p.rect(2, 11, 12, 1, '#704820'); if (open) { p.rect(2, 3, 12, 4, '#704820'); p.rect(3, 6, 10, 3, '#181010') } else { p.rect(2, 5, 12, 3, '#c08040'); p.rect(7, 7, 2, 3, '#f0d060') } }
/** Eight to a row, in this order. */
const TILES: [string, (p: Canvas) => void][] = [
  ['grass', grass], ['flowers', (p) => { grass(p); for (const [x, y, k] of [[3, 4, '#f0e070'], [10, 3, '#f09090'], [7, 10, '#f8f8f8'], [13, 11, '#f0e070']] as const) { p.rect(x - 1, y, 3, 1, k); p.rect(x, y - 1, 1, 3, k); p.px(x, y, '#c87830') } }],
  ['path', (p) => { p.rect(0, 0, 16, 16, '#d8c090'); for (const [x, y] of [[3, 2], [10, 5], [5, 11], [13, 13]] as const) p.rect(x, y, 2, 1, '#b89c68') }],
  ['water', (p) => { p.rect(0, 0, 16, 16, '#4888c8'); p.rect(2, 4, 5, 1, '#80b8e8'); p.rect(9, 10, 5, 1, '#80b8e8'); p.rect(11, 3, 3, 1, '#3870b0') }],
  ['treetop', (p) => { p.ellipse(8, 9, 8, 8, '#2c6038'); p.ellipse(7, 7, 6, 5, '#408048'); p.ellipse(5, 5, 2, 2, '#60a058') }], ['trunk', (p) => { p.rect(1, 0, 14, 4, '#2c6038'); p.rect(3, 4, 10, 2, '#204830'); p.rect(6, 4, 4, 10, '#704828'); p.rect(6, 4, 1, 10, '#906038'); p.rect(4, 14, 8, 1, '#508c40') }],
  ['roof', (p) => { p.rect(0, 0, 16, 16, '#b85040'); for (const y of [3, 7, 11, 15]) p.rect(0, y, 16, 1, '#8c3830'); for (let y = 0; y < 16; y += 4) for (let x = (y / 4) % 2 ? 2 : 6; x < 16; x += 8) p.rect(x, y, 1, 3, '#8c3830') }],
  ['housewall', (p) => { p.rect(0, 0, 16, 16, '#e8dcc0'); p.rect(0, 0, 16, 2, '#a89878'); p.rect(0, 13, 16, 3, '#988870') }],
  ['window', (p) => { p.rect(3, 4, 10, 8, '#704828'); p.rect(4, 5, 8, 6, '#a0d0e8'); p.rect(7, 5, 2, 6, '#704828'); p.px(5, 6, '#ffffff') }], ['door', (p) => { p.rect(2, 1, 12, 15, '#503018'); p.rect(3, 2, 10, 14, '#986038'); p.rect(5, 4, 6, 4, '#784828'); p.rect(11, 9, 1, 2, '#f0d060') }],
  ['sign', (p) => { p.rect(7, 9, 2, 7, '#704828'); p.rect(1, 2, 14, 8, '#503018'); p.rect(2, 3, 12, 6, '#b88850'); p.rect(4, 5, 8, 1, '#704828'); p.rect(4, 7, 6, 1, '#704828') }], ['chest', chest(false)], ['chest_open', chest(true)],
  ['floor', wood], ['inwall', plaster], ['dark', (p) => p.rect(0, 0, 16, 16, '#101018')],
  ['rug', (p) => { p.rect(0, 0, 16, 16, '#884858'); p.rect(0, 0, 16, 1, '#683040'); p.rect(0, 15, 16, 1, '#683040'); p.rect(5, 5, 6, 6, '#b87868') }], ['table', (p) => { p.rect(0, 3, 16, 9, '#704828'); p.rect(1, 4, 14, 6, '#b08050'); p.rect(2, 12, 2, 4, '#503018'); p.rect(12, 12, 2, 4, '#503018') }],
  ['bed_head', (p) => { p.rect(1, 1, 14, 15, '#704828'); p.rect(2, 4, 12, 12, '#e8e8f0'); p.rect(3, 5, 10, 5, '#ffffff') }], ['bed_foot', (p) => { p.rect(1, 0, 14, 15, '#704828'); p.rect(2, 0, 12, 12, '#5080a8'); p.rect(2, 5, 12, 1, '#7098c0') }],
  ['shelf', (p) => { p.rect(1, 0, 14, 16, '#503018'); for (const y of [1, 8]) { p.rect(2, y, 12, 6, '#281810'); for (let i = 0; i < 6; i++) p.rect(2 + i * 2, y + 1 + (i % 2), 1, 5 - (i % 2), ['#c05048', '#4878a8', '#d8b050'][i % 3]!) } }],
  ['lantern', (p) => { p.rect(6, 2, 4, 1, '#383038'); p.rect(5, 3, 1, 3, '#383038'); p.rect(10, 3, 1, 3, '#383038'); p.rect(4, 6, 8, 8, '#383038'); p.rect(5, 7, 6, 6, '#f8e080'); p.rect(7, 8, 2, 4, '#ffffff') }],
]
const T = Object.fromEntries(TILES.map(([n], i) => [n, i])) as Record<string, number>
function tiles(): Canvas { const p = new Canvas(128, Math.ceil(TILES.length / 8) * 16); TILES.forEach(([, d], i) => p.cell((i % 8) * 16, (i >> 3) * 16, 16, 16, () => d(p))); return p }

// --- Maps -------------------------------------------------------------------
type Cell = [ground: string, detail: string | null, front: string | null, wall: 0 | 1]
function draw(id: string, name: string, rows: string[], legend: Record<string, Cell>, objects: MapObject[]): GameMap {
  const m = emptyMap(id, name, 'tiles', rows[0]!.length, rows.length)
  rows.forEach((r, y) => [...r].forEach((k, x) => { const l = legend[k]!; m.layers.ground[y]![x] = T[l[0]]!; if (l[1]) m.layers.detail[y]![x] = T[l[1]]!; if (l[2]) m.layers.foreground[y]![x] = T[l[2]]!; m.collision[y]![x] = l[3] }))
  m.objects = objects; return m
}
const door = (map: string, x: number, y: number, direction: Direction) => page({ trigger: 'enter', commands: [c('changeMap', { map, x, y, direction })] })
const garden = (sams: ObjectPage[], chestPages: ObjectPage[]) => draw('garden', 'Garden', [
  'tttttttttttttttttttt',
  'TTTTTTTTTTTTTTTTTTTT',
  't..RRRRR.....*....tt',
  'T..RRRRR...*......TT',
  't..HWDWH.....~~~~..t',
  'T....p.......~~~~~.T',
  't.*..p..s....~~~~~.t',
  'T....pppppp...~~~..T',
  't.........p......*.t',
  'T..*......p........T',
  't.........pppp..C..t',
  'T.....*............T',
  'tttttttttttttttttttt',
  'TTTTTTTTTTTTTTTTTTTT',
], {
  '.': ['grass', null, null, 0], '*': ['flowers', null, null, 0], p: ['path', null, null, 0], '~': ['water', null, null, 1], t: ['grass', 'treetop', null, 1], T: ['grass', 'trunk', null, 1],
  R: ['roof', null, null, 1], H: ['housewall', null, null, 1], W: ['housewall', 'window', null, 1], D: ['housewall', 'door', null, 0], s: ['grass', 'sign', null, 1], C: ['grass', 'chest', null, 1],
}, [
  object('door', 'Door of the house', 5, 4, door('house', 7, 7, 'up')),
  object('sign', 'Sign', 8, 6, page({ commands: [tell('Please be kind to the flowers.')] })),
  object('chest', 'Chest', 16, 10, ...chestPages), object('sam', 'Sam', 11, 8, ...sams),
])
const house = () => draw('house', 'House', [
  'vvvvvvvvvvvvvvv',
  'vwwwwwwwwwwwwwv',
  'vwwWwwwwwWwwSwv',
  'vb...........tv',
  'vB....rrr.....v',
  'v.....rrr.....v',
  'v.....rrr.....v',
  'v.............v',
  'vvvvvvvovvvvvvv',
  'vvvvvvvvvvvvvvv',
], {
  v: ['dark', null, null, 1], w: ['inwall', null, null, 1], W: ['inwall', 'window', null, 1], S: ['inwall', 'shelf', null, 1], '.': ['floor', null, null, 0], r: ['rug', null, null, 0],
  b: ['floor', 'bed_head', null, 1], B: ['floor', 'bed_foot', null, 1], t: ['floor', 'table', null, 1], o: ['floor', null, null, 0],
}, [
  object('way_out', 'Way out', 7, 8, door('garden', 5, 5, 'down')),
  object('shelf', 'Bookshelf', 12, 2, page({ commands: [tell('Books about gardens, and one about ghosts.')] })),
])

/** A new project and the files that belong to it. */
export function starter(id: StarterId, name: string): { project: Project; files: Map<string, Uint8Array> } {
  const p = emptyProject(name), files = new Map<string, Uint8Array>()
  if (id === 'empty') return { project: p, files }
  const add = (key: string, label: string, kind: 'picture' | 'sprite' | 'sheet' | 'tileset', img: Rgba) => {
    const base = { id: key, name: label, file: `assets/${key}.png` }; files.set(base.file, encodePng(img))
    p.assets.push((kind === 'picture' ? { ...base, kind, dither: true, colors: 239 } : kind === 'sprite' ? { ...base, kind, dither: false } : kind === 'sheet' ? { ...base, kind, frameWidth: 16, frameHeight: 32, stride: 8 } : { ...base, kind }) as Asset)
  }
  const talk = id !== 'map', walk = id !== 'novel'
  p.meta.title = { ...newTitle(name.slice(0, 14)), headingY: 4 }; p.meta.settings.title = true; p.meta.saves.slots = 1; p.meta.menuScene = 'menu'
  if (talk) {
    add('room', 'Room', 'picture', room()); add('evening', 'Evening', 'picture', evening()); p.meta.title.picture = 'evening'
    for (const [who, look] of [['robin', robin], ['sam', sam]] as const) for (const mood of ['neutral', 'worried', 'smile'] as const) add(`${who}_${mood}`, `${who === 'robin' ? 'Robin' : 'Sam'} ${mood}`, 'sprite', bust(look, mood))
  }
  for (const [who, label, color] of [...(talk ? [['robin', 'Robin', '#f0a070']] as const : []), ['sam', 'Sam', '#88b8e8']] as const)
    p.characters.push({ id: who, name: label, displayName: label, color, expressions: talk ? ['neutral', 'worried', 'smile'].map((m) => ({ id: m, name: m[0]!.toUpperCase() + m.slice(1), asset: `${who}_${m}` })) : [] })
  if (walk) { add('tiles', 'Tiles', 'tileset', tiles()); add('walk_player', 'Player walking', 'sheet', sheet(robin)); add('walk_sam', 'Sam walking', 'sheet', sheet(sam)); p.meta.player.sheet = 'walk_player' }
  const look = talk ? 'neutral' : '', happy = talk ? 'smile' : ''
  const menu = { id: 'menu', name: 'START menu', commands: [note('Opens when the player presses START. See Project Settings.'), choice(
    ['Back', []], ['Save', [c('saveGame', { saved: [tell('Saved.')], failed: [tell('The game could not be saved.')] })]], ['Load', [c('loadGame', { failed: [tell('There is no saved game yet.')] })]], ['Settings', [c('settingsMenu')]])] }
  const samSprite = { sheet: 'walk_sam', solid: true, facePlayer: true }
  const opening = [c('background', { picture: 'room', transition: 'fade' }), c('showCharacter', { character: 'robin', expression: 'neutral', position: 'left', entrance: 'from left' }), c('showCharacter', { character: 'sam', expression: 'neutral', position: 'right', entrance: 'from right' })]

  if (id === 'novel') {
    p.variables.push({ id: 'courage', name: 'Courage', kind: 'number', initial: 0, note: 'Decides the ending.' })
    p.scenes = [{ id: 'opening', name: 'Opening', commands: [note('The game starts here. Click a line to change it, or pick a command on the right to add one.'), ...opening,
      say('robin', 'smile', 'You came! I was not sure you would.'), say('sam', 'neutral', 'You said it was important.'), say('robin', 'worried', 'There is a light on the hill. Every evening, at the same time. Will you come and look at it with me?'),
      choice(['Of course', [c('setVariable', { variable: 'courage', operation: 'add', value: 1 }), say('sam', 'smile', 'I would not miss it.')]], ['Is it safe?', [say('sam', 'worried', 'What if it is somebody who wants to be left alone?'), say('robin', 'neutral', 'Then we will say sorry, and go home.')]]),
      c('hideCharacter', {}), c('gotoScene', { scene: 'hill' })] },
    { id: 'hill', name: 'On the hill', commands: [c('background', { picture: 'evening', transition: 'fade' }), tell('The path is longer than it looks from the window.'), note('The condition asks what the player chose earlier.'),
      c('if', { condition: { op: 'ge', args: [is('courage'), 1] }, then: [c('gotoScene', { scene: 'ending_light' })], else: [c('gotoScene', { scene: 'ending_home' })] })] },
    { id: 'ending_light', name: 'Ending: the light', commands: [c('showCharacter', { character: 'sam', expression: 'smile', position: 'center' }), say('sam', 'smile', 'Look, Robin. It is only the sun in an old window.'), tell('They stayed until it was gone.'), c('hideCharacter', {}), c('fade', {}), c('endGame')] },
    { id: 'ending_home', name: 'Ending: home again', commands: [c('showCharacter', { character: 'robin', expression: 'neutral', position: 'center' }), say('robin', 'neutral', 'It is getting dark. Tomorrow, then?'), tell('The light went out before anybody saw what it was.'), c('hideCharacter', {}), c('fade', {}), c('endGame')] }, menu]
  } else if (id === 'map') {
    p.variables.push({ id: 'coins', name: 'Coins', kind: 'number', initial: 0 }, { id: 'chest_open', name: 'Chest is open', kind: 'flag', initial: 0 })
    p.maps = [garden([page({ ...samSprite, movement: 'wander', commands: [say('sam', look, 'Hello! Have you seen the chest by the pond?')] }), page({ ...samSprite, condition: is('chest_open'), movement: 'wander', commands: [say('sam', happy, '{coins} coins! Do not spend them all at once.')] })],
      [page({ commands: [c('setVariable', { variable: 'coins', operation: 'add', value: 5 }), c('setVariable', { variable: 'chest_open', value: 1 }), tell('There are 5 coins in the chest.')] }), page({ condition: is('chest_open'), commands: [tell('The chest is empty.')] })]), house()]
    p.scenes = [{ id: 'opening', name: 'Opening', commands: [note('The game starts here and goes straight to the map.'), c('changeMap', { map: 'house', x: 7, y: 5, direction: 'down' })] }, menu]
  } else {
    p.variables.push({ id: 'asked', name: 'Sam has asked', kind: 'flag', initial: 0 }, { id: 'has_lantern', name: 'Has the lantern', kind: 'flag', initial: 0 })
    p.maps = [garden([page({ ...samSprite, commands: [c('callScene', { scene: 'sam_asks' })] }), page({ ...samSprite, condition: is('asked'), commands: [say('sam', look, 'The lantern should be in the chest by the pond.')] }), page({ ...samSprite, condition: is('has_lantern'), commands: [c('gotoScene', { scene: 'ending' })] })],
      [page({ commands: [tell('The chest is locked. Sam may know more.')] }), page({ condition: is('asked'), commands: [c('setVariable', { variable: 'has_lantern', value: 1 }), tell('You have found the {color accent}lantern{color text}.')] }), page({ condition: is('has_lantern'), commands: [tell('The chest is empty.')] })]), house()]
    p.scenes = [{ id: 'opening', name: 'Opening', commands: [note('The game starts here, as a conversation, and then goes on to the map.'), ...opening,
      say('sam', 'worried', 'It is getting dark, and I cannot find the lantern anywhere.'), say('robin', 'neutral', 'Wait for me in the garden. I will help you look.'), c('hideCharacter', {}), c('changeMap', { map: 'house', x: 7, y: 5, direction: 'down' })] },
    { id: 'sam_asks', name: 'Sam asks for help', commands: [note('Called from the object Sam in the garden. Afterwards the game returns to the map.'), c('background', { picture: 'evening', transition: 'fade' }), c('showCharacter', { character: 'sam', expression: 'neutral', position: 'center' }),
      say('sam', 'neutral', 'I think I put it in the chest by the pond. Here, take the key.'), c('setVariable', { variable: 'asked', value: 1 }), c('hideCharacter', {}), c('enterExploration')] },
    { id: 'ending', name: 'Ending', commands: [c('background', { picture: 'evening', transition: 'fade' }), c('showCharacter', { character: 'sam', expression: 'smile', position: 'center' }), say('sam', 'smile', 'You found it! Now we can see where we are going.'), tell('And so they went.'), c('hideCharacter', {}), c('fade', {}), c('endGame')] }, menu]
  }
  if (walk) { const g = p.maps[0]!, open = id === 'map' ? 'chest_open' : 'has_lantern'; g.patches = [{ id: 'chest_open', name: 'The chest is open', condition: is(open), cells: [{ layer: 'detail', x: 16, y: 10, tile: T.chest_open! }] }] }
  return { project: p, files }
}
