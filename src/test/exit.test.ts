import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { endProcess, FORCED_EXIT_MS } from '../terminal.js'

const fixture = (name: string) =>
  fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))

type Ended = { code: number | 'hung'; ms: number; output: string }

/**
Run `node ...words` and how it ended: its status, or `hung` when it was
still running after `ms`, and how long it ran.
*/
const run = async (
  words: readonly string[],
  ms: number,
  command = process.execPath,
  environment = process.env
) =>
  new Promise<Ended>((resolve) => {
    const started = performance.now()
    const running = spawn(command, words, {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: environment,
    })
    let output = ''
    running.stdout.setEncoding('utf8')
    running.stdout.on('data', (chunk: string) => {
      output += chunk
    })
    const timer = setTimeout(() => {
      running.kill('SIGKILL')
      resolve({ code: 'hung', ms: performance.now() - started, output })
    }, ms)
    // Not on exit: what it printed last may not have been read by then.
    running.once('close', (code) => {
      clearTimeout(timer)
      resolve({
        code: code ?? -1,
        ms: performance.now() - started,
        output,
      })
    })
  })

test('endProcess sets the status and leaves the process to end on its own', async (t) => {
  const target: { exitCode?: typeof process.exitCode } = {}
  const exits: number[] = []
  endProcess(143, {
    target,
    exit(code) {
      exits.push(code)
    },
    ms: 30,
  })
  t.is(target.exitCode, 143)
  t.deepEqual(exits, [])
  // The process is made to end only when something still holds it open.
  await delay(80)
  t.deepEqual(exits, [143])
})

for (const [how, status, said] of [
  ['quit', 0, 'saved after exit'],
  ['unsaved', 1, 'saved after exit'],
  ['crash', 1, 'crashed'],
] as const) {
  test(`runUntilExit still ends a ${how} with ${status}`, async (t) => {
    const { code, ms, output } = await run(
      [fixture('exit-child.js'), how],
      30_000
    )
    t.is(code, status)
    t.true(output.includes(said), `it said: ${output}`)
    // On its own, not by the fallback.
    t.true(ms < FORCED_EXIT_MS, `${Math.round(ms)} ms`)
  })
}

test('a process still held open after the app ends is ended with its status', async (t) => {
  const { code, ms } = await run([fixture('exit-child.js'), 'held'], 30_000)
  t.is(code, 0)
  t.true(ms >= FORCED_EXIT_MS, `${Math.round(ms)} ms`)
})

/**
Runs a command in a terminal of its own, 80 by 24, reading all it draws, and
exits with its status. Once it has drawn the first argument, unless that is
empty, its window is closed.
*/
const PTY = `
import fcntl, os, pty, struct, sys, termios
until = sys.argv[1].encode()
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 24, 80, 0, 0))
    os.execv(sys.argv[2], sys.argv[2:])
seen = b''
while True:
    try:
        data = os.read(fd, 65536)
    except OSError:
        break
    if not data:
        break
    seen += data
    if until and until in seen:
        os.close(fd)
        break
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
`

/**
The words to run `words` in a terminal with, or nothing where there is no
Python to make one. The window is closed once `closeAt` is drawn.
*/
const inTerminal = (words: readonly string[], closeAt = '') =>
  process.platform === 'win32' || spawnSync('python3', ['-c', '']).status !== 0
    ? undefined
    : ['-c', PTY, closeAt, ...words]

const terminalWords = inTerminal([process.execPath, '--version'])

;(terminalWords === undefined ? test.skip : test)(
  'a plain app quits in well under the fallback',
  async (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-quit-'))
    t.teardown(() => {
      fs.rmSync(folder, { recursive: true, force: true })
    })
    // A player that takes the sound and drops it, as `--stream` would run.
    const player = path.join(folder, 'player')
    fs.writeFileSync(player, '#!/bin/sh\nexec cat > /dev/null\n', {
      mode: 0o755,
    })
    const mark = path.join(folder, 'mark')
    const words = inTerminal([
      process.execPath,
      fixture('quit-app.js'),
      player,
      path.join(folder, 'saved.txt'),
      mark,
    ])!
    const { code, output } = await run(words, 30_000, 'python3')
    const ended = Date.now()
    t.is(code, 0, output)
    t.is(fs.readFileSync(path.join(folder, 'saved.txt'), 'utf8'), 'saved\n')
    const ms = ended - Number(fs.readFileSync(mark, 'utf8'))
    t.log(`ended ${ms} ms after it started shutting down`)
    t.true(ms < FORCED_EXIT_MS / 2, `${ms} ms`)
  }
)

;(terminalWords === undefined ? test.skip : test)(
  'closing the window leaves the app to save',
  async (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-close-'))
    t.teardown(() => {
      fs.rmSync(folder, { recursive: true, force: true })
    })
    const player = path.join(folder, 'player')
    fs.writeFileSync(player, '#!/bin/sh\nexec cat > /dev/null\n', {
      mode: 0o755,
    })
    const saved = path.join(folder, 'saved.txt')
    const words = inTerminal(
      [
        process.execPath,
        fixture('quit-app.js'),
        player,
        saved,
        path.join(folder, 'mark'),
        'stay',
      ],
      // Not at its first frame: it listens for the close just after that.
      'running'
    )!
    const { code } = await run(words, 30_000, 'python3', {
      ...process.env,
      // Ink draws nothing until the app quits when it thinks it is on CI.
      /* eslint-disable @typescript-eslint/naming-convention -- variables */
      CI: 'false',
      CONTINUOUS_INTEGRATION: 'false',
      /* eslint-enable @typescript-eslint/naming-convention */
    })
    t.is(code, 129)
    t.is(fs.readFileSync(saved, 'utf8'), 'saved\n')
  }
)

/*
On Node 22 on Linux, one run of twelve forced this short of memory hung even
ending on its own, where Node waits for V8's threads at the end of the event
loop (nodejs/node#54918). There process.exit() doesn't hang in the apps'
own runs (tPiano: 0 of 450), so the test is for Node 24 and later.
*/
const affected = Number(process.versions.node.split('.', 1)[0]) >= 24

;(affected ? test : test.skip)(
  'the process ends when V8 is short of memory as it quits',
  async (t) => {
    t.timeout(120_000)
    // Node's process.exit() hangs here on Node 24 and 26 before 26.15.1, in
    // about one run of three (nodejs/node#64274). Twelve runs, four at a time,
    // all end.
    const ended: Array<number | 'hung'> = []
    for (let batch = 0; batch < 3; batch++) {
      const started = performance.now()
      // eslint-disable-next-line no-await-in-loop -- a few at a time
      const runs = await Promise.all(
        Array.from({ length: 4 }, async () =>
          run(
            [
              '--stress-concurrent-allocation',
              fixture('stress-exit-child.js'),
              'end',
            ],
            30_000
          )
        )
      )
      const codes = runs.map(({ code }) => code)
      t.log(
        `${codes.join(' ')} in ${Math.round(performance.now() - started)} ms`
      )
      ended.push(...codes)
    }

    t.deepEqual(
      ended,
      ended.map(() => 0)
    )
  }
)
