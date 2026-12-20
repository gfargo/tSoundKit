import fs from 'node:fs/promises'
import path from 'node:path'
import { fadeEdges } from './dsp.js'
import { noteName } from './instrument.js'
import type { KeyPress } from './keys.js'
import {
  listSliceSets,
  readSliceManifest,
  SLICES_FILE,
  slicesDirectory,
  type LoadedSliceSet,
  type SliceKind,
  type SliceSetEntry,
} from './slices.js'
import { homeShort, shortPath } from './text.js'
import { decodeWav, resample } from './wav.js'

/**
One sample set picker for every app: the saved sets listed the same way,
the same keys to move through them, and the same preview as each one is
reached, levelled the way the set plays once it's loaded. `set-picker`
draws it in Ink; this part has no React in it, so an app can drive it from
a hook or from a plain controller.
*/

/**
A saved set as the picker lists it.
*/
export type SampleSetInfo = SliceSetEntry & {
  /**
  The notes its slices sound at, lowest first, where they're known.
  */
  readonly roots: readonly number[]
}

/**
A set's name as a settings file, song or bank may keep it: a plain folder
name in the slices folder, never a path.
*/
export const isSetName = (name: unknown): name is string =>
  typeof name === 'string' &&
  name.trim() !== '' &&
  name !== '.' &&
  name !== '..' &&
  name.length <= 255 &&
  !name.includes('/') &&
  !name.includes('\\') &&
  !name.includes('\0')

export type ListSampleSetsOptions = {
  /**
  Which kind of set goes first: `instrument` for a keyboard or a bass line
  (the default), `hits` for pads. Each kind is newest first.
  */
  readonly first?: SliceKind
  /**
  Only sets of this kind.
  */
  readonly only?: SliceKind
}

/**
The saved sets in `directory`, for the picker: one kind first, then the
other, each newest first. Folders that aren't sets, or whose `slices.json`
is broken, are left out.
*/
export const listSampleSets = (
  directory: string = slicesDirectory(),
  { first = 'instrument', only }: ListSampleSetsOptions = {}
): SampleSetInfo[] => {
  const sets = listSliceSets(directory)
    .filter((entry) => only === undefined || entry.kind === only)
    .map((entry) => {
      let roots: number[] = []
      try {
        const notes = readSliceManifest(entry.folder)
          .slices.map((slice) => slice.note)
          .filter((note) => note !== undefined)
        roots = [...new Set(notes)].toSorted((a, b) => a - b)
      } catch {
        // Listed a moment ago and gone since: show it without notes.
      }

      return { ...entry, roots }
    })
  return [
    ...sets.filter((set) => set.kind === first),
    ...sets.filter((set) => set.kind !== first),
  ]
}

const counted = (number: number, word: string): string =>
  `${number} ${word}${number === 1 ? '' : 's'}`

/**
A set in a few words, after its name: its kind, its slices and its notes,
as in `instrument, 3 slices, C3–C5` or `hits, 8 slices`.
*/
export const setText = (
  set: Pick<SampleSetInfo, 'kind' | 'slices'> &
    Partial<Pick<SampleSetInfo, 'roots'>>
): string => {
  const roots = set.roots ?? []
  const notes =
    roots.length === 0
      ? ''
      : roots.length === 1
        ? `, at ${noteName(roots[0]!)}`
        : `, ${noteName(roots[0]!)}–${noteName(roots.at(-1)!)}`
  return `${set.kind}, ${counted(set.slices, 'slice')}${notes}`
}

export type NoSetsTextOptions = {
  /**
  The room for the folder, in cells: a longer one is cut in the middle, as
  `shortPath` does. Left out, it is only written with `~` for the home
  folder.
  */
  readonly width?: number
  /**
  The home folder, written `~`. The user's by default.
  */
  readonly home?: string
}

/**
What the picker says when there are no sets, in two lines: where it looked,
with the home folder as `~`, and how to make one.
*/
export const noSetsText = (
  directory: string,
  { width, home }: NoSetsTextOptions = {}
): [string, string] => [
  `No sample sets saved in ${
    width === undefined
      ? homeShort(directory, home)
      : shortPath(directory, width, home === undefined ? {} : { home })
  } yet.`,
  'Record and cut one with tSampler (npx @gfargo/tsampler), then come back.',
]

/**
The footer every app shows under the set picker, when it has two ways to
play a set (tBass's pitched and keys): ↑↓ move and play a preview, Tab
changes the way, Enter loads, Esc closes.
*/
export const SET_PICKER_FOOTER =
  '↑↓ hear a set  Tab pitched/keys  Enter load  Esc close'

/**
The set picker's footer for an app with these `modes`, as `SetPicker`'s
`modes`: Tab is named only with two or more, as "Tab pitched/keys". With no
sets to pick, only Esc does anything.
*/
export const setPickerFooter = (
  modes: readonly string[] = [],
  { empty = false }: { readonly empty?: boolean } = {}
): string =>
  empty
    ? 'Esc close'
    : [
        '↑↓ hear a set',
        ...(modes.length > 1 ? [`Tab ${modes.join('/')}`] : []),
        'Enter load',
        'Esc close',
      ].join('  ')

// Preview

/**
How long a preview plays at most, in seconds, and how long a longer slice
fades out over at the end, so it doesn't drone.
*/
export const PREVIEW_SECONDS = 2
export const PREVIEW_FADE_SECONDS = 0.15

/**
The most a quiet set is turned up, so a near-silent recording isn't made
into loud noise.
*/
export const PREVIEW_MAX_GAIN = 16

/**
A slice file bigger than this isn't read for a preview.
*/
const PREVIEW_MAX_BYTES = 64 * 1024 * 1024

export type SetLevel = {
  /**
  Where the set's loudest slice peaks once the app loads it, as the app
  levels a loaded set. Leave it out for an app that plays sets as they were
  recorded; the preview is then not turned up or down.
  */
  readonly level?: number
  /**
  The most a quiet set is turned up (default `PREVIEW_MAX_GAIN`).
  */
  readonly maxGain?: number
}

export type SetPreviewOptions = SetLevel & {
  /**
  The rate the app plays at.
  */
  readonly sampleRate: number
  /**
  The longest the preview plays, in seconds (default `PREVIEW_SECONDS`).
  */
  readonly seconds?: number
}

/**
The loudest sample in `sounds`, leaving out samples that aren't numbers, as
a broken float file can hold.
*/
export const peakOf = (sounds: Iterable<Float32Array>): number => {
  let peak = 0
  for (const sound of sounds) {
    for (const value of sound) {
      if (Number.isFinite(value)) {
        peak = Math.max(peak, Math.abs(value))
      }
    }
  }

  return peak
}

/**
What a set is turned up or down by so its loudest slice peaks at `level`:
the same gain for every slice, so the set keeps its balance. 1 with no
`level`. Throws `it is silent` for a set with no sound in it.
*/
export const setGain = (peak: number, { level, maxGain }: SetLevel): number => {
  if (level === undefined) {
    return 1
  }

  if (!(peak > 0)) {
    throw new Error('it is silent')
  }

  return Math.min(maxGain ?? PREVIEW_MAX_GAIN, level / peak)
}

/**
A preview made from a slice already at the app's rate: at most `seconds`
long, turned up or down by `gain`, with soft edges and a longer fade where
it's cut short. A new array; `sound` is left as it is.
*/
export const previewClip = (
  sound: Float32Array,
  sampleRate: number,
  { gain = 1, seconds = PREVIEW_SECONDS } = {}
): Float32Array => {
  const most = Math.max(1, Math.round(seconds * sampleRate))
  const cut = sound.length > most
  const clip = sound.slice(0, most)
  for (const [index, value] of clip.entries()) {
    clip[index] = Number.isFinite(value) ? value * gain : 0
  }

  return fadeEdges(clip, sampleRate, 0.0005, cut ? PREVIEW_FADE_SECONDS : 0.005)
}

/**
The preview of a set already loaded at the app's rate: its first slice,
levelled from its loudest one, as `previewOptions` say. Undefined when no
slice of it plays.
*/
export const loadedSetPreview = (
  set: Pick<LoadedSliceSet, 'slices'>,
  options: SetPreviewOptions
): Float32Array | undefined => {
  const first = set.slices[0]?.sound
  if (first === undefined || first.length === 0) {
    return undefined
  }

  let gain: number
  try {
    gain = setGain(peakOf(set.slices.map(({ sound }) => sound)), options)
  } catch {
    return undefined
  }

  return previewClip(first, options.sampleRate, {
    gain,
    seconds: options.seconds,
  })
}

const readSlice = async (file: string) => {
  const stats = await fs.stat(file)
  if (!stats.isFile() || stats.size > PREVIEW_MAX_BYTES) {
    throw new Error('not a slice it can play')
  }

  return decodeWav(await fs.readFile(file))
}

/**
What the picker plays as it reaches the set in `folder`: its first slice as
it was cut (on an instrument set, one note at its own pitch), at most
`seconds` long, turned up or down by the same gain the whole set gets once
the app loads it, from its loudest slice. A slice that can't be read is
left out of the level, as it's left out of a loaded set. Read without
holding up the keys; rejects with a short reason when the set can't be
heard.
*/
export const loadSetPreview = async (
  folder: string,
  options: SetPreviewOptions
): Promise<Float32Array> => {
  const files = readSliceManifest(folder).slices.map((slice) =>
    path.join(folder, slice.file)
  )
  if (files.length === 0) {
    throw new Error('it has no slices')
  }

  // The first slice must be read; the rest only set the level.
  const first = await readSlice(files[0]!)
  let peak = peakOf([first.data])
  if (options.level !== undefined) {
    for (const file of files.slice(1)) {
      try {
        // eslint-disable-next-line no-await-in-loop -- one file at a time
        const { data } = await readSlice(file)
        peak = Math.max(peak, peakOf([data]))
      } catch {
        // Left out of the loaded set too.
      }
    }
  }

  const gain = setGain(peak, options)
  const seconds = options.seconds ?? PREVIEW_SECONDS
  // Cut before resampling, with a little to spare for the filter.
  const kept = first.data.subarray(
    0,
    Math.round((seconds + 0.05) * first.sampleRate)
  )
  const sound = resample(kept, first.sampleRate, options.sampleRate)
  return previewClip(sound, options.sampleRate, { gain, seconds })
}

const stampOf = async (folder: string): Promise<string> => {
  const stats = await fs.stat(path.join(folder, SLICES_FILE))
  return `${stats.ino}:${stats.mtimeMs}:${stats.size}`
}

/**
The last few previews, kept so moving back and forth, or holding an arrow
through a long list, doesn't read every slice again. A set cut again under
the same name is read again.
*/
export class SetPreviews {
  private readonly kept = new Map<string, Promise<Float32Array>>()

  constructor(private readonly size = 8) {}

  /**
  The preview of the set in `folder`, from memory when it's kept.
  */
  async load(
    folder: string,
    options: SetPreviewOptions
  ): Promise<Float32Array> {
    const key = [
      folder,
      await stampOf(folder),
      options.sampleRate,
      options.level ?? '',
      options.maxGain ?? '',
      options.seconds ?? '',
    ].join('\0')
    let preview = this.kept.get(key)
    if (preview === undefined) {
      preview = loadSetPreview(folder, options)
      // A set that can't be read is tried again next time.
      preview.catch(() => {
        if (this.kept.get(key) === preview) {
          this.kept.delete(key)
        }
      })
    } else {
      this.kept.delete(key)
    }

    this.kept.set(key, preview)
    while (this.kept.size > this.size) {
      this.kept.delete(this.kept.keys().next().value!)
    }

    return preview
  }

  /**
  Forget every preview kept.
  */
  clear(): void {
    this.kept.clear()
  }
}

// The picker

/**
The picker while it's open: the sets, which one is marked, how the set
will be played where the app has more than one way, and sets that couldn't
be heard or loaded, with why.
*/
export type SetPickerState<Mode extends string = string> = {
  readonly sets: readonly SampleSetInfo[]
  readonly index: number
  readonly mode?: Mode
  /**
  Where the sets were looked for, named when there are none.
  */
  readonly directory: string
  /**
  Why a set, by name, can't be played, once a preview or a load has found
  out.
  */
  readonly problems: Readonly<Record<string, string>>
}

/**
What a key does in the picker.
*/
export type SetPickerStep<Mode extends string = string> =
  | { kind: 'move'; state: SetPickerState<Mode> }
  | { kind: 'close' }
  | { kind: 'choose'; set: SampleSetInfo; mode?: Mode }
  | { kind: 'none' }

export type SetPickerKeyOptions<Mode extends string = string> = {
  /**
  The ways the app plays a set, in the order Tab steps through them. None
  for an app with only one.
  */
  readonly modes?: readonly Mode[]
  /**
  Keys, besides Esc, that close the picker: the ones that opened it.
  */
  readonly closeKeys?: readonly string[]
}

/**
What a key does in the picker: ↑ ↓ move (and keep moving while held), Tab
steps through the app's ways of playing a set (Shift+Tab back), Enter
chooses the marked set, and Esc or a close key closes it. A held close key
doesn't close it again.
*/
export const setPickerKey = <Mode extends string>(
  state: SetPickerState<Mode>,
  press: KeyPress<string>,
  { modes = [], closeKeys = [] }: SetPickerKeyOptions<Mode> = {}
): SetPickerStep<Mode> => {
  const moves = press.name === 'up' || press.name === 'down'
  if (press.type === 'release' || (!moves && press.type === 'repeat')) {
    return { kind: 'none' }
  }

  if (
    press.name === 'escape' ||
    (press.char !== '' &&
      !press.ctrl &&
      !press.meta &&
      closeKeys.includes(press.char))
  ) {
    return { kind: 'close' }
  }

  if (press.name === 'tab' && modes.length > 1) {
    return stepMode(state, press, modes)
  }

  if (moves) {
    return moveMark(state, press)
  }

  if (press.name === 'return') {
    return chooseMarked(state)
  }

  return { kind: 'none' }
}

/**
Tab steps to the next way of playing a set, Shift+Tab to the one before.
*/
const stepMode = <Mode extends string>(
  state: SetPickerState<Mode>,
  press: KeyPress<string>,
  modes: readonly Mode[]
): SetPickerStep<Mode> => {
  const at = state.mode === undefined ? -1 : modes.indexOf(state.mode)
  const step = press.shift ? -1 : 1
  const mode = modes[(at + step + modes.length) % modes.length]!
  return { kind: 'move', state: { ...state, mode } }
}

/**
↑ ↓ move the mark one set, stopping at the ends.
*/
const moveMark = <Mode extends string>(
  state: SetPickerState<Mode>,
  press: KeyPress<string>
): SetPickerStep<Mode> => {
  const last = state.sets.length - 1
  const index = Math.max(
    0,
    Math.min(last, state.index + (press.name === 'up' ? -1 : 1))
  )
  return last < 0 || index === state.index
    ? { kind: 'none' }
    : { kind: 'move', state: { ...state, index } }
}

/**
Enter chooses the marked set, in the mode it is marked in.
*/
const chooseMarked = <Mode extends string>(
  state: SetPickerState<Mode>
): SetPickerStep<Mode> => {
  const set = state.sets[state.index]
  if (set === undefined) {
    return { kind: 'close' }
  }

  return state.mode === undefined
    ? { kind: 'choose', set }
    : { kind: 'choose', set, mode: state.mode }
}

/**
Which sets fit in `rows` lines, keeping the marked one in sight and near
the middle.
*/
export const setWindow = (
  count: number,
  index: number,
  rows: number
): { start: number; end: number } => {
  const shown = Math.max(1, Math.floor(rows))
  if (count <= shown) {
    return { start: 0, end: count }
  }

  const start = Math.max(
    0,
    Math.min(index - Math.floor(shown / 2), count - shown)
  )
  return { start, end: start + shown }
}

export type SetPickerOptions<Mode extends string = string> =
  SetPickerKeyOptions<Mode> &
    SetLevel & {
      /**
      Where sets are saved. Default: the folder every app shares.
      */
      readonly directory?: string
      /**
      The rate previews are made at: the app's.
      */
      readonly sampleRate: number
      /**
      Which kind of set is listed first, or the only kind listed.
      */
      readonly list?: ListSampleSetsOptions
      /**
      The picker opened, moved or closed: draw it again.
      */
      readonly onChange: (state: SetPickerState<Mode> | undefined) => void
      /**
      Play a preview in place of the one sounding, or with none stop it.
      Without it, moving plays nothing.
      */
      readonly preview?: (sound: Float32Array | undefined) => void
      /**
      Where previews are kept. Default: a few, for this picker.
      */
      readonly previews?: SetPreviews
    }

/**
The picker's state and keys, for an app to drive. While it's open it takes
the keys given to `key`. Moving to a set plays its preview once it's read,
unless the picker has moved on or closed by then; a set that can't be
heard is marked with why. Enter hands the marked set back for the app to
load; `failed` marks it when it won't, and the picker stays open for
another.
*/
export class SetPicker<Mode extends string = string> {
  private now: SetPickerState<Mode> | undefined
  // Counts the previews asked for, so one read after the picker has moved
  // on or closed isn't played.
  private asked = 0
  private readonly previews: SetPreviews

  constructor(private readonly options: SetPickerOptions<Mode>) {
    this.previews = options.previews ?? new SetPreviews()
  }

  get state(): SetPickerState<Mode> | undefined {
    return this.now
  }

  get isOpen(): boolean {
    return this.now !== undefined
  }

  /**
  Open on the set named `current`, or the first, with `mode` marked (the
  app's first way of playing a set when none is given).
  */
  open({
    current,
    mode,
  }: {
    readonly current?: string
    readonly mode?: Mode
  } = {}): SetPickerState<Mode> {
    const directory = this.options.directory ?? slicesDirectory()
    const sets = listSampleSets(directory, this.options.list)
    const marked = mode ?? this.options.modes?.[0]
    const state: SetPickerState<Mode> = {
      sets,
      index: Math.max(
        0,
        sets.findIndex((set) => set.name === current)
      ),
      directory,
      problems: {},
      ...(marked !== undefined && { mode: marked }),
    }
    this.change(state)
    return state
  }

  /**
  Close it, and stop the preview.
  */
  close(): void {
    if (this.now === undefined) {
      return
    }

    this.stopPreview()
    this.change(undefined)
  }

  /**
  A key while it's open. Moves, previews and closes are done here; a set
  chosen is handed back for the app to load, and the picker stays open
  until the app calls `close`, or `failed` when it can't be loaded.
  */
  key(press: KeyPress<string>): SetPickerStep<Mode> {
    const { now } = this
    if (now === undefined) {
      return { kind: 'none' }
    }

    const step = setPickerKey(now, press, this.options)
    switch (step.kind) {
      case 'move': {
        this.change(step.state)
        if (step.state.index !== now.index) {
          this.hear(step.state.sets[step.state.index]!)
        }

        break
      }

      case 'close': {
        this.close()
        break
      }

      case 'choose': {
        this.stopPreview()
        break
      }

      case 'none': {
        break
      }
    }

    return step
  }

  /**
  The set `name` couldn't be loaded: mark it with why, and keep the picker
  open.
  */
  failed(name: string, reason: string): void {
    this.mark(name, reason)
  }

  /**
  Play the marked set's preview again.
  */
  hearMarked(): void {
    const set = this.now?.sets[this.now.index]
    if (set !== undefined) {
      this.hear(set)
    }
  }

  /**
  Stop the preview sounding, and any still being read.
  */
  stopPreview(): void {
    this.asked++
    this.options.preview?.(undefined)
  }

  private hear(set: SampleSetInfo): void {
    if (this.options.preview === undefined) {
      return
    }

    this.stopPreview()
    const { asked } = this
    this.previews
      .load(set.folder, this.options)
      .then((sound) => {
        if (this.asked === asked && this.now !== undefined) {
          this.options.preview?.(sound)
        }
      })
      .catch((error: unknown) => {
        this.mark(set.name, (error as Error).message)
      })
  }

  private mark(name: string, reason: string): void {
    const { now } = this
    if (now === undefined || now.problems[name] === reason) {
      return
    }

    this.change({ ...now, problems: { ...now.problems, [name]: reason } })
  }

  private change(next: SetPickerState<Mode> | undefined): void {
    this.now = next
    this.options.onChange(next)
  }
}
