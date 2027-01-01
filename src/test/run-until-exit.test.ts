import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import {
  EXIT_SIGNALS,
  runUntilExit,
  type ExitSignal,
  type ShutDownReason,
} from '../terminal.js'

/**
An Ink render handle stand-in: `waitUntilExit` settles once `unmount` is
called or the tree fails.
*/
const fakeApp = () => {
  const {
    promise: exited,
    resolve: settle,
    reject: fail,
  } = Promise.withResolvers<void>()
  const app = {
    unmounts: 0,
    unmount() {
      app.unmounts++
      settle()
    },
    async waitUntilExit() {
      return exited
    },
    crash(error: unknown) {
      fail(error)
    },
  }
  return app
}

const harness = () => {
  // Stands in for process, which is an EventEmitter.
  // eslint-disable-next-line unicorn/prefer-event-target
  const signals = new EventEmitter()
  const codes: number[] = []
  const reasons: ShutDownReason[] = []
  const errors: unknown[] = []
  return {
    signals,
    codes,
    reasons,
    errors,
    options: {
      signalSource: {
        on(signal: ExitSignal, listener: () => void) {
          signals.on(signal, listener)
        },
        off(signal: ExitSignal, listener: () => void) {
          signals.off(signal, listener)
        },
      },
      exit(code: number) {
        codes.push(code)
      },
      onError(error: unknown) {
        errors.push(error)
      },
    },
  }
}

test('a normal exit shuts down once and exits 0', async (t) => {
  const app = fakeApp()
  const { options, codes, reasons, signals } = harness()
  const done = runUntilExit(
    app,
    (reason) => {
      reasons.push(reason)
    },
    options
  )
  app.unmount()
  await done
  t.deepEqual(reasons, [{}])
  t.deepEqual(codes, [0])
  t.is(signals.listenerCount('SIGTERM'), 0)
})

for (const [signal, code] of Object.entries(EXIT_SIGNALS)) {
  test(`${signal} unmounts, shuts down and exits ${code}`, async (t) => {
    const app = fakeApp()
    const { options, codes, reasons, signals } = harness()
    const done = runUntilExit(
      app,
      (reason) => {
        reasons.push(reason)
      },
      options
    )
    signals.emit(signal)
    await done
    t.is(app.unmounts, 1)
    t.deepEqual(reasons, [{ signal }])
    t.deepEqual(codes, [code])
    t.is(signals.listenerCount(signal), 0)
  })
}

test('a render error still shuts down, then reports it and exits 1', async (t) => {
  const app = fakeApp()
  const { options, codes, reasons, errors } = harness()
  const order: string[] = []
  const done = runUntilExit(
    app,
    (reason) => {
      reasons.push(reason)
      order.push('shutDown')
    },
    {
      ...options,
      onError(error) {
        errors.push(error)
        order.push('report')
      },
    }
  )
  const error = new Error('render failed')
  app.crash(error)
  await done
  t.deepEqual(reasons, [{ error }])
  t.deepEqual(errors, [error])
  t.deepEqual(order, ['shutDown', 'report'])
  t.deepEqual(codes, [1])
})

test('a failed save exits 1, even after a signal', async (t) => {
  const app = fakeApp()
  const { options, codes, signals } = harness()
  const done = runUntilExit(app, async () => false, options)
  signals.emit('SIGHUP')
  await done
  t.deepEqual(codes, [1])
})

test('a shutDown that throws is reported and exits 1', async (t) => {
  const app = fakeApp()
  const { options, codes, errors } = harness()
  const error = new Error('disk gone')
  const done = runUntilExit(
    app,
    () => {
      throw error
    },
    options
  )
  app.unmount()
  await done
  t.deepEqual(errors, [error])
  t.deepEqual(codes, [1])
})

test('shutDown runs once however many signals arrive', async (t) => {
  const app = fakeApp()
  const { options, codes, signals } = harness()
  let runs = 0
  const done = runUntilExit(
    app,
    async () => {
      runs++
      // A second signal while saving exits at once.
      signals.emit('SIGINT')
      await delay(10)
    },
    options
  )
  signals.emit('SIGTERM')
  signals.emit('SIGHUP')
  await done
  t.is(runs, 1)
  // SIGINT during the save, then the first signal's status.
  t.deepEqual(codes, [130, 143])
})

test('only the signals asked for are handled', async (t) => {
  const app = fakeApp()
  const { options, signals } = harness()
  const done = runUntilExit(app, () => undefined, {
    ...options,
    signals: ['SIGTERM'],
  })
  t.is(signals.listenerCount('SIGINT'), 0)
  t.is(signals.listenerCount('SIGTERM'), 1)
  app.unmount()
  await done
})

/**
A stream that fails as a terminal's does once its window is closed.
*/
const failWith = (stream: EventEmitter, code: string) =>
  stream.emit('error', Object.assign(new Error(`write ${code}`), { code }))

test.serial('a second SIGHUP leaves the app to finish saving', async (t) => {
  const app = fakeApp()
  const { options, codes, signals } = harness()
  const done = runUntilExit(
    app,
    async () => {
      signals.emit('SIGHUP')
      await delay(10)
    },
    options
  )
  signals.emit('SIGHUP')
  await done
  t.deepEqual(codes, [129])
})

test.serial(
  'a stream that fails for another reason still throws',
  async (t) => {
    // eslint-disable-next-line unicorn/prefer-event-target
    const stream = new EventEmitter()
    const app = fakeApp()
    const { options } = harness()
    const done = runUntilExit(app, () => undefined, {
      ...options,
      streams: [stream],
    })
    t.throws(() => failWith(stream, 'ENOSPC'), { message: 'write ENOSPC' })
    app.unmount()
    await done
  }
)

test.serial('a terminal that is gone shuts the app down once', async (t) => {
  // eslint-disable-next-line unicorn/prefer-event-target
  const stream = new EventEmitter()
  const app = fakeApp()
  const { options, codes, reasons } = harness()
  const done = runUntilExit(
    app,
    async (reason) => {
      reasons.push(reason)
      // What the app still writes as it closes fails too.
      failWith(stream, 'EIO')
      await delay(1)
    },
    { ...options, streams: [stream] }
  )
  failWith(stream, 'EIO')
  failWith(stream, 'EIO')
  await done
  // And after it has ended.
  t.notThrows(() => failWith(stream, 'EIO'))
  t.is(app.unmounts, 1)
  t.deepEqual(reasons, [{ signal: 'SIGHUP' }])
  t.deepEqual(codes, [129])
})

const child = fileURLToPath(new URL('fixtures/exit-child.js', import.meta.url))

const runChild = async (signal: NodeJS.Signals) =>
  new Promise<{ code: number | undefined; output: string }>((resolve) => {
    const running = spawn(process.execPath, [child], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let output = ''
    let sent = false
    running.stdout.setEncoding('utf8')
    running.stdout.on('data', (chunk: string) => {
      output += chunk
      if (sent || !output.includes('ready')) {
        return
      }

      sent = true
      running.kill(signal)
    })
    running.on('exit', (code) => {
      resolve({ code: code ?? undefined, output })
    })
  })

for (const [signal, code] of [
  ['SIGTERM', 143],
  ['SIGHUP', 129],
  ['SIGINT', 130],
  ['SIGQUIT', 131],
] as const) {
  test(`a real ${signal} ends a process that would live on`, async (t) => {
    const { code: status, output } = await runChild(signal)
    t.is(status, code)
    t.regex(output, new RegExp(`saved after ${signal}`, 'v'))
  })
}
