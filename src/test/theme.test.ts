/* eslint-disable @typescript-eslint/naming-convention -- stand-ins for process.stdin and process.env */
import { Buffer } from 'node:buffer'
import { EventEmitter } from 'node:events'
import test from 'ava'
import {
  backgroundLightness,
  color,
  currentTheme,
  detectTheme,
  ink,
  paper,
  PALETTES,
  readBackgroundReply,
  setTheme,
  themeFromColorFgBg,
} from '../theme.js'

/**
A terminal that answers the background query with `reply` (or nothing),
then the device attributes query, as a real one does.
*/
const terminal = (reply: string | undefined, { answers = true } = {}) => {
  // eslint-disable-next-line unicorn/prefer-event-target -- a stand-in for process.stdin
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    isRaw: false,
    raw: [] as boolean[],
    setRawMode(mode: boolean) {
      this.raw.push(mode)
      this.isRaw = mode
    },
    resumed: 0,
    paused: 0,
    resume() {
      this.resumed++
      return this
    },
    pause() {
      this.paused++
      return this
    },
  })
  const written: string[] = []
  const stdout = {
    isTTY: true,
    write(text: string) {
      written.push(text)
      if (answers) {
        setTimeout(() => {
          if (reply !== undefined) {
            stdin.emit('data', Buffer.from(`\u{1B}]11;${reply}\u{1B}\\`))
          }

          stdin.emit('data', Buffer.from('\u{1B}[?62;22c'))
        }, 5)
      }

      return true
    },
  }
  return { stdin, stdout, written }
}

test('the setting wins', async (t) => {
  const { stdin, stdout, written } = terminal('rgb:ffff/ffff/ffff')
  t.is(await detectTheme({ setting: 'dark', stdin, stdout, env: {} }), 'dark')
  t.is(await detectTheme({ setting: 'light', stdin, stdout, env: {} }), 'light')
  t.deepEqual(written, [], 'no query when the setting decides')
})

test('auto asks the terminal for its background', async (t) => {
  const light = terminal('rgb:ffff/fbfb/f0f0')
  t.is(
    await detectTheme({ stdin: light.stdin, stdout: light.stdout, env: {} }),
    'light'
  )
  t.deepEqual(light.written, ['\u{1B}]11;?\u{1B}\\\u{1B}[c'])
  t.deepEqual(light.stdin.raw, [true, false], 'raw mode put back')
  t.is(light.stdin.listenerCount('data'), 0, 'stops reading')
  const dark = terminal('rgb:1e1e/1e1e/2e2e')
  t.is(
    await detectTheme({ stdin: dark.stdin, stdout: dark.stdout, env: {} }),
    'dark'
  )
})

test('a terminal that ignores the query falls back to COLORFGBG, then dark', async (t) => {
  const quiet = terminal(undefined)
  t.is(
    await detectTheme({
      stdin: quiet.stdin,
      stdout: quiet.stdout,
      env: { COLORFGBG: '0;15' },
    }),
    'light'
  )
  const silent = terminal(undefined, { answers: false })
  const started = Date.now()
  t.is(
    await detectTheme({
      stdin: silent.stdin,
      stdout: silent.stdout,
      env: {},
      timeout: 30,
    }),
    'dark'
  )
  t.true(Date.now() - started < 500, 'the wait is short')
})

test('no query without a terminal', async (t) => {
  const { stdin, stdout, written } = terminal('rgb:ffff/ffff/ffff')
  t.is(
    await detectTheme({
      stdin: { ...stdin, isTTY: false, on: stdin.on, off: stdin.off },
      stdout,
      env: { COLORFGBG: '15;0' },
    }),
    'dark'
  )
  t.deepEqual(written, [])
})

test('COLORFGBG', (t) => {
  t.is(themeFromColorFgBg('15;0'), 'dark')
  t.is(themeFromColorFgBg('0;15'), 'light')
  t.is(themeFromColorFgBg('0;default;7'), 'light')
  t.is(themeFromColorFgBg('default;default'), undefined)
  t.is(themeFromColorFgBg(undefined), undefined)
})

test('the background reply is read in any hex depth', (t) => {
  t.is(backgroundLightness('rgb:ffff/ffff/ffff'), 1)
  t.is(backgroundLightness('rgb:0/0/0'), 0)
  t.true(backgroundLightness('rgb:ff/ff/ff')! > 0.99)
  t.true(backgroundLightness('rgb:8080/8080/8080')! > 0.2)
  t.is(backgroundLightness('nonsense'), undefined)
  t.is(readBackgroundReply(''), undefined)
  t.false(readBackgroundReply('\u{1B}[?62c'))
  t.like(readBackgroundReply('\u{1B}]11;rgb:ffff/ffff/ffff\u{7}'), {
    lightness: 1,
  })
})

test('tokens, ink and paper follow the theme', (t) => {
  setTheme('light')
  t.is(currentTheme(), 'light')
  t.is(color('error'), PALETTES.light.error)
  t.is(ink('whiteBright'), 'black')
  t.is(paper('gray'), '#d0d7de')
  t.is(ink('#123456'), '#123456', 'unknown colours pass through')
  setTheme('dark')
  t.is(color('note'), 'whiteBright')
  t.is(ink('red'), 'red')
  t.is(ink(undefined), undefined)
})
