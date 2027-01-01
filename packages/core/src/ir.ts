/** Shared intermediate representation: a flat list of operations and labels.
 *  Every authoring interface lowers to this; encode() turns it into bytecode. */

/** Operand signature per opcode, in runtime enum order (rv_format.h).
 *  b=u8 h=u16/s16 w=32-bit l=label. tests/format.test.ts checks the order. */
export const OPS = {
  END: '', WAIT: 'h', PUSH: 'w', LOAD: 'h', STORE: 'h', POP: '',
  ADD: '', SUB: '', MUL: '', DIV: '', MOD: '', NEG: '', NOT: '', AND: '', OR: '',
  EQ: '', NE: '', LT: '', LE: '', GT: '', GE: '', RAND: '',
  JMP: 'l', JZ: 'l', CALL: 'h', RET: '', GOTO: 'h',
  SAY: 'hhb', CHOICE_BEGIN: '', CHOICE_ADD: 'hb', CHOICE_SHOW: 'hb', HIDE_BOX: '', TEXT_SPEED: 'b',
  PICTURE: 'h', SHOW: 'hhhhbhh', HIDE: 'h', EXPRESSION: 'hh', MOVE: 'hhhhb',
  FADE: 'bbh', FLASH: 'h', SHAKE: 'bh', MAP: 'hhhb', EXPLORE: '', NARRATIVE: '',
  WALK: 'bbbb', FACE: 'bb', TELEPORT: 'bhh', END_GAME: '',
  SAVE: 'b', HAS_SAVE: 'b', RESTORE: 'b',
  MUSIC: 'hh', MUSIC_VOLUME: 'bh', SOUND: 'hbb',
  LAYER: 'hb', VISIBLE: 'bb', TILE: 'hbhh', CAMERA: 'bhhhb', INTERACT: 'b', SKIP_ENTER: '',
  CAPTION: 'hbb', MENU_AT: 'bb', LANGUAGE: '', HAS_LANGUAGE: '',
  PREF: 'b', SET_PREF: 'b', MENU_TURN: 'bb', SEEN: 'b', BROWSE: '', FILTER: 'bbbhh', WEATHER: 'bb', WAVE: 'bbbbh', CYCLE: 'b',
  FLICKER: 'bbbbh', BLACKOUT: 'bh', BLINK: 'hhbh', SLIDE: 'bbhh', GLITCH: 'bbbh', PREPARE: 'hb', AMBIENT: 'bhbbh',
} as const
export type OpName = keyof typeof OPS
const NAMES = Object.keys(OPS) as OpName[]

export interface Label { offset: number }
export type IrItem = { op: OpName; args: (number | Label)[]; source?: string } | { label: Label }

export class Code {
  bytes: number[] = []
  /** Code offset -> command id, for execution highlighting. */
  sourceMap: [number, string][] = []

  /** Appends `items`; returns the offset where they start. */
  encode(items: IrItem[]): number {
    const start = this.bytes.length, fixups: [number, Label][] = []
    let last: string | undefined
    for (const it of items) {
      if ('label' in it) { it.label.offset = this.bytes.length; continue }
      if (it.source !== last) { this.sourceMap.push([this.bytes.length, it.source ?? '']); last = it.source }
      this.bytes.push(NAMES.indexOf(it.op))
      const sig = OPS[it.op]
      if (sig.length !== it.args.length) throw new Error(`IR: ${it.op} expects ${sig.length} operands, got ${it.args.length}`)
      it.args.forEach((a, i) => {
        if (typeof a === 'object') { fixups.push([this.bytes.length, a]); this.bytes.push(0, 0, 0, 0); return }
        const n = sig[i] === 'b' ? 1 : sig[i] === 'h' ? 2 : 4
        const lo = n === 4 ? -(2 ** 31) : n === 2 ? -32768 : 0, hi = 2 ** (8 * n) - 1
        if (!Number.isInteger(a) || a < lo || a > hi) throw new Error(`IR: operand ${a} out of range for ${it.op}`)
        for (let k = 0; k < n; k++) this.bytes.push((a >> (8 * k)) & 255)
      })
    }
    for (const [at, l] of fixups) {
      if (l.offset < 0) throw new Error('IR: unplaced label')
      for (let k = 0; k < 4; k++) this.bytes[at + k] = (l.offset >> (8 * k)) & 255
    }
    return start
  }
}
