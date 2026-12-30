/**
The screenshot engine behind every app's readme pictures. An app keeps one
scenes file (`scripts/scenes.mjs`) that lists what to take, and runs
`tsoundkit-shots` (or `takeShots`) to take it.

Each scene starts the app's built bin in its own detached tmux session at a
fixed size, presses its keys, waits, captures the screen with its colors and
draws it as an SVG terminal window. A scene named `*.gif` is filmed frame by
frame and made into a GIF with ffmpeg.

Every scene runs shut off from the person taking the shots: a fresh home,
config, data, state and cache folder; a private runtime folder (so tFx's
socket and the sync socket are its own, not the ones your open apps use);
a short temp folder, so those sockets fit macOS's 104-byte limit; a tmux
server of its own for each run; and players that throw the sound away, so
nothing is ever heard.
*/
/* eslint-disable no-await-in-loop -- Keys go to the app one at a time, in order. */
import { Buffer } from 'node:buffer'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { MAC_PLAYER_VARIABLE } from './players.js'

// Scenes.

/**
A key to press, a pause in ms, or a frame of a GIF:

- `'a'`, `'Enter'`, `'S-a'`: press and let go (`S-` holds Shift, `C-` Ctrl,
  `M-` Alt).
- `'+a'`, `'-a'`: press and hold, then let go later (with `kitty: true`).
- `250`: wait 250 ms before the next key.
- `'frame'` or `'frame:N'`: a frame of the GIF, shown for N ms (default 150).

Named keys: Enter, Tab, Space, Backspace, Escape, Delete, Up, Down, Left,
Right, PageUp, PageDown.
*/
export type ShotKey = string | number

export type Scene = {
  /**
  The file it makes in the output folder: `name.svg`, or `name` itself for a
  `name.gif`, which is filmed frame by frame.
  */
  name: string
  /**
  `[columns, rows]` of the window.
  */
  size: [number, number]
  /**
  The app's options.
  */
  args?: string[]
  /**
  What to press, in order.
  */
  keys?: ShotKey[]
  /**
  Ms to wait after the last key before the capture (default 300).
  */
  wait?: number
  /**
  Ms to wait for the app to settle before the first key (default 700).
  */
  start?: number
  /**
  Send keys as the kitty keyboard protocol does, releases included, and tell
  the app the terminal reports releases. Without it keys are sent as a plain
  terminal sends them, and holding a key isn't possible.
  */
  kitty?: boolean
  /**
  Files to write in the scene's home folder first, by path: the app starts
  there and keeps its settings in `config/<app>`. A string or bytes are
  written as they are; anything else as JSON.
  */
  files?: Record<string, unknown>
  /**
  `false` to leave out `--stream`, for an option that must come alone.
  */
  sound?: boolean
  /**
  Cut the blank rows and columns from the edges.
  */
  trim?: boolean
  /**
  The window's caption (default: the app's name).
  */
  title?: string
}

/**
What a scenes file exports.
*/
export type ScenesFile = {
  /**
  The app's command, such as `tfx`: it names the config folder and sessions.
  */
  APP: string
  SCENES: Scene[]
  /**
  The folder the pictures go in, from the app's root (default `media`).
  */
  OUTPUT?: string
  /**
  The built bin to run, from the app's root (default `dist/bin.js`).
  */
  BIN?: string
}

const SCENE_FIELDS = new Set([
  'name',
  'size',
  'args',
  'keys',
  'wait',
  'start',
  'kitty',
  'files',
  'sound',
  'trim',
  'title',
])

const NAMED_KEYS = [
  'Enter',
  'Tab',
  'Space',
  'Backspace',
  'Escape',
  'Delete',
  'Up',
  'Down',
  'Left',
  'Right',
  'PageUp',
  'PageDown',
] as const

type NamedKey = (typeof NAMED_KEYS)[number]

const isNamedKey = (name: string): name is NamedKey =>
  (NAMED_KEYS as readonly string[]).includes(name)

export type ParsedKey = {
  name: string
  shift: boolean
  alt: boolean
  ctrl: boolean
  /**
  `+a`: press it and keep it held.
  */
  held: boolean
  /**
  `-a`: let go of a held key.
  */
  release: boolean
}

/**
A key token as a scene lists it, or `undefined` when it isn't one.
*/
export const parseKey = (token: string): ParsedKey | undefined => {
  const held = token.startsWith('+') && token.length > 1
  const release = token.startsWith('-') && token.length > 1
  let name = held || release ? token.slice(1) : token
  const modifiers = { shift: false, alt: false, ctrl: false }
  while (/^[CMS]-./v.test(name)) {
    const which = ({ S: 'shift', M: 'alt', C: 'ctrl' } as const)[
      name[0] as 'S' | 'M' | 'C'
    ]
    modifiers[which] = true
    name = name.slice(2)
  }

  return isNamedKey(name) || [...name].length === 1
    ? { name, ...modifiers, held, release }
    : undefined
}

/**
How long a `frame` token's frame is shown, or `undefined` for a token that
isn't a frame.
*/
export const frameHold = (token: string): number | undefined => {
  const match = /^frame(?::(?<ms>\d+))?$/v.exec(token)
  return match ? Number(match.groups?.['ms'] ?? 150) : undefined
}

/**
The file a scene makes: `name.svg`, or `name` itself when it ends in `.gif`.
*/
export const sceneFile = (scene: Pick<Scene, 'name'>): string =>
  scene.name.endsWith('.gif') ? scene.name : `${scene.name}.svg`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isWholeNumber = (value: unknown, least: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= least

const keyProblem = (key: unknown, kitty: boolean): string | undefined => {
  if (typeof key === 'number') {
    return Number.isFinite(key) && key >= 0
      ? undefined
      : `${key} isn't a wait: give whole milliseconds, 0 or more`
  }

  if (typeof key !== 'string' || key === '') {
    return `${JSON.stringify(key)} isn't a key, a wait or a frame`
  }

  if (key.startsWith('frame')) {
    return frameHold(key) === undefined
      ? `"${key}" isn't a frame: write 'frame' or 'frame:150'`
      : undefined
  }

  const parsed = parseKey(key)
  if (!parsed) {
    return `"${key}" isn't a key: use one character or one of ${NAMED_KEYS.join(', ')}, with S-, C- or M- before it`
  }

  if (!kitty && (parsed.held || parsed.release)) {
    return `"${key}" holds or lets go of a key, which needs kitty: true`
  }

  return undefined
}

// What's wrong with a scene's fields other than its name and keys.
const fieldProblems = (scene: Record<string, unknown>): string[] => {
  const problems = Object.keys(scene)
    .filter((field) => !SCENE_FIELDS.has(field))
    .map(
      (field) =>
        `no scene field is called ${field} (the fields are ${[...SCENE_FIELDS].join(', ')})`
    )
  const { size, args, files } = scene
  if (
    !Array.isArray(size) ||
    size.length !== 2 ||
    size.some((value) => !isWholeNumber(value, 1))
  ) {
    problems.push('size should be [columns, rows], such as [80, 24]')
  }

  if (
    args !== undefined &&
    (!Array.isArray(args) || args.some((value) => typeof value !== 'string'))
  ) {
    problems.push('args should be a list of strings')
  }

  for (const field of ['wait', 'start'] as const) {
    if (scene[field] !== undefined && !isWholeNumber(scene[field], 0)) {
      problems.push(`${field} should be whole milliseconds`)
    }
  }

  for (const field of ['kitty', 'sound', 'trim'] as const) {
    if (scene[field] !== undefined && typeof scene[field] !== 'boolean') {
      problems.push(`${field} should be true or false`)
    }
  }

  if (scene['title'] !== undefined && typeof scene['title'] !== 'string') {
    problems.push('title should be a string')
  }

  if (files !== undefined && !isRecord(files)) {
    problems.push('files should map paths to contents')
  } else if (files !== undefined) {
    problems.push(
      ...Object.keys(files)
        .filter(
          (file) =>
            path.isAbsolute(file) || file.split(/[\/\\]/v).includes('..')
        )
        .map((file) => `${file} should be a path inside the scene's folder`)
    )
  }

  return problems
}

// What's wrong with a scene's keys.
const keysProblems = (
  scene: Record<string, unknown>,
  label: string
): string[] => {
  const { keys, name } = scene
  if (keys === undefined) {
    return []
  }

  if (!Array.isArray(keys)) {
    return [`${label}: keys should be a list`]
  }

  const kitty = scene['kitty'] === true
  const problems = keys
    .map((key) => keyProblem(key, kitty))
    .filter((problem) => problem !== undefined)
    .map((problem) => `${label}: ${problem}`)
  if (
    typeof name === 'string' &&
    name.endsWith('.gif') &&
    keys.every((key) => typeof key !== 'string' || frameHold(key) === undefined)
  ) {
    problems.push(`${label} is a GIF but takes no frames`)
  }

  return problems
}

/**
What's wrong with a scenes file's exports, one line each; empty when it's
fine.
*/
export const scenesProblems = (exports: Record<string, unknown>): string[] => {
  const problems: string[] = []
  const app = exports['APP']
  if (typeof app !== 'string' || !/^[\w\-]+$/v.test(app)) {
    problems.push(
      "APP should be the app's command, such as export const APP = 'tfx'"
    )
  }

  for (const field of ['OUTPUT', 'BIN']) {
    const value = exports[field]
    if (value !== undefined && (typeof value !== 'string' || value === '')) {
      problems.push(`${field} should be a path from the app's folder`)
    }
  }

  const scenes = exports['SCENES']
  if (!Array.isArray(scenes) || scenes.length === 0) {
    problems.push('SCENES should be a list of scenes, with at least one')
    return problems
  }

  const files = new Map<string, number>()
  for (const [index, scene] of scenes.entries()) {
    if (!isRecord(scene)) {
      problems.push(`Scene ${index + 1} isn't an object`)
      continue
    }

    const name =
      typeof scene['name'] === 'string' && scene['name'] !== ''
        ? scene['name']
        : undefined
    const label = name === undefined ? `Scene ${index + 1}` : `Scene ${name}`
    if (name === undefined) {
      problems.push(`${label} has no name`)
    } else if (/[\/\\]/v.test(name) || name.startsWith('.')) {
      problems.push(`${label}: a name can't hold a folder or start with a dot`)
    } else {
      const file = sceneFile({ name })
      const earlier = files.get(file)
      if (earlier === undefined) {
        files.set(file, index)
      } else {
        problems.push(`${label} makes ${file}, as scene ${earlier + 1} does`)
      }
    }

    problems.push(
      ...fieldProblems(scene).map((problem) => `${label}: ${problem}`),
      ...keysProblems(scene, label)
    )
  }

  return problems
}

/**
The scenes to take for the names asked for (all of them when none are), and
the names that match no scene.
*/
export const pickScenes = (
  scenes: Scene[],
  wanted: string[]
): { chosen: Scene[]; unknown: string[] } => ({
  chosen:
    wanted.length === 0
      ? scenes
      : scenes.filter(
          (scene) =>
            wanted.includes(scene.name) || wanted.includes(sceneFile(scene))
        ),
  unknown: wanted.filter((name) =>
    scenes.every((scene) => scene.name !== name && sceneFile(scene) !== name)
  ),
})

// Keeping each scene to itself.

/**
The longest path a Unix socket can have, in bytes: macOS keeps 104 for it,
the last of them the closing zero (Linux keeps 108).
*/
export const SOCKET_PATH_MOST = 103

/**
The socket files an app may open in its runtime folder: tFx's and the sync
socket. The longest decides how long the folder's path may be.
*/
export const RUNTIME_SOCKETS = ['tfx.sock', 'tsoundkit-sync.sock'] as const

const longestSocket = Math.max(
  ...RUNTIME_SOCKETS.map((name) => Buffer.byteLength(name))
)

// A run folder's name (tsk-shots-XXXXXX), a scene's runtime folder (/r99)
// and tmux's own socket in it.
const RUN_FOLDER_BYTES = 'tsk-shots-XXXXXX'.length
const SCENE_FOLDER_BYTES = '/r999'.length

/**
Why a runtime folder can't hold the apps' sockets, or `undefined` when they
fit.
*/
export const socketProblem = (runtime: string): string | undefined => {
  const bytes = Buffer.byteLength(runtime) + 1 + longestSocket
  return bytes <= SOCKET_PATH_MOST
    ? undefined
    : `${runtime} is too long a path for a socket: ${bytes} bytes with the socket's name, and macOS allows ${SOCKET_PATH_MOST}. Set TMPDIR to a shorter folder, such as /tmp`
}

/**
The folder a run's own folder goes in: the temp folder when the scenes'
sockets fit under it, otherwise `/tmp`, which is short everywhere but
Windows. On macOS the temp folder is a long path under /var/folders.
*/
export const runParent = (
  temporary: string = os.tmpdir(),
  platform: NodeJS.Platform = process.platform
): string => {
  const room =
    Buffer.byteLength(temporary) +
    1 +
    RUN_FOLDER_BYTES +
    SCENE_FOLDER_BYTES +
    1 +
    longestSocket
  return platform === 'win32' || room <= SOCKET_PATH_MOST ? temporary : '/tmp'
}

/**
The players an app might start on its own. Each is a script that reads and
drops what it's given, so a scene never makes a sound.
*/
export const SILENT_PLAYERS = [
  'sox',
  'play',
  'ffplay',
  'aplay',
  'pacat',
  'paplay',
  'pw-play',
  'pw-cat',
  'afplay',
] as const

export const SILENT_PLAYER_SCRIPT = '#!/bin/sh\nexec cat >/dev/null\n'

/**
Writes the silent players into `folder`, and gives the path of the one
called sox: scenes stream to it, so the header reads as it would with SoX.
*/
export const writeSilentPlayers = (folder: string): string => {
  fs.mkdirSync(folder, { recursive: true })
  for (const name of SILENT_PLAYERS) {
    fs.writeFileSync(path.join(folder, name), SILENT_PLAYER_SCRIPT, {
      mode: 0o755,
    })
  }

  return path.join(folder, 'sox')
}

export type SceneFolders = {
  /**
  The scene's home: the app starts here.
  */
  home: string
  /**
  Its runtime and temp folder, short enough for sockets.
  */
  runtime: string
  /**
  The silent players.
  */
  players: string
}

/**
The folders a scene gets, inside the run's folder.
*/
export const sceneFolders = (
  run: string,
  index: number,
  session: string
): SceneFolders => ({
  home: path.join(run, 'homes', session),
  runtime: path.join(run, `r${index}`),
  players: path.join(run, 'players'),
})

/**
The whole environment a scene's app runs with. Nothing comes from the
person's own environment but PATH (after the silent players) and the
locale, so their settings folder, `TSOUNDKIT_*` folders, players and
runtime folder can't leak in.
*/
export const sceneEnvironment = (
  { home, runtime, players }: SceneFolders,
  outer: NodeJS.ProcessEnv = process.env
): Record<string, string> => {
  const locale: Record<string, string> = {}
  for (const name of ['LANG', 'LC_ALL', 'LC_CTYPE']) {
    const value = outer[name]
    if (value !== undefined && value !== '') {
      locale[name] = value
    }
  }

  if (Object.keys(locale).length === 0) {
    locale['LANG'] = 'en_US.UTF-8'
  }

  return {
    HOME: home,
    TSOUNDKIT_UPDATES: 'off',
    // It isn't on PATH, so the silent players there wouldn't replace it.
    [MAC_PLAYER_VARIABLE]: 'off',
    XDG_CONFIG_HOME: path.join(home, 'config'),
    XDG_DATA_HOME: path.join(home, 'data'),
    XDG_STATE_HOME: path.join(home, 'state'),
    XDG_CACHE_HOME: path.join(home, 'cache'),
    // TFx's socket and the sync socket go here, so a scene can't join the
    // apps you have open.
    XDG_RUNTIME_DIR: runtime,
    TMPDIR: runtime,
    TERM: 'xterm-256color',
    PATH: [players, outer['PATH'] ?? '/usr/bin:/bin'].join(path.delimiter),
    ...locale,
  }
}

/**
Makes a scene's folders and writes its files. Gives the folder its config
lives in.
*/
export const prepareScene = (
  app: string,
  scene: Scene,
  { home, runtime }: SceneFolders
): string => {
  const configHome = path.join(home, 'config')
  fs.mkdirSync(path.join(configHome, app), { recursive: true })
  fs.mkdirSync(runtime, { recursive: true, mode: 0o700 })
  for (const [name, content] of Object.entries(scene.files ?? {})) {
    const file = path.join(home, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      typeof content === 'string' || content instanceof Uint8Array
        ? content
        : `${JSON.stringify(content, undefined, 2)}\n`
    )
  }

  return configHome
}

// Cleaning up.

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it's there, but someone else's.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export type WaitOptions = {
  /**
  Give up after this long, in ms (default 5000).
  */
  timeoutMs?: number
  /**
  How often to look, in ms (default 50).
  */
  everyMs?: number
  /**
  Whether a process is still running. Only for tests.
  */
  isAlive?: (pid: number) => boolean
}

/**
Waits for the processes to end. Gives the ones still running when time ran
out.
*/
export const waitForExit = async (
  pids: Iterable<number>,
  { timeoutMs = 5000, everyMs = 50, isAlive = isRunning }: WaitOptions = {}
): Promise<number[]> => {
  let left = [...pids].filter((pid) => isAlive(pid))
  const until = Date.now() + timeoutMs
  while (left.length > 0 && Date.now() < until) {
    await sleep(everyMs)
    left = left.filter((pid) => isAlive(pid))
  }

  return left
}

export type RemoveOptions = WaitOptions & {
  /**
  The apps that may still write in the folder.
  */
  pids?: Iterable<number>
  /**
  Ms to wait after they've ended (default 200).
  */
  settleMs?: number
  /**
  How many times to remove it (default 5).
  */
  tries?: number
  /**
  Ends a process that wouldn't. Only for tests.
  */
  kill?: (pid: number) => void
}

const killHard = (pid: number) => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {}
}

/**
Removes a run's folder once nothing can write in it again: it waits for the
scenes' apps to end (an app that saves as it quits could make its folder
again), stops any that won't, waits a moment more, removes the folder, and
removes it again if it came back. Gives whether it's gone.
*/
export const removeWhenSettled = async (
  folder: string,
  {
    pids = [],
    settleMs = 200,
    tries = 5,
    kill = killHard,
    ...waitOptions
  }: RemoveOptions = {}
): Promise<boolean> => {
  const stuck = await waitForExit(pids, waitOptions)
  for (const pid of stuck) {
    kill(pid)
  }

  if (stuck.length > 0) {
    await waitForExit(stuck, { ...waitOptions, timeoutMs: 1000 })
  }

  for (let attempt = 0; attempt < tries; attempt++) {
    await sleep(settleMs)
    fs.rmSync(folder, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    })
    await sleep(settleMs)
    if (!fs.existsSync(folder)) {
      return true
    }
  }

  return false
}

// Turning SVG frames into pictures for a GIF.

export type SvgDecoder = 'ffmpeg' | 'rsvg-convert'

/**
Whether ffmpeg's list of decoders (`ffmpeg -decoders`) has one for SVG.
Many builds, Homebrew's among them, don't.
*/
export const ffmpegReadsSvg = (decoders: string): boolean =>
  decoders
    .split('\n')
    .some((line) => /^\s*\S{6}\s+(?:lib)?rsvg\b|\(codec svg\)/v.test(line))

/**
What draws an SVG frame as a PNG for a GIF: ffmpeg when it can read SVG,
else rsvg-convert. A problem to show when it's neither, or when there's no
ffmpeg to put the GIF together.
*/
export const pickSvgDecoder = ({
  ffmpegDecoders,
  rsvgConvert,
}: {
  /**
  `ffmpeg -decoders`, or `undefined` when there's no ffmpeg.
  */
  ffmpegDecoders: string | undefined
  /**
  Whether rsvg-convert runs.
  */
  rsvgConvert: boolean
}): { decoder: SvgDecoder } | { problem: string } => {
  if (ffmpegDecoders === undefined) {
    return {
      problem:
        "GIF scenes need ffmpeg, which isn't installed (brew install ffmpeg, or apt install ffmpeg)",
    }
  }

  if (ffmpegReadsSvg(ffmpegDecoders)) {
    return { decoder: 'ffmpeg' }
  }

  if (rsvgConvert) {
    return { decoder: 'rsvg-convert' }
  }

  return {
    problem:
      "GIF scenes need a way to draw SVG: this ffmpeg has no SVG decoder (it's built without librsvg), and rsvg-convert isn't installed. Install librsvg (brew install librsvg, or apt install librsvg2-bin) for rsvg-convert, or an ffmpeg built with --enable-librsvg",
  }
}

const output = (command: string, arguments_: string[]): string | undefined => {
  const result = spawnSync(command, arguments_, { encoding: 'utf8' })
  return result.error === undefined && result.status === 0
    ? result.stdout
    : undefined
}

/**
Finds what can draw SVG frames here.
*/
export const findSvgDecoder = (): ReturnType<typeof pickSvgDecoder> =>
  pickSvgDecoder({
    ffmpegDecoders: output('ffmpeg', ['-hide_banner', '-decoders']),
    rsvgConvert: output('rsvg-convert', ['--version']) !== undefined,
  })

/**
The command that draws `svg` as `png`, `width` pixels wide.
*/
export const svgToPngCommand = (
  decoder: SvgDecoder,
  svg: string,
  png: string,
  width: number
): [string, string[]] =>
  decoder === 'ffmpeg'
    ? ['ffmpeg', ['-v', 'error', '-y', '-width', String(width), '-i', svg, png]]
    : ['rsvg-convert', ['-w', String(width), svg, '-o', png]]

// Reading the captured screen.

/**
The colors of the terminal the pictures are drawn in: a dark theme.
*/
export const THEME = {
  background: '#1e1e2e',
  foreground: '#cdd6f4',
  title: '#6c7086',
  ansi: [
    '#11111b',
    '#f38ba8',
    '#a6e3a1',
    '#f9e2af',
    '#89b4fa',
    '#cba6f7',
    '#74c7ec',
    '#dcdce4',
    '#6c7086',
    '#f38ba8',
    '#a6e3a1',
    '#f9e2af',
    '#89b4fa',
    '#f5c2e7',
    '#89dceb',
    '#f0f0f6',
  ],
} as const

const FONT =
  "ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', monospace"
const FONT_SIZE = 15
const CELL_WIDTH = 9
const CELL_HEIGHT = 19
const PADDING = 18
const TITLE_BAR = 30

export type CellStyle = {
  fg: string | undefined
  bg: string | undefined
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  inverse: boolean
}

export type Cell = { character: string; style: CellStyle }

export type Screen = Cell[][]

const defaultStyle = (): CellStyle => ({
  fg: undefined,
  bg: undefined,
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
})

const rgb = (red: number, green: number, blue: number): string =>
  `#${[red, green, blue].map((value) => value.toString(16).padStart(2, '0')).join('')}`

const ansi = (index: number): string => THEME.ansi[index] ?? THEME.foreground

const color256 = (index: number): string => {
  if (index < 16) {
    return ansi(index)
  }

  if (index < 232) {
    const steps = [0, 95, 135, 175, 215, 255]
    const value = index - 16
    return rgb(
      steps[Math.floor(value / 36)] ?? 0,
      steps[Math.floor(value / 6) % 6] ?? 0,
      steps[value % 6] ?? 0
    )
  }

  const level = 8 + (index - 232) * 10
  return rgb(level, level, level)
}

const SGR_FLAGS: Record<number, [keyof Omit<CellStyle, 'fg' | 'bg'>, boolean]> =
  {
    1: ['bold', true],
    2: ['dim', true],
    3: ['italic', true],
    4: ['underline', true],
    7: ['inverse', true],
    23: ['italic', false],
    24: ['underline', false],
    27: ['inverse', false],
  }

// The color a plain color code sets, as [fg or bg, color].
const sgrColor = (
  code: number
): ['fg' | 'bg', string | undefined] | undefined => {
  if (code >= 30 && code <= 37) {
    return ['fg', ansi(code - 30)]
  }

  if (code >= 90 && code <= 97) {
    return ['fg', ansi(code - 90 + 8)]
  }

  if (code >= 40 && code <= 47) {
    return ['bg', ansi(code - 40)]
  }

  if (code >= 100 && code <= 107) {
    return ['bg', ansi(code - 100 + 8)]
  }

  if (code === 39 || code === 49) {
    return [code === 39 ? 'fg' : 'bg', undefined]
  }

  return undefined
}

const applySgr = (style: CellStyle, parameters: string) => {
  const codes = parameters === '' ? [0] : parameters.split(/[:;]/v).map(Number)
  let index = 0
  while (index < codes.length) {
    const code = codes[index]!
    index++
    const color = sgrColor(code)
    const flag = SGR_FLAGS[code]
    if (code === 0) {
      Object.assign(style, defaultStyle())
    } else if (code === 22) {
      style.bold = false
      style.dim = false
    } else if (flag) {
      style[flag[0]] = flag[1]
    } else if (color) {
      style[color[0]] = color[1]
    } else if (code === 38 || code === 48) {
      // 38;5;n for one of 256 colors, 38;2;r;g;b for any color.
      const key = code === 38 ? 'fg' : 'bg'
      if (codes[index] === 5) {
        style[key] = color256(codes[index + 1] ?? 0)
        index += 2
      } else if (codes[index] === 2) {
        style[key] = rgb(
          codes[index + 1] ?? 0,
          codes[index + 2] ?? 0,
          codes[index + 3] ?? 0
        )
        index += 4
      }
    }
  }
}

const isWide = (code: number): boolean =>
  (code >= 0x11_00 && code <= 0x11_5f) ||
  (code >= 0x2e_80 && code <= 0xa4_cf) ||
  (code >= 0xac_00 && code <= 0xd7_a3) ||
  (code >= 0xf9_00 && code <= 0xfa_ff) ||
  (code >= 0xfe_30 && code <= 0xfe_4f) ||
  (code >= 0xff_00 && code <= 0xff_60) ||
  (code >= 0x1_f3_00 && code <= 0x1_fa_ff)

/**
A screen as tmux captures it (`capture-pane -p -e -N`), as rows of cells,
each a character and its style.
*/
export const parseScreen = (
  text: string,
  [columns, rows]: [number, number]
): Screen => {
  const lines = text.split('\n').slice(0, rows)
  return Array.from({ length: rows }, (_, row) => {
    const cells: Cell[] = []
    const style = defaultStyle()
    const line = lines[row] ?? ''
    for (let index = 0; index < line.length;) {
      if (line[index] === '\u{1B}') {
        // An escape sequence: ESC [ parameters, then one letter. Only colors
        // and styles (m) matter.
        let end = index + 2
        while (end < line.length && '0123456789;:'.includes(line[end]!)) {
          end++
        }

        if (line[index + 1] === '[' && line[end] === 'm') {
          applySgr(style, line.slice(index + 2, end))
        }

        index = (line[index + 1] === '[' ? end : index) + 1
        continue
      }

      const character = String.fromCodePoint(line.codePointAt(index)!)
      index += character.length
      cells.push({ character, style: { ...style } })
      if (isWide(character.codePointAt(0)!)) {
        cells.push({ character: '', style: { ...style } })
      }
    }

    while (cells.length < columns) {
      cells.push({ character: ' ', style: defaultStyle() })
    }

    return cells.slice(0, columns)
  })
}

// Drawing it.

const mix = (color: string, other: string, amount: number): string => {
  const parse = (hex: string) =>
    [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  const [a, b] = [parse(color), parse(other)]
  const [red, green, blue] = a.map((value, index) =>
    Math.round(value + (b[index]! - value) * amount)
  )
  return rgb(red!, green!, blue!)
}

const colors = (style: CellStyle): { fg: string; bg: string | undefined } => {
  let fg = style.fg ?? THEME.foreground
  let { bg } = style
  if (style.inverse) {
    ;[fg, bg] = [bg ?? THEME.background, fg]
  }

  if (style.dim) {
    fg = mix(fg, bg ?? THEME.background, 0.45)
  }

  return { fg, bg }
}

const escapeXml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Box-drawing lines are drawn as lines rather than letters, so they join up
// between rows whatever font the viewer has: which arms each one has (up,
// right, down, left) and whether it's heavy.
const BOX: Record<string, [string, boolean?]> = {
  '─': ['0101'],
  '━': ['0101', true],
  '│': ['1010'],
  '┃': ['1010', true],
  '┌': ['0110'],
  '┐': ['0011'],
  '└': ['1100'],
  '┘': ['1001'],
  '╭': ['0110'],
  '╮': ['0011'],
  '╰': ['1100'],
  '╯': ['1001'],
  '├': ['1110'],
  '┤': ['1011'],
  '┬': ['0111'],
  '┴': ['1101'],
  '┼': ['1111'],
}

// Blocks as [left, top, width, height, opacity], in cells. Full blocks leave
// a sliver above and below, as most terminals' line spacing does, so bars on
// rows next to each other stay apart.
const BLOCKS: Record<string, [number, number, number, number, number]> = {
  '█': [0, 0.06, 1, 0.88, 1],
  '▀': [0, 0, 1, 0.5, 1],
  '▄': [0, 0.5, 1, 0.5, 1],
  '▌': [0, 0.06, 0.5, 0.88, 1],
  '▐': [0.5, 0.06, 0.5, 0.88, 1],
  '░': [0, 0.06, 1, 0.88, 0.25],
  '▒': [0, 0.06, 1, 0.88, 0.45],
  '▓': [0, 0.06, 1, 0.88, 0.65],
}

const round = (value: number): number => Math.round(value * 100) / 100

/**
The shape a box-drawing or block character is drawn as in the cell at
(`x`, `y`), or undefined for any other.
*/
const shapeOf = (
  character: string,
  { x, y, fg }: { x: number; y: number; fg: string }
): string | undefined => {
  const box = BOX[character]
  if (box) {
    const [arms, heavy] = box
    const [cx, cy] = [x + CELL_WIDTH / 2, y + CELL_HEIGHT / 2]
    const ends = [
      [cx, y],
      [x + CELL_WIDTH, cy],
      [cx, y + CELL_HEIGHT],
      [x, cy],
    ]
    const lines = [...arms]
      .map((arm, index) =>
        arm === '1'
          ? `M${round(cx)} ${round(cy)}L${ends[index]!.map((value) => round(value)).join(' ')}`
          : ''
      )
      .join('')
    return `<path d="${lines}" stroke="${fg}" stroke-width="${heavy ? 2.4 : 1.1}" stroke-linecap="square"/>`
  }

  const block = BLOCKS[character]
  if (block) {
    const [left, up, across, down, opacity] = block
    return `<rect x="${round(x + left * CELL_WIDTH)}" y="${round(y + up * CELL_HEIGHT)}" width="${round(across * CELL_WIDTH)}" height="${round(down * CELL_HEIGHT)}" fill="${fg}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ''}/>`
  }

  return undefined
}

/**
One `<tspan>` of a row's text: a word placed on its column, in its colour
and style.
*/
const tspanOf = ({
  fg,
  style,
  text,
  x,
}: {
  fg: string
  style: CellStyle
  text: string
  x: number
}): string => {
  const attributes = [`x="${x}"`, `fill="${fg}"`]
  if (style.bold) {
    attributes.push('font-weight="bold"')
  }

  if (style.italic) {
    attributes.push('font-style="italic"')
  }

  if (style.underline) {
    attributes.push('text-decoration="underline"')
  }

  return `<tspan ${attributes.join(' ')}>${escapeXml(text)}</tspan>`
}

/**
The screen without its blank rows at the top and bottom, and its blank
columns on the right.
*/
export const trimScreen = (screen: Screen): Screen => {
  const isEmpty = ({ character, style }: Cell) =>
    character.trim() === '' && style.bg === undefined
  const used = (cells: Cell[]) =>
    cells.findLastIndex((cell) => !isEmpty(cell)) + 1
  const first = screen.findIndex((cells) => used(cells) > 0)
  const last = screen.findLastIndex((cells) => used(cells) > 0)
  if (first === -1) {
    return screen
  }

  const rows = screen.slice(first, last + 1)
  const columns = Math.max(...rows.map((cells) => used(cells)))
  return rows.map((cells) => cells.slice(0, columns))
}

/**
A screen drawn as an SVG terminal window with `title` on its title bar.
*/
export const renderSvg = (
  screen: Screen,
  title: string,
  { corners = 10 }: { corners?: number } = {}
): string => {
  const columns = screen[0]?.length ?? 0
  const width = columns * CELL_WIDTH + PADDING * 2
  const height = screen.length * CELL_HEIGHT + PADDING * 2 + TITLE_BAR
  const top = TITLE_BAR + PADDING
  const rects: Array<{ x: number; y: number; width: number; bg: string }> = []
  const shapes: string[] = []
  const texts: string[] = []

  for (const [row, cells] of screen.entries()) {
    const y = top + row * CELL_HEIGHT
    const spans: Array<{
      key: string
      fg: string
      style: CellStyle
      text: string
      x: number
      end: number
    }> = []
    for (const [column, { character, style }] of cells.entries()) {
      const { fg, bg } = colors(style)
      const x = PADDING + column * CELL_WIDTH
      if (bg !== undefined) {
        const last = rects.at(-1)
        if (last?.y === y && last.bg === bg && last.x + last.width === x) {
          last.width += CELL_WIDTH
        } else {
          rects.push({ x, y, width: CELL_WIDTH, bg })
        }
      }

      if (character === ' ' || character === '') {
        continue
      }

      const shape = shapeOf(character, { x, y, fg })
      if (shape !== undefined) {
        shapes.push(shape)
        continue
      }

      // One span per word, each placed on its own column, so the text keeps
      // to the grid in any monospace font.
      const key = [fg, style.bold, style.italic, style.underline].join(',')
      const last = spans.at(-1)
      if (last?.key === key && last.end === column) {
        last.text += character
        last.end = column + 1
      } else {
        spans.push({ key, fg, style, text: character, x, end: column + 1 })
      }
    }

    if (spans.length === 0) {
      continue
    }

    const baseline = round(y + CELL_HEIGHT * 0.74)
    const tspans = spans.map((span) => tspanOf(span))
    texts.push(`<text y="${baseline}">${tspans.join('')}</text>`)
  }

  const dots = ['#f38ba8', '#f9e2af', '#a6e3a1']
    .map(
      (fill, index) =>
        `<circle cx="${PADDING + 6 + index * 20}" cy="${TITLE_BAR / 2 + 4}" r="6" fill="${fill}"/>`
    )
    .join('')

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`,
    `<rect width="${width}" height="${height}" rx="${corners}" fill="${THEME.background}"/>`,
    dots,
    `<text x="${width / 2}" y="${TITLE_BAR / 2 + 9}" text-anchor="middle" font-family="${FONT}" font-size="13" fill="${THEME.title}">${escapeXml(title)}</text>`,
    // Square edges, so rows of the same color meet without a seam.
    '<g shape-rendering="crispEdges">',
    ...rects.map(
      ({ x, y, width: across, bg }) =>
        `<rect x="${x}" y="${y}" width="${across}" height="${CELL_HEIGHT}" fill="${bg}"/>`
    ),
    '</g>',
    `<g fill="none">${shapes.join('')}</g>`,
    `<g font-family="${FONT}" font-size="${FONT_SIZE}" xml:space="preserve">`,
    ...texts,
    '</g>',
    '</svg>',
    '',
  ].join('\n')
}

// Sending keys.

// Keys as the kitty keyboard protocol sends them: CSI code ; modifiers : event u
const KITTY_CODES: Partial<Record<NamedKey, number>> = {
  Enter: 13,
  Tab: 9,
  Space: 32,
  Backspace: 127,
  Escape: 27,
}
const KITTY_FUNCTIONAL: Partial<Record<NamedKey, string>> = {
  Up: '1A',
  Down: '1B',
  Right: '1C',
  Left: '1D',
  Delete: '3~',
  PageUp: '5~',
  PageDown: '6~',
}
const TMUX_NAMES: Record<NamedKey, string> = {
  Enter: 'Enter',
  Tab: 'Tab',
  Space: 'Space',
  Backspace: 'BSpace',
  Escape: 'Escape',
  Delete: 'DC',
  Up: 'Up',
  Down: 'Down',
  Left: 'Left',
  Right: 'Right',
  PageUp: 'PPage',
  PageDown: 'NPage',
}

/**
The bytes the kitty keyboard protocol sends for a key: event 1 is a press,
2 a repeat, 3 a release.
*/
export const kittySequence = (
  {
    name,
    shift,
    alt,
    ctrl,
  }: Pick<ParsedKey, 'name' | 'shift' | 'alt' | 'ctrl'>,
  event: 1 | 2 | 3
): string => {
  const modifiers = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0)
  const functional = isNamedKey(name) ? KITTY_FUNCTIONAL[name] : undefined
  if (functional !== undefined) {
    const [number, final] = [functional.slice(0, -1), functional.at(-1)]
    return `\u{1B}[${number};${modifiers}:${event}${final}`
  }

  const code =
    (isNamedKey(name) ? KITTY_CODES[name] : undefined) ??
    name.toLowerCase().codePointAt(0)
  return `\u{1B}[${code};${modifiers}:${event}u`
}

type Tmux = (...arguments_: string[]) => string

const tmuxAt =
  (socket: string): Tmux =>
  (...arguments_) =>
    execFileSync('tmux', ['-S', socket, '-f', '/dev/null', ...arguments_], {
      encoding: 'utf8',
      // Its complaints come back in the error, not on the screen.
      stdio: ['ignore', 'pipe', 'pipe'],
      // Not inside the tmux you may be running this from.
      env: { ...process.env, TMUX: '' },
    })

const sendRaw = (tmux: Tmux, session: string, text: string) => {
  const hex = [...Buffer.from(text, 'utf8')].map((byte) =>
    byte.toString(16).padStart(2, '0')
  )
  tmux('send-keys', '-t', session, '-H', ...hex)
}

const sendKey = (
  tmux: Tmux,
  session: string,
  kitty: boolean,
  token: string
) => {
  const key = parseKey(token)
  if (!key) {
    return
  }

  if (kitty) {
    if (!key.release) {
      sendRaw(tmux, session, kittySequence(key, 1))
    }

    if (!key.held) {
      sendRaw(tmux, session, kittySequence(key, 3))
    }

    return
  }

  if (key.release) {
    return
  }

  const prefix = (key.ctrl ? 'C-' : '') + (key.alt ? 'M-' : '')
  if (isNamedKey(key.name)) {
    tmux(
      'send-keys',
      '-t',
      session,
      `${prefix}${key.shift ? 'S-' : ''}${TMUX_NAMES[key.name]}`
    )
  } else {
    const character = key.shift ? key.name.toUpperCase() : key.name
    tmux(
      'send-keys',
      '-t',
      session,
      ...(prefix === '' ? ['-l', character] : [`${prefix}${character}`])
    )
  }
}

// Taking the scenes.

/**
A tmux session's name for a scene: a dot in it would read to tmux as a pane.
*/
export const sessionName = (app: string, scene: Pick<Scene, 'name'>): string =>
  `${app}-${scene.name}`.replaceAll(/[.:]/gv, '-')

/**
The paths of a scene's own folders in what it showed, written as the
places they stand for, so the pictures read `~/.config/app`.
*/
export const hidePaths = (
  text: string,
  { home, configHome }: { home: string; configHome: string }
): string => text.replaceAll(configHome, '~/.config').replaceAll(home, '~')

const KEY_GAP = 60

type Taken = {
  screen: Screen
  frames: Array<{ screen: Screen; hold: number }>
}

const takeScene = async (
  tmux: Tmux,
  {
    app,
    bin,
    scene,
    folders,
    player,
    pids,
  }: {
    app: string
    bin: string
    scene: Scene
    folders: SceneFolders
    player: string
    /**
    Where the app's pid goes, for waiting on it before cleaning up.
    */
    pids: number[]
  }
): Promise<Taken> => {
  const session = sessionName(app, scene)
  const configHome = prepareScene(app, scene, folders)
  const pidFile = path.join(folders.runtime, 'app.pid')
  const environment = Object.entries(sceneEnvironment(folders)).map(
    ([name, value]) => `${name}=${value}`
  )
  const [columns, rows] = scene.size
  const command = [
    // The app's own pid, for waiting until it has finished before cleaning
    // up: this shell becomes env, which becomes node.
    'sh',
    '-c',
    'echo $$ > "$0"; exec "$@"',
    pidFile,
    'env',
    '-i',
    ...environment,
    process.execPath,
    bin,
    ...(scene.sound === false ? [] : ['--stream', player]),
    ...(scene.args ?? []),
  ]
  // No echo, so the answer to the app's kitty query can't land on the screen,
  // and the pane stays open after a command such as --help has finished.
  tmux(
    'new-session',
    '-d',
    '-s',
    session,
    '-x',
    String(columns),
    '-y',
    String(rows),
    '-c',
    folders.home,
    'sh',
    '-c',
    'stty -echo; "$@"; exec sleep 3600',
    'sh',
    ...command
  )
  const capture = () =>
    tmux('capture-pane', '-t', session, '-p', '-e', '-N').replace(/\n$/v, '')
  const isBlank = () => tmux('capture-pane', '-t', session, '-p').trim() === ''
  try {
    tmux('set-option', '-t', session, 'status', 'off')
    tmux(
      'resize-window',
      '-t',
      session,
      '-x',
      String(columns),
      '-y',
      String(rows)
    )
    if (scene.kitty) {
      // Answer the app's question about key releases as kitty does, until it
      // has drawn its first screen.
      const reply = '\u{1B}[?11u'
      for (let tries = 0; tries < 200 && isBlank(); tries++) {
        sendRaw(tmux, session, reply)
        await sleep(25)
      }

      for (let tries = 0; tries < 6; tries++) {
        sendRaw(tmux, session, reply)
        await sleep(25)
      }
    } else {
      for (let tries = 0; tries < 200 && isBlank(); tries++) {
        await sleep(25)
      }
    }

    await sleep(scene.start ?? 700)
    const frames: Array<{ text: string; hold: number }> = []
    for (const token of scene.keys ?? []) {
      const hold = typeof token === 'string' ? frameHold(token) : undefined
      if (typeof token === 'number') {
        await sleep(token)
      } else if (hold === undefined) {
        sendKey(tmux, session, scene.kitty === true, token)
        await sleep(KEY_GAP)
      } else {
        frames.push({ text: capture(), hold })
      }
    }

    await sleep(scene.wait ?? 300)
    const places = { home: folders.home, configHome }
    const text = hidePaths(capture(), places)
    return {
      screen: parseScreen(text, scene.size),
      frames: frames.map((frame) => ({
        screen: parseScreen(hidePaths(frame.text, places), scene.size),
        hold: frame.hold,
      })),
    }
  } finally {
    let pid: number | undefined
    try {
      const read = Number(fs.readFileSync(pidFile, 'utf8').trim())
      pid = Number.isSafeInteger(read) && read > 0 ? read : undefined
    } catch {}

    tmux('kill-session', '-t', session)
    // Let it finish quitting before the next scene starts.
    if (pid !== undefined) {
      pids.push(pid)
      await waitForExit([pid], { timeoutMs: 3000 })
    }
  }
}

const writeGif = (
  file: string,
  frames: Array<{ svg: string; hold: number }>,
  folder: string,
  decoder: SvgDecoder
) => {
  const framesFolder = path.join(folder, `${path.basename(file)}-frames`)
  fs.mkdirSync(framesFolder, { recursive: true })
  const list: string[] = []
  for (const [index, { svg, hold }] of frames.entries()) {
    const svgFile = path.join(
      framesFolder,
      `${String(index).padStart(4, '0')}.svg`
    )
    const pngFile = svgFile.replace(/\.svg$/v, '.png')
    fs.writeFileSync(svgFile, svg)
    // Drawn at one and a half times the size, so the GIF stays sharp.
    const width = Number(/width="(?<width>\d+)"/v.exec(svg)?.groups?.['width'])
    const [command, arguments_] = svgToPngCommand(
      decoder,
      svgFile,
      pngFile,
      Math.round(width * 1.5)
    )
    execFileSync(command, arguments_)
    list.push(`file '${pngFile}'`, `duration ${hold / 1000}`)
  }

  // The last frame is listed twice, as ffmpeg's concat format wants.
  list.push(list.at(-2)!)
  const listFile = path.join(framesFolder, 'frames.txt')
  fs.writeFileSync(listFile, `${list.join('\n')}\n`)
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    '-filter_complex',
    'split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
    file,
  ])
}

export type TakeShotsOptions = {
  /**
  The app's command, such as `tfx`.
  */
  app: string
  scenes: Scene[]
  /**
  The app's folder: `bin` and `output` are found from it.
  */
  root: string
  /**
  The folder the pictures go in (default `media`).
  */
  output?: string
  /**
  The built bin to run (default `dist/bin.js`).
  */
  bin?: string
  /**
  Only these scenes, by name or file; all when empty.
  */
  only?: string[]
  /**
  Called with each file made, from `root`.
  */
  log?: (line: string) => void
}

/**
Why a run can't start, one line each: a missing bin, tmux or GIF tools, or
scenes that don't read right.
*/
export class ShotsError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('\n'))
    this.name = 'ShotsError'
  }
}

/**
Takes the scenes, and gives the files it made, from `root`.
*/
export const takeShots = async ({
  app,
  scenes,
  root,
  output: outputFolder = 'media',
  bin: binPath = path.join('dist', 'bin.js'),
  only = [],
  log = (line) => {
    console.log(line)
  },
}: TakeShotsOptions): Promise<string[]> => {
  const problems = scenesProblems({ APP: app, SCENES: scenes })
  const { chosen, unknown } = pickScenes(scenes, only)
  if (unknown.length > 0) {
    problems.push(`No scene called ${unknown.join(', ')}`)
  }

  const bin = path.resolve(root, binPath)
  if (!fs.existsSync(bin)) {
    problems.push(`There's no ${binPath}: build the app first (yarn build)`)
  }

  if (output('tmux', ['-V']) === undefined) {
    problems.push(
      "Taking scenes needs tmux, which isn't installed (brew install tmux, or apt install tmux)"
    )
  }

  let decoder: SvgDecoder = 'ffmpeg'
  if (chosen.some((scene) => scene.name.endsWith('.gif'))) {
    const found = findSvgDecoder()
    if ('problem' in found) {
      problems.push(found.problem)
    } else {
      decoder = found.decoder
    }
  }

  if (problems.length > 0) {
    throw new ShotsError(problems)
  }

  const outputDirectory = path.resolve(root, outputFolder)
  fs.mkdirSync(outputDirectory, { recursive: true })
  // A folder of the run's own, short enough for sockets: it holds tmux's
  // socket, the silent players, and each scene's home and runtime folders.
  const created = fs.mkdtempSync(path.join(runParent(), 'tsk-shots-'))
  const run = fs.realpathSync(created)
  const runtimeProblem = socketProblem(path.join(run, `r${chosen.length}`))
  const tmuxSocket = path.join(run, 'tmux.sock')
  const tmux = tmuxAt(tmuxSocket)
  const player = writeSilentPlayers(path.join(run, 'players'))
  const pids: number[] = []
  const made: string[] = []
  // Ctrl-C skips the clean-up below: do the quick part of it.
  const interrupted = () => {
    try {
      tmuxAt(tmuxSocket)('kill-server')
    } catch {}

    fs.rmSync(run, { recursive: true, force: true })
    // eslint-disable-next-line unicorn/no-process-exit -- as Ctrl-C would
    process.exit(130)
  }

  process.once('SIGINT', interrupted)
  try {
    if (runtimeProblem !== undefined) {
      throw new ShotsError([runtimeProblem])
    }

    for (const [index, scene] of chosen.entries()) {
      const folders = sceneFolders(run, index, sessionName(app, scene))
      const { screen, frames } = await takeScene(tmux, {
        app,
        bin,
        scene,
        folders,
        player,
        pids,
      })

      const title = scene.title ?? app
      const file = path.join(outputDirectory, sceneFile(scene))
      if (file.endsWith('.gif')) {
        writeGif(
          file,
          // Square corners: a GIF can't fade them into the page.
          frames.map((frame) => ({
            svg: renderSvg(frame.screen, title, { corners: 0 }),
            hold: frame.hold,
          })),
          run,
          decoder
        )
      } else {
        fs.writeFileSync(
          file,
          renderSvg(scene.trim ? trimScreen(screen) : screen, title)
        )
      }

      const shown = path.relative(root, file)
      made.push(shown)
      log(shown)
    }
  } finally {
    process.off('SIGINT', interrupted)
    // Only this run's tmux server: it has its own socket.
    try {
      tmuxAt(tmuxSocket)('kill-server')
    } catch {}

    if (!(await removeWhenSettled(run, { pids }))) {
      console.error(`Couldn't remove ${run}`)
    }
  }

  return made
}

/**
The scenes file and the scenes asked for, from `tsoundkit-shots`'s
arguments: a first argument ending in .mjs or .js is the file, and the
rest are scene names.
*/
export const readShotsArguments = (
  arguments_: string[]
): { file: string; only: string[] } => {
  const [first, ...rest] = arguments_
  return first !== undefined && /\.[cm]?js$/v.test(first)
    ? { file: first, only: rest }
    : { file: path.join('scripts', 'scenes.mjs'), only: arguments_ }
}

/**
Reads a scenes file and checks it. The app's folder is the nearest folder
above it with a package.json.
*/
export const loadScenes = async (
  file: string
): Promise<ScenesFile & { root: string }> => {
  const absolute = path.resolve(file)
  if (!fs.existsSync(absolute)) {
    throw new ShotsError([`There's no scenes file at ${file}`])
  }

  const exports = (await import(pathToFileURL(absolute).href)) as Record<
    string,
    unknown
  >
  const problems = scenesProblems(exports)
  if (problems.length > 0) {
    throw new ShotsError(problems.map((problem) => `${file}: ${problem}`))
  }

  let root = path.dirname(absolute)
  while (
    !fs.existsSync(path.join(root, 'package.json')) &&
    path.dirname(root) !== root
  ) {
    root = path.dirname(root)
  }

  return { ...(exports as ScenesFile), root }
}
