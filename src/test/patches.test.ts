import test from 'ava'
import {
  cutoffHertz,
  DEFAULT_PATCH,
  envelopeSeconds,
  hertzText,
  lfoHertz,
  nudgePatch,
  paramText,
  parsePatch,
  PATCH_PARAMS,
  PATCH_SECTIONS,
  PATCHES,
  samePatch,
  secondsText,
  sectionParams,
} from '../patches.js'

test('knob curves span their ranges', (t) => {
  t.is(envelopeSeconds(0), 0.001)
  t.is(Math.round(envelopeSeconds(1)), 10)
  t.is(cutoffHertz(0), 20)
  t.is(Math.round(cutoffHertz(1)), 20_000)
  t.is(lfoHertz(0), 0.05)
  t.is(Math.round(lfoHertz(1)), 20)
})

test('writes times and frequencies short', (t) => {
  t.is(secondsText(0.004), '4 ms')
  t.is(secondsText(1.23), '1.2 s')
  t.is(secondsText(10), '10 s')
  t.is(hertzText(80), '80 Hz')
  t.is(hertzText(1234), '1.2 kHz')
  t.is(hertzText(20_000), '20 kHz')
  t.is(hertzText(0.5), '0.5 Hz')
})

test('every setting has a default inside its range and a short label', (t) => {
  for (const param of PATCH_PARAMS) {
    t.true(param.label.length <= 7, param.label)
    t.true(PATCH_SECTIONS.includes(param.section))
    const value = DEFAULT_PATCH[param.key]
    if (param.kind === 'choice') {
      t.true(param.choices.includes(value as string), param.key)
    } else {
      t.true(
        (value as number) >= param.min && (value as number) <= param.max,
        param.key
      )
    }
  }

  const keys = Object.keys(DEFAULT_PATCH).filter((key) => key !== 'name')
  t.deepEqual(
    PATCH_PARAMS.map((param) => param.key).toSorted(),
    keys.toSorted()
  )
  t.is(
    PATCH_SECTIONS.flatMap((section) => sectionParams(section)).length,
    PATCH_PARAMS.length
  )
})

test('every factory patch is in range, uniquely named and different', (t) => {
  const names = new Set(PATCHES.map((patch) => patch.name))
  t.is(names.size, PATCHES.length)
  for (const patch of PATCHES) {
    const { patch: parsed, problems } = parsePatch(patch)
    t.deepEqual(problems, [], patch.name)
    t.true(samePatch(parsed, patch), patch.name)
  }

  for (const [index, patch] of PATCHES.entries()) {
    for (const other of PATCHES.slice(index + 1)) {
      t.false(samePatch(patch, other), `${patch.name} and ${other.name}`)
    }
  }
})

test('nudging moves by steps, stops at the ends and wraps choices', (t) => {
  let patch = { ...DEFAULT_PATCH, cutoff: 0.5 }
  patch = nudgePatch(patch, 'cutoff', 1)
  t.is(patch.cutoff, 0.52)
  patch = nudgePatch(patch, 'cutoff', -1, true)
  t.is(patch.cutoff, 0.42)
  patch = nudgePatch(patch, 'cutoff', 100)
  t.is(patch.cutoff, 1)
  t.is(nudgePatch(DEFAULT_PATCH, 'envAmount', -100).envAmount, -1)
  t.is(nudgePatch(DEFAULT_PATCH, 'octave2', 5).octave2, 2)
  t.is(nudgePatch(DEFAULT_PATCH, 'wave1', 1).wave1, 'square')
  t.is(nudgePatch(DEFAULT_PATCH, 'wave1', -1).wave1, 'sine')
  // Many small steps land back on round numbers.
  let swept = DEFAULT_PATCH
  for (let index = 0; index < 10; index++) {
    swept = nudgePatch(swept, 'mix', 1)
  }

  t.is(swept.mix, 0.7)
})

test('writes settings as a panel shows them', (t) => {
  t.is(paramText(DEFAULT_PATCH, 'wave1'), 'saw')
  t.is(paramText({ ...DEFAULT_PATCH, cutoff: 1 }, 'cutoff'), '20 kHz')
  t.is(paramText({ ...DEFAULT_PATCH, attack: 0 }, 'attack'), '1 ms')
  t.is(paramText({ ...DEFAULT_PATCH, octave2: -1 }, 'octave2'), '-1')
  t.is(paramText({ ...DEFAULT_PATCH, semitone2: 7 }, 'semitone2'), '+7')
  t.is(paramText({ ...DEFAULT_PATCH, detune: 0 }, 'detune'), 'none')
  t.is(paramText({ ...DEFAULT_PATCH, mix: 0.5 }, 'mix'), 'even')
  t.is(paramText({ ...DEFAULT_PATCH, sustain: 0.7 }, 'sustain'), '70%')
})

test('reads a saved patch, filling gaps and fixing what is wrong', (t) => {
  const { patch, problems } = parsePatch({
    name: '  Mine ',
    cutoff: 3,
    wave1: 'square',
    wave2: 'kazoo',
    detune: 'lots',
  })
  t.is(patch.name, 'Mine')
  t.is(patch.cutoff, 1)
  t.is(patch.wave1, 'square')
  t.is(patch.wave2, DEFAULT_PATCH.wave2)
  t.is(patch.detune, DEFAULT_PATCH.detune)
  t.is(patch.release, DEFAULT_PATCH.release)
  t.is(problems.length, 2)
  t.deepEqual(parsePatch('nope').problems, ['A patch must be an object'])
})
