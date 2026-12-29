/**
How long each look at the player lasts, in seconds. A player reports several
times in one, and the furthest of those is the one that counts, so a report
that is held up doesn't look like a gap.
*/
const WINDOW_SECONDS = 2

/**
How much further behind a player must be after a window for sound to have
gone missing in it, in seconds.
*/
const GAP_SECONDS = 0.01

/**
How long a player is left to open its sound device and catch up first.
*/
const START_SECONDS = 3

/**
How many windows are looked back over.
*/
const WINDOWS = 45

/**
This many windows with a gap, or this much sound lost over them, is too much.
*/
const TOO_MANY_GAPS = 3
const TOO_MUCH_LOST_SECONDS = 0.08

/**
More than this lost at once is not a busy machine: the app was suspended, or
the computer slept.
*/
const AWAY_SECONDS = 2

/**
Notices when a player keeps running out of sound. Its sound device plays on at
the same speed whatever happens, so each time it runs dry the player ends up
further behind the clock with what it has read, and never makes that up.
*/
export class GapWatch {
  private startedAt: number | undefined
  private windowEnd = 0
  private furthest = -Infinity
  private last: number | undefined
  private lost: number[] = []

  /**
  Take a report: the seconds of sound the player has read, at `now` on a
  steady clock. Returns whether there have been too many gaps, and then starts
  counting again.
  */
  report(readSeconds: number, now: number): boolean {
    if (this.startedAt === undefined) {
      this.startedAt = now
      this.windowEnd = now + START_SECONDS
    }

    if (now < this.windowEnd) {
      this.furthest = Math.max(this.furthest, readSeconds - now)
      return false
    }

    const { furthest, last } = this
    this.furthest = readSeconds - now
    this.windowEnd = now + WINDOW_SECONDS
    if (furthest === -Infinity) {
      return false
    }

    this.last = furthest
    if (last === undefined) {
      return false
    }

    const lost = last - furthest
    if (lost > AWAY_SECONDS) {
      this.lost = []
      return false
    }

    this.lost = [...this.lost, lost].slice(-WINDOWS)
    const gaps = this.lost.filter((seconds) => seconds >= GAP_SECONDS)
    const total = gaps.reduce((sum, seconds) => sum + seconds, 0)
    if (gaps.length < TOO_MANY_GAPS && total < TOO_MUCH_LOST_SECONDS) {
      return false
    }

    this.lost = []
    return true
  }

  /**
  Start again, for a new player.
  */
  reset(): void {
    this.startedAt = undefined
    this.furthest = -Infinity
    this.last = undefined
    this.lost = []
  }
}
