import test from 'ava'
import {
  beatsBetween,
  CLICK_LENGTH,
  clickSound,
  clickSounds,
  clicksBetween,
  countInLength,
} from '../click.js'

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

test('a block starting just before beat 0 gives beat 0, not -0', (t) => {
  const [first] = beatsBetween(-0.2, 1)
  t.true(Object.is(first?.beat, 0))
})
