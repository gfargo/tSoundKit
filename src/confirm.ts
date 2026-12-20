import type { KeyEventType } from './key-tracker.js'

/**
The question a `ConfirmTwice` is waiting on: which key answers it and what
the app said.
*/
export type PendingConfirm = {
  key: string
  message: string
}

/**
Why a question went away without its action: it timed out, another key was
pressed, or the app called `cancel`.
*/
export type CancelReason = 'timeout' | 'otherKey' | 'cancel'

/**
What `ask` did with a press: asked the question, ran the action, is waiting
to be sure the press wasn't auto-repeat (legacy terminals only), or ignored
it as auto-repeat.
*/
export type AskResult = 'asked' | 'confirmed' | 'waiting' | 'ignored'

type Timer = ReturnType<typeof setTimeout>

export type ConfirmTwiceOptions = {
  /**
  How long the question stands, in ms. Default 3000.
  */
  windowMs?: number
  /**
  Two presses of one key closer than this, in ms, with no release reported
  between them, are the terminal's auto-repeat, not a second press. Default
  150.
  */
  repeatGapMs?: number
  /**
  The question went away without its action, so the app can take down its
  message.
  */
  onCancel?: (pending: PendingConfirm, reason: CancelReason) => void
  /**
  For tests.
  */
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => Timer
  clearTimer?: (timer: Timer) => void
}

/**
"Press again to clear": the first press of a key asks, a second press of the
same key confirms. The question lapses after a few seconds or on any other
key, so a stale question can never clear the loop much later.

Holding the key doesn't confirm. In kitty terminals a held key sends
`repeat` events, which are ignored. Without the protocol a held key sends the
same character over and over: a press then waits `repeatGapMs`, and runs the
action only if no other press of that key follows it in that time.

```ts
const confirm = new ConfirmTwice({
  onCancel: ({ message }) => machine.unsay(message),
})

handle(press: KeyPress) {
  // Every key first, releases included: another key cancels the question.
  confirm.key(askKeyOf(press), press.type)
  if (sharedAction(press) === 'clear') {
    confirm.ask('clear', 'Press \\ again to clear the loop', () => {
      machine.clear()
    }, press.type)
  }
}
```

An action that waits for `repeatGapMs` runs from a timer, so the app must
redraw on its own after the action (as the apps do from their machine's
change events).
*/
export class ConfirmTwice {
  private readonly windowMs: number
  private readonly repeatGapMs: number
  private readonly onCancel:
    ((pending: PendingConfirm, reason: CancelReason) => void) | undefined

  private readonly now: () => number
  private readonly setTimer: (callback: () => void, ms: number) => Timer
  private readonly clearTimer: (timer: Timer) => void
  private question:
    | (PendingConfirm & {
        lastPressAt: number
        expiry: Timer
        confirming: Timer | undefined
      })
    | undefined

  constructor({
    windowMs = 3000,
    repeatGapMs = 150,
    onCancel,
    now = Date.now,
    // A question left open as the app quits doesn't hold the process.
    setTimer = (callback, ms) => setTimeout(callback, ms).unref(),
    clearTimer = (timer) => {
      clearTimeout(timer)
    },
  }: ConfirmTwiceOptions = {}) {
    this.windowMs = windowMs
    this.repeatGapMs = repeatGapMs
    this.onCancel = onCancel
    this.now = now
    this.setTimer = setTimer
    this.clearTimer = clearTimer
  }

  /**
  The question waiting on its second press, if any.
  */
  get pending(): PendingConfirm | undefined {
    const { question } = this
    return question === undefined
      ? undefined
      : { key: question.key, message: question.message }
  }

  /**
  Hear every key, before acting on it: a press of any key but the one the
  question waits for cancels it. `key` is the app's name for the key's
  question (such as `clear`), or `undefined` for a key that asks nothing.
  Releases and repeats never cancel.
  */
  key(key: string | undefined, type?: KeyEventType): void {
    if (
      type === 'release' ||
      type === 'repeat' ||
      this.question === undefined ||
      key === this.question.key
    ) {
      return
    }

    this.cancel('otherKey')
  }

  /**
  A press of `key`: ask with `message` the first time, run `action` on the
  second press within `windowMs`. Pass the press's event type where the
  terminal gives one.
  */
  ask(
    key: string,
    message: string,
    action: () => void,
    type?: KeyEventType
  ): AskResult {
    if (type === 'release' || type === 'repeat') {
      return 'ignored'
    }

    const now = this.now()
    const { question } = this
    if (question?.key !== key) {
      this.cancel('otherKey')

      this.question = {
        key,
        message,
        lastPressAt: now,
        expiry: this.setTimer(() => {
          this.cancel('timeout')
        }, this.windowMs),
        confirming: undefined,
      }
      return 'asked'
    }

    if (type === 'press') {
      this.finish(action)
      return 'confirmed'
    }

    // No event types: auto-repeat looks like more presses.
    const sinceLast = now - question.lastPressAt
    question.lastPressAt = now
    if (question.confirming !== undefined) {
      this.clearTimer(question.confirming)
      question.confirming = undefined
      return 'ignored'
    }

    if (sinceLast < this.repeatGapMs) {
      return 'ignored'
    }

    question.confirming = this.setTimer(() => {
      this.finish(action)
    }, this.repeatGapMs)
    return 'waiting'
  }

  /**
  Drop the question without its action.
  */
  cancel(reason: CancelReason = 'cancel'): void {
    const { question } = this
    if (question === undefined) {
      return
    }

    this.stop()
    this.onCancel?.({ key: question.key, message: question.message }, reason)
  }

  /**
  Stop the timers, as on exit, without telling the app.
  */
  dispose(): void {
    this.stop()
  }

  private finish(action: () => void): void {
    this.stop()
    action()
  }

  private stop(): void {
    const { question } = this
    if (question === undefined) {
      return
    }

    this.clearTimer(question.expiry)
    if (question.confirming !== undefined) {
      this.clearTimer(question.confirming)
    }

    this.question = undefined
  }
}
