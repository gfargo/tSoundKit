import process from 'node:process'
import { closeWorkerPools } from './worker-pool.js'

/**
True when the user asked for no color (https://no-color.org): `NO_COLOR` is
set to anything but an empty string. Bold, dim and inverse still work.
*/
export const noColor =
  process.env['NO_COLOR'] !== undefined && process.env['NO_COLOR'] !== ''

/**
Ink's `suspendTerminal`, from `useApp()`.
*/
export type SuspendTerminal = (callback: () => Promise<void>) => Promise<void>

/**
Thrown when the shell can't take the terminal: there is no job control.
*/
export class CannotSuspendError extends Error {
  constructor() {
    super("Can't suspend here")
    this.name = 'CannotSuspendError'
  }
}

/**
How long to wait for the process to stop before deciding it can't: with no
job control (run with `exec`, as a container's first process, or orphaned
from its shell) the kernel drops SIGTSTP and nothing ever continues it.
*/
const STOP_WAIT_MS = 250

/**
Hand the terminal back to the shell, as Ctrl+Z does in any other program, and
take it back after `fg`. Ink leaves the alternate screen and raw mode before
the process stops and restores both, with a full redraw, when it continues.
Windows has no job control, so this does nothing there. Throws
`CannotSuspendError` when the process can't be stopped, after taking the
terminal back.
*/
export const suspendToShell = async (
  suspendTerminal: SuspendTerminal,
  {
    pid = process.pid,
    ppid = process.ppid,
    stop = () => {
      process.kill(process.pid, 'SIGTSTP')
    },
  }: { pid?: number; ppid?: number; stop?: () => void } = {}
): Promise<void> => {
  if (process.platform === 'win32') {
    return
  }

  // The first process in a container, or one whose shell has gone, has no
  // shell to hand the terminal to.
  if (pid === 1 || ppid === 1) {
    throw new CannotSuspendError()
  }

  let stopped = true
  await suspendTerminal(
    async () =>
      new Promise<void>((resolve) => {
        // Ink lets go of stdin while suspended, so keep the process alive
        // until the shell continues it.
        const keepAlive = setInterval(() => {
          // Nothing to do; the timer only holds the event loop open.
        }, 60_000)
        const finish = () => {
          clearInterval(keepAlive)
          clearTimeout(check)
          process.off('SIGCONT', finish)
          resolve()
        }

        const sentAt = Date.now()
        // A stopped process runs no timers, so this only fires on time when
        // the stop never happened. After a real stop and `fg` it fires late,
        // next to SIGCONT.
        const check = setTimeout(() => {
          setImmediate(() => {
            if (Date.now() - sentAt >= STOP_WAIT_MS * 4) {
              return
            }

            stopped = false
            finish()
          })
        }, STOP_WAIT_MS)
        process.once('SIGCONT', finish)
        stop()
      })
  )
  if (!stopped) {
    throw new CannotSuspendError()
  }
}

/**
The signals that end an app, and the exit status each one gives: 128 plus
the signal's number, as a shell reports a process killed by it.
*/
export const EXIT_SIGNALS = {
  /* eslint-disable @typescript-eslint/naming-convention -- signal names */
  SIGHUP: 129,
  SIGINT: 130,
  SIGQUIT: 131,
  SIGTERM: 143,
  /* eslint-enable @typescript-eslint/naming-convention */
} as const satisfies Record<string, number>

export type ExitSignal = keyof typeof EXIT_SIGNALS

/**
Why the app is shutting down: a signal, an error the app's tree threw (Ink
has already put the terminal back), or neither for a normal exit.
*/
export type ShutDownReason = {
  signal?: ExitSignal
  error?: unknown
}

/**
The app's own last work: stop the sound, save, close what it opened. Return
`false` when something couldn't be saved, and the process exits with 1.
*/
export type ShutDown = (
  reason: ShutDownReason
) => boolean | void | Promise<boolean | void>

/**
The parts of Ink's render handle `runUntilExit` uses.
*/
export type ExitingApp = {
  unmount: () => void
  waitUntilExit: () => Promise<unknown>
}

type SignalSource = {
  on: (signal: ExitSignal, listener: () => void) => unknown
  off: (signal: ExitSignal, listener: () => void) => unknown
}

export type RunUntilExitOptions = {
  /**
  The signals to handle. Default: all of `EXIT_SIGNALS`.
  */
  signals?: readonly ExitSignal[]
  /**
  Report an error the app's tree threw, after `shutDown`. Default: print it
  to stderr.
  */
  onError?: (error: unknown) => void
  /**
  For tests: where the signals come from and how the process exits.
  */
  signalSource?: SignalSource
  exit?: (code: number) => void
}

const reportError = (error: unknown) => {
  try {
    console.error(error)
  } catch {
    // The terminal may already be gone.
  }
}

/**
Wait for the Ink app to end, however it ends, then run `shutDown` once and
exit the process with the right status.

- The app exits on its own: status 0.
- SIGINT, SIGTERM, SIGHUP or SIGQUIT arrives (a kill, a closed terminal
  window): the app is unmounted, so Ink puts the terminal back, and the
  status is 128 plus the signal's number (130, 143, 129, 131).
- The app's tree throws, so `waitUntilExit` rejects: `shutDown` still runs,
  the error is reported, and the status is 1.
- `shutDown` returns `false` or throws: the status is 1.

Worker pools still open (`worker`, `worker-pool`) are closed after
`shutDown`, so no job is left running. A second signal while an async
`shutDown` is still running exits at once with that signal's status, for a
shutdown that hangs. The signal handlers are removed before the process
exits.

```ts
const app = render(<App />, { exitOnCtrlC: false })
await runUntilExit(app, ({ signal }) => {
  output.close()
  saver.close()
  return saver.problem === undefined
})
```
*/
export const runUntilExit = async (
  app: ExitingApp,
  shutDown: ShutDown,
  {
    signals = Object.keys(EXIT_SIGNALS) as ExitSignal[],
    onError = reportError,
    signalSource = process,
    // eslint-disable-next-line unicorn/no-process-exit -- ending the app is the point
    exit = (code) => process.exit(code),
  }: RunUntilExitOptions = {}
): Promise<void> => {
  let caught: ExitSignal | undefined
  let shuttingDown = false
  const listeners = signals.map((signal) => {
    const listener = () => {
      if (shuttingDown) {
        exit(EXIT_SIGNALS[signal])
        return
      }

      caught ??= signal
      app.unmount()
    }

    signalSource.on(signal, listener)
    return [signal, listener] as const
  })
  const removeListeners = () => {
    for (const [signal, listener] of listeners) {
      signalSource.off(signal, listener)
    }
  }

  let error: unknown
  let failed = false
  try {
    await app.waitUntilExit()
  } catch (error_) {
    error = error_
    failed = true
  }

  shuttingDown = true
  let saved: boolean | void
  try {
    saved = await shutDown({
      ...(caught !== undefined && { signal: caught }),
      ...(failed && { error }),
    })
  } catch (error_) {
    saved = false
    onError(error_)
  }

  if (failed) {
    onError(error)
  }

  // Worker threads end with the process, but a job writing a file is
  // stopped here, after the app's own shutdown has had what it waited for.
  try {
    await closeWorkerPools()
  } catch {
    // Nothing left to stop.
  }

  removeListeners()
  if (saved === false || failed) {
    exit(1)
  } else {
    exit(caught === undefined ? 0 : EXIT_SIGNALS[caught])
  }
}
