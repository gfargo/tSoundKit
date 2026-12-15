import { noise } from './dsp.js'

/**
An arpeggiator: hold some keys and it plays their notes one at a time, up,
down, in the order you pressed them or at random, across one to four
octaves. It only decides which note comes next; when each step falls is
up to the app's clock, so it stays on whatever beat grid the app keeps
(its own transport, or the shared sync grid).
*/

export const ARP_MODES = [
  'up',
  'down',
  'up-down',
  'down-up',
  'order',
  'random',
  'chord',
] as const
/**
`up-down` and `down-up` don't repeat the top and bottom notes; `order`
plays the keys in the order they were pressed; `chord` plays every held
note together on each step.
*/
export type ArpMode = (typeof ARP_MODES)[number]

export const ARP_RATES = [
  '1/4',
  '1/8',
  '1/8t',
  '1/16',
  '1/16t',
  '1/32',
] as const
export type ArpRate = (typeof ARP_RATES)[number]

/**
How many beats (quarter notes) one step of `rate` lasts: `1/8t` is an
eighth-note triplet, a third of a beat.
*/
export const arpRateBeats = (rate: ArpRate): number => {
  switch (rate) {
    case '1/4': {
      return 1
    }

    case '1/8': {
      return 1 / 2
    }

    case '1/8t': {
      return 1 / 3
    }

    case '1/16': {
      return 1 / 4
    }

    case '1/16t': {
      return 1 / 6
    }

    case '1/32': {
      return 1 / 8
    }
  }
}

export type ArpSettings = {
  mode: ArpMode
  rate: ArpRate
  /**
  How many octaves the pattern climbs, 1 to 4.
  */
  octaves: number
  /**
  How much of each step the note sounds, 0.05 to 1 (1 is tied into the
  next).
  */
  gate: number
  /**
  Keep playing after the keys are let go. The next key pressed with none
  held starts a new pattern; keys pressed while others are held add to it.
  */
  hold: boolean
}

export const DEFAULT_ARP: Readonly<ArpSettings> = Object.freeze({
  mode: 'up',
  rate: '1/16',
  octaves: 1,
  gate: 0.5,
  hold: false,
} satisfies ArpSettings)

const clampOctaves = (octaves: number): number =>
  Math.min(4, Math.max(1, Math.round(octaves)))

/**
Arp settings from JSON as saved, missing or wrong ones taken from
`DEFAULT_ARP`.
*/
export const parseArpSettings = (value: unknown): ArpSettings => {
  const settings: ArpSettings = { ...DEFAULT_ARP }
  if (typeof value !== 'object' || value === null) {
    return settings
  }

  const { mode, rate, octaves, gate, hold } = value as Record<string, unknown>
  if ((ARP_MODES as readonly unknown[]).includes(mode)) {
    settings.mode = mode as ArpMode
  }

  if ((ARP_RATES as readonly unknown[]).includes(rate)) {
    settings.rate = rate as ArpRate
  }

  if (typeof octaves === 'number' && Number.isFinite(octaves)) {
    settings.octaves = clampOctaves(octaves)
  }

  if (typeof gate === 'number' && Number.isFinite(gate)) {
    settings.gate = Math.min(1, Math.max(0.05, gate))
  }

  if (typeof hold === 'boolean') {
    settings.hold = hold
  }

  return settings
}

/**
The notes the pattern runs through, in order, for `keys` (in the order
they were pressed) and `settings`.
*/
export const arpPattern = (
  keys: readonly number[],
  mode: ArpMode,
  octaves: number
): number[] => {
  if (keys.length === 0) {
    return []
  }

  const sorted = [...new Set(keys)].toSorted((a, b) => a - b)
  const span = clampOctaves(octaves)
  const across = (notes: readonly number[]) => {
    const out: number[] = []
    for (let octave = 0; octave < span; octave++) {
      for (const note of notes) {
        out.push(note + octave * 12)
      }
    }

    return out
  }

  switch (mode) {
    case 'up':
    case 'random':
    case 'chord': {
      return across(sorted)
    }

    case 'down': {
      return across(sorted).toReversed()
    }

    case 'up-down': {
      const up = across(sorted)
      return up.length < 3 ? up : [...up, ...up.slice(1, -1).toReversed()]
    }

    case 'down-up': {
      const down = across(sorted).toReversed()
      return down.length < 3
        ? down
        : [...down, ...down.slice(1, -1).toReversed()]
    }

    case 'order': {
      return across([...new Set(keys)])
    }
  }
}

/**
Plays held keys one step at a time. Call `press` and `release` as keys go
down and up, and `next` on every step of the clock for the notes to play
on it (none when nothing is held).
*/
export class Arpeggiator {
  settings: ArpSettings
  /**
  Keys down now, in the order pressed.
  */
  private readonly down: number[] = []
  /**
  The keys the pattern plays: the ones held, or with hold on, the last
  ones held.
  */
  private pool: number[] = []
  private step = 0
  private readonly random: () => number

  constructor(settings: ArpSettings = DEFAULT_ARP, seed = 1) {
    this.settings = { ...settings }
    this.random = noise(seed)
  }

  /**
  The keys the pattern is playing, in the order pressed.
  */
  get notes(): readonly number[] {
    return this.pool
  }

  get active(): boolean {
    return this.pool.length > 0
  }

  press(note: number): void {
    if (this.down.includes(note)) {
      return
    }

    // With hold on, a press with no key down starts a new pattern.
    if (this.down.length === 0 && this.settings.hold) {
      this.pool = []
      this.step = 0
    }

    if (this.pool.length === 0) {
      this.step = 0
    }

    this.down.push(note)
    if (!this.pool.includes(note)) {
      this.pool.push(note)
    }
  }

  release(note: number): void {
    const index = this.down.indexOf(note)
    if (index === -1) {
      return
    }

    this.down.splice(index, 1)
    if (!this.settings.hold) {
      this.pool = this.pool.filter((key) => key !== note)
    }
  }

  /**
  Hold switched off lets go of the keys no longer down.
  */
  setHold(hold: boolean): void {
    this.settings = { ...this.settings, hold }
    if (!hold) {
      this.pool = this.pool.filter((key) => this.down.includes(key))
    }
  }

  /**
  Forget every key, held or latched.
  */
  clear(): void {
    this.down.length = 0
    this.pool = []
    this.step = 0
  }

  /**
  Start the pattern again from its first note on the next step.
  */
  restart(): void {
    this.step = 0
  }

  /**
  The notes for the next step.
  */
  next(): number[] {
    const { mode, octaves } = this.settings
    const pattern = arpPattern(this.pool, mode, octaves)
    if (pattern.length === 0) {
      return []
    }

    if (mode === 'chord') {
      this.step++
      return [...new Set(pattern)]
    }

    if (mode === 'random') {
      this.step++
      const pick = Math.floor(((this.random() + 1) / 2) * pattern.length)
      return [pattern[Math.min(pattern.length - 1, pick)]!]
    }

    // Keeps its place when keys change, so adding a note mid-run doesn't
    // send the pattern back to the start.
    const note = pattern[this.step % pattern.length]!
    this.step++
    return [note]
  }
}
