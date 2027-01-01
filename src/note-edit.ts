import { undoubledText } from './loop-text.js'
import {
  PPQ,
  type BringBack,
  type LoopNote,
  type NoteChange,
  type NotePlace,
  type NoteUndo,
} from './looper.js'
import { gridTicks, type Quantize } from './quantize.js'

/**
Editing the notes of a loop: pick one, several or all of them, then move them,
change their pitch, length or loudness, copy them or take them out. The keys
and the words are the same in every app that has a loop recorder.
*/

/**
The key that starts and stops editing.
*/
export const NOTE_EDIT_KEY = '7'

/**
What the footer or the message line says while notes are edited, longest
first.
*/
export const NOTE_EDIT_HINTS = [
  '←→ pick (Shift: more)  Tab all  ↑↓ pitch  , . move  [ ] length  { } loudness  I copy  Del remove  U undo  Esc done',
  '←→ pick  Tab all  ↑↓ pitch  , . move  [ ] length  I copy  Del  U undo  Esc done',
  '←→ pick  Tab all  ↑↓ pitch  , . move  [ ] length  U undo  Esc',
  '←→ Tab ↑↓ , . [ ] I Del U Esc',
] as const

/**
The keys, for a help screen: a key and what it does.
*/
export const NOTE_EDIT_HELP: ReadonlyArray<readonly [string, string]> = [
  [NOTE_EDIT_KEY, "edit the loop's notes"],
  ['← →', 'editing: pick a note (Shift: more)'],
  ['Tab', 'editing: pick all, or one again'],
  ['↑ ↓', 'editing: pitch (Shift: octave)'],
  [', .', 'editing: earlier / later'],
  ['[ ]', 'editing: shorter / longer'],
  ['{ }', 'editing: softer / louder'],
  ['I', 'editing: copy to just after'],
  ['Delete', 'editing: remove'],
  ['U  Y', 'editing: undo / redo'],
]

/**
What the editor needs of a loop recorder. `Looper` is one; an app that keeps
its notes another way gives the editor these. Each note stays the same object
while it is in the loop, whatever is changed about it.
*/
export type EditableLoop<Sound = never> = {
  readonly hasLoop: boolean
  readonly recordingNow: boolean
  readonly running: boolean
  readonly loopTicks: number
  readonly beatsPerBar: number
  readonly quantize: Quantize
  editableNotes(): ReadonlyArray<Readonly<LoopNote<Sound>>>
  changeNotes(changes: ReadonlyArray<NoteChange<Sound>>): number
  removeNotes(notes: ReadonlyArray<Readonly<LoopNote<Sound>>>): number
  copyNotes(
    notes: ReadonlyArray<Readonly<LoopNote<Sound>>>,
    later: number
  ): ReadonlyArray<Readonly<LoopNote<Sound>>>
  undoNote(): NoteUndo<Sound>
  bringBack(): BringBack<Sound>
}

export type NoteEditKey = {
  /**
  `left`, `right`, `up`, `down`, `tab`, `delete`, `backspace`, `escape` or
  `return`, for a key with a name.
  */
  readonly name?: string | undefined
  readonly char?: string | undefined
  readonly shift?: boolean | undefined
}

export type NoteEditOptions<Sound> = {
  /**
  The lowest and highest notes the app plays.
  */
  readonly lowest: number
  readonly highest: number
  /**
  A note's name, such as `C#4`.
  */
  readonly label: (midi: number) => string
  /**
  One note's name in full, when `label` can't tell all of it: an app that
  keeps a chord as one note names each of its notes. `label` unless given.
  */
  readonly name?: (note: Readonly<LoopNote<Sound>>) => string
  /**
  Play a note that was picked or changed pitch, so the player hears which it
  is. Not called while the loop plays.
  */
  readonly hear?: (note: Readonly<LoopNote<Sound>>) => void
}

/**
What came of a key: what to say, if anything, or `other` for a key that isn't
one of these, which the app handles as ever.
*/
export type NoteEditResult = 'other' | { readonly say?: string }

/**
What says which note of the loop a drawn copy is.
*/
type NoteLook = Pick<LoopNote, 'midi' | 'tick' | 'length'>

const lookOf = ({ midi, tick, length }: NoteLook): string =>
  `${midi} ${tick} ${length}`

const HELD_BACK = 'Finish recording first, then edit the notes'

/**
How much louder or softer a press makes a note, as MIDI velocity.
*/
const LOUDNESS_STEP = 10

export class NoteEditor<Sound = never> {
  private note: Readonly<LoopNote<Sound>> | undefined
  /**
  The note Shift started picking more from, while several are picked.
  */
  private anchor: Readonly<LoopNote<Sound>> | undefined
  /**
  The notes picked with `note`, when there are more.
  */
  private others: ReadonlySet<Readonly<LoopNote<Sound>>> = new Set()
  /**
  Where the picked note was, to stay near there once it is gone.
  */
  private lastTick = 0
  private on = false

  constructor(
    private readonly looper: EditableLoop<Sound>,
    private readonly options: NoteEditOptions<Sound>
  ) {}

  /**
  Whether notes are being edited. It ends by itself when the loop has no
  notes left, or another is recorded.
  */
  get active(): boolean {
    return this.on && this.looper.hasLoop && !this.looper.recordingNow
  }

  /**
  The note picked, as `looper.editableNotes` has it: with several picked, the
  one the arrows got to.
  */
  get picked(): Readonly<LoopNote<Sound>> | undefined {
    if (!this.active) {
      return undefined
    }

    const notes = this.looper.editableNotes()
    if (this.note === undefined || !notes.includes(this.note)) {
      this.note =
        notes.find((each) => each.tick >= this.lastTick) ?? notes.at(-1)
    }

    return this.note
  }

  /**
  Every note picked, in the order they play.
  */
  get pickedNotes(): ReadonlyArray<Readonly<LoopNote<Sound>>> {
    const { picked } = this
    return picked === undefined
      ? []
      : this.looper
          .editableNotes()
          .filter((each) => each === picked || this.others.has(each))
  }

  /**
  Whether a drawn note, a copy of the loop's own, is a picked one. For a whole
  roll of them, `markPicked` looks through the loop only once.
  */
  isPicked(note: NoteLook): boolean {
    return this.pickedNotes.some((each) => lookOf(each) === lookOf(note))
  }

  /**
  Drawn notes with `picked` set on those that are, for the piano roll. Given
  back as they are while nothing is being edited.
  */
  markPicked<Note extends NoteLook>(
    notes: readonly Note[]
  ): ReadonlyArray<Note & { readonly picked?: boolean }> {
    const looks = new Set(this.pickedNotes.map((note) => lookOf(note)))
    return looks.size === 0
      ? notes
      : notes.map((note) =>
          looks.has(lookOf(note)) ? { ...note, picked: true } : note
        )
  }

  /**
  Start editing, at the first note, or stop. Returns what to say.
  */
  toggle(): string {
    if (this.active) {
      return this.close()
    }

    if (this.looper.recordingNow) {
      return HELD_BACK
    }

    if (this.looper.editableNotes().length === 0) {
      return 'There are no notes to edit yet'
    }

    this.on = true
    this.note = undefined
    this.pickOne()
    this.lastTick = 0
    return this.pickedText()
  }

  close(): string {
    this.on = false
    this.note = undefined
    this.pickOne()
    return 'Done editing'
  }

  press({ name, char, shift = false }: NoteEditKey): NoteEditResult {
    if (!this.active) {
      return 'other'
    }

    switch (name ?? char?.toLowerCase() ?? '') {
      case 'escape':
      case 'return':
      case NOTE_EDIT_KEY: {
        // With Shift it isn't the editor's: the apps double the loop with it.
        return shift && name === undefined ? 'other' : { say: this.close() }
      }

      case 'left': {
        return shift ? this.pickMore(-1) : this.step(-1)
      }

      case 'right': {
        return shift ? this.pickMore(1) : this.step(1)
      }

      case 'tab': {
        return this.pickAll()
      }

      case 'up': {
        return this.pitch(shift ? 12 : 1)
      }

      case 'down': {
        return this.pitch(shift ? -12 : -1)
      }

      case ',':
      case '<': {
        return this.move(-1)
      }

      case '.':
      case '>': {
        return this.move(1)
      }

      case '[': {
        return shift ? this.loudness(-1) : this.stretch(-1)
      }

      case ']': {
        return shift ? this.loudness(1) : this.stretch(1)
      }

      case '{': {
        return this.loudness(-1)
      }

      case '}': {
        return this.loudness(1)
      }

      case 'i': {
        return this.copy()
      }

      case 'delete':
      case 'backspace': {
        return this.remove()
      }

      case 'u': {
        return this.undo()
      }

      case 'y': {
        return this.redo()
      }

      default: {
        return 'other'
      }
    }
  }

  /**
  A step of the snap grid, or a sixteenth with the grid off.
  */
  private get grid(): number {
    const ticks = gridTicks(this.looper.quantize, PPQ)
    return ticks === 0 ? PPQ / 4 : ticks
  }

  private step(by: 1 | -1): NoteEditResult {
    const notes = this.looper.editableNotes()
    const { picked } = this
    if (picked === undefined) {
      return { say: this.close() }
    }

    const at = (notes.indexOf(picked) + by + notes.length) % notes.length
    this.pickOne()
    this.pick(notes[at]!)
    this.hear()
    return { say: this.pickedText() }
  }

  /**
  Pick the next note that way too, or, on the way back to where Shift started,
  let go of the last. It stops at the ends of the loop.
  */
  private pickMore(by: 1 | -1): NoteEditResult {
    const notes = this.looper.editableNotes()
    const { picked } = this
    if (picked === undefined) {
      return { say: this.close() }
    }

    if (this.anchor === undefined || !notes.includes(this.anchor)) {
      this.anchor = picked
    }

    const at = notes.indexOf(picked)
    const next = Math.min(notes.length - 1, Math.max(0, at + by))
    const from = notes.indexOf(this.anchor)
    this.pick(notes[next]!)
    this.others = new Set(
      notes.slice(Math.min(from, next), Math.max(from, next) + 1)
    )
    if (next !== at) {
      this.hear()
    }

    return { say: this.pickedText() }
  }

  private pickAll(): NoteEditResult {
    const notes = this.looper.editableNotes()
    if (this.pickedNotes.length === notes.length) {
      this.pickOne()
    } else {
      this.anchor = undefined
      this.others = new Set(notes)
    }

    return { say: this.pickedText() }
  }

  private pickOne(): void {
    this.anchor = undefined
    this.others = new Set()
  }

  /**
  Change every picked note, and say how they are now.
  */
  private change(
    to: (note: Readonly<LoopNote<Sound>>) => Partial<NotePlace>
  ): NoteEditResult {
    this.looper.changeNotes(
      this.pickedNotes.map((note) => ({ note, change: to(note) }))
    )
    return { say: this.pickedText() }
  }

  /**
  All of them or none, so that a chord keeps its shape at the end of the keys.
  */
  private pitch(by: number): NoteEditResult {
    const notes = this.pickedNotes
    const { lowest, highest, label } = this.options
    const stuck = notes.find(
      ({ midi }) => midi + by < lowest || midi + by > highest
    )
    if (stuck !== undefined) {
      return {
        say: `${label(stuck.midi)} can't go ${by > 0 ? 'higher' : 'lower'} than that`,
      }
    }

    const result = this.change(({ midi }) => ({ midi: midi + by }))
    this.hear()
    return result
  }

  /**
  To the next grid line that way, so a note played off the grid lands on it.
  Several move as far as the first of them does, to keep their timing.
  */
  private move(by: 1 | -1): NoteEditResult {
    const { grid } = this
    const first = this.pickedNotes[0]
    if (first === undefined) {
      return { say: this.close() }
    }

    const tick =
      (by > 0
        ? Math.floor(first.tick / grid) + 1
        : Math.ceil(first.tick / grid) - 1) * grid
    const far = tick - first.tick
    const result = this.change((note) => ({ tick: note.tick + far }))
    this.lastTick = this.picked?.tick ?? 0
    return result
  }

  private stretch(by: 1 | -1): NoteEditResult {
    const { grid, pickedNotes: notes } = this
    const stretched = ({ length }: Readonly<LoopNote<Sound>>) =>
      (by > 0 ? Math.floor(length / grid) + 1 : Math.ceil(length / grid) - 1) *
      grid
    if (notes.every((note) => stretched(note) <= 0)) {
      return {
        say:
          notes.length > 1
            ? 'They are as short as they go: Delete removes them'
            : 'It is as short as it goes: Delete removes it',
      }
    }

    return this.change((note) => {
      const length = stretched(note)
      return length > 0 ? { length } : {}
    })
  }

  private loudness(by: 1 | -1): NoteEditResult {
    const notes = this.pickedNotes
    const edge = by > 0 ? 127 : 1
    if (notes.every(({ velocity }) => velocity === edge)) {
      return { say: `That is as ${by > 0 ? 'loud' : 'soft'} as it goes` }
    }

    this.change(({ velocity }) => ({
      velocity: Math.min(127, Math.max(1, velocity + by * LOUDNESS_STEP)),
    }))
    this.hear()
    return {
      say: `${this.pickedName()}: loudness ${percent(this.picked?.velocity ?? 0)}`,
    }
  }

  /**
  A copy starting on the first grid line after the notes end, picked in their
  place, so that it can be moved on from there or copied again.
  */
  private copy(): NoteEditResult {
    const notes = this.pickedNotes
    const first = notes[0]
    if (first === undefined) {
      return { say: this.close() }
    }

    const { grid, looper } = this
    const end = Math.max(...notes.map(({ tick, length }) => tick + length))
    const later = Math.max(1, Math.ceil((end - first.tick) / grid)) * grid
    if (later >= looper.loopTicks) {
      return { say: 'They fill the loop, so there is no room for a copy' }
    }

    const copies = looper.copyNotes(notes, later)
    this.pickOne()
    if (copies.length > 0) {
      this.pick(copies[0]!)
      this.others = new Set(copies)
      this.hear()
    }

    return { say: `Copied. ${this.pickedText()}` }
  }

  private remove(): NoteEditResult {
    const { picked, pickedNotes: notes } = this
    if (picked === undefined) {
      return { say: this.close() }
    }

    const name =
      notes.length > 1 ? `${notes.length} notes` : this.nameOf(picked)
    this.lastTick = notes[0]!.tick
    this.looper.removeNotes(notes)
    this.note = undefined
    this.pickOne()
    const back = `U brings ${notes.length > 1 ? 'them' : 'it'} back`
    const left = this.looper.editableNotes().length
    if (left === 0) {
      // Still on, so that U can bring the notes back.
      return {
        say: `Removed ${name}, ${notes.length > 1 ? 'all there were' : 'the last note'}. ${back}`,
      }
    }

    return {
      say: `Removed ${name}, ${left} ${left === 1 ? 'note' : 'notes'} left. ${back}`,
    }
  }

  private undo(): NoteEditResult {
    const undone = this.looper.undoNote()
    switch (undone.result) {
      case 'unedited':
      case 'unremoved': {
        const { result, note, notes = 1 } = undone
        this.pickAt(note, notes)
        const done = result === 'unedited' ? 'Put back' : 'Brought back'
        return {
          say:
            notes > 1
              ? `${done} ${notes} notes`
              : `${result === 'unedited' ? 'Put it back' : done}: ${this.pickedText()}`,
        }
      }

      case 'undone': {
        const { note, notes = 1 } = undone
        this.lastTick = note.tick
        return {
          say: `Took back ${notes > 1 ? `${notes} notes` : this.nameOf(note)}`,
        }
      }

      case 'unsnapped': {
        return { say: 'Put the notes back where you played them' }
      }

      case 'undoubled': {
        return { say: undoubledText(undone.bars) }
      }

      case 'uncleared':
      case 'used-up':
      case 'nothing': {
        return { say: 'Nothing to undo' }
      }
    }
  }

  private redo(): NoteEditResult {
    const { result } = this.looper.bringBack()
    return {
      say: result === 'nothing' ? 'Nothing to redo' : this.pickedText(),
    }
  }

  private pick(note: Readonly<LoopNote<Sound>>): void {
    this.note = note
    this.lastTick = note.tick
  }

  /**
  Pick the note an undo changed. One of several picked stays one of them, so
  that what was undone can be done another way.
  */
  private pickAt(
    { midi, tick }: Pick<LoopNote<Sound>, 'midi' | 'tick'>,
    notes: number
  ): void {
    if (notes > 1 && this.pickedNotes.length === notes) {
      return
    }

    const note = this.looper
      .editableNotes()
      .find((each) => each.midi === midi && each.tick === tick)
    if (note === undefined) {
      return
    }

    this.pickOne()
    this.pick(note)
  }

  private hear(): void {
    if (this.note !== undefined && !this.looper.running) {
      this.options.hear?.(this.note)
    }
  }

  private nameOf(note: Readonly<LoopNote<Sound>>): string {
    const { name, label } = this.options
    return name?.(note) ?? label(note.midi)
  }

  private pickedName(): string {
    const [first, ...more] = this.pickedNotes
    return first === undefined || more.length > 0
      ? `${more.length + 1} notes`
      : this.nameOf(first)
  }

  /**
  `Note 3 of 17: C4 at bar 1 beat 2.5, 1/2 beat long`, or for several
  `5 of 17 notes: C4 to G4, from bar 1 beat 2.5`.
  */
  private pickedText(): string {
    const { picked, looper, pickedNotes } = this
    if (picked === undefined) {
      return 'No notes left here'
    }

    const { label } = this.options
    const notes = looper.editableNotes()
    const count = pickedNotes.length
    const first = count > 1 ? pickedNotes[0]! : picked
    const beats = first.tick / PPQ
    const bar = Math.floor(beats / looper.beatsPerBar) + 1
    const beat = (beats % looper.beatsPerBar) + 1
    const place = `bar ${bar} beat ${rounded(beat)}`
    if (count > 1) {
      const pitches = pickedNotes.map(({ midi }) => midi)
      const low = label(Math.min(...pitches))
      const high = label(Math.max(...pitches))
      return `${count === notes.length ? `All ${count}` : `${count} of ${notes.length}`} notes: ${low === high ? low : `${low} to ${high}`}, from ${place}`
    }

    return `Note ${notes.indexOf(picked) + 1} of ${notes.length}: ${this.nameOf(picked)} at ${place}, ${lengthText(picked.length / PPQ)} long`
  }
}

const rounded = (value: number): string => String(Math.round(value * 100) / 100)

const percent = (velocity: number): string =>
  `${Math.round((velocity / 127) * 100)}%`

const lengthText = (beats: number): string =>
  `${rounded(beats)} ${rounded(beats) === '1' ? 'beat' : 'beats'}`
