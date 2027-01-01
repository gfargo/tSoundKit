import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { BAR_TICKS, PPQ } from '../looper.js'
import {
  layoutRoll,
  PianoRoll,
  ROLL_GLYPHS,
  ROLL_LEGEND,
  rollHeight,
  rollRows,
  rowRuns,
  type RollCell,
  type RollLayout,
  type RollLook,
  type RollNote,
  type RollRow,
} from '../piano-roll.js'
import { cellWidth } from '../text.js'

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const noteLabel = (midi: number) =>
  `${NAMES[midi % 12]!}${Math.floor(midi / 12) - 1}`
const label = (row: RollRow) =>
  `${noteLabel(row.low)}${row.high > row.low ? '+' : ''}`

const PIANO = { lowest: 21, highest: 108 }

/**
The look tPiano gives its roll.
*/
const PIANO_LOOK: RollLook = {
  labelWidth: 5,
  gridColor: 'gray',
  playheadLine: true,
  noteColor: { newest: 'yellow', older: 'cyan' },
  labelColor: 'gray',
}

/**
The look tBand gives its roll.
*/
const BAND_LOOK: RollLook = {
  labelWidth: 6,
  noteColor: 'magenta',
  heldColor: 'magenta',
  dimOlder: true,
  lightShortNotes: true,
  cutHint: true,
}

const text = (row: readonly RollCell[]) => row.map((cell) => cell.char).join('')
const texts = (rows: readonly RollCell[][]) => rows.map((row) => text(row))

const note = (
  row: number,
  tick: number,
  length: number,
  { newest = false, accent = false } = {}
): RollNote => ({ row, tick, length, newest, accent })

const roll = (props: Partial<RollLayout>) =>
  layoutRoll({
    notes: [],
    label,
    span: PIANO,
    loopTicks: BAR_TICKS,
    position: undefined,
    width: 21,
    height: 8,
    ...PIANO_LOOK,
    ...props,
  })

const C4 = 60
const D4 = 62
const E4 = 64

test('draws a row a semitone, a little past the notes, with their names', (t) => {
  const rows = roll({
    notes: [note(C4, 0, PPQ), note(D4, 2 * PPQ, PPQ / 2, { newest: true })],
  })
  // 16 cells after the names: four to a beat.
  t.deepEqual(texts(rows), [
    '     1               ',
    'D#4  │   ┊   ┊   ┊   ',
    'D4   │   ┊   ●━  ┊   ',
    'C#4  │   ┊   ┊   ┊   ',
    'C4   •───┊   ┊   ┊   ',
    'B3   │   ┊   ┊   ┊   ',
  ])
})

test('the label width is the look’s', (t) => {
  const rows = roll({ notes: [note(C4, 0, PPQ)], ...BAND_LOOK, width: 22 })
  t.is(text(rows[2]!), 'C4    •───┊   ┊   ┊   ')
})

test('marks the snap grid between the beats, and lines up with it', (t) => {
  const rows = roll({ notes: [note(C4, 0, PPQ)], quantize: '1/8' })
  t.is(text(rows[1]!), 'C#4  │ · ┊ · ┊ · ┊ · ')
  // A grid as fine as the cells would fill every cell, so it isn't drawn.
  const fine = roll({ notes: [note(C4, 0, PPQ)], quantize: '1/16' })
  t.is(text(fine[1]!), 'C#4  │   ┊   ┊   ┊   ')
  // 48 cells a bar would fit, but 1/32 notes would land unevenly: 32.
  const thirtySeconds = Array.from({ length: 4 }, (_, index) =>
    note(C4, index * 12, 6)
  )
  const [, row] = roll({
    notes: thirtySeconds,
    quantize: '1/32',
    width: 5 + 48,
    height: 2,
  })
  t.is(text(row!), 'C4   ••••    ┊       ┊       ┊       ')
})

test('newest and older layers differ by mark and colour, and accents by a diamond', (t) => {
  const notes = [
    note(C4, 0, PPQ, { accent: true }),
    note(C4, PPQ, PPQ, { newest: true, accent: true }),
    note(C4, 2 * PPQ, PPQ, { newest: true }),
  ]
  const [, row] = roll({ notes, height: 2 })
  t.is(text(row!), 'C4   ♦───◆━━━●━━━┊   ')
  t.is(row![2]!.color, 'cyan')
  t.is(row![6]!.color, 'yellow')
  t.is(row![2]!.dim, undefined)
  // Dimmed older layers, in one colour.
  const [, band] = roll({ notes, height: 2, ...BAND_LOOK, width: 22 })
  t.true(band![2]!.dim)
  t.is(band![2]!.color, 'magenta')
  t.false(band![6]!.dim)
})

test('the note being edited stands out, over one drawn in the same place', (t) => {
  const picked = { ...note(60, 0, PPQ), picked: true }
  const layout = {
    notes: [picked, note(60, 0, PPQ, { newest: true })],
    label,
    span: PIANO,
    loopTicks: BAR_TICKS,
    position: undefined,
    width: 40,
    height: 8,
  }
  const inverse = layoutRoll(layout)
    .flat()
    .filter((cell) => cell.inverse)
  t.true(inverse.length > 1)
  t.true(inverse.every((cell) => cell.bold === true || cell.char !== ' '))
  t.is(
    layoutRoll({ ...layout, notes: [note(60, 0, PPQ)] })
      .flat()
      .filter((cell) => cell.inverse).length,
    0
  )
})

test('a long loop shows the bars around the notes being edited', (t) => {
  const at = (bar: number, picked = false): RollNote => ({
    ...note(60, (bar - 1) * BAR_TICKS, PPQ / 4),
    picked,
  })
  const draw = (...picked: number[]) =>
    layoutRoll({
      notes: Array.from({ length: 8 }, (_, index) =>
        at(index + 1, picked.includes(index + 1))
      ),
      label,
      span: PIANO,
      loopTicks: 8 * BAR_TICKS,
      position: undefined,
      width: 5 + 40,
      height: 5,
    })
  const bars = (rows: RollCell[][]) =>
    texts(rows)[0]!.trim().split(/\s+/v).map(Number)
  t.deepEqual(bars(draw()), [1, 2, 3, 4, 5, 6, 7, 8], 'all while playing')
  t.deepEqual(bars(draw(1)), [1, 2])
  t.deepEqual(bars(draw(2)), [1, 2], 'the same page')
  t.deepEqual(bars(draw(8)), [7, 8])
  t.deepEqual(bars(draw(2, 3, 4)), [2, 3, 4], 'room for all picked')
  const rows = draw(8)
  t.true(rows.every((row) => cellWidth(text(row)) <= 45))
  t.is(rows[2]!.filter((cell) => cell.inverse).length, 1, 'the one in bar 8')
  t.is(text(rows[2]!).indexOf(ROLL_GLYPHS.olderStart), 5)
})

test('the playhead shows over the bar numbers, and down the rows when asked', (t) => {
  const notes = [note(C4, 0, 2 * PPQ), note(E4, 3 * PPQ, PPQ)]
  const rows = roll({ notes, position: 0.25, recording: true })
  t.is(rows[0]![5 + 4]!.char, ROLL_GLYPHS.playheadMark)
  t.is(rows[0]![5 + 4]!.color, 'red')
  const highE = rows.find((row) => row[0]!.char === 'E4')!
  t.is(highE[2 + 4]!.char, ROLL_GLYPHS.playhead)
  const c4 = rows.find((row) => row[0]!.char === 'C4')!
  t.true(c4[2 + 4]!.inverse)
  t.false(highE[2 + 12]!.inverse)
  // Without the line, the rows stay put as the playhead moves.
  const early = roll({ notes, position: 0.3, playheadLine: false })
  const later = roll({ notes, position: 0.4, playheadLine: false })
  t.not(text(early[0]!), text(later[0]!))
  t.deepEqual(early.slice(1), later.slice(1))
  t.is(roll({ notes, position: 0.5 })[0]![5 + 8]!.color, 'green')
})

test('a note shorter than a cell lights for a cell with lightShortNotes', (t) => {
  const hit = [note(C4, 0, 0)]
  const lit = (look: Partial<RollLayout>) =>
    roll({ notes: hit, position: 0.01, height: 2, ...look })[1]![2]!.inverse
  t.false(lit({}))
  t.true(lit({ lightShortNotes: true }))
})

test('held notes light up their names; a row’s name can be dimmed', (t) => {
  const rows = roll({
    notes: [note(C4, 0, PPQ)],
    held: new Set([C4]),
    labelDim: (row) => row.low === 61,
  })
  const c4 = rows.find((row) => row[0]!.char === 'C4')!
  t.true(c4[0]!.inverse)
  t.is(c4[0]!.color, 'cyan')
  const sharp = rows.find((row) => row[0]!.char === 'C#4')!
  t.true(sharp[0]!.dim)
  t.is(sharp[0]!.color, 'gray')
})

test('a note held past the end of the loop wraps round to its start', (t) => {
  const [, row] = roll({ notes: [note(C4, 3 * PPQ + PPQ / 2, PPQ)], height: 2 })
  t.is(text(row!), 'C4   ──  ┊   ┊   ┊ •─')
})

test('picks rows: a span fills in between, then neighbours share', (t) => {
  t.deepEqual(rollRows([], 5, PIANO), [])
  t.deepEqual(rollRows([{ row: 60 }], 5, PIANO), [
    { low: 61, high: 61 },
    { low: 60, high: 60 },
    { low: 59, high: 59 },
  ])
  // The span keeps the rows on the keyboard.
  t.deepEqual(rollRows([{ row: 108 }], 5, PIANO), [
    { low: 108, high: 108 },
    { low: 107, high: 107 },
  ])
  const chord = [48, 52, 55, 60, 64, 67].map((row) => ({ row }))
  t.deepEqual(rollRows(chord, 3, PIANO), [
    { low: 64, high: 67 },
    { low: 55, high: 60 },
    { low: 48, high: 52 },
  ])
  // Without a span, only the values used, as for drum pads.
  t.deepEqual(rollRows([{ row: 0 }, { row: 3 }], 5), [
    { low: 3, high: 3 },
    { low: 0, high: 0 },
  ])
  t.is(rollHeight(chord, 30, 3, PIANO), 1 + 22)
  t.is(rollHeight(chord, 5, 3, PIANO), 5)
  t.is(rollHeight([], 20, 3), 3)
  t.is(rollHeight([], 2, 3), 2)
})

test('an empty roll shows the longest hint that fits, or none', (t) => {
  const empty = (hint: RollLayout['hint'], look: Partial<RollLayout> = {}) =>
    texts(roll({ loopTicks: 0, height: 4, hint, ...look }))
  t.deepEqual(empty('No loop yet'), [
    '     1               ',
    '     │   ┊   ┊   ┊   ',
    '      No loop yet    ',
    '     │   ┊   ┊   ┊   ',
  ])
  t.is(
    empty(['Press Enter to record', 'Enter records'])[2],
    '      Enter records  '
  )
  t.is(empty('Press Enter to record a loop')[2], '     │   ┊   ┊   ┊   ')
  // Or the shortest, cut, with cutHint.
  t.is(
    empty('Press Enter to record a loop', { cutHint: true })[2],
    '      Press Enter to '
  )
})

test('a wide character takes two columns, so the grid stays lined up', (t) => {
  const rows = roll({ loopTicks: 0, height: 2, hint: '録音 to start' })
  const row = rows[1]!
  t.is(text(row), '      録音 to start  ')
  t.is(cellWidth(text(row)), 21)
  const name = roll({ notes: [note(C4, 0, PPQ)], label: () => '音', height: 2 })
  t.is(text(name[1]!), '音   •───┊   ┊   ┊   ')
})

test('fits whole bars into the width, and never draws past it', (t) => {
  const notes = [note(C4, 0, PPQ), note(E4, 7 * BAR_TICKS, 3 * PPQ)]
  for (const bars of [1, 2, 3, 8, 64]) {
    for (let width = 6; width <= 120; width++) {
      for (const row of roll({
        notes,
        loopTicks: bars * BAR_TICKS,
        position: 0.99,
        width,
        height: 6,
      })) {
        t.true(text(row).length <= width, `${bars} bars in ${width}`)
      }
    }
  }

  const two = roll({ notes, loopTicks: 2 * BAR_TICKS, width: 40, height: 2 })
  t.is(text(two[0]!), '     1               2               ')
  t.deepEqual(roll({ width: 8 }), [])
  t.deepEqual(roll({ height: 1 }), [])
})

test('in 3/4, a bar line every 3 beats', (t) => {
  const rows = roll({
    notes: [note(C4, 0, PPQ)],
    loopTicks: 2 * 3 * PPQ,
    beatsPerBar: 3,
    width: 31,
  })
  t.is(text(rows[0]!), '     1           2           ')
  t.is(text(rows[1]!), 'C#4  │   ┊   ┊   │   ┊   ┊   ')
})

test('rows join into runs of one style, keyed by how they look', (t) => {
  const [, row] = roll({ notes: [note(C4, 0, PPQ)], height: 2 })
  const { runs, id } = rowRuns(row!)
  t.is(runs.map((run) => run.char).join(''), text(row!))
  t.true(runs.length < row!.length)
  t.is(rowRuns(row!).id, id)
})

test('the roll draws in its width', (t) => {
  const { lastFrame } = render(
    <PianoRoll
      notes={[note(C4, 0, PPQ, { newest: true })]}
      label={label}
      span={PIANO}
      loopTicks={BAR_TICKS * 2}
      position={0.25}
      width={40}
      height={5}
      {...BAND_LOOK}
    />
  )
  const lines = (lastFrame() ?? '').split('\n')
  t.is(lines.length, 4)
  t.true(lines.every((line) => [...line].length <= 40))
  t.is(lines[0]!.trimEnd(), `      1       ▼${' '.repeat(7)}2`)
  t.regex(lines.join('\n'), /C4 {4}●━━━/v)
})

test('the legend names the marks the roll draws', (t) => {
  t.is(
    ROLL_LEGEND,
    'Piano roll: ● a note of the newest layer, • an older one, ◆ a louder note.'
  )
  for (const mark of ['newestStart', 'olderStart', 'newestAccent'] as const) {
    t.true(ROLL_LEGEND.includes(ROLL_GLYPHS[mark]))
  }
})
