import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { runUntilExit } from '../../terminal.js'
import { createAudioWorker } from '../../worker.js'

/*
An app saving a long take on its worker, for the Ctrl+C test: it starts the
save, prints `ready` and waits for a signal. runUntilExit closes the pool,
which stops the thread halfway through the save.
*/
const directory = process.argv[2]!
const worker = createAudioWorker()
// Once the thread is up, so the save is under way when `ready` is printed.
await worker.run('resample', { data: new Float32Array(4), from: 1, to: 1 })
const rate = 48_000
const data = new Float32Array(rate * 600)
for (let index = 0; index < data.length; index++) {
  data[index] = 0.5 * Math.sin(index / 20)
}

const markers = Array.from({ length: 63 }, (_, index) => (index + 1) * rate * 9)
const { promise: exited, resolve: unmount } = Promise.withResolvers<void>()
const app = {
  unmount,
  async waitUntilExit() {
    return exited
  },
}
const keepAlive = setInterval(() => {
  // Keeps the process alive, as Ink's input does.
}, 60_000)
const saving = worker.run(
  'saveSliceSet',
  {
    name: 'long take',
    take: {
      data,
      sampleRate: rate,
      trim: { start: 0, end: data.length },
      markers,
    },
    options: { directory },
  },
  { transfer: [data.buffer] }
)
void saving.then((result) => {
  process.stdout.write(`save: ${result.ok ? 'ok' : result.reason}\n`)
})
const done = runUntilExit(app, () => {
  clearInterval(keepAlive)
})
await delay(200)
process.stdout.write('ready\n')
await done
