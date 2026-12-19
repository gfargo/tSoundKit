import { parentPort, workerData } from 'node:worker_threads'
import process from 'node:process'
import {
  runJob,
  type JobTable,
  type PoolMessage,
  type ThreadMessage,
} from './worker-pool.js'

/*
The thread `createWorkerPool` starts: it imports the job modules it was
given, says it's ready, then runs each job it's sent and posts back how it
ended. A job's failure is posted as a value; only a crash ends the thread.
*/

const port = parentPort!
const post = (message: ThreadMessage, transfer: ArrayBuffer[] = []) => {
  port.postMessage(message, transfer)
}

const { modules } = workerData as { modules: readonly string[] }
const table: JobTable = {}
try {
  for (const url of modules) {
    // eslint-disable-next-line no-await-in-loop -- modules load in order
    const module = (await import(url)) as { jobs?: JobTable }
    if (typeof module.jobs !== 'object' || module.jobs === null) {
      throw new Error(`${url} doesn't export jobs`)
    }

    Object.assign(table, module.jobs)
  }
} catch (error) {
  post({
    type: 'fatal',
    error: error instanceof Error ? error.message : String(error),
  })
  process.exit(1)
}

const running = new Map<number, AbortController>()
const runMessage = async (message: PoolMessage & { type: 'run' }) => {
  const controller = new AbortController()
  running.set(message.id, controller)
  try {
    const { value, transfer } = await runJob(
      table,
      message.name,
      message.input,
      { signal: controller.signal }
    )
    post({ type: 'done', id: message.id, value }, transfer)
  } catch (error) {
    post({
      type: 'failed',
      id: message.id,
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    running.delete(message.id)
  }
}

port.on('message', (message: PoolMessage) => {
  if (message.type === 'cancel') {
    running.get(message.id)?.abort()
    return
  }

  void runMessage(message)
})
post({ type: 'ready' })
