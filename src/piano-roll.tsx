import React, { memo } from 'react'
import { Box, Text } from './ink.js'
import { barTicksFor, BEATS_PER_BAR, PPQ, quantizeTicks } from './looper.js'
import type { Quantize } from './quantize.js'
import { cellWidth } from './text.js'
import { ink } from './theme.js'

/**
One column of the roll as it draws: a character (or, for a row's name, a
few), and its style. A wide character takes two columns: the column after
it holds an empty `char`.
*/
export type RollCell = {
  char: string
  color?: string
  bold?: boolean
  dim?: boolean
  inverse?: boolean
}

/**
A note as the roll draws it: its row (a MIDI note, a drum pad's place in a
kit, or any number the app's `label` names), where it starts and how long
it is in ticks, whether it was played louder (it starts with a diamond),
and whether it is in the newest layer, the one Delete takes back.
*/
export type RollNote = {
  row: number
  tick: number
  length: number
  accent: boolean
  newest: boolean
  /**
  Being edited: it stands out from the rest, over any other there. A loop too
  long to tell 1/16 notes apart shows the bars around the picked notes.
  */
  picked?: boolean
}

/**
A row of the roll: the values from `low` to `high`, one unless the roll is
too short for every one the loop uses.
*/
export type RollRow = { low: number; high: number }

/**
The values a row can stand for, such as the notes of a piano. With a span,
the roll fills in the notes between the ones the loop uses while they fit.
*/
export type RollSpan = { lowest: number; highest: number }

/**
The marks the roll draws with.
*/
export const ROLL_GLYPHS = {
  /**
  A note of the newest layer starts, and holds.
  */
  newestStart: '●',
  newestHold: '━',
  /**
  A note of an older layer starts, and holds.
  */
  olderStart: '•',
  olderHold: '─',
  /**
  A louder note starts, in the newest layer or an older one.
  */
  newestAccent: '◆',
  olderAccent: '♦',
  /**
  The grid: each bar, each beat, and the snap grid between the beats.
  */
  bar: '│',
  beat: '┊',
  snap: '·',
  /**
  The playhead down the rows (with `playheadLine`), and over the bar
  numbers.
  */
  playhead: '┃',
  playheadMark: '▼',
} as const

/**
What the roll's marks mean, for a help screen or a legend under the roll.
*/
export const ROLL_LEGEND = `Piano roll: ${ROLL_GLYPHS.newestStart} a note of the newest layer, ${ROLL_GLYPHS.olderStart} an older one, ${ROLL_GLYPHS.newestAccent} a louder note.`

/**
The note being edited, which is in inverse video too.
*/
const PICKED_COLOR = 'magenta'

const EPSILON = 1e-9

/**
Neighbouring values sharing rows, so `values` (highest first) fit `rows`.
*/
const groupRows = (values: readonly number[], rows: number): RollRow[] => {
  const count = Math.min(rows, values.length)
  const groups: RollRow[] = []
  for (let index = 0; index < count; index++) {
    const from = Math.round((index * values.length) / count)
    const to = Math.round(((index + 1) * values.length) / count)
    const group = values.slice(from, to)
    groups.push({ low: group.at(-1)!, high: group[0]! })
  }

  return groups
}

/**
The rows for `notes` in at most `rows` rows, highest first. With a `span`,
every value from one below the lowest note to one above the highest where
they fit (kept inside the span), then only the values the loop uses. Then,
or without a span, neighbouring values share a row.
*/
export const rollRows = (
  notes: ReadonlyArray<Pick<RollNote, 'row'>>,
  rows: number,
  span?: RollSpan
): RollRow[] => {
  if (notes.length === 0 || rows < 1) {
    return []
  }

  const values = [...new Set(notes.map((note) => note.row))].toSorted(
    (a, b) => b - a
  )
  if (span !== undefined) {
    const highest = values[0]!
    const lowest = values.at(-1)!
    for (const room of [1, 0]) {
      const top = Math.min(span.highest, highest + room)
      const bottom = Math.max(span.lowest, lowest - room)
      if (top - bottom + 1 <= rows) {
        return Array.from({ length: top - bottom + 1 }, (_, index) => ({
          low: top - index,
          high: top - index,
        }))
      }
    }
  }

  return groupRows(values, rows)
}

/**
Rows a roll of `notes` needs, its bar numbers included, in at most `most`
rows. An empty roll takes `empty` rows.
*/
export const rollHeight = (
  notes: ReadonlyArray<Pick<RollNote, 'row'>>,
  most: number,
  empty: number,
  span?: RollSpan
): number =>
  notes.length === 0
    ? Math.min(most, empty)
    : Math.min(most, 1 + rollRows(notes, most - 1, span).length)

/**
How the roll looks, which each app sets once.
*/
export type RollLook = {
  /**
  Columns for a row's name and the space after it, such as "C#4+ ".
  Default 5.
  */
  readonly labelWidth?: number
  /**
  The colour of the grid lines and the bar numbers. Default none: the
  terminal's own, dimmed.
  */
  readonly gridColor?: string
  /**
  Draw the playhead down the rows as well as over the bar numbers. Off, the
  rows change only as notes start and stop sounding, which draws less.
  */
  readonly playheadLine?: boolean
  /**
  The colour of notes in the newest layer, and in older ones. A string is
  both. Default cyan.
  */
  readonly noteColor?:
    string | { readonly newest: string; readonly older: string }
  /**
  Draw older layers dimmed, unless they are sounding.
  */
  readonly dimOlder?: boolean
  /**
  The colour of a row's name while none of its notes is held. Default none.
  */
  readonly labelColor?: string
  /**
  The colour of a row's name while one of its notes is held. Default cyan.
  */
  readonly heldColor?: string
  /**
  Light a note shorter than a cell, such as a drum hit with no length, for
  a whole cell as the playhead passes it.
  */
  readonly lightShortNotes?: boolean
  /**
  When no hint fits, cut the shortest one to the room. Default: show none,
  rather than one cut off mid-word.
  */
  readonly cutHint?: boolean
}

export type RollLayout = RollLook & {
  readonly notes: readonly RollNote[]
  /**
  A row's name. Names longer than the label's room are cut.
  */
  readonly label: (row: RollRow) => string
  /**
  Whether a row's name is dimmed, such as a black key or a note outside
  the song's key.
  */
  readonly labelDim?: (row: RollRow) => boolean
  /**
  The values the rows can stand for. Without it, a row for each value the
  loop uses, as for drum pads.
  */
  readonly span?: RollSpan
  /**
  Loop length in ticks, whole bars, or 0 before there is a loop.
  */
  readonly loopTicks: number
  /**
  Where the loop is, 0-1, or undefined when it isn't playing.
  */
  readonly position: number | undefined
  /**
  Recording on this pass: the playhead shows red.
  */
  readonly recording?: boolean
  /**
  The snap grid: its lines show between the beats.
  */
  readonly quantize?: Quantize
  /**
  Values being held right now: their rows' names light up.
  */
  readonly held?: ReadonlySet<number>
  /**
  Columns to draw in.
  */
  readonly width: number
  /**
  Rows to draw in, the bar numbers included.
  */
  readonly height: number
  /**
  A line for an empty roll, such as how to record a loop, or ways to say it
  from longest to shortest: the longest that fits is drawn.
  */
  readonly hint?: string | readonly string[]
  /**
  Beats to a bar of the loop: where the bar lines go. Default 4.
  */
  readonly beatsPerBar?: number
}

/**
Cells per bar to try for `beatsPerBar` beats, finest first: a whole number
of cells per beat, then two cells or one to a bar.
*/
const cellsPerBarFor = (beatsPerBar: number): number[] => [
  ...new Set([
    ...[16, 12, 8, 6, 4, 3, 2, 1].map((cells) => cells * beatsPerBar),
    2,
    1,
  ]),
]

/**
Cells per bar for `bars` bars in `columns` columns: the finest that fits and,
with a snap grid of `lines` lines a bar, lines up with it, so notes on the
grid sit evenly apart. Undefined when not even one cell a bar fits.
*/
const cellsPerBar = (
  bars: number,
  columns: number,
  lines: number,
  beatsPerBar: number
): number | undefined => {
  const fitting = cellsPerBarFor(beatsPerBar).filter(
    (cells) => bars * cells <= columns
  )
  return (
    fitting.find(
      (cells) => lines === 0 || cells % lines === 0 || lines % cells === 0
    ) ?? fitting[0]
  )
}

/**
Cells a beat has at the least while notes are picked: one for a 1/16 note.
*/
const PICKED_CELLS_PER_BEAT = 4

/**
The bars to draw: all of them, unless notes are picked for editing in a loop
too long to tell 1/16 notes apart. Then it is as many as can be told apart,
with the picked notes in them. The bars turn like pages, so the roll stands
still while the next note picked is on the same one.
*/
const barsInView = ({
  notes,
  bars,
  barTicks,
  columns,
  beatsPerBar,
}: {
  notes: readonly RollNote[]
  bars: number
  barTicks: number
  columns: number
  beatsPerBar: number
}): { first: number; bars: number } => {
  const all = { first: 0, bars }
  const fitting = Math.max(
    1,
    Math.floor(columns / (PICKED_CELLS_PER_BEAT * beatsPerBar))
  )
  const pickedBars = notes
    .filter((note) => note.picked)
    .map((note) => Math.min(bars - 1, Math.floor(note.tick / barTicks)))
  if (pickedBars.length === 0 || fitting >= bars) {
    return all
  }

  const from = Math.min(...pickedBars)
  const to = Math.max(...pickedBars)
  const count = Math.max(fitting, to - from + 1)
  const page = Math.min(Math.floor(from / count) * count, bars - count)
  return { first: to < page + count ? page : from, bars: count }
}

/**
How the loop spreads over the roll's columns.
*/
type Grid = {
  loopTicks: number
  bars: number
  barTicks: number
  cells: number
  ticksPerCell: number
  playhead: number | undefined
  playColor: string
  /**
  Ticks a note sounds for at the least, as the playhead lights it.
  */
  shortest: number
}

/**
A cell with `color` set only when there is one, so cells compare and join
into runs the same whichever way they were made.
*/
const styled = (cell: RollCell, color: string | undefined): RollCell =>
  color === undefined ? cell : { ...cell, color }

/**
Whether a line every `step` ticks falls in the cell from `start` to `end`.
*/
const lineIn = (start: number, end: number, step: number): boolean =>
  Math.ceil(start / step - EPSILON) * step < end - EPSILON

/**
What an empty cell shows: a bar line, a beat line, a snap line or nothing.
*/
const gridCell = (
  cell: number,
  { ticksPerCell, barTicks }: Grid,
  snap: number,
  color: string | undefined
): RollCell => {
  const start = cell * ticksPerCell
  const end = start + ticksPerCell
  const line = styled({ char: ' ', dim: true }, color)
  if (lineIn(start, end, barTicks)) {
    return { ...line, char: ROLL_GLYPHS.bar }
  }

  // Beat and snap lines show only when they don't fill every cell.
  if (PPQ >= 2 * ticksPerCell - EPSILON && lineIn(start, end, PPQ)) {
    return { ...line, char: ROLL_GLYPHS.beat }
  }

  if (
    snap > 0 &&
    snap < PPQ &&
    snap >= 2 * ticksPerCell - EPSILON &&
    lineIn(start, end, snap)
  ) {
    return { ...line, char: ROLL_GLYPHS.snap }
  }

  return line
}

/**
How strongly a cell is drawn: 1 an older note held, 2 a newest-layer note
held, 3 an older note starting, 4 an older accent starting, 5 a newest-layer
note starting, 6 a newest-layer accent starting. A start shows over a held
note, an accent over a plain start, and the newest layer over older ones.
*/
const strength = (start: boolean, newest: boolean, accent: boolean): number =>
  start ? 3 + (newest ? 2 : 0) + (accent ? 1 : 0) : newest ? 2 : 1

const startChar = (newest: boolean, accent: boolean): string => {
  if (newest) {
    return accent ? ROLL_GLYPHS.newestAccent : ROLL_GLYPHS.newestStart
  }

  return accent ? ROLL_GLYPHS.olderAccent : ROLL_GLYPHS.olderStart
}

const noteCell = (
  mark: number,
  lit: boolean,
  { noteColor = 'cyan', dimOlder = false }: RollLook
): RollCell => {
  const newest = mark === 2 || mark >= 5
  const start = mark >= 3
  const accent = mark === 4 || mark === 6
  const char = start
    ? startChar(newest, accent)
    : newest
      ? ROLL_GLYPHS.newestHold
      : ROLL_GLYPHS.olderHold
  const color =
    typeof noteColor === 'string'
      ? noteColor
      : newest
        ? noteColor.newest
        : noteColor.older
  const cell: RollCell = { char, color, bold: newest || lit }
  if (dimOlder) {
    cell.dim = !newest && !lit
  }

  cell.inverse = lit
  return cell
}

/**
Which cells a note covers, from its start, wrapping round the loop's end.
*/
const noteCells = (
  note: RollNote,
  loopTicks: number,
  cells: number,
  ticksPerCell: number
): number[] => {
  const first = Math.min(cells - 1, Math.floor(note.tick / ticksPerCell))
  const end = Math.ceil(
    (note.tick + Math.min(note.length, loopTicks)) / ticksPerCell - EPSILON
  )
  const count = Math.min(cells, Math.max(1, end - first))
  return Array.from({ length: count }, (_, index) => (first + index) % cells)
}

/**
Whether the loop is playing `note` at `tick`, a note at least `shortest`
ticks long.
*/
const sounding = (
  note: RollNote,
  tick: number,
  loopTicks: number,
  shortest: number
): boolean => {
  const since = (((tick - note.tick) % loopTicks) + loopTicks) % loopTicks
  return since < Math.min(Math.max(note.length, shortest), loopTicks)
}

/**
The bar numbers where they fit, and ▼ over the playhead.
*/
const headerRow = (
  { bars, barTicks, cells, ticksPerCell, playhead, playColor }: Grid,
  labelWidth: number,
  color: string | undefined
): RollCell[] => {
  const header: RollCell[] = Array.from({ length: labelWidth + cells }, () =>
    styled({ char: ' ', dim: true }, color)
  )
  let free = 0
  for (let bar = 0; bar < bars; bar++) {
    const cell = Math.ceil((bar * barTicks) / ticksPerCell - EPSILON)
    const number = String(bar + 1)
    if (cell < free || cell + number.length > cells) {
      continue
    }

    for (const [offset, char] of [...number].entries()) {
      header[labelWidth + cell + offset]!.char = char
    }

    free = cell + number.length + 1
  }

  if (playhead !== undefined) {
    header[labelWidth + playhead] = {
      char: ROLL_GLYPHS.playheadMark,
      color: playColor,
      bold: true,
    }
  }

  return header
}

/**
`text` cut to `width` columns, never through a wide character.
*/
const cutToCells = (text: string, width: number): string => {
  let out = ''
  let used = 0
  for (const char of text) {
    const wide = cellWidth(char)
    if (used + wide > width) {
      break
    }

    out += char
    used += wide
  }

  return out
}

/**
`text` written over `row` from column `from`, a cell a column: a wide
character takes its column and leaves the next one empty.
*/
const writeText = (row: RollCell[], from: number, text: string): void => {
  let column = from
  for (const char of text) {
    const wide = cellWidth(char)
    if (wide === 0) {
      continue
    }

    row[column] = { char }
    for (let extra = 1; extra < wide; extra++) {
      row[column + extra] = { char: '' }
    }

    column += wide
  }
}

/**
Rows of empty grid, with the hint along the middle one.
*/
const emptyRows = (
  grid: readonly RollCell[],
  rows: number,
  labelWidth: number,
  { hint, cutHint = false }: Pick<RollLayout, 'hint' | 'cutHint'>
): RollCell[][] => {
  const empty = Array.from({ length: rows }, (): RollCell[] => [
    { char: ' '.repeat(labelWidth) },
    ...grid.map((cell) => ({ ...cell })),
  ])
  const hints = (typeof hint === 'string' ? [hint] : (hint ?? [])).filter(
    (text) => text !== ''
  )
  const fits = hints.find((text) => cellWidth(` ${text} `) <= grid.length)
  const last = hints.at(-1)
  const shown =
    fits === undefined
      ? cutHint && last !== undefined
        ? cutToCells(` ${last} `, grid.length)
        : undefined
      : ` ${fits} `
  if (shown !== undefined && rows > 0) {
    writeText(empty[Math.floor((rows - 1) / 2)]!, 1, shown)
  }

  return empty
}

/**
What each cell of each row shows: how strongly a note is drawn there (0 for
none), and whether the loop is playing that note now.
*/
const markNotes = (
  notes: readonly RollNote[],
  rows: readonly RollRow[],
  { loopTicks, cells, ticksPerCell, playhead, shortest }: Grid,
  position: number | undefined
): { marks: number[][]; lit: boolean[][]; picked: boolean[][] } => {
  const tick =
    playhead === undefined || position === undefined
      ? undefined
      : position * loopTicks
  const marks = rows.map(() => Array.from({ length: cells }, () => 0))
  const lit = rows.map(() => Array.from({ length: cells }, () => false))
  const picked = lit.map((row) => [...row])
  // The picked one last, so that it is over the others.
  for (const note of notes.toSorted(
    (a, b) => Number(a.picked ?? false) - Number(b.picked ?? false)
  )) {
    const row = rows.findIndex(
      ({ low, high }) => note.row >= low && note.row <= high
    )
    if (row === -1) {
      continue
    }

    const playing =
      tick !== undefined && sounding(note, tick, loopTicks, shortest)
    for (const [index, cell] of noteCells(
      note,
      loopTicks,
      cells,
      ticksPerCell
    ).entries()) {
      const mark = strength(index === 0, note.newest, note.accent)
      marks[row]![cell] = note.picked
        ? mark
        : Math.max(marks[row]![cell]!, mark)
      picked[row]![cell] ||= note.picked ?? false
      lit[row]![cell] ||= playing
    }
  }

  return { marks, lit, picked }
}

/**
A row's name, lit while one of its values is held, then spaces to the
label's width.
*/
const labelCells = (
  row: RollRow,
  {
    label,
    labelDim,
    labelColor,
    heldColor = 'cyan',
    held = new Set(),
  }: RollLayout,
  labelWidth: number
): RollCell[] => {
  const isHeld = [...held].some(
    (value) => value >= row.low && value <= row.high
  )
  const name = cutToCells(label(row), labelWidth)
  const dim = labelDim?.(row) ?? false
  return [
    isHeld
      ? { char: name, color: heldColor, bold: true, inverse: true }
      : styled({ char: name, dim }, labelColor),
    { char: ' '.repeat(Math.max(0, labelWidth - cellWidth(name))) },
  ]
}

/**
Builds the roll as rows of styled cells, the bar numbers first, one cell a
column after each row's name. Fits whole bars into the width, as finely as
they go, and the rows into the height. Empty when even four columns or two
rows don't fit.
*/
export const layoutRoll = (layout: RollLayout): RollCell[][] => {
  const {
    notes,
    span,
    loopTicks,
    position,
    recording = false,
    quantize = 'off',
    width,
    height,
    beatsPerBar = BEATS_PER_BAR,
    labelWidth = 5,
    gridColor,
    playheadLine = false,
    lightShortNotes = false,
  } = layout
  const columns = width - labelWidth
  if (columns < 4 || height < 2) {
    return []
  }

  // Before there is a loop, an empty bar.
  const barTicks = barTicksFor(beatsPerBar)
  const loop = loopTicks > 0 ? loopTicks : barTicks
  const bars = Math.max(1, Math.round(loop / barTicks))
  const snap = quantizeTicks(quantize)
  const view = barsInView({ notes, bars, barTicks, columns, beatsPerBar })
  const perBar = cellsPerBar(
    view.bars,
    columns,
    snap > 0 ? barTicks / snap : 0,
    beatsPerBar
  )
  const cells = perBar === undefined ? columns : bars * perBar
  const shape: Grid = {
    loopTicks: loop,
    bars,
    barTicks,
    cells,
    ticksPerCell: loop / cells,
    playhead:
      position === undefined || loopTicks <= 0
        ? undefined
        : Math.min(cells - 1, Math.max(0, Math.floor(position * cells))),
    playColor: recording ? 'red' : 'green',
    shortest: lightShortNotes ? loop / cells : 0,
  }
  const grid = Array.from({ length: cells }, (_, cell) =>
    playheadLine && cell === shape.playhead
      ? { char: ROLL_GLYPHS.playhead, color: shape.playColor, bold: true }
      : gridCell(cell, shape, snap, gridColor)
  )
  const header = headerRow(shape, labelWidth, gridColor)
  const rows = loopTicks > 0 ? rollRows(notes, height - 1, span) : []
  if (rows.length === 0) {
    return [header, ...emptyRows(grid, height - 1, labelWidth, layout)]
  }

  const { marks, lit, picked } = markNotes(notes, rows, shape, position)
  const inView = <Cell,>(row: readonly Cell[]): readonly Cell[] =>
    perBar === undefined || view.bars === bars
      ? row
      : row.slice(view.first * perBar, (view.first + view.bars) * perBar)
  const firstCell = (view.first * cells) / bars
  return [
    [...header.slice(0, labelWidth), ...inView(header.slice(labelWidth))],
    ...rows.map((row, index): RollCell[] => [
      ...labelCells(row, layout, labelWidth),
      ...inView(marks[index]!).map((mark, column) => {
        const cell = firstCell + column
        if (mark === 0) {
          return { ...grid[cell]! }
        }

        const isPicked = picked[index]![cell] === true
        return isPicked
          ? { ...noteCell(mark, true, layout), color: PICKED_COLOR }
          : noteCell(mark, lit[index]![cell]!, layout)
      }),
    ]),
  ]
}

const sameStyle = (a: RollCell, b: RollCell) =>
  a.color === b.color &&
  a.bold === b.bold &&
  a.dim === b.dim &&
  a.inverse === b.inverse

/**
A row's cells joined into runs of one style, and a key that is the same
whenever the row looks the same.
*/
export const rowRuns = (
  cells: readonly RollCell[]
): { runs: RollCell[]; id: string } => {
  const runs: RollCell[] = []
  for (const cell of cells) {
    const last = runs.at(-1)
    if (last && sameStyle(last, cell)) {
      last.char += cell.char
    } else {
      runs.push({ ...cell })
    }
  }

  const id = runs
    .map(
      (run) =>
        `${run.color ?? ''}${run.bold ? 'b' : ''}${run.dim ? 'd' : ''}${run.inverse ? 'i' : ''}:${run.char}`
    )
    .join('\u0000')
  return { runs, id }
}

type LineProps = { readonly runs: readonly RollCell[]; readonly id: string }

/**
One row of the roll. It draws again only when the row looks different.
*/
const Line = memo(
  ({ runs }: LineProps) => (
    <Text wrap="truncate">
      {runs.map((run, index) => (
        <Text
          // Runs have no identity of their own; their order is the row.
          // eslint-disable-next-line @eslint-react/no-array-index-key
          key={index}
          bold={run.bold}
          dimColor={run.dim}
          inverse={run.inverse}
          color={ink(run.color)}
        >
          {run.char}
        </Text>
      ))}
    </Text>
  ),
  (before, after) => before.id === after.id
)

/**
The loop on a time grid, a row per note (or drum pad): bar numbers along
the top, `│` at each bar, `┊` at each beat and `·` on the snap grid. A note
of the newest layer, the one Delete takes back, starts with ● and holds
with ━; an older note with • and ─. A louder note starts with ◆, or ♦ in an
older layer. Notes the loop is playing show in inverse video, and the names
of notes being held light up. The playhead is ▼ over the bar numbers (and ┃
down the rows with `playheadLine`), red while recording. Colours follow the
theme and drop out under NO_COLOR; the marks, bold and inverse stay.
*/
export function PianoRoll(props: RollLayout) {
  const rows = layoutRoll(props)
  return (
    <Box flexDirection="column" flexShrink={0}>
      {rows.map((cells, index) => {
        const { runs, id } = rowRuns(cells)
        // Rows are positions on the screen.
        // eslint-disable-next-line @eslint-react/no-array-index-key
        return <Line key={index} runs={runs} id={id} />
      })}
    </Box>
  )
}
