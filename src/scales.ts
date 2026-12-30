import process from 'node:process'
import type { HeaderPart } from './header.js'
import { NOTE_NAMES } from './instrument.js'

/**
Scales to play in, by name or by the instrument that has them, and the one
the app is kept to: `playKey`. In a jam it is the same for every app.
*/
export type Scale = {
  /**
  The pitch class it starts on, 0 = C.
  */
  readonly root: number
  /**
  Its notes, in semitones above the root, from 0 up.
  */
  readonly steps: readonly number[]
  /**
  What to call it: `D celtic`. `parseScale` reads it back.
  */
  readonly name: string
}

type Kind = {
  readonly name: string
  readonly steps: readonly number[]
  readonly also?: readonly string[]
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11] as const
const MINOR = [0, 2, 3, 5, 7, 8, 10] as const
const DORIAN = [0, 2, 3, 5, 7, 9, 10] as const
const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10] as const
const LYDIAN = [0, 2, 4, 6, 7, 9, 11] as const
const MIXOLYDIAN = [0, 2, 4, 5, 7, 9, 10] as const
const MAJOR_PENTATONIC = [0, 2, 4, 7, 9] as const
const MINOR_PENTATONIC = [0, 3, 5, 7, 10] as const
const HIRAJOSHI = [0, 2, 3, 7, 8] as const

/**
The scales known by name, the usual ones first.
*/
export const SCALE_KINDS: readonly Kind[] = [
  { name: 'major', steps: MAJOR, also: ['maj', 'ionian', 'sabye'] },
  {
    name: 'minor',
    steps: MINOR,
    also: ['min', 'm', 'aeolian', 'natural minor', 'kurd', 'annaziska'],
  },
  { name: 'dorian', steps: DORIAN },
  { name: 'phrygian', steps: PHRYGIAN },
  { name: 'lydian', steps: LYDIAN },
  { name: 'mixolydian', steps: MIXOLYDIAN },
  { name: 'locrian', steps: [0, 1, 3, 5, 6, 8, 10] },
  { name: 'harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  { name: 'melodic minor', steps: [0, 2, 3, 5, 7, 9, 11] },
  {
    name: 'major pentatonic',
    steps: MAJOR_PENTATONIC,
    also: ['pentatonic', 'major pent'],
  },
  { name: 'minor pentatonic', steps: MINOR_PENTATONIC, also: ['minor pent'] },
  { name: 'blues', steps: [0, 3, 5, 6, 7, 10], also: ['minor blues'] },
  { name: 'major blues', steps: [0, 2, 3, 4, 7, 9] },
  {
    name: 'celtic',
    steps: [0, 2, 3, 5, 7, 10],
    also: ['amara', 'celtic minor'],
  },
  { name: 'pygmy', steps: [0, 2, 3, 7, 10] },
  { name: 'integral', steps: [0, 2, 3, 7, 8, 10] },
  { name: 'hijaz', steps: [0, 1, 4, 5, 7, 8, 10], also: ['phrygian dominant'] },
  {
    name: 'double harmonic',
    steps: [0, 1, 4, 5, 7, 8, 11],
    also: ['byzantine'],
  },
  { name: 'hirajoshi', steps: HIRAJOSHI, also: ['akebono'] },
  { name: 'insen', steps: [0, 1, 5, 7, 10], also: ['in sen'] },
  { name: 'whole tone', steps: [0, 2, 4, 6, 8, 10] },
]

type Instrument = {
  readonly name: string
  readonly also?: readonly string[]
  /**
  The key it is taken to be in when none is named.
  */
  readonly root: number
  readonly steps: readonly number[]
  /**
  It plays every note, so the key is the player's choice, not its own.
  */
  readonly everyNote?: true
}

/**
Instruments by name, with the notes each has. Those with every note start in
a major key that is easy on them.
*/
export const SCALE_INSTRUMENTS: readonly Instrument[] = [
  { name: 'harmonica', also: ['harp', 'blues harp'], root: 0, steps: MAJOR },
  { name: 'minor harmonica', also: ['minor harp'], root: 9, steps: MINOR },
  {
    name: 'tin whistle',
    also: ['whistle', 'penny whistle'],
    root: 2,
    steps: MAJOR,
  },
  {
    name: 'native american flute',
    also: ['native flute', 'naf'],
    root: 9,
    steps: MINOR_PENTATONIC,
  },
  { name: 'bansuri', root: 4, steps: MAJOR },
  { name: 'ocarina', root: 0, steps: MAJOR },
  { name: 'pan flute', also: ['pan pipes', 'panpipes'], root: 7, steps: MAJOR },
  { name: 'kalimba', also: ['thumb piano'], root: 0, steps: MAJOR },
  { name: 'tongue drum', root: 0, steps: MAJOR_PENTATONIC },
  { name: 'dulcimer', root: 2, steps: MIXOLYDIAN },
  { name: 'koto', root: 2, steps: HIRAJOSHI },
  {
    name: 'ukulele',
    also: ['uke', 'ukelele'],
    root: 0,
    steps: MAJOR,
    everyNote: true,
  },
  { name: 'guitar', root: 7, steps: MAJOR, everyNote: true },
  { name: 'violin', also: ['fiddle'], root: 2, steps: MAJOR, everyNote: true },
  { name: 'flute', root: 2, steps: MAJOR, everyNote: true },
  { name: 'recorder', root: 0, steps: MAJOR, everyNote: true },
]

/**
The positions a harmonica is played in: how far above its own key the tune's
is, and the scale that makes of its notes.
*/
const POSITIONS: ReadonlyMap<string, readonly [number, readonly number[]]> =
  new Map([
    ['1st', [0, MAJOR]],
    ['2nd', [7, MIXOLYDIAN]],
    ['3rd', [2, DORIAN]],
    ['4th', [9, MINOR]],
    ['5th', [4, PHRYGIAN]],
    ['12th', [5, LYDIAN]],
  ])

const LETTERS: Readonly<Record<string, number>> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
}

const inOctave = (note: number): number => ((note % 12) + 12) % 12

const FLAT_NAMES = [
  'C',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'Gb',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
]

const USUAL_NAMES = FLAT_NAMES.with(1, 'C#').with(6, 'F#')

/**
A note as `D`, `f#`, `Bb` or `A3` names it: its pitch class.
*/
const readNote = (text: string): number | undefined => {
  const { letter, sign } =
    /^(?<letter>[a-g])(?<sign>[#b♭♯]?)-?\d?$/iv.exec(text)?.groups ?? {}
  if (letter === undefined) {
    return undefined
  }

  const shift = sign === '' ? 0 : sign === '#' || sign === '♯' ? 1 : -1
  return inOctave(LETTERS[letter.toLowerCase()]! + shift)
}

const named = <T extends { name: string; also?: readonly string[] }>(
  items: readonly T[],
  text: string
): T | undefined =>
  items.find(({ name, also = [] }) => name === text || also.includes(text))

const sameSteps = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((step, index) => step === b[index])

/**
Names a scale's notes: with flats where the major key next to it has them, and
F# rather than Gb.
*/
const nameNotes = (root: number, steps: readonly number[]) => {
  const inMinor = steps.includes(3) && !steps.includes(4)
  const flats = [1, 3, 5, 8, 10].includes(inOctave(root + (inMinor ? 3 : 0)))
  return (note: number): string =>
    (flats ? FLAT_NAMES : NOTE_NAMES)[inOctave(note)]!
}

/**
Names notes the way a scale spells them: `Bb` in F major, `A#` in B major.
Without a scale, with flats where they are usual.
*/
export const noteSpelling = (scale?: Scale): ((note: number) => string) =>
  scale === undefined
    ? (note) => USUAL_NAMES[inOctave(note)]!
    : nameNotes(scale.root, scale.steps)

/**
Name a scale by its notes, and spell its root as it is usually written.
*/
const scaleOf = (root: number, steps: readonly number[]): Scale => {
  const kind = SCALE_KINDS.find((each) => sameSteps(each.steps, steps))
  const nameOf = nameNotes(root, steps)
  return {
    root,
    steps,
    name:
      kind === undefined
        ? steps.map((step) => nameOf(root + step)).join(' ')
        : `${nameOf(root)} ${kind.name}`,
  }
}

/**
Read a scale: `D celtic`, `Am`, `F#`, an instrument such as `D whistle` or
`C harmonica 2nd` (the key the harmonica is marked with, and the position it is
played in), or the notes themselves, the main one first, as in
`D3 A3 C4 D4 E4 F4 G4`. Undefined for anything else.
*/
export const parseScale = (text: string): Scale | undefined => {
  const words = text
    .trim()
    .toLowerCase()
    .replaceAll(/[,\-\/]+/gv, ' ')
    .split(/\s+/v)
    .filter((word) => word !== '')
  const notes = words.map((word) => readNote(word))
  if (words.length > 2 && !notes.includes(undefined)) {
    const root = notes[0]!
    const steps = [...new Set(notes.map((note) => inOctave(note! - root)))]
    return steps.length < 3
      ? undefined
      : scaleOf(
          root,
          steps.toSorted((a, b) => a - b)
        )
  }

  // `Am` and `F#m`, in one word.
  const short = /^(?<note>[a-g][#b♭♯]?)(?<rest>m|min|maj)$/v.exec(
    words[0] ?? ''
  )?.groups
  if (short !== undefined && words.length === 1) {
    words.splice(0, 1, short['note']!, short['rest']!)
  }

  const root = readNote(words[0] ?? '')
  const rest = root === undefined ? words : words.slice(1)
  if (rest.length === 0) {
    return root === undefined ? undefined : scaleOf(root, MAJOR)
  }

  const position = POSITIONS.get(rest.at(-1)!)
  const what = (position === undefined ? rest : rest.slice(0, -1)).join(' ')
  const instrument = named(SCALE_INSTRUMENTS, what)
  if (instrument !== undefined) {
    const from = root ?? instrument.root
    if (position === undefined) {
      return scaleOf(from, instrument.steps)
    }

    const [above, steps] = position
    return instrument.name === 'harmonica'
      ? scaleOf(inOctave(from + above), steps)
      : undefined
  }

  const kind =
    position === undefined && root !== undefined
      ? named(SCALE_KINDS, what)
      : undefined
  return kind && scaleOf(root!, kind.steps)
}

/**
Whether a MIDI note is in the scale, in any octave.
*/
export const inScale = (note: number, { root, steps }: Scale): boolean =>
  steps.includes(inOctave(note - root))

/**
The nearest note in the scale. Of two as near, the lower.
*/
export const fitToScale = (note: number, scale: Scale): number => {
  for (let away = 0; away < 12; away++) {
    for (const near of [note - away, note + away]) {
      if (near >= 0 && near <= 127 && inScale(near, scale)) {
        return near
      }
    }
  }

  return note
}

/**
The names of a scale's notes, from its root up.
*/
export const scaleNotes = ({ root, steps }: Scale): string[] => {
  const nameOf = nameNotes(root, steps)
  return steps.map((step) => nameOf(root + step))
}

/**
The keys of harmonica that have every note of a scale, for someone who wants
to play along: `C` and `F` for D celtic.
*/
export const harmonicasFor = ({ root, steps }: Scale): string[] =>
  Array.from({ length: 12 }, (_, key) => key)
    .filter((key) =>
      steps.every((step) =>
        (MAJOR as readonly number[]).includes(inOctave(root + step - key))
      )
    )
    .map((key) => FLAT_NAMES[key]!)

/**
Names the scale an app starts in, as `parseScale` reads it. tmusic sets it for
every app in a jam.
*/
export const KEY_VARIABLE = 'TSOUNDKIT_KEY'

/**
The scale what is played is kept to, or none. One for the whole app.
*/
export class PlayKey {
  private value: Scale | undefined
  private readonly listeners = new Set<() => void>()

  constructor(text = '') {
    this.value = parseScale(text)
  }

  get scale(): Scale | undefined {
    return this.value
  }

  /**
  Its name, or an empty string without one.
  */
  get text(): string {
    return this.value?.name ?? ''
  }

  /**
  Change it, to a scale `parseScale` reads, or to none with an empty string.
  Returns whether it could be read.
  */
  set(text: string): boolean {
    const scale = parseScale(text)
    if (scale === undefined && text.trim() !== '') {
      return false
    }

    if (scale?.name !== this.value?.name) {
      this.value = scale
      for (const listener of this.listeners) {
        listener()
      }
    }

    return true
  }

  /**
  The note to play for a key: the nearest in the scale, or as it is without
  one.
  */
  fit(note: number): number {
    return this.value === undefined ? note : fitToScale(note, this.value)
  }

  /**
  The notes to play for a chord, each once.
  */
  fitAll(notes: readonly number[]): number[] {
    return [...new Set(notes.map((note) => this.fit(note)))]
  }

  /**
  Whether a note is one of its own. All are without a scale.
  */
  has(note: number): boolean {
    return this.value === undefined || inScale(note, this.value)
  }

  /**
  Hear when it changes. Returns a function that stops listening.
  */
  listen(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const playKey = new PlayKey(process.env[KEY_VARIABLE])

/**
Why a `--key` can't be used, worded to follow its name, or undefined.
*/
export const keyReason = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' || parseScale(value) !== undefined
    ? undefined
    : 'must be a scale such as "D celtic" or "Am", an instrument such as "C harmonica", or its notes, as in "D E F G A C"'

/**
Start in the key a `--key` flag names, over the one tmusic set. Returns what is
wrong with it, or undefined when it is fine or wasn't typed.
*/
export const startInKey = (value: string | undefined): string | undefined => {
  const reason = keyReason(value)
  if (reason !== undefined) {
    return `--key ${reason}`
  }

  if (value !== undefined) {
    playKey.set(value)
  }

  return undefined
}

/**
What to say when the key changes.
*/
export const keyText = (): string =>
  playKey.scale === undefined
    ? 'Any key: every note plays as it is'
    : `Key: ${playKey.text} (${scaleNotes(playKey.scale).join(' ')})`

/**
The header part that names the key what is played is kept to. Nothing without
one.
*/
export const keyPart = (): HeaderPart | undefined =>
  playKey.scale && {
    text: `key: ${playKey.text}`,
    short: playKey.text,
    shorten: 4,
    // What it plays depends on it, so nearly everything else goes first.
    drop: 0.5,
    color: 'link',
  }
