import process from 'node:process'
import test from 'ava'
import meow from 'meow'
import {
  checkTerminal,
  flagName,
  flagProblem,
  parseProblem,
  readFlags,
  repeatedFlagProblem,
  runBin,
  unknownFlagProblem,
  unknownFlagsOf,
  wholeNumberProblem,
  wholeNumberReason,
  type CliIo,
} from '../cli.js'

const FLAGS = {
  tempo: { type: 'number', shortFlag: 't' },
  countIn: { type: 'number' },
  song: { type: 'boolean', default: false },
  fx: { type: 'boolean', default: true },
  bank: { type: 'string', aliases: ['patterns'] as string[] },
  view: { type: 'string', choices: ['pads', 'steps'] as string[] },
  convert: { type: 'string', isMultiple: true },
  midi: { type: 'string' },
} as const

const LAUNCH = {
  name: 'tbass',
  plainCommands: ['export'],
  flags: FLAGS,
} as const

class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`)
  }
}

const fakeIo = (
  words: readonly string[],
  terminal = true
): CliIo & { errors: string[] } => {
  const errors: string[] = []
  return {
    words,
    stdinIsTerminal: terminal,
    stdoutIsTerminal: terminal,
    errors,
    error(line) {
      errors.push(line)
    },
    exit(code) {
      throw new Exit(code)
    },
  }
}

const parse = (words: readonly string[]) => () =>
  meow('Usage\n  $ tbass', {
    importMeta: import.meta,
    argv: [...words],
    flags: FLAGS,
  })

/**
Read these words as an app does, and say how it ended: the flags, or the
exit code and what was printed.
*/
const read = (words: readonly string[]) => {
  const io = fakeIo(words)
  try {
    return { cli: readFlags(parse(words), LAUNCH, io) }
  } catch (error) {
    if (error instanceof Exit) {
      return { code: error.code, errors: io.errors }
    }

    throw error
  }
}

test('--no-midi is --midi off, and --no- before other text is named', (t) => {
  t.is(read(['--no-midi']).cli?.flags.midi, 'off')
  t.is(read(['--midi', 'launchkey']).cli?.flags.midi, 'launchkey')
  t.false(read(['--no-fx']).cli?.flags.fx)
  t.is(read([]).cli?.flags.midi, undefined)
  t.deepEqual(read(['--no-bank']), {
    code: 2,
    errors: ['--bank needs a value, so there is no --no-bank'],
  })
})

test('flagName writes a flag as it is typed', (t) => {
  t.is(flagName('sliceMode'), '--slice-mode')
  t.is(flagName('slice-mode'), '--slice-mode')
  t.is(flagName('tempo'), '--tempo')
  t.is(flagName('t'), '-t')
})

test('a flag typed twice is one line and exit code 2', (t) => {
  t.deepEqual(read(['-t', '1', '-t', '2']), {
    code: 2,
    errors: ['--tempo can be given only once'],
  })
  t.deepEqual(read(['--count-in', '1', '--countIn', '2']), {
    code: 2,
    errors: ['--count-in can be given only once'],
  })
})

test('repeatedFlagProblem reads only meow’s repeated-flag error', (t) => {
  t.is(
    repeatedFlagProblem(
      new Error('The flag --start-bar can only be set once.')
    ),
    '--start-bar can be given only once'
  )
  t.is(repeatedFlagProblem(new Error('something else')), undefined)
  t.is(repeatedFlagProblem('The flag --x can only be set once.'), undefined)
})

test('a flag with isMultiple may be typed twice', (t) => {
  const { cli } = read(['--convert', 'a.mid', '--convert', 'b.mid'])
  t.deepEqual(cli?.flags.convert, ['a.mid', 'b.mid'])
})

test('a value outside the choices is one line', (t) => {
  t.deepEqual(read(['--view', 'bogus']), {
    code: 2,
    errors: ['--view must be one of: pads, steps'],
  })
  t.is(
    parseProblem(
      new Error(
        'Flag `--view` has no value. Value must be one of: [`pads`, `steps`]'
      )
    ),
    '--view needs a value, one of: pads, steps'
  )
})

test('any other error from the parser is left to throw', (t) => {
  const io = fakeIo([])
  t.throws(
    () =>
      readFlags(
        () => {
          throw new TypeError('a bug')
        },
        LAUNCH,
        io
      ),
    { message: 'a bug' }
  )
  t.deepEqual(io.errors, [])
})

test('an unknown flag is named as typed, with the app’s help', (t) => {
  t.deepEqual(read(['--tmepo', '100']), {
    code: 2,
    errors: ['Unknown flag --tmepo. Did you mean --tempo? Run tbass --help'],
  })
  t.deepEqual(read(['-x']), {
    code: 2,
    errors: ['Unknown flag -x. Run tbass --help'],
  })
  t.deepEqual(read(['--no-colour', '--loud-mode']), {
    code: 2,
    errors: ['Unknown flags --no-colour, --loud-mode. Run tbass --help'],
  })
})

test('known flags in every spelling are not unknown', (t) => {
  for (const words of [
    ['-t', '90'],
    ['--tempo=90'],
    ['--count-in', '1'],
    ['--countIn', '1'],
    ['--no-fx'],
    ['--song', 'export', 'out.wav'],
    ['--patterns', 'x.json'],
    ['export', '--', '--not-a-flag'],
  ]) {
    t.truthy(read(words).cli, words.join(' '))
  }
})

test('unknownFlagsOf and unknownFlagProblem work on their own', (t) => {
  t.deepEqual(
    unknownFlagsOf({ tempo: 1, tmepo: 2, t: 1 }, FLAGS, ['--tmepo', '2']),
    ['--tmepo']
  )
  t.is(unknownFlagProblem([]), undefined)
  t.is(unknownFlagProblem(['--a']), 'Unknown flag --a')
  const flags = {
    tempo: { type: 'string' },
    countIn: { type: 'string' },
    key: { type: 'string' },
  } as const
  const hint = (typed: string) => unknownFlagProblem([typed], 'tbass', flags)
  t.is(
    hint('--tempoo'),
    'Unknown flag --tempoo. Did you mean --tempo? Run tbass --help'
  )
  t.is(
    hint('--countin'),
    'Unknown flag --countin. Did you mean --count-in? Run tbass --help'
  )
  t.is(hint('--loud'), 'Unknown flag --loud. Run tbass --help')
  t.is(hint('-t'), 'Unknown flag -t. Run tbass --help')
})

test('without the launch options only parse errors are read', (t) => {
  const io = fakeIo(['--tmepo'])
  const cli = readFlags(parse(['--tmepo']), undefined, io)
  t.true(cli.flags['tmepo'])
})

test('--help among other words prints the help', (t) => {
  const codes: Array<number | undefined> = []
  const cli = {
    flags: { help: true, tempo: 3 },
    showHelp(code?: number) {
      codes.push(code)
    },
  }
  readFlags(() => cli, LAUNCH, fakeIo(['-t', '3', '--help']))
  t.deepEqual(codes, [0])
})

/**
Read these words as an app does, with meow's own help and version stopped
before they exit, and say what was shown.
*/
const shown = (words: readonly string[]) => {
  const io = fakeIo(words)
  const seen: string[] = []
  const quiet = (argv: readonly string[] = words) => {
    const cli = meow('Usage\n  $ tbass', {
      importMeta: import.meta,
      argv: [...argv],
      flags: FLAGS,
      autoHelp: false,
      autoVersion: false,
    })
    return {
      ...cli,
      showHelp(code?: number) {
        seen.push(`help ${code}`)
      },
      showVersion() {
        seen.push('version')
      },
    }
  }

  try {
    readFlags(quiet, LAUNCH, io)
  } catch (error) {
    if (!(error instanceof Exit)) {
      throw error
    }

    seen.push(`exit ${error.code}`, ...io.errors)
  }

  return seen
}

test('--help anywhere wins over an unknown or repeated flag', (t) => {
  t.deepEqual(shown(['--tmepo', '1', '--help']), ['help 0'])
  t.deepEqual(shown(['--help', '--tmepo', '1']), ['help 0'])
  t.deepEqual(shown(['-t', '1', '-t', '2', '--help']), ['help 0'])
  t.deepEqual(shown(['--view', 'bogus', '--help']), ['help 0'])
  t.deepEqual(shown(['-t', '1', '-t', '2', '--version']), ['version'])
  t.deepEqual(shown(['--tmepo', '--version']), ['version'])
  // After --, --help is a plain word.
  t.deepEqual(shown(['-t', '1', '-t', '2', '--', '--help']), [
    'exit 2',
    '--tempo can be given only once',
  ])
  t.deepEqual(shown(['--tmepo', '--', '--help']), [
    'exit 2',
    'Unknown flag --tmepo. Did you mean --tempo? Run tbass --help',
  ])
})

test.serial(
  'a parse that leaves argv to meow gets --help in process.argv',
  (t) => {
    const before = process.argv
    const seen: Array<readonly string[]> = []
    readFlags(
      () => {
        seen.push(process.argv.slice(2))
        if (seen.length === 1) {
          throw new Error('The flag --tempo can only be set once.')
        }

        return {
          flags: { help: true },
          showHelp() {
            seen.push(['shown'])
          },
        }
      },
      LAUNCH,
      fakeIo(['-t', '1', '-t', '2', '--help'])
    )
    t.deepEqual(seen.slice(1), [['--help'], ['shown']])
    t.is(process.argv, before)
  }
)

test('a help function is built only for --help, and given to parse', (t) => {
  const helps: Array<string | undefined> = []
  let built = 0
  const launch = {
    ...LAUNCH,
    help() {
      built++
      return 'Usage\n  $ tbass with your keys'
    },
  }
  const parseWith =
    (words: readonly string[]) =>
    (_argv?: readonly string[], help?: string) => {
      helps.push(help)
      return {
        ...meow(help ?? '', {
          importMeta: import.meta,
          argv: [...words],
          flags: FLAGS,
          autoHelp: false,
        }),
        showHelp() {
          helps.push('shown')
        },
      }
    }

  readFlags(parseWith(['-t', '3']), launch, fakeIo(['-t', '3']))
  t.is(built, 0)
  t.deepEqual(helps, [''])
  helps.length = 0
  readFlags(
    parseWith(['-t', '3', '--help']),
    launch,
    fakeIo(['-t', '3', '--help'])
  )
  t.is(built, 1)
  t.deepEqual(helps, ['Usage\n  $ tbass with your keys', 'shown'])
})

test.serial(
  'the help function reaches parse for --help after a mistake',
  (t) => {
    const helps: Array<string | undefined> = []
    readFlags(
      (argv, help) => {
        helps.push(help)
        if (argv === undefined) {
          throw new Error('The flag --tempo can only be set once.')
        }

        return {
          flags: { help: true },
          showHelp() {
            helps.push('shown')
          },
        }
      },
      { ...LAUNCH, help: () => 'the help' },
      fakeIo(['-t', '1', '-t', '2', '--help'])
    )
    t.deepEqual(helps, ['the help', 'the help', 'shown'])
  }
)

test('checkTerminal stops the full-screen app in a pipe, with exit code 1', (t) => {
  const pipe = fakeIo(['-t', '90'], false)
  t.throws(() => {
    checkTerminal(LAUNCH, pipe)
  })
  t.deepEqual(pipe.errors, ['tbass needs an interactive terminal'])

  t.notThrows(() => {
    checkTerminal(LAUNCH, fakeIo(['export', 'a.wav'], false))
  })
  t.notThrows(() => {
    checkTerminal(LAUNCH, fakeIo([]))
  })
})

test.serial(
  'runBin sets production mode and loads the command line',
  async (t) => {
    const before = process.env['NODE_ENV']
    delete process.env['NODE_ENV']
    let mode: string | undefined
    await runBin(async () => {
      mode = process.env['NODE_ENV']
    })
    t.is(mode, 'production')
    process.env['NODE_ENV'] = before
  }
)

test.serial(
  'runBin with the launch options checks the terminal first',
  async (t) => {
    const io = fakeIo([], false)
    let loaded = false
    await runBin(
      async () => {
        loaded = true
      },
      LAUNCH,
      io
    )
    t.false(loaded)
    t.deepEqual(io.errors, ['tbass needs an interactive terminal'])
    t.is(process.exitCode, 1)
    process.exitCode = 0
  }
)

test('the flag checks name the flag as typed', (t) => {
  t.is(
    wholeNumberProblem('pattern', 0, 1, 8),
    '--pattern must be a whole number from 1 to 8'
  )
  t.is(
    wholeNumberProblem('countIn', 5, 0, 2, 'bars'),
    '--count-in must be a whole number of bars from 0 to 2'
  )
  t.is(wholeNumberProblem('pattern', undefined, 1, 8), undefined)
  t.is(wholeNumberProblem('pattern', 3, 1, 8), undefined)
  t.is(wholeNumberReason(NaN, 1), 'must be a whole number from 1 up')
  t.is(wholeNumberReason(1.5, 1, 4), 'must be a whole number from 1 to 4')
  t.is(
    flagProblem('count-in', 'x', (value) => `is ${value}`),
    '--count-in is x'
  )
  t.is(
    flagProblem('view', 'x', () => undefined),
    undefined
  )
})
