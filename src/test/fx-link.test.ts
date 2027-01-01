import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  type AudioBlock,
  encodeMessage,
  FrameReader,
  FX_RATE,
  FxSend,
  FxSink,
  type Hello,
  MAX_BLOCK_FRAMES,
  parseLevel,
  RateConverter,
  sharedClock,
  toStereo,
} from '../fx-link.js'
import { OutputLevel } from '../output-level.js'
import type { Renderer } from '../stream.js'

/**
A renderer that counts frames and fills each one with its own number, in
as many channels as asked.
*/
class Counter implements Renderer {
  frame = 0
  constructor(private readonly channels: number) {}

  render(frames: number): Float32Array {
    const audio = new Float32Array(frames * this.channels)
    for (let index = 0; index < frames; index++) {
      audio.fill(
        this.frame + index,
        index * this.channels,
        (index + 1) * this.channels
      )
    }

    this.frame += frames
    return audio
  }
}

const fakeSink = (linked = true) => {
  const sent: Array<{ time: number; audio: Float32Array }> = []
  return {
    sent,
    linked,
    send(time: number, audio: Float32Array) {
      sent.push({ time, audio })
      return true
    },
    close() {
      // Nothing to close.
    },
  }
}

test('FxSend returns the renderer’s audio untouched, and sends nothing before it knows the heard frame', (t) => {
  const sink = fakeSink()
  const send = new FxSend(new Counter(2), {
    app: 'tbass',
    sampleRate: FX_RATE,
    channels: 2,
    sink,
  })
  const audio = send.render(4)
  t.deepEqual([...audio], [0, 0, 1, 1, 2, 2, 3, 3])
  t.is(send.frame, 4)
  t.is(sink.sent.length, 0)
})

test('FxSend sends a copy, stamped with when its first frame is heard', (t) => {
  const sink = fakeSink()
  const send = new FxSend(new Counter(2), {
    app: 'tbass',
    sampleRate: FX_RATE,
    channels: 2,
    sink,
  })
  send.heardFrame = () => 0
  send.render(FX_RATE / 10)
  const before = sharedClock()
  send.render(4)
  t.is(sink.sent.length, 2)
  const [, block] = sink.sent
  // Frame 4410 is heard 0.1 s after frame 0, which is being heard now.
  t.true(Math.abs(block!.time - (before + 0.1)) < 0.01)
  t.deepEqual(
    [...block!.audio],
    [4410, 4410, 4411, 4411, 4412, 4412, 4413, 4413]
  )
})

test('FxSend sends nothing while tFx isn’t there', (t) => {
  const sink = fakeSink(false)
  const send = new FxSend(new Counter(2), {
    app: 'tbass',
    sampleRate: FX_RATE,
    channels: 2,
    sink,
  })
  send.heardFrame = () => 0
  send.render(128)
  t.is(sink.sent.length, 0)
})

test('FxSend sends mono as stereo', (t) => {
  const sink = fakeSink()
  const send = new FxSend(new Counter(1), {
    app: 'tsampler',
    sampleRate: FX_RATE,
    channels: 1,
    sink,
  })
  send.heardFrame = () => 0
  const audio = send.render(3)
  t.deepEqual([...audio], [0, 1, 2])
  t.deepEqual([...sink.sent[0]!.audio], [0, 0, 1, 1, 2, 2])
})

test('FxSend splits a long render into blocks tFx takes', (t) => {
  const sink = fakeSink()
  const send = new FxSend(new Counter(2), {
    app: 'tband',
    sampleRate: FX_RATE,
    channels: 2,
    sink,
  })
  send.heardFrame = () => 0
  send.render(MAX_BLOCK_FRAMES + 10)
  t.deepEqual(
    sink.sent.map((block) => block.audio.length / 2),
    [MAX_BLOCK_FRAMES, 10]
  )
  t.true(
    Math.abs(
      sink.sent[1]!.time - sink.sent[0]!.time - MAX_BLOCK_FRAMES / FX_RATE
    ) < 1e-6
  )
})

test('FxSend takes 1 or 2 channels', (t) => {
  t.throws(
    () =>
      new FxSend(new Counter(4), {
        app: 'x',
        sampleRate: FX_RATE,
        channels: 4,
        sink: fakeSink(),
      }),
    {
      instanceOf: RangeError,
    }
  )
})

test('toStereo copies stereo and doubles mono', (t) => {
  const stereo = new Float32Array([1, 2])
  const copy = toStereo(stereo, 2)
  t.not(copy, stereo)
  t.deepEqual([...copy], [1, 2])
  const mono = toStereo(new Float32Array([5]), 1)
  t.deepEqual([...mono], [5, 5])
})

test('RateConverter passes tFx’s own rate through', (t) => {
  const block = new Float32Array([1, 1, 2, 2])
  t.is(new RateConverter(FX_RATE).convert(block), block)
})

test('RateConverter doubles 22,050 Hz to 44,100, smoothly across blocks', (t) => {
  const converter = new RateConverter(22_050)
  // A ramp, 0 1 2 3 4 5, in two blocks of three frames.
  const first = converter.convert(new Float32Array([0, 0, 1, 1, 2, 2]))
  const second = converter.convert(new Float32Array([3, 3, 4, 4, 5, 5]))
  const left = [...first, ...second].filter((_, index) => index % 2 === 0)
  t.deepEqual(left, [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5])
})

test('RateConverter keeps the long-run rate', (t) => {
  const converter = new RateConverter(48_000)
  let out = 0
  for (let block = 0; block < 100; block++) {
    out += converter.convert(new Float32Array(480 * 2)).length / 2
  }

  // 48,000 frames in should come out as 44,100, give or take a frame.
  t.true(Math.abs(out - 44_100) <= 1)
})

test('FxSink says hello and sends blocks to a listening hub', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-fx-'))
  const address = path.join(folder, 'tfx.sock')
  const hellos: Hello[] = []
  const blocks: AudioBlock[] = []
  const server = net.createServer((socket) => {
    const reader = new FrameReader({
      onMessage(message) {
        hellos.push(message as Hello)
        socket.write(
          encodeMessage({
            type: 'state',
            strip: 'tbass',
            look: 'Dub',
            delay: 0.01,
          })
        )
      },
      onAudio(block) {
        blocks.push(block)
      },
      onError() {
        socket.destroy()
      },
    })
    socket.on('data', (chunk: Uint8Array) => {
      reader.push(chunk)
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(address, resolve)
  })
  t.teardown(() => {
    server.close()
    fs.rmSync(folder, { recursive: true, force: true })
  })

  const states: unknown[] = []
  const sink = new FxSink({
    app: 'tbass',
    sampleRate: FX_RATE,
    address,
    onState(state) {
      states.push(state)
    },
  })
  t.teardown(() => {
    sink.close()
  })
  await waitFor(() => sink.linked && states.length > 0)
  t.true(sink.send(1.5, new Float32Array([0.25, -0.25])))
  await waitFor(() => blocks.length > 0)

  t.like(hellos[0], {
    type: 'hello',
    app: 'tbass',
    sampleRate: FX_RATE,
    mode: 'sends',
  })
  t.like(states[0], { strip: 'tbass', look: 'Dub' })
  t.is(blocks[0]!.time, 1.5)
  t.deepEqual([...blocks[0]!.audio], [0.25, -0.25])
})

test('FxSend keeps what tFx says for the screen, and forgets it when tFx goes', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-fx-'))
  const address = path.join(folder, 'tfx.sock')
  const sockets: net.Socket[] = []
  const server = net.createServer((socket) => {
    sockets.push(socket)
    socket.write(
      encodeMessage({ type: 'state', strip: 'tbass', look: 'Dub', delay: 0 })
    )
  })
  await new Promise<void>((resolve) => {
    server.listen(address, resolve)
  })
  t.teardown(() => {
    server.close()
    fs.rmSync(folder, { recursive: true, force: true })
  })

  const heard: unknown[] = []
  const listened: unknown[] = []
  const send = new FxSend(new Counter(2), {
    app: 'tbass',
    sampleRate: FX_RATE,
    channels: 2,
    address,
    retryMs: 60_000,
    onState(state) {
      heard.push(state)
    },
  })
  t.teardown(() => {
    send.close()
  })
  t.is(send.state, undefined)
  const stop = send.onStateChange((state) => {
    listened.push(state)
  })
  await waitFor(() => send.state !== undefined)
  t.like(send.state, { strip: 'tbass', look: 'Dub' })
  t.true(send.linked)
  for (const socket of sockets) {
    socket.destroy()
  }

  await waitFor(() => send.state === undefined)
  t.false(send.linked)
  t.is(heard.length, 2, 'onState still hears each change')
  t.deepEqual(listened, heard)
  stop()
  send.setState({ type: 'state', strip: 'x', look: 'Room', delay: 0 })
  t.is(listened.length, 2, 'a stopped listener hears no more')
})

test('an app and tFx keep one volume, and a mute goes with tFx', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-fx-'))
  const address = path.join(folder, 'tfx.sock')
  const heard: unknown[] = []
  let peer: net.Socket | undefined
  const server = net.createServer((socket) => {
    peer = socket
    const reader = new FrameReader({
      onMessage(message) {
        const level = parseLevel(message)
        if (level !== undefined) {
          heard.push(level)
        }
      },
      onAudio() {
        // Not looked at.
      },
      onError() {
        socket.destroy()
      },
    })
    socket.on('data', (chunk: Uint8Array) => {
      reader.push(chunk)
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(address, resolve)
  })
  const level = new OutputLevel()
  level.volume = 0.8
  const sink = new FxSink({
    app: 'tbass',
    sampleRate: FX_RATE,
    address,
    retryMs: 60_000,
    level,
  })
  t.teardown(() => {
    sink.close()
    server.close()
    fs.rmSync(folder, { recursive: true, force: true })
  })
  await waitFor(() => heard.length > 0)
  level.volume = 0.5
  await waitFor(() => heard.length > 1)
  peer!.write(encodeMessage({ type: 'level', volume: 0.3, muted: true }))
  await waitFor(() => level.muted)
  t.is(level.volume, 0.3)
  level.volume = 0.6
  await waitFor(() => heard.length > 2)
  // What tFx said itself isn't said back to it.
  t.deepEqual(heard, [
    { volume: 0.8, muted: false },
    { volume: 0.5 },
    { volume: 0.6 },
  ])
  peer!.destroy()
  await waitFor(() => !level.muted)
  t.is(level.volume, 0.6)
  // Turned all the way down there, it would have no way back.
  level.setFromFx({ volume: 0 })
  level.leaveFx()
  t.is(level.volume, 0.6)
  level.setFromFx({ volume: 0.2 })
  level.leaveFx()
  t.is(level.volume, 0.2)
})

test('only what can be read of a level is taken', (t) => {
  t.is(parseLevel({ type: 'state', volume: 1 }), undefined)
  t.deepEqual(parseLevel({ type: 'level', volume: 2, muted: 'yes' }), {})
  t.deepEqual(parseLevel({ type: 'level', volume: 0 }), { volume: 0 })
})

test('an app answers each numbered volume with the one it has then', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-fx-'))
  const address = path.join(folder, 'tfx.sock')
  const said: Array<ReturnType<typeof parseLevel>> = []
  let peer: net.Socket | undefined
  const server = net.createServer((socket) => {
    peer = socket
    const reader = new FrameReader({
      onMessage(message) {
        const level = parseLevel(message)
        if (level !== undefined) {
          said.push(level)
        }
      },
      onAudio() {
        // Not looked at.
      },
      onError() {
        socket.destroy()
      },
    })
    socket.on('data', (chunk: Uint8Array) => {
      reader.push(chunk)
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(address, resolve)
  })
  const level = new OutputLevel()
  const sink = new FxSink({ app: 'tpiano', sampleRate: 44_100, address, level })
  await waitFor(() => said.length === 1)
  // Both move at once: the app's crosses tFx's on the way.
  level.volume = 0.5
  peer!.write(encodeMessage({ type: 'level', volume: 0.3, id: 7 }))
  await waitFor(() => said.length === 3)
  level.volume = 0.6
  // The same again is answered too: tFx waits for it.
  peer!.write(encodeMessage({ type: 'level', volume: 0.6, id: 8 }))
  await waitFor(() => said.length === 5)
  // A mute has no number, and no answer.
  peer!.write(encodeMessage({ type: 'level', muted: true }))
  await waitFor(() => level.muted)
  t.deepEqual(said, [
    { volume: 1, muted: false },
    { volume: 0.5 },
    { volume: 0.3, heard: 7 },
    { volume: 0.6, heard: 7 },
    { volume: 0.6, heard: 8 },
  ])
  // The fader it is on, and that it has none any more.
  level.fader = 3
  level.fader = undefined
  await waitFor(() => said.length === 7)
  t.deepEqual(said.slice(5), [
    { fader: 3, heard: 8 },
    { fader: 0, heard: 8 },
  ])
  sink.close()
  server.close()
  fs.rmSync(folder, { recursive: true })
})

test('tFx hears an app at its volume, and nothing of one it muted', (t) => {
  const level = new OutputLevel()
  const sent: Float32Array[] = []
  const send = new FxSend(
    {
      frame: 0,
      render: (frames) => new Float32Array(frames * 2).fill(0.5),
    },
    {
      app: 'tbass',
      sampleRate: FX_RATE,
      channels: 2,
      level,
      sink: {
        linked: true,
        send(_time, audio) {
          sent.push(audio)
          return true
        },
        close() {
          // Nothing to close.
        },
      },
    }
  )
  send.heardFrame = () => 0
  level.setFromFx({ muted: true })
  const own = send.render(FX_RATE)
  t.is(own.at(-1), 0.5, 'the stream does that to its own')
  t.true(Math.abs(sent.at(-1)!.at(-1)!) < 1e-4)
  level.setFromFx({ muted: false, volume: 0.5 })
  send.render(FX_RATE)
  t.true(Math.abs(sent.at(-1)!.at(-1)! - 0.125) < 0.001)
  // Muted while nothing went to tFx: not a blip of it as that starts again.
  send.heardFrame = undefined
  level.setFromFx({ muted: true })
  send.render(100)
  send.heardFrame = () => 0
  send.render(100)
  t.is(sent.at(-1)![0], 0)
})

test('FxSink drops blocks while nothing is listening', (t) => {
  const sink = new FxSink({
    app: 'tbass',
    sampleRate: FX_RATE,
    address: path.join(os.tmpdir(), 'no-tfx-here.sock'),
  })
  t.teardown(() => {
    sink.close()
  })
  t.false(sink.send(0, new Float32Array([0, 0])))
  t.is(sink.dropped, 1)
})

const waitFor = async (done: () => boolean, ms = 2000): Promise<void> => {
  const until = Date.now() + ms
  while (!done()) {
    if (Date.now() > until) {
      throw new Error('Timed out')
    }

    // eslint-disable-next-line no-await-in-loop -- polling a socket test
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  }
}
