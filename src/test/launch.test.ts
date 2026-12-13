import test from 'ava'
import {
  booleanFlagsOf,
  commandWord,
  launchProblem,
  needsTerminal,
} from '../launch.js'

const terminal = { stdinIsTerminal: true, stdoutIsTerminal: true }
const pipe = { stdinIsTerminal: false, stdoutIsTerminal: true }

test('starts in a terminal', (t) => {
  t.is(launchProblem({ name: 'tpiano', words: [], ...terminal }), undefined)
  t.is(
    launchProblem({ name: 'tpiano', words: ['--octave', '3'], ...terminal }),
    undefined
  )
})

test('needs a terminal on both stdin and stdout', (t) => {
  const problem = 'tpiano needs an interactive terminal'
  t.is(launchProblem({ name: 'tpiano', words: [], ...pipe }), problem)
  t.is(
    launchProblem({
      name: 'tpiano',
      words: [],
      stdinIsTerminal: true,
      stdoutIsTerminal: false,
    }),
    problem
  )
})

test('--help and --version only print', (t) => {
  t.is(launchProblem({ name: 'x', words: ['--help'], ...pipe }), undefined)
  t.is(
    launchProblem({ name: 'x', words: ['--song', 'a', '--version'], ...pipe }),
    undefined
  )
})

test('printFlagsAlone only counts --help on its own', (t) => {
  t.false(needsTerminal({ words: ['--help'], printFlagsAlone: true }))
  t.true(
    needsTerminal({ words: ['--octave', '3', '--help'], printFlagsAlone: true })
  )
})

test('plain commands work in a pipe', (t) => {
  const plainCommands = ['export', 'convert']
  t.false(needsTerminal({ words: ['export', 'a.json'], plainCommands }))
  t.false(
    needsTerminal({ words: ['--song', 'export', 'convert'], plainCommands })
  )
  // `export` here is the value of --song, not the command.
  t.true(needsTerminal({ words: ['--song', 'export'], plainCommands }))
})

test('the command word skips flag values', (t) => {
  t.is(commandWord(['--tempo', '90', 'play']), 'play')
  t.is(commandWord(['--tempo=90', 'play']), 'play')
  t.is(commandWord(['--force', 'export'], ['--force']), 'export')
  t.is(commandWord(['--force', 'export']), undefined)
  t.is(commandWord([]), undefined)
})

// The flags tDrums gives meow, in short.
const drumFlags = {
  kit: { type: 'string', shortFlag: 'k' },
  tempo: { type: 'number', shortFlag: 't' },
  countIn: { type: 'number' },
  force: { type: 'boolean', shortFlag: 'f' },
  song: { type: 'boolean' },
  sync: { type: 'boolean' },
  keepGoing: { type: 'boolean', aliases: ['onward'] },
} as const

test('the yes/no flags come from the meow flags', (t) => {
  t.deepEqual(booleanFlagsOf(drumFlags).toSorted(), [
    '--force',
    '--help',
    '--keep-going',
    '--keepGoing',
    '--onward',
    '--song',
    '--sync',
    '--version',
    '-f',
  ])
})

test('a yes/no flag before the command still runs in a script', (t) => {
  const plainCommands = ['export']
  const options = { name: 'tdrums', plainCommands, flags: drumFlags, ...pipe }
  t.is(
    launchProblem({ ...options, words: ['--song', 'export', 'z.wav'] }),
    undefined
  )
  t.is(
    launchProblem({ ...options, words: ['-f', 'export', 'z.wav'] }),
    undefined
  )
  t.is(
    launchProblem({ ...options, words: ['--keep-going', '--sync', 'export'] }),
    undefined
  )
  t.is(
    launchProblem({ ...options, words: ['--count-in', '2', 'export'] }),
    undefined
  )
  // Without a command it still needs a terminal.
  t.is(
    launchProblem({ ...options, words: ['--song', '--kit', 'rock'] }),
    'tdrums needs an interactive terminal'
  )
})

test('the flags add to booleanFlags', (t) => {
  t.false(
    needsTerminal({
      words: ['--loud', '--song', 'export'],
      plainCommands: ['export'],
      booleanFlags: ['--loud'],
      flags: drumFlags,
    })
  )
})

test('--no- forms never take a value', (t) => {
  t.is(commandWord(['--no-sync', 'export']), 'export')
  t.is(commandWord(['--no-sync=true', 'export']), 'export')
  t.false(
    needsTerminal({
      words: ['--no-calibrate', 'export'],
      plainCommands: ['export'],
    })
  )
})

test('a yes/no flag reads a following true or false, as meow does', (t) => {
  t.is(commandWord(['--song', 'false', 'export'], ['--song']), 'export')
  t.is(commandWord(['--no-song', 'true', 'export']), 'export')
})

test('a flag before another flag has no value', (t) => {
  t.is(commandWord(['--kit', '--song', 'export'], ['--song']), 'export')
  t.is(commandWord(['--tempo', '-5', 'export']), 'export')
})

test('words after -- are plain', (t) => {
  t.is(commandWord(['--', '--song']), '--song')
  t.is(commandWord(['--kit', 'rock', '--', 'export']), 'export')
  t.is(commandWord(['--']), undefined)
})
