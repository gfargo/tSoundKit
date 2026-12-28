import process from 'node:process'

/**
Tells when the process goes on after being stopped, as by Ctrl+Z and `fg`.
What came in meanwhile is handed to the app before Node says so with SIGCONT,
so this also tells when the process has been away for longer than it should:
then it may have been stopped, or only have been busy, and a SIGCONT that
follows says which.
*/
export type ResumeWatcher = {
  /**
  The process was away. If it was stopped, `resumed` follows within
  `RESUME_SIGNAL_MS`.
  */
  away: () => void
  resumed: () => void
}

/**
How long after `away` to wait for `resumed`. The signal is there already, so
this only has to outlast one round of the event loop.
*/
export const RESUME_SIGNAL_MS = 20

const BEAT_MS = 250
/**
Well over a beat, as a busy machine makes them late.
*/
const AWAY_MS = 1000

const watchers = new Set<ResumeWatcher>()
let timer: ReturnType<typeof setInterval> | undefined
let lastBeat = 0

/**
Notice now whether the process was away. Call it before handling anything
that could have waited while it was: the next beat may come only after that.
*/
export const checkAway = (): void => {
  const now = performance.now()
  const away = now - lastBeat >= AWAY_MS
  lastBeat = now
  if (!away) {
    return
  }

  for (const watcher of watchers) {
    watcher.away()
  }
}

const onResume = (): void => {
  lastBeat = performance.now()
  for (const watcher of watchers) {
    watcher.resumed()
  }
}

/**
Start watching. Returns a function that stops. All watchers share one timer
and one signal listener, and neither keeps the process alive.
*/
export const watchResume = (watcher: ResumeWatcher): (() => void) => {
  if (watchers.size === 0) {
    lastBeat = performance.now()
    timer = setInterval(checkAway, BEAT_MS)
    timer.unref()
    // Windows can't stop a process and never sends this.
    process.on('SIGCONT', onResume)
  }

  watchers.add(watcher)
  return () => {
    watchers.delete(watcher)
    if (watchers.size > 0) {
      return
    }

    clearInterval(timer)
    process.off('SIGCONT', onResume)
  }
}
