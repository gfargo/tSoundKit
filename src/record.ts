import { spawn as spawnProcess, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { isOnPath, splitCommand } from './players.js'
import { failureReason } from './stream.js'

/**
A command that records from the microphone (or whatever input the system
has chosen) and writes raw audio, signed 16-bit little-endian and
interleaved, to its standard output until it is stopped.
*/
export type Recorder = {
  name: string
  command: string
  args: (sampleRate: number, channels: number) => string[]
}

/**
The recorders worth trying on a platform, best first. `clientName` is how
PulseAudio and PipeWire list the app in their volume controls.
*/
export const recorders = (
  platform: NodeJS.Platform = process.platform,
  clientName = 'tSoundKit'
): Recorder[] => {
  const raw = (rate: number, channels: number) => [
    '-t',
    'raw',
    '-r',
    String(rate),
    '-e',
    'signed-integer',
    '-b',
    '16',
    '--endian',
    'little',
    '-c',
    String(channels),
    '-',
  ]
  const ffmpeg = (name: string, format: string, device: string): Recorder => ({
    name,
    command: 'ffmpeg',
    args: (rate, channels) => [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-f',
      format,
      '-i',
      device,
      '-ac',
      String(channels),
      '-ar',
      String(rate),
      '-f',
      's16le',
      '-',
    ],
  })

  if (platform === 'darwin') {
    return [
      // SoX's `rec` reads the default input through Core Audio.
      {
        name: 'sox',
        command: 'rec',
        args: (rate, channels) => ['-q', ...raw(rate, channels)],
      },
      ffmpeg('ffmpeg', 'avfoundation', ':0'),
    ]
  }

  if (platform === 'win32') {
    return [
      {
        name: 'sox',
        command: 'sox',
        args: (rate, channels) => [
          '-q',
          '-t',
          'waveaudio',
          'default',
          ...raw(rate, channels),
        ],
      },
    ]
  }

  return [
    {
      name: 'parecord',
      command: 'parecord',
      args: (rate, channels) => [
        '--raw',
        '--format=s16le',
        `--rate=${rate}`,
        `--channels=${channels}`,
        '--latency-msec=20',
        `--client-name=${clientName}`,
      ],
    },
    {
      name: 'arecord',
      command: 'arecord',
      args: (rate, channels) => [
        '-q',
        '-t',
        'raw',
        '-f',
        'S16_LE',
        '-r',
        String(rate),
        '-c',
        String(channels),
        '-',
      ],
    },
    {
      name: 'sox',
      command: 'rec',
      args: (rate, channels) => ['-q', ...raw(rate, channels)],
    },
    ffmpeg('ffmpeg', 'pulse', 'default'),
    ffmpeg('ffmpeg-alsa', 'alsa', 'default'),
  ]
}

/**
Parse a custom recorder such as `"arecord -D hw:1 -t raw -f S16_LE -r
{rate} -c {channels}"`. `{rate}` and `{channels}` are replaced with the
sample rate and channel count. The command must write raw signed 16-bit
little-endian audio to its standard output.
*/
export const parseRecorder = (command: string): Recorder | undefined => {
  const [bin, ...rest] = splitCommand(command)
  if (bin === undefined) {
    return undefined
  }

  return {
    name: path.basename(bin),
    command: bin,
    args: (rate, channels) =>
      rest.map((part) =>
        part
          .replaceAll('{rate}', () => String(rate))
          .replaceAll('{channels}', () => String(channels))
      ),
  }
}

/**
What to install to record in `appName` on `platform`.
*/
export const recorderInstallHint = (
  appName: string,
  platform: NodeJS.Platform = process.platform
): string => {
  if (platform === 'darwin') {
    return `Install SoX (brew install sox) or FFmpeg to record in ${appName}.`
  }

  if (platform === 'win32') {
    return `Install SoX (winget install sox) and put it on your PATH to record in ${appName}.`
  }

  return `Install pulseaudio-utils (parecord), alsa-utils (arecord), SoX or FFmpeg to record in ${appName}.`
}

/**
Why the recorder asked for by name (as with `--input`) can't be used:
`appName` doesn't know it, or it isn't installed. Nothing when it is known
and installed.
*/
export const unavailableRecorder = (
  name: string,
  {
    appName,
    known = recorders(),
    available = (recorder) => isOnPath(recorder.command),
    platform = process.platform,
  }: {
    appName: string
    known?: readonly Recorder[]
    available?: (recorder: Recorder) => boolean
    platform?: NodeJS.Platform
  }
): string | undefined => {
  const recorder = known.find((each) => each.name === name)
  if (!recorder) {
    return `${name} isn't a recorder ${appName} knows. Try ${known.map((each) => each.name).join(', ')}.`
  }

  if (available(recorder)) {
    return undefined
  }

  const installed = known
    .filter((each) => available(each))
    .map((each) => each.name)
  return installed.length > 0
    ? `${name} isn't installed. Installed here: ${installed.join(', ')}.`
    : `${name} isn't installed. ${recorderInstallHint(appName, platform)}`
}

/**
Turns raw signed 16-bit little-endian audio, as it arrives in chunks of any
size, into float samples mixed down to one channel. A chunk can end partway
through a sample or a frame; the rest is kept for the next one.
*/
export class Pcm16Reader {
  private carry = new Uint8Array(0)

  constructor(readonly channels = 1) {
    if (!Number.isSafeInteger(channels) || channels < 1) {
      throw new RangeError('channels must be a whole number from 1')
    }
  }

  /**
  The whole frames in `chunk` (and what was left from the last one), mixed
  to mono, from -1 to 1.
  */
  read(chunk: Uint8Array): Float32Array {
    let bytes = chunk
    if (this.carry.length > 0) {
      bytes = new Uint8Array(this.carry.length + chunk.length)
      bytes.set(this.carry)
      bytes.set(chunk, this.carry.length)
    }

    const frameBytes = 2 * this.channels
    const frames = Math.floor(bytes.length / frameBytes)
    const used = frames * frameBytes
    this.carry = bytes.slice(used)
    const view = new DataView(bytes.buffer, bytes.byteOffset, used)
    const mono = new Float32Array(frames)
    const scale = 1 / (32_768 * this.channels)
    for (let frame = 0; frame < frames; frame++) {
      let sum = 0
      for (let channel = 0; channel < this.channels; channel++) {
        sum += view.getInt16((frame * this.channels + channel) * 2, true)
      }

      mono[frame] = sum * scale
    }

    return mono
  }
}

/**
The loudest sample in `samples`, from 0 to 1.
*/
export const peakLevel = (samples: Float32Array): number => {
  let peak = 0
  // eslint-disable-next-line unicorn/no-for-loop, @typescript-eslint/prefer-for-of -- the fast loop for audio
  for (let index = 0; index < samples.length; index++) {
    const value = Math.abs(samples[index]!)
    if (value > peak) {
      peak = value
    }
  }

  return Math.min(1, peak)
}

/**
A level from 0 to 1 in decibels below full scale, no lower than `floor`.
*/
export const decibels = (level: number, floor = -90): number =>
  level <= 0 ? floor : Math.max(floor, 20 * Math.log10(level))

/**
How long a recorder must keep running to count as started, in ms: one with
no input device usually quits straight away.
*/
export const RECORD_SETTLE_MS = 400

/**
The longest recording, in seconds, unless an app asks for another.
*/
export const MAX_RECORD_SECONDS = 600

/**
How long a recorder may take to write out what it holds after it is asked
to stop, in ms, before it is made to.
*/
export const STOP_WAIT_MS = 1500

/**
Why recording ended: asked to, it filled `maxSeconds`, or the recorder
quit (with its reason).
*/
export type RecordingEnd =
  { kind: 'stopped' } | { kind: 'full' } | { kind: 'failed'; reason: string }

/**
The running process, as far as recording needs. Tests stand in a fake.
*/
export type RecorderProcess = Pick<
  ChildProcess,
  'stdout' | 'stderr' | 'kill' | 'once'
>

export type SpawnRecorder = (
  command: string,
  arguments_: string[]
) => RecorderProcess

const spawnRecorder: SpawnRecorder = (command, arguments_) =>
  spawnProcess(command, arguments_, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

export type RecordOptions = {
  /**
  Names the app in install hints and in PulseAudio's volume controls.
  */
  appName: string
  /**
  Frames per second to record at (default 44,100).
  */
  sampleRate?: number
  /**
  Channels to ask the recorder for (default 1). They are mixed down to one.
  */
  channels?: number
  /**
  Recording stops by itself after this many seconds (default 600).
  */
  maxSeconds?: number
  /**
  The recorders to try, in order. Defaults to `recorders(platform)`.
  */
  recorders?: readonly Recorder[]
  platform?: NodeJS.Platform
  available?: (recorder: Recorder) => boolean
  settleMs?: number
  stopWaitMs?: number
  spawn?: SpawnRecorder
  /**
  The peak level of each block of audio as it arrives, from 0 to 1, and the
  seconds recorded so far, for a meter and a clock.
  */
  onLevel?: (peak: number, seconds: number) => void
  /**
  Each block of audio as it arrives, mono at `sampleRate`: for a `NoteEar`.
  It is only good until this returns.
  */
  onSamples?: (block: Float32Array, sampleRate: number) => void
  /**
  Called once when recording ends without `stop`: it is full, or the
  recorder quit. What was recorded is kept, and `stop` still returns it.
  */
  onEnd?: (end: RecordingEnd) => void
}

/**
A recording under way.
*/
export type Recording = {
  /**
  The recorder in use.
  */
  readonly recorder: string
  readonly sampleRate: number
  /**
  Seconds recorded so far.
  */
  readonly seconds: number
  /**
  The newest block's peak level, from 0 to 1.
  */
  readonly peak: number
  /**
  The loudest level so far, for a "too loud" warning.
  */
  readonly maxPeak: number
  /**
  How it ended, once it has.
  */
  readonly end: RecordingEnd | undefined
  /**
  Stop the recorder, let it write out what it holds, and return the audio,
  mono at `sampleRate`. Safe to call more than once.
  */
  stop(): Promise<Float32Array>
}

export type RecordFailure = { recorder: string; reason: string }

export type StartedRecording = {
  recording: Recording | undefined
  /**
  Why each recorder that was tried didn't start, as "name: reason".
  */
  problems: string[]
  failures: RecordFailure[]
  /**
  Recorders that aren't installed.
  */
  unavailable: string[]
}

/**
Grows to hold the recording, a block at a time, and never past its limit.
Apps use `startRecording`; this is exported for tests.
*/
export class SampleBuffer {
  private data = new Float32Array(44_100)
  length = 0

  /**
  How many frames it has room for now.
  */
  get capacity(): number {
    return this.data.length
  }

  append(block: Float32Array, limit: number): number {
    const take = Math.min(block.length, Math.max(0, limit - this.length))
    if (this.length + take > this.data.length) {
      const grown = new Float32Array(
        Math.min(limit, Math.max(this.length + take, this.data.length * 2))
      )
      grown.set(this.data.subarray(0, this.length))
      this.data = grown
    }

    this.data.set(block.subarray(0, take), this.length)
    this.length += take
    return take
  }

  result(): Float32Array {
    return this.data.slice(0, this.length)
  }
}

type Attempt = {
  started: boolean
  reason?: string
  recording?: Recording
}

const attempt = async (
  recorder: Recorder,
  options: Required<
    Pick<
      RecordOptions,
      'sampleRate' | 'channels' | 'maxSeconds' | 'settleMs' | 'stopWaitMs'
    >
  > &
    Pick<RecordOptions, 'onLevel' | 'onSamples' | 'onEnd'> & {
      spawn: SpawnRecorder
    }
): Promise<Attempt> =>
  new Promise((resolve) => {
    const { sampleRate, channels, maxSeconds, settleMs, stopWaitMs } = options
    let child: RecorderProcess
    try {
      child = options.spawn(
        recorder.command,
        recorder.args(sampleRate, channels)
      )
    } catch (error) {
      resolve({ started: false, reason: (error as Error).message })
      return
    }

    const reader = new Pcm16Reader(channels)
    const buffer = new SampleBuffer()
    const limit = Math.round(maxSeconds * sampleRate)
    let started = false
    let settled = false
    let stopping = false
    let exited = false
    let errorText = ''
    let peak = 0
    let maxPeak = 0
    let end: RecordingEnd | undefined
    let stopped: Promise<Float32Array> | undefined
    const whenDone: Array<() => void> = []
    let stdoutClosed = child.stdout === null
    let drain: ReturnType<typeof setTimeout> | undefined

    const finished = () => exited && stdoutClosed
    const settleDone = () => {
      if (finished()) {
        for (const done of whenDone.splice(0)) {
          done()
        }
      }
    }

    const ended = (how: RecordingEnd) => {
      if (end !== undefined) {
        return
      }

      end = how
      if (!stopping && started) {
        options.onEnd?.(how)
      }
    }

    // It filled up before it had settled, so `onEnd` waited for the start.
    // Call it once the app has the recording.
    const endedEarly = () => {
      const how = end
      if (how !== undefined && !stopping) {
        setImmediate(() => {
          options.onEnd?.(how)
        })
      }
    }

    const halt = () => {
      if (exited) {
        return
      }

      // SIGINT lets SoX, arecord and FFmpeg write out what they hold.
      child.kill('SIGINT')
      const force = setTimeout(() => {
        if (!exited) {
          child.kill('SIGKILL')
        }
      }, stopWaitMs)
      force.unref?.()
    }

    child.stdout?.on('data', (chunk: Uint8Array) => {
      const block = reader.read(chunk)
      if (block.length === 0) {
        return
      }

      peak = peakLevel(block)
      maxPeak = Math.max(maxPeak, peak)
      buffer.append(block, limit)
      options.onLevel?.(peak, buffer.length / sampleRate)
      options.onSamples?.(block, sampleRate)
      if (end !== undefined || buffer.length < limit) {
        return
      }

      ended({ kind: 'full' })
      halt()
    })
    child.stdout?.once('close', () => {
      stdoutClosed = true
      clearTimeout(drain)
      settleDone()
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      // Keep only the end: a recorder can print a lot before it fails.
      errorText = (errorText + chunk).slice(-4000)
    })

    const fail = (reason: string) => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timer)
      resolve({ started: false, reason })
    }

    child.once('error', (error: Error) => {
      exited = true
      stdoutClosed = true
      fail(error.message)
      ended({ kind: 'failed', reason: error.message })
      settleDone()
    })
    child.once('exit', (code: number | undefined) => {
      exited = true
      if (!settled && end?.kind === 'full') {
        // It filled the whole recording before it had settled: a short one.
        settled = true
        started = true
        clearTimeout(timer)
        resolve({ started: true, recording })
        endedEarly()
      } else if (!settled) {
        // Give its last words a moment to arrive.
        setTimeout(() => {
          fail(failureReason(errorText, code))
        }, 100)
      } else if (!stopping) {
        ended({ kind: 'failed', reason: failureReason(errorText, code) })
      }

      if (!stdoutClosed) {
        // A child the recorder started can hold its output open after it
        // exits. Take what has arrived, then stop waiting for the rest.
        drain = setTimeout(() => {
          child.stdout?.destroy()
          stdoutClosed = true
          settleDone()
        }, 250)
      }

      settleDone()
    })

    const recording: Recording = {
      recorder: recorder.name,
      sampleRate,
      get seconds() {
        return buffer.length / sampleRate
      },
      get peak() {
        return peak
      },
      get maxPeak() {
        return maxPeak
      },
      get end() {
        return end
      },
      async stop() {
        stopped ??= new Promise<Float32Array>((resolveStop) => {
          stopping = true
          ended({ kind: 'stopped' })
          whenDone.push(() => {
            resolveStop(buffer.result())
          })
          halt()
          settleDone()
        })
        return stopped
      },
    }

    const timer = setTimeout(() => {
      // Wait one turn so a recorder that has just quit counts as failing.
      setImmediate(() => {
        if (settled || exited) {
          return
        }

        settled = true
        started = true
        resolve({ started: true, recording })
        endedEarly()
      })
    }, settleMs)
  })

/**
Start recording with the first recorder that runs. Every recorder that is
installed is tried in turn until one keeps running for `settleMs`; audio it
sent in that time is kept. `recording` is undefined when none started, and
`problems` says why.
*/
export const startRecording = async ({
  appName,
  sampleRate = 44_100,
  channels = 1,
  maxSeconds = MAX_RECORD_SECONDS,
  platform = process.platform,
  recorders: given,
  available = (recorder: Recorder) => isOnPath(recorder.command),
  settleMs = RECORD_SETTLE_MS,
  stopWaitMs = STOP_WAIT_MS,
  spawn = spawnRecorder,
  onLevel,
  onSamples,
  onEnd,
}: RecordOptions): Promise<StartedRecording> => {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('sampleRate must be above 0')
  }

  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) {
    throw new RangeError('maxSeconds must be above 0')
  }

  const list = given ?? recorders(platform, appName)
  const problems: string[] = []
  const failures: RecordFailure[] = []
  const unavailable: string[] = []
  for (const recorder of list) {
    if (!available(recorder)) {
      unavailable.push(recorder.name)
      continue
    }

    // eslint-disable-next-line no-await-in-loop -- one recorder at a time
    const result = await attempt(recorder, {
      sampleRate,
      channels,
      maxSeconds,
      settleMs,
      stopWaitMs,
      spawn,
      onLevel,
      onSamples,
      onEnd,
    })
    if (result.started) {
      return { recording: result.recording, problems, failures, unavailable }
    }

    const reason = result.reason ?? 'did not start'
    failures.push({ recorder: recorder.name, reason })
    problems.push(`${recorder.name}: ${reason}`)
  }

  return { recording: undefined, problems, failures, unavailable }
}
