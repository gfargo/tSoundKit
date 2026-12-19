import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { Autosaver, type SaveTimers } from './autosave.js'
import { configDirectory } from './settings.js'
import {
  BAR_TICKS,
  MAX_TEMPO,
  MIN_TEMPO,
  PPQ,
  QUANTIZE_STEPS,
  type Looper,
  type Quantize,
} from './looper.js'

/**
The loop kept between sessions: saved in the config folder as you go and
when quitting, and offered again at the next start.
*/

/**
The file's name in the app's config folder.
*/
export const LOOP_FILE = 'loop.json'

/**
The file's format, so a later version can read an older file.
*/
const VERSION = 1

/**
The most bars a kept loop can have: far more than anyone records, but a
limit, so a broken file can't ask for a huge loop.
*/
const MAX_BARS = 1024

/**
One kept note: where it starts in the loop and for how long, in ticks.
*/
export type KeptNote = {
  midi: number
  tick: number
  length: number
  velocity: number
}

/**
A loop as it's kept: its notes in layers, oldest first, and the tempo, grid
and click it was played with.
*/
export type KeptLoop = {
  tempo: number
  quantize: Quantize
  click: boolean
  /**
  The loop's length in ticks: a whole number of bars.
  */
  loopTicks: number
  layers: KeptNote[][]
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
export const noteCount = (loop: KeptLoop): number =>
  loop.layers.reduce((count, layer) => count + layer.length, 0)

/**
The loop as the file's text.
*/
export const serializeLoop = (loop: KeptLoop): string =>
  `${JSON.stringify(
    {
      version: VERSION,
      ticksPerQuarter: PPQ,
      tempo: loop.tempo,
      quantize: loop.quantize,
      click: loop.click,
      bars: loop.loopTicks / BAR_TICKS,
      layers: loop.layers.map((layer) =>
        layer.map(({ midi, tick, length, velocity }) => ({
          midi,
          tick,
          length,
          velocity,
        }))
      ),
    },
    undefined,
    2
  )}\n`

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
Read a kept loop from the file's text. Throws an error that says what's
wrong with it.
*/
export const parseLoop = (text: string): KeptLoop => {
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

  if (version > VERSION) {
    throw new Error('it was saved by a newer version')
  }

  const scale = data['ticksPerQuarter'] ?? PPQ
  if (scale !== PPQ) {
    throw new Error(`its notes aren't on a grid of ${PPQ} to the beat`)
  }

  const { tempo, quantize, click, bars, layers } = data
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

  if (!isWhole(bars, 1, MAX_BARS)) {
    throw new Error(
      `its length isn't a whole number of bars from 1 to ${MAX_BARS}`
    )
  }

  if (!Array.isArray(layers)) {
    throw new TypeError('it has no layers of notes')
  }

  const loopTicks = bars * BAR_TICKS

  const kept: KeptNote[][] = layers.map((layer: unknown) => {
    if (!Array.isArray(layer)) {
      throw new TypeError("a layer isn't a list of notes")
    }

    return layer.map((note: unknown) => {
      if (
        !isRecord(note) ||
        !isWhole(note['midi'], 0, 127) ||
        !isWhole(note['tick'], 0, loopTicks - 1) ||
        !isWhole(note['length'], 1, loopTicks) ||
        !isWhole(note['velocity'], 1, 127)
      ) {
        throw new Error('a note is out of range')
      }

      return {
        midi: note['midi'],
        tick: note['tick'],
        length: note['length'],
        velocity: note['velocity'],
      }
    })
  })
  return {
    tempo,
    quantize: quantize as Quantize,
    click,
    loopTicks,
    layers: kept.filter((layer) => layer.length > 0),
  }
}

/**
What reading the kept loop found: the loop, or why it couldn't be used.
Both are missing when nothing was kept.
*/
export type ReadLoop = {
  loop?: KeptLoop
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
  The file is there but isn't a loop the app can open: copy it to
  `backupPath(file)` before writing over it.
  */
  broken?: boolean
}

/**
Where a file that isn't a loop is copied before a new loop replaces it.
*/
export const backupPath = (file: string): string => `${file}.bak`

/**
What happens to a file that isn't a loop.
*/
const keptAside = (file: string): string =>
  `. It's copied to ${path.basename(backupPath(file))} before a new loop is kept`

/**
Read the kept loop. A missing file, or one without notes, is no loop and no
problem.
*/
export const readLoop = (file: string): ReadLoop => {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {}
    }

    return {
      problem: `Couldn't read the last loop (${file}): ${(error as Error).message}`,
      short: "Couldn't read the last loop",
      broken: true,
    }
  }

  try {
    const loop = parseLoop(text)
    return noteCount(loop) === 0 ? { text } : { loop, text }
  } catch (error) {
    return {
      problem: `Couldn't open the last loop (${file}): ${(error as Error).message}${keptAside(file)}`,
      short:
        "Couldn't open the last loop; it's copied aside before a new one is kept",
      broken: true,
    }
  }
}

/**
A kept loop in a few words: "2 bars, 14 notes at 96 bpm".
*/
export const describeLoop = (loop: KeptLoop): string => {
  const bars = loop.loopTicks / BAR_TICKS
  const notes = noteCount(loop)
  return `${bars} ${bars === 1 ? 'bar' : 'bars'}, ${notes} ${notes === 1 ? 'note' : 'notes'} at ${loop.tempo} bpm`
}

// Keeping the loop as you play

export type KeepLoopOptions = {
  looper: Looper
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
  How long after a change to save, in milliseconds. Default 1000.
  */
  delay?: number
  onSave?: (file: string, saves: number) => void
  onError?: (error: Error) => void
  timers?: SaveTimers
}

/**
A loop with no notes, kept once the loop that was there is cleared or taken
back to nothing, so it isn't offered again. It keeps the tempo, grid and
click.
*/
const emptied = (looper: Looper): string => {
  const tempo = Math.round(looper.tempo)
  return serializeLoop({
    tempo: Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, tempo)),
    quantize: looper.quantize,
    click: looper.metronome,
    loopTicks: BAR_TICKS,
    layers: [],
  })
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
export const keepLoop = ({
  looper,
  file,
  saved,
  broken = false,
  delay,
  onSave,
  onError,
  timers,
}: KeepLoopOptions): { close: () => string | undefined; saver: Autosaver } => {
  let hadLoop = looper.kept() !== undefined
  let copyFirst = broken
  let closing = false
  const saver = new Autosaver({
    file,
    content() {
      const loop = looper.kept()
      let text: string | undefined
      if (loop !== undefined) {
        text = serializeLoop(loop)
      } else if (hadLoop && (closing || !looper.canTakeBackClear)) {
        text = emptied(looper)
      }

      if (text !== undefined && copyFirst) {
        // Throws, and so writes nothing, if the copy fails.
        copyAside(file)
        copyFirst = false
      }

      return text
    },
    delay,
    saved,
    onSave,
    onError(error) {
      onError?.(error)
    },
    timers,
  })
  const stopListening = looper.listen(() => {
    hadLoop ||= looper.kept() !== undefined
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
const copyAside = (file: string): void => {
  try {
    fs.copyFileSync(file, backupPath(file))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }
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
