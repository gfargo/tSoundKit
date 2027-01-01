import process from 'node:process'
import {
  launchProblem,
  type LaunchFlags,
  type LaunchOptions,
} from './launch.js'

// This module must not import React or Ink: `runBin` sets NODE_ENV before
// the app's own code loads them.

/**
What an app tells the launch check about itself: its command name, the
commands that work in a script, and the flags it gives meow. Most apps keep
this as `LAUNCH` next to their `FLAGS`.
*/
export type AppLaunch = Omit<
  LaunchOptions,
  'words' | 'stdinIsTerminal' | 'stdoutIsTerminal'
>

/**
What `readFlags` takes about the app: `AppLaunch`, and the `--help` text
as a function, built only when `--help` is asked for. Building it can read
the settings file, so the help names the keys the user bound (see
`boundKeysHelp` in `help-text`), and a start without `--help` never builds
it.
*/
export type FlagsLaunch = AppLaunch & {
  readonly help?: () => string
}

/**
Where `readFlags` and `checkTerminal` print and how they stop. Tests replace
it; apps leave it out.
*/
export type CliIo = {
  /**
  The command-line words, without `node` and the script.
  */
  words: readonly string[]
  stdinIsTerminal: boolean
  stdoutIsTerminal: boolean
  error: (line: string) => void
  exit: (code: number) => never
}

const processIo = (): CliIo => ({
  words: process.argv.slice(2),
  stdinIsTerminal: process.stdin.isTTY === true,
  stdoutIsTerminal: process.stdout.isTTY === true,
  error(line) {
    console.error(line)
  },
  // eslint-disable-next-line unicorn/no-process-exit -- this is the command line's own exit
  exit: (code) => process.exit(code),
})

/**
The exit code for a command line that can't be read, as meow and most
command-line tools use.
*/
export const USAGE_EXIT_CODE = 2

const camelCase = (name: string): string =>
  name.replaceAll(/-(?<letter>[^\-])/gv, (_match, letter: string) =>
    letter.toUpperCase()
  )

/**
The flag as it's typed: `--slice-mode` for `sliceMode` (or `slice-mode`),
and `-t` for a one-letter short flag.
*/
export const flagName = (name: string): string =>
  name.length === 1
    ? `-${name}`
    : `--${name.replaceAll(/\p{Uppercase_Letter}/gv, (letter) => `-${letter.toLowerCase()}`)}`

/**
What to say when meow stopped on a flag typed more than once, named the way
it is typed: `--tempo can be given only once`. Nothing for any other error.
*/
export const repeatedFlagProblem = (error: unknown): string | undefined => {
  const name =
    error instanceof Error
      ? /^The flag --(?<name>\S+) can only be set once\.$/v.exec(error.message)
          ?.groups?.['name']
      : undefined
  return name === undefined
    ? undefined
    : `${flagName(name)} can be given only once`
}

const choicesProblem = (message: string): string | undefined => {
  const unknown =
    /^Unknown values? for flag `(?<flag>[^`]+)`: .*Value must be one of: \[(?<choices>.*)\]$/v.exec(
      message
    )
  if (unknown?.groups !== undefined) {
    return `${unknown.groups['flag']} must be one of: ${unknown.groups['choices']!.replaceAll('`', '')}`
  }

  const missing =
    /^Flag `(?<flag>[^`]+)` has no value\. Value must be one of: \[(?<choices>.*)\]$/v.exec(
      message
    )
  return missing?.groups === undefined
    ? undefined
    : `${missing.groups['flag']} needs a value, one of: ${missing.groups['choices']!.replaceAll('`', '')}`
}

/**
The one line to print for an error meow throws while reading the command
line: a flag typed twice, or a value outside a flag's `choices`. Nothing
for any other error, which is a bug rather than a typing mistake.
*/
export const parseProblem = (error: unknown): string | undefined => {
  if (!(error instanceof Error)) {
    return undefined
  }

  return (
    repeatedFlagProblem(error) ??
    error.message
      .split('\n')
      .map((line) => choicesProblem(line))
      .find(Boolean)
  )
}

/**
The keys meow fills in for these flags: each name and alias in camel case,
each short flag, and the flags meow adds itself.
*/
const knownKeys = (flags: LaunchFlags): Set<string> => {
  const keys = new Set(['help', 'version', '--'])
  for (const [name, flag] of Object.entries(flags)) {
    for (const longName of [name, ...(flag.aliases ?? [])]) {
      keys.add(longName)
      keys.add(camelCase(longName))
    }

    if (flag.shortFlag !== undefined) {
      keys.add(flag.shortFlag)
    }
  }

  return keys
}

/**
The word on the command line that set this key, as typed: `--tmepo`,
`--no-colour` or `-x`. Words after `--` are plain.
*/
const typedAs = (key: string, words: readonly string[]): string => {
  for (const word of words) {
    if (word === '--') {
      break
    }

    if (word.startsWith('--')) {
      const name = word.slice(2).split('=', 1)[0]!
      const positive = name.startsWith('no-') ? name.slice(3) : name
      if ([name, positive].some((each) => camelCase(each) === key)) {
        return `--${name}`
      }
    } else if (
      key.length === 1 &&
      word.startsWith('-') &&
      word.slice(1).includes(key)
    ) {
      return `-${key}`
    }
  }

  return flagName(key)
}

/**
The flags typed that the app doesn't have, as typed, from meow's
`unnormalizedFlags` (or `flags`) read with unknown flags allowed.
*/
export const unknownFlagsOf = (
  parsed: Readonly<Record<string, unknown>>,
  flags: LaunchFlags,
  words: readonly string[]
): string[] => {
  const known = knownKeys(flags)
  const unknown = new Set<string>()
  for (const key of Object.keys(parsed)) {
    if (!known.has(key) && !known.has(camelCase(key))) {
      unknown.add(typedAs(key, words))
    }
  }

  return [...unknown]
}

/**
The flags whose value can be `off`, which `--no-midi` and `--no-key` say too.
*/
const TURNED_OFF = new Set(['midi', 'key'])

/**
What meow makes of `--no-midi` is false, where the app expects text. Those that
can be off are, and the first that can't be is named.
*/
const readNegated = <T extends ParsedCli>(
  cli: T,
  flags: LaunchFlags
): { readonly cli: T; readonly problem?: string } => {
  const negated = Object.entries(flags)
    .filter(
      ([name, { type }]) => type === 'string' && cli.flags[name] === false
    )
    .map(([name]) => name)
  const wrong = negated.find((name) => !TURNED_OFF.has(name))
  return negated.length === 0
    ? { cli }
    : {
        cli: {
          ...cli,
          flags: {
            ...cli.flags,
            ...Object.fromEntries(negated.map((name) => [name, 'off'])),
          },
        },
        ...(wrong !== undefined && {
          problem: `${flagName(wrong)} needs a value, so there is no --no-${flagName(wrong).slice(2)}`,
        }),
      }
}

/**
How many letters to add, drop or change to make `a` into `b`.
*/
const editsBetween = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (const [index, letter] of [...a].entries()) {
    const next = [index + 1]
    for (const [at, other] of [...b].entries()) {
      next.push(
        Math.min(
          next[at]! + 1,
          row[at + 1]! + 1,
          row[at]! + (letter === other ? 0 : 1)
        )
      )
    }

    row = next
  }

  return row[b.length]!
}

/**
The flag closest to one the app doesn't have, `--tempo` for `--tmepo`, when
one is at most two letters away and more than half the same.
*/
const meantFlag = (typed: string, flags: LaunchFlags): string | undefined => {
  if (!typed.startsWith('--')) {
    return undefined
  }

  const word = typed.slice(2).toLowerCase()
  const [best] = [...Object.keys(flags), 'help', 'version']
    .map((key) => {
      const flag = flagName(key)
      return { flag, edits: editsBetween(word, flag.slice(2)) }
    })
    .filter(({ flag, edits }) => edits <= 2 && edits < (flag.length - 2) / 2)
    .toSorted((a, b) => a.edits - b.edits)
  return best?.flag
}

/**
What to say about flags the app doesn't have: `Unknown flag --tmepo. Did you
mean --tempo? Run tbass --help`, or nothing when there are none. The guess
needs the app's `flags`.
*/
export const unknownFlagProblem = (
  unknown: readonly string[],
  name?: string,
  flags: LaunchFlags = {}
): string | undefined => {
  if (unknown.length === 0) {
    return undefined
  }

  const list = `Unknown flag${unknown.length === 1 ? '' : 's'} ${unknown.join(', ')}`
  const meant = unknown.length === 1 ? meantFlag(unknown[0]!, flags) : undefined
  const hint = meant === undefined ? '' : `. Did you mean ${meant}?`
  if (name === undefined) {
    return `${list}${hint}`
  }

  return `${list}${hint === '' ? '.' : hint} Run ${name} --help`
}

/**
What meow returns, as far as `readFlags` reads it.
*/
export type ParsedCli = {
  readonly flags: Readonly<Record<string, unknown>>
  readonly unnormalizedFlags?: Readonly<Record<string, unknown>>
  readonly showHelp?: (exitCode?: number) => void
  readonly showVersion?: () => void
}

/**
`--help` or `--version` if either is among the words before `--`, `--help`
first.
*/
const helpOrVersion = (
  words: readonly string[]
): '--help' | '--version' | undefined => {
  const end = words.indexOf('--')
  const before = end === -1 ? words : words.slice(0, end)
  return (['--help', '--version'] as const).find((word) =>
    before.includes(word)
  )
}

/**
Show the help or the version for `word`, as meow does for a command line
that is that word alone. True when it was shown.
*/
const showOnly = <T extends ParsedCli>(
  cli: T,
  word: '--help' | '--version'
): boolean => {
  if (word === '--help' && cli.showHelp !== undefined) {
    cli.showHelp(0)
    return true
  }

  if (word === '--version' && cli.showVersion !== undefined) {
    cli.showVersion()
    return true
  }

  return false
}

/**
Read the command line again as `word` alone, for the help or the version
when the whole line can't be read. `parse` gets the words; one that leaves
them to meow reads `process.argv`, which holds them for the call.
*/
const parseOnly = <T extends ParsedCli>(
  parse: (argv?: readonly string[], help?: string) => T,
  word: '--help' | '--version',
  help: string | undefined
): T | undefined => {
  const saved = process.argv
  process.argv = [...saved.slice(0, 2), word]
  try {
    return parse([word], help)
  } catch {
    return undefined
  } finally {
    process.argv = saved
  }
}

/**
Read the command line with `parse`, which calls meow, so that a mistake in
it ends in one line and exit code 2 rather than a stack trace:

- a flag typed twice (meow 14 throws for `-t 1 -t 2`);
- a value outside a flag's `choices`;
- with `launch` given, `--no-` before a flag that takes text. `--no-midi` and
  `--no-key` are read as `off`;
- with `launch` given, a flag the app doesn't have. Leave meow's
  `allowUnknownFlags` at its default (allowed): meow's own report takes two
  lines and doesn't name the app.

With `launch` given, `--help` or `--version` anywhere before `--` prints
the help or the version, as `launchProblem` expects; meow on its own reads
them only when they're the only word. They win over every mistake above:
`tbass --tmepo 1 --help` prints the help. Where meow can't read the line
at all, `parse` is called again for `--help` (or `--version`) alone: it is
given those words, and `process.argv` holds them for the call, so a `parse`
that leaves `argv` to meow works too.

With `launch.help` given, the help text is built only for `--help`, and
`parse` gets it as its second argument, to give meow: the whole text when
`--help` is on the line, and an empty one otherwise, so a plain start
doesn't build it.

```ts
readFlags((_argv, help = '') => meow(help, { importMeta: import.meta, flags: FLAGS }), {
  ...LAUNCH,
  help: () => helpText(),
})
```

Call `checkTerminal(launch)` after the app's own flag checks, so that a
mistyped flag in a script is named as such and not as a missing terminal.
*/
export const readFlags = <T extends ParsedCli>(
  parse: (argv?: readonly string[], help?: string) => T,
  launch?: FlagsLaunch,
  io: CliIo = processIo()
): T => {
  const word = launch === undefined ? undefined : helpOrVersion(io.words)
  const help =
    launch?.help === undefined
      ? undefined
      : word === '--help'
        ? launch.help()
        : ''
  let cli: T
  try {
    cli = parse(undefined, help)
  } catch (error) {
    const problem = parseProblem(error)
    if (problem === undefined) {
      throw error
    }

    const only = word === undefined ? undefined : parseOnly(parse, word, help)
    if (only !== undefined && word !== undefined && showOnly(only, word)) {
      return only
    }

    io.error(problem)
    return io.exit(USAGE_EXIT_CODE)
  }

  if (launch === undefined) {
    return cli
  }

  if (
    (cli.flags['help'] === true && showOnly(cli, '--help')) ||
    (cli.flags['version'] === true && showOnly(cli, '--version'))
  ) {
    return cli
  }

  const unknown = unknownFlagProblem(
    unknownFlagsOf(
      cli.unnormalizedFlags ?? cli.flags,
      launch.flags ?? {},
      io.words
    ),
    launch.name,
    launch.flags
  )
  if (unknown !== undefined) {
    io.error(unknown)
    return io.exit(USAGE_EXIT_CODE)
  }

  const read = readNegated(cli, launch.flags ?? {})
  if (read.problem !== undefined) {
    io.error(read.problem)
    return io.exit(USAGE_EXIT_CODE)
  }

  return read.cli
}

/**
Stop with the launch check's problem, `tbass needs an interactive terminal`
and exit code 1, when these words open the full-screen app and stdin or
stdout isn't a terminal. Call it after the flags are read and checked, and
before anything that draws or plays.
*/
export const checkTerminal = (
  launch: AppLaunch,
  io: CliIo = processIo()
): void => {
  const problem = launchProblem({
    ...launch,
    words: io.words,
    stdinIsTerminal: io.stdinIsTerminal,
    stdoutIsTerminal: io.stdoutIsTerminal,
  })
  if (problem === undefined) {
    return
  }

  io.error(problem)
  io.exit(1)
}

/**
The whole of an app's `bin.ts`:

```ts
#!/usr/bin/env node
import { runBin } from '@gfargo/tsoundkit/cli'

await runBin(() => import('./cli.js'))
```

React runs in production mode unless NODE_ENV says otherwise; tests import
the app directly and keep development mode. `load` imports the command line,
which reads its flags and then calls `checkTerminal`.

Given `launch`, the terminal is checked here first, before the flags, as
the apps' bin.ts files did before `checkTerminal`.
*/
export const runBin = async (
  load: () => Promise<unknown>,
  launch?: AppLaunch,
  io?: CliIo
): Promise<void> => {
  process.env['NODE_ENV'] ??= 'production'
  const { words, stdinIsTerminal, stdoutIsTerminal, error } = io ?? processIo()
  const problem =
    launch === undefined
      ? undefined
      : launchProblem({ ...launch, words, stdinIsTerminal, stdoutIsTerminal })
  if (problem !== undefined) {
    error(problem)
    process.exitCode = 1
    return
  }

  await load()
}

/**
The problem with a flag's value, as `--name reason`, or nothing when the
value is fine or wasn't typed. `reason` is the check the settings file uses
for the same thing, so the two give the same words. `name` may be camel
case: `countIn` is `--count-in`.
*/
export const flagProblem = <T>(
  name: string,
  value: T | undefined,
  reason: (value: T) => string | undefined
): string | undefined => {
  const why = value === undefined ? undefined : reason(value)
  return why === undefined ? undefined : `${flagName(name)} ${why}`
}

/**
Why a value isn't a whole number from `min` to `max`, worded to follow a
name, such as `must be a whole number from 1 to 16`, or nothing when it is.
With a `unit`, it goes after "number of": `must be a whole number of bars
from 0 to 2`. With no `max`: `must be a whole number from 1 up`.
*/
export const wholeNumberReason = (
  value: number,
  min: number,
  max = Infinity,
  unit?: string
): string | undefined => {
  if (Number.isSafeInteger(value) && value >= min && value <= max) {
    return undefined
  }

  const kind =
    unit === undefined ? 'a whole number' : `a whole number of ${unit}`
  return max === Infinity
    ? `must be ${kind} from ${min} up`
    : `must be ${kind} from ${min} to ${max}`
}

/**
The problem with a whole-number flag, such as `--pattern must be a whole
number from 1 to 8`, or nothing when it's fine or wasn't typed.
*/
export const wholeNumberProblem = (
  name: string,
  value: number | undefined,
  min: number,
  max = Infinity,
  unit?: string
): string | undefined =>
  flagProblem(name, value, (number) =>
    wholeNumberReason(number, min, max, unit)
  )
