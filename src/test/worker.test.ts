import { Buffer } from 'node:buffer'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { loadSample } from '../drums/sounds.js'
import { detectPitch } from '../instrument.js'
import { peakOf, setGain } from '../sample-sets.js'
import {
  detectOnsets,
  loadSliceSet,
  loadTake,
  saveSliceSet,
} from '../slices.js'
import { decodeWav, encodeWav, loadOneShot, resample } from '../wav.js'
import {
  createWorkerPool,
  ownBuffer,
  transferablesOf,
  type ThreadLike,
  type ThreadMessage,
} from '../worker-pool.js'
import { audioJobs, createAudioWorker, jobs } from '../worker.js'
import { brokenJobs } from './fixtures/broken-jobs.js'
import { testJobs } from './fixtures/worker-jobs.js'

/**
Run a command and give back what it printed.
*/
const run = (
  command: string,
  arguments_: string[],
  options: { cwd?: string; timeout?: number } = {}
): string => execFileSync(command, arguments_, { ...options, encoding: 'utf8' })

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-worker-'))

const tone = (seconds: number, rate: number, hertz: number) =>
  Float32Array.from(
    { length: Math.round(seconds * rate) },
    (_, index) =>
      0.5 * Math.sin((2 * Math.PI * hertz * index) / rate) +
      0.1 * Math.sin((4 * Math.PI * hertz * index) / rate)
  )

const hits = (seconds: number, rate: number) => {
  const data = new Float32Array(Math.round(seconds * rate))
  for (let at = 0; at < data.length; at += Math.round(rate / 4)) {
    for (
      let index = 0;
      index < rate * 0.1 && at + index < data.length;
      index++
    ) {
      data[at + index] =
        0.8 * Math.exp((-index / rate) * 30) * Math.sin(index * 0.05)
    }
  }

  return data
}

/**
A 24-bit stereo WAV file, the heaviest kind the apps are handed.
*/
const wav24 = (seconds: number, rate: number): Uint8Array => {
  const frames = Math.round(seconds * rate)
  const size = frames * 2 * 3
  const bytes = Buffer.alloc(44 + size)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(36 + size, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(2, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * 6, 28)
  bytes.writeUInt16LE(6, 32)
  bytes.writeUInt16LE(24, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(size, 40)
  for (let frame = 0; frame < frames; frame++) {
    const value = Math.round(
      Math.sin((2 * Math.PI * 220 * frame) / rate) * 4_000_000
    )
    bytes.writeIntLE(value, 44 + frame * 6, 3)
    bytes.writeIntLE(-value, 44 + frame * 6 + 3, 3)
  }

  return bytes
}

const folder = temporary()
const toneFile = path.join(folder, 'tone.wav')
fs.writeFileSync(toneFile, encodeWav(tone(1.5, 48_000, 220), 48_000))
const hitsFile = path.join(folder, 'hits.wav')
fs.writeFileSync(hitsFile, encodeWav(hits(4, 44_100), 44_100))
const noteTake = tone(3, 48_000, 261.63)
const set = saveSliceSet(
  'notes',
  {
    data: noteTake,
    sampleRate: 48_000,
    trim: { start: 0, end: noteTake.length },
    markers: [48_000, 96_000],
  },
  { directory: folder, kind: 'instrument', notes: [60, 60, 60] }
)

test.after.always(() => {
  fs.rmSync(folder, { recursive: true, force: true })
})

const both = [
  ['a thread', {}],
  ['inline', { inline: true }],
] as const

for (const [where, options] of both) {
  test(`the audio jobs give what the functions do, on ${where}`, async (t) => {
    const worker = createAudioWorker(options)
    t.is(worker.mode, where === 'inline' ? 'inline' : 'threads')
    const value = async <Value>(
      result: Promise<{ ok: boolean; value?: Value; error?: string }>
    ): Promise<Value> => {
      const ended = await result
      t.true(ended.ok, ended.error)
      return ended.value!
    }

    const bytes = fs.readFileSync(toneFile)
    t.deepEqual(
      await value(worker.run('decodeWav', { bytes })),
      decodeWav(bytes)
    )
    t.deepEqual(
      await value(worker.run('readWav', { file: toneFile })),
      decodeWav(bytes)
    )
    t.deepEqual(
      await value(
        worker.run('loadOneShot', { file: toneFile, sampleRate: 44_100 })
      ),
      loadOneShot(toneFile, 44_100)
    )
    t.deepEqual(
      await value(worker.run('loadDrumSample', { file: hitsFile })),
      loadSample(hitsFile)
    )
    const gone = path.join(folder, 'gone.wav')
    const files = [hitsFile, gone]
    t.deepEqual(await value(worker.run('loadDrumSamples', { files })), [
      { file: hitsFile, sound: loadSample(hitsFile) },
      { file: gone, error: 'not found' },
    ])
    t.deepEqual(
      await value(worker.run('loadTake', { file: hitsFile })),
      loadTake(hitsFile)
    )
    t.deepEqual(
      await value(
        worker.run('loadSliceSet', { folder: set.folder, sampleRate: 44_100 })
      ),
      { ...loadSliceSet(set.folder, 44_100), gain: 1 }
    )

    // Levelled as tPiano levels a set it loads.
    const plain = loadSliceSet(set.folder, 44_100)
    const gain = setGain(peakOf(plain.slices.map(({ sound }) => sound)), {
      level: 0.5,
      maxGain: 16,
    })
    t.deepEqual(
      await value(
        worker.run('loadSliceSet', {
          folder: set.folder,
          sampleRate: 44_100,
          level: { level: 0.5, maxGain: 16 },
        })
      ),
      {
        ...plain,
        slices: plain.slices.map((slice) => ({
          ...slice,
          sound: slice.sound.map((sample) => sample * gain),
        })),
        gain,
      }
    )

    const sound = tone(0.5, 48_000, 440)
    t.deepEqual(
      await value(
        worker.run('resample', { data: sound, from: 48_000, to: 44_100 })
      ),
      resample(sound, 48_000, 44_100)
    )
    t.deepEqual(
      await value(
        worker.run('detectPitch', { data: sound, sampleRate: 48_000 })
      ),
      detectPitch(sound, 48_000)
    )
    const ranges = [
      { start: 0, end: 48_000 },
      { start: 48_000, end: 96_000 },
    ]
    t.deepEqual(
      await value(
        worker.run('detectPitches', {
          data: [noteTake],
          sampleRate: 48_000,
          ranges,
        })
      ),
      ranges.map(({ start, end }) =>
        detectPitch(noteTake.subarray(start, end), 48_000)
      )
    )
    const take = hits(4, 44_100)
    t.deepEqual(
      await value(
        worker.run('detectOnsets', {
          data: take,
          options: { sampleRate: 44_100 },
        })
      ),
      detectOnsets(take, { sampleRate: 44_100 })
    )
    await worker.close()
  })
}

test('a job that fails comes back as a value', async (t) => {
  const worker = createAudioWorker()
  t.deepEqual(
    await worker.run('readWav', { file: path.join(folder, 'gone.wav') }),
    { ok: false, reason: 'failed', error: 'not found' }
  )
  t.deepEqual(
    await worker.run('loadSliceSet', { folder, sampleRate: 44_100 }),
    { ok: false, reason: 'failed', error: 'not a slice set' }
  )
  // @ts-expect-error -- not a job
  t.like(await worker.run('nothing', {}), {
    ok: false,
    error: 'no job named nothing',
  })
  // The thread is still there for the next one.
  const next = await worker.run('readWav', { file: toneFile })
  t.true(next.ok)
  await worker.close()
})

test("a value that can't be posted fails the job, not the pool", async (t) => {
  const pool = createWorkerPool({ modules: [testJobs] })
  t.like(await pool.run('unpostable', {}), { ok: false, reason: 'failed' })
  t.like(await pool.run('echo', { value: () => 1 }), {
    ok: false,
    reason: 'failed',
  })
  t.deepEqual(await pool.run('echo', { value: 2 }), { ok: true, value: 2 })
  await pool.close()
})

test('audio moves to the thread only when asked to', async (t) => {
  const pool = createWorkerPool({ modules: [testJobs] })
  const kept = new Float32Array([1, 2, 3])
  const copied = await pool.run('double', { data: kept })
  t.is(kept.length, 3)
  t.like(copied, { ok: true, value: { sent: 12 } })

  const moved = new Float32Array([1, 2, 3])
  const result = await pool.run(
    'double',
    { data: moved },
    { transfer: [moved.buffer] }
  )
  t.is(moved.byteLength, 0)
  t.true(result.ok)
  t.deepEqual(result.ok && [...result.value.data], [2, 4, 6])
  await pool.close()
})

test('ownBuffer sends a slice without the take around it', (t) => {
  const take = new Float32Array(1000)
  const slice = ownBuffer(take.subarray(100, 200))
  t.is(slice.buffer.byteLength, 400)
  t.is(ownBuffer(take), take)
  t.deepEqual(transferablesOf({ a: [take, take], b: { c: slice } }), [
    take.buffer,
    slice.buffer,
  ])
})

for (const [where, options] of both) {
  test(`a job waiting its turn can be cancelled, on ${where}`, async (t) => {
    const pool = createWorkerPool({ modules: [testJobs], ...options })
    const first = pool.run('spin', { ms: 100 })
    const controller = new AbortController()
    const second = pool.run('echo', { value: 2 }, { signal: controller.signal })
    controller.abort()
    t.like(await second, { ok: false, reason: 'cancelled' })
    t.like(await first, { ok: true })
    await pool.close()
  })
}

test('a running job that is cancelled ends at once, and its thread is replaced', async (t) => {
  const pool = createWorkerPool({ modules: [testJobs], cancelGraceMs: 20 })
  const controller = new AbortController()
  const long = pool.run('spin', { ms: 30_000 }, { signal: controller.signal })
  await delay(100)
  const cancelled = performance.now()
  controller.abort()
  t.like(await long, { ok: false, reason: 'cancelled' })
  // The next job doesn't wait out the thirty seconds. The bound is loose, as
  // a busy runner can take seconds to start the new thread.
  t.deepEqual(await pool.run('echo', { value: 'next' }), {
    ok: true,
    value: 'next',
  })
  t.true(performance.now() - cancelled < 15_000)
  await pool.close()
})

test('a job that watches its signal stops when cancelled', async (t) => {
  // Without a grace period the thread would be stopped first.
  const pool = createWorkerPool({
    modules: [testJobs],
    cancelGraceMs: 10_000,
  })
  const controller = new AbortController()
  const waiting = pool.run('wait', { ms: 5000 }, { signal: controller.signal })
  await delay(50)
  controller.abort()
  t.like(await waiting, { reason: 'cancelled' })
  // The same thread is free again as soon as the job stops.
  const started = performance.now()
  t.like(await pool.run('echo', { value: 1 }), { ok: true })
  t.true(performance.now() - started < 1000)
  await pool.close()
})

test('on a lane, a newer job cancels the one before it', async (t) => {
  const worker = createAudioWorker({ cancelGraceMs: 10 })
  const sets = worker.lane()
  const first = sets.run('loadSliceSet', {
    folder: set.folder,
    sampleRate: 44_100,
  })
  const second = sets.run('loadSliceSet', {
    folder: set.folder,
    sampleRate: 22_050,
  })
  t.like(await first, { ok: false, reason: 'cancelled' })
  const loaded = await second
  t.true(loaded.ok)
  t.is(loaded.ok ? loaded.value.slices[0]!.sound.length : 0, 22_050)
  sets.cancel()
  await worker.close()
})

test('a thread that crashes fails its job, and the next job gets a new one', async (t) => {
  const pool = createWorkerPool({ modules: [testJobs] })
  const crashed = await pool.run('crash', {})
  t.like(crashed, { ok: false, reason: 'crashed' })
  t.regex(crashed.ok ? '' : crashed.error, /exit code 3/v)
  t.deepEqual(await pool.run('where', {}), { ok: true, value: 'thread' })
  t.is(pool.mode, 'threads')
  await pool.close()
})

test('jobs run inline when the threads cannot load their modules', async (t) => {
  const pool = createWorkerPool({ modules: [brokenJobs] })
  t.deepEqual(await pool.run('where', {}), { ok: true, value: 'main' })
  t.is(pool.mode, 'inline')
  await pool.close()
})

test('jobs run inline when no thread can start', async (t) => {
  const pool = createWorkerPool({
    modules: [testJobs],
    startThread() {
      throw new Error('no threads here')
    },
  })
  t.deepEqual(await pool.run('where', {}), { ok: true, value: 'main' })
  t.is(pool.mode, 'inline')
  await pool.close()
})

test('closing the pool ends its jobs as closed, and stops its threads', async (t) => {
  const terminated: number[] = []
  let started = 0
  const pool = createWorkerPool({
    modules: [testJobs],
    startThread(): ThreadLike {
      const number = ++started
      const listeners: Record<string, Array<(value: unknown) => void>> = {}
      const emit = (event: string, value: unknown) => {
        for (const listener of listeners[event] ?? []) {
          listener(value)
        }
      }

      setTimeout(() => {
        emit('message', { type: 'ready' } satisfies ThreadMessage)
      }, 0)
      return {
        postMessage() {
          // Never answers.
        },
        on(event: string, listener: (value: never) => void) {
          ;(listeners[event] ??= []).push(listener as (value: unknown) => void)
          return this
        },
        ref() {
          // Nothing keeps the process alive here.
        },
        unref() {
          // Nor here.
        },
        terminate() {
          terminated.push(number)
        },
      }
    },
  })
  const waiting = pool.run('echo', { value: 1 })
  await delay(20)
  t.is(pool.pending, 1)
  await pool.close()
  t.like(await waiting, { ok: false, reason: 'closed' })
  t.deepEqual(terminated, [1])
  t.like(await pool.run('echo', { value: 1 }), { ok: false, reason: 'closed' })
  await pool.close()
})

const child = fileURLToPath(
  new URL('fixtures/worker-child.js', import.meta.url)
)

test('awaiting close keeps the process going until the threads have stopped', (t) => {
  const stdout = run(process.execPath, [child, 'close'], { timeout: 10_000 })
  t.is(stdout, 'closed\n')
})

test('an app using the pool ends on its own when its work is done', (t) => {
  const started = performance.now()
  const stdout = run(process.execPath, [child, 'done'], {
    timeout: 10_000,
  })
  t.is(stdout, 'done\n')
  t.true(performance.now() - started < 10_000)
})

test('Ctrl+C ends an app at once while a job holds its thread', async (t) => {
  const { code, output, took } = await new Promise<{
    code: number | undefined
    output: string
    took: number
  }>((resolve) => {
    const running = spawn(process.execPath, [child, 'signal'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let printed = ''
    let sentAt = 0
    running.stdout.setEncoding('utf8')
    running.stdout.on('data', (chunk: string) => {
      printed += chunk
      if (sentAt !== 0 || !printed.includes('ready')) {
        return
      }

      sentAt = performance.now()
      running.kill('SIGINT')
    })
    running.on('exit', (status) => {
      resolve({
        code: status ?? undefined,
        output: printed,
        took: performance.now() - sentAt,
      })
    })
  })
  t.is(code, 130)
  // The minute-long job was ended as closed, not waited for.
  t.true(output.includes('long job: closed'), `it printed ${output}`)
  t.true(took < 5000)
})

test('the thread entry is spawned from the built output', (t) => {
  const entry = new URL('../worker-thread.js', import.meta.url)
  const jobsFile = new URL('../worker.js', import.meta.url)
  t.true(fs.existsSync(entry))
  t.true(fs.existsSync(jobsFile))
  t.is(new URL(audioJobs.url).href, jobsFile.href)
})

test('the worker loads from the packed package, as an app installs it', (t) => {
  // Inside dist, so the package's own dependencies resolve from the repo.
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const place = fs.mkdtempSync(path.join(root, 'dist', 'test', 'pack-'))
  try {
    const stdout = run(
      'npm',
      ['pack', '--ignore-scripts', '--json', '--pack-destination', place],
      { cwd: root }
    )
    const [{ filename }] = JSON.parse(stdout) as [{ filename: string }]
    const installed = path.join(place, 'node_modules', '@gfargo')
    fs.mkdirSync(installed, { recursive: true })
    run('tar', ['-xzf', path.join(place, filename), '-C', installed])
    fs.renameSync(
      path.join(installed, 'package'),
      path.join(installed, 'tsoundkit')
    )
    // An app of its own, so the package is found in its node_modules and
    // not as the repo's own name.
    fs.writeFileSync(
      path.join(place, 'package.json'),
      JSON.stringify({ name: 'app', type: 'module', private: true })
    )
    const script = `
      import { createAudioWorker } from '@gfargo/tsoundkit/worker'
      const worker = createAudioWorker()
      const result = await worker.run('readWav', { file: ${JSON.stringify(toneFile)} })
      const { fileURLToPath } = await import('node:url')
      const { dirname } = await import('node:path')
      console.log(worker.mode, result.ok && result.value.sampleRate, dirname(fileURLToPath(import.meta.resolve('@gfargo/tsoundkit/worker'))))
      await worker.close()
    `
    fs.writeFileSync(path.join(place, 'app.js'), script)
    const output = run(process.execPath, ['app.js'], {
      cwd: place,
      timeout: 20_000,
    })
    const tsoundkit = path.join(installed, 'tsoundkit', 'dist')
    t.is(output.trim(), `threads 48000 ${tsoundkit}`)
  } finally {
    fs.rmSync(place, { recursive: true, force: true })
  }
})

/**
How the event loop fared while `work` ran: the longest it went without
running a 1 ms timer (how long a key press or an audio block would wait),
and how many times the timer ran. The count is what a test can hold to: on
a busy machine the longest wait is whatever the scheduler makes it, but a
loop that is free runs its timer over and over while the work goes on, and
one held up by the work runs it not at all.
*/
const loopDuring = async (
  work: () => unknown
): Promise<{ longest: number; ticks: number }> => {
  let last = performance.now()
  let longest = 0
  let ticks = 0
  const timer = setInterval(() => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
    ticks++
  }, 1)
  await delay(10)
  longest = 0
  ticks = 0
  last = performance.now()
  await work()
  longest = Math.max(longest, performance.now() - last)
  clearInterval(timer)
  return { longest, ticks }
}

/**
The fewest times the timer must have run while a job was on the worker: the
jobs here take a few hundred milliseconds, so even a loaded main thread runs
it far more often than this.
*/
const FREE_LOOP_TICKS = 20

// Alone, so no other test's work holds the main thread meanwhile.
test.serial(
  'the main thread keeps running while a long file is loaded',
  async (t) => {
    // Half a minute of 96 kHz, 24-bit stereo (17 MB), decoded and resampled
    // for the mixer, as a sample for a pad is.
    const file = path.join(folder, 'long.wav')
    fs.writeFileSync(file, wav24(30, 96_000))
    const options = { maxSeconds: 60, maxBytes: 64 * 1024 * 1024 }
    const worker = createAudioWorker()
    // The thread starts before the key press, as an app warms it.
    worker.warm()
    t.like(await worker.run('readWav', { file: toneFile }), { ok: true })

    const inline = await loopDuring(() => loadOneShot(file, 44_100, options))
    let frames = 0
    const threaded = await loopDuring(async () => {
      const result = await worker.run('loadOneShot', {
        file,
        sampleRate: 44_100,
        options,
      })
      frames = result.ok ? result.value.length : 0
    })
    t.is(frames, 30 * 44_100)
    t.log(
      `longest stall: ${inline.longest.toFixed(1)} ms on the main thread, ${threaded.longest.toFixed(1)} ms with the worker`
    )
    t.true(
      inline.longest > 100,
      `loading it on the main thread took ${inline.longest} ms`
    )
    // Loading it here, the timer can't run until it is done.
    t.true(inline.ticks <= 1, `the timer ran ${inline.ticks} times`)
    t.true(
      threaded.ticks >= FREE_LOOP_TICKS,
      `the timer ran only ${threaded.ticks} times while the worker loaded it`
    )
    await worker.close()
  }
)

test('jobs can come from more than one module', async (t) => {
  const worker = createAudioWorker({ modules: [testJobs] })
  t.deepEqual(await worker.run('echo', { value: 'own' }), {
    ok: true,
    value: 'own',
  })
  t.like(await worker.run('readWav', { file: toneFile }), { ok: true })
  t.true(Object.hasOwn(jobs, 'readWav'))
  await worker.close()
})
