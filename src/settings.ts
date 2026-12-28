import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { keepAside, writeFileAtomic } from './autosave.js'
import { keysSettingReason } from './keymap.js'
import { midiReason } from './midi-input.js'
import { splitCommand } from './players.js'

/**
A settings file per app, so options like the player and the output latency
don't have to be typed on every start. Each app keeps its own file in its own
config folder; flags typed on the command line still win over it.
*/

export const SETTINGS_FILE = 'settings.json'

export type ConfigPlaceOptions = {
  environment?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  home?: string
}

/**
The environment variable that moves every app's config folder, for tests,
portable installs and separate profiles: each app then keeps its files in
`$TSOUNDKIT_CONFIG_DIR/app`.
*/
export const CONFIG_DIR_VARIABLE = 'TSOUNDKIT_CONFIG_DIR'

/**
The folder an app keeps its files in: `$TSOUNDKIT_CONFIG_DIR/app` where that
is set to an absolute path, then `$XDG_CONFIG_HOME/app` where that is
set to an absolute path (a relative one is ignored, as the XDG spec says),
otherwise `%APPDATA%\app` on Windows, `~/Library/Application
Support/app` on macOS and `~/.config/app` elsewhere.
*/
export const configDirectory = (
  app: string,
  {
    environment = process.env,
    platform = process.platform,
    home = os.homedir(),
  }: ConfigPlaceOptions = {}
): string => {
  const paths = platform === 'win32' ? path.win32 : path.posix
  const { join } = paths
  const override = environment[CONFIG_DIR_VARIABLE]
  if (override !== undefined && override !== '' && paths.isAbsolute(override)) {
    return join(override, app)
  }

  const xdg = environment['XDG_CONFIG_HOME']
  if (xdg !== undefined && xdg !== '' && paths.isAbsolute(xdg)) {
    return join(xdg, app)
  }

  const appData = environment['APPDATA']
  if (platform === 'win32') {
    const roaming =
      appData !== undefined && paths.isAbsolute(appData)
        ? appData
        : join(home, 'AppData', 'Roaming')
    return join(roaming, app)
  }

  return platform === 'darwin'
    ? join(home, 'Library', 'Application Support', app)
    : join(home, '.config', app)
}

/**
Where an app's settings file is.
*/
export const settingsPath = (
  app: string,
  options?: ConfigPlaceOptions
): string => {
  const directory = configDirectory(app, options)
  return (options?.platform ?? process.platform) === 'win32'
    ? path.win32.join(directory, SETTINGS_FILE)
    : path.posix.join(directory, SETTINGS_FILE)
}

/**
The kinds of value a setting holds. `object` is a JSON object, such as the
`keys` setting's actions and keys.
*/
export type SettingType = 'string' | 'number' | 'boolean' | 'object'

/**
The settings an app reads, by name, with the kind of value each holds.
Anything else in the file is left alone and not read.
*/
export type SettingsSchema = Record<string, SettingType>

/**
The settings every app has shared from the start: the sound output, the
commands that play raw audio or a .wav file, and the output latency in
seconds. Newer shared settings are in `ALL_SHARED_SETTINGS` and stay out of
this one, so an app that spreads it, or checks every name in it, reads and
builds the same as before.
*/
export const SHARED_SETTINGS = {
  output: 'string',
  stream: 'string',
  player: 'string',
  latency: 'number',
} as const satisfies SettingsSchema

/**
Every shared setting: `SHARED_SETTINGS`, how much bigger to make the
player's buffer (`playerBuffer`, passed to `streamPlayers` as
`bufferScale`), the user's own keys for the shared actions (`keys`,
read with `resolveKeyMap` from `keymap`), the folder exports go in
(`exportFolder`, made a full path by `loadSettings`), and which MIDI devices,
or parts of them, play the app (`midi`, passed to `openMidiInput` as `want`). An app takes the
newer ones by name, from here or with `sharedSettings`.
*/
export const ALL_SHARED_SETTINGS = {
  ...SHARED_SETTINGS,
  playerBuffer: 'number',
  keys: 'object',
  exportFolder: 'string',
  midi: 'string',
} as const satisfies SettingsSchema

/**
The shared settings that name a folder. `loadSettings` makes each a full
path, with `settingFolder`, before its check sees it.
*/
export const FOLDER_SETTINGS = ['exportFolder'] as const

/**
A folder named in a settings file, as a full path: `~` is the home folder,
and a relative path starts from the settings file's own folder, so it means
the same wherever the app is started.
*/
export const settingFolder = (
  value: string,
  file: string,
  { home = os.homedir() }: { readonly home?: string } = {}
): string => {
  const fromHome =
    value === '~' || value.startsWith('~/') || value.startsWith('~\\')
  return fromHome
    ? path.join(home, value.slice(1))
    : path.resolve(path.dirname(file), value)
}

/**
Why a folder setting can't be used, or undefined: it mustn't be blank.
*/
export const folderReason = (value: string): string | undefined =>
  value.trim() === '' ? 'is empty' : undefined

type ValueOf<T extends SettingType> = T extends 'string'
  ? string
  : T extends 'number'
    ? number
    : T extends 'object'
      ? Readonly<Record<string, unknown>>
      : boolean

export type SettingValues<S extends SettingsSchema> = {
  [K in keyof S]?: ValueOf<S[K]>
}

/**
Why a setting's value can't be used, worded to follow its name, such as
`must be a number from 0 to 2`; undefined when it is fine. It only sees
values of the right kind.
*/
export type SettingCheck<T> = (value: T) => string | undefined

/**
A check for each setting that needs more than the right kind of value.
*/
export type SettingChecks<S extends SettingsSchema> = {
  [K in keyof S]?: SettingCheck<ValueOf<S[K]>>
}

export type LoadSettingsOptions<S extends SettingsSchema> = {
  /**
  Checks to run on the values of the right kind. A value a check turns down
  is named in `problems` and left out, like one of the wrong kind.
  */
  checks?: SettingChecks<S>
  /**
  The app's name, such as `tSynth`. Given it, a shared setting in the file
  that the schema doesn't read is named in `problems` instead of being
  passed over in silence: `"player" in settings.json has no effect in
  tSynth, so it was skipped`. Build the schema from `sharedSettings` with
  the shared settings the app takes. Default none: nothing is said, as
  before.
  */
  app?: string
  /**
  More settings that name a folder, made full paths as `exportFolder` is,
  such as tDrums's `samples`.
  */
  folders?: readonly string[]
  /**
  The home folder, for `~` in a folder setting. `os.homedir()` by default.
  */
  home?: string
}

/**
Most output latency, in seconds, that every app takes from a flag or the
settings file.
*/
export const MAX_LATENCY = 2

/**
Why an output latency can't be used, worded to follow its name, or
undefined when it is fine or not set.
*/
export const latencyReason = (value: number | undefined): string | undefined =>
  value === undefined ||
  (Number.isFinite(value) && value >= 0 && value <= MAX_LATENCY)
    ? undefined
    : `must be a number of seconds from 0 to ${MAX_LATENCY}`

/**
Most the `playerBuffer` setting can be: four times each player's own
buffer. `streamPlayers` takes up to `MAX_BUFFER_SCALE` (8) from code, but
past 4 the delay is long enough to hear on every key.
*/
export const MAX_PLAYER_BUFFER = 4

/**
Why a `playerBuffer` can't be used, worded to follow its name, or undefined
when it is fine or not set. It must be a number from 1 (each player's own
buffer, the default) to `MAX_PLAYER_BUFFER`.
*/
export const playerBufferReason = (
  value: number | undefined
): string | undefined =>
  value === undefined ||
  (Number.isFinite(value) && value >= 1 && value <= MAX_PLAYER_BUFFER)
    ? undefined
    : `must be a number from 1 to ${MAX_PLAYER_BUFFER}`

/**
Checks a latency flag. Returns why it can't be used, such as `--latency
must be a number of seconds from 0 to 2`, or nothing when it is fine or not
set.
*/
export const latencyProblem = (
  value: number | undefined,
  flag = 'latency'
): string | undefined => {
  const reason = latencyReason(value)
  return reason === undefined ? undefined : `--${flag} ${reason}`
}

/**
A check for a number setting that must be from `min` to `max`, and a whole
number when `wholeNumber` is set.
*/
export const rangeCheck =
  (
    min: number,
    max: number,
    { wholeNumber = false }: { wholeNumber?: boolean } = {}
  ): SettingCheck<number> =>
  (value) =>
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!wholeNumber || Number.isSafeInteger(value))
      ? undefined
      : `must be ${wholeNumber ? 'a whole number' : 'a number'} from ${min} to ${max}`

/**
A check for a string setting that must be one of `choices`, exactly as
written there, such as `must be one of: qwerty, azerty`. List the choices in
the order the app shows them.
*/
export const oneOfCheck =
  (choices: readonly string[]): SettingCheck<string> =>
  (value) =>
    choices.includes(value)
      ? undefined
      : `must be one of: ${choices.join(', ')}`

const commandCheck: SettingCheck<string> = (value) => {
  if (value.trim() === '') {
    return 'is empty'
  }

  try {
    splitCommand(value)
    return undefined
  } catch (error) {
    return (error as Error).message
  }
}

/**
Checks for the settings every app shares: `stream` and `player` must be
commands that can be split into words, `latency` must be from 0 to
MAX_LATENCY seconds, `playerBuffer` from 1 to MAX_PLAYER_BUFFER,
`keys` must give each action a key or a list of keys (which keys an app can
use is `resolveKeyMap`'s to say), and `exportFolder` and `midi` mustn't be
blank.
*/
export const SHARED_SETTING_CHECKS = {
  stream: commandCheck,
  player: commandCheck,
  latency: latencyReason,
  playerBuffer: playerBufferReason,
  keys: keysSettingReason,
  exportFolder: folderReason,
  midi: midiReason,
} as const satisfies SettingChecks<typeof ALL_SHARED_SETTINGS>

export type SharedSettingName = keyof typeof ALL_SHARED_SETTINGS

export type SharedSettings<N extends SharedSettingName> = {
  /**
  The shared settings the app takes, for its schema.
  */
  schema: Pick<typeof ALL_SHARED_SETTINGS, N>
  /**
  Their checks, for its `checks`.
  */
  checks: Pick<
    typeof SHARED_SETTING_CHECKS,
    N & keyof typeof SHARED_SETTING_CHECKS
  >
}

/**
The shared settings an app takes, with their checks, so it reads only
those. With `app` given to `loadSettings`, the other shared settings get a
problem saying they have no effect there.

```ts
const shared = sharedSettings(['output', 'stream', 'latency', 'playerBuffer', 'keys'])
loadSettings(
  file,
  { ...shared.schema, tempo: 'number' },
  { checks: { ...shared.checks, tempo: rangeCheck(40, 240) }, app: 'tSynth' }
)
```
*/
export const sharedSettings = <N extends SharedSettingName>(
  takes: readonly N[]
): SharedSettings<N> => {
  const schema: Record<string, SettingType> = {}
  const checks: Record<string, unknown> = {}
  for (const name of takes) {
    schema[name] = ALL_SHARED_SETTINGS[name]
    if (Object.hasOwn(SHARED_SETTING_CHECKS, name)) {
      checks[name] =
        SHARED_SETTING_CHECKS[name as keyof typeof SHARED_SETTING_CHECKS]
    }
  }

  const picked: Record<'schema' | 'checks', unknown> = { schema, checks }
  return picked as SharedSettings<N>
}

export type LoadedSettings<S extends SettingsSchema> = {
  values: SettingValues<S>
  /**
  Everything in the file, read or not, to save back unchanged.
  */
  raw: Record<string, unknown>
  /**
  What was wrong with the file, one line each. A broken file reads as empty.
  */
  problems: string[]
}

/**
Why a value of the wrong JSON kind can't be used, worded to follow its name.
*/
const kindReason: Record<SettingType, string> = {
  number: 'must be a number',
  string: 'must be a string',
  boolean: 'must be true or false',
  object: 'must be a JSON object',
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
The shared settings in the file that the app's schema doesn't read, as
problems.
*/
const unusedShared = (
  inFile: ReadonlyMap<string, unknown>,
  schema: SettingsSchema,
  file: string,
  app: string
): string[] =>
  Object.keys(ALL_SHARED_SETTINGS)
    .filter(
      (name) =>
        inFile.get(name) !== undefined &&
        inFile.get(name) !== null &&
        !Object.hasOwn(schema, name)
    )
    .map(
      (name) =>
        `"${name}" in ${file} has no effect in ${app}, so it was skipped`
    )

/**
A folder setting's value as a full path. A blank one is left for its check
to turn down.
*/
const folderValue = (
  value: unknown,
  file: string,
  home: string | undefined
): unknown =>
  typeof value === 'string' && value.trim() !== ''
    ? settingFolder(value, file, home === undefined ? {} : { home })
    : value

/**
Read the settings an app knows from its settings file. A missing file reads
as empty with no problems; a broken file, a value of the wrong kind or one
that `checks` turns down is named in `problems` and left out, so the app
starts with its defaults. A folder setting (`exportFolder`, and any named
in `folders`) is made a full path with `settingFolder` before its check
sees it.
*/
export const loadSettings = <S extends SettingsSchema>(
  file: string,
  schema: S,
  { checks = {}, app, folders = [], home }: LoadSettingsOptions<S> = {}
): LoadedSettings<S> => {
  const folderNames = new Set<string>([...FOLDER_SETTINGS, ...folders])
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return {
      values: {},
      raw: {},
      problems:
        code === 'ENOENT' ? [] : [`Couldn't read ${file}, so it was skipped`],
    }
  }

  let raw: unknown
  try {
    // Notepad and PowerShell 5 start UTF-8 files with a byte order mark,
    // which JSON.parse doesn't accept.
    raw = JSON.parse(text.replace(/^\u{FEFF}/v, ''))
  } catch {
    return {
      values: {},
      raw: {},
      problems: [`${file} isn't valid JSON, so it was skipped`],
    }
  }

  if (!isObject(raw)) {
    return {
      values: {},
      raw: {},
      problems: [`${file} must be one JSON object, so it was skipped`],
    }
  }

  const values: Record<string, unknown> = {}
  const problems: string[] = []
  const inFile = new Map(Object.entries(raw))
  for (const [name, type] of Object.entries(schema)) {
    let value = inFile.get(name)
    if (value === undefined || value === null) {
      continue
    }

    if (
      (type === 'object' ? !isObject(value) : typeof value !== type) ||
      (type === 'number' && !Number.isFinite(value))
    ) {
      problems.push(
        `"${name}" in ${file} ${kindReason[type]}, so it was skipped`
      )
      continue
    }

    if (folderNames.has(name)) {
      value = folderValue(value, file, home)
    }

    const check = Object.hasOwn(checks, name)
      ? (checks as Record<string, SettingCheck<unknown>>)[name]
      : undefined
    const reason = check?.(value)
    if (reason === undefined) {
      values[name] = value
    } else {
      problems.push(`"${name}" in ${file} ${reason}, so it was skipped`)
    }
  }

  if (app !== undefined) {
    problems.push(...unusedShared(inFile, schema, file, app))
  }

  return { values: values as SettingValues<S>, raw, problems }
}

/**
Write settings to the file, making its folder if needed. The file is
replaced in one step, so a crash never leaves half of it.
*/
export const saveSettings = (
  file: string,
  settings: Record<string, unknown>
): void => {
  writeFileAtomic(file, `${JSON.stringify(settings, undefined, 2)}\n`)
}

/**
Change some settings and keep the rest of the file as it was. A value of
undefined removes that setting.

A file that can't be read as settings, such as one with a typo in its JSON,
is copied aside with `keepAside` before it is replaced, as
`settings.broken-20261218-093005.json` (local time), with `-2` and so on
rather than replacing an earlier copy, so the settings in it aren't lost.
Returns where the copy went, or undefined when none was needed, so the app
can say so. (Earlier versions kept the copy as `settings.json.bak`, written
over each time; one left from then is never read and does no harm.)
*/
export const updateSettings = (
  file: string,
  changes: Record<string, unknown>,
  { now = new Date() }: { now?: Date } = {}
): string | undefined => {
  const { raw, problems } = loadSettings(file, {})
  let backup: string | undefined
  if (problems.length > 0 && fs.existsSync(file)) {
    backup = keepAside(file, now)
  }

  const next = Object.fromEntries(
    Object.entries({ ...raw, ...changes }).filter(
      ([, value]) => value !== undefined
    )
  )
  saveSettings(file, next)
  return backup
}

/**
The options to start with: the app's defaults, then the settings file, then
the flags that were typed. Undefined values don't count, so leave a flag's
default out of the flag parser and pass it here instead.
*/
export const mergeOptions = <T extends Record<string, unknown>>(
  defaults: T,
  ...layers: Array<Partial<T>>
): T => {
  const result: Record<string, unknown> = { ...defaults }
  for (const layer of layers) {
    for (const [name, value] of Object.entries(layer)) {
      if (value !== undefined) {
        result[name] = value
      }
    }
  }

  return result as T
}
