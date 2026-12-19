import fs from 'node:fs/promises'
import { loadSample } from './drums/sounds.js'
import {
  detectPitch,
  type DetectedPitch,
  type DetectPitchOptions,
} from './instrument.js'
import { peakOf, setGain, type SetLevel } from './sample-sets.js'
import {
  detectOnsets,
  loadSliceSet,
  loadTake,
  saveSliceSetStaged,
  type LoadedSliceSet,
  type LoadedTake,
  type OnsetOptions,
  type SliceSetTake,
  type StagedSaveOptions,
  type StagedSliceSet,
  type TakeOptions,
} from './slices.js'
import {
  decodeWav,
  loadOneShot,
  resample,
  type DecodedWav,
  type OneShotOptions,
} from './wav.js'
import {
  createWorkerPool,
  defineJobs,
  jobModule,
  withTransfer,
  type JobModule,
  type JobsOf,
  type JobTable,
  type WorkerPool,
  type WorkerPoolOptions,
} from './worker-pool.js'

export * from './worker-pool.js'

/**
A slice set loaded by the `loadSliceSet` job, with the gain it was levelled
by when a `level` was asked for (1 without one).
*/
export type LevelledSliceSet = LoadedSliceSet & { gain: number }

/**
One file of `loadDrumSamples`: its sound, or why it can't be used.
*/
/**
What the `saveSliceSet` job takes besides the set's name and take: the
options of `saveSliceSet`, and a `gain` and `sliceGains` to apply on the
thread rather than before posting the take. Its `signal` is the job's own.
*/
export type SaveSliceSetJobOptions = Omit<StagedSaveOptions, 'signal'>

export type { StagedSliceSet } from './slices.js'

export type DrumSampleLoad =
  { file: string; sound: Float32Array } | { file: string; error: string }

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
The audio jobs every app shares. Each is the function of the same name run
on a worker thread, with its audio moved back rather than copied. Inputs
are copied to the thread unless `transfer` says otherwise; `ownBuffer`
keeps a slice of a long take from sending all of it.
*/
export const jobs = defineJobs({
  /**
  `decodeWav` on bytes already read.
  */
  decodeWav: ({ bytes }: { bytes: Uint8Array }) =>
    withTransfer<DecodedWav>(decodeWav(bytes)),
  /**
  Read a WAV file and decode it, mixed to mono at its own rate. Fails with
  `not found` for a file that isn't there, or what `decodeWav` says.
  */
  async readWav({ file }: { file: string }) {
    let bytes: Uint8Array
    try {
      bytes = await fs.readFile(file)
    } catch {
      throw new Error('not found')
    }

    return withTransfer(decodeWav(bytes))
  },
  /**
  `loadOneShot`: a WAV file made ready to play at `sampleRate`.
  */
  loadOneShot: ({
    file,
    sampleRate,
    options,
  }: {
    file: string
    sampleRate: number
    options?: OneShotOptions
  }) => withTransfer(loadOneShot(file, sampleRate, options)),
  /**
  `loadSample` from `drums`: a WAV file made ready for a drum pad.
  */
  loadDrumSample: ({ file }: { file: string }) =>
    withTransfer(loadSample(file)),
  /**
  `loadSample` for several files at once, as a set goes onto the pads: each
  file's sound, or why it can't be used, in order.
  */
  loadDrumSamples({ files }: { files: readonly string[] }) {
    const loads: DrumSampleLoad[] = files.map((file) => {
      try {
        return { file, sound: loadSample(file) }
      } catch (error) {
        return { file, error: messageOf(error) }
      }
    })
    return withTransfer(loads)
  },
  /**
  `loadTake`: a long WAV file to cut up, mixed to mono at its own rate.
  */
  loadTake: ({ file, options }: { file: string; options?: TakeOptions }) =>
    withTransfer<LoadedTake>(loadTake(file, options)),
  /**
  `loadSliceSet`: a saved set's slices at `sampleRate`. With `level`, every
  slice is turned up or down together as `setGain` says, and a sample that
  isn't a number is made silent, as tPiano levels a set; fails with `it is
  silent` for a set with no sound.
  */
  loadSliceSet({
    folder,
    sampleRate,
    level,
  }: {
    folder: string
    sampleRate: number
    level?: SetLevel
  }) {
    const set = loadSliceSet(folder, sampleRate)
    let gain = 1
    if (level !== undefined && set.slices.length > 0) {
      gain = setGain(peakOf(set.slices.map(({ sound }) => sound)), level)
      for (const { sound } of set.slices) {
        for (let index = 0; index < sound.length; index++) {
          const value = sound[index]!
          sound[index] = Number.isFinite(value) ? value * gain : 0
        }
      }
    }

    const levelled: LevelledSliceSet = { ...set, gain }
    return withTransfer(levelled)
  },
  /**
  `saveSliceSet`: encode and write a set's `take.wav`, slices and
  `slices.json` on the thread, byte for byte as `saveSliceSet` does, in a
  folder named as it names one. Post the take with
  `{ transfer: [take.data.buffer] }` so it is moved, not copied. The set is
  written to a hidden folder and put in place at the end, so it appears
  whole or not at all: cancelled, failed or ended with the process, it
  leaves no set behind. Gives back the set's name, folder, `slices.json`,
  every file it wrote and how many samples `gain` clipped.
  */
  saveSliceSet: async (
    {
      name,
      take,
      options,
    }: {
      name: string
      take: SliceSetTake
      options?: SaveSliceSetJobOptions
    },
    { signal }
  ): Promise<StagedSliceSet> =>
    saveSliceSetStaged(name, take, { ...options, signal }),
  /**
  `resample`: mono audio from one rate to another.
  */
  resample: ({
    data,
    from,
    to,
  }: {
    data: Float32Array
    from: number
    to: number
  }) => withTransfer(resample(data, from, to)),
  /**
  `detectPitch`: the note a sound sounds at, or undefined.
  */
  detectPitch: ({
    data,
    sampleRate,
    options,
  }: {
    data: Float32Array
    sampleRate: number
    options?: DetectPitchOptions
  }): DetectedPitch | undefined => detectPitch(data, sampleRate, options),
  /**
  `detectPitch` for several sounds, or for stretches of one: with `ranges`,
  each range of `data[0]`, so a take is sent once for all its slices.
  */
  detectPitches({
    data,
    sampleRate,
    ranges,
    options,
  }: {
    data: readonly Float32Array[]
    sampleRate: number
    ranges?: ReadonlyArray<{ start: number; end: number }>
    options?: DetectPitchOptions
  }): Array<DetectedPitch | undefined> {
    const sounds =
      ranges === undefined
        ? data
        : ranges.map(({ start, end }) => data[0]!.subarray(start, end))
    return sounds.map((sound) => detectPitch(sound, sampleRate, options))
  },
  /**
  `detectOnsets`: where each hit in a take starts.
  */
  detectOnsets: ({
    data,
    options,
  }: {
    data: Float32Array
    options?: OnsetOptions
  }): number[] => detectOnsets(data, options),
})

export type AudioJobs = typeof jobs

/**
The audio jobs and the module a thread loads them from.
*/
export const audioJobs: JobModule<AudioJobs> = jobModule(
  new URL('worker.js', import.meta.url),
  jobs
)

/**
A pool with the shared audio jobs and, in `Extra`, an app's own.
*/
export type AudioWorker<Extra extends JobTable = Record<never, never>> =
  WorkerPool<AudioJobs & Extra>

/**
A pool running the shared audio jobs, and an app's own job modules beside
them (its analysis, its kit synthesis), on worker threads. One thread by
default: an app's heavy work comes one key press at a time.

```ts
const worker = createAudioWorker()
const sets = worker.lane()
// `,` picked another set: the one still loading is cancelled.
const loaded = await sets.run('loadSliceSet', { folder, sampleRate })
```
*/
export const createAudioWorker = <
  const Extra extends readonly JobModule[] = readonly never[],
>(
  options: WorkerPoolOptions & { modules?: Extra } = {}
): WorkerPool<JobsOf<[JobModule<AudioJobs>, ...Extra]>> =>
  createWorkerPool({
    ...options,
    modules: [audioJobs, ...(options.modules ?? [])] as [
      JobModule<AudioJobs>,
      ...Extra,
    ],
  })
