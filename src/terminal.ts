import process from 'node:process'
import { terminalFocus } from './focus.js'
import { pauseLights, resumeLights } from './midi-lights.js'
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
          terminalFocus.resume()
          resumeLights()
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
        terminalFocus.pause()
        pauseLights()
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

/**
What a read or a write fails with once the terminal is gone: its window was
closed, its tmux pane was killed, or the connection to it dropped.
*/
const LOST_TERMINAL = new Set(['EIO', 'EPIPE', 'ENXIO'])

/**
One of the process's own streams, as far as `watchTerminal` uses it.
*/
export type TerminalStream = {
  on: (event: 'error', listener: (error: Error) => void) => unknown
}

const watched = new WeakSet<TerminalStream>()
const onLost = new Set<() => void>()
let lost = false

const streamFailed = (error: Error & { code?: unknown }) => {
  if (!lost && !LOST_TERMINAL.has(String(error.code))) {
    throw error
  }

  if (!lost) {
    lost = true
    // The hangup itself may come only once the app has saved and stopped
    // listening, and would then end the process with another status.
    process.on('SIGHUP', () => undefined)
  }

  for (const listener of onLost) {
    listener()
  }
}

/**
Calls `listener` when the terminal is gone. Without this the next frame Ink
draws fails, nothing handles that error, and Node ends the process on the
spot, before the app has saved. The streams stay watched after the returned
function is called, since Ink and the app's own last words may still be
written while it shuts down.
*/
const watchTerminal = (
  streams: readonly TerminalStream[],
  listener: () => void
): (() => void) => {
  for (const stream of streams) {
    if (watched.has(stream)) {
      continue
    }

    watched.add(stream)
    stream.on('error', streamFailed)
  }

  onLost.add(listener)
  return () => {
    onLost.delete(listener)
  }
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
  Default for `exit`: `endProcess`, or `process.exit()` at once for a second
  signal while `shutDown` is still running.
  */
  signalSource?: SignalSource
  exit?: (code: number) => void
  /**
  For tests: the streams that fail once the terminal is gone. Default:
  stdin, stdout and stderr.
  */
  streams?: readonly TerminalStream[]
}

/**
How long the process has to end on its own after `endProcess`, once the app
has closed everything, before it is made to.
*/
export const FORCED_EXIT_MS = 2000

export type EndProcessOptions = {
  /**
  How long to wait before ending the process with `process.exit()`, should
  something still hold it open. Default `FORCED_EXIT_MS`.
  */
  ms?: number
  /**
  For tests: where the status is set.
  */
  target?: { exitCode?: typeof process.exitCode }
  /**
  For tests: how the process is made to end when it doesn't on its own.
  */
  exit?: (code: number) => void
}

/**
End the process with `code` the way a program ends when it reaches its end,
once nothing is left running, rather than with `process.exit()` at once.
`runUntilExit` ends the app with it; call it yourself where an app ends
itself after its threads or players have run, such as after an export.

`process.exit()` can hang for good on Node 24, and on Node 26 before
26.15.1: it waits for V8's own background threads to stop, and a compile
job on one of them may be waiting for the main thread to collect garbage,
which it no longer does (nodejs/node#64274). It is likeliest just after a
lot of work, such as sound made on worker threads and moved to the main
thread. A process that ends on its own takes V8 down first, which frees
that thread.

Should something still hold the process open after `ms`, such as a player
that hasn't let go, the process is made to end then, with the same status.
That timer doesn't hold the process open itself.

```ts
if (problem !== undefined) {
  console.error(problem)
  endProcess(1)
  return
}
```
*/
export const endProcess = (
  code: number,
  {
    ms = FORCED_EXIT_MS,
    target = process,
    // eslint-disable-next-line unicorn/no-process-exit -- the fallback
    exit = (status) => process.exit(status),
  }: EndProcessOptions = {}
): void => {
  target.exitCode = code
  setTimeout(() => {
    exit(code)
  }, ms).unref()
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
- The terminal goes, so reading it or drawing on it fails: the same as
  SIGHUP, which usually comes with it.
- The app's tree throws, so `waitUntilExit` rejects: `shutDown` still runs,
  the error is reported, and the status is 1.
- `shutDown` returns `false` or throws: the status is 1.

Worker pools still open (`worker`, `worker-pool`) are closed after
`shutDown`, so no job is left running. The signal handlers are removed, and
then the process ends with `endProcess`: it sets the status and lets the
process end on its own once nothing is left running, rather than calling
`process.exit()`, which can hang on Node 24. So `shutDown` has to close
whatever would keep the process alive (players, sockets, timers that aren't
unref'd), or quitting takes `FORCED_EXIT_MS` longer.

A second signal while an async `shutDown` is still running ends the process
with that signal's status: at once when `exit` is left as it is, for a
shutdown that hangs. A second SIGHUP doesn't, since one closed window can send
two, from the system and from the shell, and the app is still saving.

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
    exit,
    streams = [process.stdin, process.stdout, process.stderr],
  }: RunUntilExitOptions = {}
): Promise<void> => {
  const end =
    exit ??
    ((code: number) => {
      endProcess(code)
    })
  // A shutdown that is still running holds the process open, so there is
  // nothing to wait for.
  const endNow =
    exit ??
    ((code: number) => {
      // eslint-disable-next-line unicorn/no-process-exit -- a second signal
      process.exit(code)
    })
  let caught: ExitSignal | undefined
  let shuttingDown = false
  const listeners = signals.map((signal) => {
    const listener = () => {
      if (shuttingDown) {
        if (signal !== 'SIGHUP' || caught !== 'SIGHUP') {
          endNow(EXIT_SIGNALS[signal])
        }

        return
      }

      caught ??= signal
      app.unmount()
    }

    signalSource.on(signal, listener)
    return [signal, listener] as const
  })
  const stopWatching = watchTerminal(streams, () => {
    if (shuttingDown || caught !== undefined) {
      return
    }

    caught = 'SIGHUP'
    app.unmount()
  })
  const removeListeners = () => {
    stopWatching()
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
    end(1)
  } else {
    end(caught === undefined ? 0 : EXIT_SIGNALS[caught])
  }
}
