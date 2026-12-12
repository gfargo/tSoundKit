import test from 'ava'
import { decodeWav, encodeWav, resample } from '../wav.js'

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
