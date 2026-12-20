import { pbkdf2, pbkdf2Sync } from 'node:crypto'
import process from 'node:process'
import { endProcess, runUntilExit } from '../../terminal.js'

/*
A process that ends the way the apps do, through `runUntilExit`, just as V8
is short of memory and a job is running on libuv's threads. Run with
`--stress-concurrent-allocation`, V8's background threads then wait for a
garbage collection the main thread never makes, so `process.exit()` hangs on
Node 24 and 26 before 26.15.1 (nodejs/node#64274). `exit` as the first
argument ends it that way, to show the hang; anything else ends it with
`endProcess`, as `runUntilExit` does by default. (From tPiano's test, where
a few quits in a hundred hung just after its note threads were busy.)
*/

const exitAtOnce = process.argv[2] === 'exit'

// A small live set keeps the old generation's limit low.
const keep: Array<{ index: number }> = []
for (let index = 0; index < 100_000; index++) {
  keep.push({ index })
}

// A job that keeps libuv's threads busy for about half a second, so the
// main thread waits outside JavaScript as the process ends.
const probe = 200_000
const start = process.hrtime.bigint()
pbkdf2Sync('a', 'b', probe, 64, 'sha512')
const perIteration = Number(process.hrtime.bigint() - start) / probe
const iterations = Math.ceil(5e8 / perIteration)

const ended = Promise.withResolvers<void>()
const app = {
  unmount() {
    ended.resolve()
  },
  async waitUntilExit() {
    return ended.promise
  },
}

setTimeout(() => {
  app.unmount()
}, 300)

await runUntilExit(
  app,
  () => {
    pbkdf2('a', 'b', iterations, 64, 'sha512', () => undefined)
    // Use up the old generation's room, so the next allocation on a
    // background thread has to wait for a collection.
    for (let index = 0; index < 40; index++) {
      // eslint-disable-next-line unicorn/no-new-array -- a large array, fast
      new Array(100_000).fill(index)
    }

    return true
  },
  {
    signals: [],
    exit: exitAtOnce
      ? // eslint-disable-next-line unicorn/no-process-exit -- the hang shown
        (code) => process.exit(code)
      : // The job may outlast the usual two seconds on a busy machine, and
        // then the fallback would be the process.exit() this shows hanging.
        (code) => {
          endProcess(code, { ms: 60_000 })
        },
  }
)
