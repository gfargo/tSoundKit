import test from 'ava'
import {
  fadeEdges,
  filter,
  Limiter,
  noise,
  normalize,
  trimSilence,
} from '../dsp.js'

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
