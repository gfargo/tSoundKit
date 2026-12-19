import { writeFileAtomicAsync } from './autosave.js'
import { encodeWav, Pcm16Encoder } from './wav.js'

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
    Writes the file: `writeFileAtomicAsync` by default, so the sound plays
    on while it's written and a crash never leaves half a file. The app
    picks a free name first (with `freeExportBase` or its own).
    */
    write?: (file: string, data: Uint8Array) => Promise<void>
  }

/**
Render, encode and write a WAV file a slice at a time, giving the event
loop a turn between slices, with progress and cancel. Resolves with the
size of the file in bytes once it's written. Rejects with
`ExportCancelled` when `signal` is aborted, and with an error that says
why when the audio is longer than `most` or the write fails; nothing is
written then.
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
    write = writeFileAtomicAsync,
    ...run
  }: ExportWavOptions
): Promise<number> => {
  const tooLong =
    seconds === undefined ? undefined : wavLengthProblem(seconds, { most })
  if (tooLong !== undefined) {
    throw new Error(tooLong)
  }

  const bytes = await runSlices(
    wavInSlices(render, { sampleRate, channels, sliceFrames }),
    run
  )
  if (run.signal?.aborted) {
    throw cancelled(run.signal)
  }

  await write(file, bytes)
  return bytes.length
}

/**
A progress line for an export, in steps of 10% so it doesn't flicker:
"Writing loop.wav… 40%".
*/
export const exportProgressText = (name: string, fraction: number): string =>
  `Writing ${name}… ${Math.floor(Math.min(1, Math.max(0, fraction)) * 10) * 10}%`
