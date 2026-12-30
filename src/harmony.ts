import { inScale, noteSpelling, type Scale } from './scales.js'

/**
Which chord is sounding, which chords a scale has, and which of them go well
after it: `soundingChord`, `chordsIn` and `nextChords`. `voiceChord` says
which notes to play for one so that it follows on smoothly.
*/

export type Chord = {
  /**
  The pitch class it is built on, 0 = C.
  */
  readonly root: number
  /**
  Its notes, in semitones above the root.
  */
  readonly steps: readonly number[]
  /**
  What to call it: `Dm`, `Bbmaj7`.
  */
  readonly name: string
}

type Shape = { readonly steps: readonly number[]; readonly symbol: string }

/**
The plainest first: of two that fit as well, the one before is meant.
*/
const TRIADS: readonly Shape[] = [
  { steps: [0, 4, 7], symbol: '' },
  { steps: [0, 3, 7], symbol: 'm' },
  { steps: [0, 3, 6], symbol: 'dim' },
  { steps: [0, 4, 8], symbol: 'aug' },
]
const OPEN: readonly Shape[] = [
  { steps: [0, 5, 7], symbol: 'sus4' },
  { steps: [0, 2, 7], symbol: 'sus2' },
]
const COLORS: readonly Shape[] = [
  { steps: [0, 4, 7, 11], symbol: 'maj7' },
  { steps: [0, 3, 7, 10], symbol: 'm7' },
  { steps: [0, 4, 7, 10], symbol: '7' },
  { steps: [0, 3, 6, 10], symbol: 'm7b5' },
  { steps: [0, 3, 6, 9], symbol: 'dim7' },
  { steps: [0, 2, 4, 7], symbol: 'add9' },
  { steps: [0, 2, 3, 7], symbol: 'm(add9)' },
  { steps: [0, 4, 7, 9], symbol: '6' },
  { steps: [0, 3, 7, 9], symbol: 'm6' },
]
const EVERY = [...TRIADS, ...OPEN, ...COLORS]

const inOctave = (note: number): number => ((note % 12) + 12) % 12

const chordOf = (
  root: number,
  { steps, symbol }: Shape,
  spell: (note: number) => string
): Chord => ({ root, steps, name: `${spell(root)}${symbol}` })

/**
The pitch classes of a chord.
*/
export const chordTones = ({ root, steps }: Chord): number[] =>
  steps.map((step) => inOctave(root + step))

export type ScaleChord = {
  /**
  The plainest chord on this note of the scale: its triad, or a sus chord
  where the scale has no third or fifth for it.
  */
  readonly plain: Chord
  /**
  The same with a note more, where the scale has one.
  */
  readonly rich: Chord | undefined
}

/**
The chords made only of a scale's notes, one for each of its notes that has
one, from the root up.

```ts
chordsIn(parseScale('D celtic')!).map(({ plain }) => plain.name)
// ['Dm', 'F', 'Gsus4', 'Am', 'C']
```
*/
export const chordsIn = (scale: Scale): ScaleChord[] => {
  const spell = noteSpelling(scale)
  const chords: ScaleChord[] = []
  for (const step of scale.steps) {
    const root = inOctave(scale.root + step)
    const isIn = ({ steps }: Shape) =>
      steps.every((each) => inScale(root + each, scale))
    // An augmented or diminished chord is harder to use than an open one.
    const plain =
      TRIADS.slice(0, 2).find((shape) => isIn(shape)) ??
      OPEN.find((shape) => isIn(shape)) ??
      TRIADS.slice(2).find((shape) => isIn(shape))
    if (plain === undefined) {
      continue
    }

    const rich = COLORS.find(
      (shape) =>
        shape.steps.length > plain.steps.length &&
        plain.steps.every((each) => shape.steps.includes(each)) &&
        isIn(shape)
    )
    chords.push({
      plain: chordOf(root, plain, spell),
      rich: rich && chordOf(root, rich, spell),
    })
  }

  return chords
}

/**
The chord that notes sounding together, or shortly after each other, make: by
how much of each MIDI note there was. Passing notes don't throw it, and a
third or a fifth can be missing. With a scale, chords outside it need more to
speak for them, and names are spelled as the scale spells them. Undefined
when nothing fits well.
*/
export const soundingChord = (
  amounts: ReadonlyMap<number, number>,
  scale?: Scale
): Chord | undefined => {
  const weights = Array.from({ length: 12 }, () => 0)
  let total = 0
  let bass = Infinity
  for (const [note, amount] of amounts) {
    if (amount <= 0) {
      continue
    }

    weights[inOctave(note)]! += amount
    total += amount
    bass = Math.min(bass, note)
  }

  if (total === 0 || weights.filter((weight) => weight > 0).length < 2) {
    return undefined
  }

  const spell = noteSpelling(scale)
  const low = inOctave(bass)
  let best: { chord: Chord; score: number } | undefined
  for (const [index, shape] of EVERY.entries()) {
    for (let root = 0; root < 12; root++) {
      const own = shape.steps.map(
        (step) => weights[(root + step) % 12]! / total
      )
      const inside = own.reduce((sum, each) => sum + each, 0)
      const missing = own.filter((each) => each < 0.04).length
      // Without its root it is another chord.
      if (own[0]! < 0.04 || missing > 1) {
        continue
      }

      const outside = scale
        ? shape.steps.filter((step) => !inScale(root + step, scale)).length
        : 0
      const score =
        inside -
        missing * 0.22 -
        outside * 0.12 -
        index * 0.004 -
        (shape.steps.length - 3) * 0.03 +
        (root === low ? 0.14 : 0)
      if (best === undefined || score > best.score) {
        best = { chord: chordOf(root, shape, spell), score }
      }
    }
  }

  return best !== undefined && best.score > 0.6 ? best.chord : undefined
}

export type NextChord = {
  readonly chord: Chord
  /**
  How well it follows, from 0 to 1.
  */
  readonly strength: number
  /**
  Why, in a few words: `comes home`, `keeps A and C`.
  */
  readonly why: string
}

/**
How strongly the ear expects a root to move this far up, in semitones. A
fourth up is the strongest.
*/
const MOVES: readonly number[] = [
  0, 1.2, 2, 1.2, 1.4, 3, 0.3, 2.3, 1.9, 2.1, 1.7, 1,
]

/**
How well each chord follows another in a scale, the best first. After nothing,
they go by how near home they are. Every chord given comes back, so that a row
of pads can show them all.
*/
export const nextChords = (
  from: Chord | undefined,
  scale: Scale,
  chords: readonly Chord[] = chordsIn(scale).map(({ plain }) => plain)
): NextChord[] => {
  const spell = noteSpelling(scale)
  const before = from && chordTones(from)
  const scored = chords.map((chord) => {
    const tones = chordTones(chord)
    const shared = before?.filter((tone) => tones.includes(tone)) ?? []
    const isHome = chord.root === scale.root
    const up = inOctave(chord.root - (from?.root ?? scale.root))
    const isSame =
      from !== undefined &&
      up === 0 &&
      chord.steps.length === from.steps.length &&
      shared.length === tones.length
    const isUneasy = chord.steps.includes(6) || chord.steps.includes(8)
    const score =
      (isSame ? -1 : MOVES[up]!) +
      Math.min(2, shared.length) * 0.5 +
      (isHome ? (from === undefined ? 4 : 1) : 0) -
      (isUneasy ? 1.6 : 0)
    return { chord, score, why: reason() }

    function reason(): string {
      if (isSame) {
        return 'sounding now'
      }

      if (isHome) {
        return from === undefined ? 'home' : 'comes home'
      }

      if (isUneasy) {
        return 'tense, wants to move on'
      }

      if (from !== undefined && up === 0) {
        return 'same root, another color'
      }

      if (from !== undefined && up === 5) {
        return 'a strong step, a fourth up'
      }

      if (shared.length >= 2) {
        return `smooth, keeps ${spell(shared[0]!)} and ${spell(shared[1]!)}`
      }

      if (shared.length === 1) {
        return `keeps ${spell(shared[0]!)}`
      }

      return from === undefined ? 'in the key' : 'a lift, every note moves'
    }
  })
  const top = Math.max(0.1, ...scored.map(({ score }) => score))
  return scored
    .map(({ chord, score, why }) => ({
      chord,
      strength: Math.max(0, Math.min(1, score / top)),
      why,
    }))
    .toSorted((a, b) => b.strength - a.strength)
}

/**
The middle of what voicings stay around: the F# over middle C's F.
*/
const CENTER = 62

/**
The MIDI notes to play for a chord: its root low, and the rest as near as can
be to the notes of the chord before, so that few of them move.
*/
export const voiceChord = (
  chord: Chord,
  before: readonly number[] = []
): number[] => {
  const tones = chordTones(chord)
  const upper = before.slice(1)
  const middle =
    upper.length === 0
      ? CENTER
      : // Drawn back to the center, or it wanders off over a few chords.
        (upper.reduce((sum, note) => sum + note, 0) / upper.length + CENTER) / 2
  let best: { notes: number[]; far: number } | undefined
  for (let low = 52; low < 68; low++) {
    if (!tones.includes(inOctave(low))) {
      continue
    }

    const notes = tones
      .map((tone) => low + inOctave(tone - low))
      .toSorted((a, b) => a - b)
    const far =
      Math.abs(
        notes.reduce((sum, note) => sum + note, 0) / notes.length - middle
      ) +
      upper.reduce(
        (sum, note) =>
          sum + Math.min(...notes.map((each) => Math.abs(each - note))),
        0
      )
    if (best === undefined || far < best.far) {
      best = { notes, far }
    }
  }

  return [40 + inOctave(chord.root - 40), ...best!.notes]
}
