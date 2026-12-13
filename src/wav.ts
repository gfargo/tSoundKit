import fs from 'node:fs'
import { fadeEdges } from './dsp.js'

export type DecodedWav = {
  sampleRate: number
  channels: number
  /**
  The audio mixed down to one channel, from -1 to 1.
  */
  data: Float32Array
}

const PCM = 1
const FLOAT = 3
const EXTENSIBLE = 0xff_fe

/**
The sample rates and channel counts `decodeWav` and `readWavInfo` accept.
Anything outside is a broken header, or a file no player here could use.
*/
export const WAV_LIMITS = {
  minSampleRate: 1000,
  maxSampleRate: 768_000,
  maxChannels: 64,
} as const

/**
What a WAV file's header says, read without decoding the audio.
*/
export type WavInfo = {
  sampleRate: number
  channels: number
  bitsPerSample: number
  /**
  Whether the samples are floats rather than whole numbers.
  */
  float: boolean
  /**
  Frames of audio in the data chunk (one sample per channel each).
  */
  frames: number
  seconds: number
}

type WavHeader = {
  format: number
  channels: number
  sampleRate: number
  bits: number
  /**
  Where the audio starts and ends in the file.
  */
  data: { start: number; end: number }
}

/**
Errors that only say the bytes read so far end before the header does. Read
from the start of a file, these leave room for a longer read; every other
header error holds for the whole file.
*/
const cutShort = new WeakSet<Error>()

const headerCutShort = (message: string) => {
  const error = new Error(message)
  cutShort.add(error)
  return error
}

/**
Read and check the chunks of a WAV file. `bytes` may be only the start of
the file, as long as it reaches the data chunk's header; `fileSize` is then
the size of the whole file.
*/
const readHeader = (bytes: Uint8Array, fileSize = bytes.length): WavHeader => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (at: number) =>
    String.fromCodePoint(...bytes.subarray(at, at + 4))
  if (bytes.length < 12 || ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') {
    throw new Error('not a WAV file')
  }

  let format: number | undefined
  let channels = 1
  let sampleRate = 44_100
  let bits = 16
  let data: { start: number; end: number } | undefined

  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = ascii(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      if (size < 16) {
        throw new Error('WAV file has a broken fmt chunk')
      }

      if (body + 16 > bytes.length) {
        throw headerCutShort('WAV file has a broken fmt chunk')
      }

      format = view.getUint16(body, true)
      channels = view.getUint16(body + 2, true)
      sampleRate = view.getUint32(body + 4, true)
      bits = view.getUint16(body + 14, true)
      if (format === EXTENSIBLE && size >= 26 && body + 26 <= bytes.length) {
        // The real format is the first two bytes of the sub-format GUID.
        format = view.getUint16(body + 24, true)
      }
    } else if (id === 'data') {
      data = { start: body, end: Math.min(fileSize, body + size) }
    }

    // Chunks are padded to an even length.
    offset = body + size + (size % 2)
  }

  if (format === undefined) {
    throw headerCutShort('WAV file has no fmt or data chunk')
  }

  // The format is checked before looking for the audio, so a file that can't
  // be played is refused from its fmt chunk alone.
  if (channels < 1) {
    throw new Error('WAV file has no channels')
  }

  if (channels > WAV_LIMITS.maxChannels) {
    throw new Error(
      `WAV file has ${channels} channels, more than ${WAV_LIMITS.maxChannels}`
    )
  }

  if (
    sampleRate < WAV_LIMITS.minSampleRate ||
    sampleRate > WAV_LIMITS.maxSampleRate
  ) {
    throw new Error(
      `unsupported WAV sample rate (${sampleRate} Hz), not ${WAV_LIMITS.minSampleRate}-${WAV_LIMITS.maxSampleRate} Hz`
    )
  }

  // Checks the format and bit depth.
  sampleReader(format, bits)
  if (data === undefined) {
    throw headerCutShort('WAV file has no fmt or data chunk')
  }

  return { format, channels, sampleRate, bits, data }
}

/**
What a WAV file holds, from its header alone. `bytes` can be the whole file
or just its start, up to the data chunk's header, with `fileSize` the size of
the whole file. Throws on the same headers `decodeWav` does.
*/
export const readWavInfo = (
  bytes: Uint8Array,
  fileSize = bytes.length
): WavInfo => {
  const { format, channels, sampleRate, bits, data } = readHeader(
    bytes,
    fileSize
  )
  const frames = Math.max(
    0,
    Math.floor((data.end - data.start) / ((bits / 8) * channels))
  )
  return {
    sampleRate,
    channels,
    bitsPerSample: bits,
    float: format === FLOAT,
    frames,
    seconds: frames / sampleRate,
  }
}

/**
Encode audio as a 16-bit PCM WAV file. `samples` is interleaved when there is
more than one channel. The audio is dithered, as `Pcm16Encoder` does, with a
fixed seed so the same audio always makes the same file.
*/
export const encodeWav = (
  samples: Float32Array,
  sampleRate: number,
  channels = 1
): Uint8Array => {
  const dataSize = samples.length * 2
  const bytes = new Uint8Array(44 + dataSize)
  const view = new DataView(bytes.buffer)
  const ascii = (text: string, at: number) => {
    for (const [index, character] of [...text].entries()) {
      view.setUint8(at + index, character.codePointAt(0)!)
    }
  }

  ascii('RIFF', 0)
  view.setUint32(4, 36 + dataSize, true)
  ascii('WAVE', 8)
  ascii('fmt ', 12)
  view.setUint32(16, 16, true)
  view.setUint16(20, PCM, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  ascii('data', 36)
  view.setUint32(40, dataSize, true)
  bytes.set(new Pcm16Encoder().encode(samples), 44)
  return bytes
}

/**
One sample from -1..1 to a 16-bit integer, clamped, with no dither.
*/
export const toInt16 = (value: number): number =>
  Math.round(Math.max(-1, Math.min(1, value)) * 32_767)

const ENDIAN_PROBE = new Uint16Array([1])
const LITTLE_ENDIAN =
  new Uint8Array(ENDIAN_PROBE.buffer, ENDIAN_PROBE.byteOffset, 2)[0] === 1

/**
Turns float audio into 16-bit little-endian PCM for a player or a file.

Rounding to 16 bits on its own leaves a faint distortion that follows the
music, heard as grit on the tail of a quiet, fading note. TPDF dither (a
least-significant bit of noise) turns it into a steady hiss about 90 dB down,
which the ear ignores. Samples that are exactly zero stay zero, so silence
is silent. Keep one encoder per stream: its noise carries on from one chunk
to the next.
*/
export class Pcm16Encoder {
  private state: number

  constructor(seed = 0x2f_6b_1d_93) {
    this.state = seed >>> 0 === 0 ? 1 : seed >>> 0
  }

  /**
  A new buffer of `samples.length` 16-bit samples, little-endian.
  */
  encode(samples: Float32Array): Uint8Array {
    const pcm = new Int16Array(samples.length)
    let { state } = this
    // An indexed loop is twice as fast as `entries()` on the small blocks a
    // stream sends.
    // eslint-disable-next-line unicorn/no-for-loop
    for (let index = 0; index < samples.length; index++) {
      const value = samples[index]!
      if (value === 0) {
        continue
      }

      // Two uniform values make triangular noise of +-1 LSB (xorshift32).
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      const first = (state >>> 0) / 4_294_967_296
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      const second = (state >>> 0) / 4_294_967_296
      const scaled = value * 32_767 + first - second
      pcm[index] =
        scaled >= 32_767
          ? 32_767
          : scaled <= -32_768
            ? -32_768
            : Math.round(scaled)
    }

    this.state = state
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    if (!LITTLE_ENDIAN) {
      for (let at = 0; at < bytes.length; at += 2) {
        const low = bytes[at]!
        bytes[at] = bytes[at + 1]!
        bytes[at + 1] = low
      }
    }

    return bytes
  }
}

/**
Decode a PCM (8, 16, 24 or 32-bit) or 32/64-bit float WAV file, mixed down to
mono. Throws on anything else, and on a sample rate or channel count outside
`WAV_LIMITS`.
*/
export const decodeWav = (bytes: Uint8Array): DecodedWav => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const { format, channels, sampleRate, bits, data } = readHeader(bytes)
  const read = sampleReader(format, bits)
  const size = bits / 8
  const frames = Math.floor((data.end - data.start) / (size * channels))
  const mono = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0
    for (let channel = 0; channel < channels; channel++) {
      sum += read(view, data.start + (frame * channels + channel) * size)
    }

    mono[frame] = sum / channels
  }

  return { sampleRate, channels, data: mono }
}

const int24 = (view: DataView, offset: number) => {
  const value =
    view.getUint8(offset) |
    (view.getUint8(offset + 1) << 8) |
    (view.getInt8(offset + 2) << 16)
  return value
}

const sampleReader = (
  format: number,
  bits: number
): ((view: DataView, offset: number) => number) => {
  if (format === FLOAT && bits === 32) {
    return (view, offset) => view.getFloat32(offset, true)
  }

  if (format === FLOAT && bits === 64) {
    return (view, offset) => view.getFloat64(offset, true)
  }

  if (format !== PCM) {
    throw new Error(`unsupported WAV encoding (format ${format})`)
  }

  switch (bits) {
    case 8: {
      return (view, offset) => (view.getUint8(offset) - 128) / 128
    }

    case 16: {
      return (view, offset) => view.getInt16(offset, true) / 32_768
    }

    case 24: {
      return (view, offset) => int24(view, offset) / 8_388_608
    }

    case 32: {
      return (view, offset) => view.getInt32(offset, true) / 2_147_483_648
    }

    default: {
      throw new Error(`unsupported WAV bit depth (${bits})`)
    }
  }
}

/**
Zero crossings of the resampling filter on each side. More is sharper and
slower; with the window and cutoff below, 20 keeps aliasing and images about
90 dB down everywhere but the last sliver below the Nyquist frequency.
*/
const SINC_ZEROS = 20
/**
Where the filter's cutoff sits, as a share of the lower of the two Nyquist
frequencies. At the Nyquist frequency itself the filter is only half way
down, so a tone just above it folds back barely quieter; a little below, the
filter is fully closed by then. 0.91 keeps everything to about 80% of the
Nyquist frequency (17.6 kHz at 44.1 kHz) untouched.
*/
const CUTOFF = 0.91
/**
Shape of the Kaiser window on the sinc: higher is quieter outside the band
and softer at its edge.
*/
const KAISER_BETA = 8.5
/**
Table entries per zero crossing; the filter between entries is interpolated.
*/
const SINC_STEPS = 512

/**
A Kaiser-windowed sinc from 0 to `SINC_ZEROS`, one entry past the end so
interpolation never reads outside it.
*/
let sincTable: Float64Array | undefined
const sinc = (): Float64Array => {
  if (sincTable) {
    return sincTable
  }

  const bessel = (x: number): number => {
    let sum = 1
    let term = 1
    for (let k = 1; k < 50; k++) {
      term *= (x / (2 * k)) ** 2
      sum += term
    }

    return sum
  }

  const size = SINC_ZEROS * SINC_STEPS + 2
  sincTable = new Float64Array(size)
  for (let index = 0; index < size; index++) {
    const x = index / SINC_STEPS
    if (x >= SINC_ZEROS) {
      break
    }

    const value = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
    const r = x / SINC_ZEROS
    const window =
      bessel(KAISER_BETA * Math.sqrt(1 - r * r)) / bessel(KAISER_BETA)
    sincTable[index] = value * window
  }

  return sincTable
}

/**
Change the sample rate of mono audio. Also used to pitch a sound:
resampling from twice the rate plays it an octave higher.

The audio is band-limited with a windowed-sinc filter, so lowering the rate
or pitching a sound up doesn't fold its top end back down as harsh, metallic
aliasing (straight-line interpolation does, which is most audible on hi-hats
and cymbals).
*/
export const resample = (
  data: Float32Array,
  from: number,
  to: number
): Float32Array => {
  if (!(from > 0 && to > 0)) {
    throw new RangeError(`can't resample from ${from} Hz to ${to} Hz`)
  }

  if (from === to || data.length === 0) {
    return data
  }

  const output = new Float32Array(resampledLength(data.length, from, to))
  resampleInto(data, from, to, output)
  return output
}

/**
How many samples `resample` returns for `length` samples.
*/
export const resampledLength = (
  length: number,
  from: number,
  to: number
): number =>
  // `length * to / from`, not `length / (from / to)`: the rounded ratio can
  // land a hair under a whole number and lose the last sample.
  from === to ? length : Math.max(1, Math.floor((length * to) / from))

/**
Fill `output[start..end)` with what `resample` would put there. Doing a long
sound a slice at a time keeps a busy thread (one that also feeds a player)
from stalling.
*/
export const resampleInto = (
  data: Float32Array,
  from: number,
  to: number,
  output: Float32Array,
  start = 0,
  end = output.length
): void => {
  const ratio = from / to
  const table = sinc()
  // Going down, the filter's cutoff follows the new, lower Nyquist.
  const cutoff = CUTOFF * Math.min(1, 1 / ratio)
  // Table steps per input sample, and the end of the table.
  const step = cutoff * SINC_STEPS
  const limit = SINC_ZEROS * SINC_STEPS
  const count = data.length
  // The filter's weight from `first` to its end: the taps that fall where the
  // sound has ended or not begun yet, which are silence.
  const tail = (first: number): number => {
    let weights = 0
    for (let at = first; at < limit; at += step) {
      // eslint-disable-next-line unicorn/prefer-math-trunc
      const whole = at | 0
      const low = table[whole]!
      weights += low + (table[whole + 1]! - low) * (at - whole)
    }

    return weights
  }

  for (let index = start; index < end; index++) {
    const position = index * ratio
    const center = Math.floor(position)
    const fraction = position - center
    let sum = 0
    let weights = 0
    // Taps at and left of the position, then right of it, walking out until
    // the filter ends or the sound does.
    let tap = center
    for (let at = fraction * step; at < limit && tap >= 0; at += step) {
      // `| 0` is three times faster than Math.trunc here, and `at` is never negative.
      // eslint-disable-next-line unicorn/prefer-math-trunc
      const whole = at | 0
      const low = table[whole]!
      const weight = low + (table[whole + 1]! - low) * (at - whole)
      sum += data[tap]! * weight
      weights += weight
      tap--
    }

    if (tap < 0) {
      weights += tail((fraction + center + 1) * step)
    }

    tap = center + 1
    for (
      let at = (1 - fraction) * step;
      at < limit && tap < count;
      at += step
    ) {
      // `| 0` is three times faster than Math.trunc here, and `at` is never negative.
      // eslint-disable-next-line unicorn/prefer-math-trunc
      const whole = at | 0
      const low = table[whole]!
      const weight = low + (table[whole + 1]! - low) * (at - whole)
      sum += data[tap]! * weight
      weights += weight
      tap++
    }

    if (tap >= count) {
      weights += tail((1 - fraction + count - center - 1) * step)
    }

    // The whole filter's weight sets the gain, silence included, so a tone
    // keeps its level and a sound that stops short rings no louder than it
    // played.
    output[index] = sum / weights
  }
}

/**
How much of a file `loadOneShot` reads first, to check its header.
*/
const HEAD_BYTES = 64 * 1024

export type OneShotOptions = {
  /**
  The longest sound taken, in seconds (default 20): a hit, not a song.
  */
  maxSeconds?: number
  /**
  Bigger files aren't read at all (default 64 MiB).
  */
  maxBytes?: number
  /**
  Seconds faded in at the start and out at the end, so the sound never
  clicks (default 0.0005 and 0.005). Use 0 to leave an edge alone.
  */
  fadeIn?: number
  fadeOut?: number
}

/**
A WAV file made ready to play as a one-shot: mixed to mono, at `sampleRate`,
with soft edges. The header is checked before the audio is read, so a file
that is too long, or not a WAV file it can play, is refused at once. Throws with a short reason: `not
found`, `not a file`, `too big`, `longer than 20 seconds`, or what
`decodeWav` says.
*/
export const loadOneShot = (
  file: string,
  sampleRate: number,
  {
    maxSeconds = 20,
    maxBytes = 64 * 1024 * 1024,
    fadeIn = 0.0005,
    fadeOut = 0.005,
  }: OneShotOptions = {}
): Float32Array => {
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

  const head = new Uint8Array(Math.min(stats.size, HEAD_BYTES))
  const descriptor = fs.openSync(file, 'r')
  try {
    fs.readSync(descriptor, head, 0, head.length, 0)
  } finally {
    fs.closeSync(descriptor)
  }

  let info: WavInfo | undefined
  try {
    info = readWavInfo(head, stats.size)
  } catch (error) {
    // A long chunk before the audio can push its header past the start read
    // here; the whole file is checked below. Anything else, like an encoding
    // that can't be played, is refused now.
    if (
      head.length === stats.size ||
      !(error instanceof Error && cutShort.has(error))
    ) {
      throw error
    }
  }

  if (info !== undefined && info.seconds > maxSeconds) {
    throw new Error(`longer than ${maxSeconds} seconds`)
  }

  const wav = decodeWav(fs.readFileSync(file))
  if (wav.data.length / wav.sampleRate > maxSeconds) {
    throw new Error(`longer than ${maxSeconds} seconds`)
  }

  return fadeEdges(
    resample(wav.data, wav.sampleRate, sampleRate),
    sampleRate,
    fadeIn,
    fadeOut
  )
}
