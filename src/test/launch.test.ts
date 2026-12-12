import test from 'ava'
import { commandWord, launchProblem, needsTerminal } from '../launch.js'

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
