import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { defineJobs, jobModule, withTransfer } from '../../worker-pool.js'

/*
Jobs for the worker pool's tests: ones that hold their thread, crash it,
throw, or wait while watching their signal.
*/
export const jobs = defineJobs({
  echo: <Value>({ value }: { value: Value }) => value,
  /**
  Hold the thread for `ms` without yielding, as a long decode does.
  */
  spin({ ms }: { ms: number }) {
    const until = Date.now() + ms
    let turns = 0
    while (Date.now() < until) {
      turns++
    }

    return turns
  },
  /**
  Wait `ms`, stopping early when cancelled.
  */
  async wait({ ms }: { ms: number }, { signal }) {
    try {
      await delay(ms, undefined, { signal })
      return 'waited'
    } catch {
      return 'stopped'
    }
  },
  fail({ message }: { message: string }): never {
    throw new Error(message)
  },
  /**
  End the thread the job runs on, as a crash in native code would.
  */
  crash(): never {
    // eslint-disable-next-line unicorn/no-process-exit -- the crash is the point
    process.exit(3)
  },
  /**
  Hand back a buffer moved, not copied; `byteLength` says what was sent in.
  */
  double({ data }: { data: Float32Array }) {
    return withTransfer({
      sent: data.byteLength,
      data: data.map((value) => value * 2),
    })
  },
  /**
  A value that can't be posted back.
  */
  unpostable: () => ({
    call() {
      // A function can't be posted.
    },
  }),
  /**
  Whether this job runs on one of the pool's threads.
  */
  async where() {
    const threads = await import('node:worker_threads')
    const data = threads.workerData as { modules?: unknown } | undefined
    return data?.modules === undefined ? 'main' : 'thread'
  },
})

export const testJobs = jobModule(
  new URL('worker-jobs.js', import.meta.url),
  jobs
)
