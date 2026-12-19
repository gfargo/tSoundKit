/* eslint-disable @typescript-eslint/no-deprecated -- These tests cover snapNote and snapTime, which no app uses, kept until a release drops them. */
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
  snapLoopNotes,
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
    '"quantize" in settings.json must be off, 1/4, 1/8, 1/16 or 1/32, so it was skipped'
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

test('the grid helpers take a grid as typed, like 16th', (t) => {
  const typed = (text: string): Quantize => text as Quantize
  t.is(gridTicks(typed('16th'), 480), 120)
  t.is(gridTicks(typed('16'), 480), 120)
  t.is(gridSeconds(typed('1/8th'), 120), 0.25)
  t.is(nextQuantize(typed('16th')), '1/32')
  t.is(nextQuantize(typed('16th'), -1), '1/8')
  t.is(snapTick(130, typed('16th'), 480), 120)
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

test('placeInLoop gives what the tPiano and tBand loopers work out', (t) => {
  // Both do `cycle = Math.floor(tick / loop)` and wrap the tick into the loop.
  const wrap = (value: number, size: number) => ((value % size) + size) % size
  for (let tick = -BAR * 2; tick <= BAR * 3; tick += 7) {
    t.deepEqual(placeInLoop(tick, BAR), {
      position: wrap(tick, BAR),
      pass: Math.floor(tick / BAR),
    })
  }
})

test('a loop of no length, or no end, leaves the position as it is', (t) => {
  t.deepEqual(placeInLoop(50, -BAR), { position: 50, pass: 0 })
  t.deepEqual(placeInLoop(50, Infinity), { position: 50, pass: 0 })
  t.deepEqual(placeInLoop(50, NaN), { position: 50, pass: 0 })
})

test('a position a hair short of the loop end stays in the loop', (t) => {
  const loop = 0.3
  const { position, pass } = placeInLoop(0.9 - 1e-17, loop)
  t.true(position >= 0 && position < loop)
  t.true(Object.is(placeInLoop(-0, loop).position, 0))
  t.true(Object.is(placeInLoop(-0, loop).pass, 0))
  t.true(pass === 2 || pass === 3)
})

test('snapping in seconds follows the tempo and the grid', (t) => {
  // 90 BPM: a sixteenth is 1/6 s.
  t.true(Math.abs(snapTime(0.2, '1/16', 90) - 1 / 6) < 1e-12)
  t.true(Math.abs(snapTime(0.26, '1/16', 90) - 2 / 6) < 1e-12)
  t.is(snapTime(0.7, '1/4', 60), 1)
  t.is(snapTime(-0.1, '1/8', 120), 0)
})

test('a snapped note rounds its length and keeps other fields', (t) => {
  const note = { start: 49.4, length: 23.6, velocity: 90 }
  t.deepEqual(snapNote(note, '1/8', PPQ), {
    start: 48,
    length: 24,
    velocity: 90,
  })
  t.deepEqual(snapNote(note, 'off', PPQ), {
    start: 49,
    length: 24,
    velocity: 90,
  })
  t.is(snapNote({ start: 0, length: 10 }, '1/4', PPQ, { loop: 0.5 }).length, 10)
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

test('snapping a loop lists the notes that move, and where to', (t) => {
  const notes = [
    { midi: 60, tick: 0 },
    { midi: 62, tick: 30 },
    { midi: 64, tick: 100 },
    { midi: 65, tick: 380 },
  ]
  const moves = snapLoopNotes(notes, '1/16', 96, { loop: 384 })
  t.deepEqual(
    moves.map(({ note, from, to }) => [note.midi, from, to]),
    [
      [62, 30, 24],
      [64, 100, 96],
      [65, 380, 0],
    ]
  )
  // Nothing moves until the app moves it.
  t.deepEqual(
    notes.map((note) => note.tick),
    [0, 30, 100, 380]
  )
})

test('snapping a loop moves nothing with the grid off or on it already', (t) => {
  const notes = [{ tick: 7 }, { tick: 50 }]
  t.deepEqual(snapLoopNotes(notes, 'off', 96), [])
  t.deepEqual(snapLoopNotes([{ tick: 0 }, { tick: 48 }], '1/8', 96), [])
})

test('snapping a loop part of the way moves notes toward the grid', (t) => {
  const moves = snapLoopNotes([{ tick: 30 }], '1/16', 96, { strength: 0.5 })
  t.deepEqual(
    moves.map(({ from, to }) => [from, to]),
    [[30, 27]]
  )
})
