import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  cachedKitSounds,
  defaultPadSettings,
  findKit,
  KITS,
  kitSounds,
  loadSampleDirectory,
  PAD_LAYOUTS,
  PAD_ROWS,
  padIndex,
  padKey,
  padKeyRows,
  PADS,
  drumPadColors,
  setPadKeys,
  shapeSound,
  storeKitSounds,
  SYNTH_RATE,
  synthesize,
  trackForKey,
  TunedSounds,
} from '../drums/index.js'
import { encodeWav } from '../wav.js'
import { APP_KITS } from './fixtures/drum-kits.js'

/**
A sound's length and the SHA-256 of its samples, as the fixture has them.
*/
const print = (sound: Float32Array): string =>
  `${sound.length} ${crypto
    .createHash('sha256')
    .update(new Uint8Array(sound.buffer, sound.byteOffset, sound.byteLength))
    .digest('hex')}`

for (const [app, prints] of Object.entries(APP_KITS)) {
  const kits = [...new Set(prints.map((line) => line.split(' ', 1)[0]!))]

  test(`every kit ${app} has plays the same, sample for sample`, (t) => {
    const made = kits.flatMap((name) => {
      const kit = findKit(name)
      if (!kit) {
        return `${name} is missing`
      }

      const { sounds } = kitSounds(kit)
      return PADS.map((pad) => `${name} ${pad.id} ${print(sounds[pad.id])}`)
    })
    t.deepEqual(made, [...prints])
  })

  test(`${app}'s kits keep their names and order`, (t) => {
    // A saved bank names its kit; the first kit is the fallback.
    t.deepEqual(
      KITS.slice(0, kits.length).map((kit) => kit.name),
      kits
    )
  })
}

test('the kits are the union of both apps', (t) => {
  t.deepEqual(
    KITS.map((kit) => kit.name),
    ['Circuit', 'Studio', 'Dusty', 'Boom', 'Brush', 'Clank', 'Chip', 'Hand']
  )
  for (const kit of KITS) {
    t.deepEqual(
      Object.keys(kit.voices).toSorted(),
      PADS.map((pad) => pad.id).toSorted()
    )
  }
})

test('findKit ignores case and tells an unknown kit', (t) => {
  t.is(findKit('dUsTy')?.name, 'Dusty')
  t.is(findKit('Nope'), undefined)
  t.is(findKit(undefined), undefined)
})

test('synthesize is the same for the same seed, and peaks at 0.9', (t) => {
  const voice = KITS[0]!.voices.snare
  const once = synthesize(voice, {}, 7)
  t.deepEqual(print(synthesize(voice, {}, 7)), print(once))
  t.notDeepEqual(print(synthesize(voice, {}, 8)), print(once))
  let peak = 0
  for (const value of once) {
    peak = Math.max(peak, Math.abs(value))
  }

  t.true(Math.abs(peak - 0.9) < 0.01)
})

test('kit sounds are made once and kept', (t) => {
  const kit = findKit('Chip')!
  t.is(kitSounds(kit), kitSounds(kit))
  t.is(cachedKitSounds('Chip'), kitSounds(kit))
  const other = { name: 'Elsewhere', sounds: kitSounds(kit).sounds }
  t.is(storeKitSounds(other), other)
  t.is(storeKitSounds({ ...other }), other)
})

test('twelve pads, drawn as three rows of four', (t) => {
  t.is(PADS.length, 12)
  t.deepEqual(PAD_ROWS.flat().toSorted(), PADS.map((pad) => pad.id).toSorted())
  t.is(PADS[padIndex('ride')]!.id, 'ride')
  t.deepEqual(defaultPadSettings('openHat'), {
    level: 1,
    pan: 0.25,
    tune: 0,
    decay: 1,
    mute: false,
  })
})

test('pad keys follow the QWERTY layout, or the AZERTY one', (t) => {
  t.deepEqual(
    PAD_LAYOUTS.qwerty,
    PADS.map((pad) => pad.key)
  )
  t.is(padKeyRows(), 'QWER ASDF ZXCV')
  t.is(trackForKey('Z'), padIndex('kick'))
  t.is(padKey(padIndex('kick')), 'z')

  setPadKeys(PAD_LAYOUTS.azerty)
  try {
    t.is(padKeyRows(), 'AZER QSDF WXCV')
    t.is(trackForKey('w'), padIndex('kick'))
    t.is(trackForKey('q'), padIndex('clap'))
    t.is(padKey(padIndex('cowbell')), 'z')
  } finally {
    setPadKeys(PAD_LAYOUTS.qwerty)
  }

  t.is(padKey(99), '')
  t.is(trackForKey('p'), undefined)
})

test('a folder of WAV files fills the pads it names', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-drums-'))
  try {
    const hit = new Float32Array(2000).fill(0.5)
    fs.writeFileSync(path.join(folder, 'BD.wav'), encodeWav(hit, SYNTH_RATE))
    fs.writeFileSync(
      path.join(folder, 'Hi-Hat.WAV'),
      encodeWav(hit, SYNTH_RATE)
    )
    fs.writeFileSync(path.join(folder, 'snare.wav'), 'not a wav')
    const fallback = findKit('Boom')!
    const loaded = loadSampleDirectory(folder, fallback)
    t.deepEqual(loaded.found, ['kick', 'closedHat'])
    t.is(loaded.problems.length, 1)
    t.true(loaded.problems[0]!.startsWith('snare.wav: '))
    t.is(loaded.set.name, `Samples (${path.basename(folder)})`)
    t.is(loaded.set.sounds.kick.length, 2000)
    t.is(loaded.set.sounds.snare, kitSounds(fallback).sounds.snare)
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }

  const missing = loadSampleDirectory(path.join(os.tmpdir(), 'tsk-no-such'))
  t.deepEqual(missing.found, [])
  t.true(missing.problems[0]!.startsWith("Can't read "))
})

test('shapeSound tunes and shortens a copy of the sound', (t) => {
  const sound = kitSounds(KITS[0]!).sounds.ride
  const same = shapeSound(sound, { tune: 0, decay: 1 })
  t.not(same, sound)
  t.deepEqual(print(same), print(sound))
  const up = shapeSound(sound, { tune: 12, decay: 1 })
  t.true(Math.abs(up.length - sound.length / 2) < 4)
  const short = shapeSound(sound, { tune: 0, decay: 0.5 })
  t.is(short.length, Math.round(sound.length * 0.5))
  t.true(Math.abs(short.at(-1)!) < 1e-3)

  const tuned = new TunedSounds()
  t.deepEqual(
    print(shapeSound(sound, { tune: 12, decay: 1 }, tuned)),
    print(up)
  )
  t.is(tuned.get(sound, 12), tuned.get(sound, 12))
})

test('TunedSounds makes a long sound a slice at a time', (t) => {
  const sound = kitSounds(KITS[0]!).sounds.crash
  const tuned = new TunedSounds()
  t.is(tuned.ready(sound, -5), undefined)
  const steps: Array<() => void> = []
  let done = 0
  const later = (step: () => void) => {
    steps.push(step)
  }

  const finished = () => {
    done++
  }

  tuned.make(sound, -5, later, finished)
  tuned.make(sound, -5, later, finished)
  let slices = 0
  while (steps.length > 0) {
    steps.shift()!()
    slices++
  }

  t.true(slices > 1)
  t.is(done, 2)
  t.deepEqual(
    print(tuned.ready(sound, -5)!),
    print(shapeSound(sound, { tune: -5, decay: 1 }))
  )
})

test('pads are colored by the kind of drum', (t) => {
  const colors = drumPadColors((note) => PADS.find(({ midi }) => midi === note))
  t.is(colors.size, 12)
  t.is(colors.get(36), 'red')
  t.is(colors.get(35), undefined)
})
