/* eslint-disable @typescript-eslint/no-deprecated -- These tests cover clicksBetween, which no app uses, kept until a release drops it. */
import test from 'ava'
import {
  beatsBetween,
  CLICK_LENGTH,
  CLICK_SETTINGS,
  clickSound,
  clickSounds,
  clicksBetween,
  clickVolumeReason,
  countInLength,
} from '../click.js'

const peak = (sound: Float32Array) => {
  let top = 0
  for (const value of sound) {
    top = Math.max(top, Math.abs(value))
  }

  return top
}

test('a click is short, starts and ends at silence, and repeats exactly', (t) => {
  const sound = clickSound(44_100, false)
  t.is(sound.length, Math.round(44_100 * CLICK_LENGTH))
  t.is(Math.abs(sound[0]!), 0)
  t.true(Math.abs(sound.at(-1)!) < 1e-6)
  t.true(sound.every((value) => Math.abs(value) <= 1))
  t.deepEqual(clickSound(44_100, false), sound)
})

test('the accented click is higher', (t) => {
  // Count zero crossings in the first few milliseconds.
  const crossings = (sound: Float32Array) => {
    let count = 0
    for (let index = 1; index < 400; index++) {
      if (Math.sign(sound[index]!) !== Math.sign(sound[index - 1]!)) {
        count++
      }
    }

    return count
  }

  const { high, low } = clickSounds(48_000)
  t.true(crossings(high) > crossings(low))
  t.is(high.length, low.length)
})

test('the click level follows the volume, and stays as it was by default', (t) => {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
  const full = clickSound(44_100, false)
  const accented = clickSound(44_100, true)
  t.deepEqual(clickSound(44_100, false, { level: 1 }), full)
  t.deepEqual(clickSounds(44_100).high, accented)
  t.true(Math.abs(peak(full) - 0.8) < 0.1)

  const half = clickSound(44_100, false, { level: 0.5 })
  t.true(near(peak(half), peak(full) / 2))
  t.is(peak(clickSound(44_100, false, { level: 0 })), 0)
  t.deepEqual(clickSound(44_100, false, { level: 2 }), full)

  const { high, low } = clickSounds(44_100, { level: 0.25, accentLevel: 1 })
  t.true(near(peak(high), peak(accented)))
  t.true(near(peak(low), peak(full) / 4))
  // The accent follows the level unless it has its own.
  const quiet = clickSounds(44_100, { level: 0.5 })
  t.true(near(peak(quiet.high), peak(accented) / 2))
})

test('a click volume setting is checked from 0 to 1', (t) => {
  t.deepEqual(CLICK_SETTINGS, { clickVolume: 'number' })
  t.is(clickVolumeReason(0), undefined)
  t.is(clickVolumeReason(0.6), undefined)
  t.is(clickVolumeReason(1), undefined)
  t.is(clickVolumeReason(1.5), 'must be a number from 0 to 1')
  t.is(clickVolumeReason(-0.1), 'must be a number from 0 to 1')
  t.is(clickVolumeReason(NaN), 'must be a number from 0 to 1')
})

test('beats in a block, each counted once across blocks', (t) => {
  t.deepEqual(beatsBetween(0, 2.5), [
    { beat: 0, accent: true },
    { beat: 1, accent: false },
    { beat: 2, accent: false },
  ])
  const joined = [
    ...beatsBetween(0, 1.5),
    ...beatsBetween(1.5, 3),
    ...beatsBetween(3, 4.2),
  ].map((click) => click.beat)
  t.deepEqual(joined, [0, 1, 2, 3, 4])
  t.deepEqual(beatsBetween(1.2, 1.9), [])
})

test('beats from ticks, with bars of three and before zero', (t) => {
  t.deepEqual(
    beatsBetween(96 * 2, 96 * 4, { ticksPerBeat: 96, beatsPerBar: 3 }),
    [
      { beat: 2, accent: false },
      { beat: 3, accent: true },
    ]
  )
  t.deepEqual(
    beatsBetween(-4, -2).map((click) => click.accent),
    [true, false]
  )
})

test('clicks in seconds, counting in first', (t) => {
  // 120 bpm: a beat every half second, beat 0 at 10 s, one bar of count-in.
  const options = { start: 10, tempo: 120, countIn: 1 }
  t.deepEqual(clicksBetween(0, 7.9, options), [])
  t.deepEqual(clicksBetween(7.9, 9, options), [
    { beat: -4, accent: true, time: 8, countingIn: 4 },
    { beat: -3, accent: false, time: 8.5, countingIn: 3 },
  ])
  t.deepEqual(
    clicksBetween(9, 10.6, options).map((click) => [
      click.time,
      click.countingIn,
    ]),
    [
      [9, 2],
      [9.5, 1],
      [10, undefined],
      [10.5, undefined],
    ]
  )
})

test('count in alone, and stop at a beat', (t) => {
  const quiet = clicksBetween(8, 12, {
    start: 10,
    tempo: 120,
    countIn: 1,
    metronome: false,
  })
  t.deepEqual(
    quiet.map((click) => click.beat),
    [-4, -3, -2, -1]
  )
  const take = clicksBetween(10, 20, { start: 10, tempo: 60, until: 4 })
  t.deepEqual(
    take.map((click) => click.time),
    [10, 11, 12, 13]
  )
})

test('count-in length', (t) => {
  t.is(countInLength(1, 120), 2)
  t.is(countInLength(2, 90, 3), 4)
  t.is(countInLength(0, 100), 0)
})

test('countInLength is the lead-in tDrums waits with --sync', (t) => {
  // TDrums: count-in bars × 16 steps, each 60 / tempo / 4 seconds long.
  for (const bars of [0, 1, 2]) {
    for (const tempo of [30, 97, 120, 300]) {
      t.is(countInLength(bars, tempo), bars * 16 * (60 / tempo / 4))
    }
  }
})

test('clicks in a three-beat bar, with a part bar of count-in rounded', (t) => {
  const waltz = clicksBetween(0, 3, {
    start: 1.5,
    tempo: 120,
    beatsPerBar: 3,
    countIn: 0.6,
  })
  t.deepEqual(
    waltz.map((click) => [click.beat, click.accent, click.countingIn]),
    [
      [-3, true, 3],
      [-2, false, 2],
      [-1, false, 1],
      [0, true, undefined],
      [1, false, undefined],
      [2, false, undefined],
    ]
  )
})

test('blocks laid end to end click each beat once', (t) => {
  const options = { start: 2, tempo: 137, countIn: 1 }
  const whole = clicksBetween(0, 6, options).map((click) => click.beat)
  const pieces: number[] = []
  for (let from = 0; from < 6; from += 0.0113) {
    pieces.push(
      ...clicksBetween(from, Math.min(6, from + 0.0113), options).map(
        (click) => click.beat
      )
    )
  }

  t.deepEqual(pieces, whole)
})

test('a count-in of less than nothing is none', (t) => {
  t.is(countInLength(-2, 120), 0)
  t.is(countInLength(1.4, 120), 2)
  t.is(countInLength(1.6, 120), 4)
  t.deepEqual(clicksBetween(0, 2, { start: 1, tempo: 60, countIn: -1 }), [
    { beat: 0, accent: true, time: 1, countingIn: undefined },
  ])
})

test('a block starting just before beat 0 gives beat 0, not -0', (t) => {
  const [first] = beatsBetween(-0.2, 1)
  t.true(Object.is(first?.beat, 0))
})
