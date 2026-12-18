import { Buffer } from 'node:buffer'
import test from 'ava'
import {
  type AudioBlock,
  encodeAudio,
  encodeMessage,
  FX_PROTOCOL,
  FrameReader,
  parseHello,
} from '../fx-link.js'

const reader = () => {
  const messages: unknown[] = []
  const blocks: AudioBlock[] = []
  const errors: string[] = []
  const frames = new FrameReader({
    onMessage(message) {
      messages.push(message)
    },
    onAudio(block) {
      blocks.push(block)
    },
    onError(reason) {
      errors.push(reason)
    },
  })
  return { frames, messages, blocks, errors }
}

test('messages and audio come out as they went in, however the bytes are split', (t) => {
  const audio = new Float32Array([0.5, -0.5, 0.25, -0.25])
  const bytes = Buffer.concat([
    encodeMessage({ type: 'state', strip: 'drums', look: 'Dub', delay: 0.01 }),
    encodeAudio({ stream: 0, time: 12.5, audio }),
  ])
  const { frames, messages, blocks, errors } = reader()
  for (let index = 0; index < bytes.length; index += 3) {
    frames.push(bytes.subarray(index, index + 3))
  }

  t.deepEqual(errors, [])
  t.deepEqual(messages, [
    { type: 'state', strip: 'drums', look: 'Dub', delay: 0.01 },
  ])
  t.is(blocks.length, 1)
  t.is(blocks[0]!.time, 12.5)
  t.deepEqual([...blocks[0]!.audio], [...audio])
})

test('a block must hold whole stereo frames', (t) => {
  t.throws(
    () => encodeAudio({ stream: 0, time: 0, audio: new Float32Array(3) }),
    {
      instanceOf: RangeError,
    }
  )
})

test('a frame that claims to be huge breaks the stream instead of buffering', (t) => {
  const { frames, errors, messages } = reader()
  const bad = Buffer.alloc(5)
  bad.writeUInt32LE(0xff_ff_ff_ff, 0)
  bad.writeUInt8(1, 4)
  frames.push(bad)
  frames.push(encodeMessage({ type: 'bye', reason: 'late' }))
  t.is(errors.length, 1)
  t.deepEqual(messages, [])
})

test('hello checks its fields', (t) => {
  const good = {
    type: 'hello',
    protocol: FX_PROTOCOL,
    app: 'tbass',
    sampleRate: 44_100,
    mode: 'sends',
  }
  t.like(parseHello(good), { app: 'tbass' })
  t.is(typeof parseHello({ ...good, protocol: 99 }), 'string')
  t.is(typeof parseHello({ ...good, app: '../etc' }), 'string')
  t.is(typeof parseHello({ ...good, sampleRate: 4 }), 'string')
  t.is(typeof parseHello({ ...good, mode: 'through' }), 'string')
})
