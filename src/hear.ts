import { frequencyNote, noteFrequency, NOTE_NAMES } from './instrument.js'
import { noteSpelling, parseScale, SCALE_KINDS, type Scale } from './scales.js'

/**
Hear which notes an instrument plays, one at a time or together, as it is
recorded or in a take: `NoteEar` and `hearNotes`. `guessScales` says what
scale they are from, `learnScale` makes one of them, and `tuningOf` how far
off standard tuning they are.
*/

/**
A note that was struck, sung or blown.
*/
export type HeardNote = {
  /**
  The nearest MIDI note.
  */
  readonly note: number
  /**
  How far it is from that note, from -50 to 50 cents.
  */
  readonly cents: number
  /**
  Seconds from the start of the sound.
  */
  readonly at: number
  /**
  How much of the sound it accounts for, from 0 to 1.
  */
  readonly clarity: number
}

export type EarOptions = {
  /**
  The lowest and highest MIDI notes to listen for. Default 36 to 96.
  */
  readonly lowest?: number
  readonly highest?: number
  /**
  How clear a note must be, from 0 to 1. Default 0.35.
  */
  readonly minClarity?: number
}

/**
The rate sound is listened to at: enough for the highest note's harmonics.
*/
const EAR_RATE = 22_050
/**
The frames a note is made out from, 0.19 s: enough to tell two low notes a
semitone apart.
*/
const NOTE_WINDOW = 4096
/**
The fewest that will do when another note follows soon.
*/
const SHORTEST_WINDOW = 1536
/**
The frames a change is looked for in, and how far it moves on each time.
*/
const CHANGE_WINDOW = 1024
const HOP = 512
const HALF = NOTE_WINDOW / 2
/**
A sound quieter than this, as its root mean square, is silence.
*/
const SILENCE = 0.0015
const inOctave = (note: number): number => ((note % 12) + 12) % 12

/**
How strongly each harmonic speaks for the note under it.
*/
const HARMONICS = [1, 0.8, 0.6, 0.45, 0.35, 0.25]
/**
The most notes heard in one strike, such as a strum.
*/
const MOST_AT_ONCE = 6

/**
The least of a strike a note accounts for.
*/
const FAINTEST = 0.08

/**
How strong a note is at its own frequency, at the least, next to its strongest
overtone. Low notes of a piano are weak there.
*/
const WEAKEST_OWN = 0.08
/**
How far vibrato moves a note, as a share of its frequency: about 35 cents.
*/
const WOBBLE = 0.02
/**
The same notes again this soon, in seconds, and no stronger than this next to
what already sounds, are still the ones before getting going.
*/
const SETTLING = 0.2
const SETTLING_SHARE = 0.4

/**
The strength of each frequency in up to `size` frames from `start`, with the
rest as silence.
*/
class Spectrum {
  private readonly real: Float64Array
  private readonly imaginary: Float64Array
  private readonly cos: Float64Array
  private readonly sin: Float64Array
  /**
  The frames that trade places before the transform: each with the one whose
  number is its own, backwards in binary.
  */
  private readonly swaps: ReadonlyArray<readonly [number, number]>

  constructor(private readonly size: number) {
    const digits = Math.log2(size)
    this.swaps = Array.from({ length: size }, (_, index) => {
      const backwards = [
        ...index.toString(2).padStart(digits, '0'),
      ].toReversed()
      return [index, Number.parseInt(backwards.join(''), 2)] as const
    }).filter(([index, swap]) => index < swap)
    this.real = new Float64Array(size)
    this.imaginary = new Float64Array(size)
    this.cos = Float64Array.from({ length: size / 2 }, (_, index) =>
      Math.cos((2 * Math.PI * index) / size)
    )
    this.sin = Float64Array.from({ length: size / 2 }, (_, index) =>
      Math.sin((2 * Math.PI * index) / size)
    )
  }

  of(data: Float32Array, start: number, frames = this.size): Float64Array {
    const { size, real, imaginary } = this
    real.fill(0)
    imaginary.fill(0)
    const count = Math.min(frames, size)
    for (let index = 0; index < count; index++) {
      const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / count)
      real[index] = (data[start + index] ?? 0) * window
    }

    this.transform()
    const strengths = new Float64Array(size / 2)
    for (let bin = 0; bin < strengths.length; bin++) {
      strengths[bin] = (Math.hypot(real[bin]!, imaginary[bin]!) * 4) / count
    }

    return strengths
  }

  private transform(): void {
    const { size, real, imaginary, cos, sin } = this
    for (const [index, swap] of this.swaps) {
      const before = [real[index]!, imaginary[index]!] as const
      real[index] = real[swap]!
      imaginary[index] = imaginary[swap]!
      real[swap] = before[0]
      imaginary[swap] = before[1]
    }

    for (let length = 2; length <= size; length *= 2) {
      const step = size / length
      const half = length / 2
      for (let from = 0; from < size; from += length) {
        for (let index = 0; index < half; index++) {
          const a = from + index
          const b = a + half
          const c = cos[index * step]!
          const s = sin[index * step]!
          const r = real[b]! * c + imaginary[b]! * s
          const index_ = imaginary[b]! * c - real[b]! * s
          real[b] = real[a]! - r
          imaginary[b] = imaginary[a]! - index_
          real[a] = real[a]! + r
          imaginary[a] = imaginary[a]! + index_
        }
      }
    }
  }
}

const loudness = (data: Float32Array, from: number, to: number): number => {
  let sum = 0
  for (let index = Math.max(0, from); index < to; index++) {
    sum += (data[index] ?? 0) ** 2
  }

  return Math.sqrt(sum / Math.max(1, to - from))
}

/**
The strongest of the few bins around a frequency.
*/
const strengthAt = (strengths: Float64Array, bin: number): number => {
  const at = Math.round(bin)
  return Math.max(
    strengths[at - 1] ?? 0,
    strengths[at] ?? 0,
    strengths[at + 1] ?? 0
  )
}

/**
The strongest within a wobble of `bin`: vibrato moves a note's overtones by
several bins, and that isn't a new note.
*/
const strongestAround = (
  strengths: Float64Array | undefined,
  bin: number
): number => {
  if (strengths === undefined) {
    return 0
  }

  const reach = Math.max(1, Math.round(bin * WOBBLE))
  let strongest = 0
  for (let at = Math.max(0, bin - reach); at <= bin + reach; at++) {
    strongest = Math.max(strongest, strengths[at] ?? 0)
  }

  return strongest
}

/**
Where a peak near `bin` really is, between bins.
*/
const peakNear = (
  strengths: Float64Array,
  bin: number,
  reach: number
): number | undefined => {
  let best = -1
  const last = Math.min(strengths.length - 2, Math.ceil(bin + reach))
  for (let at = Math.max(1, Math.floor(bin - reach)); at <= last; at++) {
    if (
      strengths[at]! >= strengths[at - 1]! &&
      strengths[at]! >= strengths[at + 1]! &&
      (best === -1 || strengths[at]! > strengths[best]!)
    ) {
      best = at
    }
  }

  if (best === -1 || strengths[best]! <= 0) {
    return undefined
  }

  const [before, at, after] = [best - 1, best, best + 1].map((each) =>
    Math.log(Math.max(1e-12, strengths[each]!))
  ) as [number, number, number]
  const curve = before - 2 * at + after
  return curve < 0 ? best + (before - after) / (2 * curve) : best
}

/**
Hears the notes in sound that comes in a block at a time. Each is known about
0.2 s after it starts. What rings on from before is left out, so notes of a
handpan or a harp, which overlap, are told apart.

```ts
const ear = new NoteEar(44_100)
ear.add(block)
ear.newest // { note: 62, cents: -8, at: 1.2, clarity: 0.9 }
```
*/
export class NoteEar {
  /**
  Every note so far, in order.
  */
  readonly notes: HeardNote[] = []
  private readonly rate: number
  /**
  How many frames make one at the ear's rate, or for slower sound how many
  times each is used.
  */
  private readonly every: number
  private readonly repeat: number
  private readonly changes = new Spectrum(CHANGE_WINDOW)
  private readonly pitches = new Spectrum(NOTE_WINDOW)
  private readonly lowest: number
  private readonly highest: number
  private readonly minClarity: number
  /**
  The sound still needed, at the ear's rate, and how much was let go.
  */
  private data = new Float32Array(EAR_RATE * 2)
  private length = 0
  private dropped = 0
  /**
  Frames of the next one at the ear's rate, summed so far.
  */
  private sum = 0
  private summed = 0
  private at = 0
  private last: Float64Array | undefined
  /**
  How much the sound changed at each of the last steps.
  */
  private readonly rises: number[] = []
  private starts: number[] = []
  private newestStart = -Infinity

  constructor(
    sampleRate: number,
    { lowest = 36, highest = 96, minClarity = 0.35 }: EarOptions = {}
  ) {
    this.every = Math.max(1, Math.round(sampleRate / EAR_RATE))
    this.repeat = Math.max(1, Math.round(EAR_RATE / sampleRate))
    this.rate = (sampleRate * this.repeat) / this.every
    this.lowest = lowest
    this.highest = highest
    this.minClarity = minClarity
  }

  get newest(): HeardNote | undefined {
    return this.notes.at(-1)
  }

  /**
  Seconds heard so far.
  */
  get seconds(): number {
    return (this.dropped + this.length) / this.rate
  }

  /**
  Hear the next block. Returns the notes that became known.
  */
  add(block: Float32Array): readonly HeardNote[] {
    this.take(block)
    return this.listen(false)
  }

  /**
  There is no more: hear what the last block left.
  */
  finish(): readonly HeardNote[] {
    return this.listen(true)
  }

  private take(block: Float32Array): void {
    const needed =
      this.length + Math.ceil((block.length * this.repeat) / this.every) + 1
    if (needed > this.data.length) {
      const grown = new Float32Array(Math.max(needed, this.data.length * 2))
      grown.set(this.data.subarray(0, this.length))
      this.data = grown
    }

    for (const sample of block) {
      this.sum += sample
      this.summed++
      if (this.summed < this.every) {
        continue
      }

      this.data.fill(
        this.sum / this.every,
        this.length,
        this.length + this.repeat
      )
      this.length += this.repeat
      this.sum = 0
      this.summed = 0
    }
  }

  private listen(ended: boolean): readonly HeardNote[] {
    const before = this.notes.length
    while (this.at + CHANGE_WINDOW <= this.length) {
      this.step()
      this.at += HOP
    }

    while (this.starts.length > 0) {
      const [start, next] = this.starts as [number, number?]
      // Far enough on that a note starting meanwhile would be known.
      const needed = start + NOTE_WINDOW + HOP
      if (!ended && next === undefined && this.at < needed + HOP) {
        break
      }

      const end = Math.min(this.length, needed, next ?? Infinity)
      this.starts.shift()
      this.hearAt(start, end)
    }

    this.forget()
    return this.notes.slice(before)
  }

  /**
  Look for a note starting: more strength at some frequencies than just
  before.
  */
  private step(): void {
    const now = this.changes.of(this.data, this.at)
    const { last } = this
    this.last = now
    let rise = 0
    let total = 0
    for (let bin = 2; bin < now.length; bin++) {
      rise += Math.max(0, now[bin]! - (last?.[bin] ?? 0))
      total += now[bin]!
    }

    const isQuiet =
      loudness(this.data, this.at, this.at + CHANGE_WINDOW) < SILENCE
    const change = isQuiet || total === 0 ? 0 : rise / total
    this.rises.push(change)
    if (this.rises.length > 12) {
      this.rises.shift()
    }

    // A peak: more than its neighbours, and than what is usual lately.
    const [older = 0, middle = 0, newer = 0] = this.rises.slice(-3)
    const usual =
      this.rises.reduce((sum, each) => sum + each, 0) / this.rises.length
    const start = this.at - HOP + CHANGE_WINDOW / 2
    if (
      this.rises.length > 2 &&
      middle > older &&
      middle >= newer &&
      middle > 0.12 &&
      middle > usual * 1.4
    ) {
      this.begin(start)
    } else if (this.rises.length <= 2 && this.at === 0 && change > 0) {
      // Sounding from the very start.
      this.begin(0)
    }
  }

  private begin(start: number): void {
    if (start - this.newestStart < SHORTEST_WINDOW) {
      return
    }

    this.starts.push(start)
    this.newestStart = start
  }

  /**
  Make out what started at `start`, going by the sound up to `end`.
  */
  private hearAt(start: number, end: number): void {
    const from = Math.min(start + HOP / 2, Math.max(0, end - SHORTEST_WINDOW))
    const frames = Math.min(NOTE_WINDOW, end - from)
    if (frames < SHORTEST_WINDOW / 2) {
      return
    }

    const now = this.pitches.of(this.data, from, frames)
    // Up to where the note starts, and no further back than there is.
    const ringing = Math.min(frames, start - HOP / 2)
    const before =
      ringing >= SHORTEST_WINDOW / 2
        ? this.pitches.of(this.data, start - HOP / 2 - ringing, ringing)
        : undefined
    const added = new Float64Array(HALF)
    let total = 0
    let all = 0
    for (let bin = 1; bin < HALF; bin++) {
      added[bin] = Math.max(0, now[bin]! - strongestAround(before, bin))
      total += added[bin]! ** 2
      all += now[bin]! ** 2
    }

    // Hardly anything new: the same note swelling, or its vibrato.
    if (total < all * 0.12 || Math.sqrt(total) < SILENCE) {
      return
    }

    const at = (this.dropped + start) / this.rate
    const found = this.name(added, { total, at, frames })
    const isSettling =
      total < all * SETTLING_SHARE &&
      found.every(({ note }) =>
        this.notes.some((each) => each.note === note && at - each.at < SETTLING)
      )
    if (!isSettling) {
      this.notes.push(...found)
    }
  }

  private name(
    added: Float64Array,
    { total, at, frames }: { total: number; at: number; frames: number }
  ): HeardNote[] {
    const binsPerHertz = NOTE_WINDOW / this.rate
    // How wide one frequency's peak is: wider when there was less to go by.
    const width = Math.ceil((2 * NOTE_WINDOW) / frames)
    let strongest = 0
    const found: HeardNote[] = []
    for (let count = 0; count < MOST_AT_ONCE; count++) {
      let best = { strength: 0, bin: 0 }
      for (let note = this.lowest; note <= this.highest; note += 0.25) {
        const bin = noteFrequency(note) * binsPerHertz
        const own = strengthAt(added, bin)
        let strength = 0
        let loudest = 0
        for (const [index, weight] of HARMONICS.entries()) {
          const harmonic = strengthAt(added, bin * (index + 1))
          strength += weight * harmonic
          loudest = Math.max(loudest, harmonic)
        }

        // It has to be there itself: C, E and G together have the overtones
        // of a C two octaves down.
        if (strength > best.strength && own > loudest * WEAKEST_OWN) {
          best = { strength, bin }
        }
      }

      if (best.strength === 0 || best.strength < strongest * 0.4) {
        break
      }

      strongest ||= best.strength
      const reach = Math.max(1.5, best.bin * 0.03)
      const bin = peakNear(added, best.bin, reach)
      const exact = frequencyNote((bin ?? best.bin) / binsPerHertz)
      const note = Math.round(exact)
      let own = 0
      for (let harmonic = 1; harmonic <= 12; harmonic++) {
        const middle = Math.round((bin ?? best.bin) * harmonic)
        for (let each = middle - width; each <= middle + width; each++) {
          own += (added[each] ?? 0) ** 2
          added[each] = 0
        }
      }

      const clarity = Math.min(1, own / total)
      if (bin === undefined || clarity < FAINTEST) {
        continue
      }

      if (found.every((each) => each.note !== note)) {
        found.push({
          note,
          // Never -0.
          cents: Math.round((exact - note) * 100) + 0,
          at,
          clarity,
        })
      }
    }

    // One note has to stand out. Of several, all of them together do: noise
    // spreads over more than a few notes can account for.
    const clearest = Math.max(0, ...found.map(({ clarity }) => clarity))
    const together = found.reduce((sum, { clarity }) => sum + clarity, 0)
    return clearest >= this.minClarity || together >= this.minClarity * 2
      ? found
      : []
  }

  /**
  Let go of sound no note will need.
  */
  private forget(): void {
    const needed =
      Math.min(this.starts[0] ?? Infinity, this.at) - NOTE_WINDOW * 2
    if (needed <= EAR_RATE) {
      return
    }

    this.data.copyWithin(0, needed, this.length)
    this.length -= needed
    this.dropped += needed
    this.at -= needed
    this.newestStart -= needed
    this.starts = this.starts.map((start) => start - needed)
  }
}

/**
Every note in a sound, in order.
*/
export const hearNotes = (
  data: Float32Array,
  sampleRate: number,
  options?: EarOptions
): HeardNote[] => {
  const ear = new NoteEar(sampleRate, options)
  for (let from = 0; from < data.length; from += sampleRate) {
    ear.add(data.subarray(from, from + sampleRate))
  }

  ear.finish()
  return ear.notes
}

/**
How far off standard tuning (A4 at 440 Hz) what was heard is, in cents: the
middle one, so a note bent or misheard doesn't count. Undefined with too few to
say.
*/
export const tuningOf = (heard: readonly HeardNote[]): number | undefined => {
  if (heard.length < 3) {
    return undefined
  }

  // Notes near half way between two can round either way, so they are lined
  // up around the way most of them lean.
  const turn = (Math.PI * 2) / 100
  const x = heard.reduce((sum, { cents }) => sum + Math.cos(cents * turn), 0)
  const y = heard.reduce((sum, { cents }) => sum + Math.sin(cents * turn), 0)
  const lean = Math.atan2(y, x) / turn
  const around = heard
    .map(({ cents }) => lean + ((((cents - lean + 50) % 100) + 100) % 100) - 50)
    .toSorted((a, b) => a - b)
  const middle = Math.round(around[Math.floor(around.length / 2)]!)
  return middle > 50 ? middle - 100 : middle < -50 ? middle + 100 : middle
}

/**
`in tune`, `12 cents sharp` or `30 cents flat`.
*/
export const tuningText = (cents: number): string =>
  Math.abs(cents) < 5
    ? 'in tune'
    : `${Math.abs(cents)} cents ${cents > 0 ? 'sharp' : 'flat'}`

export type ScaleGuess = {
  readonly scale: Scale
  /**
  How much of what was played is in it, from 0 to 1.
  */
  readonly fit: number
  /**
  How many of its notes weren't played.
  */
  readonly missing: number
}

/**
How often each pitch class was played, from C up, without the odd stray.
*/
const weigh = (notes: readonly number[]): number[] => {
  const counts = Array.from({ length: 12 }, () => 0)
  for (const note of notes) {
    counts[inOctave(note)]! += 1
  }

  return counts.map((count) =>
    notes.length >= 16 && count / notes.length < 0.04 ? 0 : count
  )
}

/**
The pitch classes played, from `root` up.
*/
const playedFrom = (root: number, notes: readonly number[]): number[] => {
  const counts = weigh(notes)
  return counts
    .map((_, step) => (root + step) % 12)
    .filter((each) => counts[each]! > 0)
}

/**
The scales that what was played is most likely from, the best first: MIDI notes
in the order they were played. Empty with fewer than three different notes.
*/
export const guessScales = (
  notes: readonly number[],
  most = 3
): ScaleGuess[] => {
  const counts = weigh(notes)
  const played = playedFrom(0, notes)
  if (played.length < 3) {
    return []
  }

  const total = counts.reduce((sum, each) => sum + each, 0)
  const lowest = inOctave(Math.min(...notes))
  const first = inOctave(notes[0]!)
  const last = inOctave(notes.at(-1)!)
  const guesses: Array<ScaleGuess & { score: number }> = []
  for (const root of played) {
    const home =
      (counts[root]! / total) * 1.5 +
      (counts[(root + 7) % 12]! > 0 ? 0.3 : 0) +
      (root === lowest ? 0.7 : 0) +
      (root === first ? 0.35 : 0) +
      (root === last ? 0.35 : 0)
    for (const [index, { steps, name }] of SCALE_KINDS.entries()) {
      const inside = steps.map((step) => counts[(root + step) % 12]!)
      const fit = inside.reduce((sum, each) => sum + each, 0) / total
      const missing = inside.filter((each) => each === 0).length
      guesses.push({
        scale: parseScale(`${NOTE_NAMES[root]!} ${name}`)!,
        fit,
        missing,
        // The plainer scales come first in the list.
        score: fit * 10 - missing * 0.6 - index * 0.02 + home,
      })
    }
  }

  return guesses
    .toSorted((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ score, ...guess }) => guess)
}

/**
The scale of an instrument whose every note was played once or more: exactly
those notes, by name if they make a scale that has one. Its root is the one
`guessScales` finds. Undefined with fewer than three.
*/
export const learnScale = (notes: readonly number[]): Scale | undefined => {
  const [guess] = guessScales(notes, 1)
  if (guess === undefined) {
    return undefined
  }

  return parseScale(
    playedFrom(guess.scale.root, notes)
      .map((each) => NOTE_NAMES[each]!)
      .join(' ')
  )
}

/**
What was heard, in a line: `D E F G A C, likely D celtic, 12 cents sharp`.
Undefined with nothing heard.
*/
export const heardText = (heard: readonly HeardNote[]): string | undefined => {
  if (heard.length === 0) {
    return undefined
  }

  const notes = heard.map(({ note }) => note)
  const [guess] = guessScales(notes, 1)
  const cents = tuningOf(heard)
  const names =
    guess === undefined
      ? [...new Set(notes.map((note) => NOTE_NAMES[note % 12]!))]
      : namesFrom(guess.scale, notes)
  return [
    names.join(' '),
    guess && guess.fit >= 0.85 && names.length >= 5
      ? `likely ${guess.scale.name}`
      : undefined,
    cents === undefined ? undefined : tuningText(cents),
  ]
    .filter((part) => part !== undefined)
    .join(', ')
}

/**
The notes played, from the scale's root up, spelled as it spells them.
*/
const namesFrom = (scale: Scale, notes: readonly number[]): string[] =>
  playedFrom(scale.root, notes).map(noteSpelling(scale))
