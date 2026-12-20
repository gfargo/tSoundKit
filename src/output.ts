import process from 'node:process'
import { FxSend, type FxSendOptions } from './fx-link.js'
import type { SoundState } from './header.js'
import {
  filePlayers,
  installHint,
  isOnPath,
  parseFilePlayer,
  parseStreamPlayer,
  streamPlayers,
  unavailablePlayer,
  type FilePlayer,
  type StreamPlayer,
} from './players.js'
import {
  AudioStream,
  openStream,
  type AudioStreamOptions,
  type Clock,
  type LaunchPlayer,
  type Renderer,
  type Timers,
} from './stream.js'

export type { SoundState } from './header.js'

/**
A player as `openOutput` checks it: its name and the command it runs.
*/
type Named = { readonly name: string; readonly command: string }

/**
Where an app's sound goes once `openOutput` has opened it: a player it
streams to, or, with no player, a stream that writes nowhere but keeps time,
so loops still play and the screen still moves. Either way it is one
`AudioStream`, and with tFx on, the send to tFx plays through it.
*/
export class AppOutput {
  /**
  Called once when every player has stopped and none would start again,
  with a line to show. Sound stays off until the app starts again.
  */
  onProblem?: (message: string) => void
  /**
  Called when sound moves to another player, with a line to show.
  */
  onNotice?: (message: string) => void
  /**
  Called on either: with the new player's name, or with `undefined` when
  sound stopped for good.
  */
  onChange?: (name: string | undefined, message: string) => void
  private gaveUp = false
  /**
  The last player that played, for the header once sound has stopped.
  */
  private lastPlayer: string

  constructor(
    /**
    The stream the renderer plays through. Its clock runs whether or not
    there is a player.
    */
    readonly stream: AudioStream,
    /**
    `stream` while a player plays it, `silent` with none: turned off (as
    `--output none`), none found, or none started.
    */
    readonly kind: 'stream' | 'silent',
    /**
    Why a silent output has no player: `off` when the sound was turned off,
    `noPlayer` when none was found, `failed` when players were tried and
    none started.
    */
    private readonly silence?: 'off' | 'noPlayer' | 'failed',
    /**
    The send to tFx, while the app sends to it. Closed with the output.
    */
    readonly fxSend?: FxSend
  ) {
    this.lastPlayer = stream.name
  }

  /**
  The player the sound goes to, or `off` when there is none: turned off,
  none found, or every player stopped. It is the player's name once it has
  started, also with a launcher that never attaches a sink (as tests'
  launchers may), never the stream's `none` from before.
  */
  get name(): string {
    return this.kind === 'silent' || this.gaveUp ? 'off' : this.stream.name
  }

  /**
  Every player stopped and none would start again, so there is no sound.
  */
  get stopped(): boolean {
    return this.gaveUp
  }

  /**
  The sound was turned off on purpose, as with `--output none`.
  */
  get off(): boolean {
    return this.silence === 'off'
  }

  /**
  How the sound stands, for `soundPart` from `@gfargo/tsoundkit/header`:
  `off` when it was turned off, `noPlayer` when none was found, `failed`
  when none started, `failed` with the player's name when the one playing
  gave up ("sound: sox failed": the name says which player to look at), and
  the player's name while it plays.
  */
  get sound(): SoundState {
    if (this.silence !== undefined) {
      return { [this.silence]: true }
    }

    return this.gaveUp
      ? { player: this.lastPlayer, failed: true }
      : { player: this.stream.name }
  }

  /**
  Seconds between asking for a sound and hearing it.
  */
  get latency(): number {
    return this.stream.latency
  }

  /**
  The renderer's frame being heard now.
  */
  heardFrame(): number {
    return this.stream.heardFrame()
  }

  /**
  The renderer's frame a key pressed now should sound at.
  */
  playFrame(): number {
    return this.stream.playFrame()
  }

  /**
  Seconds on the stream's clock for the frame reaching the player now,
  before the player's own delay: what a latency check measures from.
  */
  sentTime(): number {
    return this.stream.now() - this.stream.renderDelay / this.stream.sampleRate
  }

  /**
  What the player switcher reports: sound moved to `name`, or stopped for
  good (`undefined`).

  @internal
  */
  playerChanged(name: string | undefined, message: string): void {
    if (name === undefined) {
      this.gaveUp = true
    } else {
      this.lastPlayer = name
    }

    this.onChange?.(name, message)
    if (name === undefined) {
      this.onProblem?.(message)
    } else {
      this.onNotice?.(message)
    }
  }

  /**
  Stop the sound, fading out the last few milliseconds, and the send to
  tFx with it.
  */
  close(): void {
    this.stream.close()
    this.fxSend?.close()
  }
}

/**
The send to tFx `openOutput` puts around the renderer.
*/
export type OutputFx = Omit<FxSendOptions, 'sampleRate' | 'channels'> & {
  /**
  What the stream plays, given the send: for sound the player hears but tFx
  shouldn't, such as tDrums's clicks added after the send, or a gate that
  holds the send during a latency check. Default: the send itself.
  */
  wrap?: (send: FxSend) => Renderer
}

/**
The fallback to a player that plays one file per sound, when no stream
player starts. Timing is looser, since each sound starts its own process.
*/
export type OutputFiles<F> = {
  /**
  A custom file player command, as a `--player` option. With it, only that
  command is tried, and the stream players are left out unless `stream` is
  given too.
  */
  command?: string
  /**
  Make the app's file output for the player that was found.
  */
  open: (player: FilePlayer) => F
}

export type OpenOutputOptions<F = never> = {
  /**
  The app's name, for messages and for the name players show it by.
  */
  appName: string
  sampleRate: number
  /**
  1 (mono) or 2 (interleaved stereo). Default 2.
  */
  channels?: number
  /**
  A player by name, as `--output`: only that one is tried. `none` or `off`
  turns the sound off.
  */
  prefer?: string
  /**
  A custom stream command, as `--stream`: only that one is tried. Empty or
  blank is the same as not given, so `--stream ""` clears a `stream` setting.
  */
  stream?: string
  /**
  Seconds of delay to allow for in every player, in place of each one's own,
  as the `latency` setting.
  */
  latency?: number
  /**
  How many times bigger each player's buffer is, as the `playerBuffer`
  setting, passed to `streamPlayers` as `bufferScale`.
  */
  playerBuffer?: number
  platform?: NodeJS.Platform
  /**
  Seconds to keep rendered ahead of the clock. Default the stream's.
  */
  lead?: number
  /**
  The stream's limiter, or `false` when the renderer limits its own output.
  */
  limiter?: AudioStreamOptions['limiter']
  /**
  Send the sound to tFx through an `FxSend` around the renderer, also with
  the sound turned off or no player found. Left out or `false`: no send.
  */
  fx?: OutputFx | false
  /**
  Fall back to a file player when no stream player starts.
  */
  files?: OutputFiles<F>
  /**
  Whether a player is installed. Default: its command is on PATH.
  */
  available?: (player: Named) => boolean
  /**
  Whether a command is installed, for apps that check commands alone.
  Ignored when `available` is given.
  */
  isInstalled?: (command: string) => boolean
  /**
  For tests: how players start, and how long one must run to count as
  started.
  */
  launch?: LaunchPlayer
  settleMs?: number
  clock?: Clock
  timers?: Timers
}

type Opened = {
  /**
  Why players that were tried didn't start, and, when nothing could be
  tried, why: what to install, or why the player asked for can't be used.
  Lines to show while the sound isn't streaming.
  */
  problems: string[]
  /**
  How the sound stands, for `soundPart`. It follows the output, so a player
  that gives up later shows as `failed`.
  */
  readonly sound: SoundState
}

export type OpenedOutput<F = never> =
  | (Opened & {
      readonly kind: 'stream' | 'silent'
      output: AppOutput
    })
  | (Opened & {
      readonly kind: 'file'
      output: F
      /**
      The file player the output was made for.
      */
      player: FilePlayer
    })

/**
Which players `--output` can name: those on `platform` (or this platform),
and the file players too when `files` is set. A platform alone may be given
in place of the object.
*/
export type OutputNamesOptions =
  NodeJS.Platform | { platform?: NodeJS.Platform; files?: boolean }

/**
The names `--output` takes: each stream player on the platform, the file
players too when the app falls back to them, and `none`.
*/
export const outputNames = (options: OutputNamesOptions = {}): string[] => {
  const { platform = process.platform, files = false } =
    typeof options === 'string' ? { platform: options } : options
  return [
    ...new Set([
      ...streamPlayers(platform).map((player) => player.name),
      ...(files ? filePlayers(platform).map((player) => player.name) : []),
      'none',
    ]),
  ]
}

/**
Why an output name can't be used, worded to follow its name, as a setting
check wants: `must be one of: pacat, aplay, sox, ffplay, none`. Nothing when
it is one of `outputNames`, `off`, or not set.
*/
export const outputNameReason = (
  name: string | undefined,
  options: OutputNamesOptions = {}
): string | undefined => {
  const names = outputNames(options)
  return name === undefined || name === 'off' || names.includes(name)
    ? undefined
    : `must be one of: ${names.join(', ')}`
}

/**
Checks the `--output` flag: why it can't be used, or nothing.
*/
export const outputNameProblem = (
  name: string | undefined,
  options: OutputNamesOptions = {}
): string | undefined => {
  const reason = outputNameReason(name, options)
  return reason === undefined ? undefined : `--output ${reason}`
}

const blankToUndefined = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value

/**
How an app's stream is timed and fed, from the options it opens its sound
with.
*/
const timingOf = (
  options: OpenOutputOptions<unknown>
): Omit<AudioStreamOptions, 'renderer' | 'name'> => ({
  sampleRate: options.sampleRate,
  channels: options.channels ?? 2,
  ...(options.lead !== undefined && { lead: options.lead }),
  ...(options.limiter !== undefined && { limiter: options.limiter }),
  ...(options.clock !== undefined && { clock: options.clock }),
  ...(options.timers !== undefined && { timers: options.timers }),
})

/**
The stream players worth trying: a player picked with --output, --stream or
--player is the only one tried, and none are with a file player picked.
*/
const playersToTry = ({
  custom,
  fileCommand,
  known,
  prefer,
}: {
  custom: StreamPlayer | undefined
  fileCommand: string | undefined
  known: readonly StreamPlayer[]
  prefer: string | undefined
}): StreamPlayer[] => {
  if (custom) {
    return [custom]
  }

  return fileCommand === undefined
    ? known.filter((player) => prefer === undefined || player.name === prefer)
    : []
}

/**
Why nothing could be played, said as what to do: the player asked for is
named when it can't be used, or else what to install.
*/
const whatToInstall = ({
  prefer,
  appName,
  platform,
  players,
  available,
}: {
  prefer: string | undefined
  appName: string
  platform: NodeJS.Platform | undefined
  players: Parameters<typeof unavailablePlayer>[1]['players']
  available: (player: Named) => boolean
}): string => {
  const named =
    prefer === undefined
      ? undefined
      : unavailablePlayer(prefer, { appName, players, available, platform })
  return named ?? installHint(appName, platform)
}

const availableFor = (
  options: Pick<OpenOutputOptions, 'available' | 'isInstalled'>
): ((player: Named) => boolean) => {
  const { available, isInstalled } = options
  if (available !== undefined) {
    return available
  }

  return isInstalled === undefined
    ? (player) => isOnPath(player.command)
    : (player) => isInstalled(player.command)
}

/**
What the stream plays: the renderer, or the send to tFx around it.
*/
const sending = (
  renderer: Renderer,
  { fx, sampleRate, channels = 2 }: OpenOutputOptions<unknown>
): { send: FxSend | undefined; played: Renderer } => {
  if (fx === undefined || fx === false) {
    return { send: undefined, played: renderer }
  }

  const { wrap, ...sendOptions } = fx
  const send = new FxSend(renderer, { ...sendOptions, sampleRate, channels })
  return { send, played: wrap?.(send) ?? send }
}

/**
The first file player that is installed: the `files.command` alone, or,
without a `stream` command, those on the platform, only the one `prefer`
names if it names one. A command that can't be found is added to
`problems`.
*/
const findFilePlayer = (
  {
    prefer,
    platform,
    streamCommand,
    fileCommand,
  }: {
    prefer: string | undefined
    platform: NodeJS.Platform | undefined
    streamCommand: string | undefined
    fileCommand: string | undefined
  },
  available: (player: Named) => boolean,
  problems: string[]
): FilePlayer | undefined => {
  const custom =
    fileCommand === undefined ? undefined : parseFilePlayer(fileCommand)
  const candidates: FilePlayer[] = custom
    ? [custom]
    : streamCommand === undefined
      ? filePlayers(platform).filter(
          (player) => prefer === undefined || player.name === prefer
        )
      : []
  const found = candidates.find((candidate) => available(candidate))
  if (custom && !found) {
    problems.push(`Couldn't find ${custom.command}`)
  }

  return found
}

/**
Open an app's sound: the first stream player that is installed and starts,
then, with `files`, the first file player that is installed, else a silent
output that keeps time. `prefer` and `stream` narrow the players to the one
asked for; `prefer: 'none'` turns the sound off. A player that stops later
hands the sound to the next, and with `fx` the sound also goes to tFx.

`sound` says how it stands, the same way in every app, for `soundPart`.
*/
export const openOutput = async <F = never>(
  renderer: Renderer,
  options: OpenOutputOptions<F>
): Promise<OpenedOutput<F>> => {
  const { appName, prefer, platform, files } = options
  const streamCommand = blankToUndefined(options.stream)
  const fileCommand = blankToUndefined(files?.command)
  const available = availableFor(options)
  const { send, played } = sending(renderer, options)
  const timing = timingOf(options)

  const opening = (
    stream: AudioStream,
    silence?: 'off' | 'noPlayer' | 'failed'
  ): AppOutput => {
    if (send) {
      send.heardFrame = () => stream.heardFrame()
    }

    return new AppOutput(
      stream,
      silence === undefined ? 'stream' : 'silent',
      silence,
      send
    )
  }

  const silent = (silence: 'off' | 'noPlayer' | 'failed') =>
    opening(
      new AudioStream({
        ...timing,
        renderer: played,
        name: 'off',
        sink: undefined,
        sinkLatency: 0,
      }),
      silence
    )

  const asOpened = (
    output: AppOutput,
    problems: string[]
  ): OpenedOutput<F> => ({
    kind: output.kind,
    output,
    problems,
    get sound() {
      return output.sound
    },
  })

  if (prefer === 'none' || prefer === 'off') {
    return asOpened(silent('off'), [])
  }

  const known = streamPlayers(platform, appName, {
    bufferScale: options.playerBuffer,
    isInstalled: (command) => available({ name: command, command }),
  })
  const custom =
    streamCommand === undefined ? undefined : parseStreamPlayer(streamCommand)
  const players = playersToTry({ custom, fileCommand, known, prefer })
  let output: AppOutput | undefined
  const opened = await openStream({
    ...timing,
    appName,
    renderer: played,
    players,
    platform,
    available,
    playerLatency: options.latency,
    ...(options.launch !== undefined && { launch: options.launch }),
    ...(options.settleMs !== undefined && { settleMs: options.settleMs }),
    onChange(name, message) {
      output?.playerChanged(name, message)
    },
  })
  // Said the same way in every app: "sox didn't start: no audio device".
  const problems = opened.failures.map(
    ({ player, reason }) => `${player} didn't start: ${reason}`
  )
  if (opened.stream) {
    output = opening(opened.stream)
    return asOpened(output, problems)
  }

  const tried = opened.failures.length > 0
  if (custom && !tried) {
    problems.push(`Couldn't find ${custom.command}`)
  }

  const player =
    files === undefined
      ? undefined
      : findFilePlayer(
          { prefer, platform, streamCommand, fileCommand },
          available,
          problems
        )
  if (files !== undefined && player !== undefined) {
    // A file player plays each sound on its own, so nothing goes to tFx.
    send?.close()
    if (!tried) {
      problems.push(
        `Sounds start late through ${player.name}. ${installHint(`${appName} with sounds on time`, platform)}`
      )
    }

    return {
      kind: 'file',
      output: files.open(player),
      player,
      problems,
      sound: { player: player.name, looseTiming: true },
    }
  }

  // Nothing could be tried: say what to install, or why the player asked
  // for can't be used.
  if (!tried && problems.length === 0) {
    problems.push(
      whatToInstall({
        prefer,
        appName,
        platform,
        players: [
          ...known,
          ...(files === undefined ? [] : filePlayers(platform)),
        ],
        available,
      })
    )
  }

  return asOpened(silent(tried ? 'failed' : 'noPlayer'), problems)
}
