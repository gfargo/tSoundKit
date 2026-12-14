import test from 'ava'
import {
  calibrationClicks,
  MAX_CALIBRATION_LATENCY,
  measureLatency,
  playerDelay,
} from '../calibrate.js'

const { all, counted } = calibrationClicks(10, {
  tempo: 120,
  leadIn: 4,
  beats: 16,
})

test('clicks start on time and leave out the lead-in', (t) => {
  t.is(all.length, 20)
  t.is(all[0], 10)
  t.is(counted.length, 16)
  t.is(counted[0], 12)
  t.is(counted[1], 12.5)
})

test('steady taps give their typical delay', (t) => {
  const jitter = [0.004, -0.003, 0.002, -0.001, 0, 0.003, -0.002, 0.001]
  const taps = counted.map((click, index) => click + 0.08 + jitter[index % 8]!)
  const result = measureLatency(counted, taps)
  t.like(result, { ok: true, taps: 16 })
  t.true(result.ok && Math.abs(result.latency - 0.08) <= 0.002)
})

test('a stray or missing tap does not move the result', (t) => {
  const taps = counted.map((click) => click + 0.05)
  taps.splice(3, 1)
  taps.push(counted[7]! + 0.3, counted[9]! - 0.2)
  t.like(measureLatency(counted, taps), { ok: true, latency: 0.05 })
})

test('too few taps is a problem', (t) => {
  const result = measureLatency(counted, counted.slice(0, 5))
  t.like(result, { ok: false })
  t.regex(result.ok ? '' : result.problem, /Only 5 taps/v)
})

test('uneven taps are thrown out', (t) => {
  const taps = counted.map(
    (click, index) => click + (index % 2 === 0 ? 0 : 0.15)
  )
  const result = measureLatency(counted, taps)
  t.false(result.ok)
})

test('early taps read as no latency, and the result has a ceiling', (t) => {
  const early = measureLatency(
    counted,
    counted.map((click) => click - 0.02)
  )
  t.like(early, { ok: true, latency: 0 })
  const slow = calibrationClicks(0, { tempo: 60, leadIn: 0, beats: 12 }).counted
  const late = measureLatency(
    slow,
    slow.map((click) => click + 0.49)
  )
  t.true(late.ok && late.latency <= MAX_CALIBRATION_LATENCY)
})

test('the player delay leaves out the time spent inside the app', (t) => {
  const taps = counted.map((click) => click + 0.08)
  const measured = measureLatency(counted, taps)
  t.like(playerDelay(measured, 0.0015), { ok: true, latency: 0.079, taps: 16 })
  t.like(playerDelay(measured, 0.2), { ok: true, latency: 0 })
  const failed = measureLatency(counted, [])
  t.is(playerDelay(failed, 0.01), failed)
})
