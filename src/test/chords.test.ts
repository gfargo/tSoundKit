import test from 'ava'
import { CHORD_SHAPES, chordName, chordNotes } from '../chords.js'
import { parseNoteName } from '../instrument.js'

/**
MIDI numbers from names such as "C4".
*/
const notes = (...names: string[]): number[] =>
  names.map((name) => parseNoteName(name)!)

test('names nothing for no notes or one note', (t) => {
  t.is(chordName([]), undefined)
  t.is(chordName(notes('C4')), undefined)
})

test('names triads in root position in words', (t) => {
  t.is(chordName(notes('C4', 'E4', 'G4')), 'C major')
  t.is(chordName(notes('A3', 'C4', 'E4')), 'A minor')
  t.is(chordName(notes('F#4', 'A#4', 'C#5')), 'F# major')
  t.is(chordName(notes('B3', 'D4', 'F4')), 'Bdim')
  t.is(chordName(notes('C4', 'E4', 'G#4')), 'Caug')
  t.is(chordName(notes('D4', 'G4', 'A4')), 'Dsus4')
})

test('names sevenths and other chords by their symbols', (t) => {
  t.is(chordName(notes('A3', 'C4', 'E4', 'G4')), 'Am7')
  t.is(chordName(notes('G3', 'B3', 'D4', 'F4')), 'G7')
  t.is(chordName(notes('C4', 'E4', 'G4', 'B4')), 'Cmaj7')
  t.is(chordName(notes('B3', 'D4', 'F4', 'A4')), 'Bm7b5')
  t.is(chordName(notes('C4', 'D#4', 'F#4', 'A4')), 'Cdim7')
  t.is(chordName(notes('C4', 'E4', 'G4', 'D5')), 'Cadd9')
  t.is(chordName(notes('C3', 'E4', 'A#4', 'D5', 'G4')), 'C9')
  // A seventh voiced without its fifth.
  t.is(chordName(notes('C3', 'E4', 'A#4')), 'C7')
})

test('writes an inversion over its bass note', (t) => {
  t.is(chordName(notes('B3', 'D4', 'F4', 'G4')), 'G7/B')
  t.is(chordName(notes('E3', 'G3', 'C4')), 'C/E')
  t.is(chordName(notes('C3', 'E3', 'A3')), 'Am/C')
})

test('the bass decides between chords made of the same notes', (t) => {
  t.is(chordName(notes('C4', 'E4', 'G4', 'A4')), 'C6')
  t.is(chordName(notes('A3', 'C4', 'E4', 'G4')), 'Am7')
  // Neither root in the bass: the commoner chord, over the bass.
  t.is(chordName(notes('E3', 'G3', 'A3', 'C4')), 'Am7/E')
})

test('doubled notes and spread voicings name the same chord', (t) => {
  t.is(chordName(notes('C3', 'G3', 'C4', 'E4', 'G4', 'C5')), 'C major')
})

test('names two notes by the interval between them', (t) => {
  t.is(chordName(notes('C4', 'G4')), 'perfect 5th')
  t.is(chordName(notes('C4', 'E4')), 'major 3rd')
  t.is(chordName(notes('E4', 'C5')), 'minor 6th')
  t.is(chordName(notes('C4', 'C5')), 'octave')
  // Doubling a note doesn't make a chord.
  t.is(chordName(notes('C4', 'E4', 'C5')), 'major 3rd')
})

test('names nothing for notes that make no chord it knows', (t) => {
  t.is(chordName(notes('C4', 'C#4', 'D4')), undefined)
})

test('builds a chord on a root note', (t) => {
  const major = CHORD_SHAPES.find((shape) => shape.name === 'maj')!
  t.deepEqual(chordNotes(60, major), [60, 64, 67])
  const minor7 = CHORD_SHAPES.find((shape) => shape.name === 'm7')!
  t.is(chordName(chordNotes(57, minor7)), 'Am7')
})

test('every chord shape starts on its root and has a unique name', (t) => {
  const names = new Set(CHORD_SHAPES.map((shape) => shape.name))
  t.is(names.size, CHORD_SHAPES.length)
  for (const shape of CHORD_SHAPES) {
    t.is(shape.steps[0], 0)
    t.true(shape.name.length <= 4)
  }
})

test('leaves out chord notes above the top of MIDI', (t) => {
  t.deepEqual(chordNotes(125, CHORD_SHAPES[0]!), [125])
})
