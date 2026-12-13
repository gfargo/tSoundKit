import test from 'ava'
import {
  gridSeconds,
  gridTicks,
  isQuantize,
  nextQuantize,
  parseQuantize,
  placeInLoop,
  QUANTIZE_SETTINGS,
  QUANTIZE_STEPS,
  quantizeProblem,
  quantizeReason,
  quantizeSettingProblem,
  snapNote,
  snapTick,
  snapTime,
  snapToGrid,
  type Quantize,
} from '../quantize.js'

const PPQ = 96
const BAR = PPQ * 4

// What tPiano and tBand do today, to switch to the module without a change.
const appSnap = (tick: number, quantize: Quantize): number => {
  const grid = quantize === 'off' ? 0 : BAR / Number(quantize.split('/', 2)[1])
  return grid > 0 ? Math.round(tick / grid) * grid : Math.round(tick)
}

test('the grids in cycling order', (t) => {
  t.deepEqual(QUANTIZE_STEPS, ['off', '1/4', '1/8', '1/16', '1/32'])
  t.deepEqual(QUANTIZE_SETTINGS, { quantize: 'string' })
})

test('a guard for the exact names', (t) => {
  t.true(isQuantize('1/16'))
  t.true(isQuantize('off'))
  t.false(isQuantize('1/3'))
  t.false(isQuantize('16'))
  t.false(isQuantize(16))
  t.false(isQuantize(undefined))
})

test('reads a grid as typed', (t) => {
  t.is(parseQuantize('1/8'), '1/8')
  t.is(parseQuantize(' OFF '), 'off')
  t.is(parseQuantize('16'), '1/16')
  t.is(parseQuantize('16th'), '1/16')
  t.is(parseQuantize('1/32nd'), '1/32')
  t.is(parseQuantize('4th'), '1/4')
  t.is(parseQuantize('1/3'), undefined)
  t.is(parseQuantize('1/64'), undefined)
  t.is(parseQuantize(''), undefined)
  t.is(parseQuantize('eighth'), undefined)
  t.is(parseQuantize(8), undefined)
})

test('names what is wrong with a flag or a setting', (t) => {
  t.is(quantizeProblem(undefined), undefined)
  t.is(quantizeProblem('1/16'), undefined)
  t.is(quantizeProblem('16th'), undefined)
  t.is(
    quantizeProblem('1/12'),
    '--quantize must be off, 1/4, 1/8, 1/16 or 1/32'
  )
  t.is(
    quantizeProblem('x', 'grid'),
    '--grid must be off, 1/4, 1/8, 1/16 or 1/32'
  )
  t.is(quantizeSettingProblem('1/8', 'settings.json'), undefined)
  t.is(
    quantizeSettingProblem('1/5', 'settings.json'),
    '"quantize" in settings.json should be off, 1/4, 1/8, 1/16 or 1/32, so it was skipped'
  )
})

test('cycles both ways and goes round', (t) => {
  t.is(nextQuantize('off'), '1/4')
  t.is(nextQuantize('1/16'), '1/32')
  t.is(nextQuantize('1/32'), 'off')
  t.is(nextQuantize('off', -1), '1/32')
  t.is(nextQuantize('1/8', -1), '1/4')
  t.is(nextQuantize('1/8', 2), '1/32')
})

test('grid lengths in ticks and seconds', (t) => {
  t.is(gridTicks('off', PPQ), 0)
  t.is(gridTicks('1/4', PPQ), 96)
  t.is(gridTicks('1/8', PPQ), 48)
  t.is(gridTicks('1/16', PPQ), 24)
  t.is(gridTicks('1/32', PPQ), 12)
  t.is(gridTicks('1/16', 480), 120)
  t.is(gridSeconds('off', 120), 0)
  t.is(gridSeconds('1/4', 120), 0.5)
  t.is(gridSeconds('1/8', 120), 0.25)
  t.is(gridSeconds('1/16', 60), 0.25)
  t.is(gridSeconds('1/32', 120), 0.0625)
})

test('snaps to the nearest grid line, halfway going later', (t) => {
  t.is(snapToGrid(10, 24), 0)
  t.is(snapToGrid(13, 24), 24)
  t.is(snapToGrid(12, 24), 24)
  t.is(snapToGrid(-5, 24), 0)
  t.is(snapToGrid(0.26, 0.25), 0.25)
  t.is(snapToGrid(7.3, 0), 7.3)
})

test('a strength moves a note part of the way', (t) => {
  t.is(snapToGrid(20, 24, { strength: 0.5 }), 22)
  t.is(snapToGrid(30, 24, { strength: 0.5 }), 27)
  t.is(snapToGrid(30, 24, { strength: 0 }), 30)
  t.is(snapToGrid(30, 24, { strength: 2 }), 24)
  t.is(snapToGrid(30, 24, { strength: -1 }), 30)
  t.is(snapToGrid(30, 24, { strength: NaN }), 24)
  t.is(snapTick(30, '1/16', PPQ, { strength: 0.25 }), 29)
})

test('a note snapped onto the loop end wraps to the start', (t) => {
  t.is(snapToGrid(BAR - 3, 24, { loop: BAR }), 0)
  t.is(snapTick(BAR - 3, '1/16', PPQ, { loop: BAR }), 0)
  t.is(snapTick(BAR + 30, '1/16', PPQ, { loop: BAR }), 24)
  t.is(snapTick(BAR - 3, '1/16', PPQ), BAR)
  t.is(snapTime(1.99, '1/8', 120, { loop: 2 }), 0)
  t.is(snapToGrid(-2, 24, { loop: BAR }), 0)
})

test('places a position in its pass of the loop', (t) => {
  t.deepEqual(placeInLoop(BAR, BAR), { position: 0, pass: 1 })
  t.deepEqual(placeInLoop(BAR * 2 + 24, BAR), { position: 24, pass: 2 })
  t.deepEqual(placeInLoop(-24, BAR), { position: BAR - 24, pass: -1 })
  t.deepEqual(placeInLoop(50, 0), { position: 50, pass: 0 })
})

test('snaps ticks exactly as tPiano and tBand do', (t) => {
  for (const quantize of QUANTIZE_STEPS) {
    for (let tick = -50; tick <= BAR * 3; tick += 0.37) {
      t.is(snapTick(tick, quantize, PPQ), appSnap(tick, quantize) + 0)
    }
  }

  // And their loop wrap: the pass and the tick in the loop.
  const raw = BAR * 2 - 4
  const snapped = snapTick(raw, '1/8', PPQ)
  t.deepEqual(placeInLoop(snapped, BAR), { position: 0, pass: 2 })
})

test('snaps in seconds at a tempo', (t) => {
  t.is(snapTime(0.3, '1/8', 120), 0.25)
  t.is(snapTime(0.3, 'off', 120), 0.3)
  t.true(Math.abs(snapTime(0.6, '1/4', 120, { strength: 0.5 }) - 0.55) < 1e-12)
})

test('a snapped note keeps its length', (t) => {
  const note = { start: 30, length: 50, midi: 60 }
  t.deepEqual(snapNote(note, '1/16', PPQ), { start: 24, length: 50, midi: 60 })
  t.deepEqual(snapNote(note, 'off', PPQ), note)
  t.is(note.start, 30)
})

test('a snapped note never has no length', (t) => {
  t.is(snapNote({ start: 10, length: 0 }, '1/4', PPQ).length, 1)
  t.is(snapNote({ start: 10, length: 0.2 }, '1/4', PPQ).length, 1)
  t.is(snapNote({ start: 10, length: -5 }, '1/4', PPQ).length, 1)
})

test('a snapped note in a loop wraps and fits in it', (t) => {
  t.deepEqual(
    snapNote({ start: BAR - 2, length: BAR * 3 }, '1/16', PPQ, { loop: BAR }),
    {
      start: 0,
      length: BAR,
    }
  )
  t.deepEqual(
    snapNote({ start: 100, length: 10 }, '1/8', PPQ, {
      loop: BAR,
      strength: 0.5,
    }),
    { start: 98, length: 10 }
  )
})

test('a grid reason worded to follow its name', (t) => {
  t.is(quantizeReason(undefined), undefined)
  t.is(quantizeReason('1/8'), undefined)
  t.is(quantizeReason('eighth'), 'must be off, 1/4, 1/8, 1/16 or 1/32')
  t.is(quantizeReason(8), 'must be off, 1/4, 1/8, 1/16 or 1/32')
})
