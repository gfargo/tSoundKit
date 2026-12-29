import test from 'ava'
import { detectPitch } from '../instrument.js'
import {
  DEFAULT_PATCH,
  OSCILLATOR_WAVES,
  type Patch,
  PATCHES,
} from '../patches.js'
import {
  Envelope,
  fastTanh,
  LadderFilter,
  Lfo,
  oscillator,
  PolySynth,
  StateVariableFilter,
} from '../synth.js'

const RATE = 44_100

/**
The amplitude of one frequency in `data`, read through a Hann window.
*/
const toneLevel = (data: Float32Array, frequency: number) => {
  let real = 0
  let imaginary = 0
  let weights = 0
  for (let index = 0; index < data.length; index++) {
    const weight = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / data.length)
    const phase = (2 * Math.PI * frequency * index) / RATE
    real += data[index]! * weight * Math.cos(phase)
    imaginary += data[index]! * weight * Math.sin(phase)
    weights += weight
  }

  return (2 * Math.hypot(real, imaginary)) / weights
}

const peak = (data: Float32Array, from = 0, to = data.length) => {
  let top = 0
  for (let index = from; index < to; index++) {
    top = Math.max(top, Math.abs(data[index]!))
  }

  return top
}

const play = (synth: PolySynth, frames: number) => {
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)
  synth.render(left, right, 0, frames)
  return { left, right }
}

/**
A plain, steady tone: one sine, the filter open.
*/
const PURE: Patch = {
  ...DEFAULT_PATCH,
  wave1: 'sine',
  mix: 0,
  detune: 0,
  cutoff: 1,
  resonance: 0,
  envAmount: 0,
  keyTrack: 0,
  attack: 0,
  sustain: 1,
  release: 0.2,
  spread: 0,
}

test('fastTanh stays close to tanh and inside -1 to 1', (t) => {
  for (let x = -6; x <= 6; x += 0.05) {
    t.true(Math.abs(fastTanh(x) - Math.tanh(x)) < 0.03)
    t.true(Math.abs(fastTanh(x)) <= 1)
  }
})

test('every wave stays inside -1 to 1 and centred on zero', (t) => {
  const increment = 220 / RATE
  for (const wave of OSCILLATOR_WAVES) {
    for (const width of [0.5, 0.1]) {
      let sum = 0
      let top = 0
      const cycles = 200
      const count = Math.round(cycles / increment)
      let phase = 0
      for (let index = 0; index < count; index++) {
        const value = oscillator(wave, phase, increment, width)
        sum += value
        top = Math.max(top, Math.abs(value))
        phase = (phase + increment) % 1
      }

      t.true(top <= 1.05, `${wave} peaks at ${top}`)
      t.true(Math.abs(sum / count) < 0.02, `${wave} sits off zero`)
    }
  }
})

test('the saw is band-limited: little alias below a high note', (t) => {
  const frequency = 3520
  const increment = frequency / RATE
  const smooth = new Float32Array(RATE / 4)
  const naive = new Float32Array(RATE / 4)
  let phase = 0
  for (let index = 0; index < smooth.length; index++) {
    smooth[index] = oscillator('saw', phase, increment)
    naive[index] = 2 * phase - 1
    phase = (phase + increment) % 1
  }

  // The 13th harmonic folds back to 44100 - 13 * 3520 = -1660 Hz.
  t.true(toneLevel(smooth, 1660) < toneLevel(naive, 1660) / 3)
})

test('an envelope rises, falls to sustain, and releases to silence', (t) => {
  const envelope = new Envelope(RATE)
  envelope.set({ attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.1 })
  envelope.gateOn()
  let frames = 0
  while (envelope.stage === 'attack') {
    envelope.next()
    frames++
  }

  // On time, to within a millisecond.
  t.true(Math.abs(frames - 0.01 * RATE) < RATE / 1000, `${frames} frames`)
  for (let index = 0; index < RATE; index++) {
    envelope.next()
  }

  t.is(envelope.stage, 'sustain')
  t.is(envelope.value, 0.5)
  envelope.gateOff()
  for (let index = 0; index < 0.1 * RATE; index++) {
    envelope.next()
  }

  t.true(envelope.value < 0.5 * 0.02)
  for (let index = 0; index < RATE; index++) {
    envelope.next()
  }

  t.false(envelope.active)
})

test('a note played again rises from where the envelope is, with no jump', (t) => {
  const envelope = new Envelope(RATE)
  envelope.set({ attack: 0.05, decay: 0.1, sustain: 1, release: 0.5 })
  envelope.gateOn()
  for (let index = 0; index < RATE / 2; index++) {
    envelope.next()
  }

  envelope.gateOff()
  for (let index = 0; index < RATE / 10; index++) {
    envelope.next()
  }

  const before = envelope.value
  envelope.gateOn()
  const after = envelope.next()
  t.true(after >= before && after - before < 0.01)
})

test('legato keeps a held envelope going', (t) => {
  const envelope = new Envelope(RATE)
  envelope.set({ attack: 0.001, decay: 0.01, sustain: 0.4, release: 0.1 })
  envelope.gateOn()
  for (let index = 0; index < RATE / 4; index++) {
    envelope.next()
  }

  envelope.gateOn(false)
  t.is(envelope.stage, 'sustain')
})

const tone = (frequency: number, frames = RATE / 2) =>
  Float32Array.from(
    { length: frames },
    (_, index) => 0.5 * Math.sin((2 * Math.PI * frequency * index) / RATE)
  )

test('the ladder filter passes lows and cuts highs by 24 dB an octave', (t) => {
  const run = (frequency: number) => {
    const filter = new LadderFilter(RATE)
    const input = tone(frequency)
    const output = input.map((value) => filter.process(value, 1000, 0))
    return toneLevel(output, frequency) / toneLevel(input, frequency)
  }

  t.true(run(100) > 0.8)
  // Two octaves above the cutoff: about -48 dB.
  t.true(run(4000) < 0.01)
})

test('ladder resonance rings at the cutoff', (t) => {
  const filter = new LadderFilter(RATE)
  const input = new Float32Array(RATE / 2)
  input[0] = 1
  const output = input.map((value) => filter.process(value, 500, 0.97))
  const ringing = output.subarray(RATE / 8)
  t.true(toneLevel(ringing, 500) > 10 * toneLevel(ringing, 1500))
  t.true(output.every((value) => Number.isFinite(value)))
})

test('the state-variable filter splits low, high and band', (t) => {
  const level = (mode: 'lowpass' | 'highpass' | 'bandpass', at: number) => {
    const filter = new StateVariableFilter(RATE)
    const input = tone(at)
    const output = input.map((value) => filter.process(value, 1000, 0.2, mode))
    return toneLevel(output, at) / 0.5
  }

  t.true(level('lowpass', 100) > 0.9)
  t.true(level('lowpass', 8000) < 0.05)
  t.true(level('highpass', 100) < 0.05)
  t.true(level('highpass', 8000) > 0.9)
  t.true(level('bandpass', 1000) > level('bandpass', 8000) * 5)
})

test('an LFO runs at its rate and stays within -1 to 1', (t) => {
  const lfo = new Lfo(RATE)
  lfo.rate = 5
  const values = Float32Array.from({ length: RATE }, () => lfo.next())
  t.true(peak(values) <= 1)
  let rises = 0
  for (let index = 1; index < values.length; index++) {
    if (values[index - 1]! < 0 && values[index]! >= 0) {
      rises++
    }
  }

  t.true(rises >= 4 && rises <= 5)
})

test('the random LFO holds a level for each cycle, the same for one seed', (t) => {
  const run = () => {
    const lfo = new Lfo(RATE, 3)
    lfo.wave = 'random'
    lfo.rate = 10
    return Float32Array.from({ length: RATE / 2 }, () => lfo.next())
  }

  const first = run()
  t.deepEqual(first, run())
  t.is(first[0], first[RATE / 20 - 1])
  t.not(first[0], first[RATE / 10 + 10])
})

test('plays a note in tune', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.noteOn(69)
  const { left } = play(synth, RATE / 2)
  const pitch = detectPitch(left, RATE)
  t.is(pitch?.note, 69)
  t.true(Math.abs(pitch!.cents) < 3)
})

test('oscillator 2 sits its octave and semitones away', (t) => {
  const synth = new PolySynth(RATE, {
    ...PURE,
    wave2: 'sine',
    mix: 1,
    octave2: 1,
    semitone2: 7,
  })
  synth.noteOn(48)
  const pitch = detectPitch(play(synth, RATE / 2).left, RATE)
  t.is(pitch?.note, 48 + 12 + 7)
})

test('plays a chord on several voices and lets them ring out', (t) => {
  const synth = new PolySynth(RATE, PURE)
  for (const note of [60, 64, 67]) {
    synth.noteOn(note)
  }

  play(synth, 1000)
  t.is(synth.sounding, 3)
  t.deepEqual(synth.held, [60, 64, 67])
  synth.noteOff(64)
  t.deepEqual(synth.held, [60, 67])
  t.deepEqual(synth.notes, [60, 64, 67])
  synth.releaseAll()
  play(synth, RATE * 2)
  t.is(synth.sounding, 0)
  t.deepEqual(synth.notes, [])
})

test('the same note played again takes back its own voice', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.noteOn(60)
  synth.noteOn(60)
  play(synth, 100)
  t.is(synth.sounding, 1)
})

test('with every voice busy, a new note takes the oldest held one', (t) => {
  const synth = new PolySynth(RATE, PURE, { voices: 3 })
  for (const note of [60, 62, 64]) {
    synth.noteOn(note)
  }

  synth.noteOn(65)
  play(synth, 100)
  t.deepEqual(synth.held, [62, 64, 65])
})

test('a voice ringing out is taken before one still held', (t) => {
  const synth = new PolySynth(RATE, { ...PURE, release: 0.8 }, { voices: 3 })
  for (const note of [60, 62, 64]) {
    synth.noteOn(note)
  }

  play(synth, 1000)
  synth.noteOff(64)
  play(synth, 100)
  synth.noteOn(67)
  play(synth, 100)
  t.deepEqual(synth.held, [60, 62, 67])
})

test('the sustain pedal holds notes until it comes up', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.setSustain(true)
  synth.noteOn(60)
  synth.noteOff(60)
  play(synth, 1000)
  t.deepEqual(synth.held, [60])
  synth.setSustain(false)
  t.deepEqual(synth.held, [])
})

test('mono plays the newest key and goes back to the one still held', (t) => {
  const synth = new PolySynth(RATE, { ...PURE, voiceMode: 'mono' })
  synth.noteOn(60)
  synth.noteOn(67)
  play(synth, 100)
  t.deepEqual(synth.notes, [67])
  synth.noteOff(67)
  const back = play(synth, RATE / 2).left
  t.deepEqual(synth.notes, [60])
  t.is(detectPitch(back, RATE)?.note, 60)
  synth.noteOff(60)
  play(synth, RATE * 2)
  t.is(synth.sounding, 0)
})

test('legato slides between overlapping notes without starting again', (t) => {
  const synth = new PolySynth(RATE, {
    ...PURE,
    voiceMode: 'legato',
    attack: 0.5,
  })
  synth.noteOn(60)
  play(synth, RATE / 100)
  const rising = synth.voices[0]!.amp.value
  synth.noteOn(64)
  play(synth, 1)
  // Still partway up its slow attack, not started over from where it was.
  t.true(synth.voices[0]!.amp.value >= rising)
  t.is(synth.voices[0]!.amp.stage, 'attack')
})

test('glide slides from the last note to the new one', (t) => {
  const synth = new PolySynth(RATE, {
    ...PURE,
    voiceMode: 'mono',
    glide: 0.5,
  })
  synth.noteOn(48)
  play(synth, RATE / 4)
  synth.noteOn(60)
  const early = detectPitch(play(synth, 2048).left, RATE, { minClarity: 0.5 })
  play(synth, RATE)
  const late = detectPitch(play(synth, 4096).left, RATE)
  t.true(early!.note < 60)
  t.is(late?.note, 60)
})

test('notes held in poly stop when let go after a change to legato', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.noteOn(60)
  synth.noteOn(64)
  play(synth, 100)
  synth.patch = { ...PURE, voiceMode: 'legato' }
  play(synth, 100)
  // The newest held key plays on, in one voice.
  t.deepEqual(synth.held, [64])
  synth.noteOff(60)
  t.deepEqual(synth.held, [64])
  synth.noteOff(64)
  t.deepEqual(synth.held, [])
  play(synth, RATE * 2)
  t.is(synth.sounding, 0)
})

test('a held key goes back to the older one after a change to mono', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.noteOn(60)
  synth.noteOn(67)
  synth.patch = { ...PURE, voiceMode: 'mono' }
  synth.noteOff(67)
  t.deepEqual(synth.held, [60])
  synth.noteOff(60)
  play(synth, RATE * 2)
  t.is(synth.sounding, 0)
})

test('a note held in mono stops when let go after a change to poly', (t) => {
  const synth = new PolySynth(RATE, { ...PURE, voiceMode: 'mono' })
  synth.noteOn(60)
  synth.noteOn(64)
  synth.patch = PURE
  synth.noteOff(64)
  synth.noteOff(60)
  t.deepEqual(synth.held, [])
  play(synth, RATE * 2)
  t.is(synth.sounding, 0)
  // Back in mono, no stale key: a new note starts from silence and stops.
  synth.patch = { ...PURE, voiceMode: 'legato' }
  synth.noteOn(62)
  t.deepEqual(synth.held, [62])
  synth.noteOff(62)
  t.deepEqual(synth.held, [])
})

test('pedal holds carry across a change of voice mode', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.setSustain(true)
  synth.noteOn(60)
  synth.noteOn(64)
  synth.noteOff(60)
  synth.noteOff(64)
  synth.patch = { ...PURE, voiceMode: 'mono' }
  t.deepEqual(synth.held, [64])
  synth.setSustain(false)
  t.deepEqual(synth.held, [])
  synth.setSustain(true)
  synth.noteOn(67)
  synth.noteOff(67)
  synth.patch = PURE
  synth.setSustain(false)
  t.deepEqual(synth.held, [])
})

test('render adds to what is in the buffer', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.noteOn(60)
  const left = new Float32Array(100).fill(1)
  const right = new Float32Array(100).fill(1)
  synth.render(left, right, 10, 50)
  t.is(left[0], 1)
  t.is(left[99], 1)
  t.not(left[30], 1)
})

test('a knob turned mid-note eases over rather than clicking', (t) => {
  const synth = new PolySynth(RATE, { ...DEFAULT_PATCH, cutoff: 0.2 })
  synth.noteOn(48)
  play(synth, RATE / 4)
  synth.patch = { ...synth.patch, cutoff: 1, volume: 1 }
  const { left } = play(synth, RATE / 10)
  let jump = 0
  for (let index = 1; index < left.length; index++) {
    jump = Math.max(jump, Math.abs(left[index]! - left[index - 1]!))
  }

  t.true(jump < 0.1, `jumped ${jump}`)
})

test('spread places voices apart in stereo; none keeps them centred', (t) => {
  const centred = new PolySynth(RATE, { ...PURE, spread: 0 })
  centred.noteOn(60)
  const flat = play(centred, 2000)
  t.deepEqual(flat.left, flat.right)
  const wide = new PolySynth(RATE, { ...PURE, spread: 1 })
  wide.noteOn(60)
  const panned = play(wide, 2000)
  t.true(peak(panned.left) > peak(panned.right) * 1.5)
})

test('softer notes play quieter, as much as the velocity knob says', (t) => {
  const level = (velocity: number, sensitivity: number) => {
    const synth = new PolySynth(RATE, { ...PURE, velocity: sensitivity })
    synth.noteOn(60, velocity)
    return peak(play(synth, RATE / 4).left)
  }

  t.true(level(0.2, 1) < level(1, 1) / 2)
  t.true(Math.abs(level(0.2, 0) - level(1, 0)) < 0.001)
})

test('every factory patch plays a full chord cleanly and comes to rest', (t) => {
  for (const patch of PATCHES) {
    const synth = new PolySynth(RATE, patch)
    for (const note of [36, 48, 55, 60, 64, 67, 72, 84]) {
      synth.noteOn(note, 1)
    }

    const held = play(synth, RATE)
    synth.releaseAll()
    // Rendered a second at a time until every voice has rung out.
    for (let second = 0; second < 15 && synth.sounding > 0; second++) {
      play(synth, RATE)
    }

    const top = Math.max(peak(held.left), peak(held.right))
    t.true(top > 0.01 && top < 1, `${patch.name} peaks at ${top}`)
    t.true(
      held.left.every((value) => Number.isFinite(value)),
      patch.name
    )
    t.is(synth.sounding, 0, patch.name)
  }
})

test('silence stops every voice at once', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.noteOn(60)
  synth.noteOn(64)
  play(synth, 100)
  synth.silence()
  t.is(synth.sounding, 0)
  t.is(peak(play(synth, 100).left), 0)
})

test('the pitch wheel bends notes, and eases to where it is', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.bend = 2
  synth.noteOn(69)
  play(synth, RATE / 5)
  const up = detectPitch(play(synth, RATE / 2).left, RATE)
  t.is(up?.note, 71)
  t.true(Math.abs(up!.cents) < 3)
  synth.bend = -1
  const { left } = play(synth, RATE / 5)
  let jump = 0
  for (let index = 1; index < left.length; index++) {
    jump = Math.max(jump, Math.abs(left[index]! - left[index - 1]!))
  }

  t.true(jump < 0.1)
  t.is(detectPitch(play(synth, RATE / 2).left, RATE)?.note, 68)
  synth.bend = 0
  play(synth, RATE / 5)
  t.is(detectPitch(play(synth, RATE / 2).left, RATE)?.note, 69)
})

test('a note that does not bend stays on pitch', (t) => {
  const synth = new PolySynth(RATE, PURE)
  synth.bend = 2
  synth.noteOn(69, 0.8, { bends: false })
  play(synth, RATE / 5)
  t.is(detectPitch(play(synth, RATE / 2).left, RATE)?.note, 69)
  // Played by hand as well, it bends, and goes on bending when the loop
  // plays it again.
  synth.noteOn(69)
  synth.noteOn(69, 0.8, { bends: false })
  play(synth, RATE / 5)
  t.is(detectPitch(play(synth, RATE / 2).left, RATE)?.note, 71)
})

test('one voice bends as the key it goes back to does', (t) => {
  const synth = new PolySynth(RATE, { ...PURE, voiceMode: 'mono', glide: 0 })
  synth.bend = 2
  synth.noteOn(60)
  synth.noteOn(69, 0.8, { bends: false })
  play(synth, RATE / 5)
  t.is(detectPitch(play(synth, RATE / 2).left, RATE)?.note, 69)
  synth.noteOff(69)
  play(synth, RATE / 5)
  t.is(detectPitch(play(synth, RATE / 2).left, RATE)?.note, 62)
})
