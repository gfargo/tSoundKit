import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  decodeWav,
  encodeWav,
  loadOneShot,
  readWavInfo,
  resample,
  WAV_LIMITS,
} from '../wav.js'

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-wav-'))

/**
A mono 16-bit file at 8000 Hz, with its header changed by `edit`.
*/
const wavWith = (
  edit: (view: DataView) => void,
  samples = new Float32Array(8)
): Uint8Array => {
  const bytes = encodeWav(samples, 8000)
  edit(new DataView(bytes.buffer))
  return bytes
}

/**
An 8-bit mono file of `frames` frames, with a `LIST` chunk of `padding`
bytes before the audio.
*/
const longWav = (sampleRate: number, frames: number, padding = 0) => {
  const bytes = new Uint8Array(44 + padding + 8 + frames)
  const view = new DataView(bytes.buffer)
  const text = (value: string, at: number) => {
    bytes.set(new TextEncoder().encode(value), at)
  }

  text('RIFF', 0)
  view.setUint32(4, bytes.length - 8, true)
  text('WAVEfmt ', 8)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  text('LIST', 36)
  view.setUint32(40, padding, true)
  const data = 44 + padding
  text('data', data)
  view.setUint32(data + 4, frames, true)
  // 8-bit silence is 128.
  bytes.fill(128, data + 8)
  return bytes
}

test('a sample rate of 0 is refused', (t) => {
  const bytes = wavWith((view) => {
    view.setUint32(24, 0, true)
  })
  t.throws(() => decodeWav(bytes), {
    message: 'unsupported WAV sample rate (0 Hz), not 1000-768000 Hz',
  })
  t.throws(() => readWavInfo(bytes), { message: /sample rate \(0 Hz\)/v })
})

test('sample rates outside the range are refused', (t) => {
  for (const rate of [1, 999, 768_001, 4_000_000_000]) {
    const bytes = wavWith((view) => {
      view.setUint32(24, rate, true)
    })
    t.throws(() => decodeWav(bytes), { message: /sample rate/v })
  }

  for (const rate of [WAV_LIMITS.minSampleRate, WAV_LIMITS.maxSampleRate]) {
    const bytes = wavWith((view) => {
      view.setUint32(24, rate, true)
    })
    t.is(decodeWav(bytes).sampleRate, rate)
  }
})

test('too many channels are refused', (t) => {
  const bytes = wavWith((view) => {
    view.setUint16(22, 65, true)
  })
  t.throws(() => decodeWav(bytes), {
    message: /channels, more than 64$/v,
  })
})

test('a fmt chunk too short to hold the format is refused', (t) => {
  const bytes = wavWith((view) => {
    view.setUint32(16, 8, true)
  })
  t.throws(() => decodeWav(bytes), {
    message: 'WAV file has a broken fmt chunk',
  })
})

test('resampling from or to 0 Hz says so', (t) => {
  const data = new Float32Array(4)
  t.throws(() => resample(data, 0, 44_100), {
    instanceOf: RangeError,
    message: "can't resample from 0 Hz to 44100 Hz",
  })
  t.throws(() => resample(data, 44_100, NaN), { instanceOf: RangeError })
})

test('the header is read without the audio', (t) => {
  const bytes = encodeWav(new Float32Array(16_000), 8000, 2)
  t.deepEqual(readWavInfo(bytes), {
    sampleRate: 8000,
    channels: 2,
    bitsPerSample: 16,
    float: false,
    frames: 8000,
    seconds: 1,
  })
  // Only the first 44 bytes, with the size of the whole file.
  t.is(readWavInfo(bytes.subarray(0, 44), bytes.length).seconds, 1)
  // A data chunk that says it runs past the end stops at the end.
  t.is(readWavInfo(bytes.subarray(0, 44), 44 + 4000).frames, 1000)
})

test('a one-shot is mono, at the rate asked for, with soft edges', (t) => {
  const file = path.join(folder(), 'kick.wav')
  const stereo = new Float32Array(2 * 4410).fill(0.5)
  fs.writeFileSync(file, encodeWav(stereo, 22_050, 2))
  const sound = loadOneShot(file, 44_100)
  t.is(sound.length, 8820)
  t.is(sound[0], 0)
  t.is(sound.at(-1), 0)
  t.true(Math.abs(sound[4410]! - 0.5) < 0.01)
  const unfaded = loadOneShot(file, 22_050, { fadeIn: 0, fadeOut: 0 })
  t.true(Math.abs(unfaded[0]! - 0.5) < 0.001)
})

test.serial('a one-shot that is too long is refused from its header', (t) => {
  const file = path.join(folder(), 'song.wav')
  fs.writeFileSync(file, longWav(1000, 21_000))
  const { readFileSync } = fs
  let reads = 0
  fs.readFileSync = ((...arguments_: Parameters<typeof readFileSync>) => {
    reads++
    return readFileSync(...arguments_)
  }) as typeof readFileSync
  try {
    t.throws(() => loadOneShot(file, 44_100), {
      message: 'longer than 20 seconds',
    })
    t.throws(() => loadOneShot(file, 44_100, { maxSeconds: 5 }), {
      message: 'longer than 5 seconds',
    })
    t.is(reads, 0)
    t.is(loadOneShot(file, 1000, { maxSeconds: 30 }).length, 21_000)
    t.is(reads, 1)
  } finally {
    fs.readFileSync = readFileSync
  }
})

test('a one-shot whose audio starts far into the file still loads', (t) => {
  const directory = folder()
  const short = path.join(directory, 'short.wav')
  fs.writeFileSync(short, longWav(1000, 1000, 100_000))
  t.is(loadOneShot(short, 1000).length, 1000)
  const long = path.join(directory, 'long.wav')
  fs.writeFileSync(long, longWav(1000, 25_000, 100_000))
  t.throws(() => loadOneShot(long, 1000), {
    message: 'longer than 20 seconds',
  })
})

test('a one-shot that is missing, a folder, too big or broken says why', (t) => {
  const directory = folder()
  t.throws(() => loadOneShot(path.join(directory, 'none.wav'), 44_100), {
    message: 'not found',
  })
  t.throws(() => loadOneShot(directory, 44_100), { message: 'not a file' })
  const file = path.join(directory, 'big.wav')
  fs.writeFileSync(file, longWav(1000, 2000))
  t.throws(() => loadOneShot(file, 44_100, { maxBytes: 1000 }), {
    message: 'too big',
  })
  const zero = path.join(directory, 'zero.wav')
  const bytes = longWav(1000, 10)
  new DataView(bytes.buffer).setUint32(24, 0, true)
  fs.writeFileSync(zero, bytes)
  t.throws(() => loadOneShot(zero, 44_100), { message: /sample rate/v })
  const empty = path.join(directory, 'empty.wav')
  fs.writeFileSync(empty, '')
  t.throws(() => loadOneShot(empty, 44_100), { message: 'not a WAV file' })
})

test.serial(
  'a one-shot in an encoding it cannot play is refused from its header',
  (t) => {
    const directory = folder()
    // ADPCM (format 2), 4-bit, past the 64 KiB read first.
    const adpcm = longWav(8000, 100_000)
    const view = new DataView(adpcm.buffer)
    view.setUint16(20, 2, true)
    view.setUint16(34, 4, true)
    const file = path.join(directory, 'adpcm.wav')
    fs.writeFileSync(file, adpcm)
    // The same, with its audio past the first read, behind a long chunk.
    const late = longWav(8000, 1000, 100_000)
    new DataView(late.buffer).setUint16(20, 2, true)
    const lateFile = path.join(directory, 'late.wav')
    fs.writeFileSync(lateFile, late)
    // Not a WAV file at all.
    const mp3 = path.join(directory, 'song.wav')
    fs.writeFileSync(mp3, new Uint8Array(100_000).fill(0xff))
    const { readFileSync } = fs
    let reads = 0
    fs.readFileSync = ((...arguments_: Parameters<typeof readFileSync>) => {
      reads++
      return readFileSync(...arguments_)
    }) as typeof readFileSync
    try {
      t.throws(() => loadOneShot(file, 44_100), {
        message: 'unsupported WAV encoding (format 2)',
      })
      t.throws(() => loadOneShot(lateFile, 44_100), {
        message: 'unsupported WAV encoding (format 2)',
      })
      t.throws(() => loadOneShot(mp3, 44_100), { message: 'not a WAV file' })
      t.is(reads, 0)
    } finally {
      fs.readFileSync = readFileSync
    }
  }
)

test('a file with a fmt chunk but no audio says so', (t) => {
  const bytes = encodeWav(new Float32Array(8), 8000).subarray(0, 36)
  t.throws(() => decodeWav(bytes), {
    message: 'WAV file has no fmt or data chunk',
  })
  t.throws(() => decodeWav(new TextEncoder().encode('RIFF\0\0\0\0WAVE')), {
    message: 'WAV file has no fmt or data chunk',
  })
})
