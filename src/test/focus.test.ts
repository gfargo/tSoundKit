import test from 'ava'
import { TerminalFocus } from '../focus.js'
import { delay } from '../testing.js'

const IN = '\u{1B}[I'
const OUT = '\u{1B}[O'

const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 400 && !check(); tries++) {
    // eslint-disable-next-line no-await-in-loop -- waiting for a timer
    await delay(5)
  }
}

const terminal = (isTTY = true) => {
  const chunks: unknown[] = []
  const written: string[] = []
  const input = {
    read: (): unknown => chunks.shift() ?? null,
  }
  return {
    input,
    written,
    output: {
      // eslint-disable-next-line @typescript-eslint/naming-convention -- as a stream has it
      isTTY,
      write(text: string) {
        written.push(text)
      },
    },
    type(chunk: unknown) {
      chunks.push(chunk)
      return input.read()
    },
  }
}

test('hears the player come back, and keeps the reports from the keys', async (t) => {
  let time = 0
  const focus = new TerminalFocus(5, () => time)
  const { input, output, written, type } = terminal()
  let times = 0
  const stop = focus.listen(() => {
    times++
  })
  await delay(20)
  t.deepEqual(written, [])
  focus.attach(input, output)
  t.deepEqual(written, [])
  await until(() => written.length > 0)
  t.deepEqual(written, ['\u{1B}[?1004h'])
  // How things stood as it asked.
  t.is(type(IN), '')
  t.is(times, 0)
  time = 1000
  t.is(type(`a${OUT}`), 'a')
  t.is(times, 0)
  t.is(type(`${IN}b\u{1B}[A`), 'b\u{1B}[A')
  t.is(times, 1)
  t.is(type('[I'), '[I')
  t.is(type(null), null)
  stop()
  t.is(written.at(-1), '\u{1B}[?1004l')
  t.is(type(IN), '')
  t.is(times, 1)
})

test('stops asking while the shell has the terminal', async (t) => {
  const focus = new TerminalFocus(5)
  const { input, output, written } = terminal()
  focus.attach(input, output)
  await delay(20)
  t.deepEqual(written, [])
  const stop = focus.listen(() => undefined)
  await until(() => written.length > 0)
  focus.pause()
  await delay(20)
  t.deepEqual(written, ['\u{1B}[?1004h', '\u{1B}[?1004l'])
  focus.resume()
  await until(() => written.length > 2)
  t.is(written.length, 3)
  stop()
  t.is(written.length, 4)
})

test('asks nothing of what is no terminal', async (t) => {
  const focus = new TerminalFocus(5)
  const { input, output, written } = terminal(false)
  focus.attach(input, output)
  focus.listen(() => undefined)
  await delay(20)
  t.deepEqual(written, [])
})
