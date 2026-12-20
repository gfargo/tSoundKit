import process from 'node:process'
import { runUntilExit } from '../../terminal.js'

/*
Stands in for an app whose input keeps the process alive, as Ink's useInput
does, ending through runUntilExit's own exit. With no argument it waits for
a signal. `quit` quits on its own, `unsaved` quits with a save that failed,
`crash` has its tree throw, and `held` quits but leaves its input holding
the process open, so only the fallback ends it.
*/
const how = process.argv[2]
const keepAlive = setInterval(() => {
  // Nothing; the timer holds the event loop open.
}, 60_000)
const {
  promise: exited,
  resolve: unmount,
  reject: crash,
} = Promise.withResolvers<void>()
const app = {
  unmount,
  async waitUntilExit() {
    return exited
  },
}
const done = runUntilExit(
  app,
  async ({ signal }) => {
    if (how !== 'held') {
      clearInterval(keepAlive)
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
    process.stdout.write(`saved after ${signal ?? 'exit'}\n`)
    return how !== 'unsaved'
  },
  {
    onError() {
      process.stdout.write('crashed\n')
    },
  }
)
process.stdout.write('ready\n')
if (how === 'crash') {
  crash(new Error('the tree threw'))
} else if (how !== undefined) {
  unmount()
}

await done
