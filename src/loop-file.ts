import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
  Autosaver,
  keepAside as keepFileAside,
  type SaveTimers,
} from './autosave.js'
import { configDirectory } from './settings.js'
import {
  barTicksFor,
  BEATS_PER_BAR,
  MAX_BEATS_PER_BAR,
  MAX_TEMPO,
  MIN_BEATS_PER_BAR,
  MIN_TEMPO,
  PPQ,
  QUANTIZE_STEPS,
  type Looper,
  type Quantize,
} from './looper.js'
import { fileReason } from './text.js'

/**
The loop kept between sessions: saved in the config folder as you go and
when quitting, and offered again at the next start.
*/

/**
The file's name in the app's config folder.
*/
export const LOOP_FILE = 'loop.json'

/**
The file's format, so a later version can read an older file, as tPiano
numbered it. Version 1 has the notes and the loop's length in 4/4 bars.
Version 2 keeps each note's sound; a version 1 note has none and plays on
whichever sound the keys play. Version 3 keeps the beats to a bar, as the
length is kept in bars; an older file's loop is in 4/4.

An app reads the versions its `LoopFormat` can hold: version 1 alone with
none, up to 3 with `meter` or `sound`. A newer file is one it can't open
without losing what it holds, so it says so and keeps the file aside
rather than saving it back without the rest.
*/
export const VERSION = 3

/**
The most bars a kept loop can have: far more than anyone records, but a
limit, so a broken file can't ask for a huge loop.
*/
const MAX_BARS = 1024

/**
The most loops a file can hold, for the same reason.
*/
const MAX_SLOTS = 64

/**
One kept note: where it starts in the loop and for how long, in ticks, and
the sound it was played on, if it was kept with one.
*/
export type KeptNote<Sound = never> = {
  midi: number
  tick: number
  length: number
  velocity: number
  sound?: Sound
}

/**
A loop as it's kept: its notes in layers, oldest first, and the tempo, grid,
click and beats to a bar it was played with.
*/
export type KeptLoop<Sound = never> = {
  tempo: number
  quantize: Quantize
  click: boolean
  /**
  Beats to a bar. A loop without is in 4/4.
  */
  beatsPerBar?: number
  /**
  The loop's length in ticks: a whole number of bars.
  */
  loopTicks: number
  layers: Array<Array<KeptNote<Sound>>>
  /**
  Which of the looper's loops this is, from 0, and the others that have
  notes. An older version opens this loop alone.
  */
  slot?: number
  others?: Array<KeptSlot<Sound>>
}

/**
One of the loops kept beside the one that was played last.
*/
export type KeptSlot<Sound = never> = Pick<
  KeptLoop<Sound>,
  'beatsPerBar' | 'loopTicks' | 'layers'
> & { slot: number }

/**
How a note's sound is kept in the file, beside its other fields.
*/
export type LoopSounds<Sound> = {
  /**
  A sound as fields of its note, such as `{ sound: 'pad' }` or
  `{ sound: 'sampled', set: 'hum', mode: 'keys' }`. A field left undefined
  isn't written.
  */
  write(
    sound: Sound
  ): Readonly<Record<string, string | number | boolean | undefined>>
  /**
  A note's sound from its fields, or undefined for a note kept without
  one. Throws an error that says what's wrong, for a sound the app can't
  play: the loop is then broken.
  */
  read(note: Readonly<Record<string, unknown>>): Sound | undefined
}

/**
What an app keeps in its loop file beyond the notes, and how it words the
file's problems. Without one, a file is what tSynth keeps: version 1, in
4/4, with notes of MIDI 0 to 127 and no sounds.
*/
export type LoopFormat<Sound = never> = {
  /**
  The app's name, for a file from a newer version: "it was saved by a newer
  tPiano". "a newer version" by default.
  */
  app?: string
  /**
  Keep the beats to a bar in every file (version 3), and read a loop kept
  without them as 4/4 with `beatsPerBar: 4`. Without it, only a loop in
  another time signature keeps them.
  */
  meter?: boolean
  /**
  How each note's sound is kept. Without it, notes keep no sound.
  */
  sound?: LoopSounds<Sound>
  /**
  The lowest and highest notes a kept loop can have, as MIDI. 0 to 127 by
  default.
  */
  midi?: { lowest: number; highest: number }
  /**
  A file that isn't a loop is copied aside as `loop.broken-DATE.json` (the
  kit's `keepAside`), as tPiano does and the other saved files are, rather
  than to `loop.json.bak`.
  */
  brokenCopies?: boolean
}

/**
Where the loop is kept: the app's config folder, as the settings file.
*/
export const loopPath = (
  app: string,
  options?: Parameters<typeof configDirectory>[1]
): string => path.join(configDirectory(app, options), LOOP_FILE)

/**
How many notes a kept loop has.
*/
export const noteCount = <Sound>(loop: KeptLoop<Sound>): number =>
  loop.layers.reduce((count, layer) => count + layer.length, 0)

/**
The newest version a format reads.
*/
const newestVersion = <Sound>(format: LoopFormat<Sound>): number =>
  format.meter === true || format.sound !== undefined ? VERSION : 1

/**
The loop as the file's text. The version is the oldest that holds it, so a
loop with nothing new is kept as before: 3 with the beats to a bar (always
with `meter`), 2 with notes that keep a sound, 1 otherwise.
*/
export const serializeLoop = <Sound>(
  loop: KeptLoop<Sound>,
  format: LoopFormat<Sound> = {}
): string => {
  const beatsPerBar = loop.beatsPerBar ?? BEATS_PER_BAR
  const meter = format.meter === true || beatsPerBar !== BEATS_PER_BAR
  const { sound: sounds } = format
  const soundFields = (sound: Sound | undefined) =>
    sound === undefined || sounds === undefined ? {} : sounds.write(sound)
  const { slot, others = [] } = loop
  const hasSounds =
    sounds !== undefined &&
    [loop, ...others].some(({ layers }) =>
      layers.some((layer) => layer.some((note) => note.sound !== undefined))
    )
  const layersOf = ({ layers }: Pick<KeptLoop<Sound>, 'layers'>) =>
    layers.map((layer) =>
      layer.map(({ midi, tick, length, velocity, sound }) => ({
        midi,
        tick,
        length,
        velocity,
        ...soundFields(sound),
      }))
    )
  return `${JSON.stringify(
    {
      version: meter ? 3 : hasSounds ? 2 : 1,
      ticksPerQuarter: PPQ,
      tempo: loop.tempo,
      quantize: loop.quantize,
      click: loop.click,
      ...(meter && { beatsPerBar }),
      bars: loop.loopTicks / barTicksFor(beatsPerBar),
      layers: layersOf(loop),
      ...(slot !== undefined && { slot }),
      ...(others.length > 0 && {
        others: others.map((other) => {
          const beats = other.beatsPerBar ?? BEATS_PER_BAR
          return {
            slot: other.slot,
            beatsPerBar: beats,
            bars: other.loopTicks / barTicksFor(beats),
            layers: layersOf(other),
          }
        }),
      }),
    },
    undefined,
    2
  )}\n`
}

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
One note of a loop `loopTicks` long, as the file holds it. Throws for one
that is out of range or on a sound the app can't play.
*/
const readNote = <Sound>(
  note: unknown,
  loopTicks: number,
  format: LoopFormat<Sound>
): KeptNote<Sound> => {
  const { lowest, highest } = format.midi ?? { lowest: 0, highest: 127 }
  if (
    !isRecord(note) ||
    !isWhole(note['midi'], lowest, highest) ||
    !isWhole(note['tick'], 0, loopTicks - 1) ||
    !isWhole(note['length'], 1, loopTicks) ||
    !isWhole(note['velocity'], 1, 127)
  ) {
    throw new Error('a note is out of range')
  }

  const sound = format.sound?.read(note)
  return {
    midi: note['midi'],
    tick: note['tick'],
    length: note['length'],
    velocity: note['velocity'],
    ...(sound !== undefined && { sound }),
  }
}

/**
Read a kept loop from the file's text. Throws an error that says what's
wrong with it.
*/
export const parseLoop = <Sound = never>(
  text: string,
  format: LoopFormat<Sound> = {}
): KeptLoop<Sound> => {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error("it isn't JSON")
  }

  if (!isRecord(data)) {
    throw new Error("it isn't a loop")
  }

  const { version } = data
  if (version === undefined) {
    throw new Error('it has no version')
  }

  if (!isWhole(version, 1, Number.MAX_SAFE_INTEGER)) {
    throw new Error("its version isn't a whole number from 1 up")
  }

  if (version > newestVersion(format)) {
    throw new Error(`it was saved by a newer ${format.app ?? 'version'}`)
  }

  const scale = data['ticksPerQuarter'] ?? PPQ
  if (scale !== PPQ) {
    throw new Error(`its notes aren't on a grid of ${PPQ} to the beat`)
  }

  const { tempo, quantize, click } = data
  if (!isWhole(tempo, MIN_TEMPO, MAX_TEMPO)) {
    throw new Error(
      `its tempo isn't a whole number from ${MIN_TEMPO} to ${MAX_TEMPO}`
    )
  }

  if (
    typeof quantize !== 'string' ||
    !(QUANTIZE_STEPS as readonly string[]).includes(quantize)
  ) {
    throw new Error(`its grid isn't one of ${QUANTIZE_STEPS.join(', ')}`)
  }

  if (typeof click !== 'boolean') {
    throw new TypeError("its click isn't true or false")
  }

  const { slot, others } = data
  if (slot !== undefined && !isWhole(slot, 0, MAX_SLOTS - 1)) {
    throw new Error("its place isn't a whole number from 0 up")
  }

  if (others !== undefined && !Array.isArray(others)) {
    throw new TypeError("its other loops aren't a list")
  }

  return {
    tempo,
    quantize: quantize as Quantize,
    click,
    ...readNotes(data, format),
    ...(slot !== undefined && { slot }),
    ...(others !== undefined && {
      others: others.map((other: unknown) => {
        if (!isRecord(other) || !isWhole(other['slot'], 0, MAX_SLOTS - 1)) {
          throw new TypeError("one of its other loops isn't a loop")
        }

        return { slot: other['slot'], ...readNotes(other, format) }
      }),
    }),
  }
}

/**
A loop's length and notes. Throws an error that says what's wrong with them.
*/
const readNotes = <Sound>(
  data: Record<string, unknown>,
  format: LoopFormat<Sound>
): Pick<KeptLoop<Sound>, 'beatsPerBar' | 'loopTicks' | 'layers'> => {
  const { bars, layers } = data
  // A loop kept before the beats to a bar were is in 4/4.
  const kept = data['beatsPerBar']
  const beatsPerBar = kept ?? BEATS_PER_BAR
  if (!isWhole(beatsPerBar, MIN_BEATS_PER_BAR, MAX_BEATS_PER_BAR)) {
    throw new Error(
      `its beats to a bar aren't a whole number from ${MIN_BEATS_PER_BAR} to ${MAX_BEATS_PER_BAR}`
    )
  }

  if (!isWhole(bars, 1, MAX_BARS)) {
    throw new Error(
      `its length isn't a whole number of bars from 1 to ${MAX_BARS}`
    )
  }

  if (!Array.isArray(layers)) {
    throw new TypeError('it has no layers of notes')
  }

  const loopTicks = bars * barTicksFor(beatsPerBar)
  const notes: Array<Array<KeptNote<Sound>>> = layers.map((layer: unknown) => {
    if (!Array.isArray(layer)) {
      throw new TypeError("a layer isn't a list of notes")
    }

    return layer.map((note: unknown) => readNote(note, loopTicks, format))
  })
  return {
    ...((format.meter === true || kept !== undefined) && { beatsPerBar }),
    loopTicks,
    layers: notes.filter((layer) => layer.length > 0),
  }
}

/**
What reading the kept loop found: the loop, or why it couldn't be used.
Both are missing when nothing was kept.
*/
export type ReadLoop<Sound = never> = {
  loop?: KeptLoop<Sound>
  /**
  What the file and its text were, for the autosaver to start from.
  */
  text?: string
  problem?: string
  /**
  `problem` in a few words that fit a narrow line, without the path, for a
  `MessageBoard` problem's `short`, as `loadSavedFile` gives: "Couldn't
  open the last loop; it's copied aside before a new one is kept".
  */
  short?: string
  /**
  The file is there but isn't a loop the app can open: `keepLoop` copies it
  aside (to `backupPath(file)`, or a `loop.broken-…` copy with
  `brokenCopies`) before writing over it.
  */
  broken?: boolean
}

/**
Where a file that isn't a loop is copied before a new loop replaces it,
without `brokenCopies`.
*/
export const backupPath = (file: string): string => `${file}.bak`

/**
What happens to a file that isn't a loop.
*/
const keptAside = <Sound>(file: string, format: LoopFormat<Sound>): string =>
  format.brokenCopies === true
    ? `. It's kept aside as a ${path.parse(file).name}.broken-… copy before a new loop is kept`
    : `. It's copied to ${path.basename(backupPath(file))} before a new loop is kept`

/**
Read the kept loop. A missing file, or one without notes, is no loop and no
problem.
*/
export const readLoop = <Sound = never>(
  file: string,
  format: LoopFormat<Sound> = {}
): ReadLoop<Sound> => {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {}
    }

    return {
      problem: `Couldn't read the last loop (${file}): ${fileReason(error)}`,
      short: "Couldn't read the last loop",
      broken: true,
    }
  }

  try {
    const loop = parseLoop(text, format)
    return noteCount(loop) === 0 ? { text } : { loop, text }
  } catch (error) {
    return {
      problem: `Couldn't open the last loop (${file}): ${(error as Error).message}${keptAside(file, format)}`,
      short:
        "Couldn't open the last loop; it's copied aside before a new one is kept",
      broken: true,
    }
  }
}

/**
How many bars a kept loop is.
*/
export const barCount = <Sound>(loop: KeptLoop<Sound>): number =>
  loop.loopTicks / barTicksFor(loop.beatsPerBar ?? BEATS_PER_BAR)

/**
A kept loop's length in a few words: "2 bars", or "2 bars of 3/4" when it
isn't in 4/4.
*/
export const barsText = <Sound>(loop: KeptLoop<Sound>): string => {
  const bars = barCount(loop)
  const beatsPerBar = loop.beatsPerBar ?? BEATS_PER_BAR
  const meter = beatsPerBar === BEATS_PER_BAR ? '' : ` of ${beatsPerBar}/4`
  return `${bars} ${bars === 1 ? 'bar' : 'bars'}${meter}`
}

/**
A kept loop in a few words: "2 bars, 14 notes at 96 bpm", or "2 bars of
3/4, 14 notes at 96 bpm".
*/
export const describeLoop = <Sound>(loop: KeptLoop<Sound>): string => {
  const notes = noteCount(loop)
  return `${barsText(loop)}, ${notes} ${notes === 1 ? 'note' : 'notes'} at ${loop.tempo} bpm`
}

// Keeping the loop as you play

export type KeepLoopOptions<Sound = never> = {
  looper: Looper<Sound>
  /**
  Where the loop is kept.
  */
  file: string
  /**
  What the file holds already, so opening it and changing nothing doesn't
  write it again.
  */
  saved?: string
  /**
  The file is there but isn't a loop: copy it aside before the first save
  writes over it.
  */
  broken?: boolean
  /**
  What the file keeps beyond the notes, as `readLoop` read it.
  */
  format?: LoopFormat<Sound>
  /**
  Copies a file aside and returns the copy's path, throwing when it can't:
  to `backupPath(file)`, or with the format's `brokenCopies` the kit's
  `keepAside`, unless a test says otherwise.
  */
  keepAside?: (file: string) => string
  /**
  How long after a change to save, in milliseconds. Default 1000.
  */
  delay?: number
  onSave?: (file: string, saves: number) => void
  onError?: (error: Error, file: string | undefined) => void
  timers?: SaveTimers
}

/**
A loop with no notes, kept once the loop that was there is cleared or taken
back to nothing, so it isn't offered again. It keeps the tempo, grid, click
and beats to a bar.
*/
const emptied = <Sound>(
  looper: Looper<Sound>,
  format: LoopFormat<Sound>
): string => {
  const tempo = Math.round(looper.tempo)
  return serializeLoop(
    {
      tempo: Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, tempo)),
      quantize: looper.quantize,
      click: looper.metronome,
      beatsPerBar: looper.beatsPerBar,
      loopTicks: looper.barTicks,
      layers: [],
    },
    format
  )
}

/**
Keep the loop between sessions: save it a moment after each change, and
once more on `close()`. Nothing is written until a loop is closed and has
notes, so starting and quitting without recording leaves the last loop as
it was. A first take still being recorded on `close()` is closed to whole
bars and kept, as Tab keeps it. Once there has been a loop, clearing it
keeps an empty one, so the old loop isn't offered again, but only once the
clear can no longer be taken back (something new is recorded) or on
`close()`: until then the file keeps the loop, so a crash loses nothing.
*/
export const keepLoop = <Sound = never>({
  looper,
  file,
  saved,
  broken = false,
  format = {},
  keepAside = format.brokenCopies === true ? keepFileAside : copyAside,
  delay,
  onSave,
  onError,
  timers,
}: KeepLoopOptions<Sound>): {
  close: () => string | undefined
  saver: Autosaver
} => {
  let hadLoop = looper.keptLoops() !== undefined
  let copyFirst = broken
  let closing = false
  const saver = new Autosaver({
    file,
    content() {
      const loop = looper.keptLoops()
      let text: string | undefined
      if (loop !== undefined) {
        text = serializeLoop(loop, format)
      } else if (hadLoop && (closing || !looper.canTakeBackClear)) {
        text = emptied(looper, format)
      }

      if (text !== undefined && copyFirst) {
        // Throws, and so writes nothing, if the copy fails.
        keepAside(file)
        copyFirst = false
      }

      return text
    },
    delay,
    saved,
    onSave,
    onError,
    timers,
  })
  const stopListening = looper.listen(() => {
    hadLoop ||= looper.keptLoops() !== undefined
    saver.change()
  })
  return {
    close() {
      stopListening()
      // Quitting keeps a first take still being recorded, as Tab does.
      if (looper.state === 'first') {
        looper.stopKeepingTake()
      }

      closing = true
      return saver.close()
    },
    saver,
  }
}

/**
Copy a file that isn't a loop to its backup, unless it has gone.
*/
const copyAside = (file: string): string => {
  const backup = backupPath(file)
  try {
    fs.copyFileSync(file, backup)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }

  return backup
}

/**
Holding the kept loop, or why not: another copy of the app holds it.
*/
export type LoopLock =
  { held: true; release: () => void } | { held: false; by: number }

/**
Whether a process is running. One that can't be signalled for lack of
permission is running too.
*/
const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const readHolder = (lock: string): number | undefined => {
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8').trim())
    return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
  } catch {
    return undefined
  }
}

const NO_LOCK: LoopLock = {
  held: true,
  release() {
    // Nothing was locked.
  },
}

/**
Take the kept loop for this copy of the app, so two of them don't write over each
other's loop: a lock file beside it holds the process id. A lock left by a
copy that is no longer running is taken over. Where no lock can be
written at all, the loop is kept anyway, and saving it says what's wrong.
*/
export const lockLoop = (
  file: string,
  { pid = process.pid, running = isRunning } = {}
): LoopLock => {
  const lock = `${file}.lock`
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true })
  } catch {
    return NO_LOCK
  }

  // Twice: once more after clearing a lock that nobody holds.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lock, `${pid}\n`, { flag: 'wx' })
      return {
        held: true,
        release() {
          if (readHolder(lock) === pid) {
            fs.rmSync(lock, { force: true })
          }
        },
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        return NO_LOCK
      }
    }

    const holder = readHolder(lock)
    if (holder !== undefined && holder !== pid && running(holder)) {
      return { held: false, by: holder }
    }

    fs.rmSync(lock, { force: true })
  }

  return NO_LOCK
}
