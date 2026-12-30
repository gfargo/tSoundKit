import test from 'ava'
import {
  guessScales,
  hearNotes,
  heardText,
  learnScale,
  NoteEar,
  tuningOf,
  tuningText,
} from '../hear.js'
import { noteFrequency } from '../instrument.js'

const RATE = 44_100
const HANDPAN = [50, 57, 60, 62, 64, 65, 67, 69, 72]

type Tone = {
  at: number
  note: number
  cents?: number
  seconds?: number
  /**
  How strong each harmonic is, and how fast it dies away.
  */
  partials?: readonly number[]
  decay?: number
  /**
  How far the note wavers to each side, in cents.
  */
  vibrato?: number
}

const play = (tones: readonly Tone[], seconds: number, noise = 0.0005) => {
  const data = new Float32Array(Math.round(seconds * RATE))
  let seed = 1
  for (const tone of tones) {
    const { at, note, cents = 0, partials = [1, 0.5, 0.35], decay = 1.5 } = tone
    const from = Math.round(at * RATE)
    const length = Math.min(
      data.length - from,
      Math.round((tone.seconds ?? 4) * RATE)
    )
    const hertz = noteFrequency(note + cents / 100)
    for (let index = 0; index < length; index++) {
      const time = index / RATE
      // How far ahead the waves are, for a pitch that goes up and down.
      const waver =
        (2 ** ((tone.vibrato ?? 0) / 1200) - 1) *
        (Math.sin(2 * Math.PI * 5.5 * time) / (2 * Math.PI * 5.5))
      const edge = Math.min(1, index / 200, (length - index) / 400)
      for (const [harmonic, strength] of partials.entries()) {
        data[from + index]! +=
          0.15 *
          edge *
          strength *
          Math.exp((-time * (1 + harmonic * 0.4)) / decay) *
          Math.sin(2 * Math.PI * hertz * (harmonic + 1) * (time + waver))
      }
    }
  }

  return data.map((sample) => {
    seed = (seed * 16_807) % 2_147_483_647
    return sample + (seed / 2_147_483_647 - 0.5) * noise
  })
}

const heard = (tones: readonly Tone[], seconds: number) =>
  hearNotes(play(tones, seconds), RATE).map(({ note }) => note)

test('hears each note of a handpan while the ones before ring on', (t) => {
  const tones = HANDPAN.map((note, index) => ({ at: 0.3 + index * 0.6, note }))
  t.deepEqual(heard(tones, 6.5), HANDPAN)
})

test('hears notes held one after another, with nothing between', (t) => {
  const notes = [60, 62, 64, 65, 67, 65, 64]
  const partials = [0.8, 1, 0.7, 0.5, 0.3]
  t.deepEqual(
    heard(
      notes.map((note, index) => ({
        at: 0.2 + index * 0.35,
        note,
        seconds: 0.35,
        decay: 60,
        partials,
      })),
      3
    ),
    notes
  )
})

test('hears the notes of a strum', (t) => {
  const chord = [60, 64, 67]
  const strum = chord.map((note) => ({ at: 0.3, note }))
  const found = new Set(heard(strum, 2))
  t.deepEqual(
    [...found].toSorted((a, b) => a - b),
    chord
  )
})

test('a held note is one note', (t) => {
  t.deepEqual(heard([{ at: 0.2, note: 62, seconds: 3, decay: 60 }], 3.5), [62])
})

test('vibrato is not more notes', (t) => {
  const notes = [60, 64, 67, 72]
  t.deepEqual(
    heard(
      notes.map((note, index) => ({
        at: 0.2 + index * 0.5,
        note,
        seconds: 0.5,
        decay: 60,
        partials: [1, 0.9, 0.9, 0.7, 0.6, 0.5],
        vibrato: 20,
      })),
      2.6
    ),
    notes
  )
})

test('hears nothing in silence, noise or a drum', (t) => {
  t.deepEqual(hearNotes(new Float32Array(RATE), RATE), [])
  t.deepEqual(hearNotes(play([], 2, 0.3), RATE), [])
})

test('hears the same in blocks as they come', (t) => {
  const data = play(
    HANDPAN.map((note, index) => ({ at: 0.3 + index * 0.5, note })),
    5.5
  )
  const ear = new NoteEar(RATE)
  for (let from = 0; from < data.length; from += 1000) {
    ear.add(data.subarray(from, from + 1000))
  }

  ear.finish()
  t.deepEqual(ear.notes, hearNotes(data, RATE))
  t.true(Math.abs(ear.notes[1]!.at - 0.8) < 0.05)
})

test('hears notes in sound of a low sample rate', (t) => {
  const tones = HANDPAN.map((note, index) => ({ at: 0.3 + index * 0.6, note }))
  const data = play(tones, 6.5)
  const slow = new Float32Array(Math.floor(data.length / 4))
  for (const index of slow.keys()) {
    slow[index] = data[index * 4]!
  }

  t.deepEqual(
    hearNotes(slow, RATE / 4).map(({ note }) => note),
    HANDPAN
  )
})

test('says how far off standard tuning it is', (t) => {
  for (const cents of [-32, 0, 18]) {
    const tones = HANDPAN.map((note, index) => ({
      at: 0.3 + index * 0.6,
      note,
      cents,
    }))
    const tuning = tuningOf(hearNotes(play(tones, 6.5), RATE))!
    t.true(Math.abs(tuning - cents) <= 4, `${cents}: ${tuning}`)
  }

  t.is(tuningText(3), 'in tune')
  t.is(tuningText(18), '18 cents sharp')
  t.is(tuningText(-30), '30 cents flat')
  t.is(tuningOf([]), undefined)
})

test('knows the scale', (t) => {
  t.is(guessScales(HANDPAN)[0]!.scale.name, 'D celtic')
  t.is(learnScale(HANDPAN)!.name, 'D celtic')
  t.is(guessScales([60, 62, 64, 65, 67, 69, 71, 72])[0]!.scale.name, 'C major')
  t.is(
    guessScales([57, 59, 60, 62, 64, 65, 67, 69, 57])[0]!.scale.name,
    'A minor'
  )
  t.is(
    guessScales([57, 60, 62, 64, 67, 69])[0]!.scale.name,
    'A minor pentatonic'
  )
  t.deepEqual(guessScales([60, 72, 67]), [])
  t.is(learnScale([60, 61, 66])!.steps.length, 3)
})

test('sums up a take', (t) => {
  const at = { cents: 12, at: 0, clarity: 1 }
  t.is(
    heardText(HANDPAN.map((note) => ({ note, ...at }))),
    'D E F G A C, likely D celtic, 12 cents sharp'
  )
  t.is(heardText([{ note: 62, ...at }]), 'D')
  t.is(heardText([]), undefined)
})
