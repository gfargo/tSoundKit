/* eslint-disable @typescript-eslint/naming-convention -- stand-ins for process.stdin and process.env */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'ava'
import { Text, useApp } from 'ink'
import React, { useEffect } from 'react'
import { KITTY_KEYBOARD } from '../keys.js'
import {
  APP_RENDER_OPTIONS,
  rawModeEarly,
  renderApp,
  startApp,
} from '../start.js'
import { applyTheme, currentTheme, isThemeSetting } from '../theme.js'

test('every app draws the same way', (t) => {
  t.deepEqual(APP_RENDER_OPTIONS, {
    alternateScreen: true,
    exitOnCtrlC: false,
    kittyKeyboard: KITTY_KEYBOARD,
    incrementalRendering: true,
  })
})

test('raw mode goes on early only in a terminal', (t) => {
  const modes: boolean[] = []
  rawModeEarly({
    isTTY: true,
    setRawMode(mode) {
      modes.push(mode)
    },
  })
  rawModeEarly({
    isTTY: false,
    setRawMode(mode) {
      modes.push(mode)
    },
  })
  rawModeEarly({})
  t.deepEqual(modes, [true])
})

/**
A terminal of `columns` by `rows` for Ink to draw on, keeping what it is
sent.
*/
const screen = (columns: number, rows: number) => {
  const stdout = Object.assign(new PassThrough(), { columns, rows })
  let written = ''
  stdout.on('data', (chunk: Uint8Array) => {
    written += String(chunk)
  })
  const stdin = Object.assign(new PassThrough(), {
    isTTY: false,
    setRawMode() {
      return stdin
    },
    ref() {
      return stdin
    },
    unref() {
      return stdin
    },
  })
  return { stdout, stdin, written: () => written }
}

function Quits() {
  const { exit } = useApp()
  useEffect(() => {
    const timer = setTimeout(() => {
      exit()
    }, 20)
    return () => {
      clearTimeout(timer)
    }
  }, [exit])
  return <Text>hello from the app</Text>
}

test('startApp draws the app, then shuts down and exits as runUntilExit does', async (t) => {
  const { stdout, stdin, written } = screen(40, 10)
  const codes: number[] = []
  let shutDowns = 0
  // eslint-disable-next-line unicorn/prefer-event-target -- stands in for process
  const signals = new EventEmitter()
  await startApp(
    <Quits />,
    () => {
      shutDowns++
      return true
    },
    {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: stdin as unknown as NodeJS.ReadStream,
      alternateScreen: false,
      kittyKeyboard: { mode: 'disabled' },
      exit: {
        signalSource: signals,
        exit(code) {
          codes.push(code)
        },
      },
    }
  )
  t.true(written().includes('hello from the app'))
  t.is(shutDowns, 1)
  t.deepEqual(codes, [0])
  t.is(signals.listenerCount('SIGINT'), 0, 'its signal handlers are gone')
})

test('an app draws from the top of its screen, however often it starts', (t) => {
  const { stdout, stdin, written } = screen(40, 10)
  const options = {
    stdout: Object.assign(stdout, {
      isTTY: true,
    }) as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    interactive: true,
    kittyKeyboard: { mode: 'disabled' },
  } as const
  for (const times of [1, 2]) {
    renderApp(<Text>hello</Text>, options).unmount()
    const starts = written().split('\u{1B}[?1049h').slice(1)
    t.is(starts.length, times)
    for (const start of starts) {
      t.true(start.startsWith('\u{1B}[H'))
      t.is(start.split('\u{1B}[H').length, 2)
    }
  }
})

test('a window that changes size is drawn whole again, from the top', async (t) => {
  const { stdout, stdin, written } = screen(40, 10)
  const terminal = Object.assign(stdout, { isTTY: true })
  const app = renderApp(<Text>hello</Text>, {
    stdout: terminal as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    interactive: true,
    kittyKeyboard: { mode: 'disabled' },
  })
  const resize = async (columns: number, rows: number) => {
    const before = written().length
    Object.assign(terminal, { columns, rows })
    terminal.emit('resize')
    await delay(100)
    return written().slice(before)
  }

  // Taller, wider and narrower, though the frame itself is the same.
  for (const [columns, rows] of [
    [40, 20],
    [60, 20],
    [30, 20],
  ] as const) {
    // eslint-disable-next-line no-await-in-loop -- one size after another
    const drawn = await resize(columns, rows)
    const [, rest] = drawn.split('\u{1B}[H\u{1B}[2J\u{1B}[?7l', 2)
    const [frame, after] = rest?.split('\u{1B}[?7h', 2) ?? []
    t.not(after, undefined, 'lines wrap again')
    t.true(frame?.includes('hello'), `${columns}x${rows}: ${drawn}`)
  }

  app.unmount()
  await app.waitUntilExit()
  // The shell's screen is left alone.
  t.is(await resize(50, 15), '')
  t.is(terminal.listenerCount('resize'), 0)
})

test('applyTheme takes the setting, or asks the terminal on anything else', async (t) => {
  t.true(isThemeSetting('auto'))
  t.false(isThemeSetting('blue'))
  t.is(await applyTheme('light'), 'light')
  t.is(currentTheme(), 'light')
  const notATerminal = {
    stdin: {
      isTTY: false,
      on() {
        return undefined
      },
      off() {
        return undefined
      },
      pause() {
        return undefined
      },
      resume() {
        return undefined
      },
    },
    stdout: {
      write: () => true,
    },
  }
  t.is(
    await applyTheme('blue', { ...notATerminal, env: { COLORFGBG: '0;15' } }),
    'light'
  )
  t.is(await applyTheme(undefined, { ...notATerminal, env: {} }), 'dark')
  t.is(currentTheme(), 'dark')
})
