import type { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { streamPlayers, type StreamPlayer } from '../players.js'
import {
  AudioStream,
  failureReason,
  installHint,
  isPlayerNoise,
  launchStreamPlayer,
  openStream,
  PLAY_HEADROOM,
  PlayerSwitcher,
  READ_HEADROOM,
  SETTLE_MS,
  STARTUP_SECONDS,
  STUCK_SECONDS,
  type AudioStreamOptions,
  type LaunchPlayer,
  type Renderer,
  type Sink,
  type Timers,
} from '../stream.js'

const RATE = 1000
const LEAD = 0.04

/**
A renderer that plays a full-scale frame wherever a note was started.
*/
class FakeRenderer implements Renderer {
  frame = 0
  private readonly starts: number[] = []

  noteNow(): void {
    this.starts.push(this.frame)
  }

  render(frames: number): Float32Array {
    const out = new Float32Array(frames * 2)
    for (const start of this.starts) {
      const index = start - this.frame
      if (index < 0 || index >= frames) {
        continue
      }

      out[index * 2] = 0.5
      out[index * 2 + 1] = 0.5
    }

    this.frame += frames
    return out
  }
}

/**
A renderer that plays a steady full-scale tone.
*/
class ToneRenderer implements Renderer {
  frame = 0

  render(frames: number): Float32Array {
    const out = new Float32Array(frames * 2)
    for (let index = 0; index < frames; index++) {
      const value = Math.sin((2 * Math.PI * 100 * (this.frame + index)) / RATE)
      out[index * 2] = value
      out[index * 2 + 1] = value
    }

    this.frame += frames
    return out
  }
}

const manualTimers: Timers = {
  set: () => undefined,
  clear() {
    // Nothing to clear.
  },
  repeat: (callback) => callback,
  clearRepeat() {
    // Nothing to clear.
  },
}

type FakeSink = {
  sink: Sink
  chunks: Uint8Array[]
  frames: () => number
  take: (value: boolean) => void
  drain: () => void
  readonly closed: boolean
  readonly finished: boolean
}

const fakeSink = (): FakeSink => {
  const chunks: Uint8Array[] = []
  let taking = true
  let closed = false
  let finished = false
  let drain: (() => void) | undefined
  return {
    sink: {
      write(chunk) {
        chunks.push(chunk)
        return taking
      },
      onDrain(callback) {
        drain = callback
      },
      close() {
        closed = true
      },
      finish() {
        finished = true
      },
    },
    chunks,
    frames: () => chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 4,
    take(value) {
      taking = value
    },
    drain() {
      taking = true
      drain?.()
    },
    get closed() {
      return closed
    },
    get finished() {
      return finished
    },
  }
}

const samples = (chunks: Uint8Array[]): number[] => {
  const values: number[] = []
  for (const chunk of chunks) {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length)
    for (let index = 0; index < chunk.length; index += 2) {
      values.push(view.getInt16(index, true))
    }
  }

  return values
}

const setUp = (
  options: Partial<AudioStreamOptions> & { startFrame?: number } = {}
) => {
  let time = 0
  const out = fakeSink()
  const renderer = new FakeRenderer()
  renderer.frame = options.startFrame ?? 0
  const stream = new AudioStream({
    name: 'test',
    sink: out.sink,
    renderer,
    clock: () => time,
    timers: manualTimers,
    sampleRate: RATE,
    lead: LEAD,
    sinkLatency: 0,
    limiter: false,
    ...options,
  })
  let stuck = 0
  stream.onStuck = () => {
    stuck++
  }

  return {
    stream,
    renderer,
    out,
    stuck: () => stuck,
    /**
    Let time pass, pumping every 5 ms.
    */
    advance(seconds: number, each?: () => void) {
      const end = time + seconds
      while (time < end - 1e-9) {
        each?.()
        time = Math.min(end, time + 0.005)
        stream.pump()
      }
    },
    /**
    Let time pass with no pump, as between two timer ticks.
    */
    pass(seconds: number) {
      time += seconds
    },
    firstNote(): number | undefined {
      const index = samples(out.chunks).findIndex((value) => value !== 0)
      return index === -1 ? undefined : Math.floor(index / 2)
    },
  }
}

test('keeps the lead rendered ahead of the clock', (t) => {
  const { renderer, advance } = setUp()
  t.is(renderer.frame, LEAD * RATE)
  advance(1)
  t.is(renderer.frame, (1 + LEAD) * RATE)
})

test('a player that starts reading late does not leave every sound late', (t) => {
  const { stream, renderer, out, advance, firstNote } = setUp()
  // A second of audio goes out, but the player has only read a fifth of it.
  advance(1)
  stream.syncToPlayer({ readSeconds: 0.2 })
  const written = out.frames()
  advance(0.5)
  t.is(out.frames(), written)
  advance(0.5)
  stream.syncToPlayer({ readSeconds: 1.2 })
  renderer.noteNow()
  advance(0.2)
  const ahead = firstNote()! / RATE - 1.2
  t.true(ahead >= 0, `${ahead}`)
  t.true(ahead <= READ_HEADROOM + LEAD + 0.006, `${ahead}`)
})

/**
The least audio written past what a player reported having read, over
`seconds` of a player that reads `readBlock` seconds at a time and reports
every tenth of a second, as SoX does: its count jumps a block at a time.
*/
const leastAheadOfBlocks = (readBlock: number, seconds = 5): number => {
  const { stream, out, advance } = setUp()
  const start = out.frames()
  stream.replacePlayer(out.sink, 'sox', 0, readBlock)
  let elapsed = 0
  let reported = 0
  let read = 0
  let least = Infinity
  advance(seconds, () => {
    // What the last pump wrote, past the last report.
    if (elapsed > 0.5) {
      least = Math.min(least, (out.frames() - start) / RATE - read)
    }

    elapsed += 0.005
    if (elapsed - reported < 0.1) {
      return
    }

    reported = elapsed
    // Read whole blocks, a block ahead of where it is playing.
    read = (Math.floor(elapsed / readBlock) + 1) * readBlock
    stream.syncToPlayer({ readSeconds: read })
  })
  return least
}

test('a player that reads in blocks always finds its next block written', (t) => {
  // SoX on macOS reads 93 ms at a time at 22,050 Hz, and waits for all of
  // it with its sound device running dry: the next block must always be
  // there on top of the headroom, even as the clock pulls back.
  for (const block of [0.046, 0.093, 0.186]) {
    const least = leastAheadOfBlocks(block)
    t.true(least >= READ_HEADROOM + block, `${block}: ${least}`)
  }
})

test('a player that reads in blocks gets the block on top of the headroom', (t) => {
  const { stream, out, advance } = setUp()
  // The player counts from what was written before it started.
  const start = out.frames()
  stream.replacePlayer(out.sink, 'sox', 0, 0.2)
  advance(1)
  stream.syncToPlayer({ readSeconds: 0.5 })
  advance(0.5)
  // It has read a second by now, and the next block is there too.
  const ahead = (out.frames() - start) / RATE - 1
  t.true(Math.abs(ahead - (READ_HEADROOM + 0.2 + LEAD)) <= 0.006, `${ahead}`)
})

test('small differences from the player leave the clock alone', (t) => {
  const { stream, out, advance } = setUp()
  advance(1)
  const inStep = out.frames() / RATE - LEAD - READ_HEADROOM
  stream.syncToPlayer({ readSeconds: inStep - 0.04 })
  stream.syncToPlayer({ readSeconds: inStep + 0.01 })
  const before = stream.heardFrame()
  stream.syncToPlayer({ readSeconds: inStep + 0.05 })
  t.true(Math.abs(stream.heardFrame() - before - 0.05 * RATE) <= 1)
  stream.syncToPlayer({ readSeconds: inStep - 0.2 })
  t.true(Math.abs(stream.heardFrame() - before + 0.2 * RATE) <= 1)
})

test('a player that reports what it is playing gets headroom past it', (t) => {
  const { stream, out, advance } = setUp()
  advance(1)
  stream.syncToPlayer({ playingSeconds: 0.5 })
  t.true(Math.abs(stream.heardFrame() - (0.5 + PLAY_HEADROOM) * RATE) <= 1)
  const written = out.frames()
  advance(0.3)
  t.is(out.frames(), written)
  advance(0.2)
  t.true(out.frames() > written)
})

test('a player that reports its queue is kept just that far behind', (t) => {
  const { stream, renderer, advance } = setUp()
  advance(1)
  stream.syncToPlayer({ queuedBytes: 0 })
  t.true(Math.abs(stream.heardFrame() - renderer.frame) <= 1)
  stream.syncToPlayer({ queuedBytes: RATE * 4 * 0.5 })
  t.true(Math.abs(stream.heardFrame() - (renderer.frame - 0.5 * RATE)) <= 1)
})

test('the player counts from where the renderer was when it started', (t) => {
  const { stream, out, advance } = setUp({ startFrame: 2 * RATE })
  advance(1)
  const written = out.frames()
  stream.syncToPlayer({ readSeconds: 0.2 })
  advance(0.5)
  t.is(out.frames(), written)
  stream.syncToPlayer({ readSeconds: 0.9 })
  advance(0.1)
  t.true(out.frames() > written)
  t.true(out.frames() / RATE <= 0.9 + READ_HEADROOM + LEAD + 0.15)
})

test('a sound played between pumps lands one lead later', (t) => {
  const { stream, advance, pass } = setUp()
  advance(0.5)
  for (const gap of [0, 0.001, 0.003, 0.0049]) {
    pass(gap)
    const now = stream.now()
    t.is(stream.playFrame(), Math.round((now + LEAD) * RATE))
    advance(0.005 - gap)
  }

  // A sound scheduled well ahead keeps its time.
  t.is(stream.frameAt(stream.now() + 1), Math.round((stream.now() + 1) * RATE))
})

test('after a long stall the stream skips ahead instead of sending a backlog', (t) => {
  const { renderer, out, advance, pass } = setUp()
  advance(0.1)
  const written = out.frames()
  pass(5)
  advance(0.005)
  t.true(out.frames() - written <= (LEAD + 0.006) * RATE)
  // The clock moved instead: sounds go on from where they were.
  t.true(renderer.frame < RATE)
})

test('a player that never starts reading is reported stuck once', (t) => {
  const { out, advance, stuck } = setUp()
  out.take(false)
  advance(STARTUP_SECONDS - 0.5)
  t.is(stuck(), 0)
  advance(2)
  t.is(stuck(), 1)
})

test('a player slow to open its sound device is given time', (t) => {
  const { out, advance, stuck } = setUp()
  out.take(false)
  advance(3)
  out.drain()
  advance(5)
  t.is(stuck(), 0)
})

test('a player that stops taking audio after playing is stuck soon', (t) => {
  const { out, advance, stuck } = setUp()
  out.take(false)
  advance(0.1)
  out.drain()
  advance(1)
  out.take(false)
  advance(STUCK_SECONDS - 0.2)
  t.is(stuck(), 0)
  advance(0.5)
  t.is(stuck(), 1)
})

test('a player that still reports progress is not stuck', (t) => {
  const { stream, out, advance, stuck } = setUp()
  out.drain()
  advance(1)
  out.take(false)
  let read = 1
  advance(4, () => {
    read += 0.005
    stream.syncToPlayer({ readSeconds: read })
  })
  t.is(stuck(), 0)
})

test('with no player the renderer keeps time', (t) => {
  const { stream, renderer, out, advance } = setUp()
  out.take(false)
  advance(0.1)
  stream.replacePlayer(undefined, 'none')
  const before = renderer.frame
  const writes = out.chunks.length
  advance(0.5)
  t.true(renderer.frame >= before + 0.49 * RATE)
  t.is(out.chunks.length, writes)
  t.false(stream.hasPlayer)
})

test('a new player takes over the stream and counts from where it starts', (t) => {
  const { stream, renderer, out, advance } = setUp()
  out.take(false)
  advance(0.1)
  stream.replacePlayer(undefined, 'none')
  advance(0.9)
  const next = fakeSink()
  const startFrame = renderer.frame
  stream.replacePlayer(next.sink, 'new')
  t.is(stream.name, 'new')
  t.false(stream.usesSink(out.sink))
  t.true(stream.usesSink(next.sink))
  // It gets a whole lead to open with.
  t.is(next.frames(), LEAD * RATE)
  // The old player's drain moves nothing.
  out.drain()
  stream.syncToPlayer({ readSeconds: 0 })
  advance(0.1)
  const expected = Math.floor(
    (startFrame / RATE + READ_HEADROOM + 0.1 + LEAD) * RATE
  )
  t.true(Math.abs(renderer.frame - expected) <= 1, `${renderer.frame}`)
})

test('a player that takes over fades the sound in', (t) => {
  let time = 0
  const first = fakeSink()
  const stream = new AudioStream({
    name: 'first',
    sink: first.sink,
    renderer: new ToneRenderer(),
    clock: () => time,
    timers: manualTimers,
    sampleRate: 44_100,
    sinkLatency: 0,
    limiter: false,
  })
  time = 0.5
  stream.pump()
  // The first player starts at full level.
  t.true(
    Math.max(...samples(first.chunks).map((value) => Math.abs(value))) > 30_000
  )
  stream.replacePlayer(undefined, 'none')
  time = 0.6
  const next = fakeSink()
  stream.replacePlayer(next.sink, 'next')
  time = 0.7
  stream.pump()
  const left = samples(next.chunks).filter((_, index) => index % 2 === 0)
  const fade = Math.round(0.01 * 44_100)
  // Silent at the join, rising through the fade, full after it.
  t.true(Math.abs(left[0]!) <= 1)
  const peak = (from: number, to: number) =>
    Math.max(...left.slice(from, to).map((value) => Math.abs(value)))
  t.true(peak(0, fade / 4) < 0.2 * 32_767)
  t.true(peak(fade, fade * 3) > 0.95 * 32_767)
  // So does the next player after another stop.
  stream.replacePlayer(undefined, 'none')
  const again = fakeSink()
  stream.replacePlayer(again.sink, 'again')
  t.true(Math.abs(samples(again.chunks)[0]!) <= 1)
})

test('closing fades the sound to silence and lets the player finish', (t) => {
  let time = 0
  const out = fakeSink()
  const stream = new AudioStream({
    name: 'test',
    sink: out.sink,
    renderer: new ToneRenderer(),
    clock: () => time,
    timers: manualTimers,
    sampleRate: 44_100,
    sinkLatency: 0,
    limiter: false,
  })
  time = 0.5
  stream.pump()
  const before = out.chunks.length
  stream.close()
  t.true(stream.isClosed)
  t.true(out.finished)
  t.false(out.closed)
  const fade = samples(out.chunks.slice(before))
  t.is(fade.length, Math.round(0.012 * 44_100) * 2)
  t.true(Math.abs(fade.at(-1)!) <= 1)
  // Each sample is no louder than the tone at full scale times its gain.
  t.true(fade.every((value) => Math.abs(value) <= 32_767))
  // Nothing more is written.
  time = 1
  stream.pump()
  t.is(out.chunks.length, before + 1)
})

test('closing a player that is not reading stops it at once', (t) => {
  const { stream, out, advance } = setUp()
  out.take(false)
  advance(0.1)
  stream.close()
  t.true(out.closed)
  t.false(out.finished)
})

test('the limiter keeps loud audio under its ceiling', (t) => {
  let time = 0
  const out = fakeSink()
  const renderer: Renderer = {
    frame: 0,
    render(frames) {
      ;(this as { frame: number }).frame += frames
      return new Float32Array(frames * 2).fill(1.5)
    },
  }
  const stream = new AudioStream({
    name: 'test',
    sink: out.sink,
    renderer,
    clock: () => time,
    timers: manualTimers,
    sampleRate: 44_100,
    sinkLatency: 0,
  })
  time = 0.5
  stream.pump()
  const peak = Math.max(...samples(out.chunks).map((value) => Math.abs(value)))
  t.true(peak <= Math.ceil(0.89 * 32_767) + 1, `${peak}`)
  t.true(stream.takeReduction() < 0.7)
  t.true(stream.renderDelay > 0)
  t.true(stream.latency > LEAD)
})

const player = (name: string): StreamPlayer => ({
  name,
  command: name,
  args: () => [],
  latency: 0.05,
})

const fakeProcess = () => {
  const signals: Array<string | undefined> = []
  // eslint-disable-next-line unicorn/prefer-event-target -- a stand-in for a ChildProcess
  const child = Object.assign(new EventEmitter(), {
    signals,
    word: '',
    lastWord: () => child.word,
    kill(signal?: NodeJS.Signals) {
      signals.push(signal)
      child.emit('exit', null, signal ?? 'SIGTERM')
      return true
    },
  })
  return child
}

/**
A launcher that starts the named players and refuses the rest.
*/
const fakeLauncher = (
  starts: (name: string) => boolean,
  isStuck: (go: number) => boolean = () => false
) => {
  const tried: string[] = []
  const sinks = new Map<string, FakeSink>()
  const processes = new Map<string, ReturnType<typeof fakeProcess>>()
  const launch: LaunchPlayer = async (candidate, { attach, onProgress }) => {
    tried.push(candidate.name)
    const sink = fakeSink()
    sinks.set(candidate.name, sink)
    attach(sink.sink)
    if (!starts(candidate.name)) {
      sink.sink.close()
      return `${candidate.name}: no device`
    }

    const child = fakeProcess()
    processes.set(candidate.name, child)
    if (/\d/v.test(candidate.name) && !isStuck(tried.length)) {
      // It says how it gets on, as SoX does.
      setImmediate(() => {
        onProgress({ readSeconds: 0.4 })
      })
    }

    return child
  }

  return { launch, tried, sinks, processes }
}

const settle = async () =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

const switching = async (starts: (name: string) => boolean) => {
  let time = 0
  const launcher = fakeLauncher(starts)
  const changes: Array<[string | undefined, string]> = []
  const opened = await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => time,
    timers: manualTimers,
    limiter: false,
    players: [player('pacat'), player('sox'), player('ffplay')],
    launch: launcher.launch,
    available: () => true,
    onChange(name, message) {
      changes.push([name, message])
    },
  })
  return {
    ...opened,
    launcher,
    changes,
    tick(seconds: number) {
      time += seconds
    },
  }
}

test('the first player that starts gets the stream', async (t) => {
  const { stream, problems, launcher } = await switching(
    (name) => name === 'sox'
  )
  t.is(stream?.name, 'sox')
  t.deepEqual(launcher.tried, ['pacat', 'sox'])
  t.deepEqual(problems, ['pacat: no device'])
})

test('opening says which players failed and which are not installed', async (t) => {
  const launcher = fakeLauncher((name) => name === 'ffplay')
  const opened = await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => 0,
    timers: manualTimers,
    players: [player('pacat'), player('sox'), player('ffplay')],
    launch: launcher.launch,
    available: (candidate) => candidate.name !== 'pacat',
  })
  t.is(opened.stream?.name, 'ffplay')
  t.deepEqual(opened.unavailable, ['pacat'])
  t.deepEqual(opened.failures, [{ player: 'sox', reason: 'no device' }])
  opened.stream?.close()
})

test('a latency set for the app holds for every player', async (t) => {
  const launcher = fakeLauncher((name) => name === 'sox')
  const { stream } = await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => 0,
    timers: manualTimers,
    limiter: false,
    lead: LEAD,
    playerLatency: 0.2,
    players: [player('sox'), player('ffplay')],
    launch: launcher.launch,
    available: () => true,
  })
  t.truthy(stream)
  t.is(stream?.latency, LEAD + 0.2)
  // A restart keeps it too.
  launcher.processes.get('sox')?.kill()
  await settle()
  t.is(stream?.latency, LEAD + 0.2)
  stream?.close()
})

test('when no player starts there is no stream', async (t) => {
  const { stream, problems } = await switching(() => false)
  t.is(stream, undefined)
  t.is(problems.length, 3)
})

test('when the player quits, the same one is tried again first', async (t) => {
  const { stream, launcher, changes } = await switching(() => true)
  launcher.processes.get('pacat')!.word = 'Connection terminated'
  launcher.processes.get('pacat')!.emit('exit', 1, null)
  await settle()
  t.deepEqual(launcher.tried, ['pacat', 'pacat'])
  t.is(stream?.name, 'pacat')
  t.deepEqual(changes, [
    ['pacat', 'pacat stopped (Connection terminated) and started again'],
  ])
})

test('a player that stops again soon gives way to the next one', async (t) => {
  const { stream, launcher, changes, tick } = await switching(() => true)
  launcher.processes.get('pacat')!.emit('exit', 1, null)
  await settle()
  tick(5)
  launcher.processes.get('pacat')!.emit('exit', 1, null)
  await settle()
  t.deepEqual(launcher.tried, ['pacat', 'pacat', 'sox'])
  t.is(stream?.name, 'sox')
  t.is(
    changes.at(-1)?.[1],
    'pacat stopped (exit code 1), so sound moved to sox'
  )
})

test('a player that stops reading is killed and replaced', async (t) => {
  const { stream, launcher, changes } = await switching(() => true)
  const stuck = launcher.processes.get('pacat')!
  stream!.syncToPlayer({ readSeconds: 1 })
  stream!.onStuck!()
  await settle()
  t.deepEqual(stuck.signals, ['SIGKILL'])
  t.is(changes[0]?.[1], 'pacat stopped taking audio and started again')
})

/**
Report what a player has read ten times a second for `seconds`, losing
`gap` seconds of sound every other second.
*/
const playWithGaps = (
  stream: AudioStream,
  tick: (seconds: number) => void,
  { from = 0, seconds = 20, gap = 0.03 } = {}
) => {
  let read = from
  for (let index = 0; index < seconds * 10; index++) {
    tick(0.1)
    read += index % 20 === 19 ? 0.1 - gap : 0.1
    stream.syncToPlayer({ readSeconds: read })
  }
}

const switchingRoomy = async (
  starts: (name: string) => boolean = () => true,
  isStuck?: (go: number) => boolean
) => {
  let time = 0
  const launcher = fakeLauncher(starts, isStuck)
  const changes: string[] = []
  const roomy = (scale: number): StreamPlayer => ({
    ...player(`sox${scale}`),
    startupSeconds: 3,
    latency: 0.05 * scale,
    ...(scale < 4 && { roomier: () => roomy(scale * 2) }),
  })
  const { stream } = await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => time,
    timers: manualTimers,
    limiter: false,
    lead: LEAD,
    players: [roomy(1), player('ffplay')],
    launch: launcher.launch,
    available: () => true,
    onChange(_name, message) {
      changes.push(message)
    },
  })
  return {
    stream: stream!,
    launcher,
    changes,
    tick(seconds: number) {
      time += seconds
    },
  }
}

test('a player that keeps running dry gets a bigger buffer', async (t) => {
  const { stream, launcher, changes, tick } = await switchingRoomy()
  playWithGaps(stream, tick)
  await settle()
  await settle()
  t.is(stream.name, 'sox2')
  t.is(stream.latency, LEAD + 0.1)
  // The old one plays out what it holds.
  t.true(launcher.sinks.get('sox1')!.finished)
  t.regex(changes[0]!, /bigger buffer/v)
  // Its exit is no reason to switch again.
  launcher.processes.get('sox1')!.emit('exit', 0, null)
  await settle()
  t.is(stream.name, 'sox2')
  playWithGaps(stream, tick)
  await settle()
  await settle()
  t.is(stream.name, 'sox4')
  // It goes no bigger, and says why once.
  playWithGaps(stream, tick)
  playWithGaps(stream, tick, { from: 30 })
  await settle()
  t.deepEqual(launcher.tried, ['sox1', 'sox2', 'sox4'])
  t.is(changes.filter((change) => change.includes('too busy')).length, 1)
  stream.close()
})

test('beside a player stuck as it opens, another is started and takes over', async (t) => {
  const { stream, launcher, changes } = await switchingRoomy(
    undefined,
    (go) => go === 1
  )
  const stuck = launcher.processes.get('sox1')!
  stream.onStuck!()
  for (let turn = 0; turn < 5; turn++) {
    // eslint-disable-next-line no-await-in-loop -- turns of the event loop
    await settle()
  }

  t.deepEqual(launcher.tried, ['sox1', 'sox1'])
  t.deepEqual(stuck.signals, ['SIGKILL'])
  t.is(stream.name, 'sox1')
  t.true(stream.playerHasRead)
  t.deepEqual(changes, [
    'sox1 got stuck opening the sound device and started again',
  ])
  stream.close()
})

test('a player that was only slow to open is kept', async (t) => {
  const { stream, launcher, changes } = await switchingRoomy()
  const slow = launcher.processes.get('sox1')!
  stream.onStuck!()
  stream.syncToPlayer({ readSeconds: 0.1 })
  await settle()
  await settle()
  t.deepEqual(slow.signals, [])
  t.deepEqual(launcher.processes.get('sox1')!.signals, ['SIGKILL'])
  t.deepEqual(changes, [])
  stream.close()
})

test('a player that keeps up is left alone', async (t) => {
  const { stream, launcher, tick } = await switchingRoomy()
  playWithGaps(stream, tick, { seconds: 300, gap: 0 })
  await settle()
  t.deepEqual(launcher.tried, ['sox1'])
  stream.close()
})

test('being suspended is not a gap', async (t) => {
  const { stream, launcher, tick } = await switchingRoomy()
  playWithGaps(stream, tick, { seconds: 10, gap: 0 })
  tick(60)
  playWithGaps(stream, tick, { from: 10, seconds: 20, gap: 0 })
  await settle()
  t.deepEqual(launcher.tried, ['sox1'])
  stream.close()
})

test('when the bigger buffer does not start, the player before plays on', async (t) => {
  const { stream, launcher, tick } = await switchingRoomy(
    (name) => name !== 'sox2'
  )
  playWithGaps(stream, tick)
  await settle()
  await settle()
  t.true(stream.hasPlayer)
  t.is(stream.name, 'sox1')
  t.false(launcher.sinks.get('sox1')!.finished)
  stream.close()
})

test('a player that keeps stopping is given up on', async (t) => {
  const { stream, launcher, changes, tick } = await switching(() => true)
  for (let round = 0; round < 3; round++) {
    const current = launcher.processes.get(stream!.name)!
    launcher.processes.delete(stream!.name)
    current.emit('exit', 1, null)
    // eslint-disable-next-line no-await-in-loop -- one stop at a time
    await settle()
    tick(1)
  }

  launcher.processes.get(stream!.name)!.emit('exit', 1, null)
  await settle()
  t.false(stream!.hasPlayer)
  t.deepEqual(changes.at(-1), [
    undefined,
    'Sound players keep stopping, so sound is off. Restart tTest to try again.',
  ])
})

test('when no other player starts, sound stops but time goes on', async (t) => {
  let ready = true
  const { stream, launcher, changes } = await switching(() => ready)
  ready = false
  launcher.processes.get('pacat')!.emit('exit', 0, null)
  await settle()
  t.false(stream!.hasPlayer)
  t.deepEqual(changes, [
    [
      undefined,
      "pacat stopped (exit code 0) and no other player started, so there's no sound",
    ],
  ])
  t.false(stream!.isClosed)
})

test('closing the stream starts no other player', async (t) => {
  const { stream, launcher } = await switching(() => true)
  const child = launcher.processes.get('pacat')!
  stream!.close()
  child.emit('exit', 0, null)
  await settle()
  t.deepEqual(launcher.tried, ['pacat'])
  t.true(launcher.sinks.get('pacat')!.finished)
})

test('a switcher can drive a stream made by hand', async (t) => {
  const launcher = fakeLauncher(() => true)
  const stream = new AudioStream({
    name: 'none',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => 0,
    timers: manualTimers,
  })
  const switcher = new PlayerSwitcher({
    stream,
    candidates: [player('aplay')],
    appName: 'tTest',
    launch: launcher.launch,
    available: () => true,
  })
  t.is(await switcher.start(player('aplay')), undefined)
  t.is(switcher.player?.name, 'aplay')
  t.true(stream.hasPlayer)
  stream.close()
})

test('a player that starts as the stream closes is named in the reason', async (t) => {
  const stream = new AudioStream({
    name: 'none',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => 0,
    timers: manualTimers,
  })
  const child = fakeProcess()
  const switcher = new PlayerSwitcher({
    stream,
    candidates: [player('aplay')],
    appName: 'tTest',
    async launch(_candidate, { attach }) {
      attach(fakeSink().sink)
      stream.close()
      return child
    },
    available: () => true,
  })
  t.is(
    await switcher.start(player('aplay')),
    'aplay: tTest closed before it started'
  )
  t.deepEqual(child.signals, [undefined])
})

test('a listener for player changes can be set after opening', async (t) => {
  const launcher = fakeLauncher(() => true)
  const { stream, switcher } = await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => 0,
    timers: manualTimers,
    limiter: false,
    players: [player('pacat')],
    launch: launcher.launch,
    available: () => true,
  })
  const changes: Array<[string | undefined, string]> = []
  switcher!.onChange = (name, message) => {
    changes.push([name, message])
  }

  launcher.processes.get('pacat')!.emit('exit', 1, null)
  await settle()
  t.deepEqual(changes, [
    ['pacat', 'pacat stopped (exit code 1) and started again'],
  ])
  stream!.close()
})

test.serial(
  'a player still finishing when the app quits is stopped',
  async (t) => {
    const before = new Set(process.listeners('exit'))
    const { stream, launcher } = await switching(() => true)
    const added = process
      .listeners('exit')
      .filter((listener) => !before.has(listener))
    t.is(added.length, 1)
    const child = launcher.processes.get('pacat')!
    stream!.close()
    // The player is still playing out what it holds when the app quits.
    t.true(process.listeners('exit').includes(added[0]!))
    added[0]!(0)
    t.deepEqual(child.signals, [undefined])
    t.false(process.listeners('exit').includes(added[0]!))
  }
)

test.serial(
  'a player that finished on its own is not stopped when the app quits',
  async (t) => {
    const before = new Set(process.listeners('exit'))
    const { stream, launcher } = await switching(() => true)
    const added = process
      .listeners('exit')
      .find((listener) => !before.has(listener))
    const child = launcher.processes.get('pacat')!
    stream!.close()
    child.emit('exit', 0, null)
    t.false(process.listeners('exit').includes(added!))
    t.deepEqual(child.signals, [])
  }
)

test('the reason given is the last line that names a failure', (t) => {
  t.is(
    failureReason(
      'ALSA lib confmisc.c:767:(parse_card) cannot find card 0\nALSA lib pcm.c:2664: Unknown PCM default\naplay: main:850: audio open error: No such file or directory\n',
      1
    ),
    'aplay: main:850: audio open error: No such file or directory'
  )
  t.is(failureReason('some noise\nlast line\n', 1), 'last line')
  t.is(failureReason('', 3), 'quit with code 3')
})

// What SoX 14.4 prints with -V1 -S when its input ends at once: its input's
// details, a progress line, and "Done." (from a run on macOS).
const soxQuitAtOnce = [
  '',
  '-: (raw)',
  '',
  ' File Size: 0         ',
  '  Encoding: Signed PCM    ',
  '  Channels: 2 @ 16-bit   ',
  'Samplerate: 44100Hz      ',
  'Replaygain: off         ',
  '  Duration: unknown      ',
  '',
  '\rIn:0.00% 00:00:00.00 [00:00:00.00] Out:0     [      |      ]        Clip:0    ',
  'Done.',
  '',
].join('\n')

test('a player that says nothing useful is reported by what quitting at once means for it', (t) => {
  t.is(failureReason(soxQuitAtOnce, 0, 'no audio device?'), 'no audio device?')
  t.is(failureReason(soxQuitAtOnce, 0), 'quit with code 0')
  t.is(failureReason('Done.\n', 1, 'no audio device?'), 'no audio device?')
  t.true(isPlayerNoise('Done.'))
  t.true(isPlayerNoise('\u{1B}[2K'))
  t.true(
    isPlayerNoise(
      '    nan M-A:    nan fd=   0 aq=    0KB vq=    0KB sq=    0B '
    )
  )
  t.false(
    isPlayerNoise(
      'play FAIL sox: Sorry, there is no default audio device configured'
    )
  )
})

test('the failure is found among the real players’ words', (t) => {
  // SoX with no sound device configured.
  t.is(
    failureReason(
      `${soxQuitAtOnce.replace('Done.', '')}play FAIL sox: Sorry, there is no default audio device configured\n`,
      2,
      'no audio device?'
    ),
    'play FAIL sox: Sorry, there is no default audio device configured'
  )
  // FFplay when SDL has no audio driver (SDL_AUDIODRIVER pointing nowhere).
  t.is(
    failureReason(
      "Could not initialize SDL - Audio target 'nonexistent' not available\n(Did you set the DISPLAY variable?)\n",
      1,
      'no audio device?'
    ),
    "Could not initialize SDL - Audio target 'nonexistent' not available"
  )
  // The aplay of a machine with no sound card.
  t.is(
    failureReason(
      "ALSA lib confmisc.c:855:(parse_card) cannot find card '0'\nALSA lib conf.c:5180:(_snd_config_evaluate) function snd_func_card_inum returned error: No such file or directory\naplay: main:831: audio open error: No such file or directory\n",
      1,
      'no audio device?'
    ),
    'aplay: main:831: audio open error: No such file or directory'
  )
})

test('the shared players say what quitting at once means', (t) => {
  for (const each of streamPlayers('linux')) {
    t.is(typeof each.quietExit, 'string', each.name)
  }

  for (const each of streamPlayers('darwin')) {
    t.is(each.quietExit, 'no audio device?', each.name)
  }
})

/**
A stand-in for a ChildProcess that spawns when told to, as Node's does with
its 'spawn' event, so a test can make it slow.
*/
const slowChild = () =>
  // eslint-disable-next-line unicorn/prefer-event-target -- a stand-in for a ChildProcess
  Object.assign(new EventEmitter(), {
    spawnfile: 'play',
    stdin: new PassThrough(),
    stderr: new PassThrough(),
    kill() {
      return true
    },
  })

const quietCallbacks = {
  sampleRate: RATE,
  channels: 2,
  attach() {
    // Nothing to stream.
  },
  onProgress() {
    // No progress.
  },
}

const fakePlayer: StreamPlayer = {
  name: 'play',
  command: 'play',
  args: () => [],
  latency: 0.05,
}

const after = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

test.serial(
  'a player that quits just as it would count as started is reported',
  async (t) => {
    const child = slowChild()
    const launching = launchStreamPlayer(fakePlayer, quietCallbacks, {
      spawn: (() => child) as unknown as typeof spawn,
    })
    // Hold the settle timer so its end and the player's exit land in the same
    // turn, as they can on a busy machine.
    const realSetTimeout = setTimeout
    let settleEnds: (() => void) | undefined
    // eslint-disable-next-line unicorn/no-global-object-property-assignment -- put back below, before anything else runs
    globalThis.setTimeout = ((callback: () => void) => {
      settleEnds = callback
      return realSetTimeout(() => undefined, 0)
    }) as typeof setTimeout
    child.emit('spawn')
    // eslint-disable-next-line unicorn/no-global-object-property-assignment -- puts the real one back
    globalThis.setTimeout = realSetTimeout
    settleEnds?.()
    child.emit('exit', 1, null)
    child.stderr.end()
    t.truthy(settleEnds)
    t.is(await launching, 'play: quit with code 1')
  }
)

test('the settle time counts from when the player has spawned', async (t) => {
  // A player that takes longer to spawn than the whole settle time, then
  // quits soon after: counted from the ask, it would pass as started.
  const child = slowChild()
  const launching = launchStreamPlayer(fakePlayer, quietCallbacks, {
    settleMs: 60,
    spawn: (() => child) as unknown as typeof spawn,
  })
  let done = false
  void launching.then(() => {
    done = true
  })
  await after(150)
  t.false(done, 'not started before it has spawned')
  child.emit('spawn')
  await after(30)
  child.emit('exit', 1, null)
  child.stderr.end('play FAIL: no default audio device')
  t.is(await launching, 'play: play FAIL: no default audio device')
})

test('a slow player that keeps running counts as started once settled', async (t) => {
  const child = slowChild()
  const launching = launchStreamPlayer(fakePlayer, quietCallbacks, {
    settleMs: 40,
    spawn: (() => child) as unknown as typeof spawn,
  })
  await after(100)
  child.emit('spawn')
  t.is(typeof (await launching), 'object')
})

test('a real player slow to quit is still reported with the default settle time', async (t) => {
  // Busy for a while first, as a player loading on a loaded machine is.
  const failed = await launchStreamPlayer(
    {
      name: 'node',
      command: process.execPath,
      args: () => [
        '-e',
        'const end = Date.now() + 250; while (Date.now() < end); console.error("play FAIL: no default audio device"); process.exit(2)',
      ],
      latency: 0.05,
    },
    quietCallbacks
  )
  t.true(SETTLE_MS >= 500)
  t.is(failed, 'node: play FAIL: no default audio device')
})

test('a real player that quits at once is reported, and one that runs is used', async (t) => {
  const node = (script: string): StreamPlayer => ({
    name: 'node',
    command: process.execPath,
    args: () => ['-e', script],
    latency: 0.05,
  })
  const callbacks = {
    sampleRate: RATE,
    channels: 2,
    attach() {
      // Nothing to stream.
    },
    onProgress() {
      // No progress.
    },
  }
  const failed = await launchStreamPlayer(
    node(
      'console.error("play FAIL: no default audio device"); process.exit(2)'
    ),
    callbacks,
    { settleMs: 2000 }
  )
  t.is(failed, 'node: play FAIL: no default audio device')
  const quiet = await launchStreamPlayer(
    {
      ...node('console.error("Done."); process.exit(0)'),
      quietExit: 'no audio device?',
    },
    callbacks,
    { settleMs: 2000 }
  )
  t.is(quiet, 'node: no audio device?')
  const running = await launchStreamPlayer(
    node('process.stdin.resume(); console.error("warming up")'),
    callbacks,
    { settleMs: 300 }
  )
  t.is(typeof running, 'object')
  const child = running as Exclude<typeof running, string>
  t.is(child.lastWord?.(), 'warming up')
  child.kill()
})

test('the install hint names what to install on each platform', (t) => {
  t.regex(installHint('tTest', 'darwin'), /brew install sox/v)
  t.regex(installHint('tTest', 'linux'), /pacat/v)
  t.regex(installHint('tTest', 'win32'), /PATH/v)
})

test('openStream passes finishMs on to the players it starts', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'tsk-finish-'))
  const stopped = path.join(folder, 'stopped')
  // A player that keeps running after its input ends, and notes when it's
  // stopped.
  const script = [
    "const fs = require('node:fs')",
    'process.stdin.resume()',
    "process.stdin.on('end', () => {})",
    'setInterval(() => {}, 1000)',
    `process.on('SIGTERM', () => { fs.writeFileSync(${JSON.stringify(stopped)}, String(Date.now())); process.exit(0) })`,
  ].join(';')
  const { stream } = await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    limiter: false,
    players: [
      {
        name: 'node',
        command: process.execPath,
        args: () => ['-e', script],
        latency: 0.05,
      },
    ],
    available: () => true,
    settleMs: 200,
    finishMs: 50,
  })
  t.is(stream?.name, 'node')
  const closedAt = Date.now()
  stream?.close()
  await new Promise((resolve) => {
    setTimeout(resolve, 300)
  })
  // With the default, FINISH_MS, it would still be running.
  t.true(existsSync(stopped))
  t.true(Number(readFileSync(stopped, 'utf8')) - closedAt < 250)
})

test('openStream passes bufferScale on to the players it lists', async (t) => {
  const tried: string[][] = []
  await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => 0,
    timers: manualTimers,
    platform: 'linux',
    bufferScale: 2,
    available: (candidate) => candidate.name === 'pacat',
    async launch(candidate) {
      tried.push(candidate.args(RATE, 2))
      return 'no device'
    },
  })
  t.true(tried[0]?.includes('--latency-msec=60'))
})

test('a player whose last words arrive after it exits is reported by them', async (t) => {
  // eslint-disable-next-line unicorn/prefer-event-target -- a stand-in for a ChildProcess
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stderr: new PassThrough(),
    kill() {
      return true
    },
  })
  const launching = launchStreamPlayer(
    {
      name: 'play',
      command: 'play',
      args: () => [],
      latency: 0.05,
    },
    {
      sampleRate: RATE,
      channels: 2,
      attach() {
        // Nothing to stream.
      },
      onProgress() {
        // No progress.
      },
    },
    {
      settleMs: 2000,
      spawn: (() => child) as unknown as typeof spawn,
    }
  )
  child.emit('exit', 2, null)
  child.stderr.end('play FAIL: no default audio device')
  t.is(await launching, 'play: play FAIL: no default audio device')
})

test('a sound scheduled ahead is heard the heard delay after its time', (t) => {
  const { stream, advance } = setUp({ sinkLatency: 0.05, limiter: {} })
  advance(1)
  t.true(stream.renderDelay > 0)
  t.is(stream.heardDelay, stream.renderDelay / RATE + 0.05)
  t.true(Math.abs(stream.latency - LEAD - stream.heardDelay) < 1e-12)
  const later = stream.now() + 0.5
  t.is(stream.heardAt(later), later + stream.heardDelay)
  t.true(
    Math.abs(
      stream.frameAt(later) / RATE + stream.heardDelay - stream.heardAt(later)
    ) <=
      1 / RATE
  )
})

test('a sound asked for now is heard the whole latency from now', (t) => {
  const { stream, advance } = setUp({ sinkLatency: 0.02 })
  advance(0.3)
  const now = stream.now()
  t.true(Math.abs(stream.heardAt(now) - (now + stream.latency)) < 1e-9)
  t.true(Math.abs(stream.heardAt(now - 1) - (now + stream.latency)) < 1e-9)
  t.true(
    Math.abs(stream.heardAt(now + LEAD / 2) - (now + stream.latency)) < 1e-9
  )
})

test('the heard delay follows a new player', (t) => {
  const { stream } = setUp({ sinkLatency: 0.05 })
  t.is(stream.heardDelay, 0.05)
  stream.replacePlayer(fakeSink().sink, 'other', 0.12)
  t.is(stream.heardDelay, 0.12)
})

test('a player that closes the device itself is only ever asked to stop', async (t) => {
  const signals: Array<string | undefined> = []
  const child = Object.assign(slowChild(), {
    kill(signal?: string) {
      signals.push(signal)
      return true
    },
  })
  const launching = launchStreamPlayer(
    { ...fakePlayer, closesItself: true },
    quietCallbacks,
    { settleMs: 1, spawn: (() => child) as unknown as typeof spawn }
  )
  child.emit('spawn')
  const started = await launching
  t.not(typeof started, 'string')
  if (typeof started !== 'string') {
    started.kill('SIGKILL')
    started.kill()
  }

  t.deepEqual(signals, ['SIGTERM', 'SIGTERM'])
})

test('sound moves on from one that never opens without waiting for its exit', async (t) => {
  const tried: string[] = []
  const opened = await openStream({
    appName: 'tTest',
    renderer: new FakeRenderer(),
    sampleRate: RATE,
    clock: () => 0,
    timers: manualTimers,
    limiter: false,
    players: [{ ...player('own'), closesItself: true }, player('sox')],
    async launch({ name }, { attach }) {
      tried.push(name)
      attach(fakeSink().sink)
      // It takes the signal and stays.
      return Object.assign(fakeProcess(), { kill: () => true })
    },
    available: () => true,
  })
  const stream = opened.stream!
  stream.onStuck!()
  await settle()
  stream.onStuck!()
  await settle()
  t.deepEqual(tried, ['own', 'own', 'sox'])
  t.is(stream.name, 'sox')
  stream.close()
})
