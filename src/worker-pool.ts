/*
Heavy work off the main thread: decoding WAV files, resampling, finding
pitches and hits. A pool of `worker_threads` runs named jobs, so a key press
or an audio block never waits on them; the main thread only awaits results.

This module imports nothing from Node at load time, so a browser bundle can
take it and run the same jobs in process (`inline`). `worker` has the audio
jobs every app shares.
*/

/**
How a job ended. A job never rejects: a failure comes back as a value.

- `failed`: the job threw; `error` is its message.
- `cancelled`: the caller's signal aborted it, or a newer job on the same
  lane took its place.
- `crashed`: the thread running it stopped, as an out-of-memory error does.
  The pool starts another for the next job.
- `closed`: the pool was closed before the job finished.
*/
export type JobResult<Value> =
  | { ok: true; value: Value }
  | {
      ok: false
      reason: 'failed' | 'cancelled' | 'crashed' | 'closed'
      error: string
    }

/**
What a job is given besides its input. `signal` aborts when the caller
cancels; a job that awaits between steps can stop early by checking it.
*/
export type JobContext = { signal: AbortSignal }

/**
A value handed back with the buffers to move rather than copy. Made by
`withTransfer`.
*/
export class Transfer<Value> {
  constructor(
    readonly value: Value,
    readonly transfer: readonly ArrayBuffer[]
  ) {}
}

// Jobs take any input; the table's own types give each one its shape.

type AnyJob = (input: any, context: JobContext) => unknown

/**
Jobs by name. Each takes one input that can be posted to a thread (plain
objects, arrays, typed arrays) and gives back a value that can too.
*/
export type JobTable = Record<string, AnyJob>

/**
What a job gives back once awaited, without its `Transfer` wrapper.
*/
export type JobOutput<Job extends AnyJob> =
  Awaited<ReturnType<Job>> extends Transfer<infer Value>
    ? Value
    : Awaited<ReturnType<Job>>

/**
What a job takes. A job that takes nothing is run with `{}` or `undefined`.
*/
export type JobInput<Job extends AnyJob> = Parameters<Job>['length'] extends 0
  ? Record<string, never> | undefined
  : Parameters<Job>[0]

/**
The buffers under every typed array in `value`, once each, for moving it to
or from a thread without a copy. Shared memory is left out, as it is never
moved.
*/
export const transferablesOf = (value: unknown): ArrayBuffer[] => {
  const found = new Set<ArrayBuffer>()
  const seen = new Set<unknown>()
  const visit = (item: unknown) => {
    if (typeof item !== 'object' || item === null || seen.has(item)) {
      return
    }

    seen.add(item)
    if (ArrayBuffer.isView(item)) {
      if (item.buffer instanceof ArrayBuffer) {
        found.add(item.buffer)
      }

      return
    }

    if (item instanceof ArrayBuffer) {
      found.add(item)
      return
    }

    if (item instanceof Map) {
      for (const [key, entry] of item) {
        visit(key)
        visit(entry)
      }

      return
    }

    for (const entry of Array.isArray(item) || item instanceof Set
      ? item
      : Object.values(item)) {
      visit(entry)
    }
  }

  visit(value)
  return [...found]
}

/**
Hand `value` back from a job with its buffers moved, not copied: all of
them, or those in `transfer`. A moved buffer is gone from the thread that
sent it, so don't use it for something the job keeps, such as a cache;
send a copy of that.
*/
export const withTransfer = <Value>(
  value: Value,
  transfer: readonly ArrayBuffer[] = transferablesOf(value)
): Transfer<Value> => new Transfer(value, transfer)

/**
A copy of a typed array that owns its whole buffer, ready to move to a
thread. Posting a `subarray` sends the whole buffer under it, so a slice of
a ten-minute take would send all ten minutes; this sends the slice alone.
A view that already covers its whole buffer is returned as it is.
*/
export const ownBuffer = <View extends Float32Array | Uint8Array>(
  view: View
): View =>
  view.byteOffset === 0 && view.byteLength === view.buffer.byteLength
    ? view
    : // A copy of just the view's part, in a buffer of its own.
      // eslint-disable-next-line unicorn/prefer-spread -- a typed array, not a list
      (view.slice() as View)

/**
Name a table of jobs, keeping each job's types.
*/
export const defineJobs = <const Jobs extends JobTable>(jobs: Jobs): Jobs =>
  jobs

/**
A table of jobs and the built module that exports it as `jobs`, so a thread
can import it. `url` is usually `new URL('./my-jobs.js', import.meta.url)`
from the module itself or one next to it.
*/
export type JobModule<Jobs extends JobTable = JobTable> = {
  readonly url: string | URL
  readonly jobs: Jobs
}

/**
Pair a job table with the module it is exported from.
*/
export const jobModule = <Jobs extends JobTable>(
  url: string | URL,
  jobs: Jobs
): JobModule<Jobs> => ({ url, jobs })

/**
The parts of a `worker_threads` Worker the pool uses, so tests can stand
one in.
*/
export type ThreadLike = {
  postMessage(message: unknown, transfer?: readonly ArrayBuffer[]): void
  on(event: 'message', listener: (message: ThreadMessage) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  ref(): void
  unref(): void
  terminate(): Promise<unknown> | unknown
}

/**
What a thread posts back.
*/
export type ThreadMessage =
  | { type: 'ready' }
  | { type: 'fatal'; error: string }
  | { type: 'done'; id: number; value: unknown }
  | { type: 'failed'; id: number; error: string }

/**
What the pool posts to a thread.
*/
export type PoolMessage =
  | { type: 'run'; id: number; name: string; input: unknown }
  | { type: 'cancel'; id: number }

/**
Start a thread that loads the job modules at `modules` (file URLs).
*/
export type StartThread = (modules: readonly string[]) => ThreadLike

export type RunOptions = {
  /**
  Cancel the job: it resolves as `cancelled` at once, whether it was waiting
  or running.
  */
  signal?: AbortSignal
  /**
  Buffers in the input to move to the thread rather than copy. They are
  unusable here afterwards. Default: none, so the input is copied.
  */
  transfer?: readonly ArrayBuffer[]
}

export type WorkerPoolOptions = {
  /**
  How many threads run jobs at once (default 1). Jobs wait their turn in the
  order they were asked for.
  */
  size?: number
  /**
  Run every job in this thread instead, one at a time on a timer tick, as
  when there are no threads (a browser). Default: only when threads can't
  start.
  */
  inline?: boolean
  /**
  How long a cancelled job may go on running before its thread is stopped
  and a new one started, in milliseconds (default 50). A job that checks its
  signal ends sooner; one that never yields is stopped.
  */
  cancelGraceMs?: number
  /**
  For tests: how a thread is started. Default: a `worker_threads` Worker
  running `worker-thread.js` from this package's `dist`.
  */
  startThread?: StartThread
}

/**
The jobs of a lane: each `run` cancels the one before it if that hasn't
finished, as when someone picks another set before the first has loaded.
*/
export type Lane<Jobs extends JobTable> = {
  run<Name extends keyof Jobs & string>(
    name: Name,
    input: JobInput<Jobs[Name]>,
    options?: RunOptions
  ): Promise<JobResult<JobOutput<Jobs[Name]>>>
  /**
  Cancel the lane's unfinished job, if any.
  */
  cancel(): void
}

export type WorkerPool<Jobs extends JobTable> = {
  /**
  Run a job and wait for how it ended. Never rejects.
  */
  run<Name extends keyof Jobs & string>(
    name: Name,
    input: JobInput<Jobs[Name]>,
    options?: RunOptions
  ): Promise<JobResult<JobOutput<Jobs[Name]>>>
  /**
  A lane of jobs where only the newest matters.
  */
  lane(): Lane<Jobs>
  /**
  Start the threads now, so the first job doesn't wait for one to start.
  */
  warm(): void
  /**
  `threads` while jobs run on threads, `inline` when they run in this
  thread: asked for, or because threads couldn't start.
  */
  readonly mode: 'threads' | 'inline'
  /**
  Jobs waiting or running.
  */
  readonly pending: number
  /**
  Stop every thread. Jobs not finished resolve as `closed`, and later ones
  too. Safe to call more than once.
  */
  close(): Promise<void>
}

type UnionToIntersection<Union> = (
  Union extends unknown ? (argument: Union) => void : never
) extends (argument: infer Intersection) => void
  ? Intersection
  : never

/**
The jobs of several modules together.
*/
export type JobsOf<Modules extends readonly JobModule[]> =
  UnionToIntersection<Modules[number]['jobs']> extends infer Jobs extends
    JobTable
    ? Jobs
    : never

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const unwrap = (
  output: unknown
): { value: unknown; transfer: ArrayBuffer[] } =>
  output instanceof Transfer
    ? { value: output.value, transfer: [...output.transfer] }
    : { value: output, transfer: [] }

/**
Run one job from `table`, as a thread or the inline fallback does. Throws
what the job throws.
*/
export const runJob = async (
  table: JobTable,
  name: string,
  input: unknown,
  context: JobContext
): Promise<{ value: unknown; transfer: ArrayBuffer[] }> => {
  const job = Object.hasOwn(table, name) ? table[name] : undefined
  if (job === undefined) {
    throw new Error(`no job named ${name}`)
  }

  return unwrap(await job(input, context))
}

const open = new Set<{ close(): Promise<void> }>()

/**
Close every pool still open, as an app does on its way out.
`runUntilExit` calls it after the app's own shutdown.
*/
export const closeWorkerPools = async (): Promise<void> => {
  await Promise.all([...open].map(async (pool) => pool.close()))
}

/**
Start a `worker_threads` Worker on the thread entry, or undefined where
there are no threads. Node is reached through `getBuiltinModule`, so a
bundler for the browser finds no import to follow.
*/
const defaultStartThread = (): StartThread | undefined => {
  type Node = {
    getBuiltinModule?: (name: string) => unknown
    execArgv?: string[]
  }
  // Not imported, so a browser bundle has no Node module to look for.
  // eslint-disable-next-line n/prefer-global/process, unicorn/no-unnecessary-global-this
  const node = (globalThis as { process?: Node }).process
  const threads = node?.getBuiltinModule?.('node:worker_threads') as
    | {
        Worker: new (
          url: URL,
          options: { workerData: unknown; execArgv?: string[] }
        ) => ThreadLike
      }
    | undefined
  if (threads === undefined) {
    return undefined
  }

  const entry = new URL('worker-thread.js', import.meta.url)
  // A thread takes the process's Node flags, but `--input-type` is only for
  // the code given with `--eval` and stops a thread loading a file.
  const execArgv = (node?.execArgv ?? []).filter(
    (flag) => !flag.startsWith('--input-type')
  )
  return (modules) =>
    new threads.Worker(entry, { workerData: { modules }, execArgv })
}

type Task = {
  id: number
  name: string
  input: unknown
  transfer: readonly ArrayBuffer[]
  settle: (result: JobResult<unknown>) => void
  controller: AbortController
  thread?: Thread
  started: boolean
  done: boolean
}

type Thread = {
  handle: ThreadLike
  ready: boolean
  task?: Task
  stopping: boolean
}

/**
A pool of threads running the jobs in `modules`. Each module's `url` is
imported by every thread; its `jobs` run in this thread when there are no
threads. Threads don't keep the process alive while idle, and are stopped
by `close`, by `closeWorkerPools` or by `runUntilExit`.

Where threads can't start (a browser, or an entry that fails to load) the
jobs run in this thread instead, one at a time, each on its own timer tick.
That still holds the thread while a job runs, so it is a fallback, not a
way to keep the sound going.

```ts
const pool = createWorkerPool({ modules: [audioJobs] })
const loaded = await pool.run('loadSliceSet', { folder, sampleRate })
if (loaded.ok) {
  play(loaded.value)
} else {
  say(`Couldn't load it: ${loaded.error}`)
}
```
*/
export const createWorkerPool = <const Modules extends readonly JobModule[]>({
  modules,
  size = 1,
  inline = false,
  cancelGraceMs = 50,
  startThread,
}: WorkerPoolOptions & { modules: Modules }): WorkerPool<JobsOf<Modules>> => {
  type Jobs = JobsOf<Modules>
  const table: JobTable = {}
  for (const each of modules) {
    Object.assign(table, each.jobs)
  }

  const urls = modules.map((each) => String(each.url))
  const start = inline ? undefined : (startThread ?? defaultStartThread())
  let mode: 'threads' | 'inline' = start === undefined ? 'inline' : 'threads'
  let closed = false
  let nextId = 1
  // Threads that stopped before they were ever ready. Two in a row and the
  // pool runs inline: the entry or a module can't load.
  let failedStarts = 0
  const queue: Task[] = []
  const tasks = new Map<number, Task>()
  const threads = new Set<Thread>()
  let inlineTimer: ReturnType<typeof setTimeout> | undefined
  let inlineBusy = false

  const finish = (task: Task, result: JobResult<unknown>) => {
    if (task.done) {
      return
    }

    task.done = true
    tasks.delete(task.id)
    const at = queue.indexOf(task)
    if (at !== -1) {
      queue.splice(at, 1)
    }

    task.settle(result)
  }

  const idle = (thread: Thread) => {
    thread.task = undefined
    thread.handle.unref()
  }

  const retire = (thread: Thread) => {
    thread.stopping = true
    threads.delete(thread)
    void Promise.resolve(thread.handle.terminate()).catch(() => {
      // Already gone.
    })
  }

  const fallBackInline = () => {
    mode = 'inline'
    for (const thread of threads) {
      retire(thread)
    }

    pump()
  }

  const lost = (thread: Thread, why: string) => {
    if (thread.stopping) {
      return
    }

    threads.delete(thread)
    thread.stopping = true
    if (!thread.ready) {
      // Jobs only go to a thread once it's ready, so none was lost.
      failedStarts++
      if (failedStarts >= 2) {
        fallBackInline()
        return
      }
    }

    if (thread.task) {
      finish(thread.task, {
        ok: false,
        reason: 'crashed',
        error: `the worker thread stopped: ${why}`,
      })
    }

    pump()
  }

  const spawn = (wanted: boolean): Thread | undefined => {
    let handle: ThreadLike
    try {
      handle = start!(urls)
    } catch {
      fallBackInline()
      return undefined
    }

    const thread: Thread = { handle, ready: false, stopping: false }
    threads.add(thread)
    // Kept alive only while someone waits for it.
    if (!wanted) {
      handle.unref()
    }

    handle.on('message', (message) => {
      switch (message.type) {
        case 'ready': {
          thread.ready = true
          failedStarts = 0
          pump()
          if (thread.task === undefined) {
            handle.unref()
          }

          break
        }

        case 'fatal': {
          lost(thread, message.error)
          void Promise.resolve(handle.terminate()).catch(() => {
            // Already gone.
          })
          break
        }

        case 'done':
        case 'failed': {
          const task = tasks.get(message.id)
          if (thread.task?.id === message.id) {
            idle(thread)
          }

          if (task) {
            finish(
              task,
              message.type === 'done'
                ? { ok: true, value: message.value }
                : { ok: false, reason: 'failed', error: message.error }
            )
          }

          pump()
          break
        }
      }
    })
    handle.on('error', (error) => {
      lost(thread, error.message)
    })
    handle.on('exit', (code) => {
      lost(thread, `exit code ${code}`)
    })
    return thread
  }

  const runInline = async (task: Task) => {
    inlineBusy = true
    task.started = true
    try {
      const { value } = await runJob(table, task.name, task.input, {
        signal: task.controller.signal,
      })
      finish(task, { ok: true, value })
    } catch (error) {
      finish(task, { ok: false, reason: 'failed', error: messageOf(error) })
    } finally {
      inlineBusy = false
      pump()
    }
  }

  const pump = () => {
    if (closed) {
      return
    }

    if (mode === 'inline') {
      if (inlineBusy || inlineTimer !== undefined || queue.length === 0) {
        return
      }

      // One job a tick, so the timers and input between them still run.
      inlineTimer = setTimeout(() => {
        inlineTimer = undefined
        const task = queue.shift()
        if (task) {
          void runInline(task)
        }
      }, 0)
      return
    }

    while (queue.length > 0) {
      const free = [...threads].find(
        (each) => each.ready && each.task === undefined
      )
      if (free === undefined) {
        // Start another if every thread is busy, and wait for it to be ready.
        let starting = 0
        for (const each of threads) {
          if (each.ready) {
            continue
          }

          starting++
          each.handle.ref()
        }

        while (threads.size < size && starting < queue.length) {
          if (spawn(true) === undefined) {
            return
          }

          starting++
        }

        return
      }

      const task = queue.shift()!
      task.thread = free
      task.started = true
      free.task = task
      free.handle.ref()
      try {
        free.handle.postMessage(
          { type: 'run', id: task.id, name: task.name, input: task.input },
          task.transfer
        )
      } catch (error) {
        // The input can't be posted, as a function can't: say so.
        idle(free)
        finish(task, { ok: false, reason: 'failed', error: messageOf(error) })
      }
    }
  }

  const cancel = (task: Task) => {
    if (task.done) {
      return
    }

    const { thread } = task
    task.controller.abort()
    finish(task, { ok: false, reason: 'cancelled', error: 'cancelled' })
    if (thread?.task !== task) {
      return
    }

    try {
      thread.handle.postMessage({ type: 'cancel', id: task.id })
    } catch {
      // The thread is going anyway.
    }

    // A job that never yields can't see the signal: stop its thread.
    setTimeout(() => {
      if (thread.task !== task) {
        return
      }

      retire(thread)
      pump()
    }, cancelGraceMs).unref?.()
  }

  const run = async (
    name: string,
    input: unknown,
    { signal, transfer = [] }: RunOptions = {}
  ): Promise<JobResult<unknown>> => {
    if (closed) {
      return { ok: false, reason: 'closed', error: 'the worker pool is closed' }
    }

    if (signal?.aborted) {
      return { ok: false, reason: 'cancelled', error: 'cancelled' }
    }

    const { promise, resolve } = Promise.withResolvers<JobResult<unknown>>()
    const task: Task = {
      id: nextId++,
      name,
      input,
      transfer,
      settle: resolve,
      controller: new AbortController(),
      started: false,
      done: false,
    }
    tasks.set(task.id, task)
    queue.push(task)
    const onAbort = () => {
      cancel(task)
    }

    signal?.addEventListener('abort', onAbort, { once: true })
    pump()
    try {
      return await promise
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  const pool: WorkerPool<Jobs> = {
    run: run as WorkerPool<Jobs>['run'],
    lane() {
      let current: AbortController | undefined
      return {
        run: (async (
          name: string,
          input: unknown,
          options: RunOptions = {}
        ) => {
          current?.abort()
          const controller = new AbortController()
          current = controller
          const outer = options.signal
          const onOuter = () => {
            controller.abort()
          }

          outer?.addEventListener('abort', onOuter, { once: true })
          if (outer?.aborted) {
            controller.abort()
          }

          try {
            return await run(name, input, {
              ...options,
              signal: controller.signal,
            })
          } finally {
            outer?.removeEventListener('abort', onOuter)
            if (current === controller) {
              current = undefined
            }
          }
        }) as Lane<Jobs>['run'],
        cancel() {
          current?.abort()
          current = undefined
        },
      }
    },
    warm() {
      if (closed || mode === 'inline') {
        return
      }

      while (threads.size < size) {
        if (spawn(false) === undefined) {
          return
        }
      }
    },
    get mode() {
      return mode
    },
    get pending() {
      return tasks.size
    },
    async close() {
      if (closed) {
        return
      }

      closed = true
      open.delete(pool)
      clearTimeout(inlineTimer)
      for (const task of tasks.values()) {
        task.controller.abort()
        finish(task, {
          ok: false,
          reason: 'closed',
          error: 'the worker pool is closed',
        })
      }

      const stopping = [...threads].map(async (thread) => {
        thread.stopping = true
        try {
          await thread.handle.terminate()
        } catch {
          // Already gone.
        }
      })
      threads.clear()
      // A thread being stopped doesn't keep the event loop going, so with
      // nothing else to wait for `await close()` would end the process (or
      // a test's thread) before the threads have stopped.
      const hold = setInterval(() => {
        // Only holds the loop.
      }, 60_000)
      try {
        await Promise.all(stopping)
      } finally {
        clearInterval(hold)
      }
    },
  }
  open.add(pool)
  return pool
}
