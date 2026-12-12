import test from 'ava'
import { fadeEdges, filter, noise, normalize, trimSilence } from '../dsp.js'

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
