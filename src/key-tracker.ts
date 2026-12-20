/**
 Turns raw terminal key events into key down / key up.
 
 Terminals that speak the kitty keyboard protocol (kitty, Ghostty, WezTerm,
 iTerm2, Alacritty, foot, Windows Terminal, VS Code, ...) report press,
 repeat and release events, which Ink 6.7+ passes through as
 `key.eventType`. Everything else only sends a character when a key goes
 down, followed by the OS auto-repeat while it is held. For those terminals
 the release is estimated: a key counts as held while auto-repeat keeps
 arriving, and as released once it stops.

 Until the terminal sends its first release or repeat, the tracker can't tell
 which kind it has, so it estimates. An app that knows the terminal reports
 releases (it turned the kitty flags on and the terminal confirmed them) can
 say so with `reportsReleases` or `noteReleaseReporting()`, and held keys stay
 down from the very first press.
 */

export type KeyEventType = 'press' | 'repeat' | 'release'

export type InputMode = 'unknown' | 'native' | 'estimated'

export type TrackerTimers = {
  set: (callback: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

export type KeyTrackerOptions = {
  onDown: (key: string) => void
  onUp: (key: string) => void
  now?: () => number
  timers?: TrackerTimers
  /**
  How long a key counts as held after its first character (covers the OS delay before auto-repeat starts).
  */
  firstHoldMs?: number
  /**
  How long a key counts as held after each auto-repeat character.
  */
  repeatHoldMs?: number
  /**
  Characters closer together than this are auto-repeat, not a new strike.
  */
  repeatGapMs?: number
  /**
  In terminals that report key releases, a second press of a key that still
  looks held counts as a fresh strike only after this long; sooner, it is the
  terminal sending auto-repeat as presses.
  */
  lostReleaseMs?: number
  /**
  Whether the terminal is known to report key releases: the app turned on the
  kitty keyboard protocol with the `reportEventTypes` flag and the terminal
  confirmed it. Presses are then trusted from the first key, so a held key
  stays down until its release. Left out, the tracker estimates releases until
  the terminal sends its first release or repeat.
  */
  reportsReleases?: boolean
}

/**
How far the gap before a key's first auto-repeat may stray from the delay
seen before.
*/
const INITIAL_DELAY_SLACK_MS = 40

/**
The longest a key counts as held after an auto-repeat character.
*/
const MAX_REPEAT_HOLD_MS = 250

/**
The longest gap that can be the OS's delay before auto-repeat. Windows goes
up to a second; X and Wayland desktops default to 500 to 660 ms.
*/
const MAX_INITIAL_DELAY_MS = 1200

const defaultTimers: TrackerTimers = {
  // A key still held as the app quits doesn't hold the process.
  set: (callback, ms) => setTimeout(callback, ms).unref(),
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout)
  },
}

export class KeyTracker {
  private readonly held = new Set<string>()
  private readonly timers = new Map<string, unknown>()
  // Keys whose last press came with no event type. The terminal will never
  // send their releases, even once it starts reporting them for new keys.
  private readonly untyped = new Set<string>()
  private readonly lastSeen = new Map<string, number>()
  /**
  Characters seen for each key since it was last struck.
  */
  private readonly followUps = new Map<string, number>()
  /**
  The gap before a key's latest re-strike, which may turn out to have been
  the OS's delay before auto-repeat.
  */
  private readonly maybeDelay = new Map<string, number>()
  private readonly options: Required<KeyTrackerOptions>
  /**
  Whether the terminal has sent a release or a repeat yet. Some terminals
  speak the protocol but send every key as a press, held keys included.
  */
  private reportsEventTypes = false
  /**
  The OS's delay before auto-repeat starts, once seen.
  */
  private initialDelay: number | undefined
  /**
  The gap between auto-repeat characters, once seen.
  */
  private repeatInterval: number | undefined

  mode: InputMode = 'unknown'

  constructor(options: KeyTrackerOptions) {
    this.options = {
      now: () => Date.now(),
      timers: defaultTimers,
      firstHoldMs: 550,
      repeatHoldMs: 120,
      // Auto-repeat comes every 90 ms on macOS by default, 30 to 40 on Linux.
      repeatGapMs: 140,
      lostReleaseMs: 1000,
      reportsReleases: false,
      ...options,
    }
    this.reportsEventTypes = this.options.reportsReleases
    this.mode = this.options.reportsReleases ? 'native' : 'unknown'
  }

  isHeld(key: string): boolean {
    return this.held.has(key)
  }

  /**
   Feed one key event. `type` is Ink's `key.eventType`, which is only set
   when the kitty keyboard protocol is active.
   */
  handle(key: string, type: KeyEventType | undefined): void {
    if (type === 'release' || type === 'repeat') {
      this.reportsEventTypes = true
    }

    if (type === undefined || !this.reportsEventTypes) {
      if (type === undefined && this.mode === 'unknown') {
        this.mode = 'estimated'
      }

      // Until the terminal shows that it reports releases, presses are
      // treated like plain characters: a held key arrives as a run of them.
      if (type === undefined) {
        this.untyped.add(key)
      } else {
        this.untyped.delete(key)
      }

      this.handleEstimated(key)
      return
    }

    this.switchToNative()

    const time = this.options.now()
    const gap = time - (this.lastSeen.get(key) ?? -Infinity)
    this.lastSeen.set(key, time)
    if (type === 'release') {
      this.up(key)
    } else if (type === 'press') {
      if (this.held.has(key) && gap < this.options.lostReleaseMs) {
        // Auto-repeat sent as presses: the key is still down.
        return
      }

      // A press for a key that still looks held, long after its last event,
      // means its release was lost (focus moved, say): strike it again.
      this.up(key)
      this.down(key)
    } else if (!this.held.has(key)) {
      this.down(key)
    }
    // A 'repeat' for a key that is already down changes nothing.
  }

  /**
  Record that the terminal sent a key without an event type, which means it
  can't report key releases.
  */
  noteLegacyInput(): void {
    if (this.mode === 'unknown') {
      this.mode = 'estimated'
    }
  }

  /**
  Record that the terminal reports key releases, e.g. once it has confirmed
  the kitty keyboard flags the app asked for. From then on presses are
  trusted, so a held key stays down until its release, even before any key
  has been let go. A key held so far with no event type is let go now, since
  its release will never come.
  */
  noteReleaseReporting(): void {
    this.reportsEventTypes = true
    this.switchToNative()
  }

  /**
  Release every held key, e.g. on exit or when the user hits panic.
  */
  releaseAll(): void {
    for (const key of this.held) {
      this.up(key)
    }
  }

  dispose(): void {
    this.clearTimers()
  }

  private switchToNative(): void {
    if (this.mode === 'native') {
      return
    }

    // The protocol switched on after startup detection. A key pressed
    // before then, with no event type, will never get a real release, so
    // let it go now; the others get theirs from the terminal.
    for (const untyped of this.untyped) {
      if (this.timers.has(untyped)) {
        this.up(untyped)
      }
    }

    this.clearTimers()
    this.untyped.clear()
    this.mode = 'native'
  }

  private handleEstimated(key: string): void {
    const { now, timers, firstHoldMs, repeatHoldMs, repeatGapMs } = this.options
    const time = now()
    const gap = time - (this.lastSeen.get(key) ?? -Infinity)
    this.lastSeen.set(key, time)
    const held = this.held.has(key)
    const followUps = this.followUps.get(key) ?? 0
    const isFastRepeat = held && gap < repeatGapMs
    // The first character after a strike comes after the OS's longer delay.
    const isFirstRepeat =
      held &&
      followUps === 0 &&
      this.initialDelay !== undefined &&
      Math.abs(gap - this.initialDelay) <= INITIAL_DELAY_SLACK_MS
    const isAutoRepeat = isFastRepeat || isFirstRepeat

    if (isFastRepeat) {
      this.repeatInterval = gap
      const delay = this.maybeDelay.get(key)
      if (followUps === 0 && delay !== undefined) {
        // Fast repeats straight after a re-strike: that re-strike was really
        // the first auto-repeat, so its gap is the OS's delay.
        this.initialDelay = delay
      }
    }

    this.maybeDelay.delete(key)
    if (isAutoRepeat) {
      this.followUps.set(key, followUps + 1)
    } else {
      // A fresh strike, even if the key still looked held: play it again.
      if (held) {
        this.up(key)
      }

      // If fast repeats follow, this was really the first auto-repeat and its
      // gap is the OS's delay. The key may already have been let go here,
      // when that delay is longer than the first hold.
      if (followUps === 0 && gap <= MAX_INITIAL_DELAY_MS) {
        this.maybeDelay.set(key, gap)
      }

      this.down(key)
      this.followUps.set(key, 0)
    }

    const existing = this.timers.get(key)
    if (existing !== undefined) {
      timers.clear(existing)
    }

    const hold = isAutoRepeat
      ? Math.min(
          MAX_REPEAT_HOLD_MS,
          Math.max(repeatHoldMs, (this.repeatInterval ?? 0) * 1.6)
        )
      : Math.max(
          firstHoldMs,
          (this.initialDelay ?? 0) + INITIAL_DELAY_SLACK_MS * 2
        )
    this.timers.set(
      key,
      timers.set(() => {
        this.timers.delete(key)
        this.up(key)
      }, hold)
    )
  }

  private down(key: string): void {
    if (this.held.has(key)) {
      return
    }

    this.held.add(key)
    this.options.onDown(key)
  }

  private up(key: string): void {
    const timer = this.timers.get(key)
    if (timer !== undefined) {
      this.options.timers.clear(timer)
      this.timers.delete(key)
    }

    if (!this.held.delete(key)) {
      return
    }

    this.options.onUp(key)
  }

  private clearTimers(): void {
    for (const timer of this.timers.values()) {
      this.options.timers.clear(timer)
    }

    this.timers.clear()
  }
}
