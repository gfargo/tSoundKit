import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'ava'
import {
  decibels,
  parseRecorder,
  Pcm16Reader,
  peakLevel,
  recorderInstallHint,
  recorders,
  SampleBuffer,
  startRecording,
  unavailableRecorder,
  type RecorderProcess,
  type RecordingEnd,
} from '../record.js'

test('recorders are chosen per platform', (t) => {
  t.deepEqual(
    recorders('linux').map((recorder) => recorder.name),
    ['parecord', 'arecord', 'sox', 'ffmpeg', 'ffmpeg-alsa']
  )
  t.deepEqual(
    recorders('darwin').map((recorder) => recorder.name),
    ['sox', 'ffmpeg']
  )
  t.deepEqual(
    recorders('win32').map((recorder) => recorder.name),
    ['sox']
  )
})

test('recorders ask for raw 16-bit audio on stdout', (t) => {
  const [parecord, arecord, sox, ffmpeg] = recorders('linux', 'tSampler')
  t.true(parecord!.args(48_000, 1).includes('--rate=48000'))
  t.true(parecord!.args(48_000, 1).includes('--client-name=tSampler'))
  t.deepEqual(arecord!.args(44_100, 2), [
    '-q',
    '-t',
    'raw',
    '-f',
    'S16_LE',
    '-r',
    '44100',
    '-c',
    '2',
    '-',
  ])
  t.is(sox!.command, 'rec')
  t.is(sox!.args(44_100, 1).at(-1), '-')
  t.deepEqual(ffmpeg!.args(22_050, 1).slice(-7), [
    '-ac',
    '1',
    '-ar',
    '22050',
    '-f',
    's16le',
    '-',
  ])
  const windows = recorders('win32')[0]!
  t.true(windows.args(44_100, 1).includes('waveaudio'))
})

test('a custom recorder fills in the rate and channels', (t) => {
  const recorder = parseRecorder(
    '/usr/bin/arecord -D "hw:1,0" -r {rate} -c {channels} -f S16_LE -t raw'
  )!
  t.is(recorder.name, 'arecord')
  t.is(recorder.command, '/usr/bin/arecord')
  t.deepEqual(recorder.args(48_000, 2), [
    '-D',
    'hw:1,0',
    '-r',
    '48000',
    '-c',
    '2',
    '-f',
    'S16_LE',
    '-t',
    'raw',
  ])
  t.is(parseRecorder(' '.repeat(3)), undefined)
  t.throws(() => parseRecorder('rec "open'))
})

test('install hints name a recorder for each platform', (t) => {
  t.regex(recorderInstallHint('tSampler', 'darwin'), /brew install sox/v)
  t.regex(recorderInstallHint('tSampler', 'win32'), /winget install sox/v)
  t.regex(recorderInstallHint('tSampler', 'linux'), /parecord/v)
})

test('a recorder asked for by name says why it cannot be used', (t) => {
  const known = recorders('linux')
  const options = {
    appName: 'tSampler',
    known,
    platform: 'linux' as const,
    available: (recorder: { name: string }) => recorder.name === 'ffmpeg',
  }
  t.is(unavailableRecorder('ffmpeg', options), undefined)
  t.is(
    unavailableRecorder('arecord', options),
    "arecord isn't installed. Installed here: ffmpeg."
  )
  t.regex(
    unavailableRecorder('tape', options)!,
    /^tape isn't a recorder tSampler knows\. Try parecord, arecord/v
  )
  t.regex(
    unavailableRecorder('sox', { ...options, available: () => false })!,
    /Install pulseaudio-utils/v
  )
})

const pcm = (...values: number[]) => {
  const bytes = new Uint8Array(values.length * 2)
  const view = new DataView(bytes.buffer)
  for (const [index, value] of values.entries()) {
    view.setInt16(index * 2, value, true)
  }

  return bytes
}

test('raw audio is read across chunk edges and mixed to mono', (t) => {
  const reader = new Pcm16Reader(2)
  const bytes = pcm(16_384, 16_384, -32_768, 0, 8192, 8192)
  // Split partway through a sample, then partway through a frame.
  t.deepEqual([...reader.read(bytes.subarray(0, 3))], [])
  t.deepEqual([...reader.read(bytes.subarray(3, 6))], [0.5])
  t.deepEqual([...reader.read(bytes.subarray(6))], [-0.5, 0.25])
  t.throws(() => new Pcm16Reader(0))
})

test('levels are measured in peak and decibels', (t) => {
  t.is(peakLevel(new Float32Array([0.1, -0.6, 0.3])), 0.6000000238418579)
  t.is(peakLevel(new Float32Array([2])), 1)
  t.is(decibels(1), 0)
  t.is(Math.round(decibels(0.5)), -6)
  t.is(decibels(0), -90)
  t.is(decibels(1e-9, -60), -60)
})

/**
A stand-in recorder: writes what the test sends, and exits when killed
or when told to.
*/
// eslint-disable-next-line unicorn/prefer-event-target -- a stand-in for a ChildProcess
class FakeRecorder extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  signals: string[] = []
  exited = false

  constructor(private readonly flushOnStop = new Uint8Array(0)) {
    super()
  }

  send(bytes: Uint8Array) {
    this.stdout.write(bytes)
  }

  quit(code: number, message = '') {
    if (message !== '') {
      this.stderr.write(message + '\n')
    }

    this.exited = true
    this.stdout.end()
    this.stderr.end()
    setImmediate(() => {
      this.emit('exit', code, null)
    })
  }

  kill(signal: NodeJS.Signals = 'SIGTERM') {
    this.signals.push(signal)
    if (!this.exited) {
      if (this.flushOnStop.length > 0) {
        this.send(this.flushOnStop)
      }

      this.quit(0)
    }

    return true
  }
}

const asProcess = (fake: FakeRecorder) => fake as unknown as RecorderProcess

const tone = (frames: number, level = 0.5) =>
  pcm(
    ...Array.from({ length: frames }, (_, index) =>
      Math.round(Math.sin(index / 5) * level * 32_767)
    )
  )

test('recording keeps what the recorder sends, and what it writes out on stop', async (t) => {
  const fake = new FakeRecorder(tone(100))
  const levels: number[] = []
  let samples = 0
  const { recording, problems } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    recorders: [{ name: 'fake', command: 'fake', args: () => [] }],
    available: () => true,
    settleMs: 20,
    spawn() {
      setImmediate(() => {
        fake.send(tone(250, 0.25))
      })
      return asProcess(fake)
    },
    onLevel(peak) {
      levels.push(peak)
    },
    onSamples(block, sampleRate) {
      t.is(sampleRate, 1000)
      samples += block.length
    },
  })
  t.deepEqual(problems, [])
  t.truthy(recording)
  t.is(recording!.recorder, 'fake')
  fake.send(tone(150))
  await new Promise((resolve) => {
    setTimeout(resolve, 10)
  })
  t.is(recording!.seconds, 0.4)
  t.true(recording!.peak > 0.45)
  t.true(levels[0]! < 0.26)
  const audio = await recording!.stop()
  t.deepEqual(fake.signals, ['SIGINT'])
  t.is(audio.length, 500)
  t.is(samples, 500)
  t.deepEqual(recording!.end, { kind: 'stopped' })
  // Stopping again gives the same audio.
  t.is(await recording!.stop(), audio)
})

test('a recorder that quits at once is skipped for the next', async (t) => {
  const broken = new FakeRecorder()
  const working = new FakeRecorder()
  const { recording, problems, failures, unavailable } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    recorders: [
      { name: 'missing', command: 'missing', args: () => [] },
      { name: 'broken', command: 'broken', args: () => [] },
      { name: 'working', command: 'working', args: () => [] },
    ],
    available: (recorder) => recorder.name !== 'missing',
    settleMs: 20,
    spawn(command) {
      if (command === 'broken') {
        setImmediate(() => {
          broken.quit(1, 'Connection failure: Connection refused')
        })
        return asProcess(broken)
      }

      return asProcess(working)
    },
  })
  t.is(recording?.recorder, 'working')
  t.deepEqual(unavailable, ['missing'])
  t.deepEqual(problems, ['broken: Connection failure: Connection refused'])
  t.deepEqual(failures, [
    { recorder: 'broken', reason: 'Connection failure: Connection refused' },
  ])
  await recording!.stop()
})

test('no recorder gives every reason', async (t) => {
  const { recording, problems } = await startRecording({
    appName: 'tSampler',
    recorders: [{ name: 'gone', command: 'gone', args: () => [] }],
    available: () => true,
    settleMs: 20,
    spawn() {
      throw new Error('spawn gone ENOENT')
    },
  })
  t.is(recording, undefined)
  t.deepEqual(problems, ['gone: spawn gone ENOENT'])
})

test('the recording buffer never grows past its limit', (t) => {
  const buffer = new SampleBuffer()
  const limit = 100_000
  const block = new Float32Array(44_100).fill(0.5)
  for (let index = 0; index < 4; index++) {
    buffer.append(block, limit)
  }

  t.is(buffer.length, limit)
  t.true(buffer.capacity <= limit)
  t.is(buffer.result().length, limit)
})

test('recording stops by itself when full', async (t) => {
  const fake = new FakeRecorder()
  const ends: RecordingEnd[] = []
  const { recording } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    maxSeconds: 0.3,
    recorders: [{ name: 'fake', command: 'fake', args: () => [] }],
    available: () => true,
    settleMs: 20,
    spawn: () => asProcess(fake),
    onEnd(end) {
      ends.push(end)
    },
  })
  fake.send(tone(200))
  fake.send(tone(200))
  await new Promise((resolve) => {
    setTimeout(resolve, 20)
  })
  t.deepEqual(ends, [{ kind: 'full' }])
  t.deepEqual(fake.signals, ['SIGINT'])
  const audio = await recording!.stop()
  t.is(audio.length, 300)
})

/**
A recorder whose child keeps the output open after the recorder exits, as
`sh -c "(arecord …) && true"` does.
*/
class HeldOpenRecorder extends FakeRecorder {
  override kill(signal: NodeJS.Signals = 'SIGTERM') {
    this.signals.push(signal)
    if (!this.exited) {
      this.exited = true
      setImmediate(() => {
        this.emit('exit', null, signal)
      })
    }

    return true
  }
}

test('stop returns when the recorder exits but its output stays open', async (t) => {
  const fake = new HeldOpenRecorder()
  const { recording } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    recorders: [{ name: 'fake', command: 'fake', args: () => [] }],
    available: () => true,
    settleMs: 20,
    spawn: () => asProcess(fake),
  })
  fake.send(tone(120))
  await new Promise((resolve) => {
    setTimeout(resolve, 10)
  })
  const audio = await Promise.race([
    recording!.stop(),
    new Promise<undefined>((resolve) => {
      setTimeout(() => {
        resolve(undefined)
      }, 2000)
    }),
  ])
  t.is(audio?.length, 120)
  t.true(fake.stdout.destroyed)
})

test('a recorder that quits while recording keeps what it sent', async (t) => {
  const fake = new FakeRecorder()
  const ends: RecordingEnd[] = []
  const { recording } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    recorders: [{ name: 'fake', command: 'fake', args: () => [] }],
    available: () => true,
    settleMs: 20,
    spawn: () => asProcess(fake),
    onEnd(end) {
      ends.push(end)
    },
  })
  fake.send(tone(120))
  fake.quit(1, 'Device unplugged')
  await new Promise((resolve) => {
    setTimeout(resolve, 20)
  })
  t.deepEqual(ends, [{ kind: 'failed', reason: 'Device unplugged' }])
  const audio = await recording!.stop()
  t.is(audio.length, 120)
})

test('a recording too short to settle still counts', async (t) => {
  const fake = new FakeRecorder()
  const { recording } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    maxSeconds: 0.05,
    recorders: [{ name: 'fake', command: 'fake', args: () => [] }],
    available: () => true,
    settleMs: 200,
    spawn() {
      setImmediate(() => {
        fake.send(tone(80))
      })
      return asProcess(fake)
    },
  })
  t.truthy(recording)
  const audio = await recording!.stop()
  t.is(audio.length, 50)
})

/**
The first end `onEnd` reports, or undefined if none comes within a second.
*/
const firstEnd = () => {
  let report: (end: RecordingEnd) => void = () => undefined
  const reported = new Promise<RecordingEnd | undefined>((resolve) => {
    report = resolve
    setTimeout(() => {
      resolve(undefined)
    }, 1000)
  })
  return {
    onEnd(end: RecordingEnd) {
      report(end)
    },
    reported,
  }
}

test('a recording full before it settles still calls onEnd', async (t) => {
  const fake = new FakeRecorder()
  const { onEnd, reported } = firstEnd()
  const { recording } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    maxSeconds: 0.05,
    recorders: [{ name: 'fake', command: 'fake', args: () => [] }],
    available: () => true,
    settleMs: 200,
    spawn() {
      setImmediate(() => {
        fake.send(tone(80))
      })
      return asProcess(fake)
    },
    onEnd,
  })
  t.truthy(recording)
  t.deepEqual(await reported, { kind: 'full' })
  const audio = await recording!.stop()
  t.is(audio.length, 50)
})

test('a recording full before it settles calls onEnd while it winds down', async (t) => {
  const fake = new FakeRecorder()
  const { onEnd, reported } = firstEnd()
  // It hasn't quit yet when the settle time is up.
  fake.kill = (signal: NodeJS.Signals) => {
    fake.signals.push(signal)
    return true
  }

  const { recording } = await startRecording({
    appName: 'tSampler',
    sampleRate: 1000,
    maxSeconds: 0.05,
    recorders: [{ name: 'fake', command: 'fake', args: () => [] }],
    available: () => true,
    settleMs: 20,
    stopWaitMs: 50,
    spawn() {
      setImmediate(() => {
        fake.send(tone(80))
      })
      return asProcess(fake)
    },
    onEnd,
  })
  t.truthy(recording)
  t.deepEqual(await reported, { kind: 'full' })
  fake.quit(0)
  const audio = await recording!.stop()
  t.is(audio.length, 50)
})

test('bad options are refused', async (t) => {
  await t.throwsAsync(startRecording({ appName: 'x', sampleRate: 0 }))
  await t.throwsAsync(startRecording({ appName: 'x', maxSeconds: -1 }))
})
