import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { writeFileAtomic } from './autosave.js'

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

export type SettingType = 'string' | 'number' | 'boolean'

/**
The settings an app reads, by name, with the kind of value each holds.
Anything else in the file is left alone and not read.
*/
export type SettingsSchema = Record<string, SettingType>

/**
The settings every app shares: the sound output, the commands that play
raw audio or a .wav file, and the output latency in seconds.
*/
export const SHARED_SETTINGS = {
  output: 'string',
  stream: 'string',
  player: 'string',
  latency: 'number',
} as const satisfies SettingsSchema

type ValueOf<T extends SettingType> = T extends 'string'
  ? string
  : T extends 'number'
    ? number
    : boolean

export type SettingValues<S extends SettingsSchema> = {
  [K in keyof S]?: ValueOf<S[K]>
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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
Read the settings an app knows from its settings file. A missing file reads
as empty with no problems; a broken file or a value of the wrong kind is
named in `problems` and left out, so the app starts with its defaults.
*/
export const loadSettings = <S extends SettingsSchema>(
  file: string,
  schema: S
): LoadedSettings<S> => {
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
      problems: [`${file} should hold one JSON object, so it was skipped`],
    }
  }

  const values: Record<string, unknown> = {}
  const problems: string[] = []
  const inFile = new Map(Object.entries(raw))
  for (const [name, type] of Object.entries(schema)) {
    const value = inFile.get(name)
    if (value === undefined || value === null) {
      continue
    }

    if (
      typeof value === type &&
      (type !== 'number' || Number.isFinite(value))
    ) {
      values[name] = value
    } else {
      problems.push(
        `"${name}" in ${file} should be a ${type}, so it was skipped`
      )
    }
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
is copied to `settings.json.bak` before it is replaced, so the settings in
it aren't lost. Returns where the copy went, or undefined when none was
needed, so the app can say so.
*/
export const updateSettings = (
  file: string,
  changes: Record<string, unknown>
): string | undefined => {
  const { raw, problems } = loadSettings(file, {})
  let backup: string | undefined
  if (problems.length > 0 && fs.existsSync(file)) {
    backup = `${file}.bak`
    fs.copyFileSync(file, backup)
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
