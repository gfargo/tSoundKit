import type { LoadedSliceSet, Range } from './slices.js'
import { resample } from './wav.js'

/**
Note names in an octave, with sharps.
*/
export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const

/**
A MIDI note's name, with middle C (60) as `C4`: 61 is `C#4`, 57 is `A3`.
*/
export const noteName = (midi: number): string =>
  `${NOTE_NAMES[((midi % 12) + 12) % 12]!}${Math.floor(midi / 12) - 1}`

const LETTERS: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
}

/**
A note from its name (`C4`, `f#2`, `Bb3`, with middle C as `C4`) or its MIDI
number (`60`). Undefined for anything else, or a note outside 0 to 127.
*/
export const parseNoteName = (text: string): number | undefined => {
  const trimmed = text.trim()
  if (/^\d{1,3}$/v.test(trimmed)) {
    const number = Number(trimmed)
    return number <= 127 ? number : undefined
  }

  const match =
    /^(?<letter>[a-g])(?<accidental>[#b♭♯]?)(?<octave>-?\d)$/iv.exec(trimmed)
  if (!match?.groups) {
    return undefined
  }

  const { letter, accidental, octave } = match.groups
  const shift =
    accidental === '#' || accidental === '♯'
      ? 1
      : accidental === 'b' || accidental === '♭'
        ? -1
        : 0
  const midi =
    (Number(octave) + 1) * 12 + LETTERS[letter!.toLowerCase()]! + shift
  return midi >= 0 && midi <= 127 ? midi : undefined
}

/**
A MIDI note's frequency in Hz, with A4 (69) at 440.
*/
export const noteFrequency = (midi: number): number =>
  440 * 2 ** ((midi - 69) / 12)

/**
The MIDI note, with a fraction, nearest to a frequency.
*/
export const frequencyNote = (hertz: number): number =>
  69 + 12 * Math.log2(hertz / 440)

export type DetectedPitch = {
  frequency: number
  /**
  The nearest MIDI note.
  */
  note: number
  /**
  How far the sound is from that note, from -50 to 50 cents.
  */
  cents: number
  /**
  How clearly the sound has one pitch, from 0 (noise) to 1 (a pure tone).
  */
  clarity: number
}

export type DetectPitchOptions = {
  /**
  The lowest and highest notes to look for (default 24, C1, to 96, C7).
  */
  lowest?: number
  highest?: number
  /**
  How clear a pitch has to be to count, from 0 to 1 (default 0.7).
  */
  minClarity?: number
}

/**
Where a sound's attack peaks: the loudest point in the 100 ms after it
first gets near its full level, so silence before a note is skipped.
*/
const attackPeak = (data: Float32Array, sampleRate: number): number => {
  let loudest = 0
  for (const value of data) {
    loudest = Math.max(loudest, Math.abs(value))
  }

  let onset = data.findIndex((value) => Math.abs(value) >= loudest * 0.3)
  onset = Math.max(0, onset)
  const end = Math.min(data.length, onset + Math.round(sampleRate * 0.1))
  let at = onset
  let peak = 0
  for (let index = onset; index < end; index++) {
    const value = Math.abs(data[index]!)
    if (value <= peak) {
      continue
    }

    peak = value
    at = index
  }

  return at
}

/**
The difference function of `window` samples from `start`, for lags up to
`longest`, in its cumulative mean normalized form.
*/
const normalizedDifference = (
  data: Float32Array,
  { start, window, longest }: { start: number; window: number; longest: number }
): Float64Array => {
  const normalized = new Float64Array(longest + 1)
  normalized[0] = 1
  let running = 0
  for (let lag = 1; lag <= longest; lag++) {
    let sum = 0
    for (let index = start; index < start + window; index++) {
      const difference = data[index]! - data[index + lag]!
      sum += difference * difference
    }

    running += sum
    normalized[lag] = running === 0 ? 1 : (sum * lag) / running
  }

  return normalized
}

/**
The lag at the bottom of the first dip of `normalized` under `threshold`
from `shortest` up to `longest`, or -1 when there is none.
*/
const firstDip = (
  normalized: Float64Array,
  shortest: number,
  longest: number,
  threshold: number
): number => {
  for (let lag = shortest; lag < longest; lag++) {
    if (normalized[lag]! >= threshold) {
      continue
    }

    // Follow the dip down to its bottom.
    while (lag + 1 < longest && normalized[lag + 1]! < normalized[lag]!) {
      lag++
    }

    return lag
  }

  return -1
}

/**
The pitch of a sound, such as a sung or played note, or undefined when it
has none clear enough: a drum hit, noise or silence. Looks at a stretch just
after the sound's attack, where a note is steadiest, with the YIN method.
*/
export const detectPitch = (
  data: Float32Array,
  sampleRate: number,
  { lowest = 24, highest = 96, minClarity = 0.7 }: DetectPitchOptions = {}
): DetectedPitch | undefined => {
  const shortest = Math.max(2, Math.floor(sampleRate / noteFrequency(highest)))
  let longest = Math.ceil(sampleRate / noteFrequency(lowest))
  // Start a little after the attack.
  let start = attackPeak(data, sampleRate) + Math.round(sampleRate * 0.02)
  let window = Math.max(longest, Math.round(sampleRate * 0.03))
  if (start + window + longest > data.length) {
    start = Math.max(0, data.length - window - longest)
  }

  if (start + window + longest > data.length) {
    // A short sound: look for shorter periods over what there is.
    longest = Math.floor((data.length - start) / 2)
    window = longest
  }

  if (longest <= shortest + 2) {
    return undefined
  }

  let energy = 0
  for (let index = start; index < start + window; index++) {
    energy += data[index]! * data[index]!
  }

  if (energy / window < 1e-7) {
    return undefined
  }

  const normalized = normalizedDifference(data, { start, window, longest })
  const best = firstDip(normalized, shortest, longest, 1 - minClarity)
  if (best < 0) {
    return undefined
  }

  // Fit a parabola through the dip for a lag between samples.
  const before = normalized[best - 1]!
  const at = normalized[best]!
  const after = normalized[best + 1] ?? at
  const curve = before - 2 * at + after
  const lag = curve > 0 ? best + (before - after) / (2 * curve) : best
  const frequency = sampleRate / lag
  const exact = frequencyNote(frequency)
  const note = Math.round(exact)
  if (note < lowest - 1 || note > highest + 1) {
    return undefined
  }

  return {
    frequency,
    note,
    cents: Math.round((exact - note) * 100),
    clarity: Math.max(0, Math.min(1, 1 - at)),
  }
}

/**
Pitch a mono sound from the note it sounds at to another, the way a
sampler does: higher notes play it faster and shorter, lower ones slower
and longer. A result longer than `maxSeconds` is cut there with a short
fade.
*/
export const pitchSound = (
  sound: Float32Array,
  from: number,
  to: number,
  sampleRate: number,
  { maxSeconds = 12 }: { maxSeconds?: number } = {}
): Float32Array => {
  if (from === to) {
    return sound
  }

  const ratio = 2 ** ((to - from) / 12)
  // Only take as much of the sound as fits in maxSeconds once pitched.
  const keep = Math.min(
    sound.length,
    Math.ceil(maxSeconds * sampleRate * ratio) + 1
  )
  const source = keep < sound.length ? sound.subarray(0, keep) : sound
  const longest = Math.round(maxSeconds * sampleRate)
  const resampled = resample(source, sampleRate * ratio, sampleRate)
  const pitched =
    resampled.length > longest ? resampled.slice(0, longest) : resampled
  if (keep < sound.length) {
    const fade = Math.min(pitched.length, Math.round(sampleRate * 0.01))
    for (let index = 0; index < fade; index++) {
      pitched[pitched.length - 1 - index]! *= index / fade
    }
  }

  return pitched
}

/**
A sound that can repeat while a key is held: it plays from its start, and
once it reaches its end goes round again from `loopFrom`, until the key is
let go.
*/
export type LoopedSound = {
  sound: Float32Array
  loopFrom: number
}

export type LoopSoundOptions = {
  /**
  Seconds over which the end of the loop blends into the sound just before
  its start, so going round doesn't click (default 0.03). Shorter when the
  loop, or what comes before it, is shorter.
  */
  crossfade?: number
}

/**
The shortest loop that repeats, in seconds. Anything shorter buzzes.
*/
const MIN_LOOP_SECONDS = 0.005

/**
A sound made ready to repeat `loop` (frames of `sound`) while a key is held:
the sound up to the loop's end, with that end blended into what comes just
before the loop's start, so the jump back is smooth. Undefined for a loop
outside the sound or too short to repeat.
*/
export const loopSound = (
  sound: Float32Array,
  loop: Range,
  sampleRate: number,
  { crossfade = 0.03 }: LoopSoundOptions = {}
): LoopedSound | undefined => {
  const start = Math.round(loop.start)
  const end = Math.min(sound.length, Math.round(loop.end))
  const length = end - start
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    length < Math.max(2, Math.round(MIN_LOOP_SECONDS * sampleRate))
  ) {
    return undefined
  }

  const fade = Math.max(
    0,
    Math.min(Math.round(crossfade * sampleRate), start, Math.floor(length / 2))
  )
  const looped = sound.slice(0, end)
  for (let index = 0; index < fade; index++) {
    // Equal power, so the level holds through the blend whether or not the
    // two sides line up.
    const angle = (((index + 0.5) / fade) * Math.PI) / 2
    const at = end - fade + index
    looped[at] =
      sound[at]! * Math.cos(angle) +
      sound[start - fade + index]! * Math.sin(angle)
  }

  return { sound: looped, loopFrom: start }
}

/**
Pitch a looped sound like `pitchSound`, keeping its loop. The loop's end is
pitched with the loop's start after it, as it is heard, so the resampling
doesn't soften the seam. Undefined when the pitched loop would end past
`maxSeconds`.
*/
const pitchLooped = (
  { sound, loopFrom }: LoopedSound,
  {
    from,
    to,
    sampleRate,
    maxSeconds,
  }: { from: number; to: number; sampleRate: number; maxSeconds: number }
): LoopedSound | undefined => {
  const ratio = 2 ** ((to - from) / 12)
  const end = Math.round(sound.length / ratio)
  if (end > Math.round(maxSeconds * sampleRate)) {
    return undefined
  }

  if (from === to) {
    return { sound, loopFrom }
  }

  // Enough of the loop again after its end for the resampler's filter.
  const loop = sound.subarray(loopFrom)
  const tail = Math.ceil(128 * Math.max(1, ratio))
  const extended = new Float32Array(sound.length + tail)
  extended.set(sound)
  for (let index = 0; index < tail; index++) {
    extended[sound.length + index] = loop[index % loop.length]!
  }

  const pitched = resample(extended, sampleRate * ratio, sampleRate).slice(
    0,
    end
  )
  const start = Math.round(loopFrom / ratio)
  return start < pitched.length - 1
    ? { sound: pitched, loopFrom: start }
    : undefined
}

/**
How an instrument plays a set: `pitched` plays a slice at every key, higher
or lower from its own note; `keys` puts each slice on a key of its own, in
order, at its own pitch. Slices named "1", "2", ... keep their own keys,
so one missing from a set leaves its key silent.
*/
export type InstrumentMode = 'pitched' | 'keys'

export type InstrumentSlice = {
  sound: Float32Array
  /**
  Its number in the set, "1" for the first, as `loadSliceSet` names it.
  In `keys` mode it picks the slice's key.
  */
  name?: string
  /**
  The MIDI note the slice sounds at, where it's known.
  */
  note?: number
  /**
  The part of the slice that repeats while a key is held, in frames of
  `sound`, where one is marked.
  */
  loop?: Range
}

/**
A note from `SampledInstrument.noteFor`: its sound, and where that repeats
from while the key is held, for a slice with a loop.
*/
export type SampledNote = {
  sound: Float32Array
  /**
  Once the sound reaches its end, it goes round again from here until the
  key is let go. Without it the sound plays once.
  */
  loopFrom?: number
}

type Zone = { sound: Float32Array; note: number; loop?: Range }

export type SampledInstrumentOptions = {
  /**
  The rate the slices are at, and the sounds come out at.
  */
  sampleRate: number
  mode?: InstrumentMode
  /**
  For `pitched`: play only this slice (0 for the first). Without it each key
  plays the slice whose note is nearest, so a set with several notes covers
  the keyboard in zones; slices with no note are left out, unless none has
  one, when the first slice plays.
  */
  slice?: number
  /**
  For `pitched`: the note a slice with no note of its own is taken to be at
  (default 60, middle C).
  */
  root?: number
  /**
  For `keys`: the key the first slice is on (default 48, C3).
  */
  firstNote?: number
  /**
  For `pitched`: how many semitones a slice is pitched at most, up or down
  (default 36). Keys further away play nothing.
  */
  range?: number
  /**
  The longest a pitched sound is kept, in seconds (default 12).
  */
  maxSeconds?: number
  /**
  How many pitched sounds are kept for reuse (default 64).
  */
  cacheSize?: number
  /**
  Seconds over which a loop's end blends into its start (default 0.03).
  */
  crossfade?: number
}

/**
Keep `key` as the most recently used, and drop the oldest past `size`.
*/
const remember = <Value>(
  cache: Map<number, Value>,
  key: number,
  value: Value,
  size: number
): Value => {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > size) {
    cache.delete(cache.keys().next().value!)
  }

  return value
}

/**
A playable instrument made from slices: a sound for each MIDI note, made on
first use and kept for the next. For a keyboard app (tPiano), a bass line
(tBass) or a pitched track (tBand).

`soundFor` gives a note's whole slice, played once. `noteFor` gives the same
note ready to hold: for a slice with a loop, the sound up to the loop's end
and where it repeats from, so a held key keeps it ringing. The player repeats
it until the key is let go, then fades it with its own release.
*/
export class SampledInstrument {
  readonly mode: InstrumentMode
  readonly sampleRate: number
  readonly firstNote: number
  readonly range: number
  readonly #zones: Zone[]
  readonly #keys: ReadonlyMap<number, Zone>
  readonly #span: number
  readonly #maxSeconds: number
  readonly #cacheSize: number
  readonly #crossfade: number
  readonly #cache = new Map<number, Float32Array | undefined>()
  readonly #held = new Map<number, SampledNote>()
  readonly #looped = new Map<Zone, LoopedSound | undefined>()

  constructor(
    slices: readonly InstrumentSlice[],
    {
      sampleRate,
      mode = 'pitched',
      slice,
      root = 60,
      firstNote = 48,
      range = 36,
      maxSeconds = 12,
      cacheSize = 64,
      crossfade = 0.03,
    }: SampledInstrumentOptions
  ) {
    this.mode = mode
    this.sampleRate = sampleRate
    this.firstNote = firstNote
    this.range = range
    // Slices keep the key of their number, so a missing one leaves a gap
    // and the rest stay put. Without numbers they go in order.
    const places = slices.map((each) => Number(each.name))
    const numbered =
      places.every((place) => Number.isSafeInteger(place) && place >= 1) &&
      new Set(places).size === places.length
    const zoneOf = (each: InstrumentSlice, note: number): Zone =>
      each.loop === undefined
        ? { sound: each.sound, note }
        : { sound: each.sound, note, loop: each.loop }
    this.#keys = new Map(
      slices.map((each, index) => [
        numbered ? places[index]! - 1 : index,
        zoneOf(each, each.note ?? root),
      ])
    )
    let span = 0
    for (const place of this.#keys.keys()) {
      span = Math.max(span, place + 1)
    }

    this.#span = span
    this.#maxSeconds = maxSeconds
    this.#cacheSize = Math.max(1, cacheSize)
    this.#crossfade = crossfade
    if (slice === undefined) {
      const noted = slices.filter((each) => each.note !== undefined)
      this.#zones =
        noted.length > 0
          ? noted
              .map((each) => zoneOf(each, each.note!))
              .toSorted((a, b) => a.note - b.note)
          : slices.slice(0, 1).map((each) => zoneOf(each, root))
    } else {
      const chosen = slices[slice]
      this.#zones =
        chosen === undefined ? [] : [zoneOf(chosen, chosen.note ?? root)]
    }
  }

  /**
  The lowest and highest notes that play something.
  */
  get lowest(): number {
    return this.mode === 'keys'
      ? this.firstNote
      : Math.max(0, (this.#zones[0]?.note ?? 0) - this.range)
  }

  get highest(): number {
    return this.mode === 'keys'
      ? this.firstNote + this.#span - 1
      : Math.min(127, (this.#zones.at(-1)?.note ?? -1) + this.range)
  }

  /**
  The note each slice is played from in `pitched` mode, lowest first.
  */
  get roots(): number[] {
    return this.#zones.map((zone) => zone.note)
  }

  /**
  Whether any slice repeats while a key is held.
  */
  get loops(): boolean {
    return [...this.#zones, ...this.#keys.values()].some(
      (zone) => this.#loopOf(zone) !== undefined
    )
  }

  /**
  The sound for a MIDI note, mono at `sampleRate`, or undefined for a note
  that plays nothing. It is the whole slice, played once, even for a slice
  with a loop: `noteFor` gives the note ready to hold.
  */
  soundFor(midi: number): Float32Array | undefined {
    const sound = this.#cache.has(midi)
      ? this.#cache.get(midi)
      : this.#make(midi)
    return remember(this.#cache, midi, sound, this.#cacheSize)
  }

  /**
  A MIDI note ready to hold, mono at `sampleRate`, or undefined for a note
  that plays nothing. For a slice with a loop the sound ends at the loop's
  end and `loopFrom` says where it goes round again from; a player repeats
  it while the key is held. A slice without one is its whole sound, as
  `soundFor` gives it, played once. So is a note pitched so low that its loop
  would end past `maxSeconds`.
  */
  noteFor(midi: number): SampledNote | undefined {
    const zone = this.#zoneFor(midi)
    const looped = zone === undefined ? undefined : this.#loopOf(zone)
    if (looped === undefined) {
      const sound = this.soundFor(midi)
      return sound === undefined ? undefined : { sound }
    }

    let note = this.#held.get(midi)
    if (note === undefined) {
      const pitched =
        this.mode === 'keys'
          ? looped
          : pitchLooped(looped, {
              from: zone!.note,
              to: midi,
              sampleRate: this.sampleRate,
              maxSeconds: this.#maxSeconds,
            })
      note = pitched ?? { sound: this.soundFor(midi)! }
    }

    return remember(this.#held, midi, note, this.#cacheSize)
  }

  /**
  A zone's sound made ready to loop, worked out once.
  */
  #loopOf(zone: Zone): LoopedSound | undefined {
    if (zone.loop === undefined) {
      return undefined
    }

    if (!this.#looped.has(zone)) {
      this.#looped.set(
        zone,
        loopSound(zone.sound, zone.loop, this.sampleRate, {
          crossfade: this.#crossfade,
        })
      )
    }

    return this.#looped.get(zone)
  }

  /**
  The slice a MIDI note plays from, or undefined for a note that plays
  nothing.
  */
  #zoneFor(midi: number): Zone | undefined {
    if (this.mode === 'keys') {
      return this.#keys.get(midi - this.firstNote)
    }

    let zone = this.#zones[0]
    for (const each of this.#zones) {
      if (Math.abs(each.note - midi) < Math.abs(zone!.note - midi)) {
        zone = each
      }
    }

    return zone === undefined || Math.abs(zone.note - midi) > this.range
      ? undefined
      : zone
  }

  #make(midi: number): Float32Array | undefined {
    const zone = this.#zoneFor(midi)
    if (zone === undefined || this.mode === 'keys') {
      return zone?.sound
    }

    return pitchSound(zone.sound, zone.note, midi, this.sampleRate, {
      maxSeconds: this.#maxSeconds,
    })
  }
}

/**
An instrument from a loaded slice set, with each slice's own note.
*/
export const instrumentFromSet = (
  set: Pick<LoadedSliceSet, 'slices'>,
  options: SampledInstrumentOptions
): SampledInstrument => new SampledInstrument(set.slices, options)
