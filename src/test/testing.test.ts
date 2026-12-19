import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { CONFIG_DIR_VARIABLE } from '../settings.js'
import { runCli } from '../testing.js'

/**
A bin that prints its words and where it would keep its files, reads
stdin, and exits with the code in its first word.
*/
const bin = (() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-bin-'))
  const file = path.join(folder, 'bin.js')
  fs.writeFileSync(
    file,
    `import fs from 'node:fs'
const words = process.argv.slice(2)
const env = process.env
console.log(JSON.stringify({
  words,
  cwd: process.cwd(),
  stdinIsTerminal: process.stdin.isTTY === true,
  input: words.includes('--read') ? fs.readFileSync(0, 'utf8') : undefined,
  home: env.HOME,
  config: env.XDG_CONFIG_HOME,
  runtime: env.XDG_RUNTIME_DIR,
  tsoundkit: env.TSOUNDKIT_CONFIG_DIR,
  extra: env.EXTRA,
  gone: env.GONE,
}))
console.error('one line')
process.exitCode = Number(words[0] ?? 0)
`
  )
  fs.writeFileSync(path.join(folder, 'package.json'), '{"type":"module"}')
  return file
})()

test('runs the bin with the words and gives back how it ended', (t) => {
  const { code, stdout, stderr } = runCli(bin, ['2', '--tempo', '90'])
  t.is(code, 2)
  t.is(stderr, 'one line\n')
  const seen = JSON.parse(stdout) as Record<string, unknown>
  t.deepEqual(seen['words'], ['2', '--tempo', '90'])
  t.false(seen['stdinIsTerminal'])
})

test('the run has a home, XDG folders and config folder of its own', (t) => {
  const seen = JSON.parse(runCli(bin).stdout) as Record<string, string>
  const home = seen['home']!
  t.not(home, os.homedir())
  t.true(seen['cwd']!.endsWith(path.basename(home)))
  for (const name of ['config', 'tsoundkit']) {
    t.true(seen[name]!.startsWith(home), `${name} is in the home folder`)
  }

  // The runtime folder is its own, short enough for a socket on macOS
  // (103 bytes) with the apps' socket names in it.
  const runtime = seen['runtime']!
  t.not(runtime, process.env['XDG_RUNTIME_DIR'])
  t.true(path.join(runtime, 'tsoundkit-sync.sock').length <= 103)
  // The folders are removed after the run.
  t.false(fs.existsSync(home))
  t.false(fs.existsSync(runtime))
  t.is(CONFIG_DIR_VARIABLE, 'TSOUNDKIT_CONFIG_DIR')
})

test('env is added on top, undefined removes a variable, and home stays', (t) => {
  process.env['GONE'] = 'here'
  const extra: Record<string, string | undefined> = Object.fromEntries([
    ['EXTRA', 'yes'],
    ['GONE', undefined],
  ])
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-home-'))
  const seen = JSON.parse(
    runCli(bin, [], { env: extra, home }).stdout
  ) as Record<string, string | undefined>
  delete process.env['GONE']
  t.is(seen['extra'], 'yes')
  t.is(seen['gone'], undefined)
  t.is(seen['home'], home)
  t.true(fs.existsSync(home))
})

test('input goes to stdin', (t) => {
  const seen = JSON.parse(
    runCli(bin, ['0', '--read'], { input: 'hello' }).stdout
  ) as Record<string, string>
  t.is(seen['input'], 'hello')
})

test('a run past the timeout ends with no code', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-bin-'))
  const slow = path.join(folder, 'slow.js')
  fs.writeFileSync(slow, 'setTimeout(() => {}, 60_000)\n')
  t.is(runCli(slow, [], { timeout: 200 }).code, undefined)
})

test('an XDG_CONFIG_HOME given in env is the one the app reads', (t) => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-config-'))
  process.env['TSOUNDKIT_CONFIG_DIR'] = '/somewhere/of/the/users'
  const seen = JSON.parse(
    runCli(bin, [], { env: Object.fromEntries([['XDG_CONFIG_HOME', config]]) })
      .stdout
  ) as Record<string, string | undefined>
  delete process.env['TSOUNDKIT_CONFIG_DIR']
  t.is(seen['config'], config)
  t.is(seen['tsoundkit'], undefined)
  const own = JSON.parse(
    runCli(bin, [], { env: { [CONFIG_DIR_VARIABLE]: config } }).stdout
  ) as Record<string, string | undefined>
  t.is(own['tsoundkit'], config)
})

test('a home of the caller’s own keeps a short runtime folder', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-home-'))
  const home = path.join(parent, 'a-rather-long-folder-name-for-a-test-home')
  fs.mkdirSync(home)
  const seen = JSON.parse(runCli(bin, [], { home }).stdout) as Record<
    string,
    string
  >
  t.false(seen['runtime']!.startsWith(home))
  t.true(path.join(seen['runtime']!, 'tsoundkit-sync.sock').length <= 103)
})
