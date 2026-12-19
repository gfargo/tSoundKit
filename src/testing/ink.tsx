import { render } from 'ink'
import type React from 'react'
import { FakeKeys, FakeScreen, plain } from './terminal.js'
import { delay } from './wait.js'

export type RenderSizedOptions = {
  /**
  How long `press` waits after each key, in ms, so each is read before the
  next, as typed. Default 40.
  */
  keyMs?: number
  /**
  How long `press` waits after the last key, for the frame to catch up, in
  ms. Default 80.
  */
  settleMs?: number
}

/**
The lines of a frame without escape codes, blank lines at the end left off.
*/
const linesOf = (frame: string): string[] => {
  const lines = plain(frame).split('\n')
  while (lines.length > 0 && lines.at(-1)!.trim() === '') {
    lines.pop()
  }

  return lines
}

/**
`element` drawn by Ink in a terminal `columns` wide and `rows` tall, so a
frame never depends on the terminal the tests run in. The keyboard is a
terminal's in raw mode; write keys to `stdin`, or `press` them one at a time
and wait for the frame.

```ts
import { renderSized } from '@gfargo/tsoundkit/testing/ink'

const app = renderSized(<App machine={machine} />, 60, 20)
await app.press('?')
t.true(app.lines().length <= 20)
t.true(app.frame().includes('Keys'))
app.resize(100, 30)
app.unmount()
```
*/
export const renderSized = (
  element: React.ReactElement,
  columns = 80,
  rows = 24,
  { keyMs = 40, settleMs = 80 }: RenderSizedOptions = {}
) => {
  const stdout = new FakeScreen(columns, rows)
  const stderr = new FakeScreen(columns, rows)
  const stdin = new FakeKeys()
  const instance = render(element, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stderr as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  return {
    stdout,
    stderr,
    stdin,
    /**
    The last frame drawn, with its escape codes, as ink-testing-library's
    `lastFrame` gives it; undefined before the first.
    */
    lastFrame: (): string | undefined => stdout.frames.at(-1),
    /**
    The last frame drawn as plain text, blank lines at the end left off.
    */
    frame: (): string => linesOf(stdout.last).join('\n'),
    /**
    The last frame's lines as plain text, blank lines at the end left off.
    */
    lines: (): string[] => linesOf(stdout.last),
    /**
    Type `keys` one after another, each `keyMs` after the last, then wait
    `settleMs` for the frame.
    */
    async press(...keys: string[]): Promise<void> {
      for (const key of keys) {
        stdin.write(key)
        // eslint-disable-next-line no-await-in-loop -- one key at a time, as typed
        await delay(keyMs)
      }

      await delay(settleMs)
    },
    /**
    Make the terminal this size, as a window being resized would.
    */
    resize(width: number, height: number): void {
      stdout.resize(width, height)
    },
    rerender(next: React.ReactElement): void {
      instance.rerender(next)
    },
    unmount(): void {
      instance.unmount()
    },
    /**
    Resolves when the app exits.
    */
    waitUntilExit: async () => instance.waitUntilExit(),
  }
}

export type SizedRender = ReturnType<typeof renderSized>
