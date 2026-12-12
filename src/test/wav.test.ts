import test from 'ava'
import {
  decodeWav,
  encodeWav,
  Pcm16Encoder,
  resample,
  resampledLength,
  resampleInto,
} from '../wav.js'

test('WAV files survive a round trip', (t) => {
  const samples = Float32Array.from([0, 0.5, -0.5, 1, -1, 0.25])
  const bytes = encodeWav(samples, 22_050)
  t.is(String.fromCodePoint(...bytes.subarray(0, 4)), 'RIFF')
  t.is(bytes.length, 44 + samples.length * 2)
  const decoded = decodeWav(bytes)
  t.is(decoded.sampleRate, 22_050)
  t.is(decoded.channels, 1)
  for (const [index, value] of samples.entries()) {
    t.true(Math.abs(decoded.data[index]! - value) < 0.001)
  }
})

test('stereo WAV files are mixed down to mono', (t) => {
  const decoded = decodeWav(
    encodeWav(Float32Array.from([1, 0, 0.5, 0.5]), 44_100, 2)
  )
  t.is(decoded.channels, 2)
  t.is(decoded.data.length, 2)
  t.true(Math.abs(decoded.data[0]! - 0.5) < 0.001)
  t.true(Math.abs(decoded.data[1]! - 0.5) < 0.001)
})

test('decodes 24-bit and float WAV files', (t) => {
  const header = (format: number, bits: number, dataSize: number) => {
    const bytes = new Uint8Array(44 + dataSize)
    const view = new DataView(bytes.buffer)
    bytes.set(new TextEncoder().encode('RIFF'), 0)
    view.setUint32(4, 36 + dataSize, true)
    bytes.set(new TextEncoder().encode('WAVEfmt '), 8)
    view.setUint32(16, 16, true)
    view.setUint16(20, format, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 8000, true)
    view.setUint16(34, bits, true)
    bytes.set(new TextEncoder().encode('data'), 36)
    view.setUint32(40, dataSize, true)
    return { bytes, view }
  }

  const int24 = header(1, 24, 6)
  // -0.5 and 0.25 as 24-bit little endian.
  int24.bytes.set([0x00, 0x00, 0xc0, 0x00, 0x00, 0x20], 44)
  const decoded24 = decodeWav(int24.bytes)
  t.deepEqual([...decoded24.data], [-0.5, 0.25])

  const float = header(3, 32, 8)
  float.view.setFloat32(44, 0.75, true)
  float.view.setFloat32(48, -0.125, true)
  t.deepEqual([...decodeWav(float.bytes).data], [0.75, -0.125])
})

test('rejects files that are not WAV', (t) => {
  t.throws(() => decodeWav(new TextEncoder().encode('not a wave file')), {
    message: /not a WAV/v,
  })
})

test('resampling changes the length', (t) => {
  const data = Float32Array.from({ length: 100 }, (_, index) => index / 100)
  t.is(resample(data, 100, 50).length, 50)
  t.is(resample(data, 50, 100).length, 200)
  t.is(resample(data, 100, 100), data)
})

const tone = (frequency: number, sampleRate: number, seconds = 0.5) =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) => 0.5 * Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  )

const rms = (data: Float32Array) => {
  let sum = 0
  for (const value of data) {
    sum += value * value
  }

  return Math.sqrt(sum / data.length)
}

test('resampling keeps a tone that fits the new rate', (t) => {
  const down = resample(tone(1000, 44_100), 44_100, 22_050)
  // 0.5 peak is 0.354 RMS; skip the edges.
  const downLevel = rms(down.subarray(500, -500))
  t.true(Math.abs(downLevel - 0.354) < 0.005)
  const up = resample(tone(1000, 22_050), 22_050, 48_000)
  const upLevel = rms(up.subarray(500, -500))
  t.true(Math.abs(upLevel - 0.354) < 0.005)
})

test('resampling down drops a tone above the new Nyquist instead of folding it back', (t) => {
  // 15 kHz can't exist at 22.05 kHz; straight-line interpolation folds it
  // down to 7.05 kHz at nearly its full level.
  const down = resample(tone(15_000, 44_100), 44_100, 22_050)
  t.true(rms(down.subarray(500, -500)) < 0.001)
})

test('a sound cut off short rings no louder than it played', (t) => {
  // Full-scale top-end content that stops dead: the worst case at an edge.
  const input = new Float32Array(2000).map((_, index) =>
    index % 2 === 0 ? 1 : -1
  )
  for (const [from, to] of [
    [22_050, 44_100],
    [44_100, 66_150],
    [44_100, 46_722],
  ] as const) {
    let peak = 0
    for (const value of resample(input, from, to)) {
      peak = Math.max(peak, Math.abs(value))
    }

    t.true(peak < 1.4, `${from} to ${to} peaked at ${peak}`)
  }
})

test('the PCM encoder rounds within one step, keeps silence silent and clamps', (t) => {
  const encoder = new Pcm16Encoder()
  const input = Float32Array.from([0, 0.5, -0.5, 2, -2, 0.25, 0])
  const pcm = new DataView(encoder.encode(input).buffer)
  t.is(pcm.getInt16(0, true), 0)
  t.true(Math.abs(pcm.getInt16(2, true) - 16_384) <= 1)
  t.true(Math.abs(pcm.getInt16(4, true) + 16_384) <= 1)
  t.is(pcm.getInt16(6, true), 32_767)
  t.is(pcm.getInt16(8, true), -32_768)
  t.true(Math.abs(pcm.getInt16(10, true) - 8192) <= 1)
  t.is(pcm.getInt16(12, true), 0)
})

test('dither makes a signal below one step come through on average', (t) => {
  // 0.3 of a step: plain rounding gives all zeros.
  const level = 0.3 / 32_767
  const input = new Float32Array(20_000).fill(level)
  const bytes = new Pcm16Encoder().encode(input)
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2)
  let sum = 0
  for (const value of pcm) {
    sum += value
  }

  t.true(Math.abs(sum / pcm.length - 0.3) < 0.03)
})

test('resampling a slice at a time gives the same sound as all at once', (t) => {
  const data = Float32Array.from(
    { length: 5000 },
    (_, index) => Math.sin(index * 0.37) * Math.cos(index * 0.011)
  )
  const from = 44_100 * 2 ** (-5 / 12)
  const whole = resample(data, from, 44_100)
  const sliced = new Float32Array(resampledLength(data.length, from, 44_100))
  t.is(sliced.length, whole.length)
  for (let start = 0; start < sliced.length; start += 777) {
    resampleInto(
      data,
      from,
      44_100,
      sliced,
      start,
      Math.min(sliced.length, start + 777)
    )
  }

  t.deepEqual(sliced, whole)
})

test('resampling keeps every whole sample of the new length', (t) => {
  // 20 ms at 48 kHz is exactly 882 samples at 44.1 kHz.
  t.is(resampledLength(960, 48_000, 44_100), 882)
  t.is(resampledLength(4320, 48_000, 44_100), 3969)
})

const toneLevel = (
  data: Float32Array,
  frequency: number,
  sampleRate: number
) => {
  let real = 0
  let imaginary = 0
  let weights = 0
  for (let index = 0; index < data.length; index++) {
    const weight = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / data.length)
    const phase = (2 * Math.PI * frequency * index) / sampleRate
    real += data[index]! * weight * Math.cos(phase)
    imaginary += data[index]! * weight * Math.sin(phase)
    weights += weight
  }

  return (2 * Math.hypot(real, imaginary)) / weights
}

test('resampling down drops a tone just past the new Nyquist too', (t) => {
  // 23.15 kHz is 5% past the Nyquist frequency of 44.1 kHz. A filter that is
  // only half way down there folds it back to 20.95 kHz at -14 dB.
  const down = resample(tone(23_150, 88_200), 88_200, 44_100)
  const folded = toneLevel(down.subarray(2000, -2000), 20_950, 44_100)
  t.true(20 * Math.log10(folded / 0.5) < -80)
})

test('resampling up leaves no mirror image of the top end', (t) => {
  // A 10.47 kHz tone at 22.05 kHz would leave an image at 11.58 kHz once
  // played at 44.1 kHz, well inside what people hear.
  const up = resample(tone(10_470, 22_050), 22_050, 44_100)
  const image = toneLevel(up.subarray(2000, -2000), 11_580, 44_100)
  t.true(20 * Math.log10(image / 0.5) < -80)
  // What fits the rate, to 80% of its Nyquist frequency, is kept as it was.
  const kept = resample(tone(8820, 22_050), 22_050, 44_100)
  const keptLevel = toneLevel(kept.subarray(2000, -2000), 8820, 44_100)
  t.true(Math.abs(keptLevel - 0.5) < 0.005)
})
