import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import {
  cutSlice,
  listSliceSets,
  readSliceManifest,
  saveSliceSet,
  type SaveSliceSetOptions,
  type SliceSetTake,
} from '../slices.js'
import { encodeWav } from '../wav.js'
import { createAudioWorker } from '../worker.js'

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-save-'))
const rate = 48_000

/**
A take with hits and a tone under them, so every slice has sound and the
dither runs.
*/
const takeOf = (seconds: number, slices: number): SliceSetTake => {
  const data = new Float32Array(Math.round(seconds * rate))
  for (let index = 0; index < data.length; index++) {
    data[index] =
      0.3 * Math.sin(index / 17) +
      0.6 * Math.exp(-(index % 12_000) / 900) * Math.sin(index / 3)
  }

  const step = Math.floor(data.length / slices)
  return {
    data,
    sampleRate: rate,
    trim: { start: 100, end: data.length - 100 },
    markers: Array.from(
      { length: slices - 1 },
      (_, index) => (index + 1) * step
    ),
  }
}

/**
A copy of the take whose audio can be moved to the thread.
*/
const copyOf = (take: SliceSetTake): SliceSetTake => ({
  ...take,
  data: new Float32Array(take.data),
})

/**
Every file in a folder and a hash of its bytes, hidden ones too: the same
hashes are the same bytes.
*/
const contents = (folder: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(folder)
      .toSorted()
      .map((file) => [
        file,
        createHash('sha256')
          .update(fs.readFileSync(path.join(folder, file)))
          .digest('hex'),
      ])
  )

const both = [
  ['a thread', {}],
  ['inline', { inline: true }],
] as const

for (const [where, poolOptions] of both) {
  test(`the saveSliceSet job writes what saveSliceSet does, on ${where}`, async (t) => {
    const worker = createAudioWorker(poolOptions)
    t.is(worker.mode, where === 'inline' ? 'inline' : 'threads')
    const take = takeOf(3, 4)
    const options: SaveSliceSetOptions = {
      kind: 'instrument',
      notes: [60, undefined, 64, 200],
      loops: [{ start: 10, end: 2000 }, undefined, { start: 5, end: 3 }],
      fadeIn: 0.002,
    }
    const plain = temporary()
    const viaJob = temporary()
    const sync = saveSliceSet('Drum Loop', take, {
      ...options,
      directory: plain,
    })
    const sent = copyOf(take)
    const result = await worker.run(
      'saveSliceSet',
      {
        name: 'Drum Loop',
        take: sent,
        options: { ...options, directory: viaJob },
      },
      { transfer: [sent.data.buffer as ArrayBuffer] }
    )
    t.true(result.ok)
    if (!result.ok) {
      throw new Error(result.error)
    }

    t.is(
      sent.data.byteLength,
      where === 'a thread' ? 0 : take.data.byteLength,
      'moved to a thread, not copied'
    )

    const saved = result.value
    t.is(saved.name, sync.name)
    t.is(saved.folder, path.join(viaJob, 'drum-loop'))
    t.deepEqual(saved.manifest, sync.manifest)
    t.is(saved.clipped, 0)
    t.deepEqual(
      saved.files,
      ['take.wav', '01.wav', '02.wav', '03.wav', '04.wav', 'slices.json'].map(
        (file) => path.join(saved.folder, file)
      )
    )
    t.deepEqual(contents(saved.folder), contents(sync.folder), 'byte for byte')
    t.deepEqual(fs.readdirSync(viaJob), ['drum-loop'], 'no staging folder left')

    // A name that is taken, even by an empty folder, is left alone.
    fs.mkdirSync(path.join(viaJob, 'kit'))
    fs.mkdirSync(path.join(plain, 'kit'))
    const again = await worker.run('saveSliceSet', {
      name: 'kit',
      take,
      options: { directory: viaJob },
    })
    t.like(again, { ok: true, value: { name: 'kit-2' } })
    t.is(saveSliceSet('kit', take, { directory: plain }).name, 'kit-2')
    t.deepEqual(fs.readdirSync(path.join(viaJob, 'kit')), [])
    const third = await worker.run('saveSliceSet', {
      name: 'Drum Loop',
      take,
      options: { directory: viaJob },
    })
    t.like(third, { ok: true, value: { name: 'drum-loop-2' } })

    // With replace, the set is written over as saveSliceSet does, and a
    // file of the user's beside it is kept.
    const fewer = { ...take, markers: take.markers.slice(0, 1) }
    for (const directory of [plain, viaJob]) {
      fs.writeFileSync(path.join(directory, 'drum-loop', 'notes.txt'), 'mine')
    }

    saveSliceSet('drum-loop', fewer, { directory: plain, replace: true })
    const replaced = await worker.run('saveSliceSet', {
      name: 'drum-loop',
      take: fewer,
      options: { directory: viaJob, replace: true },
    })
    t.like(replaced, { ok: true, value: { name: 'drum-loop' } })
    t.deepEqual(
      contents(path.join(viaJob, 'drum-loop')),
      contents(path.join(plain, 'drum-loop'))
    )
    t.is(readSliceManifest(path.join(viaJob, 'drum-loop')).slices.length, 2)

    t.like(
      await worker.run('saveSliceSet', {
        name: 'empty',
        take: { ...take, trim: { start: 5, end: 5 } },
        options: { directory: viaJob },
      }),
      {
        ok: false,
        reason: 'failed',
        error: 'nothing to save: the take is empty',
      }
    )
    t.false(
      fs.readdirSync(viaJob).some((name) => name.startsWith('.')),
      'a failed save leaves nothing behind'
    )
    await worker.close()
  })
}

test('the job applies a gain and each slice’s own level, as tSampler did before saving', async (t) => {
  const worker = createAudioWorker()
  const take = takeOf(2, 3)
  const gain = 1.8
  const levels = [0.5, undefined, 1.25]
  // The old way: the take turned up on the main thread, saved, then the
  // levelled slices written again from the take as recorded.
  const plain = temporary()
  let clipped = 0
  const louder = take.data.map((value, index) => {
    const turned = value * gain
    if (
      Math.abs(turned) > 1 &&
      index >= take.trim.start &&
      index < take.trim.end
    ) {
      clipped++
    }

    return Math.min(1, Math.max(-1, turned))
  })
  const sync = saveSliceSet(
    'levels',
    { ...take, data: louder },
    { directory: plain }
  )
  for (const [index, slice] of sync.manifest.slices.entries()) {
    const level = levels[index]
    if (level === undefined) {
      continue
    }

    const sound = cutSlice(take.data, slice, { sampleRate: rate }).map(
      (value) => value * level
    )
    fs.writeFileSync(path.join(sync.folder, slice.file), encodeWav(sound, rate))
  }

  const viaJob = temporary()
  const sent = copyOf(take)
  const result = await worker.run(
    'saveSliceSet',
    {
      name: 'levels',
      take: sent,
      options: { directory: viaJob, gain, sliceGains: levels },
    },
    { transfer: [sent.data.buffer as ArrayBuffer] }
  )
  t.true(clipped > 0)
  t.like(result, { ok: true, value: { clipped } })
  t.deepEqual(contents(path.join(viaJob, 'levels')), contents(sync.folder))
  await worker.close()
})

/**
Wait until a save has started writing in `directory`.
*/
const underWay = async (directory: string) => {
  while (fs.readdirSync(directory).every((name) => !name.startsWith('.'))) {
    // eslint-disable-next-line no-await-in-loop -- polling
    await delay(5)
  }
}

test('a save cancelled halfway leaves no set and no folder', async (t) => {
  // Long enough to be cancelled while it works; the grace lets it stop
  // itself.
  const worker = createAudioWorker({ cancelGraceMs: 10_000 })
  worker.warm()
  const directory = temporary()
  const take = takeOf(300, 32)
  const controller = new AbortController()
  const saving = worker.run(
    'saveSliceSet',
    { name: 'long', take, options: { directory } },
    { signal: controller.signal, transfer: [take.data.buffer as ArrayBuffer] }
  )
  await underWay(directory)
  controller.abort()
  t.like(await saving, { ok: false, reason: 'cancelled' })
  // The next job runs once the thread is free, so the save has stopped.
  const next = takeOf(0.5, 2)
  t.like(
    await worker.run('saveSliceSet', {
      name: 'next',
      take: next,
      options: { directory },
    }),
    { ok: true }
  )
  t.deepEqual(fs.readdirSync(directory), ['next'])
  await worker.close()
})

test('a save whose thread is stopped halfway leaves no set', async (t) => {
  const worker = createAudioWorker({ cancelGraceMs: 1 })
  worker.warm()
  const directory = temporary()
  const take = takeOf(300, 32)
  const controller = new AbortController()
  const saving = worker.run(
    'saveSliceSet',
    { name: 'long', take, options: { directory } },
    { signal: controller.signal, transfer: [take.data.buffer as ArrayBuffer] }
  )
  await underWay(directory)
  controller.abort()
  t.like(await saving, { ok: false, reason: 'cancelled' })
  await delay(200)
  t.deepEqual(listSliceSets(directory), [])
  t.false(fs.existsSync(path.join(directory, 'long')))
  await worker.close()
})

test('a staging folder left by a process that has gone is cleared by the next save', async (t) => {
  const directory = temporary()
  const gone = spawnSync(process.execPath, ['-e', '0']).pid
  const left = path.join(directory, `.tsoundkit-saving-${gone}-left`)
  fs.mkdirSync(left)
  fs.writeFileSync(path.join(left, 'take.wav'), 'half')
  const mine = path.join(directory, `.tsoundkit-saving-${process.pid}-busy`)
  fs.mkdirSync(mine)
  const worker = createAudioWorker()
  t.like(
    await worker.run('saveSliceSet', {
      name: 'after',
      take: takeOf(0.5, 2),
      options: { directory },
    }),
    { ok: true }
  )
  t.false(fs.existsSync(left))
  t.true(fs.existsSync(mine), 'a save still running in this process is left be')
  await worker.close()
})

const child = fileURLToPath(new URL('fixtures/save-child.js', import.meta.url))

test('Ctrl+C during a save leaves no half-written set', async (t) => {
  const directory = temporary()
  const { code, output } = await new Promise<{
    code: number | undefined
    output: string
  }>((resolve) => {
    const running = spawn(process.execPath, [child, directory], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let printed = ''
    running.stdout.setEncoding('utf8')
    running.stdout.on('data', (chunk: string) => {
      printed += chunk
      if (printed.includes('ready')) {
        running.kill('SIGINT')
      }
    })
    running.on('exit', (status) => {
      resolve({ code: status ?? undefined, output: printed })
    })
  })
  t.is(code, 130)
  t.true(output.includes('save: closed'), `it printed ${output}`)
  t.deepEqual(listSliceSets(directory), [])
  t.deepEqual(
    fs.readdirSync(directory).filter((name) => !name.startsWith('.')),
    [],
    'no folder for the set'
  )
  // The next save clears what the stopped one left.
  const worker = createAudioWorker()
  t.like(
    await worker.run('saveSliceSet', {
      name: 'next',
      take: takeOf(0.5, 2),
      options: { directory },
    }),
    { ok: true }
  )
  t.deepEqual(fs.readdirSync(directory), ['next'])
  await worker.close()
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
  'the main thread keeps running while a long take is saved',
  async (t) => {
    // Five minutes at 48 kHz in 32 slices, as a long take in tSampler.
    const take = takeOf(300, 32)
    const worker = createAudioWorker()
    worker.warm()
    t.like(
      await worker.run('resample', {
        data: new Float32Array(4),
        from: 1,
        to: 1,
      }),
      { ok: true }
    )
    const plain = temporary()
    const viaJob = temporary()
    const inline = await loopDuring(() =>
      saveSliceSet('long', take, { directory: plain })
    )
    const sent = copyOf(take)
    let ok = false
    const threaded = await loopDuring(async () => {
      const result = await worker.run(
        'saveSliceSet',
        { name: 'long', take: sent, options: { directory: viaJob } },
        { transfer: [sent.data.buffer as ArrayBuffer] }
      )
      ok = result.ok
    })
    t.true(ok)
    t.log(
      `longest stall: ${inline.longest.toFixed(1)} ms with saveSliceSet, ${threaded.longest.toFixed(1)} ms with the job`
    )
    t.true(
      inline.longest > 100,
      `saveSliceSet held the main thread for ${inline.longest} ms`
    )
    // Saving it here, the timer can't run until it is done.
    t.true(inline.ticks <= 1, `the timer ran ${inline.ticks} times`)
    t.true(
      threaded.ticks >= FREE_LOOP_TICKS,
      `the timer ran only ${threaded.ticks} times while the job saved it`
    )
    t.deepEqual(
      contents(path.join(viaJob, 'long')),
      contents(path.join(plain, 'long'))
    )
    await worker.close()
  }
)
