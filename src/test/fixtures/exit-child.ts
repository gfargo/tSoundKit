import process from 'node:process'
import { runUntilExit } from '../../terminal.js'

// Stands in for an app whose input keeps the process alive after a signal,
// as Ink's useInput does: only runUntilExit's exit ends it.
const keepAlive = setInterval(() => {
  // Nothing; the timer holds the event loop open.
}, 60_000)
const { promise: exited, resolve: unmount } = Promise.withResolvers<void>()
const app = {
  unmount,
  async waitUntilExit() {
    return exited
  },
}
const done = runUntilExit(app, async ({ signal }) => {
  clearInterval(keepAlive)
  await new Promise((resolve) => {
    setTimeout(resolve, 10)
  })
  process.stdout.write(`saved after ${signal ?? 'exit'}\n`)
})
process.stdout.write('ready\n')
await done
