import process from 'node:process'
import { render, type Instance, type RenderOptions } from 'ink'
import type React from 'react'
import { terminalFocus } from './focus.js'
import { KITTY_KEYBOARD } from './keys.js'
import {
  runUntilExit,
  type RunUntilExitOptions,
  type ShutDown,
} from './terminal.js'

/**
How every app draws: on the alternate screen, so the shell comes back as it
was; reading keys with the kitty keyboard protocol where the terminal has
it, for key releases; rewriting only the lines that changed, since most of
the screen stays as it was from one frame to the next; and with Ctrl+C left
to the app, which quits on its `quit` key and saves on the way out.
*/
export const APP_RENDER_OPTIONS = {
  alternateScreen: true,
  exitOnCtrlC: false,
  kittyKeyboard: KITTY_KEYBOARD,
  incrementalRendering: true,
} as const satisfies RenderOptions

/**
The parts of stdin `rawModeEarly` uses.
*/
export type RawModeInput = {
  readonly isTTY?: boolean
  setRawMode?: (mode: boolean) => unknown
}

/**
Switches the terminal to raw mode now, when stdin is a terminal. Ink asks
the terminal about key-release support as soon as it starts, before its
input hook switches to raw mode; switching early keeps the terminal's
answer from being echoed onto the screen. `renderApp` does it for you; call
it yourself before an Ink screen that isn't the app's, such as a latency
check.
*/
export const rawModeEarly = (stdin: RawModeInput = process.stdin): void => {
  if (stdin.isTTY === true) {
    stdin.setRawMode?.(true)
  }
}

const ALTERNATE_SCREEN = '\u{1B}[?1049h'
const MAIN_SCREEN = '\u{1B}[?1049l'
const TOP_LEFT = '\u{1B}[H'
const ERASE_SCREEN = '\u{1B}[2J'
const WRAP_OFF = '\u{1B}[?7l'
const WRAP_ON = '\u{1B}[?7h'
const fromTheTop = new WeakSet<NodeJS.WritableStream>()
/**
The terminals showing an app's screen now, and not the shell's.
*/
const onAlternateScreen = new WeakSet<NodeJS.WritableStream>()

/**
Starts each frame on the alternate screen at its top. The terminal leaves the
cursor on the line it was on as it changes screens, and Ink draws from there:
an app that doesn't fill the window began below the shell's last line. So the
cursor goes up along with the change, as the app starts and as it comes back
from Ctrl+Z.
*/
const drawFromTheTop = (stdout: NodeJS.WritableStream): void => {
  if (fromTheTop.has(stdout)) {
    return
  }

  fromTheTop.add(stdout)
  const write = stdout.write.bind(stdout) as (
    chunk: unknown,
    ...rest: unknown[]
  ) => boolean
  stdout.write = (chunk: unknown, ...rest: unknown[]): boolean => {
    if (typeof chunk !== 'string') {
      return write(chunk, ...rest)
    }

    const entered = chunk.lastIndexOf(ALTERNATE_SCREEN)
    const left = chunk.lastIndexOf(MAIN_SCREEN)
    if (entered > left) {
      onAlternateScreen.add(stdout)
    } else if (left > entered) {
      onAlternateScreen.delete(stdout)
    }

    return write(
      chunk.replace(ALTERNATE_SCREEN, () => ALTERNATE_SCREEN + TOP_LEFT),
      ...rest
    )
  }
}

/**
Draws the whole frame again, from the top, when the window changes size. Ink
moves from one frame to the next by counting lines up from the cursor, and
on a resize it first draws the layout made for the old size, before the app
has laid itself out for the new one. In a narrower window those lines wrapped
and moved everything down, and what they left behind stayed. So the screen
is cleared first, and lines are cut at the edge, not wrapped, for that frame.
*/
const redrawOnResize = (
  stdout: NodeJS.WritableStream,
  draw: () => Instance
): Instance => {
  const before = () => {
    // The shell's screen isn't the app's to erase.
    if (!onAlternateScreen.has(stdout)) {
      return
    }

    app.clear()
    stdout.write(TOP_LEFT + ERASE_SCREEN + WRAP_OFF)
  }

  const after = () => {
    if (onAlternateScreen.has(stdout)) {
      stdout.write(WRAP_ON)
    }
  }

  // Ink listens for a resize from `render` on, and draws in its listener.
  stdout.on('resize', before)
  const app = draw()
  stdout.on('resize', after)
  const stopAtExit = async () => {
    try {
      await app.waitUntilExit()
    } catch {
      // Whoever waits for the app reports it.
    }

    stdout.off('resize', before)
    stdout.off('resize', after)
  }

  void stopAtExit()
  return app
}

/**
Draws the app the way every app draws (`APP_RENDER_OPTIONS`, with the
app's own options over them), after switching to raw mode early. Returns
Ink's handle, for an app that needs it before `runUntilExit`.

```tsx
const app = renderApp(<App />, { maxFps: settings.maxFps })
```
*/
export const renderApp = (
  element: React.ReactElement,
  options: RenderOptions = {}
): Instance => {
  const { stdin = process.stdin, stdout = process.stdout } = options
  rawModeEarly(stdin as RawModeInput)
  terminalFocus.attach(stdin, stdout)
  drawFromTheTop(stdout)
  return redrawOnResize(stdout, () =>
    render(element, { ...APP_RENDER_OPTIONS, ...options })
  )
}

export type StartAppOptions = RenderOptions & {
  /**
  For `runUntilExit`: which signals to handle, how to report an error, and
  for tests, where signals come from and how the process exits.
  */
  readonly exit?: RunUntilExitOptions
}

/**
Draws the app with `renderApp`, then waits for it to end however it ends
(quit, a signal, a closed window, an error while drawing), runs `shutDown`
once and exits with the right status, as `runUntilExit` does.

```tsx
await applyTheme(settings.theme)
await startApp(<App machine={machine} />, () => {
  output.close()
  saver.close()
  return saver.problem === undefined
})
```
*/
export const startApp = async (
  element: React.ReactElement,
  shutDown: ShutDown,
  { exit, ...options }: StartAppOptions = {}
): Promise<void> => runUntilExit(renderApp(element, options), shutDown, exit)
