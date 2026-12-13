import test from 'ava'
import {
  crush,
  drive,
  fadeEdges,
  filter,
  Limiter,
  noise,
  normalize,
  trimSilence,
} from '../dsp.js'

/**
The amplitude of one frequency in `data`, read through a Hann window.
*/
const toneLevel = (
  data: Float32Array,
  frequency: number,
  sampleRate: number
) => {
  let real = 0
  let imaginary = 0
  let weights = 0
  for (let index = 0; index < data.length; index++) {
    const weight = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / data.length)
    const phase = (2 * Math.PI * frequency * index) / sampleRate
    real += data[index]! * weight * Math.cos(phase)
    imaginary += data[index]! * weight * Math.sin(phase)
    weights += weight
  }

  return (2 * Math.hypot(real, imaginary)) / weights
}

const decibels = (ratio: number) => 20 * Math.log10(ratio)

test('noise is repeatable and in range', (t) => {
  const a = noise(7)
  const b = noise(7)
  for (let index = 0; index < 100; index++) {
    const value = a()
    t.is(value, b())
    t.true(value >= -1 && value <= 1)
  }
})

test('dsp helpers shape a sound', (t) => {
  const sound = Float32Array.from({ length: 1000 }, (_, index) =>
    Math.sin(index / 3)
  )
  const peak = (data: Float32Array) => {
    let highest = 0
    for (const value of data) {
      highest = Math.max(highest, Math.abs(value))
    }

    return highest
  }

  const quiet = sound.map((value) => value * 0.1)
  const louder = normalize(quiet)
  t.true(Math.abs(peak(louder) - 0.9) < 0.01)
  const lowered = filter(Float32Array.from(sound), {
    type: 'lowpass',
    frequency: 100,
    q: 0.7,
    sampleRate: 44_100,
  })
  t.true(peak(lowered) < peak(sound))
  const faded = fadeEdges(Float32Array.from(sound), 44_100)
  t.is(Math.abs(faded[0]!), 0)
  t.is(Math.abs(faded.at(-1)!), 0)
  const padded = new Float32Array(2000)
  padded.set(sound)
  t.true(trimSilence(padded).length < 2000)
})

const sineWave = (
  frequency: number,
  seconds: number,
  sampleRate: number,
  level: number
) =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) =>
      level * Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  )

const stereo = (mono: Float32Array) => {
  const out = new Float32Array(mono.length * 2)
  for (const [index, value] of mono.entries()) {
    out[index * 2] = value
    out[index * 2 + 1] = value
  }

  return out
}

const largestStep = (data: Float32Array, channels = 2) => {
  let largest = 0
  for (let index = channels * 2; index < data.length; index++) {
    largest = Math.max(
      largest,
      Math.abs(
        data[index]! - 2 * data[index - channels]! + data[index - channels * 2]!
      )
    )
  }

  return largest
}

test('the limiter leaves quiet audio alone, only delayed', (t) => {
  const limiter = new Limiter({ sampleRate: 44_100 })
  const input = stereo(sineWave(440, 0.2, 44_100, 0.5))
  const output = limiter.process(Float32Array.from(input))
  const delay = limiter.latency * 2
  for (let index = delay; index < output.length; index++) {
    t.true(Math.abs(output[index]! - input[index - delay]!) < 1e-6)
  }

  t.is(limiter.takeReduction(), 1)
})

test('the limiter keeps loud audio under the ceiling without bending it', (t) => {
  const limiter = new Limiter({ sampleRate: 44_100, ceiling: 0.89 })
  // Quiet, then within 2 ms four times full scale, in small blocks.
  const swell = sineWave(220, 0.4, 44_100, 1).map((value, index) => {
    const ramp = Math.min(1, Math.max(0, (index - 4410) / 88))
    return value * (0.2 + 3.8 * (0.5 - 0.5 * Math.cos(Math.PI * ramp)))
  })
  const input = stereo(swell)
  const output = new Float32Array(input.length)
  for (let at = 0; at < input.length; at += 256) {
    output.set(limiter.process(input.slice(at, at + 256)), at)
  }

  let peak = 0
  for (const value of output) {
    peak = Math.max(peak, Math.abs(value))
  }

  t.true(peak <= 0.89 + 1e-6)
  t.true(peak > 0.85)
  t.true(limiter.takeReduction() < 0.25)
  // A 220 Hz sine at full scale bends by at most 0.0025 from one sample to
  // the next; a clipped corner or a jump in gain would be far larger.
  t.true(largestStep(output) < 0.01)
})

test('the limiter recovers after a peak', (t) => {
  const limiter = new Limiter({ sampleRate: 1000, release: 0.05 })
  const loud = stereo(sineWave(50, 0.05, 1000, 3))
  const quiet = stereo(sineWave(50, 1, 1000, 0.3))
  limiter.process(loud)
  const after = limiter.process(quiet)
  let tail = 0
  for (const value of after.subarray(-200)) {
    tail = Math.max(tail, Math.abs(value))
  }

  t.true(tail > 0.29)
})

test('the limiter turns a loud bass note down without buzz', (t) => {
  // A low piano note well over the ceiling. Were the gain to rise between
  // its peaks, it would ripple at twice the note's pitch: distortion.
  const sampleRate = 44_100
  const frequency = 27.5
  const limiter = new Limiter({ sampleRate })
  const input = stereo(sineWave(frequency, 2, sampleRate, 1.4))
  // 10 ms blocks of stereo frames.
  for (let at = 0; at < input.length; at += 882) {
    limiter.process(input.subarray(at, at + 882))
  }

  // Fit the note to the last second; what's left over is distortion.
  const start = sampleRate
  let sine = 0
  let cosine = 0
  for (let index = start; index < 2 * sampleRate; index++) {
    const phase = (2 * Math.PI * frequency * index) / sampleRate
    sine += input[index * 2]! * Math.sin(phase)
    cosine += input[index * 2]! * Math.cos(phase)
  }

  sine *= 2 / sampleRate
  cosine *= 2 / sampleRate
  let residual = 0
  let signal = 0
  for (let index = start; index < 2 * sampleRate; index++) {
    const phase = (2 * Math.PI * frequency * index) / sampleRate
    const fit = sine * Math.sin(phase) + cosine * Math.cos(phase)
    residual += (input[index * 2]! - fit) ** 2
    signal += fit ** 2
  }

  const distortion = 10 * Math.log10(residual / signal)
  t.true(distortion < -80, `distortion ${distortion.toFixed(1)} dB`)
})

test('a filtered sound decays to true silence, not to subnormal numbers', (t) => {
  // A short burst, then a second of nothing: the filter's ring decays past
  // anything audible, and numbers this small run many times slower.
  const sound = new Float32Array(44_100)
  for (let index = 0; index < 2000; index++) {
    sound[index] = Math.sin(index / 3)
  }

  filter(sound, { type: 'lowpass', frequency: 800, q: 0.7, sampleRate: 44_100 })
  const tiny = sound.filter((value) => value !== 0 && Math.abs(value) < 1e-30)
  t.is(tiny.length, 0)
  t.is(sound.at(-1), 0)
})

test('drive adds overtones without folding them back down', (t) => {
  // A high A at heavy drive: its 7th overtone, 24.6 kHz, is past the
  // Nyquist frequency and would fold back to 19.5 kHz.
  const sampleRate = 44_100
  const frequency = 3520
  const sound = Float32Array.from(
    { length: 16_384 },
    (_, index) => 0.8 * Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  )
  drive(sound, 4)
  const fundamental = toneLevel(sound, frequency, sampleRate)
  // Overtones below the Nyquist frequency are the drive working.
  t.true(toneLevel(sound, frequency * 3, sampleRate) / fundamental > 0.01)
  for (const overtone of [7, 9, 11, 13]) {
    const folded = sampleRate - frequency * overtone
    const alias = Math.abs(folded)
    const ratio = decibels(toneLevel(sound, alias, sampleRate) / fundamental)
    t.true(
      ratio < -60,
      `overtone ${overtone} folded back at ${ratio.toFixed(1)} dB`
    )
  }
})

test('drive keeps the sound in time with the dry signal', (t) => {
  // Gently driven, a quiet low tone comes out the same shape, only louder:
  // the oversampling filters add no delay.
  const sound = Float32Array.from(
    { length: 4000 },
    (_, index) => 0.01 * Math.sin((2 * Math.PI * 100 * index) / 44_100)
  )
  const driven = drive(Float32Array.from(sound), 2)
  const gain = 2 / Math.tanh(2)
  for (let index = 100; index < 3900; index++) {
    t.true(Math.abs(driven[index]! - sound[index]! * gain) < 1e-4)
  }
})

test('crush holds each sample a whole number of samples, at least one', (t) => {
  const ramp = () => Float32Array.from({ length: 8 }, (_, index) => index / 8)
  // A hold of 0 used to leave silence.
  const unheld = crush(ramp(), 16, 0)
  t.deepEqual([...unheld], [...ramp()])
  // 1.5 rounds to 2, where it used to take one sample in three.
  const held = crush(ramp(), 16, 1.5)
  t.deepEqual([...held], [0, 0, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75])
})

test('trimming silence fades the cut instead of stepping down', (t) => {
  // A decaying tone: the cut lands where it is still at the threshold.
  const sound = Float32Array.from(
    { length: 44_100 },
    (_, index) => Math.exp(-index / 2000) * Math.sin(index * 0.3)
  )
  const trimmed = trimSilence(sound)
  t.true(trimmed.length < sound.length)
  t.is(Math.abs(trimmed.at(-1)!), 0)
  // The fade is short: the sound well before the cut is untouched.
  const index = trimmed.length - 200
  t.is(
    trimmed[index],
    Math.fround(Math.exp(-index / 2000) * Math.sin(index * 0.3))
  )
})

test('a short trimmed sound does not hold on to a long buffer', (t) => {
  const long = new Float32Array(44_100)
  long.fill(0.5, 0, 1000)
  const short = trimSilence(long)
  t.is(short.length, 1000)
  t.is(short.buffer.byteLength, 1000 * 4)
  t.not(short.buffer, long.buffer)
  // A short cut stays a view: no copy for a few samples.
  const full = new Float32Array(1000)
  full.fill(0.5, 0, 900)
  const kept = trimSilence(full)
  t.is(kept.length, 900)
  t.is(kept.buffer, full.buffer)
})

test('the limiter keeps the wave between samples under the ceiling too', (t) => {
  // A quarter of the sample rate at 45 degrees: every sample lands at 71% of
  // the crest, so the samples look 3 dB quieter than the wave they carry.
  const sampleRate = 44_100
  const limiter = new Limiter({ sampleRate, ceiling: 0.89 })
  const input = stereo(
    Float32Array.from(
      { length: sampleRate / 2 },
      (_, index) => 2 * Math.sin((Math.PI / 2) * index + Math.PI / 4)
    )
  )
  for (let at = 0; at < input.length; at += 512) {
    limiter.process(input.subarray(at, at + 512))
  }

  const left = Float32Array.from(
    { length: sampleRate / 4 },
    (_, index) => input[(sampleRate / 4 + index) * 2]!
  )
  // The wave's crest is the tone's amplitude.
  const crest = toneLevel(left, sampleRate / 4, sampleRate)
  t.true(crest <= 0.89 * 1.01, `crest ${crest.toFixed(3)}`)
  t.true(crest > 0.85)
})
