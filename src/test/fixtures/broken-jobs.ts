import { defineJobs, jobModule } from '../../worker-pool.js'

/*
A job module whose threads can't load it: importing it on a pool's
thread throws, so a pool using it has to run its jobs inline.
*/
// A pool's thread is the one started with job modules to load.
const threads = await import('node:worker_threads')
const data = threads.workerData as { modules?: unknown } | undefined
if (data?.modules !== undefined) {
  throw new Error('this module only loads outside a pool thread')
}

export const jobs = defineJobs({
  where: () => 'main',
})

export const brokenJobs = jobModule(
  new URL('broken-jobs.js', import.meta.url),
  jobs
)
