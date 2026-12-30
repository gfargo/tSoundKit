import test from 'ava'
import {
  chordTones,
  chordsIn,
  nextChords,
  soundingChord,
  voiceChord,
} from '../harmony.js'
import { parseScale } from '../scales.js'

const CELTIC = parseScale('D celtic')!
const C_MAJOR = parseScale('C major')!

const amounts = (...notes: number[]) =>
  new Map(notes.map((note) => [note, 1] as const))

test('names the chords of a scale', (t) => {
  t.deepEqual(
    chordsIn(C_MAJOR).map(({ plain }) => plain.name),
    ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim']
  )
  t.deepEqual(
    chordsIn(parseScale('F major')!).map(({ plain }) => plain.name),
    ['F', 'Gm', 'Am', 'Bb', 'C', 'Dm', 'Edim']
  )
  t.is(chordsIn(C_MAJOR)[4]!.rich!.name, 'G7')
})

test('every chord of a handpan only has its notes', (t) => {
  const own = new Set([2, 4, 5, 7, 9, 0])
  const chords = chordsIn(CELTIC)
  t.true(chords.length >= 5)
  t.is(chords[0]!.plain.name, 'Dm')
  for (const { plain, rich } of chords) {
    for (const chord of rich ? [plain, rich] : [plain]) {
      t.true(
        chordTones(chord).every((tone) => own.has(tone)),
        chord.name
      )
    }
  }
})

test('hears the chord', (t) => {
  t.is(soundingChord(amounts(50, 57, 65))?.name, 'Dm')
  t.is(soundingChord(amounts(48, 52, 55, 58))?.name, 'C7')
  t.is(soundingChord(amounts(45, 60, 64, 67))?.name, 'Am7')
  t.is(soundingChord(amounts(60)), undefined)
  t.is(soundingChord(new Map()), undefined)
})

test('a passing note does not change the chord', (t) => {
  const played = new Map([
    [50, 2],
    [57, 1.5],
    [65, 1.5],
    [64, 0.3],
  ])
  t.is(soundingChord(played, CELTIC)?.name, 'Dm')
})

test('says what goes well next', (t) => {
  const g = soundingChord(amounts(55, 59, 62), C_MAJOR)
  const next = nextChords(g, C_MAJOR)
  t.is(next[0]!.chord.name, 'C')
  t.is(next[0]!.why, 'comes home')
  t.is(next.length, 7)
  t.is(next.at(-1)!.chord.name, 'G')
  t.is(next.at(-1)!.why, 'sounding now')
  t.is(nextChords(undefined, C_MAJOR)[0]!.chord.name, 'C')
  t.true(next.every(({ strength }) => strength >= 0 && strength <= 1))
})

test('voices a chord near the one before', (t) => {
  let before: number[] = []
  for (const { plain } of chordsIn(C_MAJOR)) {
    const notes = voiceChord(plain, before)
    t.is(((notes[0]! % 12) + 12) % 12, plain.root)
    t.true(notes.every((note) => note >= 40 && note <= 80))
    t.deepEqual(
      [...new Set(notes.map((note) => note % 12))].toSorted((a, b) => a - b),
      chordTones(plain).toSorted((a, b) => a - b)
    )
    before = notes
  }

  const chords = chordsIn(C_MAJOR)
  const c = chords[0]
  const am = chords[5]
  const first = voiceChord(c!.plain)
  const second = voiceChord(am!.plain, first)
  const moved = second.slice(1).filter((note) => !first.slice(1).includes(note))
  t.is(moved.length, 1)
})
