/**
Flags that print something and exit, so they work without a terminal.
*/
const PRINT_FLAGS = new Set(['--help', '--version'])

/**
One flag as the app gives it to meow: its type, short flag and other names.
*/
export type LaunchFlag = {
  readonly type?: string
  readonly shortFlag?: string
  readonly aliases?: readonly string[]
}

/**
The flags the app gives meow, keyed by their camel-case names.
*/
export type LaunchFlags = Readonly<Record<string, LaunchFlag>>

const kebabCase = (name: string): string =>
  name.replaceAll(/(?<=[\da-z])(?=[A-Z])/gv, '-').toLowerCase()

/**
The yes/no flags among these meow flags, as typed on the command line:
`--force`, `-f`, and `--count-in` as well as `--countIn`. `--help` and
`--version` are always included, as meow adds them.
*/
export const booleanFlagsOf = (flags: LaunchFlags): string[] => {
  const words = new Set(['--help', '--version'])
  for (const [name, flag] of Object.entries(flags)) {
    if (flag.type !== 'boolean') {
      continue
    }

    for (const longName of [name, ...(flag.aliases ?? [])]) {
      words.add(`--${longName}`)
      words.add(`--${kebabCase(longName)}`)
    }

    if (flag.shortFlag !== undefined) {
      words.add(`-${flag.shortFlag}`)
    }
  }

  return [...words]
}

export type LaunchOptions = {
  /**
  The command users type, for the message: `tpiano`.
  */
  name: string
  /**
  The command-line words, without `node` and the script.
  */
  words: readonly string[]
  stdinIsTerminal: boolean
  stdoutIsTerminal: boolean
  /**
  Commands that print or write files and exit, so they work in a pipe or a
  script: `export`, `convert`.
  */
  plainCommands?: readonly string[]
  /**
  Flags that take no value. Any other flag written as `--flag value` skips
  the word after it when looking for the command. `--no-` forms never take
  one.
  */
  booleanFlags?: readonly string[]
  /**
  The flags the app gives meow. The yes/no ones among them are added to
  `booleanFlags`, so the two can't drift apart.
  */
  flags?: LaunchFlags
  /**
  Treat `--help` and `--version` as printing only when they are the only
  word, for a CLI that reads them only then.
  */
  printFlagsAlone?: boolean
}

/**
Whether a flag word reads the word after it as its value, as meow does:
not when written `--flag=value`, not for a yes/no flag or a `--no-` form, and
not when the next word is another flag.
*/
const takesNextWord = (
  word: string,
  next: string | undefined,
  booleanFlags: readonly string[]
): boolean => {
  if (next === undefined || word.includes('=')) {
    return false
  }

  if (booleanFlags.includes(word) || word.startsWith('--no-')) {
    // Meow reads a following `true` or `false` as the flag's value.
    return next === 'true' || next === 'false'
  }

  return !next.startsWith('-') || /^-\d/v.test(next)
}

/**
The command word, if any: the first word that isn't a flag or a flag's
value. Every word after `--` is plain.
*/
export const commandWord = (
  words: readonly string[],
  booleanFlags: readonly string[] = []
): string | undefined => {
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!
    if (word === '--') {
      return words[index + 1]
    }

    if (word === '-' || !word.startsWith('-')) {
      return word
    }

    if (takesNextWord(word, words[index + 1], booleanFlags)) {
      index++
    }
  }

  return undefined
}

/**
Whether these words open the full-screen app, which draws on the screen and
reads single key presses, so it needs a terminal on stdin and stdout.
*/
export const needsTerminal = ({
  words,
  plainCommands = [],
  booleanFlags = [],
  flags,
  printFlagsAlone = false,
}: Pick<
  LaunchOptions,
  'words' | 'plainCommands' | 'booleanFlags' | 'flags' | 'printFlagsAlone'
>): boolean => {
  const printOnly = printFlagsAlone
    ? words.length === 1 && PRINT_FLAGS.has(words[0]!)
    : words.some((word) => PRINT_FLAGS.has(word))
  if (printOnly) {
    return false
  }

  const command = commandWord(
    words,
    flags === undefined
      ? booleanFlags
      : [...booleanFlags, ...booleanFlagsOf(flags)]
  )
  return command === undefined || !plainCommands.includes(command)
}

/**
Why the app can't start with these words and streams, or nothing when it
can.
*/
export const launchProblem = (options: LaunchOptions): string | undefined =>
  !needsTerminal(options) ||
  (options.stdinIsTerminal && options.stdoutIsTerminal)
    ? undefined
    : `${options.name} needs an interactive terminal`
