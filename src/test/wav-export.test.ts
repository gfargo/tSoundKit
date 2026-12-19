import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { decodeWav, encodeWav } from '../wav.js'
import {
  breathe,
  exportProgressText,
  exportWav,
  ExportCancelled,
  finishSlices,
  isExportCancelled,
  MAX_WAV_SECONDS,
  runSlices,
  wavInSlices,
  wavLengthProblem,
  type SliceWork,
} from '../wav-export.js'

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-wav-'))

// A second of stereo noise-ish audio, rendered in four slices that say how
// far they've got.
const AUDIO = Float32Array.from(
  { length: 2 * 44_100 },
  (_empty, index) => Math.sin(index / 7) * 0.5
)

function* render(audio = AUDIO, slices = 4): SliceWork<Float32Array> {
  for (let slice = 1; slice < slices; slice++) {
    yield slice / slices
  }

  return audio
}

test('a WAV made in slices is the same, byte for byte, as encodeWav', (t) => {
  const whole = encodeWav(AUDIO, 44_100, 2)
  const sliced = wavInSlices(render(), { sampleRate: 44_100 })
  t.deepEqual(finishSlices(sliced), whole)
  // Slices of any size, and audio already rendered.
  t.deepEqual(
    finishSlices(wavInSlices(AUDIO, { sampleRate: 44_100, sliceFrames: 1000 })),
    whole
  )
  const mono = Float32Array.from([0, 0.25, -1, 1, 0.5])
  t.deepEqual(
    finishSlices(
      wavInSlices(mono, { sampleRate: 22_050, channels: 1, sliceFrames: 2 })
    ),
    encodeWav(mono, 22_050, 1)
  )
})

test('an empty render makes an empty WAV file', (t) => {
  const bytes = finishSlices(
    wavInSlices(new Float32Array(0), { sampleRate: 44_100 })
  )
  t.deepEqual(bytes, encodeWav(new Float32Array(0), 44_100, 2))
  t.is(decodeWav(bytes).data.length, 0)
})

test('runSlices gives the event loop a turn between slices', async (t) => {
  let turns = 0
  const timer = setInterval(() => {
    turns++
  }, 0)
  let slices = 0
  const work = (function* () {
    for (let index = 0; index < 20; index++) {
      slices++
      yield
    }

    return 'done'
  })()
  const pause = async () =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, 1)
    })
  t.is(await runSlices(work, { pause }), 'done')
  clearInterval(timer)
  t.is(slices, 20)
  t.true(turns > 0)
})

test('progress rises from 0 to 1, rendering then encoding', async (t) => {
  const seen: number[] = []
  await runSlices(
    wavInSlices(render(), { sampleRate: 44_100, sliceFrames: 11_025 }),
    {
      onProgress(fraction) {
        seen.push(fraction)
      },
    }
  )
  t.true(seen.length > 4)
  t.is(seen.at(-1), 1)
  for (let index = 1; index < seen.length; index++) {
    t.true(seen[index]! >= seen[index - 1]!)
  }

  // Most of it is the render's own progress.
  t.is(seen[0], 0.25 * 0.9)
})

test('aborting stops the work and closes the render', async (t) => {
  const controller = new AbortController()
  let closed = false
  let slices = 0
  const slow = (function* (): SliceWork<Float32Array> {
    try {
      for (;;) {
        slices++
        if (slices === 3) {
          controller.abort()
        }

        yield
      }
    } finally {
      closed = true
    }
  })()
  const error = await t.throwsAsync(
    runSlices(wavInSlices(slow, { sampleRate: 44_100 }), {
      signal: controller.signal,
    })
  )
  t.true(isExportCancelled(error))
  t.true(closed)
  t.is(slices, 3)
  t.true(isExportCancelled(new ExportCancelled()))
  t.false(isExportCancelled(new Error('disk full')))
})

test('exportWav writes the file through the atomic write', async (t) => {
  const file = path.join(folder(), 'new', 'loop.wav')
  const size = await exportWav(file, render(), { sampleRate: 44_100 })
  const written = fs.readFileSync(file)
  t.is(size, written.length)
  t.deepEqual(new Uint8Array(written), encodeWav(AUDIO, 44_100, 2))
  // No temporary file is left beside it.
  t.deepEqual(fs.readdirSync(path.dirname(file)), ['loop.wav'])
})

test('exportWav takes the app’s own write', async (t) => {
  const writes: Array<[string, number]> = []
  await exportWav('x.wav', AUDIO, {
    sampleRate: 44_100,
    async write(file, data) {
      writes.push([file, data.length])
    },
  })
  t.deepEqual(writes, [['x.wav', 44 + AUDIO.length * 2]])
})

test('a cancelled export writes nothing', async (t) => {
  const file = path.join(folder(), 'loop.wav')
  const controller = new AbortController()
  controller.abort()
  const error = await t.throwsAsync(
    exportWav(file, render(), {
      sampleRate: 44_100,
      signal: controller.signal,
    })
  )
  t.true(isExportCancelled(error))
  t.false(fs.existsSync(file))
})

test('an export over the limit is refused before any work', async (t) => {
  const file = path.join(folder(), 'long.wav')
  let started = false
  const work = (function* (): SliceWork<Float32Array> {
    started = true
    yield
    return AUDIO
  })()
  await t.throwsAsync(
    exportWav(file, work, { sampleRate: 44_100, seconds: 25 * 60 }),
    { message: 'Too long for a WAV file: 25 minutes, and the most is 20' }
  )
  t.false(started)
  t.false(fs.existsSync(file))
  // An app's own limit.
  await t.throwsAsync(
    exportWav(file, AUDIO, { sampleRate: 44_100, seconds: 90, most: 60 }),
    { message: 'Too long for a WAV file: 2 minutes, and the most is 1' }
  )
})

test('the length limit is 20 minutes, in one wording', (t) => {
  t.is(MAX_WAV_SECONDS, 1200)
  t.is(wavLengthProblem(MAX_WAV_SECONDS), undefined)
  t.is(wavLengthProblem(0), undefined)
  t.is(
    wavLengthProblem(MAX_WAV_SECONDS + 1),
    'Too long for a WAV file: 21 minutes, and the most is 20'
  )
  t.is(
    wavLengthProblem(Infinity),
    'Too long for a WAV file: the most is 20 minutes'
  )
  t.is(wavLengthProblem(NaN), 'Too long for a WAV file: the most is 20 minutes')
})

test('the progress line steps by tens', (t) => {
  t.is(exportProgressText('loop.wav', 0), 'Writing loop.wav… 0%')
  t.is(exportProgressText('loop.wav', 0.47), 'Writing loop.wav… 40%')
  t.is(exportProgressText('loop.wav', 1), 'Writing loop.wav… 100%')
  t.is(exportProgressText('loop.wav', 2), 'Writing loop.wav… 100%')
})

test('breathe waits a turn of the event loop', async (t) => {
  let ran = false
  setImmediate(() => {
    ran = true
  })
  await breathe()
  t.true(ran)
})
