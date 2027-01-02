import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomicAsync, writeFileNewAsync } from './autosave.js'
import { encodeWav, Pcm16Encoder } from './wav.js'
import { fileReason } from './text.js'

/**
The longest WAV export, in seconds: 20 minutes. The whole file is held in
memory while it's written, so a longer one could use more than a computer
has.
*/
export const MAX_WAV_SECONDS = 20 * 60

/**
Why audio `seconds` long is too long for a WAV file, or undefined when it
fits: "Too long for a WAV file: 25 minutes, and the most is 20". `most`
is the limit, `MAX_WAV_SECONDS` unless the app sets its own.
*/
export const wavLengthProblem = (
  seconds: number,
  { most = MAX_WAV_SECONDS }: { most?: number } = {}
): string | undefined => {
  if (seconds <= most) {
    return undefined
  }

  const limit = Math.round(most / 60)
  // A length that isn't a number at all, from a broken tempo say.
  return Number.isFinite(seconds)
    ? `Too long for a WAV file: ${Math.ceil(seconds / 60)} minutes, and the most is ${limit}`
    : `Too long for a WAV file: the most is ${limit} minutes`
}

/**
Work done a slice at a time: a generator that yields between slices and
returns its result at the end. A slice may yield how far the work has got,
from 0 to 1, for a progress line; one that doesn't know yields nothing.
*/
export type SliceWork<T> = Generator<number | void, T, void>

/**
Run slice work to its end at once, as a test or a command-line export
would, with no pauses.
*/
export const finishSlices = <T>(work: Generator<unknown, T, void>): T => {
  for (;;) {
    const { done, value } = work.next()
    if (done) {
      return value
    }
  }
}

/**
Wait for whatever else is due, such as drawing the screen and playing:
the default pause between slices.
*/
export const breathe = async (): Promise<void> =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

/**
The error slice work rejects with once its `signal` is aborted. Its name is
`AbortError`, as `fetch` and the streams use.
*/
export class ExportCancelled extends Error {
  override name = 'AbortError'

  constructor(message = 'Export cancelled') {
    super(message)
  }
}

/**
The error `exportWav` rejects with when `replace` is false and the file is
there already: "loop.wav is there already". Its `code` is `EEXIST`, as
the file system's own.
*/
export class ExportExists extends Error {
  override name = 'ExportExists'
  readonly file: string

  constructor(file: string) {
    super(`${path.basename(file)} is there already`)
    this.file = file
  }

  get code(): 'EEXIST' {
    return 'EEXIST'
  }
}

/**
What an app says when an export didn't happen, the same in every app: the
reason, then "; nothing was saved". Give it the reason, or what the export
rejected with:

- a cancelled export: "Export cancelled; nothing was saved"
- a file that's there (`ExportExists`, or any `EEXIST`): "loop.wav is there
  already; nothing was saved". The file is the error's own, else `file`,
  else the `path` the file system's error names, as a plain `wx` open's
  does"
- too long (`wavLengthProblem`'s wording): "Too long for a WAV file: 25
  minutes, and the most is 20; nothing was saved"
- any other error, with `file`: "Couldn't write loop.wav: the disk is full;
  nothing was saved"
*/
export const nothingSavedText = (
  reason: unknown,
  { file }: { file?: string } = {}
): string => {
  const end = '; nothing was saved'
  if (typeof reason === 'string') {
    return `${reason.trim().replace(/\.$/v, '')}${end}`
  }

  if (isExportCancelled(reason)) {
    return `Export cancelled${end}`
  }

  const error = reason instanceof Error ? reason : new Error(String(reason))
  const { code } = error as NodeJS.ErrnoException
  if (code === 'EEXIST') {
    const named =
      error instanceof ExportExists
        ? error.file
        : (file ?? (error as NodeJS.ErrnoException).path)
    return named === undefined
      ? `The file is there already${end}`
      : `${path.basename(named)} is there already${end}`
  }

  const message = fileReason(error)
  if (message.startsWith('Too long for a WAV file')) {
    return `${message}${end}`
  }

  return file === undefined
    ? `Couldn't save: ${message}${end}`
    : `Couldn't write ${path.basename(file)}: ${message}${end}`
}

/**
Whether an error is the one a cancelled export rejects with: an
`ExportCancelled`, or any `AbortError`, such as an aborted signal's own.
*/
export const isExportCancelled = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError'

export type RunSlicesOptions = {
  /**
  Waited for between slices, so the app can draw and keep playing.
  `breathe` by default.
  */
  pause?: () => Promise<void>
  /**
  How far the work has got, from 0 to 1, whenever a slice says. Called
  with 1 once the work is done.
  */
  onProgress?: (fraction: number) => void
  /**
  Stops the work at the next slice: it rejects with `ExportCancelled` and
  the generator is closed, so its `finally` runs.
  */
  signal?: AbortSignal
}

const cancelled = (signal: AbortSignal): Error =>
  signal.reason instanceof Error && signal.reason.name === 'AbortError'
    ? signal.reason
    : new ExportCancelled()

/**
Run slice work to its end, pausing between slices so the event loop gets
its turn: a long export never freezes the screen or stops the sound.
`onProgress` hears each fraction a slice yields, held to 0-1, and then 1
once more when the work is done, even if the last slice said 1 already or
no slice said anything, so a progress line always ends on 100%. Nothing
is said for work that is cancelled or throws.
*/
export const runSlices = async <T>(
  work: Generator<number | void, T, void>,
  { pause = breathe, onProgress, signal }: RunSlicesOptions = {}
): Promise<T> => {
  try {
    for (;;) {
      if (signal?.aborted) {
        throw cancelled(signal)
      }

      const { done, value } = work.next()
      if (done) {
        onProgress?.(1)
        return value
      }

      if (typeof value === 'number' && Number.isFinite(value)) {
        onProgress?.(Math.min(1, Math.max(0, value)))
      }

      // eslint-disable-next-line no-await-in-loop -- one slice at a time
      await pause()
    }
  } finally {
    // Close it, so whatever it holds is let go and its `finally` runs.
    work.return(undefined as T)
  }
}

/**
The share of an export's progress that is rendering; the rest is encoding,
which is much quicker.
*/
const RENDER_SHARE = 0.9

export type WavSliceOptions = {
  sampleRate: number
  /**
  Channels in the audio, interleaved: 2 (stereo) by default.
  */
  channels?: number
  /**
  Frames encoded between pauses: a second's worth by default.
  */
  sliceFrames?: number
}

/**
Render audio, then encode it as a 16-bit WAV file a slice at a time,
yielding between slices and how far it has got. `render` is the app's own
slice work that returns the whole audio, interleaved (a plain
`Float32Array` when it's already rendered); when its slices yield how far
they have got, that is most of the progress.

One encoder carries its dither on from slice to slice, so the file is the
same, byte for byte, as `encodeWav` makes in one go.

@yields How far it has got, from 0 to 1, when the render says.
*/
export function* wavInSlices(
  render: SliceWork<Float32Array> | Float32Array,
  { sampleRate, channels = 2, sliceFrames = sampleRate }: WavSliceOptions
): SliceWork<Uint8Array> {
  let audio: Float32Array
  if (render instanceof Float32Array) {
    audio = render
  } else {
    try {
      let rendered = render.next()
      while (!rendered.done) {
        yield typeof rendered.value === 'number'
          ? rendered.value * RENDER_SHARE
          : undefined
        rendered = render.next()
      }

      audio = rendered.value
    } finally {
      // Cancelled part way: close the render too.
      render.return(new Float32Array(0))
    }
  }

  // An empty file's header, its sizes then set for the audio that follows.
  const header = encodeWav(new Float32Array(0), sampleRate, channels)
  const bytes = new Uint8Array(header.length + audio.length * 2)
  bytes.set(header)
  const view = new DataView(bytes.buffer)
  view.setUint32(4, bytes.length - 8, true)
  // The data chunk's size ends the header.
  view.setUint32(header.length - 4, audio.length * 2, true)
  const encoder = new Pcm16Encoder()
  const step = Math.max(1, Math.floor(sliceFrames)) * channels
  for (let from = 0; from < audio.length; from += step) {
    yield RENDER_SHARE + ((1 - RENDER_SHARE) * from) / audio.length
    bytes.set(
      encoder.encode(audio.subarray(from, from + step)),
      header.length + from * 2
    )
  }

  return bytes
}

export type ExportWavOptions = WavSliceOptions &
  RunSlicesOptions & {
    /**
    How long the audio plays, in seconds, when the app knows before it
    renders: an export longer than `most` rejects with
    `wavLengthProblem`'s wording before any work is done.
    */
    seconds?: number
    /**
    The longest export, in seconds: `MAX_WAV_SECONDS` by default.
    */
    most?: number
    /**
    Write over a file that's there: true by default, as before. False
    refuses one, with `ExportExists`: checked before any work is done, and
    again as the file is written, without a race, so a file another app
    made meanwhile is never written over either (`writeFileNewAsync`).
    */
    replace?: boolean
    /**
    Writes the file: `writeFileAtomicAsync` by default, so the sound plays
    on while it's written and a crash never leaves half a file, or
    `writeFileNewAsync` with `replace: false`. The app picks a free name
    first (with `newExport` or its own).
    */
    write?: (file: string, data: Uint8Array) => Promise<void>
  }

/**
Render, encode and write a WAV file a slice at a time, giving the event
loop a turn between slices, with progress and cancel. Resolves with the
size of the file in bytes once it's written. Rejects with
`ExportCancelled` when `signal` is aborted, with `ExportExists` when
`replace` is false and the file is there, and with an error that says
why when the audio is longer than `most` or the write fails; nothing is
written then, and `nothingSavedText` says so.
*/
export const exportWav = async (
  file: string,
  render: SliceWork<Float32Array> | Float32Array,
  {
    sampleRate,
    channels,
    sliceFrames,
    seconds,
    most = MAX_WAV_SECONDS,
    replace = true,
    write,
    ...run
  }: ExportWavOptions
): Promise<number> => {
  const tooLong =
    seconds === undefined ? undefined : wavLengthProblem(seconds, { most })
  if (tooLong !== undefined) {
    throw new Error(tooLong)
  }

  if (!replace && fs.existsSync(file)) {
    throw new ExportExists(file)
  }

  const bytes = await runSlices(
    wavInSlices(render, { sampleRate, channels, sliceFrames }),
    run
  )
  if (run.signal?.aborted) {
    throw cancelled(run.signal)
  }

  if (write !== undefined) {
    await write(file, bytes)
  } else if (replace) {
    await writeFileAtomicAsync(file, bytes)
  } else {
    try {
      await writeFileNewAsync(file, bytes)
    } catch (error) {
      throw (error as NodeJS.ErrnoException).code === 'EEXIST'
        ? new ExportExists(file)
        : error
    }
  }

  return bytes.length
}

/**
A progress line for an export, in steps of 10% so it doesn't flicker:
"Writing loop.wav… 40%".
*/
export const exportProgressText = (name: string, fraction: number): string =>
  `Writing ${name}… ${Math.floor(Math.min(1, Math.max(0, fraction)) * 10) * 10}%`
