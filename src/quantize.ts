import type { SettingsSchema } from './settings.js'

/**
Snap to the grid: the note values every app quantizes to, their length in
ticks or seconds, and snapping a time, a tick or a whole note onto the
nearest grid line, all the way or part of the way.
*/

/**
What to snap to: nothing, or quarter, eighth, sixteenth or thirty-second
notes.
*/
export type Quantize = 'off' | '1/4' | '1/8' | '1/16' | '1/32'

/**
Every grid, coarsest first after `off`, in the order a key cycles through.
*/
export const QUANTIZE_STEPS: readonly Quantize[] = [
  'off',
  '1/4',
  '1/8',
  '1/16',
  '1/32',
]

const choices = `${QUANTIZE_STEPS.slice(0, -1).join(', ')} or ${QUANTIZE_STEPS.at(-1)!}`

/**
The settings entry for an app that keeps its grid in its settings file.
*/
export const QUANTIZE_SETTINGS = {
  quantize: 'string',
} as const satisfies SettingsSchema

export const isQuantize = (value: unknown): value is Quantize =>
  (QUANTIZE_STEPS as readonly unknown[]).includes(value)

/**
Read a grid as typed: `off`, `1/16`, and also `16`, `16th` or `1/16th`,
in any case and with spaces around it. Undefined when it isn't one.
*/
export const parseQuantize = (value: unknown): Quantize | undefined => {
  if (typeof value !== 'string') {
    return undefined
  }

  const text = value.trim().toLowerCase()
  if (text === 'off') {
    return 'off'
  }

  const match = /^(?:1\/)?(?<count>\d+)(?:st|nd|rd|th)?$/v.exec(text)
  const count = match?.groups?.['count']
  const note = count === undefined ? undefined : `1/${Number(count)}`
  return isQuantize(note) ? note : undefined
}

/**
Why a grid can't be used, worded to follow its name, or nothing when it is
fine or not set. Works as a check for `loadSettings`.
*/
export const quantizeReason = (value: unknown): string | undefined =>
  value === undefined || parseQuantize(value) !== undefined
    ? undefined
    : `must be ${choices}`

/**
Checks a grid flag. Returns why it can't be used, or nothing when it is fine
or not set.
*/
export const quantizeProblem = (
  value: unknown,
  flag = 'quantize'
): string | undefined => {
  const reason = quantizeReason(value)
  return reason === undefined ? undefined : `--${flag} ${reason}`
}

/**
Checks a grid read from a settings file, worded like the settings module's
own problems.
*/
export const quantizeSettingProblem = (
  value: unknown,
  file: string,
  name = 'quantize'
): string | undefined => {
  const reason = quantizeReason(value)
  return reason === undefined
    ? undefined
    : `"${name}" in ${file} ${reason}, so it was skipped`
}

/**
A grid as typed, such as `16th`, in its exact form. Anything else is off.
*/
const canonical = (quantize: Quantize): Quantize =>
  parseQuantize(quantize) ?? 'off'

/**
The grid after `quantize`, or before it with a `step` of -1, going round
from the last back to `off`.
*/
export const nextQuantize = (quantize: Quantize, step = 1): Quantize => {
  const count = QUANTIZE_STEPS.length
  const index = Math.max(0, QUANTIZE_STEPS.indexOf(canonical(quantize)))
  return QUANTIZE_STEPS[(((index + Math.round(step)) % count) + count) % count]!
}

const notesPerBar = (quantize: Quantize): number => {
  const grid = canonical(quantize)
  return grid === 'off' ? 0 : Number(grid.slice(2))
}

/**
How far apart the grid lines are, in ticks at `ppq` ticks per quarter note.
0 when off.
*/
export const gridTicks = (quantize: Quantize, ppq: number): number => {
  const notes = notesPerBar(quantize)
  return notes === 0 ? 0 : (ppq * 4) / notes
}

/**
How far apart the grid lines are, in seconds at `tempo` quarter notes per
minute. 0 when off.
*/
export const gridSeconds = (quantize: Quantize, tempo: number): number => {
  const notes = notesPerBar(quantize)
  return notes === 0 ? 0 : 240 / tempo / notes
}

export type SnapOptions = {
  /**
  How far to move toward the grid line, from 0 (not at all) to 1 (all the
  way). Default 1.
  */
  strength?: number
  /**
  The loop's length. A note snapped onto the end of the loop, or past it,
  wraps round to the start. Default none.
  */
  loop?: number
}

const zero = (value: number): number => (value === 0 ? 0 : value)

const strengthOf = (strength: number | undefined): number =>
  strength === undefined || Number.isNaN(strength)
    ? 1
    : Math.min(1, Math.max(0, strength))

/**
Where a position falls in a loop, for snapping.
*/
const loopPlace = (
  position: number,
  loop: number
): { position: number; pass: number } => {
  if (!(loop > 0) || !Number.isFinite(loop)) {
    return { position, pass: 0 }
  }

  let pass = Math.floor(position / loop)
  let inLoop = position - pass * loop
  if (inLoop >= loop) {
    inLoop -= loop
    pass++
  }

  return { position: zero(inLoop), pass: zero(pass) }
}

/**
Where a position falls in a loop of `loop`: the position from the loop's
start, and which pass it is in, counting from 0. A position before the
start is in pass -1 or earlier. A loop of 0 or less leaves the position as
it is, in pass 0.

The loopers in tPiano and tBand do this for every note they record, fold
into a new loop, or move when snapping (`cycle = Math.floor(tick / loop)`
and the tick wrapped), and can use this instead.
*/
export const placeInLoop = (
  position: number,
  loop: number
): { position: number; pass: number } => loopPlace(position, loop)

const wrapped = (position: number, loop: number | undefined): number =>
  loop === undefined ? position : loopPlace(position, loop).position

/**
Move `position` to the nearest line of a grid `grid` apart, in any unit.
Halfway between two lines goes to the later one. A grid of 0 or less leaves
it where it is.
*/
export const snapToGrid = (
  position: number,
  grid: number,
  { strength, loop }: SnapOptions = {}
): number => {
  if (!(grid > 0) || !Number.isFinite(grid)) {
    return wrapped(position, loop)
  }

  const amount = strengthOf(strength)
  const line = Math.round(position / grid) * grid
  const moved = amount === 1 ? line : position + (line - position) * amount
  return zero(wrapped(moved, loop))
}

/**
Snap a tick to the grid, to a whole tick. With the grid off it is only
rounded to a whole tick.
*/
export const snapTick = (
  tick: number,
  quantize: Quantize,
  ppq: number,
  { strength, loop }: SnapOptions = {}
): number => {
  const snapped = snapToGrid(tick, gridTicks(quantize, ppq), { strength })
  return zero(wrapped(Math.round(snapped), loop))
}

/**
Snap a time in seconds to the grid at `tempo`, counting the grid from time
0.

@deprecated No app uses it: the apps snap ticks with `snapTick`. It stays
for now and may go in a later release.
*/
export const snapTime = (
  time: number,
  quantize: Quantize,
  tempo: number,
  options: SnapOptions = {}
): number => snapToGrid(time, gridSeconds(quantize, tempo), options)

export type GridNote = {
  /**
  Where it starts, in ticks.
  */
  start: number
  /**
  How long it lasts, in ticks.
  */
  length: number
}

/**
Snap a note's start to the grid and keep its length, in whole ticks. The
length is never less than one tick and, in a loop, never longer than the
loop.

@deprecated No app uses it: the apps snap ticks with `snapTick`. It stays
for now and may go in a later release.
*/
export const snapNote = <T extends GridNote>(
  note: T,
  quantize: Quantize,
  ppq: number,
  options: SnapOptions = {}
): T => {
  const { loop } = options
  const length = Math.max(1, Math.round(note.length))
  return {
    ...note,
    start: snapTick(note.start, quantize, ppq, options),
    length:
      loop !== undefined && loop >= 1
        ? Math.min(length, Math.floor(loop))
        : length,
  }
}

/**
One note that snapping a loop moves: the note, where it starts now and where
it starts on the grid, in ticks.
*/
export type SnapMove<T> = {
  note: T
  from: number
  to: number
}

/**
Where the notes of a loop already recorded go when they are snapped to the
grid: each note that moves, with where it starts now and where it starts on
the grid. Notes already on a grid line stay out, and with the grid off
nothing moves. A note snapped onto the end of the loop goes to its start.

Nothing is moved here. The app moves the notes and keeps the list, so a
take-back can move them back.
*/
export const snapLoopNotes = <T extends { tick: number }>(
  notes: Iterable<T>,
  quantize: Quantize,
  ppq: number,
  options: SnapOptions = {}
): Array<SnapMove<T>> => {
  if (gridTicks(quantize, ppq) === 0) {
    return []
  }

  const moves: Array<SnapMove<T>> = []
  for (const note of notes) {
    const to = snapTick(note.tick, quantize, ppq, options)
    if (to !== note.tick) {
      moves.push({ note, from: note.tick, to })
    }
  }

  return moves
}
