import { EventEmitter } from 'node:events'
import test from 'ava'
import type { FxSendOptions } from '../fx-link.js'
import { soundPart } from '../header.js'
import {
  AppOutput,
  openOutput,
  outputNameProblem,
  outputNameReason,
  outputNames,
  type OpenedOutput,
  type OpenOutputOptions,
} from '../output.js'
import { installHint, type FilePlayer } from '../players.js'
import type { LaunchPlayer, Renderer, Sink, Timers } from '../stream.js'

const RATE = 1000

class Counter implements Renderer {
  frame = 0
  rendered = 0

  render(frames: number): Float32Array {
    this.frame += frames
    this.rendered += frames
    return new Float32Array(frames * 2).fill(0.25)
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

const sink = (): Sink => ({
  write: () => true,
  onDrain() {
    // Always taking.
  },
  close() {
    // Nothing to close.
  },
})

const fakeProcess = () => {
  // eslint-disable-next-line unicorn/prefer-event-target -- a stand-in for a ChildProcess
  const child = Object.assign(new EventEmitter(), {
    kill(signal: NodeJS.Signals = 'SIGTERM') {
      child.emit('exit', null, signal)
      return true
    },
  })
  return child
}

/**
A launcher that starts the players `starts` allows, each only `times`
times, and refuses the rest.
*/
const launcher = (
  starts: (name: string) => boolean = () => true,
  times = 9
) => {
  const tried: string[] = []
  const processes: Array<ReturnType<typeof fakeProcess>> = []
  const launch: LaunchPlayer = async (player, { attach }) => {
    tried.push(player.name)
    attach(sink())
    if (!starts(player.name) || tried.length > times) {
      return `${player.name}: no device`
    }

    const child = fakeProcess()
    processes.push(child)
    return child
  }

  return { launch, tried, processes }
}

/**
Close what was opened, unless it is a file output, which is the test's own.
*/
const close = (opened: OpenedOutput<unknown>) => {
  if (opened.kind !== 'file') {
    opened.output.close()
  }
}

const settle = async () =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

/**
Options for Linux, where pacat, aplay, sox (as `play`) and ffplay stream,
and pw-play and paplay play files. `installed` lists the commands found.
*/
/**
The clock the tests' streams run on, moved on by `later`.
*/
let now = 0
const later = () => {
  now += 0.5
}

const linux = <F = never>(
  installed: string[],
  more: Partial<OpenOutputOptions<F>> = {}
): OpenOutputOptions<F> => ({
  appName: 'tTest',
  sampleRate: RATE,
  platform: 'linux',
  clock: () => now,
  timers: manualTimers,
  isInstalled: (command) => installed.includes(command),
  ...more,
})

const fakeFxSink = () => {
  const sent: number[] = []
  let closed = false
  const fxSink: NonNullable<FxSendOptions['sink']> = {
    linked: true,
    send(_time: number, audio: Float32Array) {
      sent.push(audio.length)
      return true
    },
    close() {
      closed = true
    },
  }
  return {
    fxSink,
    sent,
    get closed() {
      return closed
    },
  }
}

test('the first player that starts plays, and the header says nothing', async (t) => {
  const { launch, tried } = launcher((name) => name === 'sox')
  const opened = await openOutput(
    new Counter(),
    linux(['pacat', 'play'], { launch })
  )
  t.is(opened.kind, 'stream')
  t.deepEqual(tried, ['pacat', 'sox'])
  t.deepEqual(opened.problems, ["pacat didn't start: no device"])
  t.deepEqual(opened.sound, { player: 'sox' })
  t.is(soundPart(opened.sound), undefined)
  const { output } = opened
  t.true(output instanceof AppOutput)
  t.is(output.name, 'sox')
  output.close()
})

test('the output is named after the player even when the launcher never attaches', async (t) => {
  const launch: LaunchPlayer = async () => fakeProcess()
  const opened = await openOutput(new Counter(), linux(['play'], { launch }))
  t.is(opened.kind, 'stream')
  t.deepEqual(opened.sound, { player: 'sox' })
  const { output } = opened
  t.is(output.name, 'sox')
  t.is(output.stream.name, 'sox')
  close(opened)
})

test('--output none turns the sound off and keeps time', async (t) => {
  const renderer = new Counter()
  const opened = await openOutput(
    renderer,
    linux(['pacat'], { prefer: 'none' })
  )
  t.is(opened.kind, 'silent')
  t.deepEqual(opened.problems, [])
  t.deepEqual(opened.sound, { off: true })
  t.is(soundPart(opened.sound)?.text, 'sound: off')
  t.false(soundPart(opened.sound)?.problem ?? false)
  const { output } = opened
  t.true(output.off)
  t.is(output.name, 'off')
  t.is(output.latency, output.stream.latency)
  output.close()
})

test('off is the same as none', async (t) => {
  const opened = await openOutput(new Counter(), linux([], { prefer: 'off' }))
  t.deepEqual(opened.sound, { off: true })
  t.deepEqual(opened.problems, [])
  opened.output.close()
})

test('with no player installed, it says what to install', async (t) => {
  const opened = await openOutput(new Counter(), linux([]))
  t.is(opened.kind, 'silent')
  t.deepEqual(opened.problems, [installHint('tTest', 'linux')])
  t.deepEqual(opened.sound, { noPlayer: true })
  t.is(soundPart(opened.sound)?.text, 'sound: no player')
  t.true(soundPart(opened.sound)?.problem)
  const { output } = opened
  t.false(output.off)
  t.is(output.name, 'off')
  output.close()
})

test('a player asked for that is not installed is named', async (t) => {
  const opened = await openOutput(
    new Counter(),
    linux(['aplay'], { prefer: 'pacat' })
  )
  t.deepEqual(opened.problems, [
    "pacat isn't installed. Installed here: aplay.",
  ])
  t.deepEqual(opened.sound, { noPlayer: true })
  opened.output.close()
})

test('a player name the app does not know is named, with the ones it does', async (t) => {
  const opened = await openOutput(
    new Counter(),
    linux([], { prefer: 'winamp' })
  )
  t.deepEqual(opened.problems, [
    "winamp isn't a player tTest knows. Try pacat, aplay, sox, ffplay, none.",
  ])
  opened.output.close()
})

test('a player asked for by name is the only one tried', async (t) => {
  const { launch, tried } = launcher()
  const opened = await openOutput(
    new Counter(),
    linux(['pacat', 'aplay'], { prefer: 'aplay', launch })
  )
  t.deepEqual(tried, ['aplay'])
  t.deepEqual(opened.sound, { player: 'aplay' })
  opened.output.close()
})

test('when players are there but none starts, the sound failed', async (t) => {
  const { launch } = launcher(() => false)
  const opened = await openOutput(
    new Counter(),
    linux(['pacat', 'play'], { launch })
  )
  t.is(opened.kind, 'silent')
  t.deepEqual(opened.problems, [
    "pacat didn't start: no device",
    "sox didn't start: no device",
  ])
  t.deepEqual(opened.sound, { failed: true })
  t.is(soundPart(opened.sound)?.text, 'sound: failed')
  t.true(soundPart(opened.sound)?.problem)
  opened.output.close()
})

test('when the player gives up later, the sound shows failed', async (t) => {
  const { launch, processes } = launcher(() => true, 1)
  const opened = await openOutput(new Counter(), linux(['pacat'], { launch }))
  const { output } = opened
  const problems: string[] = []
  const changes: Array<string | undefined> = []
  output.onProblem = (message) => {
    problems.push(message)
  }

  output.onChange = (name) => {
    changes.push(name)
  }

  t.deepEqual(opened.sound, { player: 'pacat' })
  processes[0]!.emit('exit', 1, null)
  await settle()
  t.true(output.stopped)
  t.is(output.name, 'off')
  t.deepEqual(changes, [undefined])
  t.is(problems.length, 1)
  t.regex(problems[0]!, /no other player started/v)
  // The result follows the output.
  t.deepEqual(opened.sound, { player: 'pacat', failed: true })
  t.is(soundPart(opened.sound)?.text, 'sound: pacat failed')
  output.close()
})

test('a player that stops and starts again is news, not a problem', async (t) => {
  const { launch, processes } = launcher()
  const opened = await openOutput(new Counter(), linux(['pacat'], { launch }))
  const { output } = opened
  const notices: string[] = []
  output.onNotice = (message) => {
    notices.push(message)
  }

  processes[0]!.emit('exit', 1, null)
  await settle()
  t.deepEqual(notices, ['pacat stopped (exit code 1) and started again'])
  t.false(output.stopped)
  t.deepEqual(opened.sound, { player: 'pacat' })
  output.close()
})

test('--stream runs only that command', async (t) => {
  const { launch, tried } = launcher()
  const opened = await openOutput(
    new Counter(),
    linux(['mpv', 'pacat'], { stream: 'mpv --raw {rate}', launch })
  )
  t.deepEqual(tried, ['mpv'])
  t.deepEqual(opened.sound, { player: 'mpv' })
  opened.output.close()
})

test('a --stream command that is not installed is named, without the hint', async (t) => {
  const opened = await openOutput(
    new Counter(),
    linux(['pacat'], { stream: 'mpv -' })
  )
  t.deepEqual(opened.problems, ["Couldn't find mpv"])
  t.deepEqual(opened.sound, { noPlayer: true })
  opened.output.close()
})

test('an empty --stream is the same as none given', async (t) => {
  for (const stream of ['', ' '.repeat(3)]) {
    const { launch, tried } = launcher()
    // eslint-disable-next-line no-await-in-loop -- one at a time
    const opened = await openOutput(
      new Counter(),
      linux(['pacat'], { stream, launch })
    )
    t.deepEqual(tried, ['pacat'], JSON.stringify(stream))
    t.deepEqual(opened.problems, [])
    opened.output.close()
  }

  // With nothing installed it says what to install, not that "" is missing.
  const opened = await openOutput(new Counter(), linux([], { stream: '' }))
  t.deepEqual(opened.problems, [installHint('tTest', 'linux')])
  opened.output.close()
})

test('the latency setting holds for the player', async (t) => {
  const { launch } = launcher()
  const { output } = await openOutput(
    new Counter(),
    linux(['pacat'], { latency: 0.3, lead: 0.02, limiter: false, launch })
  )
  t.is(output.latency, 0.02 + 0.3)
  output.close()
})

test('playerBuffer makes each player buffer more', async (t) => {
  const latencies: number[] = []
  const launch: LaunchPlayer = async (player, { attach }) => {
    latencies.push(player.latency)
    attach(sink())
    return fakeProcess()
  }

  for (const playerBuffer of [undefined, 3]) {
    // eslint-disable-next-line no-await-in-loop -- one at a time
    const opened = await openOutput(
      new Counter(),
      linux(['pacat'], { playerBuffer, launch })
    )
    opened.output.close()
  }

  t.is(latencies.length, 2)
  t.true(latencies[1]! > latencies[0]!)
})

const fileFallback = (installed: string[], more = {}) => {
  const made: FilePlayer[] = []
  return {
    made,
    options: linux<{ file: string }>(installed, {
      files: {
        open(player) {
          made.push(player)
          return { file: player.name }
        },
      },
      ...more,
    }),
  }
}

test('with no stream player, a file player plays, with loose timing', async (t) => {
  const { made, options } = fileFallback(['paplay'])
  const opened = await openOutput(new Counter(), options)
  t.is(opened.kind, 'file')
  if (opened.kind !== 'file') {
    return
  }

  t.deepEqual(opened.output, { file: 'paplay' })
  t.is(opened.player.name, 'paplay')
  t.is(made.length, 1)
  t.deepEqual(opened.sound, { player: 'paplay', looseTiming: true })
  t.is(soundPart(opened.sound)?.text, 'sound: paplay (loose timing)')
  t.deepEqual(opened.problems, [
    `Sounds start late through paplay. ${installHint('tTest with sounds on time', 'linux')}`,
  ])
})

test('a stream player that starts comes before the file players', async (t) => {
  const { launch } = launcher()
  const { made, options } = fileFallback(['paplay', 'pacat'], { launch })
  const opened = await openOutput(new Counter(), options)
  t.is(opened.kind, 'stream')
  t.is(made.length, 0)
  close(opened)
})

test('after stream players fail, the file player plays and the failures are said', async (t) => {
  const { launch } = launcher(() => false)
  const { options } = fileFallback(['paplay', 'pacat'], { launch })
  const opened = await openOutput(new Counter(), options)
  t.is(opened.kind, 'file')
  t.deepEqual(opened.problems, ["pacat didn't start: no device"])
})

test('--output can name a file player', async (t) => {
  const { launch, tried } = launcher()
  const { options } = fileFallback(['paplay', 'pw-play', 'pacat'], {
    prefer: 'paplay',
    launch,
  })
  const opened = await openOutput(new Counter(), options)
  t.deepEqual(tried, [])
  t.is(opened.kind, 'file')
  t.deepEqual(opened.sound, { player: 'paplay', looseTiming: true })
})

test('a --player command is the only one tried, and the stream players are left out', async (t) => {
  const { launch, tried } = launcher()
  const made: FilePlayer[] = []
  const opened = await openOutput(
    new Counter(),
    linux(['pacat', 'mpv'], {
      launch,
      files: {
        command: 'mpv --really-quiet {file}',
        open(player) {
          made.push(player)
          return player
        },
      },
    })
  )
  t.deepEqual(tried, [])
  t.is(opened.kind, 'file')
  t.deepEqual(made[0]?.args('a.wav'), ['--really-quiet', 'a.wav'])
})

test('a --player command that is not installed is named', async (t) => {
  const opened = await openOutput(
    new Counter(),
    linux(['paplay'], {
      files: { command: 'mpv {file}', open: (player) => player },
    })
  )
  t.is(opened.kind, 'silent')
  t.deepEqual(opened.problems, ["Couldn't find mpv"])
  t.deepEqual(opened.sound, { noPlayer: true })
  close(opened)
})

test('with no player of either kind, it says what to install', async (t) => {
  const { options } = fileFallback([])
  const opened = await openOutput(new Counter(), options)
  t.is(opened.kind, 'silent')
  t.deepEqual(opened.problems, [installHint('tTest', 'linux')])
  t.deepEqual(opened.sound, { noPlayer: true })
  close(opened)
})

test('a file player asked for that is not installed is named', async (t) => {
  const { options } = fileFallback(['pw-play'], { prefer: 'paplay' })
  const opened = await openOutput(new Counter(), options)
  t.deepEqual(opened.problems, [
    "paplay isn't installed. Installed here: pw-play.",
  ])
  close(opened)
})

test('the send to tFx plays through the stream and is closed with it', async (t) => {
  const { launch } = launcher()
  const fx = fakeFxSink()
  const renderer = new Counter()
  const { output } = await openOutput(
    renderer,
    linux(['pacat'], { launch, fx: { app: 'ttest', sink: fx.fxSink } })
  )
  t.truthy(output.fxSend)
  t.is(output.fxSend?.renderer, renderer)
  later()
  output.stream.pump()
  t.true(fx.sent.length > 0)
  output.close()
  t.true(fx.closed)
})

test('with the sound off, the send to tFx still gets the sound', async (t) => {
  const fx = fakeFxSink()
  const opened = await openOutput(
    new Counter(),
    linux([], { prefer: 'none', fx: { app: 'ttest', sink: fx.fxSink } })
  )
  const { output } = opened
  later()
  output.stream.pump()
  t.true(fx.sent.length > 0)
  t.deepEqual(opened.sound, { off: true })
  output.close()
  t.true(fx.closed)
})

test('wrap puts sound the player hears after the send', async (t) => {
  const { launch } = launcher()
  const fx = fakeFxSink()
  const clicks = new Counter()
  const { output } = await openOutput(
    new Counter(),
    linux(['pacat'], {
      launch,
      fx: {
        app: 'ttest',
        sink: fx.fxSink,
        wrap: (send) => ({
          get frame() {
            return send.frame
          },
          render(frames) {
            const audio = send.render(frames)
            clicks.render(frames)
            return audio
          },
        }),
      },
    })
  )
  later()
  output.stream.pump()
  t.true(clicks.rendered > 0)
  t.true(fx.sent.length > 0)
  output.close()
})

test('a file player never sends to tFx', async (t) => {
  const fx = fakeFxSink()
  const { options } = fileFallback(['paplay'], {
    fx: { app: 'ttest', sink: fx.fxSink },
  })
  const opened = await openOutput(new Counter(), options)
  t.is(opened.kind, 'file')
  t.true(fx.closed)
})

test('no fx, no send', async (t) => {
  const { launch } = launcher()
  const opened = await openOutput(
    new Counter(),
    linux(['pacat'], { launch, fx: false })
  )
  t.is(opened.output.fxSend, undefined)
  opened.output.close()
})

test('outputNames lists the stream players, the file players when asked, and none', (t) => {
  t.deepEqual(outputNames({ platform: 'linux' }), [
    'pacat',
    'aplay',
    'sox',
    'ffplay',
    'none',
  ])
  t.deepEqual(outputNames({ platform: 'darwin', files: true }), [
    'coreaudio',
    'sox',
    'ffplay',
    'afplay',
    'none',
  ])
})

test('outputNameReason and outputNameProblem check --output', (t) => {
  t.is(outputNameReason(undefined), undefined)
  t.is(outputNameReason('off'), undefined)
  t.is(outputNameReason('none'), undefined)
  t.is(outputNameReason('sox', { platform: 'linux' }), undefined)
  t.is(
    outputNameReason('winamp', { platform: 'linux' }),
    'must be one of: pacat, aplay, sox, ffplay, none'
  )
  t.is(
    outputNameReason('paplay', { platform: 'linux', files: true }),
    undefined
  )
  t.is(
    outputNameProblem('winamp', { platform: 'linux' }),
    '--output must be one of: pacat, aplay, sox, ffplay, none'
  )
  t.is(outputNameProblem('pacat', { platform: 'linux' }), undefined)
  // A platform alone does too.
  t.is(outputNameReason('pacat', 'linux'), undefined)
  t.deepEqual(outputNames('win32'), outputNames({ platform: 'win32' }))
})

test('sentTime is the clock less what the stream holds back', async (t) => {
  let time = 0.5
  const { launch } = launcher()
  const { output } = await openOutput(
    new Counter(),
    linux(['pacat'], { launch, clock: () => time })
  )
  t.true(output.sentTime() <= output.stream.now())
  time = 1
  t.true(output.sentTime() > 0)
  output.close()
})
