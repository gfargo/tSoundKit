import type { Clock, Timers } from '../stream.js'

type Pending = {
  at: number
  callback: () => void
  every: number | undefined
}

/**
A clock and timers that move only when a test says so, for anything that
takes tSoundKit's `Clock` and `Timers` (the stream, outputs, the looper's
saves). `time` is in seconds; timers are set in ms, as `setTimeout`'s are,
and run in time order as `advance` passes them.

```ts
const time = new FakeTime()
const output = openSomething({ clock: time.clock, timers: time.timers })
time.advance(0.5) // runs the timers due in the next half second
```
*/
export class FakeTime {
  /**
  Now, in seconds. Setting it moves the clock without running timers.
  */
  time: number
  readonly clock: Clock = () => this.time
  readonly timers: Timers = {
    set: (callback, ms) => this.add(callback, ms, undefined),
    clear: (handle) => {
      this.pending.delete(handle as number)
    },
    repeat: (callback, ms) => this.add(callback, ms, ms),
    clearRepeat: (handle) => {
      this.pending.delete(handle as number)
    },
  }

  private readonly pending = new Map<number, Pending>()
  private nextId = 1

  constructor(time = 0) {
    this.time = time
  }

  /**
  How many timers are waiting.
  */
  get count(): number {
    return this.pending.size
  }

  /**
  Move on `seconds`, running timers as they come due, each at its own time.
  */
  advance(seconds: number): void {
    const end = this.time + seconds
    for (;;) {
      let next: [number, Pending] | undefined
      for (const entry of this.pending) {
        if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) {
          next = entry
        }
      }

      if (!next) {
        break
      }

      const [id, timer] = next
      this.time = timer.at
      if (timer.every === undefined) {
        this.pending.delete(id)
      } else {
        timer.at += Math.max(timer.every, 1) / 1000
      }

      timer.callback()
    }

    this.time = end
  }

  /**
  Jump `seconds` ahead with no timer running in between, as when the
  process is suspended: every timer comes due that much later.
  */
  stall(seconds: number): void {
    this.time += seconds
    for (const timer of this.pending.values()) {
      timer.at += seconds
    }
  }

  private add(
    callback: () => void,
    ms: number,
    every: number | undefined
  ): number {
    const id = this.nextId++
    this.pending.set(id, {
      at: this.time + Math.max(ms, 0) / 1000,
      callback,
      every,
    })
    return id
  }
}
