import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { writeFileAtomic, writeFileAtomicAsync } from './autosave.js'
import { configDirectory, type ConfigPlaceOptions } from './settings.js'
import {
  decodeWav,
  encodeWav,
  loadOneShot,
  Pcm16Encoder,
  readWavInfo,
} from './wav.js'
import { fileReason } from './text.js'

/**
A stretch of audio in frames: from `start` up to, not including, `end`.
*/
export type Range = { start: number; end: number }

/**
The most slices a take can be cut into.
*/
export const MAX_SLICES = 64

// How long and how big a take may be. A single slice can be the whole take,
// so a set's slices load with the same limits.
const TAKE_MAX_SECONDS = 600
const TAKE_MAX_BYTES = 256 * 1024 * 1024

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value))

const loudest = (data: Float32Array, { start, end }: Range): number => {
  let peak = 0
  for (let index = start; index < end; index++) {
    const value = Math.abs(data[index]!)
    if (value > peak) {
      peak = value
    }
  }

  return peak
}

export type TrimOptions = {
  /**
  How far below the take's peak counts as silence, in decibels (default 45).
  */
  below?: number
  /**
  Never treat anything louder than this as silence (default 0.001), so
  a quiet take isn't cut into its hiss.
  */
  floor?: number
  /**
  Seconds kept before the first sound, so its attack isn't cut (default
  0.005), and after the last (default 0.05), so its tail can ring.
  */
  before?: number
  after?: number
  sampleRate?: number
}

/**
The part of a take between the silence at its start and end. A take that
is silent all through gives an empty range at its start.
*/
export const trimRange = (
  data: Float32Array,
  {
    below = 45,
    floor = 0.001,
    before = 0.005,
    after = 0.05,
    sampleRate = 44_100,
  }: TrimOptions = {}
): Range => {
  const peak = loudest(data, { start: 0, end: data.length })
  const threshold = Math.max(floor, peak * 10 ** (-below / 20))
  if (peak <= threshold) {
    return { start: 0, end: 0 }
  }

  let first = 0
  while (first < data.length && Math.abs(data[first]!) < threshold) {
    first++
  }

  let last = data.length - 1
  while (last > first && Math.abs(data[last]!) < threshold) {
    last--
  }

  return {
    start: Math.max(0, first - Math.round(before * sampleRate)),
    end: Math.min(data.length, last + 1 + Math.round(after * sampleRate)),
  }
}

/**
The frame nearest `frame`, within `window` frames either side, where the
wave crosses zero, so a cut there doesn't click. `frame` itself when the
wave doesn't cross nearby.
*/
export const nearestZeroCrossing = (
  data: Float32Array,
  frame: number,
  window = 64
): number => {
  const at = clamp(Math.round(frame), 0, data.length)
  for (let distance = 0; distance <= window; distance++) {
    for (const candidate of [at - distance, at + distance]) {
      if (candidate <= 0 || candidate >= data.length) {
        continue
      }

      const before = data[candidate - 1]!
      const here = data[candidate]!
      if (here === 0 || before < 0 !== here < 0) {
        // Of the two samples either side, the one nearer zero.
        return Math.abs(before) < Math.abs(here) ? candidate - 1 : candidate
      }
    }
  }

  return at
}

export type OnsetOptions = {
  sampleRate?: number
  /**
  From 0 (only the clearest hits) to 1 (every small bump), default 0.5.
  */
  sensitivity?: number
  /**
  The shortest gap between two onsets, in seconds (default 0.06).
  */
  minGap?: number
  /**
  Where to look. The whole take by default.
  */
  range?: Range
}

/**
Whether the jump at `index` is the strongest among its neighbours, `gap`
either side; the first of equal ones wins.
*/
const isStrongest = (
  novelty: readonly number[],
  index: number,
  gap: number
): boolean => {
  const value = novelty[index]!
  const from = Math.max(0, index - gap + 1)
  const to = Math.min(novelty.length, index + gap)
  for (let other = from; other < to; other++) {
    const otherValue = novelty[other]!
    if (otherValue > value || (otherValue === value && other < index)) {
      return false
    }
  }

  return true
}

/**
Where each sound in a take starts: the frames where the level jumps, such as
each hit in a drum loop or each word in a phrase. The start of the range
itself is never listed. Each onset is put a moment before the jump, on a
zero crossing, so cutting there keeps the attack and doesn't click.
*/
export const detectOnsets = (
  data: Float32Array,
  {
    sampleRate = 44_100,
    sensitivity = 0.5,
    minGap = 0.06,
    range = { start: 0, end: data.length },
  }: OnsetOptions = {}
): number[] => {
  const sense = clamp(sensitivity, 0, 1)
  const start = clamp(Math.round(range.start), 0, data.length)
  const end = clamp(Math.round(range.end), start, data.length)
  const hop = Math.max(1, Math.round(sampleRate * 0.005))
  const size = hop * 2
  const levels: number[] = []
  for (let at = start; at + size <= end; at += hop) {
    let sum = 0
    for (let index = at; index < at + size; index++) {
      sum += data[index]! ** 2
    }

    levels.push(10 * Math.log10(sum / size + 1e-12))
  }

  if (levels.length < 2) {
    return []
  }

  let top = -Infinity
  for (const level of levels) {
    top = Math.max(top, level)
  }

  // How much the level must rise over the last 20 ms, and how loud the
  // window must be, both easier as the sensitivity goes up.
  const rise = 12 - 9 * sense
  const quietest = top - (25 + 30 * sense)
  const gap = Math.max(1, Math.round((minGap * sampleRate) / hop))
  const novelty = levels.map((level, index) => {
    if (index === 0 || level < quietest) {
      return 0
    }

    const from = Math.max(0, index - 4)
    let sum = 0
    for (let earlier = from; earlier < index; earlier++) {
      sum += levels[earlier]!
    }

    const jump = level - sum / (index - from)
    return jump >= rise ? jump : 0
  })

  const onsets: number[] = []
  let lastPeak = -gap
  for (let index = 1; index < novelty.length; index++) {
    if (
      novelty[index] === 0 ||
      !isStrongest(novelty, index, gap) ||
      index - lastPeak < gap
    ) {
      continue
    }

    lastPeak = index
    // The jump is somewhere in this window: find where the sound first gets
    // near its level there, and start a millisecond before that.
    const windowStart = start + index * hop
    const windowEnd = Math.min(end, windowStart + size + hop)
    let windowPeak = 0
    for (let at = windowStart; at < windowEnd; at++) {
      windowPeak = Math.max(windowPeak, Math.abs(data[at]!))
    }

    let rising = windowStart
    while (
      rising < windowEnd - 1 &&
      Math.abs(data[rising]!) < windowPeak * 0.2
    ) {
      rising++
    }

    const placed = nearestZeroCrossing(
      data,
      Math.max(start, rising - Math.round(sampleRate * 0.001)),
      Math.round(sampleRate * 0.0005)
    )
    if (placed - start >= gap * hop * 0.5 && placed < end) {
      onsets.push(placed)
    }
  }

  return onsets.slice(0, MAX_SLICES - 1)
}

/**
Markers that cut `range` into `count` equal slices, on zero crossings when
`data` is given.
*/
export const evenMarkers = (
  range: Range,
  count: number,
  data?: Float32Array
): number[] => {
  const slices = clamp(Math.round(count), 1, MAX_SLICES)
  const length = range.end - range.start
  const markers: number[] = []
  for (let index = 1; index < slices; index++) {
    const at = range.start + Math.round((length * index) / slices)
    markers.push(data ? nearestZeroCrossing(data, at, 32) : at)
  }

  return normalizeMarkers(markers, range)
}

/**
Markers sorted, without repeats, and inside the range (its start is
always a slice start, so it isn't a marker).
*/
export const normalizeMarkers = (
  markers: readonly number[],
  range: Range
): number[] =>
  [...new Set(markers.map((marker) => Math.round(marker)))]
    .filter((marker) => marker > range.start && marker < range.end)
    .toSorted((a, b) => a - b)
    .slice(0, MAX_SLICES - 1)

/**
The slices that markers cut a range into, in order.
*/
export const slicesOf = (range: Range, markers: readonly number[]): Range[] => {
  if (range.end <= range.start) {
    return []
  }

  const starts = [range.start, ...normalizeMarkers(markers, range)]
  return starts.map((start, index) => ({
    start,
    end: starts[index + 1] ?? range.end,
  }))
}

/**
The index of the slice holding `frame`, or -1 when it is outside them all.
*/
export const sliceIndexAt = (slices: readonly Range[], frame: number): number =>
  slices.findIndex((slice) => frame >= slice.start && frame < slice.end)

/**
Markers with one more at `frame`, unless it is outside the range, too close
to another (`minGap` frames, default 32) or there are already as many
slices as `MAX_SLICES` allows.
*/
export const addMarker = (
  markers: readonly number[],
  frame: number,
  range: Range,
  minGap = 32
): number[] => {
  const at = Math.round(frame)
  const current = normalizeMarkers(markers, range)
  if (
    at - range.start < minGap ||
    range.end - at < minGap ||
    current.length >= MAX_SLICES - 1 ||
    current.some((marker) => Math.abs(marker - at) < minGap)
  ) {
    return current
  }

  return normalizeMarkers([...current, at], range)
}

/**
Markers without the one nearest `frame`.
*/
export const removeNearestMarker = (
  markers: readonly number[],
  frame: number
): number[] => {
  if (markers.length === 0) {
    return []
  }

  let nearest = 0
  for (const [index, marker] of markers.entries()) {
    if (Math.abs(marker - frame) < Math.abs(markers[nearest]! - frame)) {
      nearest = index
    }
  }

  return markers.filter((_, index) => index !== nearest)
}

export type CutOptions = {
  sampleRate?: number
  /**
  Seconds faded in and out at the edges, so a slice never clicks (default
  0.001 and 0.004). Use 0 to leave an edge alone.
  */
  fadeIn?: number
  fadeOut?: number
}

/**
A copy of one stretch of a take, with soft edges.
*/
export const cutSlice = (
  data: Float32Array,
  range: Range,
  { sampleRate = 44_100, fadeIn = 0.001, fadeOut = 0.004 }: CutOptions = {}
): Float32Array => {
  const start = clamp(Math.round(range.start), 0, data.length)
  const end = clamp(Math.round(range.end), start, data.length)
  const slice = data.slice(start, end)
  const inFrames = Math.min(slice.length, Math.round(fadeIn * sampleRate))
  const outFrames = Math.min(slice.length, Math.round(fadeOut * sampleRate))
  for (let index = 0; index < inFrames; index++) {
    slice[index]! *= index / inFrames
  }

  for (let index = 0; index < outFrames; index++) {
    slice[slice.length - 1 - index]! *= index / outFrames
  }

  return slice
}

/**
The highest and lowest sample in each of `columns` equal parts of a range,
for drawing a waveform.
*/
export const waveformPeaks = (
  data: Float32Array,
  range: Range,
  columns: number
): Array<{ min: number; max: number }> => {
  const count = Math.max(0, Math.floor(columns))
  const start = clamp(range.start, 0, data.length)
  const end = clamp(range.end, start, data.length)
  const peaks: Array<{ min: number; max: number }> = []
  for (let column = 0; column < count; column++) {
    const from = start + Math.floor(((end - start) * column) / count)
    const to = Math.max(
      from + 1,
      start + Math.floor(((end - start) * (column + 1)) / count)
    )
    let min = 0
    let max = 0
    for (let index = from; index < Math.min(to, end); index++) {
      const value = data[index]!
      if (value < min) {
        min = value
      }

      if (value > max) {
        max = value
      }
    }

    peaks.push({ min, max })
  }

  return peaks
}

/**
The environment variable that moves the shared slices folder.
*/
export const SLICES_DIR_VARIABLE = 'TSOUNDKIT_SLICES_DIR'

/**
Where saved slice sets live, shared by every app so slices cut in one can
be played in another: `$TSOUNDKIT_SLICES_DIR` where that is set to an
absolute path, otherwise a `slices` folder in tSoundKit's config folder
(`~/.config/tsoundkit/slices` on Linux).
*/
export const slicesDirectory = (options: ConfigPlaceOptions = {}): string => {
  const environment = options.environment ?? process.env
  const platform = options.platform ?? process.platform
  const paths = platform === 'win32' ? path.win32 : path.posix
  const override = environment[SLICES_DIR_VARIABLE]
  return override !== undefined && override !== '' && paths.isAbsolute(override)
    ? override
    : paths.join(configDirectory('tsoundkit', options), 'slices')
}

/**
The file in a slice set's folder that lists its slices.
*/
export const SLICES_FILE = 'slices.json'

/**
The whole recording a set was cut from, kept so it can be cut again.
*/
export const TAKE_FILE = 'take.wav'

/**
How a set is meant to be played: `hits` are one-shots for pads, like a
chopped drum loop; `instrument` is a set of notes to play from a keyboard,
pitched up and down from each slice's own note.
*/
export type SliceKind = 'hits' | 'instrument'

export const SLICE_KINDS: readonly SliceKind[] = ['hits', 'instrument']

/**
One slice in `slices.json`: its file, where it was cut from in the take, the
MIDI note it sounds at, where that is known, and the part of it that repeats
while a key is held, where one is marked.
*/
export type SliceEntry = {
  file: string
  note?: number
  /**
  Where the slice's loop starts and ends, in frames from the start of the
  slice's own file (not the take): `loopStart` up to, not including,
  `loopEnd`. Both or neither.
  */
  loopStart?: number
  loopEnd?: number
} & Range

/**
What `slices.json` holds.
*/
export type SliceManifest = {
  format: 'tsoundkit-slices'
  version: 1
  name: string
  sampleRate: number
  /**
  The take's file, and the part of it that was kept.
  */
  take: string
  trim: Range
  slices: SliceEntry[]
  /**
  How the set is meant to be played. Sets saved before this was kept have
  none, and are played as hits.
  */
  kind?: SliceKind
}

/**
A MIDI note number, 0 to 127.
*/
export const isMidiNote = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= 127

/**
Names Windows keeps for devices, which no file or folder can have there.
*/
const RESERVED_NAMES = /^(?:con|prn|aux|nul|com\d|lpt\d)$/v

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })

/**
Longest a safe name gets, in characters as they are seen.
*/
export const SAFE_NAME_LENGTH = 40

/**
A name made safe for a file or folder on macOS, Linux and Windows: letters
and digits in any script (with their accents and marks), `-` and `_`, lower
case, spaces turned to `-`, no more than 40 characters. Everything else goes:
punctuation such as `/ \ : * ? " < > |` and `.`, control characters, and
emoji and other symbols. A name Windows keeps for a device, such as `con`,
gets a `_` after it. `fallback` ("sample") when nothing is left.
*/
export const safeName = (name: string, fallback = 'sample'): string => {
  const cleaned = name
    .normalize('NFKC')
    .replaceAll(/[^\s\p{Letter}\p{Mark}\p{Number}\-_]/gv, '')
    .trim()
    .replaceAll(/[\s_]+/gv, '-')
    .replaceAll(/-+/gv, '-')
    .replaceAll(/^[\p{Mark}\-]+|-$/gv, '')
    .toLowerCase()
  const short = [...graphemes.segment(cleaned)]
    .slice(0, SAFE_NAME_LENGTH)
    .map(({ segment }) => segment)
    .join('')
    .replace(/-$/v, '')
  if (short === '') {
    return fallback
  }

  return RESERVED_NAMES.test(short) ? `${short}_` : short
}

/**
A slice's file name: `01.wav`, `02.wav`, ..., so they sort in order.
*/
export const sliceFileName = (index: number): string =>
  `${String(index + 1).padStart(2, '0')}.wav`

export type SaveSliceSetOptions = {
  /**
  Where to make the set's folder. Defaults to `slicesDirectory()`.
  */
  directory?: string
  /**
  Replace a set of the same name instead of picking a free name.
  */
  replace?: boolean
  /**
  How the set is meant to be played. Left out of `slices.json` when not
  given.
  */
  kind?: SliceKind
  /**
  The MIDI note each slice sounds at, in order, where it's known. Others are
  left out.
  */
  notes?: ReadonlyArray<number | undefined>
  /**
  The loop of each slice, in order, in frames from the slice's own start,
  where one is marked. A loop that doesn't fit inside its slice is left out.
  */
  loops?: ReadonlyArray<Range | undefined>
} & Pick<CutOptions, 'fadeIn' | 'fadeOut'>

export type SavedSliceSet = {
  name: string
  folder: string
  manifest: SliceManifest
}

const exists = (file: string) => {
  try {
    fs.lstatSync(file)
    return true
  } catch {
    return false
  }
}

/**
The folder name `saveSliceSet` will give a set called `name`, without saving
anything, so an app can show it before the set is saved: `name` made safe,
then `-2`, `-3` and so on past folders already there, unless `replace` is
set.
*/
export const sliceSetName = (
  name: string,
  {
    directory = slicesDirectory(),
    replace = false,
  }: Pick<SaveSliceSetOptions, 'directory' | 'replace'> = {}
): string => {
  const base = safeName(name)
  if (replace) {
    return base
  }

  let candidate = base
  for (let count = 2; exists(path.join(directory, candidate)); count++) {
    candidate = `${base}-${count}`
  }

  return candidate
}

/**
The take a set is saved from.
*/
export type SliceSetTake = {
  data: Float32Array
  sampleRate: number
  trim: Range
  markers: readonly number[]
}

/**
The take's trim, kept inside the take. Throws when nothing is left.
*/
const trimOf = (take: SliceSetTake): Range => {
  const trim = {
    start: clamp(Math.round(take.trim.start), 0, take.data.length),
    end: clamp(Math.round(take.trim.end), 0, take.data.length),
  }
  if (trim.end <= trim.start) {
    throw new Error('nothing to save: the take is empty')
  }

  return trim
}

/**
One slice's file and its entry in `slices.json`.
*/
const sliceFile = (
  take: SliceSetTake,
  slice: Range,
  index: number,
  {
    fadeIn,
    fadeOut,
    notes = [],
    loops = [],
    level,
  }: SaveSliceSetOptions & { level?: number }
): { file: string; wav: Uint8Array; entry: SliceEntry } => {
  const file = sliceFileName(index)
  const sound = cutSlice(take.data, slice, {
    sampleRate: take.sampleRate,
    fadeIn,
    fadeOut,
  })
  if (level !== undefined) {
    // An indexed loop, as the take can be minutes long.
    // eslint-disable-next-line unicorn/no-for-loop
    for (let at = 0; at < sound.length; at++) {
      sound[at]! *= level
    }
  }

  const wav = encodeWav(sound, take.sampleRate)
  const note = notes[index]
  const loop = loops[index]
  return {
    file,
    wav,
    entry: {
      file,
      ...slice,
      ...(isMidiNote(note) && { note }),
      ...(loop !== undefined &&
        isLoopIn(loop.start, loop.end, slice.end - slice.start) && {
          loopStart: loop.start,
          loopEnd: loop.end,
        }),
    },
  }
}

const manifestText = (manifest: SliceManifest): string =>
  JSON.stringify(manifest, undefined, 2) + '\n'

const SLICE_WAV = /^\d+\.wav$/v

/**
Save a take and its slices in a folder of their own: the whole take as
`take.wav`, each slice as `01.wav`, `02.wav`, ..., and `slices.json` listing
them. A folder of the same name is left alone, and the set goes in
`name-2`, `name-3` and so on, unless `replace` is set. Each file is written
in one step, so a crash never leaves half a file. `saveSliceSetAsync` does
the same without holding up the sound.
*/
export const saveSliceSet = (
  name: string,
  take: SliceSetTake,
  options: SaveSliceSetOptions = {}
): SavedSliceSet => {
  const { directory = slicesDirectory(), replace = false, kind } = options
  const base = safeName(name)
  const trim = trimOf(take)
  fs.mkdirSync(directory, { recursive: true })
  let folderName = base
  let folder = path.join(directory, folderName)
  if (replace) {
    fs.mkdirSync(folder, { recursive: true })
    for (const file of fs.readdirSync(folder)) {
      if (SLICE_WAV.test(file)) {
        fs.rmSync(path.join(folder, file))
      }
    }
  } else {
    for (let count = 2; ; count++) {
      try {
        fs.mkdirSync(folder)
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw error
        }
      }

      folderName = `${base}-${count}`
      folder = path.join(directory, folderName)
    }
  }

  const slices = slicesOf(trim, take.markers)
  writeFileAtomic(
    path.join(folder, TAKE_FILE),
    encodeWav(take.data, take.sampleRate)
  )
  const listed: SliceManifest['slices'] = []
  for (const [index, slice] of slices.entries()) {
    const { file, wav, entry } = sliceFile(take, slice, index, options)
    writeFileAtomic(path.join(folder, file), wav)
    listed.push(entry)
  }

  const manifest: SliceManifest = {
    format: 'tsoundkit-slices',
    version: 1,
    name: folderName,
    sampleRate: take.sampleRate,
    take: TAKE_FILE,
    trim,
    slices: listed,
    ...(kind !== undefined && { kind }),
  }
  writeFileAtomic(path.join(folder, SLICES_FILE), manifestText(manifest))
  return { name: folderName, folder, manifest }
}

/**
`saveSliceSet` without holding up the main thread, for a save started with
a key while the sound plays on: the files are written in the background,
and the work of cutting each slice waits its turn between them, so the
sound and the keys keep going. The folder, its name and `slices.json` come
out the same. Don't start two saves of one name at once.

```ts
messages.notice('Saving…', { lasting: true })
const saved = await saveSliceSetAsync('drum-loop', take, { kind: 'hits' })
messages.notice(`Saved ${saved.name}`)
```
*/
export const saveSliceSetAsync = async (
  name: string,
  take: SliceSetTake,
  options: SaveSliceSetOptions = {}
): Promise<SavedSliceSet> => {
  const { directory = slicesDirectory(), replace = false, kind } = options
  const base = safeName(name)
  const trim = trimOf(take)
  await fs.promises.mkdir(directory, { recursive: true })
  let folderName = base
  let folder = path.join(directory, folderName)
  if (replace) {
    await fs.promises.mkdir(folder, { recursive: true })
    const files = await fs.promises.readdir(folder)
    await Promise.all(
      files
        .filter((file) => SLICE_WAV.test(file))
        .map(async (file) => fs.promises.rm(path.join(folder, file)))
    )
  } else {
    for (let count = 2; ; count++) {
      try {
        // eslint-disable-next-line no-await-in-loop -- one name at a time
        await fs.promises.mkdir(folder)
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw error
        }
      }

      folderName = `${base}-${count}`
      folder = path.join(directory, folderName)
    }
  }

  const slices = slicesOf(trim, take.markers)
  await nextTurn()
  await writeFileAtomicAsync(
    path.join(folder, TAKE_FILE),
    encodeWav(take.data, take.sampleRate)
  )
  const listed: SliceManifest['slices'] = []
  for (const [index, slice] of slices.entries()) {
    // Let the sound and the keys have a turn before each slice is cut.
    // eslint-disable-next-line no-await-in-loop -- one slice at a time
    await nextTurn()
    const { file, wav, entry } = sliceFile(take, slice, index, options)
    // eslint-disable-next-line no-await-in-loop -- as above
    await writeFileAtomicAsync(path.join(folder, file), wav)
    listed.push(entry)
  }

  const manifest: SliceManifest = {
    format: 'tsoundkit-slices',
    version: 1,
    name: folderName,
    sampleRate: take.sampleRate,
    take: TAKE_FILE,
    trim,
    slices: listed,
    ...(kind !== undefined && { kind }),
  }
  await writeFileAtomicAsync(
    path.join(folder, SLICES_FILE),
    manifestText(manifest)
  )
  return { name: folderName, folder, manifest }
}

export type StagedSaveOptions = SaveSliceSetOptions & {
  /**
  Stop the save. Up to the moment the set is put in place it is undone, and
  the folders are left as they were; after that it finishes.
  */
  signal?: AbortSignal
  /**
  Turn the take up or down before it is saved (default 1), with each sample
  kept within full scale. `clipped` counts the samples in the trim that were
  past it.
  */
  gain?: number
  /**
  Each slice's own level, in order: a slice with one is cut from the take as
  given, before `gain`, and turned up or down by it, as when each slice is
  levelled on its own. The others are cut from the take at `gain`.
  */
  sliceGains?: ReadonlyArray<number | undefined>
}

export type StagedSliceSet = SavedSliceSet & {
  /**
  Every file written: `take.wav`, the slices, then `slices.json`.
  */
  files: string[]
  /**
  Samples in the trim pushed past full scale by `gain`.
  */
  clipped: number
}

/**
How a save's staging folder starts: hidden, with the process that made it.
*/
const STAGING_PREFIX = '.tsoundkit-saving-'
const STAGING = /^\.tsoundkit-saving-(?<pid>\d+)-/v

/**
How many samples are worked through between turns.
*/
const SAMPLES_PER_TURN = 262_144

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
Remove staging folders left by saves whose process has gone, as one ended
by a crash or a second Ctrl+C.
*/
const sweepStaging = (directory: string) => {
  for (const name of fs.readdirSync(directory)) {
    const pid = Number(STAGING.exec(name)?.groups?.['pid'])
    if (Number.isSafeInteger(pid) && pid !== process.pid && !isRunning(pid)) {
      fs.rmSync(path.join(directory, name), { recursive: true, force: true })
    }
  }
}

/**
Let other work have a turn, then stop if the save was cancelled.
*/
const turn = async (signal: AbortSignal | undefined) => {
  await nextTurn()
  signal?.throwIfAborted()
}

/**
`data` at `gain`, kept within full scale, a stretch at a time, and how many
samples in `trim` were past it. At a gain of 1 the take is used as it is.
*/
const atGain = async (
  data: Float32Array,
  gain: number,
  trim: Range,
  signal: AbortSignal | undefined
): Promise<{ data: Float32Array; clipped: number }> => {
  if (gain === 1) {
    return { data, clipped: 0 }
  }

  const louder = new Float32Array(data.length)
  let clipped = 0
  for (let from = 0; from < data.length; from += SAMPLES_PER_TURN) {
    const to = Math.min(data.length, from + SAMPLES_PER_TURN)
    for (let index = from; index < to; index++) {
      const value = data[index]! * gain
      if (Math.abs(value) > 1 && index >= trim.start && index < trim.end) {
        clipped++
      }

      louder[index] = clamp(value, -1, 1)
    }

    // eslint-disable-next-line no-await-in-loop -- a stretch at a time
    await turn(signal)
  }

  return { data: louder, clipped }
}

/**
`encodeWav`, a stretch at a time: the same bytes, as the dither carries on
from one stretch to the next.
*/
const encodeWavInTurns = async (
  samples: Float32Array,
  sampleRate: number,
  signal: AbortSignal | undefined
): Promise<Uint8Array> => {
  const header = encodeWav(new Float32Array(0), sampleRate)
  const bytes = new Uint8Array(header.length + samples.length * 2)
  bytes.set(header)
  const view = new DataView(bytes.buffer)
  view.setUint32(4, bytes.length - 8, true)
  view.setUint32(40, samples.length * 2, true)
  const encoder = new Pcm16Encoder()
  for (let from = 0; from < samples.length; from += SAMPLES_PER_TURN) {
    const to = Math.min(samples.length, from + SAMPLES_PER_TURN)
    bytes.set(
      encoder.encode(samples.subarray(from, to)),
      header.length + from * 2
    )
    // eslint-disable-next-line no-await-in-loop -- a stretch at a time
    await turn(signal)
  }

  return bytes
}

/**
Put a staged set in `folder`, a folder just made for it and still empty:
renamed over it in one step where the system allows, as Linux and macOS do.
*/
const moveInto = (staging: string, folder: string) => {
  try {
    fs.renameSync(staging, folder)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'ENOTEMPTY') {
      throw error
    }

    // Windows won't rename over a folder, even an empty one.
    fs.rmdirSync(folder)
    fs.renameSync(staging, folder)
  }
}

/**
Make the folder for a new set, as `saveSliceSet` does: `base`, or `base-2`,
`base-3` and so on past folders already there. Gives back its name.
*/
const reserveFolder = (directory: string, base: string): string => {
  let name = base
  for (let count = 2; ; count++) {
    try {
      fs.mkdirSync(path.join(directory, name))
      return name
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }

    name = `${base}-${count}`
  }
}

/**
Put a staged set's files in the set it replaces. The old `slices.json` goes
first, so the folder is never a set with some of its files swapped, and the
new one is written after.
*/
const swapInto = (staging: string, folder: string, files: string[]) => {
  fs.mkdirSync(folder, { recursive: true })
  fs.rmSync(path.join(folder, SLICES_FILE), { force: true })
  for (const file of fs.readdirSync(folder)) {
    if (SLICE_WAV.test(file)) {
      fs.rmSync(path.join(folder, file))
    }
  }

  for (const file of files) {
    fs.renameSync(path.join(staging, file), path.join(folder, file))
  }

  fs.rmSync(staging, { recursive: true, force: true })
}

/**
`saveSliceSet` as the `saveSliceSet` job of `@gfargo/tsoundkit/worker` runs
it; use the job rather than calling this, so the work is off the main
thread. The files come out byte for byte the same, in a folder named the
same way, and a folder of the same name is never written over unless
`replace` is set.

The set is written to a hidden folder beside the others first and put in
place at the end, with `slices.json` last, so it appears whole or not at
all: a save cancelled, failed or ended with the process leaves no set
behind, and a staging folder left by a process that has gone is removed by
the next save. Between files, and every so often within a long one, it
gives other work a turn and looks at `signal`.
*/
export const saveSliceSetStaged = async (
  name: string,
  take: SliceSetTake,
  options: StagedSaveOptions = {}
): Promise<StagedSliceSet> => {
  const {
    directory = slicesDirectory(),
    replace = false,
    kind,
    signal,
    gain = 1,
    sliceGains = [],
  } = options
  const base = safeName(name)
  const trim = trimOf(take)
  signal?.throwIfAborted()
  fs.mkdirSync(directory, { recursive: true })
  sweepStaging(directory)
  const staging = path.join(
    directory,
    `${STAGING_PREFIX}${process.pid}-${randomUUID()}`
  )
  fs.mkdirSync(staging)
  let reserved: string | undefined
  try {
    const louder = await atGain(take.data, gain, trim, signal)
    const slices = slicesOf(trim, take.markers)
    await writeFileAtomicAsync(
      path.join(staging, TAKE_FILE),
      await encodeWavInTurns(louder.data, take.sampleRate, signal)
    )
    const names = [TAKE_FILE]
    const listed: SliceManifest['slices'] = []
    for (const [index, slice] of slices.entries()) {
      // eslint-disable-next-line no-await-in-loop -- one slice at a time
      await turn(signal)
      const level = sliceGains[index]
      const { file, wav, entry } = sliceFile(
        level === undefined ? { ...take, data: louder.data } : take,
        slice,
        index,
        { ...options, level }
      )
      // eslint-disable-next-line no-await-in-loop -- as above
      await writeFileAtomicAsync(path.join(staging, file), wav)
      names.push(file)
      listed.push(entry)
    }

    await turn(signal)
    // From here on nothing waits, so the save can't be cancelled halfway.
    let folderName = base
    let folder = path.join(directory, folderName)
    if (replace) {
      swapInto(staging, folder, names)
    } else {
      folderName = reserveFolder(directory, base)
      folder = path.join(directory, folderName)
      reserved = folder
      moveInto(staging, folder)
    }

    const manifest: SliceManifest = {
      format: 'tsoundkit-slices',
      version: 1,
      name: folderName,
      sampleRate: take.sampleRate,
      take: TAKE_FILE,
      trim,
      slices: listed,
      ...(kind !== undefined && { kind }),
    }
    writeFileAtomic(path.join(folder, SLICES_FILE), manifestText(manifest))
    reserved = undefined
    return {
      name: folderName,
      folder,
      manifest,
      files: [...names, SLICES_FILE].map((file) => path.join(folder, file)),
      clipped: louder.clipped,
    }
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true })
    if (reserved !== undefined) {
      fs.rmSync(reserved, { recursive: true, force: true })
    }

    throw error
  }
}

const isRange = (value: unknown): value is Range =>
  typeof value === 'object' &&
  value !== null &&
  Number.isSafeInteger((value as Range).start) &&
  Number.isSafeInteger((value as Range).end) &&
  (value as Range).start >= 0 &&
  (value as Range).end >= (value as Range).start

/**
The fewest frames a loop can hold.
*/
const MIN_LOOP_FRAMES = 2

/**
Whether `start` to `end` is a loop that fits in a slice `length` frames long.
*/
const isLoopIn = (start: unknown, end: unknown, length: number): boolean =>
  Number.isSafeInteger(start) &&
  Number.isSafeInteger(end) &&
  (start as number) >= 0 &&
  (end as number) - (start as number) >= MIN_LOOP_FRAMES &&
  (end as number) <= length

const isPlainFile = (name: unknown): name is string =>
  typeof name === 'string' &&
  name !== '' &&
  !name.includes('/') &&
  !name.includes('\\') &&
  name !== '.' &&
  name !== '..'

/**
Read a set's `slices.json`. Throws with a short reason: `not a slice set`,
`slices.json is broken`, or what is wrong in it. File names in it must be
plain names in the set's own folder. A `kind` or `note` it doesn't know, or a
loop that doesn't fit inside its slice, is left out, so a set made by a newer
app still opens.
*/
export const readSliceManifest = (folder: string): SliceManifest => {
  let text: string
  try {
    text = fs.readFileSync(path.join(folder, SLICES_FILE), 'utf8')
  } catch {
    throw new Error('not a slice set')
  }

  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\u{FEFF}/v, ''))
  } catch {
    throw new Error(`${SLICES_FILE} is broken`)
  }

  const manifest = value as Partial<SliceManifest>
  if (
    typeof value !== 'object' ||
    value === null ||
    manifest.format !== 'tsoundkit-slices'
  ) {
    throw new Error('not a slice set')
  }

  if (manifest.version !== 1) {
    throw new Error(`made by a newer version (${String(manifest.version)})`)
  }

  if (
    typeof manifest.sampleRate !== 'number' ||
    !Number.isFinite(manifest.sampleRate) ||
    manifest.sampleRate <= 0 ||
    !isPlainFile(manifest.take) ||
    !isRange(manifest.trim) ||
    !Array.isArray(manifest.slices) ||
    manifest.slices.length > MAX_SLICES ||
    manifest.slices.some(
      (slice: unknown) =>
        !(isRange(slice) && isPlainFile((slice as { file?: unknown }).file))
    )
  ) {
    throw new Error(`${SLICES_FILE} is broken`)
  }

  const kind = SLICE_KINDS.find((known) => known === manifest.kind)
  return {
    format: 'tsoundkit-slices',
    version: 1,
    name:
      typeof manifest.name === 'string' ? manifest.name : path.basename(folder),
    sampleRate: manifest.sampleRate,
    take: manifest.take,
    trim: manifest.trim,
    slices: manifest.slices.map(
      ({ file, start, end, note, loopStart, loopEnd }) => ({
        file,
        start,
        end,
        ...(isMidiNote(note) && { note }),
        ...(isLoopIn(loopStart, loopEnd, end - start) && {
          loopStart: loopStart!,
          loopEnd: loopEnd!,
        }),
      })
    ),
    ...(kind !== undefined && { kind }),
  }
}

export type LoadedSlice = {
  /**
  "1", "2", ... in order.
  */
  name: string
  file: string
  /**
  Mono at the rate asked for, with soft edges.
  */
  sound: Float32Array
  /**
  The MIDI note it sounds at, where that is known.
  */
  note?: number
  /**
  The part that repeats while a key is held, in frames of `sound` (at the
  rate asked for), where the set marks one.
  */
  loop?: Range
}

export type LoadedSliceSet = {
  name: string
  folder: string
  /**
  How the set is meant to be played: `hits` when its `slices.json` doesn't
  say.
  */
  kind: SliceKind
  slices: LoadedSlice[]
  /**
  Slices that couldn't be read, with why. The rest still load.
  */
  problems: string[]
}

/**
A loop moved to a sound resampled by `scale`, kept inside its `length`
frames. Undefined when too little of it is left.
*/
const loopAtRate = (
  { start, end }: Range,
  scale: number,
  length: number
): Range | undefined => {
  const moved = {
    start: Math.round(start * scale),
    end: Math.min(length, Math.round(end * scale)),
  }
  return moved.end - moved.start >= MIN_LOOP_FRAMES ? moved : undefined
}

/**
A saved set's slices, ready to play at `sampleRate`: for pads, a sample
track or a keyboard. A slice file that is missing or broken is skipped and
named in `problems`.
*/
export const loadSliceSet = (
  folder: string,
  sampleRate: number
): LoadedSliceSet => {
  const manifest = readSliceManifest(folder)
  const slices: LoadedSlice[] = []
  const problems: string[] = []
  for (const [index, slice] of manifest.slices.entries()) {
    const file = path.join(folder, slice.file)
    try {
      const sound = loadOneShot(file, sampleRate, {
        maxSeconds: TAKE_MAX_SECONDS,
        maxBytes: TAKE_MAX_BYTES,
        fadeIn: 0,
        fadeOut: 0,
      })
      const loop =
        slice.loopStart === undefined || slice.loopEnd === undefined
          ? undefined
          : loopAtRate(
              { start: slice.loopStart, end: slice.loopEnd },
              sampleRate / manifest.sampleRate,
              sound.length
            )
      slices.push({
        name: String(index + 1),
        file,
        sound,
        ...(slice.note !== undefined && { note: slice.note }),
        ...(loop !== undefined && { loop }),
      })
    } catch (error) {
      problems.push(`${slice.file}: ${fileReason(error)}`)
    }
  }

  return {
    name: manifest.name,
    folder,
    kind: manifest.kind ?? 'hits',
    slices,
    problems,
  }
}

export type SliceSetEntry = {
  name: string
  folder: string
  slices: number
  /**
  How the set is meant to be played: `hits` when its `slices.json` doesn't
  say.
  */
  kind: SliceKind
  modified: Date
}

/**
The saved sets in `directory`, newest first. Folders that aren't sets, or
whose `slices.json` is broken, are left out.
*/
export const listSliceSets = (
  directory: string = slicesDirectory()
): SliceSetEntry[] => {
  let names: string[]
  try {
    names = fs.readdirSync(directory)
  } catch {
    return []
  }

  const sets: SliceSetEntry[] = []
  for (const name of names) {
    const folder = path.join(directory, name)
    try {
      const manifest = readSliceManifest(folder)
      sets.push({
        name,
        folder,
        slices: manifest.slices.length,
        kind: manifest.kind ?? 'hits',
        modified: fs.statSync(path.join(folder, SLICES_FILE)).mtime,
      })
    } catch {
      // Not a set.
    }
  }

  return sets.toSorted((a, b) => {
    const newer = b.modified.getTime() - a.modified.getTime()
    return newer === 0 ? a.name.localeCompare(b.name) : newer
  })
}

export type TakeOptions = {
  /**
  The longest file taken, in seconds (default 600).
  */
  maxSeconds?: number
  /**
  Bigger files aren't read at all (default 256 MiB).
  */
  maxBytes?: number
}

export type LoadedTake = {
  data: Float32Array
  sampleRate: number
}

/**
A WAV file to cut up, mixed to mono at its own rate. Unlike `loadOneShot`
it takes long files, up to `maxSeconds`. Throws with a short reason: `not
found`, `not a file`, `too big`, `longer than 600 seconds`, or what
`decodeWav` says.
*/
export const loadTake = (
  file: string,
  { maxSeconds = TAKE_MAX_SECONDS, maxBytes = TAKE_MAX_BYTES }: TakeOptions = {}
): LoadedTake => {
  let stats: fs.Stats
  try {
    stats = fs.statSync(file)
  } catch {
    throw new Error('not found')
  }

  if (!stats.isFile()) {
    throw new Error('not a file')
  }

  if (stats.size > maxBytes) {
    throw new Error('too big')
  }

  const bytes = fs.readFileSync(file)
  const info = readWavInfo(bytes)
  if (info.seconds > maxSeconds) {
    throw new Error(`longer than ${maxSeconds} seconds`)
  }

  const { data, sampleRate } = decodeWav(bytes)
  return { data, sampleRate }
}

/**
Whether a folder is a saved slice set.
*/
export const isSliceSet = (folder: string): boolean =>
  exists(path.join(folder, SLICES_FILE))
