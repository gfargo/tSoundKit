import process from 'node:process'
import { runUntilExit } from '../../terminal.js'
import {
  createWorkerPool,
  type ThreadLike,
  type ThreadMessage,
} from '../../worker-pool.js'
import { testJobs } from './worker-jobs.js'

/*
An app with a worker pool, for the clean exit tests. With `close`, it closes
a pool whose thread holds nothing open while it stops, as a real one in a
test runner's thread doesn't: `await close()` must still finish.
With `done`, it runs a
job and ends on its own: the pool's idle thread must not keep it alive. With
`signal`, it starts a job that would hold its thread for a minute, prints
`ready`, and waits for a signal: runUntilExit must still end it at once.
*/
// Two threads: one held by the long job, one free to answer.
const pool = createWorkerPool({ modules: [testJobs], size: 2 })
if (process.argv[2] === 'close') {
  void pool.close()
  // A thread that answers at once and, like a real one being stopped, holds
  // nothing open while it stops.
  const stopping = createWorkerPool({
    modules: [testJobs],
    startThread(): ThreadLike {
      let listener: ((message: ThreadMessage) => void) | undefined
      setImmediate(() => listener?.({ type: 'ready' }))
      return {
        postMessage(message) {
          const { id } = message as { id: number }
          setImmediate(() => listener?.({ type: 'done', id, value: 1 }))
        },
        on(event: string, handler: (value: never) => void) {
          if (event === 'message') {
            listener = handler as (message: ThreadMessage) => void
          }

          return this
        },
        ref() {
          // Nothing to hold.
        },
        unref() {
          // Nor here.
        },
        async terminate() {
          await new Promise((resolve) => {
            setTimeout(resolve, 50).unref()
          })
        },
      }
    },
  })
  await stopping.run('echo', { value: 1 })
  await stopping.close()
  process.stdout.write('closed\n')
} else if (process.argv[2] === 'done') {
  const result = await pool.run('echo', { value: 'done' })
  process.stdout.write(`${result.ok ? String(result.value) : result.error}\n`)
} else {
  const { promise: exited, resolve: unmount } = Promise.withResolvers<void>()
  const app = {
    unmount,
    async waitUntilExit() {
      return exited
    },
  }
  // Keeps the process alive, as Ink's input does.
  const keepAlive = setInterval(() => {
    // Nothing.
  }, 60_000)
  const long = pool.run('spin', { ms: 60_000 })
  await pool.run('echo', { value: 'ready' })
  void long.then((result) => {
    process.stdout.write(`long job: ${result.ok ? 'ok' : result.reason}\n`)
  })
  const done = runUntilExit(app, () => {
    clearInterval(keepAlive)
  })
  process.stdout.write('ready\n')
  await done
}
