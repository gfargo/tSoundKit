import test from 'ava'
import {
  LATENCY_CHECK_BEATS,
  LATENCY_CHECK_LEAD_IN,
  LATENCY_CHECK_TAIL,
  LATENCY_CHECK_TEMPO,
  LatencyCheck,
  measureLatency,
} from '../calibrate.js'

/**
A clock that moves only when told, and keeps the clicks sent to it.
*/
const fakeClock = (start = 10) => {
  let time = start
  const sent: Array<{ time: number; accent: boolean }> = []
  return {
    clock: {
      now: () => time,
      click(at: number, accent: boolean) {
        sent.push({ time: at, accent })
      },
    },
    sent,
    at(to: number) {
      time = to
    },
  }
}

const beat = 60 / LATENCY_CHECK_TEMPO

/**
Tap each counted click `late` seconds after it, with a little jitter.
*/
const tapAlong = (
  check: LatencyCheck,
  at: (time: number) => void,
  late: number
): void => {
  const jitter = [0.004, -0.003, 0.002, -0.001, 0, 0.003]
  for (const [index, click] of check.counted.entries()) {
    at(click + late + jitter[index % jitter.length]!)
    check.tap()
  }
}

test('the check is 90 BPM, four clicks of lead-in and twelve that count', (t) => {
  t.is(LATENCY_CHECK_TEMPO, 90)
  t.is(LATENCY_CHECK_LEAD_IN, 4)
  t.is(LATENCY_CHECK_BEATS, 12)
  const { clock, sent } = fakeClock(10)
  const check = new LatencyCheck(clock)
  t.is(check.clicks.length, 16)
  t.is(check.counted.length, 12)
  t.is(check.clicks[0], 11)
  t.true(Math.abs(check.counted[0]! - (11 + 4 * beat)) < 1e-9)
  t.deepEqual(
    sent.map((click) => click.time),
    [...check.clicks]
  )
  t.deepEqual(
    sent.map((click) => click.accent),
    sent.map((_, index) => index % 4 === 0)
  )
})

test('the phase follows the clicks played', (t) => {
  const { clock, at } = fakeClock(0)
  const check = new LatencyCheck(clock, { startIn: 0.5 })
  t.is(check.phase, 'listen')
  t.is(check.played, 0)
  at(check.clicks[3]!)
  t.is(check.played, 4)
  t.is(check.phase, 'listen')
  at(check.counted[0]!)
  t.is(check.played, 5)
  t.is(check.phase, 'tap')
  at(check.clicks.at(-1)! + LATENCY_CHECK_TAIL - 0.01)
  t.false(check.done)
  at(check.clicks.at(-1)! + LATENCY_CHECK_TAIL)
  t.true(check.done)
  t.is(check.phase, 'done')
})

test('taps count from a quarter beat before the first click that counts', (t) => {
  const { clock, at } = fakeClock(0)
  const check = new LatencyCheck(clock)
  at(check.clicks[1]! + 0.05)
  t.false(check.tap())
  at(check.counted[0]! - beat / 4 - 0.01)
  t.false(check.tap())
  at(check.counted[0]! - beat / 4 + 0.01)
  t.true(check.tap())
  t.is(check.tapCount, 1)
  at(check.clicks.at(-1)! + LATENCY_CHECK_TAIL)
  t.false(check.tap())
  t.is(check.tapCount, 1)
})

test('steady taps give the same result as measuring them directly', (t) => {
  const { clock, at } = fakeClock(3)
  const check = new LatencyCheck(clock)
  tapAlong(check, at, 0.08)
  const result = check.result()
  t.like(result, { ok: true, taps: 12 })
  t.true(result.ok && Math.abs(result.latency - 0.08) <= 0.002)
  // The check in tBand measures the taps it kept against the counted clicks.
  const taps = check.counted.map(
    (click, index) =>
      click + 0.08 + [0.004, -0.003, 0.002, -0.001, 0, 0.003][index % 6]!
  )
  t.deepEqual(result, measureLatency(check.counted, taps))
})

test('the result matches a check that takes the mix delay off afterwards', (t) => {
  // The checks in tDrums and tPiano time taps on the stream's clock and take the time
  // spent in the app off the result; the shared clock leaves it out first.
  const mixDelay = 0.0015
  const { clock, at } = fakeClock(0)
  const check = new LatencyCheck(clock)
  tapAlong(check, at, 0.07)
  const shared = check.result()
  const onStream = measureLatency(
    check.counted.map((click) => click),
    check.counted.map(
      (click, index) =>
        click +
        mixDelay +
        0.07 +
        [0.004, -0.003, 0.002, -0.001, 0, 0.003][index % 6]!
    )
  )
  t.true(shared.ok && onStream.ok)
  const latency = (result: typeof shared): number =>
    result.ok ? result.latency : NaN
  const afterwards =
    Math.round(Math.max(0, latency(onStream) - mixDelay) * 1000) / 1000
  // Rounding twice can move it by a millisecond.
  t.true(Math.abs(latency(shared) - afterwards) <= 0.001 + 1e-9)
})

test('taps in the lead-in change nothing', (t) => {
  // The check in tPiano keeps every tap; they can't match a counted click anyway.
  const { clock, at } = fakeClock(0)
  const check = new LatencyCheck(clock)
  for (const click of check.clicks.slice(0, 4)) {
    at(click + 0.06)
    check.tap()
  }

  tapAlong(check, at, 0.06)
  const withLeadIn = measureLatency(check.counted, [
    ...check.clicks.slice(0, 4).map((click) => click + 0.06),
    ...check.counted.map(
      (click, index) =>
        click + 0.06 + [0.004, -0.003, 0.002, -0.001, 0, 0.003][index % 6]!
    ),
  ])
  t.deepEqual(check.result(), withLeadIn)
  t.is(check.tapCount, 12)
})

test('too few taps give a problem', (t) => {
  const { clock, at } = fakeClock(0)
  const check = new LatencyCheck(clock)
  for (const click of check.counted.slice(0, 3)) {
    at(click + 0.05)
    check.tap()
  }

  at(check.clicks.at(-1)! + 1)
  const result = check.result()
  t.false(result.ok)
  t.regex(result.ok ? '' : result.problem, /Only 3 taps/v)
})

test('a check can be shorter or faster', (t) => {
  const { clock } = fakeClock(0)
  const check = new LatencyCheck(clock, {
    tempo: 120,
    leadIn: 2,
    beats: 8,
    beatsPerBar: 3,
    startIn: 0,
  })
  t.is(check.clicks.length, 10)
  t.is(check.counted[0], 1)
  t.is(check.tempo, 120)
  t.is(check.leadIn, 2)
})
