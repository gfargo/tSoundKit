import { beatsBetween } from './click.js'
import { findTempo } from './find-tempo.js'
import {
  gridTicks,
  nextQuantize,
  placeInLoop,
  snapLoopNotes,
  snapTick,
  type Quantize,
  type SnapMove,
} from './quantize.js'
import {
  barSeconds,
  nextBarAt,
  type BarWait,
  type SyncChange,
  type SyncFollower,
  type SyncGrid,
  type SyncRole,
} from './sync.js'
import { TapTempo } from './tempo.js'
import { UndoHistory } from './undo.js'
import type { KeptLoop, KeptSlot } from './loop-file.js'

/**
The loop recorder the keyboard apps share: record a few bars, then keep
playing over them while they repeat. It works like tBand's looper, so loops
line up with tBand and tDrums at the same tempo: a click counts in, the
first note starts the loop, Enter closes it on a whole number of bars, and
every pass after that can add a layer on top. `LoopSync` keeps it on the
shared beat grid when the apps play together.

Loops can be in another time signature than 4/4 (`beatsPerBar`), and each
note can keep the sound it was played on (the `Sound` type, such as
tPiano's sounds and sample sets), which the engine is given back when the
note plays. A note whose key is up but which rings on by itself can be let
ring (`letRing`) until it has died away.
*/

/**
How hard a note is struck when nothing says otherwise, as MIDI velocity.
*/
export const PLAIN_VELOCITY = 80

/**
Ticks per quarter note, as in tBand.
*/
export const PPQ = 96

/**
Beats to a bar, unless the beatsPerBar setting or a kept loop says
otherwise: 4/4.
*/
export const BEATS_PER_BAR = 4

/**
The fewest and most beats to a bar a kept loop can have. 6/8 is 6 beats of
eighths at twice the tempo.
*/
export const MIN_BEATS_PER_BAR = 2
export const MAX_BEATS_PER_BAR = 7

/**
Ticks in a bar of `beatsPerBar` beats.
*/
export const barTicksFor = (beatsPerBar: number): number => PPQ * beatsPerBar

/**
Ticks in a bar of 4/4.
*/
export const BAR_TICKS = barTicksFor(BEATS_PER_BAR)

export const MIN_TEMPO = 40
export const MAX_TEMPO = 240

/**
- `stopped`: nothing plays.
- `armed`: the click counts; the first note starts the loop.
- `first`: recording the first loop; its length is open until Enter.
- `playing`: the loop repeats.
- `overdub`: the loop repeats and new notes are recorded on top.
*/
export type LooperState = 'stopped' | 'armed' | 'first' | 'playing' | 'overdub'

export { QUANTIZE_STEPS, type Quantize } from './quantize.js'

/**
How far apart the snap grid's lines are, in ticks. 0 when off.
*/
export const quantizeTicks = (quantize: Quantize): number =>
  gridTicks(quantize, PPQ)

const clampTempo = (tempo: number): number =>
  Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, Math.round(tempo)))

/**
How the looper starts out, from the command line.
*/
export type LoopSettings = {
  tempo?: number
  quantize?: Quantize
  /**
  Click while the loop plays. It always counts in.
  */
  metronome?: boolean
  /**
  How many recorded notes can be taken back one at a time, newest first.
  0 turns note-by-note undo off.
  */
  undoNotes?: number
  /**
  Beats to a bar for a new loop: the click's accent, the bars it closes on
  and the bar lines it's drawn with. Default 4. A kept loop opens with its
  own, and clearing it goes back to this.
  */
  beatsPerBar?: number
  /**
  How many loops there are to pick from with `pickLoop`. Default 1.
  */
  loops?: number
}

/**
What taking back the newest note did.
- `undone`: a note was taken away.
- `unedited`: a note `changeNote` changed is as it was.
- `unremoved`: a note `removeNote` took out came back.
  An edit of several notes comes back whole: `note` is the first of them and
  `notes` how many there are. Copies go in one go too, as `undone`.
- `used-up`: notes remain, but every note the history kept is gone.
- `uncleared`: the loop just cleared came back, with `notes` notes.
- `undoubled`: a loop made twice as long is `bars` long again.
- `nothing`: nothing is recorded.
*/
export type NoteUndo<Sound = never> =
  | { result: 'undone'; note: LoopNote<Sound>; notes?: number }
  | { result: 'unsnapped'; moved: number }
  | {
      result: 'unedited' | 'unremoved'
      note: LoopNote<Sound>
      notes?: number
    }
  | { result: 'uncleared'; notes: number }
  | { result: 'undoubled'; bars: number }
  | { result: 'used-up' | 'nothing' }

/**
What bringing back the last thing taken back did.
- `note`: a note taken back came back.
- `layer`: a layer taken back came back.
- `snapped`: a snap taken back was done again, moving `moved` notes.
- `edited`, `removed`: an edit taken back was done again.
- `cleared`: a clear taken back was done again: the loop is cleared.
- `doubled`: a doubling taken back was done again: it is `bars` long.
- `nothing`: nothing was taken back since the last note was recorded.
*/
export type BringBack<Sound = never> =
  | { result: 'note'; note: LoopNote<Sound>; notes?: number }
  | { result: 'layer' }
  | { result: 'snapped'; moved: number }
  | {
      result: 'edited' | 'removed'
      note: LoopNote<Sound>
      notes?: number
    }
  | { result: 'cleared' }
  | { result: 'doubled'; bars: number }
  | { result: 'nothing' }

/**
What snapping the loop to the grid did:
- `snapped`: `moved` notes moved onto the `quantize` grid.
- `on-grid`: every note is on the grid already.
- `grid-off`: there is no grid to snap to: 8 picks one.
- `no-loop`: there is no closed loop with notes to snap.
*/
export type SnapLoop =
  | { result: 'snapped'; moved: number; quantize: Quantize }
  | { result: 'on-grid' | 'grid-off' | 'no-loop' }

/**
The grid a snap goes to when none is picked.
*/
export const SNAP_GRID: Quantize = '1/16'

/**
What pressing Quantise did: as `SnapLoop`, or `grid` when there was nothing to
snap and the grid moved on instead.
*/
export type QuantizePress = SnapLoop | { result: 'grid'; quantize: Quantize }

/**
What capturing the notes just played did:
- `loop`: they are the loop now, `bars` long at `tempo`, and it plays.
- `layer`: they were played over the loop and are a layer of it now.
- `recording`: they are being recorded already.
- `stopped`: there is a loop, but it wasn't playing when they were played, so
  nothing says where in it they go.
- `nothing`: nothing was played since the last capture.
*/
export type Capture =
  | { result: 'loop'; notes: number; bars: number; tempo: number }
  | { result: 'layer'; notes: number }
  | { result: 'recording' | 'stopped' | 'nothing' }

/**
What doubling the loop did:
- `doubled`: it is `bars` long now, the second half a copy of the first.
- `recording`: the first take isn't closed, so it has no length to double.
- `too-long`: twice as long is over `MAX_DOUBLED_BARS`.
- `no-loop`: there is nothing to double.
*/
export type DoubleLoop =
  | { result: 'doubled'; bars: number }
  | { result: 'recording' | 'too-long' | 'no-loop' }

/**
The longest loop `doubleLoop` makes, in bars.
*/
export const MAX_DOUBLED_BARS = 64

/**
Where `pickLoop` left things: the loop picked is the one there is `now`, or
will be from the `next-bar`.
*/
export type PickLoop = 'now' | 'next-bar'

/**
A snap of the whole loop, kept in the history among the notes, so Backspace
takes it back as it would the newest note.
*/
type LoopSnap<Sound> = { moves: Array<SnapMove<LoopNote<Sound>>> }

/**
Where a note is, how long and how loud: what `changeNote` can change.
*/
export type NotePlace = Pick<LoopNote, 'midi' | 'tick' | 'length' | 'velocity'>

/**
A change to one note of `editableNotes`, for `changeNotes`.
*/
export type NoteChange<Sound = never> = {
  readonly note: Readonly<LoopNote<Sound>>
  readonly change: Partial<NotePlace>
}

/**
A note edited by `changeNote`, taken out by `removeNote` or put in by
`copyNotes`. One taken out or put in remembers where it was, and where its
layer was if it was the only note there.
*/
type NoteEdit<Sound> =
  | { edited: LoopNote<Sound>; from: NotePlace; to: NotePlace }
  | {
      removed: LoopNote<Sound>
      layer: Layer<Sound>
      index: number
      at: number | undefined
    }
  | { added: LoopNote<Sound>; layer: Layer<Sound> }

/**
The notes edited together, kept in the history like a snap, so Backspace takes
all of it back at once.
*/
type LoopEdit<Sound> = { edits: Array<NoteEdit<Sound>> }

/**
The loop made twice as long, kept in the history like an edit: the copies that
are its second half, and the layer each is in.
*/
type LoopDouble<Sound> = {
  copies: Array<{ layer: Layer<Sound>; notes: Array<LoopNote<Sound>> }>
}

type HistoryItem<Sound> =
  LoopNote<Sound> | LoopSnap<Sound> | LoopEdit<Sound> | LoopDouble<Sound>

const isDouble = <Sound>(item: HistoryItem<Sound>): item is LoopDouble<Sound> =>
  'copies' in item

const isSnap = <Sound>(item: HistoryItem<Sound>): item is LoopSnap<Sound> =>
  'moves' in item

const isEdit = <Sound>(item: HistoryItem<Sound>): item is LoopEdit<Sound> =>
  'edits' in item

/**
How many notes an edit changed, said only when it was more than one.
*/
const several = (notes: number): { notes?: number } =>
  notes > 1 ? { notes } : {}

/**
Something taken back, newest last, with where it was, so it can come back
there.
*/
type TakenBack<Sound> =
  TakenBackNotes<Sound> | { kind: 'snap' } | { kind: 'clear' }

/**
A loop cleared, kept so the clear can be taken back until something new is
recorded, with its history, so its notes can be taken back after.
*/
type ClearedLoop<Sound> = {
  layers: Array<Layer<Sound>>
  loopTicks: number
  beatsPerBar: number
  history: UndoHistory<HistoryItem<Sound>>
  takenBack: Array<TakenBack<Sound>>
}

/**
A loop that isn't the one being played, with all that belongs to it.
*/
type LoopSlot<Sound> = ClearedLoop<Sound> & {
  cleared: ClearedLoop<Sound> | undefined
}

/**
A note played while nothing was recorded, for `capture`.
*/
type Heard<Sound> = {
  note: LoopNote<Sound>
  /**
  In engine frames. Without `off` it is still held.
  */
  on: number
  off?: number
  /**
  Where in the running loop it was played and let go of, in ticks from its
  start, not wrapped. Without it, it was played with the loop stopped.
  */
  ticks?: { on: number; off?: number }
}

type TakenBackNotes<Sound> = {
  kind: 'note' | 'layer'
  layer: Layer<Sound>
  /**
  The layer was the one being recorded.
  */
  recording: boolean
  /**
  Where the layer was among the layers, if it went: a whole layer, or the
  one a note was the last of.
  */
  at: number | undefined
  /**
  Where the note was in its layer.
  */
  index: number
}

/**
One recorded note, with the sound it was played on if the app keeps one.
*/
export type LoopNote<Sound = never> = {
  midi: number
  /**
  Where it starts in the loop, 0 to the loop's length in ticks.
  */
  tick: number
  /**
  How long it sounded, in ticks: until its key came up (or the pedal, if the
  pedal held it), or until it died away by itself.
  */
  length: number
  /**
  How hard it was struck, as MIDI velocity: louder with Shift.
  */
  velocity: number
  /**
  The sound it was played on, which it keeps when the app changes what the
  keys play: the engine plays it on this. A note played without one, or
  from a loop kept before notes kept their sound, has none, and plays on
  whichever sound the keys play.
  */
  sound?: Sound
  /**
  The pass it was recorded in. It plays back from the next pass on, so it
  isn't heard twice while it is being recorded.
  */
  cycle: number
}

/**
One pass of recording. Undoing a layer takes away the newest one.
*/
export type Layer<Sound = never> = {
  notes: Array<LoopNote<Sound>>
}

/**
A note for the engine to play: `midi` from frame `on`, fading out from frame
`off`, as loud as `velocity` (MIDI, 1-127), on `sound`: the note's own, or
undefined for whichever sound the keys play.
*/
export type ScheduledNote<Sound = never> = {
  midi: number
  on: number
  off: number
  velocity: number
  sound?: Sound
}

/**
How an engine takes a note to play. The object form, `scheduleNote({ midi,
on, off, velocity, sound })`, is the one to write. The positional form,
`scheduleNote(midi, on, off, velocity, sound)`, is how engines were written
before it and still works. The looper tells them apart by how many
parameters the function declares only when the engine doesn't say
(`LoopEngine.scheduleNoteForm`): exactly one gets the object form, any
other number the positional one. That count is fragile, since a default or
rest parameter lowers it, so an engine should say which form it takes.
*/
/* eslint-disable max-params -- the form engines were written in before the object one */
export type ScheduleNote<Sound = never> =
  | ((note: ScheduledNote<Sound>) => void)
  | ((
      midi: number,
      on: number,
      off: number,
      velocity: number,
      sound?: Sound
    ) => void)
/* eslint-enable max-params */

/**
Whether `schedule` takes the object form of `ScheduleNote`.
*/
const takesObject = <Sound>(
  engine: Pick<LoopEngine<Sound>, 'scheduleNote' | 'scheduleNoteForm'>
): boolean =>
  engine.scheduleNoteForm === undefined
    ? engine.scheduleNote.length === 1
    : engine.scheduleNoteForm === 'object'

/**
Give `note` to `engine`, in whichever form its `scheduleNote` takes. For
code outside the looper that plays notes on a `LoopEngine` it didn't write.
*/
export const scheduleLoopNote = <Sound>(
  engine: Pick<LoopEngine<Sound>, 'scheduleNote' | 'scheduleNoteForm'>,
  note: ScheduledNote<Sound>
): void => {
  const schedule = engine.scheduleNote
  if (takesObject(engine)) {
    ;(schedule as (note: ScheduledNote<Sound>) => void).call(engine, note)
  } else {
    ;(
      schedule as (
        ...positional: [number, number, number, number, Sound?]
      ) => void
    ).call(engine, note.midi, note.on, note.off, note.velocity, note.sound)
  }
}

/**
What the looper needs from the sound output: a frame clock and a way to put
notes and clicks at exact frames.
*/
export type LoopEngine<Sound = never> = {
  readonly sampleRate: number
  /**
  The next frame to be rendered. A note played now starts here.
  */
  readonly frame: number
  /**
  Called before each block of audio is rendered, with the block's frames, so
  the looper can schedule what falls inside it.
  */
  onBlock: ((from: number, to: number) => void) | undefined
  /**
  Play a note at exact frames (`ScheduledNote`). Write it in the object
  form, `scheduleNote({ midi, on, off, velocity, sound })`; the positional
  form, `scheduleNote(midi, on, off, velocity, sound)`, still works for
  engines written before it (`ScheduleNote` says how the looper tells them
  apart). To call it from outside the looper, use `scheduleLoopNote`.
  */
  scheduleNote: ScheduleNote<Sound>
  /**
  Which form `scheduleNote` takes: `'object'` for
  `scheduleNote({ midi, on, off, velocity, sound })`, `'positional'` for
  `scheduleNote(midi, on, off, velocity, sound)`. Say it, and the looper
  doesn't have to guess. Left out, the looper counts the declared
  parameters of `scheduleNote` (exactly one means the object form), which
  is only for engines written before this; a default or rest parameter
  throws that count off.
  */
  scheduleNoteForm?: 'object' | 'positional'
  scheduleClick(frame: number, accent: boolean): void
  /**
  The frame the player is hearing now: behind `frame` by the output's
  latency. Notes played along to the loop are recorded here, so they land
  where they were heard rather than late by the output's delay. Without it,
  notes are recorded at `frame`.
  */
  heardFrame?(): number
  /**
  Fade out the loop's notes and clicks and drop any not yet started.
  */
  silenceLoop(): void
  /**
  Fade out the loop's notes of one pitch (on one sound, when notes keep
  theirs) and drop any not yet started, leaving the rest of the loop
  playing.
  */
  silenceLoopNote(midi: number, sound?: Sound): void
}

/**
Where the bars of a shared beat grid fall, in engine frames, for playing in
time with other apps. Without one the looper keeps its own time.
*/
export type LoopGrid = {
  /**
  The first grid bar that starts at least `lead` seconds after `frame`.
  */
  barAfter(frame: number, lead: number): number
  /**
  The grid bar, or beat, nearest `frame`.
  */
  nearest(frame: number, unit: 'bar' | 'beat'): number
  /**
  Beats in one of the grid's bars.
  */
  readonly beatsPerBar: number
}

/**
How long before a grid bar a start on the grid is decided, in seconds:
enough to get the first notes ready.
*/
const GRID_START_LEAD = 0.1

/**
How far ahead, in seconds, a bar line is moved onto the grid: more than one
block of audio, so it moves before anything on it is scheduled, and as far
as it can move earlier in one go. The notes in that last moment of the bar
before move with it.
*/
const GRID_LOOKAHEAD = 0.1

/**
A note being held while recording, finished when it stops sounding.
*/
export type HeldNote<Sound = never> = {
  note: LoopNote<Sound>
  startTick: number
  /**
  Its key is up, as far as an estimated release can tell, but it rings on:
  closing the loop or an overdub leaves it to ring out to its own end.
  */
  ringing?: boolean
}

/**
Shortest a played-back note can be: enough to hear it.
*/
export const MIN_LENGTH = 6

/**
How late a note can be played when Enter closes the first loop just after
it was due: a sixteenth note.
*/
const CATCH_UP_TICKS = PPQ / 4

/**
How many notes are remembered for `capture`, and for how long, in seconds.
After a silence of `PHRASE_GAP` a new phrase starts, and only the last one is
captured into an empty loop.
*/
const MOST_HEARD = 1000
const LONGEST_PHRASE = 90
const PHRASE_GAP = 4

export class Looper<Sound = never> {
  state: LooperState = 'stopped'
  tempo = 96
  /**
  Loop length in ticks, 0 until the first loop is closed.
  */
  loopTicks = 0
  quantize: Quantize = 'off'
  /**
  Beats to a bar of this loop: a kept loop's own, or the start's for a new
  one.
  */
  beatsPerBar = BEATS_PER_BAR
  metronome = true
  /**
  With sound muted, nothing is scheduled but the loop keeps time.
  */
  muted = false
  layers: Array<Layer<Sound>> = []
  /**
  A shared beat grid to start on and stay with, from --sync.
  */
  grid: LoopGrid | undefined
  /**
  Called when the tempo is changed here (keys or tapping), not when it
  follows another app.
  */
  onTempo: ((tempo: number) => void) | undefined
  private readonly listeners = new Set<() => void>()
  /**
  Engine frame of tick 0.
  */
  private anchor = 0
  /**
  The layer being recorded on this pass.
  */
  private recording: Layer<Sound> | undefined
  private readonly held = new Set<HeldNote<Sound>>()
  /**
  The pass last heard, to notice a new one.
  */
  private lastCycle = 0
  private scheduledTo = 0
  /**
  On a grid, the tick everything before has been scheduled up to, so moving
  a bar line onto the grid never plays a tick twice or skips one. Unset, the
  next block starts at its own first frame.
  */
  private scheduledTick: number | undefined
  /**
  The last bar (or beat) line moved onto the grid, so it moves only once.
  */
  private alignedTick: number | undefined
  /**
  Taps of the tempo key, timed the same way as in tDrums and tBand.
  */
  private readonly tapTempo = new TapTempo({ min: MIN_TEMPO, max: MAX_TEMPO })
  /**
  Recorded notes, and snaps of the whole loop, that can be taken back one at
  a time, newest first.
  */
  private history: UndoHistory<HistoryItem<Sound>>
  /**
  Notes and layers taken back since the last note was recorded, newest
  last, so they can be brought back. The notes themselves are in `history`.
  */
  private takenBack: Array<TakenBack<Sound>> = []
  /**
  The loop last cleared, until something new is recorded or opened.
  */
  private cleared: ClearedLoop<Sound> | undefined
  /**
  Beats to a bar a new loop starts with, after the loop is cleared.
  */
  private readonly startBeatsPerBar: number
  /**
  The other loops, by their places. The one there is now isn't among them.
  */
  private slots: Array<LoopSlot<Sound> | undefined>
  private loopIndexValue = 0
  /**
  The loop picked, until the bar line it starts on.
  */
  private queued: number | undefined
  /**
  Whether the loop was started from the top, rather than from another loop on
  a bar line.
  */
  private fromTop = true
  /**
  What was played and not recorded, oldest first, by its handle.
  */
  private readonly heardNotes = new Map<HeldNote<Sound>, Heard<Sound>>()

  /**
  The sound type isn't taken from the engine: an engine can play notes with
  or without one, so a looper without a sound type of its own keeps none.
  */
  constructor(
    private readonly engine: LoopEngine<NoInfer<Sound>>,
    settings: LoopSettings = {}
  ) {
    this.tempo = clampTempo(settings.tempo ?? this.tempo)
    this.startBeatsPerBar = settings.beatsPerBar ?? BEATS_PER_BAR
    this.beatsPerBar = this.startBeatsPerBar
    this.quantize = settings.quantize ?? this.quantize
    this.metronome = settings.metronome ?? this.metronome
    this.history = new UndoHistory(settings.undoNotes)
    this.slots = Array.from({ length: Math.max(1, settings.loops ?? 1) })
    engine.onBlock = (from, to) => {
      this.block(from, to)
    }
  }

  /**
  Call `listener` whenever the state or the loop changes. Returns a function
  that stops calling it.
  */
  listen(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (muted) {
      this.engine.silenceLoop()
    }
  }

  dispose(): void {
    this.engine.onBlock = undefined
    this.engine.silenceLoop()
  }

  get framesPerTick(): number {
    return (this.engine.sampleRate * 60) / (this.tempo * PPQ)
  }

  /**
  Ticks since tick 0 at an engine frame (not wrapped).
  */
  tickAt(frame: number): number {
    return (frame - this.anchor) / this.framesPerTick
  }

  frameAt(tick: number): number {
    return this.anchor + tick * this.framesPerTick
  }

  /**
  The frame being heard now, where what the player does is placed.
  */
  get heard(): number {
    return this.engine.heardFrame?.() ?? this.engine.frame
  }

  get running(): boolean {
    return this.state !== 'stopped'
  }

  /**
  How many recorded notes Backspace can take back.
  */
  get undoNotes(): number {
    return this.history.budget
  }

  get recordingNow(): boolean {
    return this.state === 'first' || this.state === 'overdub'
  }

  get hasLoop(): boolean {
    return this.loopTicks > 0
  }

  /**
  Ticks in one of this loop's bars.
  */
  get barTicks(): number {
    return barTicksFor(this.beatsPerBar)
  }

  get bars(): number {
    return this.loopTicks / this.barTicks
  }

  /**
  How many layers there are, counting one being recorded that has notes.
  */
  get layerCount(): number {
    return (
      this.layers.length +
      (this.recording && this.recording.notes.length > 0 ? 1 : 0)
    )
  }

  /**
  Where the loop is, 0-1: where it is heard, unless a frame is given, so the
  playhead is with the sound and not ahead of it by the output's delay.
  */
  position(frame = this.heard): number {
    return this.hasLoop
      ? wrap(this.tickAt(frame), this.loopTicks) / this.loopTicks
      : 0
  }

  /**
  Bar and beat at a frame, counted from the loop start (1-based). Without
  a frame, the one being heard.
  */
  beatAt(frame = this.heard): { bar: number; beat: number } {
    let tick = this.tickAt(frame)
    if (this.hasLoop) {
      tick = wrap(tick, this.loopTicks)
    }

    const beats = Math.floor(tick / PPQ)
    return {
      bar: Math.floor(beats / this.beatsPerBar) + 1,
      beat: wrap(beats, this.beatsPerBar) + 1,
    }
  }

  /**
  In time with other apps, the loop starts playing on the grid's next bar,
  up to a bar away. Until that bar is heard, when it starts and the time
  now, in seconds, for the screen to count down the beats (`barWait` in
  `sync`). Nothing once it has started, or without a grid, where it starts
  at once. The count-in never waits: its clicks start on the grid's next
  beat, and the first note starts the loop.
  */
  barWait(frame = this.heard): BarWait | undefined {
    const waits =
      this.fromTop && (this.state === 'playing' || this.state === 'overdub')
    if (!waits || !this.grid || this.tickAt(frame) >= 0) {
      return undefined
    }

    const { sampleRate } = this.engine
    return {
      startsAt: this.frameAt(0) / sampleRate,
      now: frame / sampleRate,
      tempo: this.tempo,
    }
  }

  /**
  Length of the first loop so far, in bars, rounded up, as it is heard.
  */
  recordedBars(frame = this.heard): number {
    return Math.max(1, Math.ceil(this.tickAt(frame) / this.barTicks))
  }

  /**
  Length the first loop would get if it closed now: the bars recorded so
  far, rounded to the nearest whole bar, at least one. Enter closes it where
  it is heard, so that is where this counts to.
  */
  closingBars(frame = this.heard): number {
    return Math.max(1, Math.round(this.tickAt(frame) / this.barTicks))
  }

  setTempo(tempo: number): void {
    this.changeTempo(clampTempo(tempo))
    this.onTempo?.(this.tempo)
  }

  /**
  Take another app's tempo as it is, without passing it back.
  */
  followTempo(tempo: number): void {
    if (Number.isFinite(tempo) && tempo > 0 && tempo !== this.tempo) {
      this.changeTempo(tempo)
    }
  }

  /**
  Tap the beat to set the tempo: the average gap of the last few taps, as in
  tDrums and tBand. Returns the new tempo, or nothing after a first tap.
  */
  tap(heard = this.heard): number | undefined {
    const tempo = this.tapTempo.tap(heard / this.engine.sampleRate)
    if (tempo === undefined) {
      return undefined
    }

    this.setTempo(tempo)
    return this.tempo
  }

  toggleMetronome(): void {
    this.metronome = !this.metronome
    this.changed()
  }

  /**
  Move on to the next snap grid: off, 1/4, 1/8, 1/16, 1/32, then off again.
  Returns the new grid.
  */
  cycleQuantize(): Quantize {
    this.quantize = nextQuantize(this.quantize)
    this.changed()
    return this.quantize
  }

  /**
  Snap every note of the loop to the grid, as if each had been played on
  it: notes recorded with the grid off, or on another grid. Notes still
  held stay where they are. The grid is the one picked unless another is given.
  Backspace takes the snap back, and Ctrl+Y does
  it again, as with a note.
  */
  snapLoop(quantize: Quantize = this.quantize): SnapLoop {
    if (!this.hasLoop || this.layerCount === 0) {
      return { result: 'no-loop' }
    }

    if (gridTicks(quantize, PPQ) === 0) {
      return { result: 'grid-off' }
    }

    const held = new Set([...this.held].map((handle) => handle.note))
    const moves = snapLoopNotes(
      this.allLayers.flatMap((layer) =>
        layer.notes.filter((note) => !held.has(note))
      ),
      quantize,
      PPQ,
      { loop: this.loopTicks }
    )
    if (moves.length === 0) {
      return { result: 'on-grid' }
    }

    this.moveNotes(moves, 'to')
    // What was taken back can't come back once something new is done.
    this.endBringingBack()
    this.history.add({ moves })
    return { result: 'snapped', moved: moves.length, quantize }
  }

  /**
  Take back a snap, when that is the newest thing done to the loop: before a
  button that takes back a whole layer does. Returns how many notes went back,
  or undefined when it was something else.
  */
  undoSnap(): number | undefined {
    const newest = this.history.newest((each) => this.isKept(each))
    if (newest === undefined || !isSnap(newest)) {
      return undefined
    }

    this.history.takeBack({ matches: (each) => each === newest })
    const moved = this.moveNotes(newest.moves, 'from')
    this.takenBack.push({ kind: 'snap' })
    return moved
  }

  /**
  What a controller's Quantise does: it snaps the notes already in the loop, to
  the grid or, with that off, to 1/16 notes, and leaves the grid as it is. With
  nothing to snap yet it moves on to the next grid, for the notes to come.
  */
  pressQuantize(): QuantizePress {
    return this.hasLoop && this.layerCount > 0
      ? this.snapLoop(this.quantize === 'off' ? SNAP_GRID : this.quantize)
      : { result: 'grid', quantize: this.cycleQuantize() }
  }

  /**
  What holding it does: it moves on to the next grid. Straight after a snap the
  loop is snapped again to the new one, from where its notes were played, or
  left as it was played when the grid goes off.
  */
  holdQuantize(): { quantize: Quantize; moved?: number } {
    const wasSnapped = this.undoSnap() !== undefined
    const quantize = this.cycleQuantize()
    if (!wasSnapped) {
      return { quantize }
    }

    const snap = this.snapLoop()
    return { quantize, moved: snap.result === 'snapped' ? snap.moved : 0 }
  }

  /**
  Make the loop twice as long, the second half a copy of the first, so the
  second time round can go another way. It plays on without a break. Recording
  over it ends first. `undoNote` makes it as long as it was.
  */
  doubleLoop(heard = this.heard): DoubleLoop {
    if (this.state === 'first') {
      return { result: 'recording' }
    }

    if (!this.hasLoop || this.layerCount === 0) {
      return { result: 'no-loop' }
    }

    if (this.bars * 2 > MAX_DOUBLED_BARS) {
      return { result: 'too-long' }
    }

    if (this.recordingNow) {
      this.closeTake(heard)
    }

    this.endBringingBack()
    const double: LoopDouble<Sound> = {
      copies: this.layers.map((layer) => ({
        layer,
        notes: layer.notes.map((note) => ({
          ...note,
          tick: note.tick + this.loopTicks,
        })),
      })),
    }
    this.lengthen(double)
    this.history.add(double)
    return { result: 'doubled', bars: this.bars }
  }

  /**
  Take back a doubling, when that is the newest thing done to the loop: before
  a button that takes back a whole layer does. Returns how many bars the loop
  has again, or undefined when it was something else.
  */
  undoDouble(): number | undefined {
    const newest = this.history.newest((each) => this.isKept(each))
    if (newest === undefined || !isDouble(newest)) {
      return undefined
    }

    this.history.takeBack({ matches: (each) => each === newest })
    return this.shorten(newest)
  }

  /**
  The notes that can be edited, in the order they play: the loop's own, to
  give `changeNote` and `removeNote`. Notes still held aren't among them.
  */
  editableNotes(): ReadonlyArray<Readonly<LoopNote<Sound>>> {
    const held = new Set([...this.held].map((handle) => handle.note))
    return this.allLayers
      .flatMap((layer) => layer.notes)
      .filter((note) => !held.has(note))
      .toSorted((a, b) =>
        a.tick === b.tick ? a.midi - b.midi : a.tick - b.tick
      )
  }

  /**
  Change where a note of `editableNotes` is, how long or how loud. `undoNote`
  puts it back. Returns whether anything changed.
  */
  changeNote(
    note: Readonly<LoopNote<Sound>>,
    change: Partial<NotePlace>
  ): boolean {
    return this.changeNotes([{ note, change }]) > 0
  }

  /**
  Change several notes of `editableNotes` at once, each in its own way. One
  `undoNote` puts them all back. Returns how many changed.
  */
  changeNotes(changes: ReadonlyArray<NoteChange<Sound>>): number {
    if (!this.hasLoop) {
      return 0
    }

    const edits: Array<Extract<NoteEdit<Sound>, { edited: unknown }>> = []
    for (const { note, change } of changes) {
      const edited = this.ownNote(note)
      if (edited === undefined) {
        continue
      }

      const { midi, tick, length, velocity } = edited
      const from: NotePlace = { midi, tick, length, velocity }
      const to = { ...from, ...change }
      to.tick = wrap(Math.round(to.tick), this.loopTicks)
      to.length = Math.min(this.loopTicks, Math.max(1, Math.round(to.length)))
      to.velocity = Math.min(127, Math.max(1, Math.round(to.velocity)))
      if (
        to.midi !== midi ||
        to.tick !== tick ||
        to.length !== length ||
        to.velocity !== velocity
      ) {
        edits.push({ edited, from, to })
      }
    }

    if (edits.length === 0) {
      return 0
    }

    this.endBringingBack()
    this.placeNotes(edits, 'to')
    this.history.add({ edits })
    return edits.length
  }

  /**
  Take a note of `editableNotes` out of the loop, wherever it is. `undoNote`
  brings it back.
  */
  removeNote(note: Readonly<LoopNote<Sound>>): boolean {
    return this.removeNotes([note]) > 0
  }

  /**
  Take several notes of `editableNotes` out of the loop. One `undoNote` brings
  them all back. Returns how many went.
  */
  removeNotes(notes: ReadonlyArray<Readonly<LoopNote<Sound>>>): number {
    const edits: Array<NoteEdit<Sound>> = []
    for (const note of notes) {
      const removed = this.ownNote(note)
      const layer = removed && this.layerOf(removed)
      if (removed === undefined || layer === undefined) {
        continue
      }

      if (edits.length === 0) {
        this.endBringingBack()
      }

      edits.push({ removed, layer, ...this.takeOut(removed, layer) })
    }

    if (edits.length > 0) {
      this.history.add({ edits })
      this.edited()
    }

    return edits.length
  }

  /**
  Put copies of some notes of `editableNotes` in the loop, `later` ticks after
  them and on the same layers. Notes past the loop's end go round to its start.
  One `undoNote` takes them all out. Returns the copies.
  */
  copyNotes(
    notes: ReadonlyArray<Readonly<LoopNote<Sound>>>,
    later: number
  ): ReadonlyArray<Readonly<LoopNote<Sound>>> {
    if (!this.hasLoop) {
      return []
    }

    const edits: Array<Extract<NoteEdit<Sound>, { added: unknown }>> = []
    for (const note of notes) {
      const own = this.ownNote(note)
      const layer = own && this.layerOf(own)
      if (own === undefined || layer === undefined) {
        continue
      }

      const added = {
        ...own,
        tick: wrap(Math.round(own.tick + later), this.loopTicks),
        // It was never heard, so it plays from the next time it comes round.
        cycle: -1,
      }
      edits.push({ added, layer })
    }

    if (edits.length === 0) {
      return []
    }

    this.endBringingBack()
    for (const { added, layer } of edits) {
      layer.notes.push(added)
    }

    this.history.add({ edits })
    this.edited()
    return edits.map(({ added }) => added)
  }

  private ownNote(
    note: Readonly<LoopNote<Sound>>
  ): LoopNote<Sound> | undefined {
    return this.allLayers
      .flatMap((layer) => layer.notes)
      .find((each) => each === note)
  }

  /**
  Notes came or went by an edit: schedule what is left again.
  */
  private edited(): void {
    this.reschedule()
    this.changed()
  }

  /**
  Put a doubling's copies in. A pass is twice as long from here on, so each
  note's pass is counted again: one just recorded still waits its turn, and
  its copy is the next time round.
  */
  private lengthen({ copies }: LoopDouble<Sound>): void {
    for (const { layer, notes } of copies) {
      for (const note of notes) {
        const original = layer.notes[notes.indexOf(note)]
        note.cycle = Math.floor(((original?.cycle ?? -1) - 1) / 2)
      }
    }

    for (const layer of this.allLayers) {
      for (const note of layer.notes) {
        note.cycle = Math.floor(note.cycle / 2)
      }
    }

    for (const { layer, notes } of copies) {
      layer.notes.push(...notes)
    }

    this.changeLength(this.loopTicks * 2)
  }

  /**
  Take a doubling's copies out. What was played over the second half since, and
  is too old to take back, moves to the same place in the first.
  */
  private shorten({ copies }: LoopDouble<Sound>): number {
    const gone = new Set(copies.flatMap(({ notes }) => notes))
    this.takenBack.push({ kind: 'snap' })
    this.changeLength(this.loopTicks / 2)
    for (const layer of this.allLayers) {
      layer.notes = layer.notes.filter((note) => !gone.has(note))
      for (const note of layer.notes) {
        note.cycle *= 2
        this.fitToLoop(note)
      }
    }

    return this.bars
  }

  /**
  The loop goes on right where it is: both lengths sound the same there.
  */
  private changeLength(ticks: number): void {
    this.loopTicks = ticks
    this.lastCycle = this.cycleAt(this.heard)
    this.changed()
  }

  private takeOut(
    note: LoopNote<Sound>,
    layer: Layer<Sound>
  ): { index: number; at: number | undefined } {
    const index = layer.notes.indexOf(note)
    layer.notes.splice(index, 1)
    let at: number | undefined
    if (layer.notes.length === 0 && layer !== this.recording) {
      at = this.layers.indexOf(layer)
      this.layers.splice(at, 1)
    }

    this.engine.silenceLoopNote(note.midi, note.sound)
    return { index, at }
  }

  private putIn(
    note: LoopNote<Sound>,
    layer: Layer<Sound>,
    { index, at = 0 }: { index: number; at?: number | undefined }
  ): void {
    if (!this.hasLayer(layer)) {
      this.layers.splice(Math.min(at, this.layers.length), 0, layer)
    }

    layer.notes.splice(Math.min(index, layer.notes.length), 0, note)
  }

  private takeBackEdit({ edits }: LoopEdit<Sound>): NoteUndo<Sound> {
    this.takenBack.push({ kind: 'snap' })
    const first = edits[0]!
    const count = several(edits.length)
    if ('edited' in first) {
      this.placeNotes(edits, 'from')
      return { result: 'unedited', note: { ...first.edited }, ...count }
    }

    // The other way round, so each goes back to the place it had.
    for (const edit of edits.toReversed()) {
      if ('removed' in edit) {
        this.putIn(edit.removed, edit.layer, edit)
      } else if ('added' in edit && edit.layer.notes.includes(edit.added)) {
        this.takeOut(edit.added, edit.layer)
      }
    }

    this.edited()
    return 'removed' in first
      ? { result: 'unremoved', note: { ...first.removed }, ...count }
      : { result: 'undone', note: { ...first.added }, ...count }
  }

  private doEditAgain({ edits }: LoopEdit<Sound>): BringBack<Sound> {
    const first = edits[0]!
    const count = several(edits.length)
    if ('edited' in first) {
      this.placeNotes(edits, 'to')
      return { result: 'edited', note: { ...first.edited }, ...count }
    }

    for (const edit of edits) {
      if ('removed' in edit) {
        this.takeOut(edit.removed, edit.layer)
      } else if ('added' in edit) {
        this.putIn(edit.added, edit.layer, { index: Infinity, at: Infinity })
      }
    }

    this.edited()
    return 'removed' in first
      ? { result: 'removed', note: { ...first.removed }, ...count }
      : { result: 'note', note: { ...first.added }, ...count }
  }

  private placeNotes(
    edits: ReadonlyArray<NoteEdit<Sound>>,
    where: 'from' | 'to'
  ): void {
    const moves: Array<SnapMove<LoopNote<Sound>>> = []
    for (const edit of edits) {
      if (!('edited' in edit) || this.layerOf(edit.edited) === undefined) {
        continue
      }

      const note = edit.edited
      const place = edit[where]
      if (note.midi !== place.midi) {
        this.engine.silenceLoopNote(note.midi, note.sound)
      }

      note.midi = place.midi
      note.length = place.length
      note.velocity = place.velocity
      moves.push({ note, from: note.tick, to: place.tick })
    }

    this.moveNotes(moves, 'to')
  }

  /**
  Play or stop. With no loop yet, playing starts the count-in. Stopping the
  first take keeps it, closed to whole bars the way Enter closes it, if any
  notes were played.
  */
  playStop(heard = this.heard): void {
    if (this.running) {
      this.stopKeepingTake(heard)
    } else {
      this.play()
    }
  }

  /**
  Stop the way the play/stop key does: a first take with notes in it is
  kept, closed to whole bars, where `stop` would throw it away.
  */
  stopKeepingTake(heard = this.heard): void {
    if (
      this.state === 'first' &&
      this.recording !== undefined &&
      this.recording.notes.length > 0
    ) {
      this.closeFirstLoop(heard)
    }

    this.stop(heard)
  }

  /**
  Start the loop from the top (or the count-in, with no loop yet).
  */
  play(): void {
    if (!this.hasLoop) {
      this.arm()
      return
    }

    this.restart()
    this.playEveryNote()
    this.state = 'playing'
    this.changed()
  }

  stop(heard = this.heard): void {
    this.finishHeld(heard)
    this.closeRecording()
    if (this.state === 'first') {
      // A first loop that never closed has no length; start over.
      this.layers = []
      this.forgetTakenBack()
    }

    this.state = 'stopped'
    if (this.queued !== undefined) {
      this.changeLoop(this.queued)
    }

    this.engine.silenceLoop()
    this.changed()
  }

  /**
  Wait for the first note, with the click counting.
  */
  arm(): void {
    this.restart()
    this.state = 'armed'
    this.changed()
  }

  /**
  The record key: count in, close the first loop, or start and stop
  overdubbing.
  */
  record(heard = this.heard): void {
    switch (this.state) {
      case 'stopped': {
        if (this.hasLoop) {
          this.play()
          this.state = 'overdub'
          this.changed()
        } else {
          this.arm()
        }

        break
      }

      case 'armed': {
        this.stop(heard)
        break
      }

      case 'first': {
        this.closeFirstLoop(heard)
        break
      }

      case 'playing': {
        this.state = 'overdub'
        this.changed()
        break
      }

      case 'overdub': {
        this.finishHeld(heard, { ringingToo: false })
        this.closeRecording()
        this.state = 'playing'
        this.changed()
        break
      }
    }
  }

  /**
  A loop button: end what is being recorded and go on playing the loop,
  where the record key would go on overdubbing. Stopped, it plays the loop.
  With no loop to play, it does nothing. Returns whether the loop plays now.
  */
  closeTake(heard = this.heard): boolean {
    if (this.state === 'first') {
      this.record(heard)
    }

    if (this.state === 'overdub') {
      this.record(heard)
    } else if (this.state === 'stopped' && this.hasLoop) {
      this.play()
    }

    return this.state === 'playing'
  }

  /**
  Every note the loop plays, one pass's worth: each layer, the one being
  recorded, and notes still held, with the length they've had so far.
  */
  notes(frame = this.heard): Array<LoopNote<Sound>> {
    return this.drawnNotes(frame).map(({ newest, ...note }) => note)
  }

  /**
  The MIDI notes the loop sounds at a frame, for `followJam`'s `sounding`:
  none while it is stopped or muted. A note just recorded isn't among them
  until it plays back.
  */
  soundingNotes(frame = this.heard): number[] {
    if (
      this.muted ||
      this.loopTicks === 0 ||
      (this.state !== 'playing' && this.state !== 'overdub')
    ) {
      return []
    }

    const at = this.tickAt(frame)
    const pass = Math.floor(at / this.loopTicks)
    return this.notes(frame)
      .filter(
        ({ tick, length, cycle }) =>
          cycle < pass && wrap(at - tick, this.loopTicks) < length
      )
      .map(({ midi }) => midi)
  }

  /**
  Like `notes`, and says which notes are in the newest layer: the one Delete
  would take back. For drawing the loop.
  */
  drawnNotes(frame = this.heard): Array<LoopNote<Sound> & { newest: boolean }> {
    const held = new Map(
      [...this.held].map((handle) => [handle.note, handle.startTick])
    )
    const newestLayer =
      this.recording && this.recording.notes.length > 0
        ? this.recording
        : this.layers.at(-1)
    return [...this.layers, ...(this.recording ? [this.recording] : [])]
      .flatMap((layer) =>
        layer.notes.map((note) => ({ note, newest: layer === newestLayer }))
      )
      .map(({ note, newest }) => {
        const start = held.get(note)
        return start === undefined
          ? { ...note, newest }
          : {
              ...note,
              newest,
              length: Math.max(MIN_LENGTH, this.tickAt(frame) - start),
            }
      })
  }

  /**
  A note starts, as hard as `velocity`, on `sound`, which a recorded note
  keeps. Returns a handle to pass to `noteEnd` when it stops sounding. A note
  that isn't recorded is only remembered, for `capture`.
  */
  noteStart(
    midi: number,
    velocity = PLAIN_VELOCITY,
    heard = this.heard,
    sound?: Sound
  ): HeldNote<Sound> {
    if (this.state === 'armed') {
      // The first note starts the loop. Played close to a click, the loop
      // starts on that click so the count-in and the loop agree; played
      // anywhere else, it starts right on the note. In time with other
      // apps, it starts on the grid's nearest bar, so its bars are the
      // grid's.
      if (this.grid) {
        this.anchor = this.grid.nearest(heard, 'bar')
        this.reschedule()
      } else {
        const tick = this.tickAt(heard)
        const beat = Math.round(tick / PPQ) * PPQ
        this.anchor =
          Math.abs(tick - beat) <= PPQ / 4 ? this.frameAt(beat) : heard
      }

      this.state = 'first'
      this.heardNotes.clear()
      this.changed()
    }

    if (!this.recordingNow) {
      return this.remember(
        {
          midi,
          tick: 0,
          length: 0,
          velocity,
          ...(sound !== undefined && { sound }),
          cycle: -1,
        },
        heard
      )
    }

    this.followPass(heard)
    const raw = this.tickAt(heard)
    let tick = this.snap(raw)
    let cycle = 0
    if (this.hasLoop) {
      const placed = placeInLoop(tick, this.loopTicks)
      cycle = placed.pass
      tick = placed.position
    }

    // A note snapped back onto a tick this pass has already played would
    // be heard twice; one snapped ahead hasn't played yet. Either way it
    // waits for the next pass.
    if (this.hasLoop) {
      cycle = Math.max(cycle, this.cycleAt(heard))
    }

    const note: LoopNote<Sound> = {
      midi,
      tick,
      length: 0,
      velocity,
      ...(sound !== undefined && { sound }),
      cycle,
    }
    this.recording ??= { notes: [] }
    this.recording.notes.push(note)
    // What was taken back can't come back once something new is recorded.
    this.endBringingBack()
    this.cleared = undefined
    this.history.add(note)
    const handle = { note, startTick: raw }
    this.held.add(handle)
    this.changed()
    return handle
  }

  /**
  A note has stopped sounding.
  */
  noteEnd(handle: HeldNote<Sound> | undefined, heard = this.heard): void {
    if (!handle) {
      return
    }

    const remembered = this.heardNotes.get(handle)
    if (remembered !== undefined) {
      remembered.off = heard
      if (remembered.ticks !== undefined) {
        remembered.ticks.off = this.tickAt(heard)
      }

      return
    }

    if (!this.held.delete(handle)) {
      return
    }

    const length = Math.max(
      1,
      Math.round(this.tickAt(heard) - handle.startTick)
    )
    handle.note.length = this.hasLoop
      ? Math.min(length, this.loopTicks)
      : length
    // The note's length is part of the loop that's kept.
    this.changed()
  }

  /**
  Make what was just played the loop, or a layer of it, as if it had been
  recorded. Played over the loop, the last pass's worth becomes a layer.
  Played with no loop, everything since the last long silence becomes one: at
  the grid's tempo and on its bars when apps play together, and otherwise at
  the tempo it seems to have been played at. It takes the snap grid that is
  on.
  */
  capture(heard = this.heard): Capture {
    if (this.recordingNow) {
      return { result: 'recording' }
    }

    const all = Array.from(this.heardNotes, ([, each]) => each)
    all.sort((a, b) => a.on - b.on)
    const last = all.at(-1)
    if (last === undefined) {
      return { result: 'nothing' }
    }

    if (last.ticks !== undefined) {
      return this.captureLayer(all, last.ticks.on, heard)
    }

    if (this.hasLoop) {
      return { result: 'stopped' }
    }

    return this.captureLoop(all, heard)
  }

  /**
  How many loops there are to pick from.
  */
  get loopCount(): number {
    return this.slots.length
  }

  /**
  Which loop is there now, from 0.
  */
  get loopIndex(): number {
    return this.loopIndexValue
  }

  /**
  The loop picked that starts on the next bar, while it waits.
  */
  get nextLoop(): number | undefined {
    return this.queued
  }

  /**
  Whether the loop at `index` has no notes.
  */
  isEmptyLoop(index: number): boolean {
    return (
      (index === this.loopIndexValue
        ? this.layerCount
        : (this.slots[index]?.layers.length ?? 0)) === 0
    )
  }

  /**
  Go to another loop, with layers and an undo history of its own. The tempo,
  the snap grid and the click are the same for all. While the loop plays, the
  other starts on the next bar, from its top; an empty one stops there. What
  is being recorded is closed first. Picking the loop there is now calls off
  one that waits.
  */
  pickLoop(index: number, heard = this.heard): PickLoop {
    const { loopCount } = this
    const to = wrap(index, loopCount)
    if (this.recordingNow) {
      this.closeTake(heard)
    }

    if (to === this.loopIndexValue) {
      this.queued = undefined
      this.changed()
      return 'now'
    }

    if (this.state === 'playing') {
      this.queued = to
      this.changed()
      return 'next-bar'
    }

    this.queued = to
    this.stop(heard)
    return 'now'
  }

  /**
  Copy the loop to the place right after it and go on with the copy, playing
  or not, right where it is, or into the loop at `to`. The one it was copied
  from stays as it is, one place back. Loops in the way move over into the
  nearest empty place. Returns the copy's place, or undefined with nothing to copy
  or no empty loop: a loop with notes is never written over.
  */
  copyLoop({
    to: wanted,
    heard = this.heard,
  }: { to?: number; heard?: number } = {}): number | undefined {
    const { loopCount, loopIndex } = this
    const places =
      wanted === undefined
        ? Array.from({ length: loopCount - 1 }, (_, step) =>
            wrap(loopIndex + 1 + step, loopCount)
          )
        : [wanted]
    const empty = places.find(
      (index) => index < loopCount && this.isEmptyLoop(index)
    )
    if (empty === undefined || this.layerCount === 0) {
      return undefined
    }

    if (this.recordingNow) {
      this.closeTake(heard)
    }

    this.queued = undefined
    const { loopTicks, beatsPerBar } = this
    const copied = this.layers.map((layer) => ({
      notes: layer.notes.map((note) => ({ ...note })),
    }))
    this.slots[loopIndex] = this.asSlot()
    let to = empty
    if (wanted === undefined) {
      // Take the empty place out and put one in after this loop.
      const slots = Array.from({ length: loopCount }, (_, at) => this.slots[at])
      slots.splice(empty, 1)
      to = empty > loopIndex ? loopIndex + 1 : loopIndex
      slots.splice(to, 0, undefined)
      this.slots.splice(0, loopCount, ...slots)
    }

    this.slots[to] = undefined
    this.loopIndexValue = to
    this.takeSlot({
      ...this.slotOf(copied),
      loopTicks,
      beatsPerBar,
    })
    this.changed()
    return to
  }

  /**
  The loop to keep between sessions: every layer, the one being recorded,
  and notes still held, with the length they've had so far, and its beats
  to a bar. Nothing until the first loop is closed and has notes.
  */
  kept(frame = this.heard): KeptLoop<Sound> | undefined {
    if (!this.hasLoop) {
      return undefined
    }

    const held = new Map(
      [...this.held].map((handle) => [handle.note, handle.startTick])
    )
    const layers = [...this.layers, ...(this.recording ? [this.recording] : [])]
      .map((layer) =>
        layer.notes.map(({ midi, tick, length, velocity, sound }, index) => {
          const start = held.get(layer.notes[index]!)
          const sounded =
            start === undefined
              ? length
              : Math.round(Math.max(MIN_LENGTH, this.tickAt(frame) - start))
          return {
            midi,
            tick,
            length: Math.min(this.loopTicks, Math.max(1, sounded)),
            velocity,
            ...(sound !== undefined && { sound }),
          }
        })
      )
      .filter((layer) => layer.length > 0)
    if (layers.length === 0) {
      return undefined
    }

    return {
      tempo: clampTempo(this.tempo),
      quantize: this.quantize,
      click: this.metronome,
      beatsPerBar: this.beatsPerBar,
      loopTicks: this.loopTicks,
      layers,
    }
  }

  /**
  Every loop, to keep between sessions: the one there is now as `kept` gives
  it, with the others in `others`. When this one is empty, the first that
  isn't takes its place. Nothing while all are empty.
  */
  keptLoops(frame = this.heard): KeptLoop<Sound> | undefined {
    const others: Array<KeptSlot<Sound>> = []
    for (const [slot, loop] of this.slots.entries()) {
      if (
        loop !== undefined &&
        slot !== this.loopIndexValue &&
        loop.layers.length > 0
      ) {
        others.push({
          slot,
          beatsPerBar: loop.beatsPerBar,
          loopTicks: loop.loopTicks,
          layers: loop.layers.map(({ notes }) =>
            notes.map(({ cycle, ...note }) => ({
              ...note,
              length: Math.min(loop.loopTicks, Math.max(1, note.length)),
            }))
          ),
        })
      }
    }

    const own = this.kept(frame)
    if (own !== undefined) {
      return {
        ...own,
        ...((others.length > 0 || this.loopIndexValue > 0) && {
          slot: this.loopIndexValue,
          others,
        }),
      }
    }

    const first = others.shift()
    return (
      first && {
        tempo: clampTempo(this.tempo),
        quantize: this.quantize,
        click: this.metronome,
        ...first,
        others,
      }
    )
  }

  /**
  Open a kept loop in place of this one, and those kept with it in place of
  the others, stopped, with its tempo, grid,
  click and beats to a bar (4 for a loop kept without). Its notes can be
  taken back newest first, as if just recorded. With `keepTempo`, as when
  following another app's tempo, the loop plays at the tempo there is now.
  */
  open(loop: KeptLoop<Sound>, { keepTempo = false } = {}): void {
    this.held.clear()
    this.heardNotes.clear()
    this.queued = undefined
    this.recording = undefined
    this.stop()
    const { loopCount } = this
    this.slots = Array.from({ length: loopCount })
    const { slot = 0, others = [] } = loop
    this.loopIndexValue = slot < loopCount ? slot : 0
    for (const other of others) {
      if (other.slot < loopCount && other.slot !== this.loopIndexValue) {
        this.slots[other.slot] = this.openSlot(other)
      }
    }

    this.takeSlot(this.openSlot(loop))

    this.quantize = loop.quantize
    this.metronome = loop.click
    if (keepTempo || loop.tempo === this.tempo) {
      this.changed()
    } else {
      this.setTempo(loop.tempo)
    }
  }

  /**
  Open a kept loop and those kept with it, each in its own place, but start
  on an empty one, with the tempo, the grid and the click there are: for
  starting fresh without losing them. Returns whether there was an empty one
  left. Without, nothing is opened.
  */
  openBeside(loop: KeptLoop<Sound>): boolean {
    const { slot = 0, others = [], ...last } = loop
    const taken = new Set([slot, ...others.map((other) => other.slot)])
    const empty = this.slots.findIndex((_, index) => !taken.has(index))
    if (empty === -1) {
      return false
    }

    this.open(
      {
        tempo: last.tempo,
        quantize: this.quantize,
        click: this.metronome,
        beatsPerBar: this.startBeatsPerBar,
        loopTicks: 0,
        layers: [],
        slot: empty,
        others: [...others, { ...last, slot }],
      },
      { keepTempo: true }
    )
    return true
  }

  /**
  Take away the newest recorded note, wherever it is in the loop. Only the
  newest `undoNotes` notes can be taken back this way; older ones go with
  their layer.
  */
  undoNote(): NoteUndo<Sound> {
    if (this.layerCount === 0) {
      // The last note may have been taken out by itself.
      const removed = this.history.takeBack({
        matches: (each) => isEdit(each) && this.isKept(each),
      })
      if (removed && isEdit(removed)) {
        return this.takeBackEdit(removed)
      }

      return this.cleared ? this.unclear(this.cleared) : { result: 'nothing' }
    }

    // Notes on a layer taken back stay in the history, as the layer can
    // come back with them.
    const item = this.history.takeBack({
      matches: (each) => this.isKept(each),
    })
    if (item && isSnap(item)) {
      const moved = this.moveNotes(item.moves, 'from')
      this.takenBack.push({ kind: 'snap' })
      return { result: 'unsnapped', moved }
    }

    if (item && isEdit(item)) {
      return this.takeBackEdit(item)
    }

    if (item && isDouble(item)) {
      return { result: 'undoubled', bars: this.shorten(item) }
    }

    const note = item
    const layer = note && this.layerOf(note)
    if (!note || !layer) {
      return { result: 'used-up' }
    }

    const index = layer.notes.indexOf(note)
    layer.notes.splice(index, 1)
    this.dropHeld([note])
    let at: number | undefined
    if (layer.notes.length === 0 && layer !== this.recording) {
      at = this.layers.indexOf(layer)
      this.layers.splice(at, 1)
    }

    this.takenBack.push({
      kind: 'note',
      layer,
      recording: layer === this.recording,
      at,
      index,
    })

    // Only this pitch stops; the rest of the loop plays on.
    this.engine.silenceLoopNote(note.midi, note.sound)
    this.changed()
    return { result: 'undone', note: { ...note } }
  }

  /**
  Take away the newest layer, or the one being recorded if it has notes.
  */
  undoLayer(): boolean {
    let layer: Layer<Sound>
    const recording =
      this.recording !== undefined && this.recording.notes.length > 0
    if (recording) {
      layer = this.recording!
      this.recording = undefined
    } else if (this.layers.length > 0) {
      layer = this.layers.pop()!
    } else {
      return false
    }

    this.dropHeld(layer.notes)
    // Its notes stay in the history, to be taken back one at a time again
    // if the layer is brought back.
    this.takenBack.push({
      kind: 'layer',
      layer,
      recording,
      at: recording ? undefined : this.layers.length,
      index: 0,
    })
    this.engine.silenceLoop()
    this.reschedule()
    this.changed()
    return true
  }

  /**
  Bring back the note or layer taken back last, where it was. Each time
  brings back one more, newest first, until a new note is recorded.
  */
  bringBack(): BringBack<Sound> {
    const taken = this.takenBack.pop()
    if (!taken) {
      return { result: 'nothing' }
    }

    if (taken.kind === 'clear') {
      this.clear()
      return { result: 'cleared' }
    }

    if (taken.kind === 'snap') {
      const snap = this.history.bringBack()
      if (snap && isEdit(snap)) {
        return this.doEditAgain(snap)
      }

      if (snap && isDouble(snap)) {
        this.lengthen(snap)
        return { result: 'doubled', bars: this.bars }
      }

      return snap && isSnap(snap)
        ? { result: 'snapped', moved: this.moveNotes(snap.moves, 'to') }
        : { result: 'nothing' }
    }

    const { kind, layer } = taken
    if (kind === 'layer') {
      for (const note of layer.notes) {
        this.fitToLoop(note)
      }

      this.restoreLayer(taken)
      this.changed()
      return { result: 'layer' }
    }

    const note = this.history.bringBack()
    if (!note || isSnap(note) || isEdit(note) || isDouble(note)) {
      return { result: 'nothing' }
    }

    this.fitToLoop(note)
    if (!this.hasLayer(layer)) {
      this.restoreLayer(taken)
    }

    layer.notes.splice(Math.min(taken.index, layer.notes.length), 0, note)
    this.changed()
    return { result: 'note', note: { ...note } }
  }

  /**
  How many notes and layers can be brought back.
  */
  get canBringBack(): number {
    return this.takenBack.length
  }

  /**
  A loop cleared can come back: `undoNote` (Backspace) brings it back,
  stopped, until something new is recorded or another loop opened.
  Apps that keep the loop in a file should wait to write it empty until
  this is false, or the app quits.
  */
  get canTakeBackClear(): boolean {
    return this.cleared !== undefined && this.layerCount === 0
  }

  /**
  Forget the loop: every layer and its length. A new loop has the beats to
  a bar the start had. A closed loop can come back
  with `undoNote` (Backspace) until something new is recorded, and
  `bringBack` (Ctrl+Y) clears it again. Returns whether it can come back;
  a first take not yet closed can't.
  */
  clear(): boolean {
    this.held.clear()
    this.heardNotes.clear()
    this.queued = undefined
    let kept: ClearedLoop<Sound> | undefined
    if (this.hasLoop) {
      const layers = [...this.layers]
      if (this.recording !== undefined && this.recording.notes.length > 0) {
        layers.push(this.recording)
      }

      if (layers.length > 0) {
        kept = {
          layers,
          loopTicks: this.loopTicks,
          beatsPerBar: this.beatsPerBar,
          history: this.history,
          takenBack: this.takenBack,
        }
      }
    }

    this.takenBack = []
    this.history = new UndoHistory(this.history.budget)
    this.recording = undefined
    this.stop()
    this.layers = []
    this.loopTicks = 0
    this.beatsPerBar = this.startBeatsPerBar
    this.cleared = kept ?? this.cleared
    this.changed()
    return kept !== undefined
  }

  /**
  Put back the loop last cleared, stopped, with the notes it could take
  back. Bringing back clears it again.
  */
  private unclear(cleared: ClearedLoop<Sound>): NoteUndo<Sound> {
    this.cleared = undefined
    this.held.clear()
    this.recording = undefined
    this.stop()
    this.layers = cleared.layers
    this.loopTicks = cleared.loopTicks
    this.beatsPerBar = cleared.beatsPerBar
    this.history = cleared.history
    this.takenBack = [...cleared.takenBack, { kind: 'clear' }]
    let notes = 0
    for (const layer of this.layers) {
      for (const note of layer.notes) {
        note.cycle = -1
        notes++
      }
    }

    this.changed()
    return { result: 'uncleared', notes }
  }

  /**
  Pass numbers start again, so everything recorded plays at once.
  */
  private playEveryNote(): void {
    for (const layer of this.layers) {
      for (const note of layer.notes) {
        note.cycle = -1
      }
    }
  }

  /**
  The loop there is now, to put away. Nothing is being recorded.
  */
  private asSlot(): LoopSlot<Sound> {
    const { layers, loopTicks, beatsPerBar, history, takenBack, cleared } = this
    return { layers, loopTicks, beatsPerBar, history, takenBack, cleared }
  }

  private takeSlot(slot: LoopSlot<Sound>): void {
    this.layers = slot.layers
    this.loopTicks = slot.loopTicks
    this.beatsPerBar = slot.beatsPerBar
    this.history = slot.history
    this.takenBack = slot.takenBack
    this.cleared = slot.cleared
  }

  /**
  A loop of `layers`, whose notes can be taken back newest first, as if just
  recorded.
  */
  private slotOf(layers: Array<Layer<Sound>>): LoopSlot<Sound> {
    const history = new UndoHistory<HistoryItem<Sound>>(this.history.budget)
    for (const layer of layers) {
      for (const note of layer.notes.toSorted((a, b) => a.tick - b.tick)) {
        history.add(note)
      }
    }

    return {
      layers,
      loopTicks: 0,
      beatsPerBar: this.startBeatsPerBar,
      history,
      takenBack: [],
      cleared: undefined,
    }
  }

  private openSlot({
    layers,
    loopTicks,
    beatsPerBar = BEATS_PER_BAR,
  }: Pick<
    KeptSlot<Sound>,
    'layers' | 'loopTicks' | 'beatsPerBar'
  >): LoopSlot<Sound> {
    return {
      ...this.slotOf(
        layers.map((layer) => ({
          notes: layer.map((note) => ({ ...note, cycle: -1 })),
        }))
      ),
      loopTicks,
      beatsPerBar,
    }
  }

  /**
  Put the loop at `index` in place of this one. Nothing is being recorded.
  */
  private changeLoop(index: number): void {
    this.queued = undefined
    this.heardNotes.clear()
    this.slots[this.loopIndexValue] = this.asSlot()
    const slot = this.slots[index]
    this.slots[index] = undefined
    this.loopIndexValue = index
    this.takeSlot(slot ?? this.slotOf([]))
    this.playEveryNote()
  }

  /**
  The bar line at `frame` is where the loop picked takes over. An overdub
  goes on in it.
  */
  private changeLoopAt(index: number, frame: number): void {
    this.finishHeld(this.heard)
    this.closeRecording()
    this.changeLoop(index)
    this.anchor = frame
    this.fromTop = false
    this.lastCycle = 0
    this.scheduledTo = frame
    this.scheduledTick = this.grid ? 0 : undefined
    this.alignedTick = 0
    if (!this.hasLoop) {
      this.state = 'stopped'
    }

    this.changed()
  }

  private remember(note: LoopNote<Sound>, heard: number): HeldNote<Sound> {
    const handle = { note, startTick: this.tickAt(heard) }
    this.heardNotes.set(handle, {
      note,
      on: heard,
      ...(this.state === 'playing' && { ticks: { on: handle.startTick } }),
    })
    if (this.heardNotes.size > MOST_HEARD) {
      const [oldest] = this.heardNotes.keys()
      this.heardNotes.delete(oldest!)
    }

    return handle
  }

  private captureLayer(
    all: ReadonlyArray<Heard<Sound>>,
    last: number,
    heard: number
  ): Capture {
    const notes = all.flatMap(({ note, ticks }) =>
      ticks !== undefined && ticks.on > last - this.loopTicks
        ? [
            this.captured(
              note,
              ticks.on,
              (ticks.off ?? this.tickAt(heard)) - ticks.on
            ),
          ]
        : []
    )
    this.addLayer(notes)
    this.changed()
    return { result: 'layer', notes: notes.length }
  }

  private captureLoop(
    all: ReadonlyArray<Heard<Sound>>,
    heard: number
  ): Capture {
    const { sampleRate } = this.engine
    const last = all.at(-1)!.on
    let phrase: Array<Heard<Sound>> = []
    let end = -Infinity
    for (const each of all) {
      if (each.on - end > PHRASE_GAP * sampleRate) {
        phrase = []
      }

      if (each.on >= last - LONGEST_PHRASE * sampleRate) {
        phrase.push(each)
      }

      end = Math.max(end, each.off ?? heard)
    }

    const first = phrase[0]!.on
    const tempo = this.grid
      ? this.tempo
      : findTempo(
          phrase.map(({ on }) => on / sampleRate),
          this.tempo
        )
    const start = this.grid ? this.grid.nearest(first, 'bar') : first
    const tickOf = (frame: number) =>
      ((frame - start) * tempo * PPQ) / (sampleRate * 60)
    // A last note on the bar line is the first of the next pass, not of
    // another bar, unless it is held well into that.
    const bars = Math.max(
      1,
      Math.ceil((tickOf(last) - PPQ / 2) / this.barTicks),
      Math.round(tickOf(end) / this.barTicks)
    )
    this.loopTicks = bars * this.barTicks
    if (!this.grid && Math.round(tempo) !== this.tempo) {
      this.setTempo(tempo)
    }

    this.addLayer(
      phrase.map(({ note, on, off = heard }) =>
        this.captured(note, tickOf(on), tickOf(off) - tickOf(on))
      )
    )
    this.play()
    return {
      result: 'loop',
      notes: phrase.length,
      bars,
      tempo: Math.round(this.tempo),
    }
  }

  private captured(
    note: LoopNote<Sound>,
    tick: number,
    length: number
  ): LoopNote<Sound> {
    return {
      ...note,
      tick: placeInLoop(this.snap(tick), this.loopTicks).position,
      length: Math.min(
        this.loopTicks,
        Math.max(MIN_LENGTH, Math.round(length))
      ),
    }
  }

  private addLayer(notes: Array<LoopNote<Sound>>): void {
    this.heardNotes.clear()
    this.endBringingBack()
    this.cleared = undefined
    this.layers.push({ notes })
    for (const note of notes) {
      this.history.add(note)
    }
  }

  private restart(): void {
    this.fromTop = true
    this.heardNotes.clear()
    // In time with other apps, bar 1 waits for the grid's next bar.
    this.anchor = this.grid
      ? this.grid.barAfter(this.engine.frame, GRID_START_LEAD)
      : this.engine.frame + Math.round(this.engine.sampleRate * 0.01)
    this.lastCycle = 0
    this.engine.silenceLoop()
    this.reschedule()
  }

  private cycleAt(frame: number): number {
    return this.hasLoop
      ? placeInLoop(this.tickAt(frame), this.loopTicks).pass
      : 0
  }

  private closeFirstLoop(heard: number): void {
    const end = this.tickAt(heard)
    const loop = this.closingBars(heard) * this.barTicks
    this.finishHeld(heard, { ringingToo: false })
    this.loopTicks = loop
    for (const note of this.recording?.notes ?? []) {
      // Fold notes played before the start or past the end into the loop.
      const placed = placeInLoop(note.tick, loop)
      note.cycle = placed.pass
      note.tick = placed.position
      note.length = Math.min(note.length, loop)
    }

    this.catchUp(end)
    this.closeRecording()
    // Keep recording on top: each pass becomes its own layer.
    this.state = 'overdub'
    this.lastCycle = this.cycleAt(heard)
    this.changed()
  }

  /**
  Overdubbing, each pass becomes its own layer once the next one is heard.
  It goes by what is heard, not what is being mixed, as the notes do: a
  note played in a pass's last moment, with the next pass already mixed,
  belongs to the pass the player heard, and Delete takes it back with it.
  */
  private followPass(heard: number): void {
    const cycle = this.cycleAt(heard)
    if (!this.hasLoop || cycle <= this.lastCycle) {
      return
    }

    if (this.state === 'overdub') {
      // A new pass: what was just recorded becomes its own layer.
      this.closeRecording()
    }

    this.lastCycle = cycle
  }

  /**
  Enter pressed a moment late means the second pass has already begun, and
  notes due just before Enter went by before there was a loop to play them:
  often the loop's very first note. Play those now, a little late, rather
  than leave a gap, unless something was played live in that moment.

  Enter pressed a moment early, as heard, can still come after the bar line
  was mixed: the sound is behind the mix by the output's latency. Notes due
  from the heard end up to where the mix is were never scheduled either, so
  they start now, which is about when the player hears the bar line.
  */
  private catchUp(end: number): void {
    if (this.muted) {
      return
    }

    const loop = this.loopTicks
    const from = end - CATCH_UP_TICKS
    const mixed = this.scheduledTick ?? this.tickAt(this.engine.frame)
    const notes = this.recording?.notes ?? []
    const playedLive = notes.some(
      (note) => note.cycle * loop + note.tick >= from
    )
    for (const note of notes) {
      const due = (note.cycle + 1) * loop + note.tick
      const missed = !playedLive && due >= from && due < end
      const unheard = due >= end && due < mixed
      if (!missed && !unheard) {
        continue
      }

      const length = note.length > 0 ? note.length : loop
      const off = this.frameAt(due + Math.max(length, MIN_LENGTH))
      scheduleLoopNote(this.engine, {
        midi: note.midi,
        on: this.engine.frame,
        off: Math.round(off),
        velocity: note.velocity,
        sound: note.sound,
      })
    }
  }

  private closeRecording(): void {
    if (this.recording && this.recording.notes.length > 0) {
      this.layers.push(this.recording)
    }

    this.recording = undefined
  }

  private snap(tick: number): number {
    return snapTick(tick, this.quantize, PPQ)
  }

  /**
  Forget the held notes among `notes`, which are being thrown away. Notes
  held from elsewhere stay, so they still get a length when their key comes
  up; without one they would ring for the whole loop.
  */
  private dropHeld(notes: ReadonlyArray<LoopNote<Sound>>): void {
    const dropped = new Set(notes)
    for (const handle of this.held) {
      if (dropped.has(handle.note)) {
        this.held.delete(handle)
      }
    }
  }

  private hasLayer(layer: Layer<Sound>): boolean {
    return this.layers.includes(layer) || this.recording === layer
  }

  /**
  Put a layer taken back where it was: recording again if it was being
  recorded and still could be, or among the layers.
  */
  private restoreLayer({ layer, recording, at }: TakenBackNotes<Sound>): void {
    if (recording && this.recordingNow && this.recording === undefined) {
      this.recording = layer
      return
    }

    this.layers.splice(
      Math.min(at ?? this.layers.length, this.layers.length),
      0,
      layer
    )
  }

  /**
  A note taken back before the first loop closed comes back folded into it,
  as the notes kept then were.
  */
  private fitToLoop(note: LoopNote<Sound>): void {
    const loop = this.loopTicks
    if (loop === 0 || (note.tick >= 0 && note.tick < loop)) {
      return
    }

    const placed = placeInLoop(note.tick, loop)
    note.cycle = placed.pass
    note.tick = placed.position
    note.length = Math.min(note.length, loop)
  }

  /**
  Nothing taken back can come back any more: the notes of layers taken
  back leave the history.
  */
  private endBringingBack(): void {
    if (this.takenBack.length === 0) {
      return
    }

    this.takenBack = []
    this.history.forget((item) => !this.isKept(item))
  }

  /**
  Whether a note in the history is still in the loop, or a snap still has a
  note there to move.
  */
  private isKept(item: HistoryItem<Sound>): boolean {
    if (isEdit(item)) {
      return item.edits.some((edit) =>
        'removed' in edit
          ? edit.at !== undefined || this.hasLayer(edit.layer)
          : this.layerOf('added' in edit ? edit.added : edit.edited) !==
            undefined
      )
    }

    if (isDouble(item)) {
      return this.hasLoop
    }

    return isSnap(item)
      ? item.moves.some(({ note }) => this.layerOf(note) !== undefined)
      : this.layerOf(item) !== undefined
  }

  /**
  Move snapped notes onto the grid (`to`) or back to where they were played
  (`from`), skipping notes no longer in the loop. Returns how many moved.
  While the loop plays, a note moved from behind the playhead to ahead of
  it has already played this pass, so it waits for the next.
  */
  private moveNotes(
    moves: ReadonlyArray<SnapMove<LoopNote<Sound>>>,
    where: 'from' | 'to'
  ): number {
    const loop = this.loopTicks
    const playing =
      loop > 0 && (this.state === 'playing' || this.state === 'overdub')
    const now = this.tickAt(this.engine.frame)
    const { position: playhead, pass } = playing
      ? placeInLoop(now, loop)
      : { position: now, pass: 0 }
    let moved = 0
    for (const move of moves) {
      const { note } = move
      if (this.layerOf(note) === undefined) {
        continue
      }

      const tick = move[where]
      if (playing && note.tick < playhead && tick >= playhead) {
        note.cycle = Math.max(note.cycle, pass)
      }

      note.tick = tick
      moved++
    }

    this.reschedule()
    this.changed()
    return moved
  }

  private forgetTakenBack(): void {
    this.takenBack = []
    this.history.clear()
  }

  private layerOf(note: LoopNote<Sound>): Layer<Sound> | undefined {
    return this.allLayers.find((layer) => layer.notes.includes(note))
  }

  /**
  Every layer, the one being recorded last.
  */
  private get allLayers(): Array<Layer<Sound>> {
    return [...this.layers, ...(this.recording ? [this.recording] : [])]
  }

  /**
  End the notes still held. Notes let go that ring on are left to ring out
  to their own end, unless `ringingToo`, as when the loop stops.
  */
  private finishHeld(heard: number, { ringingToo = true } = {}): void {
    // A Set's iterator copes with handles deleted along the way.
    for (const handle of this.held) {
      if (ringingToo || handle.ringing !== true) {
        this.noteEnd(handle, heard)
      }
    }
  }

  /**
  A recorded note's key went up, as an estimated release says, while the
  note rings on by itself: it keeps recording until `noteEnd`, when it has
  died away, even past the loop closing or an overdub ending, so the loop
  plays it as long as it was heard. Stopping the loop ends it.
  */
  letRing(handle: HeldNote<Sound> | undefined): void {
    if (handle && this.held.has(handle)) {
      handle.ringing = true
    }
  }

  /**
  After a change to what's recorded or to the tempo, schedule again from
  the next block.
  */
  private reschedule(): void {
    this.scheduledTo = this.engine.frame
    this.scheduledTick = undefined
    this.alignedTick = undefined
  }

  private changeTempo(tempo: number): void {
    const { frame } = this.engine
    const tick = this.tickAt(frame)
    this.tempo = tempo
    // Keep the position steady across the change.
    this.anchor = frame - tick * this.framesPerTick
    this.reschedule()
    this.changed()
  }

  /**
  In time with other apps: before the next bar line is scheduled, move it
  onto the grid's nearest bar, taking up drift between the clocks or the
  phase a tempo change left. Only that bar's start moves. It can't move to
  before what is already playing, so the rest of a big step back waits for
  the bar after.
  */
  private alignToGrid(start: number, to: number): void {
    if (!this.grid) {
      return
    }

    // Bars line up when both count the same beats to a bar; otherwise beats.
    const unit = this.grid.beatsPerBar === this.beatsPerBar ? 'bar' : 'beat'
    const unitTicks = unit === 'bar' ? this.barTicks : PPQ
    const tick = this.scheduledTick ?? this.tickAt(start)
    const line = Math.ceil(tick / unitTicks) * unitTicks
    const frame = this.frameAt(line)
    if (
      line === this.alignedTick ||
      frame >= to + this.engine.sampleRate * GRID_LOOKAHEAD
    ) {
      return
    }

    this.alignedTick = line
    const target = Math.max(start, this.grid.nearest(frame, unit))
    this.anchor += target - frame
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  /**
  Schedule everything in engine frames [from, to).
  */
  private block(from: number, to: number): void {
    const start = Math.max(from, this.scheduledTo)
    this.scheduledTo = to
    if (this.state === 'stopped' || start >= to) {
      return
    }

    this.alignToGrid(start, to)
    const fromTick = this.scheduledTick ?? this.tickAt(start)
    const toTick = Math.max(fromTick, this.tickAt(to))
    if (this.grid) {
      this.scheduledTick = toTick
    }

    this.followPass(this.heard)
    if (this.queued !== undefined) {
      const line = Math.max(0, Math.ceil(fromTick / this.barTicks))
      const tick = line * this.barTicks
      if (tick < toTick) {
        this.scheduleTicks(fromTick, tick)
        const frame = Math.max(start, this.frameAt(tick))
        this.changeLoopAt(this.queued, frame)
        this.block(frame, to)
        return
      }
    }

    this.scheduleTicks(fromTick, toTick)
  }

  /**
  Schedule the clicks and notes in ticks [fromTick, toTick).
  */
  private scheduleTicks(fromTick: number, toTick: number): void {
    if (this.muted) {
      return
    }

    if (this.metronome || this.state === 'armed') {
      for (const { beat, accent } of beatsBetween(fromTick, toTick, {
        beatsPerBar: this.beatsPerBar,
        ticksPerBeat: PPQ,
      })) {
        this.engine.scheduleClick(Math.round(this.frameAt(beat * PPQ)), accent)
      }
    }

    if (!this.hasLoop || this.state === 'armed' || this.state === 'first') {
      return
    }

    const due: Array<Due<Sound>> = []
    const layers = this.recording
      ? [...this.layers, this.recording]
      : this.layers
    for (const layer of layers) {
      for (const note of layer.notes) {
        this.collect(note, fromTick, toTick, due)
      }
    }

    // In time order, so a note struck again replaces the earlier one.
    due.sort((a, b) => a.on - b.on)
    for (const { midi, on, off, velocity, sound } of due) {
      scheduleLoopNote(this.engine, { midi, on, off, velocity, sound })
    }
  }

  private collect(
    note: LoopNote<Sound>,
    fromTick: number,
    toTick: number,
    due: Array<Due<Sound>>
  ): void {
    const loop = this.loopTicks
    for (
      let cycle = Math.floor((fromTick - note.tick) / loop);
      cycle * loop + note.tick < toTick;
      cycle++
    ) {
      const tick = cycle * loop + note.tick
      if (tick < fromTick || cycle <= note.cycle) {
        continue
      }

      // A note still held while recording plays for the whole loop.
      const length = note.length > 0 ? Math.max(note.length, MIN_LENGTH) : loop
      due.push({
        midi: note.midi,
        on: Math.round(this.frameAt(tick)),
        off: Math.round(this.frameAt(tick + length)),
        velocity: note.velocity,
        sound: note.sound,
      })
    }
  }
}

/**
A note due to play in the block being scheduled.
*/
type Due<Sound> = {
  midi: number
  on: number
  off: number
  velocity: number
  sound: Sound | undefined
}

const wrap = (value: number, size: number): number =>
  ((value % size) + size) % size

// Playing in time with the other apps

/**
When the output's frames are heard, on the sync link's clock (seconds), and
the other way round.
*/
export type FrameClock = {
  heardAt(frame: number): number
  frameHeardAt(time: number): number
}

export type { SyncPort } from './sync.js'

/**
What the looper needs from a `SyncLink`, so tests can pass a fake one. A
`SyncPort`, which a `SyncFollower` takes, is one too, so an app that gives
the same link to both can type it as `SyncPort` and need no type of its
own.
*/
export type BeatLink = {
  readonly grid: SyncGrid
  readonly role: SyncRole
  /**
  Every app linked, this one included. To a follower the leader comes first.
  */
  readonly apps: readonly string[]
  /**
  The time now on the link's clock, in seconds, as on `SyncPort`. The
  looper itself doesn't need it.
  */
  readonly now?: number
  setTempo(tempo: number): void
  onChange(listener: (change: SyncChange) => void): () => void
  close(): void
}

/**
What `LoopSync` needs of a looper: tSoundKit's `Looper`, or an app's own
looper (a fork, or a stand-in in tests) with the same few members.
*/
export type SyncedLooper = {
  /**
  Set to the `LoopSync` while it keeps the looper on the grid, and back to
  `undefined` by `dispose`.
  */
  grid: LoopGrid | undefined
  /**
  Set by `LoopSync` to hear tempo changes made in the app.
  */
  onTempo: ((tempo: number) => void) | undefined
  readonly tempo: number
  /**
  Take another app's tempo without passing it back.
  */
  followTempo(tempo: number): void
}

export type LoopSyncOptions = {
  link: BeatLink
  /**
  When the output's frames are heard, on the link's clock.
  */
  clock: FrameClock
  /**
  The looper to keep on the grid: a `Looper`, or any looper with the
  members of `SyncedLooper`.
  */
  looper: SyncedLooper
  /**
  The app's `SyncFollower` on the same link, made first, with a `setTempo`
  that gives the looper the tempo (`looper.followTempo`). The follower then
  takes the grid's tempo for the looper, only within its `range`, and says
  what changed; the looper's own tempo goes to it, and `LoopSync` only lines
  the bars up. One tempo follower, so the looper never follows past the
  app's range: while the grid's tempo is out of it (`follower.inTime`
  false), the follower holds the looper at the nearest end of the range,
  so it plays slower or faster than the others until the grid's tempo
  comes back in range, and then takes it again.
  */
  follower?: SyncFollower
  /**
  Without a `follower`: the tempos the looper follows the grid to, in BPM.
  `MIN_TEMPO` to `MAX_TEMPO` by default, the looper's own. A grid tempo past
  them is held at the nearest end.
  */
  range?: { min: number; max: number }
  /**
  Another app changed the tempo. Without a `follower` only: the follower
  says so itself.
  */
  onTempo?: (tempo: number, app: string | undefined) => void
}

/**
Keeps the looper on the shared beat grid: it starts on the grid's bars,
stays on them, and shares its tempo with the other apps. Give it the app's
`SyncFollower` to have that follow the tempo; without one it follows the
grid's tempo itself, within `range`.
*/
export class LoopSync implements LoopGrid {
  private readonly link: BeatLink
  private readonly clock: FrameClock
  private readonly looper: SyncedLooper
  private readonly stopListening: () => void

  constructor({
    link,
    clock,
    looper,
    follower,
    range = { min: MIN_TEMPO, max: MAX_TEMPO },
    onTempo,
  }: LoopSyncOptions) {
    this.link = link
    this.clock = clock
    this.looper = looper
    looper.grid = this
    if (follower !== undefined) {
      looper.onTempo = (tempo) => {
        follower.tempoChanged(tempo)
      }

      this.stopListening = () => {
        // The follower listens to the link; it is disposed by its owner.
      }

      return
    }

    const held = (tempo: number) =>
      Math.min(range.max, Math.max(range.min, tempo))
    // Leading, the grid has this app's own tempo; following, it has the
    // leader's, which this app takes.
    looper.followTempo(held(link.grid.tempo))
    looper.onTempo = (tempo) => {
      link.setTempo(tempo)
    }

    this.stopListening = link.onChange(({ grid, reason, app }) => {
      const tempo = held(grid.tempo)
      // A change already made here comes back from the leader: leave it.
      if (reason !== 'tempo' || tempo === looper.tempo) {
        return
      }

      looper.followTempo(tempo)
      onTempo?.(grid.tempo, app)
    })
  }

  get beatsPerBar(): number {
    return this.link.grid.beatsPerBar
  }

  barAfter(frame: number, lead: number): number {
    const { grid } = this.link
    return this.clock.frameHeardAt(
      nextBarAt(grid, this.clock.heardAt(frame), lead)
    )
  }

  nearest(frame: number, unit: 'bar' | 'beat'): number {
    const { grid } = this.link
    const length = unit === 'bar' ? barSeconds(grid) : 60 / grid.tempo
    const time = this.clock.heardAt(frame)
    const line =
      grid.anchor + Math.round((time - grid.anchor) / length) * length
    return this.clock.frameHeardAt(line)
  }

  /**
  Stop following the grid. The link stays open for whoever owns it.
  */
  dispose(): void {
    this.stopListening()
    if (this.looper.grid !== this) {
      return
    }

    this.looper.grid = undefined
    this.looper.onTempo = undefined
  }
}
