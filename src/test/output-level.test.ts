import test from 'ava'
import { soundPart } from '../header.js'
import { LevelFilter, OutputLevel } from '../output-level.js'

const RATE = 44_100

const tone = (hertz: number, frames = RATE / 2) => {
  const audio = new Float32Array(frames * 2)
  for (let frame = 0; frame < frames; frame++) {
    const value = 0.5 * Math.sin((2 * Math.PI * hertz * frame) / RATE)
    audio[frame * 2] = value
    audio[frame * 2 + 1] = value
  }

  return audio
}

const peakOf = (audio: Float32Array) => {
  let peak = 0
  for (const value of audio.subarray(audio.length / 2)) {
    peak = Math.max(peak, Math.abs(value))
  }

  return peak
}

test('at full, the sound is left exactly as it is', (t) => {
  const audio = tone(440)
  const before = Float32Array.from(audio)
  t.is(new LevelFilter(new OutputLevel(), RATE, 2).process(audio), audio)
  t.deepEqual(audio, before)
})

test('the volume follows a fader without a click, down to silence', (t) => {
  const level = new OutputLevel()
  const filter = new LevelFilter(level, RATE, 2)
  filter.process(tone(440))
  level.volume = 0
  const audio = filter.process(tone(440))
  let step = 0
  for (let index = 2; index < audio.length; index++) {
    step = Math.max(step, Math.abs(audio[index]! - audio[index - 2]!))
  }

  t.true(step < 0.04)
  t.true(peakOf(audio) < 1e-4)
  level.volume = 1
  filter.process(tone(440))
  const back = peakOf(filter.process(tone(440)))
  t.true(Math.abs(back - 0.5) < 0.001)
})

test('a darker tone takes the top off and leaves the bass', (t) => {
  const level = new OutputLevel()
  level.tone = 0.4
  const high = peakOf(new LevelFilter(level, RATE, 2).process(tone(8000)))
  const low = peakOf(new LevelFilter(level, RATE, 2).process(tone(60)))
  t.true(high < 0.05, String(high))
  t.true(low > 0.45, String(low))
})

test('the header says when the volume is down', (t) => {
  const level = new OutputLevel()
  t.is(level.text, undefined)
  level.volume = 0.64
  t.is(level.text, 'vol 64%')
  t.deepEqual(soundPart({ volume: level.text }), { text: 'vol 64%' })
  t.is(soundPart({ volume: level.text, muted: true })?.text, 'muted')
  level.volume = NaN
  t.is(level.volume, 1)
})

test('a mute from tFx is silent, and the volume is there after', (t) => {
  const level = new OutputLevel()
  const changes: string[] = []
  const stop = level.listen(({ what, from }) => {
    changes.push(`${from} ${what}`)
  })
  const filter = new LevelFilter(level, RATE, 2)
  const peak = () => {
    const audio = filter.process(tone(440))
    return peakOf(audio)
  }

  level.volume = 0.5
  level.setFromFx({ muted: true })
  t.is(level.text, 'muted in tFx')
  t.true(peak() < 1e-4)
  level.setFromFx({ muted: false, volume: 0.5 })
  t.is(level.text, 'vol 50%')
  const back = peak()
  t.true(Math.abs(back - 0.125) < 0.001)
  t.deepEqual(changes, ['app volume', 'tfx muted', 'tfx muted'])
  stop()
  level.volume = 1
  t.is(changes.length, 3)
})
