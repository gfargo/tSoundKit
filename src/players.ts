import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/**
A command that plays raw audio (signed 16-bit little-endian, interleaved)
from its standard input for as long as it stays open. One of these lets
the app mix every sound itself, with exact timing.
*/
export type StreamPlayer = {
  name: string
  command: string
  args: (sampleRate: number, channels: number) => string[]
  /**
  Rough seconds between writing audio and hearing it.
  */
  latency: number
  /**
  Read one line of the player's progress output, if it prints any. Players
  that report how far they've got let the app write only a little ahead of
  them, so audio can't pile up in the pipe and play late.
  */
  progress?: (line: string) => PlayerProgress | undefined
  /**
  Seconds of input the player reads in one go, for a player that reports
  how much it has read. It waits on its input until a whole block is there,
  and while it waits its sound device runs dry, so the stream keeps that
  much more written ahead of it. Left out, the player reads what is there.
  */
  readBlock?: (sampleRate: number, channels: number) => number
  /**
  What it most likely means when the player quits at once without a useful
  word, to follow its name: `no audio device?` for SoX, which prints only
  "Done." then. Left out, the reason is its exit code.
  */
  quietExit?: string
  /**
  How long it may take to start reading, in seconds, before another is started
  beside it, for a player known to get stuck there. The first to get going
  plays. Left out, it is ended after the stream's own limit.
  */
  startupSeconds?: number
  /**
  The same player with a buffer twice the size, for a stream to move to when
  the sound keeps running dry. Left out when it has none to set, or it is
  already as big as it goes.
  */
  roomier?: () => StreamPlayer
  /**
  The player closes the sound device whenever it is asked to stop or its input
  ends, and must never be killed outright: on macOS that leaves its stream
  open in the system's sound service, which garbles all sound after a few.
  */
  closesItself?: boolean
}

/**
How far a player has got: the seconds of audio it has read from its input,
how much it is holding in its own queue, or the second of audio it is
playing right now.
*/
export type PlayerProgress =
  { readSeconds: number } | { queuedBytes: number } | { playingSeconds: number }

/**
SoX's `-S` progress line, for instance
`In:0.00% 00:00:01.23 [00:00:00.00] Out:27.1k ...`: the time is how much
input it has read.
*/
export const soxProgress = (line: string): PlayerProgress | undefined => {
  const match =
    /In:\S*\s+(?:(?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d+(?:\.\d+)?)/v.exec(
      line
    )
  if (!match?.groups) {
    return undefined
  }

  const { hours = '0', minutes = '0', seconds = '0' } = match.groups
  return {
    readSeconds: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds),
  }
}

/**
Seconds of input SoX reads in one go with `--buffer size`: `size` samples
per read, and two reads back to back when it converts the rate for the
sound device, as `play` does whenever the device runs at another rate.
With 2048, that is 46 ms of stereo audio at 44.1 kHz and 93 ms at 22,050 Hz.
*/
export const soxReadBlock = (
  size: number,
  sampleRate: number,
  channels: number
): number => (2 * size) / channels / sampleRate

/**
The Mac player's progress line, `played 12.345`: the seconds of its input
that have gone to the sound device.
*/
export const macProgress = (line: string): PlayerProgress | undefined => {
  const { seconds } = /^played (?<seconds>\d+\.\d+)$/v.exec(line)?.groups ?? {}
  return seconds === undefined ? undefined : { readSeconds: Number(seconds) }
}

/**
TSoundKit's own player for macOS, which ships with it.
*/
export const MAC_PLAYER = fileURLToPath(
  new URL('../native/tsoundkit-player', import.meta.url)
)

/**
Set to `off`, this environment variable leaves out the Mac player, so that
tests and screenshots with silent players on PATH stay silent.
*/
export const MAC_PLAYER_VARIABLE = 'TSOUNDKIT_MAC_PLAYER'

/**
How much more the stream keeps written ahead of the Mac player each time its
buffer grows by its own size, in seconds.
*/
const MAC_BLOCK_SECONDS = 0.05

/**
The Mac player. `scale` is how many times its usual buffer to keep.
*/
const macPlayer = (scale: number): StreamPlayer => ({
  name: 'coreaudio',
  command: MAC_PLAYER,
  // Room for all the stream ever keeps ahead, so a busy app or pipe doesn't
  // matter to what is already there.
  args: (rate, channels) => [
    String(rate),
    String(channels),
    String(Math.ceil(rate * 0.2 * (scale + 1))),
  ],
  latency: 0.02,
  progress: macProgress,
  readBlock: () => MAC_BLOCK_SECONDS * (scale - 1),
  quietExit: NO_DEVICE,
  // It reads nothing until the device runs, which takes up to 6 s on a very
  // busy Mac.
  startupSeconds: 10,
  closesItself: true,
  ...(scale * 2 <= MAX_ROOMIER_SCALE && {
    roomier: () => macPlayer(scale * 2),
  }),
})

/**
The `-stats` line of ffplay, for instance
`   1.23 M-A:  0.000 fd=   0 aq=   12KB vq=    0KB sq=    0B f=0/0`. The
first number is the second of audio it is playing. Its queue of decoded
audio isn't in `aq`, so that clock is the only true measure of how far
behind it is. Until playback starts the clock reads `nan`, and `aq` (audio
read but not yet decoded) is all there is to go on.
*/
export const ffplayProgress = (line: string): PlayerProgress | undefined => {
  const { clock } = /^\s*(?<clock>-?\d+\.\d+)\s/v.exec(line)?.groups ?? {}
  if (clock !== undefined) {
    return { playingSeconds: Number(clock) }
  }

  const { kilobytes } = /\baq=\s*(?<kilobytes>\d+)KB/v.exec(line)?.groups ?? {}
  return kilobytes === undefined
    ? undefined
    : { queuedBytes: Number(kilobytes) * 1024 }
}

/**
The arguments that give ffplay's raw-audio input its channel count, from
what its help for that input lists: `-ch_layout` from FFmpeg 5.1 on (and the
only way from 7.0), `-channels` before that, as in Ubuntu 22.04's 4.4.
*/
export const ffplayChannelArguments = (
  help: string,
  channels: number
): string[] => {
  const options = new Set(
    help.split('\n').map((line) => line.trim().split(/\s/v, 1)[0])
  )
  return options.has('-channels') && !options.has('-ch_layout')
    ? ['-channels', String(channels)]
    : ['-ch_layout', channels === 1 ? 'mono' : 'stereo']
}

let ffplayHelp: string | undefined
/**
The help ffplay gives for its raw-audio input, asked for once, when ffplay is
first started. Empty when it can't be read.
*/
const readFfplayHelp = (): string => {
  ffplayHelp ??=
    spawnSync('ffplay', ['-hide_banner', '-h', 'demuxer=s16le'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    }).stdout ?? ''
  return ffplayHelp
}

/**
A command that plays one sound file and exits. The fallback when no stream
player is installed: each hit starts its own process, so timing is looser.
*/
export type FilePlayer = {
  name: string
  command: string
  args: (file: string) => string[]
}

export type StreamPlayersOptions = {
  /**
  How much bigger to make each player's own buffer than its default, from 1
  to 8, so a slow machine can trade a little delay for fewer dropouts. The
  delay each player is counted as having grows with it. ffplay has no buffer
  to set and stays as it is.
  */
  bufferScale?: number
  /**
  Whether a command is installed, for choosing between SoX's commands on
  Windows. Default `isOnPath` with the process's environment.
  */
  isInstalled?: (command: string) => boolean
}

/**
The most `bufferScale` can be.
*/
export const MAX_BUFFER_SCALE = 8

/**
The biggest a stream makes a player's buffer by itself, in times its own size.
*/
const MAX_ROOMIER_SCALE = 4

const clampScale = (scale: number | undefined): number =>
  scale === undefined || !Number.isFinite(scale)
    ? 1
    : Math.min(MAX_BUFFER_SCALE, Math.max(1, scale))

/**
What a player that plays to the sound device most likely met when it quit
at once and said nothing useful.
*/
const NO_DEVICE = 'no audio device?'

/**
The stream players worth trying on a platform, best first. `clientName` is
how PulseAudio and PipeWire list the app in their volume controls.
*/
export const streamPlayers = (
  platform: NodeJS.Platform = process.platform,
  clientName = 'tSoundKit',
  { bufferScale, isInstalled }: StreamPlayersOptions = {}
): StreamPlayer[] => {
  const scale = clampScale(bufferScale)
  const scaled = (value: number) => Math.round(value * scale)
  const installed =
    isInstalled ??
    ((command: string) => isOnPath(command, process.env, platform))
  // SoX for Windows ships sox.exe without play.exe, and `sox ... -d` plays
  // to the sound device the way play does. Where play is there, it is used
  // as on every other platform.
  const soxAlone =
    platform === 'win32' && !installed('play') && installed('sox')
  // A small buffer: SoX's default holds tens of milliseconds of audio
  // before it reaches the speakers. On macOS the same number also sizes
  // SoX's ring of audio for the sound device, and 512 leaves room for only
  // 256 frames, less than some devices take at a time.
  const soxAt = (soxScale: number): StreamPlayer => {
    const soxBuffer = Math.round(
      (platform === 'darwin' ? 2048 : 512) * soxScale
    )
    return {
      name: 'sox',
      command: soxAlone ? 'sox' : 'play',
      args: (rate, channels) => [
        '--buffer',
        String(soxBuffer),
        // Report progress (and only failures besides), so the clock can follow
        // how far the player has really got.
        '-V1',
        '-S',
        // Node hands the player a socket, and on macOS SoX takes the audio
        // already waiting in it for the whole input: it played that, said
        // "Done." and quit. The input has no length; it ends when it closes.
        '--ignore-length',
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
        ...(soxAlone ? ['-d'] : []),
      ],
      latency: 0.05 * soxScale,
      progress: soxProgress,
      readBlock: (rate, channels) => soxReadBlock(soxBuffer, rate, channels),
      quietExit: NO_DEVICE,
      // SoX can lock up for good as it opens the sound device on macOS: it
      // holds its lock while CoreAudio waits for a callback that needs it.
      // One that gets through takes a second or two, or up to 4 on a busy
      // Mac, so it can't be told apart yet and isn't ended.
      ...(platform === 'darwin' && { startupSeconds: 3 }),
      ...(soxScale * 2 <= MAX_ROOMIER_SCALE && {
        roomier: () => soxAt(soxScale * 2),
      }),
    }
  }

  const sox = soxAt(scale)
  const ffplay: StreamPlayer = {
    name: 'ffplay',
    command: 'ffplay',
    args: (rate, channels) => [
      '-nodisp',
      '-autoexit',
      '-loglevel',
      'error',
      '-stats',
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      '-probesize',
      '32',
      '-analyzeduration',
      '0',
      '-f',
      's16le',
      '-sample_rate',
      String(rate),
      ...ffplayChannelArguments(readFfplayHelp(), channels),
      '-i',
      '-',
    ],
    latency: 0.1,
    progress: ffplayProgress,
    quietExit: NO_DEVICE,
  }

  if (
    platform === 'linux' ||
    platform === 'freebsd' ||
    platform === 'openbsd'
  ) {
    return [
      {
        name: 'pacat',
        command: 'pacat',
        args: (rate, channels) => [
          '--playback',
          '--raw',
          '--format=s16le',
          `--rate=${rate}`,
          `--channels=${channels}`,
          `--latency-msec=${scaled(30)}`,
          `--client-name=${clientName}`,
        ],
        latency: 0.03 * scale,
        quietExit: 'no sound server running?',
      },
      {
        name: 'aplay',
        command: 'aplay',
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
          `--buffer-time=${scaled(50_000)}`,
          '-',
        ],
        latency: 0.05 * scale,
        quietExit: NO_DEVICE,
      },
      sox,
      ffplay,
    ]
  }

  return platform === 'darwin' && process.env[MAC_PLAYER_VARIABLE] !== 'off'
    ? [macPlayer(scale), sox, ffplay]
    : [sox, ffplay]
}

/**
The file players worth trying on a platform, best first.
*/
export const filePlayers = (
  platform: NodeJS.Platform = process.platform
): FilePlayer[] => {
  if (platform === 'darwin') {
    return [{ name: 'afplay', command: 'afplay', args: (file) => [file] }]
  }

  if (platform === 'win32') {
    return [
      {
        name: 'PowerShell',
        command: 'powershell',
        args: (file) => [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(New-Object Media.SoundPlayer '${file.replaceAll("'", "''")}').PlaySync()`,
        ],
      },
    ]
  }

  return [
    { name: 'pw-play', command: 'pw-play', args: (file) => [file] },
    { name: 'paplay', command: 'paplay', args: (file) => [file] },
  ]
}

/**
A variable from `environment`, whatever its case on Windows, where PATH is
spelled `Path` and a copied environment keeps that spelling.
*/
const variable = (
  environment: NodeJS.ProcessEnv,
  name: string,
  platform: NodeJS.Platform
): string | undefined => {
  if (platform !== 'win32' || environment[name] !== undefined) {
    return environment[name]
  }

  const key = Object.keys(environment).find((key) => key.toUpperCase() === name)
  return key === undefined ? undefined : environment[key]
}

/**
The names to look for in each folder on PATH. On Windows a command runs
with any extension in PATHEXT, and as it is when it already has one
(`ffplay.exe`).
*/
const fileNames = (
  command: string,
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform
): string[] => {
  if (platform !== 'win32') {
    return [command]
  }

  const extensions = (
    variable(environment, 'PATHEXT', platform) ?? '.EXE;.CMD;.BAT;.COM'
  )
    .split(';')
    .filter((extension) => extension !== '')
  // In lower case too, for a folder that tells case apart.
  const names = extensions.flatMap((extension) => [
    command + extension,
    command + extension.toLowerCase(),
  ])
  return [
    ...new Set(path.extname(command) === '' ? names : [command, ...names]),
  ]
}

/**
Whether a command can be found on PATH.
*/
export const isOnPath = (
  command: string,
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean => {
  if (command.includes('/') || command.includes('\\')) {
    return isExecutable(command)
  }

  const directories = (variable(environment, 'PATH', platform) ?? '')
    .split(platform === 'win32' ? ';' : path.delimiter)
    // A folder on a Windows PATH may be in quotes.
    .map((directory) =>
      platform === 'win32' ? directory.replaceAll('"', '') : directory
    )
    .filter(Boolean)
  const names = fileNames(command, environment, platform)
  return directories.some((directory) =>
    names.some((name) => isExecutable(path.join(directory, name)))
  )
}

const isExecutable = (file: string): boolean => {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/**
Split a command line into words the way a shell would for simple cases:
spaces separate words, `'single'` and `"double"` quotes keep spaces in a
word, and a backslash makes the next quote or space plain text. Any other
backslash is kept, so Windows paths work as they are. Throws when a
quote is never closed.
*/
export const splitCommand = (command: string): string[] => {
  const words: string[] = []
  let word = ''
  let inWord = false
  let quote: string | undefined
  for (let index = 0; index < command.length; index++) {
    const character = command[index]!
    if (quote === undefined && /\s/v.test(character)) {
      if (inWord) {
        words.push(word)
        word = ''
        inWord = false
      }

      continue
    }

    inWord = true
    const next = command[index + 1]
    if (
      character === '\\' &&
      quote !== "'" &&
      next !== undefined &&
      (next === '"' || (quote === undefined && /[\s']/v.test(next)))
    ) {
      word += next
      index++
    } else if (character === quote) {
      quote = undefined
    } else if (
      quote === undefined &&
      (character === '"' || character === "'")
    ) {
      quote = character
    } else {
      word += character
    }
  }

  if (quote !== undefined) {
    throw new Error(`has an unclosed ${quote} quote`)
  }

  if (inWord) {
    words.push(word)
  }

  return words
}

/**
Parse a custom file player such as `"mpv --really-quiet {file}"`. `{file}`
is replaced wherever it appears, also inside a word such as
`--audio-file={file}`; the file is appended when the command has none.
*/
export const parseFilePlayer = (command: string): FilePlayer | undefined => {
  const [bin, ...rest] = splitCommand(command)
  if (bin === undefined) {
    return undefined
  }

  return {
    name: path.basename(bin),
    command: bin,
    args: (file) =>
      rest.some((part) => part.includes('{file}'))
        ? rest.map((part) => part.replaceAll('{file}', () => file))
        : [...rest, file],
  }
}

/**
Parse a custom stream player. `{rate}` and `{channels}` are replaced with
the sample rate and channel count.
*/
export const parseStreamPlayer = (
  command: string
): StreamPlayer | undefined => {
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
    latency: 0.05,
  }
}

/**
Checks a player command such as `--player "mpv {file}"`. `label` names where
it came from (`--player`, `TPIANO_PLAYER`). Returns why it can't be used, or
nothing when it is fine or not set.
*/
export const commandProblem = (
  label: string,
  command: string | undefined
): string | undefined => {
  if (command === undefined) {
    return undefined
  }

  try {
    splitCommand(command)
    return undefined
  } catch (error) {
    return `${label} ${(error as Error).message}`
  }
}

/**
What to install to hear `appName` on `platform`.
*/
export const installHint = (
  appName: string,
  platform: NodeJS.Platform = process.platform
): string => {
  if (platform === 'darwin') {
    return `Install SoX (brew install sox) or FFmpeg to hear ${appName}.`
  }

  if (platform === 'win32') {
    return `Install FFmpeg (winget install ffmpeg) or SoX (winget install sox) and put it on your PATH to hear ${appName}.`
  }

  return `Install pulseaudio-utils (pacat), alsa-utils (aplay), SoX or FFmpeg to hear ${appName}.`
}

/**
Why the player asked for by name (as with `--output`) can't be used:
`appName` doesn't know it, or it isn't installed. Nothing when it is known
and installed, or when it is "none" or "off".
*/
export const unavailablePlayer = (
  name: string,
  {
    appName,
    players,
    available = (player) => isOnPath(player.command),
    platform = process.platform,
  }: {
    appName: string
    /**
    Every player the app knows, stream and file players alike.
    */
    players: ReadonlyArray<{ name: string; command: string }>
    available?: (player: { name: string; command: string }) => boolean
    platform?: NodeJS.Platform
  }
): string | undefined => {
  if (name === 'none' || name === 'off') {
    return undefined
  }

  const player = players.find((known) => known.name === name)
  if (!player) {
    const known = [...new Set(players.map((known) => known.name))]
    return `${name} isn't a player ${appName} knows. Try ${[...known, 'none'].join(', ')}.`
  }

  if (available(player)) {
    return undefined
  }

  const installed = [
    ...new Set(
      players.filter((known) => available(known)).map((known) => known.name)
    ),
  ]
  return installed.length > 0
    ? `${name} isn't installed. Installed here: ${installed.join(', ')}.`
    : `${name} isn't installed. ${installHint(appName, platform)}`
}
