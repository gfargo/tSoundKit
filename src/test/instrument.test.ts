import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  detectPitch,
  frequencyNote,
  instrumentFromSet,
  noteFrequency,
  noteName,
  parseNoteName,
  pitchSound,
  SampledInstrument,
} from '../instrument.js'
import { loadSliceSet, saveSliceSet } from '../slices.js'

const rate = 22_050

/**
A plucked note: a few harmonics with a fast attack and a slow decay, like a
string or a sung note.
*/
const pluck = (midi: number, seconds = 0.6, sampleRate = rate) => {
  const frequency = noteFrequency(midi)
  const data = new Float32Array(Math.round(seconds * sampleRate))
  for (let index = 0; index < data.length; index++) {
    const time = index / sampleRate
    const envelope = Math.min(1, time / 0.005) * Math.exp(-time * 3)
    data[index] =
      envelope *
      (0.6 * Math.sin(2 * Math.PI * frequency * time) +
        0.25 * Math.sin(4 * Math.PI * frequency * time) +
        0.1 * Math.sin(6 * Math.PI * frequency * time))
  }

  return data
}

const noiseHit = (seconds = 0.3) => {
  const data = new Float32Array(Math.round(seconds * rate))
  let seed = 3
  for (let index = 0; index < data.length; index++) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    data[index] =
      ((seed / 2_147_483_648) * 2 - 1) * Math.exp((-index / rate) * 20)
  }

  return data
}

test('notes have names, and names give notes back', (t) => {
  t.is(noteName(60), 'C4')
  t.is(noteName(61), 'C#4')
  t.is(noteName(57), 'A3')
  t.is(noteName(0), 'C-1')
  t.is(noteName(127), 'G9')
  for (let midi = 0; midi <= 127; midi++) {
    t.is(parseNoteName(noteName(midi)), midi)
  }

  t.is(parseNoteName('bb3'), 58)
  t.is(parseNoteName(' 64 '), 64)
  t.is(parseNoteName('E♭2'), 39)
  t.is(parseNoteName('H4'), undefined)
  t.is(parseNoteName('200'), undefined)
  t.is(parseNoteName('G#9'), undefined)
  t.is(parseNoteName(''), undefined)
})

test('frequencies and notes convert both ways', (t) => {
  t.is(noteFrequency(69), 440)
  t.true(Math.abs(noteFrequency(60) - 261.63) < 0.01)
  t.true(Math.abs(frequencyNote(261.63) - 60) < 0.001)
})

test('the pitch of a note is found across the keyboard', (t) => {
  for (const midi of [28, 36, 45, 52, 60, 67, 76, 84, 93]) {
    const found = detectPitch(pluck(midi), rate)
    t.is(found?.note, midi, `note ${noteName(midi)}`)
    t.true(Math.abs(found!.cents) <= 5, `${found!.cents} cents`)
    t.true(found!.clarity > 0.9)
  }
})

test('a sharp note is found with how far off it is', (t) => {
  const data = new Float32Array(rate)
  const frequency = noteFrequency(57.3)
  for (let index = 0; index < data.length; index++) {
    data[index] = 0.5 * Math.sin((2 * Math.PI * frequency * index) / rate)
  }

  const found = detectPitch(data, rate)
  t.is(found?.note, 57)
  t.true(Math.abs(found!.cents - 30) <= 3, String(found!.cents))
})

test('a note after some silence is still found', (t) => {
  const note = pluck(64)
  const data = new Float32Array(note.length + rate / 2)
  data.set(note, rate / 2)
  t.is(detectPitch(data, rate)?.note, 64)
})

test('noise, silence and a too-short sound have no pitch', (t) => {
  t.is(detectPitch(noiseHit(), rate), undefined)
  t.is(detectPitch(new Float32Array(rate), rate), undefined)
  t.is(detectPitch(new Float32Array(10), rate), undefined)
  t.is(detectPitch(new Float32Array(0), rate), undefined)
})

test('a short note is still found', (t) => {
  t.is(detectPitch(pluck(69, 0.04), rate)?.note, 69)
})

test('a sound pitched up an octave is half as long and an octave higher', (t) => {
  const note = pluck(57)
  const up = pitchSound(note, 57, 69, rate)
  t.true(Math.abs(up.length - note.length / 2) <= 1)
  t.is(detectPitch(up, rate)?.note, 69)
  const down = pitchSound(note, 57, 50, rate)
  t.is(detectPitch(down, rate)?.note, 50)
  t.is(pitchSound(note, 57, 57, rate), note)
})

test('a sound pitched far down is cut at the longest length, with a fade', (t) => {
  const note = pluck(60, 2)
  const down = pitchSound(note, 60, 24, rate, { maxSeconds: 3 })
  t.true(down.length <= 3 * rate, String(down.length))
  t.true(down.length >= 3 * rate - 2, String(down.length))
  t.is(down.at(-1), 0)
})

test('a pitched instrument plays one slice at every key in its range', (t) => {
  const instrument = new SampledInstrument([{ sound: pluck(57), note: 57 }], {
    sampleRate: rate,
  })
  t.is(instrument.mode, 'pitched')
  t.deepEqual(instrument.roots, [57])
  t.is(instrument.lowest, 21)
  t.is(instrument.highest, 93)
  t.is(detectPitch(instrument.soundFor(64)!, rate)?.note, 64)
  t.is(detectPitch(instrument.soundFor(45)!, rate)?.note, 45)
  t.is(instrument.soundFor(20), undefined)
  t.is(instrument.soundFor(94), undefined)
})

test('the same note comes back from the cache', (t) => {
  const instrument = new SampledInstrument([{ sound: pluck(57), note: 57 }], {
    sampleRate: rate,
    cacheSize: 2,
  })
  const first = instrument.soundFor(60)
  t.is(instrument.soundFor(60), first)
  instrument.soundFor(61)
  instrument.soundFor(60)
  instrument.soundFor(62)
  // 61 was the least recently used, so it was dropped; 60 stays.
  t.is(instrument.soundFor(60), first)
})

test('slices with notes split the keyboard into zones', (t) => {
  const low = pluck(40)
  const high = pluck(64)
  const instrument = new SampledInstrument(
    [
      { sound: high, note: 64 },
      { sound: noiseHit() },
      { sound: low, note: 40 },
    ],
    { sampleRate: rate }
  )
  t.deepEqual(instrument.roots, [40, 64])
  t.is(instrument.soundFor(40), low)
  t.is(instrument.soundFor(64), high)
  // 51 is nearer 40, 53 nearer 64.
  t.is(detectPitch(instrument.soundFor(51)!, rate)?.note, 51)
  t.is(detectPitch(instrument.soundFor(53)!, rate)?.note, 53)
  t.is(instrument.lowest, 4)
  t.is(instrument.highest, 100)
})

test('a set with no notes plays its first slice from middle C, or the root given', (t) => {
  const sound = pluck(60)
  const plain = new SampledInstrument([{ sound }, { sound: pluck(70) }], {
    sampleRate: rate,
  })
  t.deepEqual(plain.roots, [60])
  t.is(plain.soundFor(60), sound)
  const rooted = new SampledInstrument([{ sound }], {
    sampleRate: rate,
    root: 48,
  })
  t.is(rooted.soundFor(48), sound)
})

test('one slice can be chosen to play everywhere', (t) => {
  const chosen = pluck(50)
  const instrument = new SampledInstrument(
    [{ sound: pluck(64), note: 64 }, { sound: chosen }],
    { sampleRate: rate, slice: 1, root: 50 }
  )
  t.deepEqual(instrument.roots, [50])
  t.is(instrument.soundFor(50), chosen)
  const missing = new SampledInstrument([{ sound: chosen }], {
    sampleRate: rate,
    slice: 4,
  })
  t.is(missing.soundFor(60), undefined)
})

test('keys mode puts each slice on a key of its own', (t) => {
  const slices = [noiseHit(0.1), noiseHit(0.2), noiseHit(0.3)].map((sound) => ({
    sound,
  }))
  const instrument = instrumentFromSet(
    {
      slices: slices.map((slice, index) => ({
        ...slice,
        name: String(index + 1),
        file: '',
      })),
    },
    { sampleRate: rate, mode: 'keys', firstNote: 36 }
  )
  t.is(instrument.lowest, 36)
  t.is(instrument.highest, 38)
  t.is(instrument.soundFor(36), slices[0]!.sound)
  t.is(instrument.soundFor(38), slices[2]!.sound)
  t.is(instrument.soundFor(35), undefined)
  t.is(instrument.soundFor(39), undefined)
})

test('keys mode keeps each slice on its key when one is missing', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-keys-'))
  const data = new Float32Array(rate)
  for (const start of [0, 0.25, 0.5, 0.75]) {
    data.set(noiseHit(0.1), Math.round(start * rate))
  }

  const saved = saveSliceSet(
    'four',
    {
      data,
      sampleRate: rate,
      trim: { start: 0, end: data.length },
      markers: [0.25, 0.5, 0.75].map((time) => Math.round(time * rate)),
    },
    { directory }
  )
  fs.rmSync(path.join(saved.folder, '02.wav'))
  const set = loadSliceSet(saved.folder, rate)
  t.is(set.slices.length, 3)
  const instrument = instrumentFromSet(set, {
    sampleRate: rate,
    mode: 'keys',
    firstNote: 36,
  })
  t.is(instrument.soundFor(36), set.slices[0]!.sound)
  t.is(instrument.soundFor(37), undefined)
  t.is(instrument.soundFor(38), set.slices[1]!.sound)
  t.is(set.slices[1]!.name, '3')
  t.is(instrument.soundFor(39), set.slices[2]!.sound)
  t.is(instrument.highest, 39)
})

test('an instrument with no slices plays nothing', (t) => {
  const instrument = new SampledInstrument([], { sampleRate: rate })
  t.is(instrument.soundFor(60), undefined)
  t.deepEqual(instrument.roots, [])
})
