import type { HelpEntry, HelpSection } from './ink.js'
import {
  applyKeysSetting,
  type KeyMap,
  type ResolveKeysOptions,
} from './keymap.js'
import { filePlayers, streamPlayers } from './players.js'
import { loadSettings, MAX_PLAYER_BUFFER, sharedSettings } from './settings.js'
import { cellWidth } from './text.js'

/*
The paragraphs every app's `--help` text shares, worded once. Each returns
the paragraph as the help text writes it: the title indented by two spaces,
the text under it by four, wrapped to `HELP_TEXT_WIDTH`, with no blank line
before or after.
*/

/**
How wide a line of `--help` text is at most, indent counted.
*/
export const HELP_TEXT_WIDTH = 76

const TITLE_INDENT = '  '
const TEXT_INDENT = ' '.repeat(4)

const listOf = (words: readonly string[], last: string): string =>
  words.length <= 1
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)!}`

/**
Joins words with commas and "or" before the last: "a, b or c".
*/
export const orList = (words: readonly string[]): string => listOf(words, 'or')

/**
Joins words with commas and "and" before the last: "a, b and c".
*/
export const andList = (words: readonly string[]): string =>
  listOf(words, 'and')

/**
Wraps text at spaces into lines of at most `width` cells, a word longer
than that on a line of its own.
*/
export const wrapWords = (text: string, width: number): string[] => {
  const lines: string[] = []
  let line = ''
  // Only plain spaces and line breaks break: text kept whole with
  // `keepWhole` has no-break spaces.
  for (const word of text.split(/[\t\n ]+/v)) {
    if (word === '') {
      continue
    }

    if (line === '') {
      line = word
    } else if (cellWidth(line) + 1 + cellWidth(word) <= width) {
      line += ` ${word}`
    } else {
      lines.push(line)
      line = word
    }
  }

  if (line !== '') {
    lines.push(line)
  }

  return lines
}

const NO_BREAK = '\u{A0}'

/**
Text a paragraph never breaks, such as a path with spaces in it ("~/Library/
Application Support/tbass/settings.json"): its spaces become no-break
spaces, which `helpParagraph` writes as plain spaces again.
*/
export const keepWhole = (text: string): string =>
  text.replaceAll(' ', () => NO_BREAK)

/**
A `--help` paragraph: its title, then its text wrapped under it. Text passed
through `keepWhole` stays on one line.

```ts
helpParagraph('Recording', 'tSampler records through a program on your PATH.')
// '  Recording\n    tSampler records through a program on your PATH.'
```
*/
export const helpParagraph = (
  title: string,
  text: string,
  width = HELP_TEXT_WIDTH
): string =>
  [
    `${TITLE_INDENT}${title}`,
    ...wrapWords(text, width - TEXT_INDENT.length).map(
      (line) => `${TEXT_INDENT}${line.replaceAll(NO_BREAK, ' ')}`
    ),
  ].join('\n')

const playerLabel = (name: string): string =>
  name === 'sox' ? 'SoX (play)' : name

/**
The players an app streams its sound to, by where they run, from
`streamPlayers`: "pacat or aplay on Linux, SoX (play) or ffplay anywhere".
*/
export const streamPlayersText = (): string => {
  const everywhere = () => true
  const names = (platform: NodeJS.Platform) =>
    streamPlayers(platform, 'tSoundKit', { isInstalled: everywhere }).map(
      (player) => player.name
    )
  const linux = names('linux')
  const anywhere = names('darwin').filter((name) => linux.includes(name))
  const linuxOnly = linux.filter((name) => !anywhere.includes(name))
  return [
    linuxOnly.length > 0 &&
      `${orList(linuxOnly.map((name) => playerLabel(name)))} on Linux`,
    anywhere.length > 0 &&
      `${orList(anywhere.map((name) => playerLabel(name)))} anywhere`,
  ]
    .filter((part) => part !== false)
    .join(', ')
}

/**
The players an app plays each sound through as a file when no stream
player is there, from `filePlayers`: "afplay (macOS), pw-play/paplay (Linux)
or PowerShell (Windows)".
*/
export const filePlayersText = (): string => {
  const on = (platform: NodeJS.Platform, label: string) =>
    `${filePlayers(platform)
      .map((player) => player.name)
      .join('/')} (${label})`
  return orList([
    on('darwin', 'macOS'),
    on('linux', 'Linux'),
    on('win32', 'Windows'),
  ])
}

/**
What to install for the best sound, on each platform.
*/
export const SOX_INSTALL_TEXT =
  'Install SoX for the best sound: brew install sox, apt install sox, or winget install sox.'

export type SoundHelpOptions = {
  /**
  How the app makes its sound: "makes" (the default) or "mixes".
  */
  readonly verb?: string
  /**
  More about the sound, after the players.
  */
  readonly more?: string
  /**
  For an app that plays each sound through a file player when there is no
  stream player: what it plays ("hit", "note"), and what to say after the
  players, such as `after: ", with looser timing"`.
  */
  readonly files?: { readonly each: string; readonly after?: string }
  /**
  Whether to say how to install SoX. True by default.
  */
  readonly install?: boolean
}

/**
The "Sound" paragraph: how the app plays its sound, through which players,
and what to install.

```ts
soundHelpText('tBass')
//   Sound
//     tBass makes its own audio and streams it to a player on your PATH:
//     pacat or aplay on Linux, SoX (play) or ffplay anywhere. Install SoX
//     for the best sound: brew install sox, apt install sox, or winget
//     install sox.
```
*/
export const soundHelpText = (
  app: string,
  { verb = 'makes', more, files, install = true }: SoundHelpOptions = {}
): string =>
  helpParagraph(
    'Sound',
    [
      `${app} ${verb} its own audio and streams it to a player on your PATH: ${streamPlayersText()}.`,
      more,
      files &&
        `Without one it plays each ${files.each} through ${filePlayersText()}${files.after ?? ''}.`,
      install && SOX_INSTALL_TEXT,
    ]
      .filter((part) => typeof part === 'string' && part !== '')
      .join(' ')
  )

/**
The terminals that report key releases, for the help text: "a terminal that
reports key releases (kitty keyboard protocol): kitty, Ghostty, …".
*/
export const KEY_RELEASE_TERMINALS =
  'a terminal that reports key releases (kitty keyboard protocol): kitty, Ghostty, WezTerm, iTerm2, Alacritty, foot, Windows Terminal 1.25+ or VS Code'

/**
A paragraph on key releases: `lead`, such as "A note sounds for as long as
you hold its key in", then `KEY_RELEASE_TERMINALS`, then that releases are
estimated elsewhere, and `more`.
*/
export const keyReleaseHelpText = (
  title: string,
  lead: string,
  more?: string
): string =>
  helpParagraph(
    title,
    `${lead} ${KEY_RELEASE_TERMINALS}. Elsewhere releases are estimated.${more === undefined ? '' : ` ${more}`}`
  )

/**
The apps that play in time with each other with `--sync`.
*/
export const SYNC_APPS: readonly string[] = [
  'tPiano',
  'tDrums',
  'tBand',
  'tBass',
  'tSynth',
]

export type SyncPartnersOptions = {
  /**
  Also say the app can sync with another copy of itself: "tPiano, tDrums,
  tBand, tSynth or a second tBass". Default false.
  */
  readonly self?: boolean
}

/**
The other apps that sync, for an app's `--sync` flag: "tPiano, tDrums,
tBand or tSynth" for tBass.
*/
export const syncPartnersText = (
  app: string,
  { self = false }: SyncPartnersOptions = {}
): string =>
  orList([
    ...SYNC_APPS.filter((each) => each !== app),
    ...(self ? [`a second ${app}`] : []),
  ])

export type SyncHelpOptions = {
  /**
  What happens on the leader's next bar. "play starts on the next bar" by
  default.
  */
  readonly starts?: string
  /**
  More, after the shared sentences.
  */
  readonly more?: string
}

/**
The "Playing together" paragraph: start the apps with `--sync`, the app
first, the first one leads, play starts on the next bar, and a tempo change
reaches every app.
*/
export const syncHelpText = (
  app: string,
  { starts = 'play starts on the next bar', more }: SyncHelpOptions = {}
): string =>
  helpParagraph(
    'Playing together',
    [
      `Start ${orList([app, ...SYNC_APPS.filter((each) => each !== app)])} with --sync in separate terminals.`,
      `The first one leads and the others follow its beat; ${starts}, and a tempo change in any of them reaches all of them.`,
      more,
    ]
      .filter((part) => part !== undefined)
      .join(' ')
  )

export type SettingsHelpOptions = {
  /**
  Where the settings file is.
  */
  readonly file: string
  /**
  The flags the file can give defaults for, without dashes, in the order
  to name them.
  */
  readonly flags: readonly string[]
  /**
  A short example of the file, such as `{"output": "sox", "latency": 0.06}`.
  */
  readonly example?: string
  /**
  The app's own settings, said after the example.
  */
  readonly more?: string
  /**
  Which shared settings the app reads: `theme`, `playerBuffer` and `keys`,
  all true by default.
  */
  readonly theme?: boolean
  readonly playerBuffer?: boolean
  readonly keys?: boolean
  /**
  The example for the `keys` setting: a shared action of this app and the
  key to move it to. Default `{ action: 'record', key: 'Ctrl+R' }`, which
  suits an app that records; pick one the app has, such as
  `{ action: 'loop', key: 'Ctrl+L' }`.
  */
  readonly keysExample?: { readonly action: string; readonly key: string }
  /**
  Whether this help lists the keys the `keys` setting moved, as it does
  when built with `boundKeysHelp`. Default false: it lists the default keys,
  and says so.
  */
  readonly boundKeys?: boolean
}

/**
The "Settings" paragraph for an app whose settings file gives defaults for
its flags: which flags, where the file is, the app's own settings, the
shared `theme`, `playerBuffer` and `keys` settings, and that flags typed on
the command line win.
*/
export const settingsHelpText = ({
  file,
  flags,
  example = '{"output": "sox", "latency": 0.06}',
  more,
  theme = true,
  playerBuffer = true,
  keys = true,
  keysExample = { action: 'record', key: 'Ctrl+R' },
  boundKeys = false,
}: SettingsHelpOptions): string =>
  helpParagraph(
    'Settings',
    [
      `Defaults for ${andList(flags.map((flag) => `--${flag}`))} can be kept in ${keepWhole(file)} as JSON, e.g. ${example}.`,
      more,
      theme &&
        '"theme" is auto (read the terminal\'s background), dark or light.',
      playerBuffer &&
        `"playerBuffer" (1-${MAX_PLAYER_BUFFER}) makes the player's buffer bigger for fewer dropouts.`,
      keys &&
        `"keys" changes which key does a shared action, e.g. {"keys": {${JSON.stringify(keysExample.action)}: ${JSON.stringify(keysExample.key)}}}. ${boundKeys ? 'This help lists the keys as it sets them.' : 'This help lists the default keys.'}`,
      'Flags typed on the command line win.',
    ]
      .filter((part) => typeof part === 'string' && part !== '')
      .join(' ')
  )

const entryOf = (entry: HelpEntry): readonly [string, string] =>
  Array.isArray(entry)
    ? (entry as readonly [string, string])
    : [(entry as { keys: string }).keys, (entry as { label: string }).label]

const sectionOf = (
  section: HelpSection
): readonly [string, readonly HelpEntry[]] =>
  Array.isArray(section)
    ? (section as readonly [string, readonly HelpEntry[]])
    : [
        (section as { title: string }).title,
        (section as { rows: readonly HelpEntry[] }).rows,
      ]

export type KeysHelpOptions = {
  /**
  How wide the keys column is. 17 by default. Keys as wide or wider go on a
  line of their own, with what they do under them.
  */
  readonly keyWidth?: number
}

/**
One key in the `--help` text: the keys, padded to the column, and what
they do.
*/
export const keyHelpLine = (
  keys: string,
  label: string,
  keyWidth = 17
): string =>
  cellWidth(keys) < keyWidth
    ? `${TEXT_INDENT}${keys}${' '.repeat(keyWidth - cellWidth(keys))}${label}`
    : `${TEXT_INDENT}${keys}\n${TEXT_INDENT}${' '.repeat(keyWidth)}${label}`

/**
Every key, for the `--help` text: a "Keys: play" paragraph for each group,
each after a blank line, as the help screen groups them.

```ts
`…
  Colors
    Set NO_COLOR to draw without colors.
${keysHelpText(helpSections())}
`
```
*/
export const keysHelpText = (
  sections: readonly HelpSection[],
  { keyWidth = 17 }: KeysHelpOptions = {}
): string =>
  sections
    .map((section) => {
      const [title, rows] = sectionOf(section)
      return `\n${TITLE_INDENT}Keys: ${title.toLowerCase()}\n${rows
        .map((row) => {
          const [keys, label] = entryOf(row)
          return keyHelpLine(keys, label, keyWidth)
        })
        .join('\n')}`
    })
    .join('\n')

export type BoundKeysHelpOptions = ResolveKeysOptions & {
  /**
  The app's settings file, whose `keys` setting the help follows. It is
  also the `source` problems name, unless `source` is given.
  */
  readonly file: string
}

const KEYS_SETTING = sharedSettings(['keys'])

/**
The `--help` text with the keys the user bound, for `readFlags`' `help`:
a function that reads the `keys` setting in `file`, applies it to `map`
with `applyKeysSetting` as the app does on start (so `own` and `app` are
the ones the app passes there), and then builds the text with `text(map)`.
It reads only that one setting, and opens no sound or terminal.

Where the file can't be read, isn't JSON, or its `keys` setting can't be
used, the help lists the default keys, with one line at the end that says
why: `! … isn't valid JSON, so it was skipped. This help lists the default
keys.` A binding the app turns down keeps its default key, and its problem
is a line at the end too, as the app shows it on start. It never throws for
the settings.

```ts
const cli = readFlags(
  (_argv, help = '') => meow(help, { importMeta: import.meta, flags: FLAGS }),
  {
    ...LAUNCH,
    help: boundKeysHelp(KEYS, { file: defaultSettingsPath(), own: APP_KEYS, app: 'tBass' }, () => helpText()),
  }
)
```

`map` is changed in place, as `applyKeysSetting` does; the app applies the
setting again on start, from the map's defaults.
*/
export const boundKeysHelp =
  <M extends Partial<KeyMap>>(
    map: M,
    { file, source = file, ...options }: BoundKeysHelpOptions,
    text: (map: M) => string
  ): (() => string) =>
  () => {
    let notes: string[]
    try {
      const { values, problems } = loadSettings(file, KEYS_SETTING.schema, {
        checks: KEYS_SETTING.checks,
      })
      notes =
        problems.length > 0
          ? problems.map(
              (problem) => `${problem}. This help lists the default keys.`
            )
          : applyKeysSetting(map, values.keys, { ...options, source })
    } catch (error) {
      notes = [
        `Couldn't read the "keys" setting in ${file} (${(error as Error).message}). This help lists the default keys.`,
      ]
    }

    const help = text(map)
    return notes.length === 0
      ? help
      : `${help.trimEnd()}\n\n${notes.map((note) => `${TITLE_INDENT}! ${note}`).join('\n')}\n`
  }
