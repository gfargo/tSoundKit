import { spawn as spawnProcess, type ChildProcess } from 'node:child_process'
import process from 'node:process'
import { LevelFilter, outputLevel, type OutputLevel } from './output-level.js'
import { Limiter, type LimiterOptions } from './dsp.js'
import { GapWatch } from './gap-watch.js'
import {
  isOnPath,
  streamPlayers,
  type PlayerProgress,
  type StreamPlayer,
} from './players.js'
import { Pcm16Encoder } from './wav.js'

/**
Seconds on a steady clock.
*/
export type Clock = () => number

export type Timers = {
  set: (callback: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
  repeat: (callback: () => void, ms: number) => unknown
  clearRepeat: (handle: unknown) => void
}

export const realClock: Clock = () => performance.now() / 1000

export const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout)
  },
  repeat: (callback, ms) => setInterval(callback, ms),
  clearRepeat(handle) {
    clearInterval(handle as NodeJS.Timeout)
  },
}

/**
What a stream plays: an app's mixer or engine. Each call to `render` returns
the next `frames` frames of interleaved float audio and moves `frame` on by
that much.
*/
export type Renderer = {
  /**
  The next frame `render` will return.
  */
  readonly frame: number
  /**
  Frames between mixing a frame and it coming out of `render`, such as a
  limiter's look-ahead inside the renderer.
  */
  readonly latency?: number
  render(frames: number): Float32Array
}

/**
Something that takes raw 16-bit audio: normally a player's standard input.
*/
export type Sink = {
  /**
  Returns false once the sink is full; `onDrain` calls back when it has room
  again.
  */
  write(chunk: Uint8Array): boolean
  onDrain(callback: () => void): void
  /**
  Stop the player now, dropping what it still holds.
  */
  close(): void
  /**
  End the stream but let the player play what it holds, so a fade written
  last is heard. Sinks without it are closed instead.
  */
  finish?(): void
}

/**
How long a player may take to play out what it holds once the stream has
closed, in ms, before it is stopped. A player plays out its own buffer, a
tenth of a second or two, and exits. The app's process ends only once the
player has, so one that is slow to let go holds up the quit no longer than
this.
*/
export const FINISH_MS = 500

/**
A sink that writes to a child process's standard input.
*/
export const processSink = (
  child: ChildProcess,
  {
    finishMs = FINISH_MS,
  }: {
    /**
    How long a player may take to play out what it holds after `finish`
    before it is stopped. Default `FINISH_MS`.
    */
    finishMs?: number
  } = {}
): Sink => {
  const stdin = child.stdin!
  stdin.on('error', () => {
    // The player quit; whoever watches its exit reports it.
  })
  return {
    write: (chunk) => !stdin.writable || stdin.write(chunk),
    onDrain(callback) {
      stdin.on('drain', callback)
    },
    close() {
      stdin.end()
      child.kill()
    },
    finish() {
      // Players stop on their own once they've played everything. One that
      // doesn't is stopped a little later.
      stdin.end()
      setTimeout(() => {
        child.kill()
      }, finishMs).unref()
    },
  }
}

/**
How far a player may run ahead of the clock (short of audio) before the
clock jumps forward to match. Reports come every few hundredths of a second,
so this keeps small jitter from moving the clock.
*/
const SYNC_TOLERANCE = 0.02

/**
How much silence a player with a bigger buffer plays before it takes over:
long enough for SoX, which reports every sixth of a second or so.
*/
const WARM_UP_SECONDS = 0.35

/**
How long a player started alongside another may take to get going, in seconds.
*/
const WARM_UP_LIMIT_SECONDS = 6

/**
How many players are started alongside one that is stuck as it opens before it
is given up on.
*/
const STARTS_ALONGSIDE = 2

/**
How much audio may wait in front of a player beyond the lead before the
clock pulls back to drain it.
*/
const BACKLOG_TOLERANCE = 0.06

/**
How much audio, besides the lead and the block the player reads at once
(`StreamPlayer.readBlock`), to keep waiting for a player past what it says
it has read. A player reports between blocks, every tenth of a second or so,
so by the time a report comes it may have read more. With less, SoX's sound
broke up on a busy machine.
*/
export const READ_HEADROOM = 0.09

/**
How far ahead of the second a player is playing to write, when the player
reports that rather than how much it has read: enough for its sound device
and the next chunk it decodes, so it never runs dry.
*/
export const PLAY_HEADROOM = 0.12

/**
How long a player that has been playing may take no audio, and report no
progress, before it counts as stuck, in seconds.
*/
export const STUCK_SECONDS = 1.5

/**
How long a new player may take to start reading, in seconds. Opening a sound
device can take a second or more (on macOS especially), and a player ended
for that starts slowly again, so it is given far longer than one that stalls
later.
*/
export const STARTUP_SECONDS = 8

/**
Seconds over which the sound fades out when the stream closes, so quitting
while something rings stops without a click.
*/
export const CLOSE_FADE_SECONDS = 0.012

/**
Seconds over which the sound fades in on a player that takes over from one
that stopped, so it doesn't start mid-waveform with a click.
*/
export const SWITCH_FADE_SECONDS = 0.01

/**
The longest stretch rendered at once. After a longer stall (a suspended
process, say) the stream skips ahead instead of sending a backlog that would
play late.
*/
const MAX_CATCH_UP_SECONDS = 0.25

/**
How often the stream renders, in ms.
*/
const PUMP_MS = 5

export type AudioStreamOptions = {
  renderer: Renderer
  sampleRate: number
  /**
  Interleaved channels the renderer returns. Default 2.
  */
  channels?: number
  /**
  The player's name, for messages.
  */
  name: string
  /**
  Where the audio goes. Without one the stream keeps time and renders, with
  nowhere to write, until `replacePlayer` gives it one.
  */
  sink?: Sink
  /**
  Seconds of audio to keep rendered ahead of the clock. Default 0.04.
  */
  lead?: number
  /**
  Seconds between the player taking audio and it being heard. Default 0.05.
  */
  sinkLatency?: number
  /**
  A look-ahead limiter on the way out, on by default. Pass false when the
  renderer limits its own output.
  */
  limiter?: Omit<LimiterOptions, 'sampleRate' | 'channels'> | false
  /**
  The volume and tone it plays at. Default `outputLevel`, which a
  controller's fader moves.
  */
  level?: Pick<OutputLevel, 'volume' | 'tone'>
  clock?: Clock
  timers?: Timers
  /**
  How long a new player may take to start reading. Default `STARTUP_SECONDS`.
  */
  startupSeconds?: number
  /**
  How long a player that has been reading may take nothing before it is
  stuck. Default `STUCK_SECONDS`.
  */
  stuckSeconds?: number
  /**
  Seconds the sound fades out over on `close`. Default `CLOSE_FADE_SECONDS`.
  */
  closeFadeSeconds?: number
}

/**
Pulls audio from a renderer a few milliseconds ahead of a clock and streams
it to one long-running player. Sounds are placed on exact frames, so they
stay in time however busy the app is.

The clock follows the player: when the player reports its progress, the
clock moves to match, so audio can't pile up in the pipe and play late. When
the player stops taking audio the stream says so through `onStuck`, and
`replacePlayer` moves the sound to a new one without the renderer or the
clock noticing.
*/
export class AudioStream {
  /**
  Called once when the player has stopped taking audio: for
  `startupSeconds` after it started, or for `stuckSeconds` once it has been
  reading.
  */
  onStuck: (() => void) | undefined
  /**
  Called when the player keeps running out of sound, as on a busy machine:
  each time there have been too many gaps, until another player takes over.
  Only players that report how much they have read can be watched.
  */
  onGaps: (() => void) | undefined
  /**
  Called before each render with the frames about to be rendered, so an
  app can schedule sounds that fall inside them.
  */
  onBlock: ((from: number, to: number) => void) | undefined
  /**
  Called once when the stream closes.
  */
  onClose: (() => void) | undefined
  /**
  How long the current player may take to start reading, in seconds, when
  that isn't `startupSeconds`.
  */
  playerStartupSeconds: number | undefined
  readonly sampleRate: number
  readonly channels: number
  private playerName: string
  private sink: Sink | undefined
  private readonly renderer: Renderer
  private readonly limiter: Limiter | undefined
  private readonly level: LevelFilter
  private readonly encoder = new Pcm16Encoder()
  private readonly lead: number
  private sinkLatency: number
  /**
  Seconds of input the current player reads in one go.
  */
  private readBlock = 0
  private readonly clock: Clock
  private readonly timers: Timers
  private readonly startupSeconds: number
  private readonly stuckSeconds: number
  private readonly closeFadeSeconds: number
  /**
  The clock reading at which the renderer's frame 0 is due.
  */
  private startedAt: number
  /**
  The renderer frame the current player started at: players count what they
  have read from their own start.
  */
  private firstFrame: number
  private blocked = false
  /**
  When the sink last filled up, while it stays full.
  */
  private blockedSince: number | undefined
  private stuckReported = false
  /**
  Whether the current player has shown that it reads: it drained, or
  reported progress.
  */
  private playerReading = false
  private lastProgressAt: number | undefined
  private playerStartedAt: number
  private closed = false
  /**
  Whether sound has gone to a player before, so the next one fades in.
  */
  private hadPlayer: boolean
  /**
  Frames of the fade in still to go on the current player, and its length.
  */
  private fadeInLeft = 0
  private fadeInFrames = 0
  private readonly gaps = new GapWatch()
  private readonly interval: unknown

  constructor(options: AudioStreamOptions) {
    this.renderer = options.renderer
    this.sampleRate = options.sampleRate
    this.channels = options.channels ?? 2
    this.playerName = options.name
    this.sink = options.sink
    this.lead = options.lead ?? 0.04
    this.sinkLatency = options.sinkLatency ?? 0.05
    this.clock = options.clock ?? realClock
    this.timers = options.timers ?? realTimers
    this.startupSeconds = options.startupSeconds ?? STARTUP_SECONDS
    this.stuckSeconds = options.stuckSeconds ?? STUCK_SECONDS
    this.closeFadeSeconds = options.closeFadeSeconds ?? CLOSE_FADE_SECONDS
    this.limiter =
      options.limiter === false
        ? undefined
        : new Limiter({
            ...options.limiter,
            sampleRate: this.sampleRate,
            channels: this.channels,
          })
    this.level = new LevelFilter(
      options.level ?? outputLevel,
      this.sampleRate,
      this.channels
    )
    this.hadPlayer = options.sink !== undefined
    this.playerStartedAt = this.clock()
    this.startedAt = this.clock() - this.renderer.frame / this.sampleRate
    this.firstFrame = this.renderer.frame
    this.listenForDrain(this.sink)
    this.pump()
    this.interval = this.timers.repeat(() => {
      this.pump()
    }, PUMP_MS)
  }

  /**
  The player sound goes to now.
  */
  get name(): string {
    return this.playerName
  }

  get isClosed(): boolean {
    return this.closed
  }

  /**
  Whether a player is taking the audio.
  */
  get hasPlayer(): boolean {
    return this.sink !== undefined
  }

  /**
  Whether the current player has started reading.
  */
  get playerHasRead(): boolean {
    return this.playerReading
  }

  /**
  Frames between the renderer mixing a frame and the player getting it: the
  renderer's own delay and the stream's limiter.
  */
  get renderDelay(): number {
    return (this.renderer.latency ?? 0) + (this.limiter?.latency ?? 0)
  }

  /**
  Seconds between asking for a sound now and hearing it.
  */
  get latency(): number {
    return this.lead + this.heardDelay
  }

  /**
  Seconds from the time a sound is scheduled for to hearing it, for a sound
  scheduled at least one lead ahead: the renderer's delay, the limiter and
  the player's own delay. Less than `latency` by the lead, which only a
  sound asked for now waits.
  */
  get heardDelay(): number {
    return this.renderDelay / this.sampleRate + this.sinkLatency
  }

  /**
  When a sound asked for at `time` seconds on the stream's clock is heard,
  on the same clock. Anything sooner than one lead from now plays one lead
  from now, as `frameAt` places it.
  */
  heardAt(time: number): number {
    return Math.max(time, this.now() + this.lead) + this.heardDelay
  }

  /**
  Seconds on the stream's clock: the renderer frame due now, in seconds.
  */
  now(): number {
    return this.clock() - this.startedAt
  }

  /**
  The renderer frame for a sound at `time` seconds. A sound asked for now,
  or anything sooner than the lead, lands one lead from now: the next frame
  still to be rendered could be anywhere from no time to a whole pump
  interval away, depending on when the request came in, which made playing
  by hand uneven.
  */
  frameAt(time: number): number {
    const due = Math.max(time, this.now() + this.lead)
    return Math.max(this.renderer.frame, Math.round(due * this.sampleRate))
  }

  /**
  The renderer frame for a sound played by hand now.
  */
  playFrame(): number {
    return this.frameAt(this.now())
  }

  /**
  The renderer frame being heard now, for placing what the player heard.
  */
  heardFrame(): number {
    return Math.max(
      0,
      Math.round(
        (this.now() - this.sinkLatency) * this.sampleRate - this.renderDelay
      )
    )
  }

  /**
  The lowest gain the stream's limiter used since the last call, 1 when it
  did nothing or there's no limiter. For a meter.
  */
  takeReduction(): number {
    return this.limiter?.takeReduction() ?? 1
  }

  /**
  Whether `sink` is the one sound goes to now, so a player that has been
  replaced can't move the clock with its last progress reports.
  */
  usesSink(sink: Sink): boolean {
    return this.sink === sink
  }

  /**
  Send the sound to another player from now on, or to none (keep time with
  nowhere to write). The renderer and the clock carry on, so everything
  scheduled stays in time; the new player counts its progress from the frame
  it starts at. `readBlock` is how many seconds of input it reads in one go,
  if it reports how much it has read, and `primed` how many seconds of
  silence it was given before.
  */
  replacePlayer(
    sink: Sink | undefined,
    name: string,
    sinkLatency = this.sinkLatency,
    readBlock = 0,
    primed = 0
  ): void {
    if (this.closed) {
      sink?.close()
      return
    }

    this.sink = sink
    this.playerName = name
    this.sinkLatency = sinkLatency
    this.readBlock = Math.max(0, readBlock)
    this.blocked = false
    this.blockedSince = undefined
    this.stuckReported = false
    this.playerReading = false
    this.lastProgressAt = undefined
    this.gaps.reset()
    this.playerStartedAt = this.clock()
    this.firstFrame = this.renderer.frame - Math.round(primed * this.sampleRate)
    this.listenForDrain(sink)
    this.fadeInLeft = 0
    if (!sink) {
      return
    }

    if (this.hadPlayer) {
      // Whatever was ringing carries on into the new player: bring it in
      // over a few milliseconds instead of starting mid-waveform.
      this.fadeInFrames = Math.max(
        1,
        Math.round(SWITCH_FADE_SECONDS * this.sampleRate)
      )
      this.fadeInLeft = this.fadeInFrames
    }

    this.hadPlayer = true
    // The new player starts with nothing: give it a whole lead of audio to
    // open with.
    this.realign(0)
    this.pump()
  }

  /**
  Line the clock up with how far the player has really got. The clock
  otherwise runs on wall time alone, so audio written before the player
  starts reading, or while it falls behind, waits in the pipe for good and
  every sound plays that much late.
  */
  syncToPlayer(progress: PlayerProgress): void {
    if (!this.sink) {
      return
    }

    this.playerReading = true
    this.lastProgressAt = this.clock()
    if (
      'readSeconds' in progress &&
      this.gaps.report(progress.readSeconds, this.lastProgressAt)
    ) {
      this.onGaps?.()
    }

    const start = this.firstFrame / this.sampleRate
    const playerSeconds =
      'readSeconds' in progress
        ? // The player waits for a whole block before it plays any of it,
          // and its sound device runs dry while it waits: keep the next block
          // there already.
          start + progress.readSeconds + READ_HEADROOM + this.readBlock
        : 'playingSeconds' in progress
          ? start + progress.playingSeconds + PLAY_HEADROOM
          : (this.renderer.frame - progress.queuedBytes / (this.channels * 2)) /
            this.sampleRate
    const drift = playerSeconds - this.now()
    // Catch up at once when the player is short of audio, but pull back only
    // from a real pile-up: nudging back on every report starves the player in
    // between and the sound breaks up.
    if (drift > SYNC_TOLERANCE || drift < -BACKLOG_TOLERANCE) {
      this.startedAt = this.clock() - playerSeconds
    }
  }

  /**
  Render audio up to the lead past the clock and hand it to the player. Runs
  on a timer; call it directly to render at once.
  */
  pump(): void {
    if (this.closed) {
      return
    }

    if (this.blocked) {
      this.checkStuck()
      return
    }

    const wanted = Math.floor((this.now() + this.lead) * this.sampleRate)
    let frames = wanted - this.renderer.frame
    if (frames <= 0) {
      return
    }

    if (frames > Math.round(this.sampleRate * MAX_CATCH_UP_SECONDS)) {
      this.realign(0)
      frames = Math.round(this.lead * this.sampleRate)
    }

    const from = this.renderer.frame
    this.onBlock?.(from, from + frames)
    // Limited even with no player, so a new one picks up a current limiter.
    const audio = this.limit(this.renderer.render(frames))
    if (this.sink && this.fadeInLeft > 0) {
      this.fadeIn(audio)
    }

    if (!this.sink || this.sink.write(this.encoder.encode(audio))) {
      return
    }

    this.blocked = true
    this.blockedSince = this.clock()
  }

  /**
  Stop streaming. The last few milliseconds fade to silence and the player
  plays out what it holds, so quitting doesn't click.
  */
  close(): void {
    if (this.closed) {
      return
    }

    this.closed = true
    this.timers.clearRepeat(this.interval)
    const { sink } = this
    this.sink = undefined
    if (sink) {
      if (this.blocked || !sink.finish) {
        sink.close()
      } else {
        sink.write(this.encoder.encode(this.fadeOut()))
        sink.finish()
      }
    }

    this.onClose?.()
  }

  private fadeOut(): Float32Array {
    const frames = Math.max(
      1,
      Math.round(this.closeFadeSeconds * this.sampleRate)
    )
    const audio = this.limit(this.renderer.render(frames))
    const { channels } = this
    for (let frame = 0; frame < frames; frame++) {
      const gain = 0.5 + 0.5 * Math.cos((Math.PI * (frame + 1)) / frames)
      for (let channel = 0; channel < channels; channel++) {
        const index = frame * channels + channel
        audio[index] = audio[index]! * gain
      }
    }

    return audio
  }

  private fadeIn(audio: Float32Array): void {
    const { channels } = this
    const frames = Math.min(audio.length / channels, this.fadeInLeft)
    const done = this.fadeInFrames - this.fadeInLeft
    for (let frame = 0; frame < frames; frame++) {
      const gain =
        0.5 - 0.5 * Math.cos((Math.PI * (done + frame)) / this.fadeInFrames)
      for (let channel = 0; channel < channels; channel++) {
        const index = frame * channels + channel
        audio[index] = audio[index]! * gain
      }
    }

    this.fadeInLeft -= frames
  }

  private limit(audio: Float32Array): Float32Array {
    const leveled = this.level.process(audio)
    return this.limiter ? this.limiter.process(leveled) : leveled
  }

  private listenForDrain(sink: Sink | undefined): void {
    sink?.onDrain(() => {
      if (sink !== this.sink) {
        // A player that has been replaced.
        return
      }

      this.blocked = false
      this.blockedSince = undefined
      this.playerReading = true
      // The player fell behind: line the clock back up with what it has.
      this.realign()
    })
  }

  private checkStuck(): void {
    if (this.stuckReported || this.blockedSince === undefined) {
      return
    }

    // A player still opening its sound device reads nothing yet: give it
    // time. One that has been playing is stuck once it takes nothing and
    // reports nothing for a while.
    const waiting = this.playerReading
      ? this.clock() -
        Math.max(this.blockedSince, this.lastProgressAt ?? -Infinity)
      : this.clock() - this.playerStartedAt
    if (
      waiting <
      (this.playerReading
        ? this.stuckSeconds
        : (this.playerStartupSeconds ?? this.startupSeconds))
    ) {
      return
    }

    this.stuckReported = true
    this.onStuck?.()
  }

  /**
  Move the clock so that the renderer is `ahead` seconds ahead of it.
  */
  private realign(ahead = this.lead): void {
    this.startedAt =
      this.clock() - this.renderer.frame / this.sampleRate + ahead
  }
}

/**
A running player, as far as supervising it needs.
*/
export type PlayerProcess = {
  /* eslint-disable @typescript-eslint/no-restricted-types -- Node's child process gives null for a missing code or signal */
  once(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void
  ): unknown
  /* eslint-enable @typescript-eslint/no-restricted-types */
  kill(signal?: NodeJS.Signals): unknown
  /**
  The last line the player printed that wasn't progress: often why it
  stopped.
  */
  lastWord?: () => string
}

export type LaunchCallbacks = {
  sampleRate: number
  channels: number
  /**
  Called at once with the new player's input, before it has settled, so it
  has audio to open its sound device with.
  */
  attach: (sink: Sink) => void
  onProgress: (progress: PlayerProgress) => void
}

/**
Start a player, or return why it couldn't start.
*/
export type LaunchPlayer = (
  player: StreamPlayer,
  callbacks: LaunchCallbacks
) => Promise<PlayerProcess | string>

/**
How long a new player must keep running to count as started, in ms, from
the moment its process has spawned: one with no sound device usually quits
straight away, but on a busy machine "straight away" can take a while
(loading its libraries, asking for the device), so this leaves room.
*/
export const SETTLE_MS = 500

/**
A terminal escape code, such as ffplay's "clear the line".
*/
// eslint-disable-next-line no-control-regex, regexp/no-control-character -- the escape is what it finds
const ESCAPE_CODE = /\u{1B}\[[\d;]*[A-Za-z]/gv

/**
A line of a player's output without escape codes or spaces around it.
*/
const plainLine = (line: string): string =>
  line.replaceAll(ESCAPE_CODE, '').trim()

/**
Whether a line of a player's error output says nothing about why it
stopped: SoX's closing "Done.", the file details SoX prints first, progress
lines, and escape codes alone.
*/
export const isPlayerNoise = (line: string): boolean => {
  const text = plainLine(line)
  return (
    text === '' ||
    text === 'Done.' ||
    // SoX's -S progress, and ffplay's -stats.
    /^In:\S*\s+[\d.:]+/v.test(text) ||
    /^(?:nan|-?\d+\.\d+)\s+(?:M-A|A-V|M-V|:)/v.test(text) ||
    // SoX's details of its input: "-: (raw)", "File Size: 0", ...
    /^\S+: \(\w+\)$/v.test(text) ||
    /^(?:File Size|Bit Rate|Encoding|Channels|Samplerate|Replaygain|Duration|Comments?):/v.test(
      text
    )
  )
}

/**
The reason a player gave for quitting. The last line naming a failure is the
useful one: ALSA, for one, prints configuration noise first. Lines that say
nothing (`isPlayerNoise`, such as SoX's "Done.") are passed over. With no
useful line, `quietExit` says what quitting at once most likely means for
this player, such as `no audio device?`; without it, the exit code does.
*/
export const failureReason = (
  stderr: string,
  code: unknown,
  quietExit?: string
): string => {
  const lines = stderr
    .trim()
    .split(/[\n\r]/v)
    .map((line) => plainLine(line))
    .filter((line) => !isPlayerNoise(line))
  const reason =
    lines.findLast((line) =>
      /fail|error|cannot|can't|could ?n(?:o|')t|unable|not available|no such|denied|sorry/iv.test(
        line
      )
    ) ?? lines.at(-1)
  return reason ?? quietExit ?? `quit with code ${String(code)}`
}

/**
How long to wait for a player's error output to end after it exits, in ms.
*/
const STDERR_WAIT_MS = 250

export type LaunchOptions = {
  /**
  How long the player must keep running to count as started, in ms,
  counted from when its process has spawned (Node's `'spawn'` event), not
  from when it was asked for. Default `SETTLE_MS`.
  */
  settleMs?: number
  /**
  How long a player may take to play out what it holds when the stream
  closes, in ms. Default `FINISH_MS`.
  */
  finishMs?: number
  spawn?: typeof spawnProcess
}

/**
Start a stream player, stream to it at once, and give it a moment to settle.
Resolves to the running process, or to why it didn't start.
*/
export const launchStreamPlayer = async (
  player: StreamPlayer,
  { sampleRate, channels, attach, onProgress }: LaunchCallbacks,
  { settleMs = SETTLE_MS, finishMs, spawn = spawnProcess }: LaunchOptions = {}
): Promise<PlayerProcess | string> =>
  new Promise((resolve) => {
    let child: ChildProcess
    try {
      child = spawn(player.command, player.args(sampleRate, channels), {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolve(`${player.name}: ${String(error)}`)
      return
    }

    let settled = false
    let errorText = ''
    let lastWord = ''
    let partial = ''
    const readLine = (line: string) => {
      const progress = player.progress?.(line)
      if (progress) {
        onProgress(progress)
      } else if (!isPlayerNoise(line)) {
        lastWord = line.trim()
        if (!settled) {
          errorText += line + '\n'
        }
      }
    }

    let stderrDone = child.stderr === null || child.stderr === undefined
    const stderrEnded: Array<() => void> = []
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const lines = (partial + chunk).split(/[\n\r]/v)
      partial = lines.pop() ?? ''
      for (const line of lines) {
        readLine(line)
      }
    })
    child.stderr?.once('close', () => {
      readLine(partial)
      partial = ''
      stderrDone = true
      for (const done of stderrEnded.splice(0)) {
        done()
      }
    })

    if (player.closesItself === true) {
      // However urgent, only ask: it closes the sound device and exits.
      const stop = child.kill.bind(child)
      child.kill = () => stop('SIGTERM')
    }

    const sink = processSink(child, { finishMs })
    const fail = (reason: string) => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timer)
      sink.close()
      resolve(`${player.name}: ${reason}`)
    }

    child.once('error', (error) => {
      fail(error.message)
    })
    let exited = false
    child.once('exit', (code) => {
      exited = true
      // The player's last words can still be on their way when it exits, so
      // wait for its error output to end, but not for long: something it
      // started may hold that open.
      const report = () => {
        clearTimeout(wait)
        fail(failureReason(errorText, code, player.quietExit))
      }

      const wait = setTimeout(report, STDERR_WAIT_MS)
      if (stderrDone) {
        report()
      } else {
        stderrEnded.push(report)
      }
    })

    // Start streaming at once so the player has audio to open with.
    attach(sink)

    let timer: ReturnType<typeof setTimeout> | undefined
    const startSettling = () => {
      if (settled || exited || timer !== undefined) {
        return
      }

      timer = setTimeout(() => {
        // On a busy machine the settle time can run out in the same turn
        // that the player's exit arrives. Wait one turn so a player that has
        // already quit is reported as not starting.
        setImmediate(() => {
          if (settled || exited) {
            return
          }

          settled = true
          resolve(
            Object.assign(child, {
              lastWord: () => lastWord,
            })
          )
        })
      }, settleMs)
    }

    // Count the settle time from when the process has really spawned: under
    // load that alone can take longer than the settle time, and a player
    // counted from before it was running could be taken as started before
    // it had a chance to fail. Node's processes say so with 'spawn'. A
    // stand-in from `spawn` that isn't one (it has no `spawnfile`) starts
    // counting at once.
    if (typeof child.spawnfile === 'string') {
      child.once('spawn', startSettling)
    } else {
      startSettling()
    }
  })

export type PlayerSwitcherOptions = {
  stream: AudioStream
  /**
  Players to move to, in order, if the current one stops.
  */
  candidates: readonly StreamPlayer[]
  /**
  The app's name, for messages.
  */
  appName: string
  /**
  Called when sound moves to another player (`name`), or stops for good
  (`undefined`), with a line to show.
  */
  onChange?: (name: string | undefined, message: string) => void
  launch?: LaunchPlayer
  available?: (player: StreamPlayer) => boolean
  clock?: Clock
  /**
  At most this many switches in `windowSeconds`; after that, sound stops.
  */
  maxSwitches?: number
  windowSeconds?: number
  /**
  The delay to allow for in every player, in seconds, in place of each
  player's own `latency`.
  */
  latency?: number
  /**
  How long a player with a bigger buffer may take to get going before it is
  given up on, in ms. The one before plays on meanwhile. Default
  `WARM_UP_LIMIT_SECONDS`.
  */
  warmUpMs?: number
}

/**
Runs the player a stream writes to, and keeps sound going when it quits or
stops reading by moving the stream to another player: the same one again
first, in case it only hiccuped, then the others. The stream's renderer and
clock carry on through a switch, so nothing else notices.
*/
export class PlayerSwitcher {
  private readonly stream: AudioStream
  private readonly candidates: readonly StreamPlayer[]
  private readonly appName: string
  /**
  Called when sound moves to another player (`name`), or stops for good
  (`undefined`), with a line to show. Set it here to listen after
  `openStream` has started the first player.
  */
  onChange: PlayerSwitcherOptions['onChange']
  private readonly launch: LaunchPlayer
  private readonly available: (player: StreamPlayer) => boolean
  private readonly clock: Clock
  private readonly maxSwitches: number
  private readonly windowSeconds: number
  private readonly latency: number | undefined
  private switches: number[] = []
  private current: StreamPlayer | undefined
  private child: PlayerProcess | undefined
  /**
  The player that was ended for taking no audio, so its exit can say so.
  */
  private stuckChild: PlayerProcess | undefined
  private switching = false
  private makingRoom = false
  private sink: Sink | undefined
  /**
  Whether the player has been told of gaps no bigger buffer can help.
  */
  private saidTooBusy = false
  private stuckStarting = false
  private readonly warmUpMs: number
  /**
  The player playing out what it holds after the stream closed, until it
  exits.
  */
  private finishing: PlayerProcess | undefined
  /**
  The player with a bigger buffer that is getting going.
  */
  private warming: PlayerProcess | undefined
  private readonly killOnExit = () => {
    // One stuck opening its sound device doesn't answer a polite signal, and
    // would outlive the app.
    this.child?.kill(this.stream.playerHasRead ? undefined : 'SIGKILL')
    this.finishing?.kill()
    this.warming?.kill('SIGKILL')
  }

  constructor(options: PlayerSwitcherOptions) {
    this.stream = options.stream
    this.candidates = options.candidates
    this.appName = options.appName
    this.onChange = options.onChange
    this.launch = options.launch ?? launchStreamPlayer
    this.available = options.available ?? ((player) => isOnPath(player.command))
    this.clock = options.clock ?? realClock
    this.maxSwitches = options.maxSwitches ?? 3
    this.windowSeconds = options.windowSeconds ?? 60
    this.latency = options.latency
    this.warmUpMs = options.warmUpMs ?? WARM_UP_LIMIT_SECONDS * 1000
    this.stream.onStuck = () => {
      if (
        !this.stream.playerHasRead &&
        this.current?.startupSeconds !== undefined
      ) {
        void this.startAlongside()
        return
      }

      this.killStuck()
    }

    this.stream.onGaps = () => {
      void this.makeRoom()
    }

    const previousClose = this.stream.onClose
    this.stream.onClose = () => {
      previousClose?.()
      // The stream has asked the player to finish what it holds; it stops
      // on its own. Until it does, the app quitting still stops it, so a
      // player that ignores the end of its input can't outlive the app.
      const finishing = this.child
      this.child = undefined
      if (finishing === undefined) {
        process.off('exit', this.killOnExit)
        return
      }

      this.finishing = finishing
      finishing.once('exit', () => {
        this.finishing = undefined
        process.off('exit', this.killOnExit)
      })
    }

    process.once('exit', this.killOnExit)
  }

  /**
  The player sound goes to, if any.
  */
  get player(): StreamPlayer | undefined {
    return this.current
  }

  /**
  Start `player` and move the stream to it. Resolves to why it didn't start,
  or to nothing once it is playing.
  */
  async start(player: StreamPlayer): Promise<string | undefined> {
    const { stream } = this
    const { readBlock, latency } = this.delays(player)
    stream.playerStartupSeconds = player.startupSeconds
    let sink: Sink | undefined
    const result = await this.launch(player, {
      sampleRate: stream.sampleRate,
      channels: stream.channels,
      attach(attached) {
        sink = attached
        stream.replacePlayer(attached, player.name, latency, readBlock)
      },
      onProgress(progress) {
        if (sink && stream.usesSink(sink)) {
          stream.syncToPlayer(progress)
        }
      },
    })
    if (typeof result === 'string') {
      if (sink && stream.usesSink(sink)) {
        // Keep time with no sound until another player starts.
        stream.replacePlayer(undefined, player.name)
      }

      return result
    }

    if (stream.isClosed) {
      result.kill()
      return `${player.name}: ${this.appName} closed before it started`
    }

    if (sink === undefined) {
      // A launcher that streams some other way, as a test's may, never
      // attached: name the stream after the player all the same.
      stream.replacePlayer(undefined, player.name, latency, readBlock)
    }

    this.play(player, result, sink)
    return undefined
  }

  /**
  The block a player reads at once, and the delay to count for it.
  */
  private delays(player: StreamPlayer): { readBlock: number; latency: number } {
    const { sampleRate, channels } = this.stream
    const readBlock = player.readBlock?.(sampleRate, channels) ?? 0
    return {
      readBlock,
      // The block written ahead for the player waits in front of it too.
      latency:
        this.latency === undefined
          ? player.latency + readBlock
          : this.latency + this.extraLatency(player),
    }
  }

  /**
  The delay a buffer made bigger adds to a delay set for the app.
  */
  private extraLatency(player: StreamPlayer): number {
    const { sampleRate, channels } = this.stream
    const own = this.candidates.find(({ name }) => name === player.name)
    const delay = (each: StreamPlayer) =>
      each.latency + (each.readBlock?.(sampleRate, channels) ?? 0)
    return own === undefined || own === player ? 0 : delay(player) - delay(own)
  }

  /**
  Start a player and give it silence until it has started reading. The stream
  stays with the player it has.
  */
  private async warmUp(player: StreamPlayer): Promise<
    | {
        child: PlayerProcess
        sink: Sink
        primed: number
      }
    | undefined
  > {
    const { stream } = this
    const { readBlock } = this.delays(player)
    // As much as the stream keeps in front of it, and enough before that for
    // it to say how far it has got: it takes over once only the first is left.
    const ahead = READ_HEADROOM + readBlock
    const primed = ahead + WARM_UP_SECONDS
    const frames = Math.ceil(primed * stream.sampleRate)
    const { promise: reading, resolve: read } = Promise.withResolvers<void>()
    let sink: Sink | undefined
    const child = await this.launch(player, {
      sampleRate: stream.sampleRate,
      channels: stream.channels,
      attach(attached) {
        sink = attached
        attached.write(new Uint8Array(frames * stream.channels * 2))
      },
      onProgress(progress) {
        if (sink && stream.usesSink(sink)) {
          stream.syncToPlayer(progress)
        } else if (
          'readSeconds' in progress &&
          progress.readSeconds >= primed - ahead
        ) {
          read()
        }
      },
    })
    if (typeof child === 'string') {
      return undefined
    }

    this.warming = child
    let gone = false
    child.once('exit', () => {
      gone = true
      read()
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = await Promise.race([
      reading.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => {
          resolve(true)
        }, this.warmUpMs)
        timer.unref()
      }),
    ])
    clearTimeout(timer)
    this.warming = undefined
    if (timedOut || gone || sink === undefined || stream.isClosed) {
      child.kill('SIGKILL')
      return undefined
    }

    return { child, sink, primed }
  }

  /**
  Move to the same player with a bigger buffer, since the sound keeps running
  dry. The old one plays on until the new one has started, and then plays out
  what it holds.
  */
  private async makeRoom(): Promise<void> {
    const { current: player, child, sink } = this
    if (player === undefined || child === undefined || this.makingRoom) {
      return
    }

    const roomier = player.roomier?.()
    if (roomier === undefined) {
      if (!this.saidTooBusy) {
        this.saidTooBusy = true
        this.onChange?.(
          player.name,
          'The sound still has gaps: this computer is too busy. Close what is using it'
        )
      }

      return
    }

    this.makingRoom = true
    try {
      const warm = await this.warmUp(roomier)
      if (warm === undefined) {
        // Nothing is lost: the next gaps try again.
        return
      }

      if (this.child !== child) {
        // The old player stopped meanwhile, and another has taken over.
        warm.child.kill()
        return
      }

      this.handOver(roomier, warm)
      if (sink?.finish) {
        sink.finish()
      } else {
        child.kill()
      }

      const later = Math.round(
        (this.extraLatency(roomier) - this.extraLatency(player)) * 1000
      )
      this.onChange?.(
        roomier.name,
        `The sound had gaps, as this computer is busy, so it has a bigger buffer now: notes sound ${later} ms later`
      )
    } finally {
      this.makingRoom = false
    }
  }

  /**
  Start the same player again beside one that hasn't started reading, which
  is stuck for good or only slow, and play through whichever gets going first.
  */
  private async startAlongside(): Promise<void> {
    const { current: player, child, stream } = this
    if (player === undefined || child === undefined) {
      return
    }

    for (let go = 0; go < STARTS_ALONGSIDE; go++) {
      // eslint-disable-next-line no-await-in-loop -- one more at a time
      const warm = await this.warmUp(player)
      if (this.child !== child || stream.playerHasRead) {
        // It got going after all, or it quit and another took over.
        warm?.child.kill('SIGKILL')
        return
      }

      if (warm !== undefined) {
        this.handOver(player, warm)
        child.kill('SIGKILL')
        this.onChange?.(
          player.name,
          `${player.name} got stuck opening the sound device and started again`
        )
        return
      }
    }

    this.stuckStarting = true
    this.killStuck()
  }

  /**
  Stop a player that takes no audio. It may not answer a polite signal
  either. Its exit moves the sound on.
  */
  private killStuck(): void {
    const { child, current } = this
    this.stuckChild = child
    child?.kill('SIGKILL')
    if (child !== undefined && current?.closesItself === true) {
      // It exits once the sound device lets it, which may be never.
      this.lost(child, current, this.whyStopped(child, null, null))
    }
  }

  /**
  Move the stream to a player that has been warmed up.
  */
  private handOver(
    player: StreamPlayer,
    {
      child,
      sink,
      primed,
    }: { child: PlayerProcess; sink: Sink; primed: number }
  ): void {
    const { readBlock, latency } = this.delays(player)
    this.play(player, child, sink)
    this.stream.replacePlayer(sink, player.name, latency, readBlock, primed)
    // It has shown that it reads.
    this.stream.syncToPlayer({
      readSeconds: primed - READ_HEADROOM - readBlock,
    })
  }

  /**
  Take on a player that has started, and watch for its exit.
  */
  private play(
    player: StreamPlayer,
    child: PlayerProcess,
    sink: Sink | undefined
  ): void {
    this.current = player
    this.child = child
    this.sink = sink
    child.once('exit', (code, signal) => {
      this.lost(child, player, this.whyStopped(child, code, signal))
    })
  }

  /**
  Why a player that was playing stopped, as words to follow its name.
  */
  private whyStopped(
    child: PlayerProcess,
    // eslint-disable-next-line @typescript-eslint/no-restricted-types -- as Node gives them
    code: number | null,
    // eslint-disable-next-line @typescript-eslint/no-restricted-types -- as Node gives them
    signal: NodeJS.Signals | null
  ): string {
    if (this.stuckChild === child) {
      this.stuckChild = undefined
      return this.stuckStarting
        ? 'got stuck opening the sound device'
        : 'stopped taking audio'
    }

    const lastWord = child.lastWord?.() ?? ''
    if (lastWord !== '') {
      return `stopped (${lastWord})`
    }

    if (signal !== null) {
      return `stopped (${signal})`
    }

    return code === null ? 'stopped' : `stopped (exit code ${String(code)})`
  }

  private lost(child: PlayerProcess, player: StreamPlayer, why: string): void {
    if (this.child !== child || this.stream.isClosed || this.switching) {
      return
    }

    this.child = undefined
    // Keep time with no sound until another player starts.
    this.stream.replacePlayer(undefined, player.name)
    void this.switchFrom(player, why)
  }

  private async switchFrom(lost: StreamPlayer, why: string): Promise<void> {
    const now = this.clock()
    this.switches = this.switches.filter(
      (time) => now - time < this.windowSeconds
    )
    if (this.switches.length >= this.maxSwitches) {
      this.giveUp(
        `Sound players keep stopping, so sound is off. Restart ${this.appName} to try again.`
      )
      return
    }

    // Try the same player again first, unless it already stopped once in
    // this window: then the others come first.
    const others = this.candidates.filter((player) => player.name !== lost.name)
    const order = (
      this.switches.length === 0 && !this.stuckStarting
        ? [lost, ...others]
        : [...others, lost]
    ).filter((player) => this.available(player))
    this.stuckStarting = false
    this.switches.push(now)
    this.switching = true
    try {
      for (const player of order) {
        if (this.stream.isClosed) {
          return
        }

        // eslint-disable-next-line no-await-in-loop -- one player at a time
        const result = await this.start(player)
        if (result === undefined) {
          this.onChange?.(
            player.name,
            player.name === lost.name
              ? `${lost.name} ${why} and started again`
              : `${lost.name} ${why}, so sound moved to ${player.name}`
          )
          return
        }
      }
    } finally {
      this.switching = false
    }

    if (!this.stream.isClosed) {
      this.giveUp(
        `${lost.name} ${why} and no other player started, so there's no sound`
      )
    }
  }

  private giveUp(message: string): void {
    this.current = undefined
    this.stream.replacePlayer(undefined, 'none')
    this.onChange?.(undefined, message)
  }
}

export type OpenStreamOptions = Omit<AudioStreamOptions, 'name' | 'sink'> & {
  /**
  The app's name, for messages and for the name players show for it.
  */
  appName: string
  /**
  Players to try, in order. Default: the stream players for this platform.
  */
  players?: readonly StreamPlayer[]
  platform?: NodeJS.Platform
  onChange?: PlayerSwitcherOptions['onChange']
  launch?: LaunchPlayer
  available?: (player: StreamPlayer) => boolean
  maxSwitches?: number
  windowSeconds?: number
  /**
  The delay to allow for in every player, in seconds, in place of each
  player's own `latency`, as for a `--latency` option.
  */
  playerLatency?: number
  /**
  How long a player must keep running to count as started, in ms. Ignored
  when `launch` is given.
  */
  settleMs?: number
  /**
  How long a player may take to play out what it holds when the stream
  closes, in ms. Default `FINISH_MS`. Ignored when `launch` is given.
  */
  finishMs?: number
  /**
  How much bigger to make each player's buffer, as for `streamPlayers`.
  Ignored when `players` is given.
  */
  bufferScale?: number
}

/**
A player that was tried and didn't start.
*/
export type StartFailure = {
  player: string
  reason: string
}

export type OpenedStream = {
  /**
  The stream, playing through the first player that started, or undefined
  when none did.
  */
  stream: AudioStream | undefined
  switcher: PlayerSwitcher | undefined
  /**
  Why players that were tried didn't start, as lines to show.
  */
  problems: string[]
  /**
  The same, as the player's name and the reason apart.
  */
  failures: StartFailure[]
  /**
  Players that were left out because they aren't installed.
  */
  unavailable: string[]
}

/**
Start streaming `renderer` through the first player that is installed and
starts, and keep it playing if that player stops later.
*/
export const openStream = async (
  options: OpenStreamOptions
): Promise<OpenedStream> => {
  const {
    appName,
    platform,
    onChange,
    launch: givenLaunch,
    settleMs,
    finishMs,
    bufferScale,
    available = (player: StreamPlayer) => isOnPath(player.command),
    maxSwitches,
    windowSeconds,
    playerLatency,
    players: _players,
    ...streamOptions
  } = options
  const players =
    options.players ?? streamPlayers(platform, appName, { bufferScale })
  const launch: LaunchPlayer | undefined =
    givenLaunch ??
    (settleMs === undefined && finishMs === undefined
      ? undefined
      : async (player, callbacks) =>
          launchStreamPlayer(player, callbacks, { settleMs, finishMs }))
  const problems: string[] = []
  const failures: StartFailure[] = []
  const candidates: StreamPlayer[] = []
  const unavailable: string[] = []
  for (const player of players) {
    if (available(player)) {
      candidates.push(player)
    } else {
      unavailable.push(player.name)
    }
  }

  const none = { stream: undefined, switcher: undefined }
  if (candidates.length === 0) {
    return { ...none, problems, failures, unavailable }
  }

  const stream = new AudioStream({
    ...streamOptions,
    sinkLatency: playerLatency ?? streamOptions.sinkLatency,
    name: 'none',
  })
  const switcher = new PlayerSwitcher({
    stream,
    candidates,
    appName,
    onChange,
    launch,
    available,
    clock: streamOptions.clock,
    maxSwitches,
    windowSeconds,
    latency: playerLatency,
  })
  for (const player of candidates) {
    // eslint-disable-next-line no-await-in-loop -- one player at a time
    const problem = await switcher.start(player)
    if (problem === undefined) {
      return { stream, switcher, problems, failures, unavailable }
    }

    problems.push(problem)
    const prefix = `${player.name}: `
    failures.push({
      player: player.name,
      reason: problem.startsWith(prefix)
        ? problem.slice(prefix.length)
        : problem,
    })
  }

  stream.close()
  return { ...none, problems, failures, unavailable }
}

export { installHint } from './players.js'
