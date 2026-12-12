/**
Flags that print something and exit, so they work without a terminal.
*/
const PRINT_FLAGS = new Set(['--help', '--version'])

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
  the word after it when looking for the command.
  */
  booleanFlags?: readonly string[]
  /**
  Treat `--help` and `--version` as printing only when they are the only
  word, for a CLI that reads them only then.
  */
  printFlagsAlone?: boolean
}

/**
The command word, if any: the first word that isn't a flag or a flag's
value.
*/
export const commandWord = (
  words: readonly string[],
  booleanFlags: readonly string[] = []
): string | undefined => {
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!
    if (!word.startsWith('-')) {
      return word
    }

    if (!word.includes('=') && !booleanFlags.includes(word)) {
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
  printFlagsAlone = false,
}: Pick<
  LaunchOptions,
  'words' | 'plainCommands' | 'booleanFlags' | 'printFlagsAlone'
>): boolean => {
  const printOnly = printFlagsAlone
    ? words.length === 1 && PRINT_FLAGS.has(words[0]!)
    : words.some((word) => PRINT_FLAGS.has(word))
  if (printOnly) {
    return false
  }

  const command = commandWord(words, booleanFlags)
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
