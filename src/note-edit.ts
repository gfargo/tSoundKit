import { PPQ, type Looper, type LoopNote } from './looper.js'
import { gridTicks } from './quantize.js'

/**
Editing the notes of a loop one at a time: pick one, then move it, change its
pitch or length, or take it out. The keys and the words are the same in every
app that has a loop recorder.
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
  '←→ pick  ↑↓ pitch  , . move  [ ] length  Delete remove  U undo  Esc done',
  '←→ pick  ↑↓ pitch  , . move  [ ] length  Del  U undo  Esc',
  '←→ ↑↓ , . [ ] Del U Esc',
] as const

/**
The keys, for a help screen: a key and what it does.
*/
export const NOTE_EDIT_HELP: ReadonlyArray<readonly [string, string]> = [
  [NOTE_EDIT_KEY, "edit the loop's notes"],
  ['← →', 'editing: pick a note'],
  ['↑ ↓', 'editing: pitch (Shift: octave)'],
  [', .', 'editing: earlier / later'],
  ['[ ]', 'editing: shorter / longer'],
  ['Delete', 'editing: remove the note'],
  ['U  Y', 'editing: undo / redo'],
]

export type NoteEditKey = {
  /**
  `left`, `right`, `up`, `down`, `delete`, `backspace`, `escape` or `return`,
  for a key with a name.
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

const HELD_BACK = 'Finish recording first, then edit the notes'

export class NoteEditor<Sound = never> {
  private note: Readonly<LoopNote<Sound>> | undefined
  /**
  Where the picked note was, to stay near there once it is gone.
  */
  private lastTick = 0
  private on = false

  constructor(
    private readonly looper: Looper<Sound>,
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
  The note picked, as `looper.editableNotes` has it.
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
  Whether a drawn note, a copy of the loop's own, is the picked one.
  */
  isPicked(note: Pick<LoopNote<Sound>, 'midi' | 'tick' | 'length'>): boolean {
    const { picked } = this
    return (
      picked?.midi === note.midi &&
      picked.tick === note.tick &&
      picked.length === note.length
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
    this.lastTick = 0
    return this.pickedText()
  }

  close(): string {
    this.on = false
    this.note = undefined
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
        return { say: this.close() }
      }

      case 'left': {
        return this.step(-1)
      }

      case 'right': {
        return this.step(1)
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

      case '[':
      case '{': {
        return this.stretch(-1)
      }

      case ']':
      case '}': {
        return this.stretch(1)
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
    this.pick(notes[at]!)
    this.hear()
    return { say: this.pickedText() }
  }

  private pitch(by: number): NoteEditResult {
    const { picked } = this
    if (picked === undefined) {
      return { say: this.close() }
    }

    const midi = picked.midi + by
    const { lowest, highest, label } = this.options
    if (midi < lowest || midi > highest) {
      return {
        say: `${label(picked.midi)} can't go ${by > 0 ? 'higher' : 'lower'} than that`,
      }
    }

    this.looper.changeNote(picked, { midi })
    this.hear()
    return { say: this.pickedText() }
  }

  /**
  To the next grid line that way, so a note played off the grid lands on it.
  */
  private move(by: 1 | -1): NoteEditResult {
    const { picked, grid } = this
    if (picked === undefined) {
      return { say: this.close() }
    }

    const tick =
      (by > 0
        ? Math.floor(picked.tick / grid) + 1
        : Math.ceil(picked.tick / grid) - 1) * grid
    this.looper.changeNote(picked, { tick })
    this.pick(picked)
    return { say: this.pickedText() }
  }

  private stretch(by: 1 | -1): NoteEditResult {
    const { picked, grid } = this
    if (picked === undefined) {
      return { say: this.close() }
    }

    const length =
      (by > 0
        ? Math.floor(picked.length / grid) + 1
        : Math.ceil(picked.length / grid) - 1) * grid
    if (length <= 0) {
      return { say: 'It is as short as it goes: Delete removes it' }
    }

    this.looper.changeNote(picked, { length })
    return { say: this.pickedText() }
  }

  private remove(): NoteEditResult {
    const { picked } = this
    if (picked === undefined) {
      return { say: this.close() }
    }

    const name = this.options.label(picked.midi)
    this.lastTick = picked.tick
    this.looper.removeNote(picked)
    this.note = undefined
    const left = this.looper.editableNotes().length
    if (left === 0) {
      // Still on, so that U can bring the note back.
      return { say: `Removed ${name}, the last note. U brings it back` }
    }

    return {
      say: `Removed ${name}, ${left} ${left === 1 ? 'note' : 'notes'} left. U brings it back`,
    }
  }

  private undo(): NoteEditResult {
    const undone = this.looper.undoNote()
    switch (undone.result) {
      case 'unedited': {
        this.pickAt(undone.note)
        return { say: `Put it back: ${this.pickedText()}` }
      }

      case 'unremoved': {
        this.pickAt(undone.note)
        return { say: `Brought back: ${this.pickedText()}` }
      }

      case 'undone': {
        return { say: `Took back ${this.options.label(undone.note.midi)}` }
      }

      case 'unsnapped': {
        return { say: 'Put the notes back where you played them' }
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

  private pickAt({ midi, tick }: Pick<LoopNote<Sound>, 'midi' | 'tick'>): void {
    const note = this.looper
      .editableNotes()
      .find((each) => each.midi === midi && each.tick === tick)
    if (note !== undefined) {
      this.pick(note)
    }
  }

  private hear(): void {
    if (this.note !== undefined && !this.looper.running) {
      this.options.hear?.(this.note)
    }
  }

  /**
  `Note 3 of 17: C4 at bar 1 beat 2.5, 1/2 beat long`.
  */
  private pickedText(): string {
    const { picked, looper } = this
    if (picked === undefined) {
      return 'No notes left here'
    }

    const notes = looper.editableNotes()
    const beats = picked.tick / PPQ
    const bar = Math.floor(beats / looper.beatsPerBar) + 1
    const beat = (beats % looper.beatsPerBar) + 1
    return `Note ${notes.indexOf(picked) + 1} of ${notes.length}: ${this.options.label(picked.midi)} at bar ${bar} beat ${rounded(beat)}, ${lengthText(picked.length / PPQ)} long`
  }
}

const rounded = (value: number): string => String(Math.round(value * 100) / 100)

const lengthText = (beats: number): string =>
  `${rounded(beats)} ${rounded(beats) === '1' ? 'beat' : 'beats'}`
