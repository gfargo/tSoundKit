/**
The two kinds of message an app shows on its message line.

- A notice says what just happened ("Saved kick-2.wav"). It fades after a
  few seconds, and playing notes doesn't wipe it.
- A problem says something is wrong and stays until the player dismisses
  it with Esc or the condition clears ("No sound player: install SoX").
  It is drawn with "!" in the error colour, so it reads the same without
  colour.
*/
export type MessageKind = 'notice' | 'problem'

export type ShownMessage = {
  readonly kind: MessageKind
  readonly text: string
  /**
  A shorter wording for a narrow window, if the app gave one.
  */
  readonly short?: string
}

export type Problem = ShownMessage & {
  readonly kind: 'problem'
  /**
  What the problem is about, so it can be cleared when that comes right.
  */
  readonly id: string
  /**
  Whether Esc has hidden it. It is still listed by `recall()`.
  */
  readonly dismissed: boolean
}

/**
How long a notice shows, in milliseconds.
*/
export const NOTICE_MS = 4000

/**
The mark before a problem's text.
*/
export const PROBLEM_MARK = '!'

export type MessageBoardOptions = {
  /**
  How long a notice shows. `NOTICE_MS` by default.
  */
  readonly noticeMs?: number
  /**
  The clock, in milliseconds. `Date.now` by default.
  */
  readonly now?: () => number
}

export type NoticeOptions = {
  readonly short?: string
  /**
  Show this notice only the first time it is given with this key, such as
  `'releases'` for "Key releases are estimated in this terminal".
  */
  readonly once?: string
}

export type ProblemOptions = {
  readonly short?: string
  /**
  What it is about. Giving a problem with an id already shown replaces it.
  The text by default.
  */
  readonly id?: string
}

type Notice = ShownMessage & { readonly until: number }

/**
An app's messages: at most one notice at a time, which fades, and any
number of problems, which stay. The line shows the newest problem not yet
dismissed, else the notice. Note keys need not touch it.

```ts
const messages = new MessageBoard()
messages.notice('Saved kick-2.wav')
messages.problem('No sound player: install SoX', { id: 'player' })
messages.resolve('player') // once one is found
messages.dismiss() // on Esc
```
*/
export class MessageBoard {
  private notes: Notice | undefined
  private readonly problemList: Problem[] = []
  private readonly onceKeys = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private readonly noticeMs: number
  private readonly now: () => number

  constructor({
    noticeMs = NOTICE_MS,
    now = Date.now,
  }: MessageBoardOptions = {}) {
    this.noticeMs = noticeMs
    this.now = now
  }

  /**
  Show a notice for a few seconds, in place of any notice before it.
  Returns whether it was shown: a `once` notice already given isn't.
  */
  notice(text: string, { short, once }: NoticeOptions = {}): boolean {
    if (once !== undefined) {
      if (this.onceKeys.has(once)) {
        return false
      }

      this.onceKeys.add(once)
    }

    this.notes = {
      kind: 'notice',
      text,
      ...(short !== undefined && { short }),
      until: this.now() + this.noticeMs,
    }
    this.changed()
    return true
  }

  /**
  Show a problem until it is dismissed or resolved. Giving the same problem
  again while it shows changes nothing; giving it again after Esc shows it
  again.
  */
  problem(text: string, { short, id = text }: ProblemOptions = {}): void {
    const index = this.problemList.findIndex((each) => each.id === id)
    const old = this.problemList[index]
    if (old?.text === text && old.short === short && !old.dismissed) {
      return
    }

    if (index !== -1) {
      this.problemList.splice(index, 1)
    }

    this.problemList.push({
      kind: 'problem',
      id,
      text,
      ...(short !== undefined && { short }),
      dismissed: false,
    })
    this.changed()
  }

  /**
  The condition behind a problem has cleared: it goes, and is no longer
  recalled.
  */
  resolve(id: string): void {
    const index = this.problemList.findIndex((each) => each.id === id)
    if (index === -1) {
      return
    }

    this.problemList.splice(index, 1)
    this.changed()
  }

  /**
  Esc: hides the problems and the notice showing. Returns whether there was
  anything to hide, so the app knows whether Esc did its job here or
  should do its usual one.
  */
  dismiss(): boolean {
    let hid = false
    for (const [index, problem] of this.problemList.entries()) {
      if (problem.dismissed) {
        continue
      }

      this.problemList[index] = { ...problem, dismissed: true }
      hid = true
    }

    if (this.notes !== undefined && this.notes.until > this.now()) {
      hid = true
    }

    this.notes = undefined
    if (hid) {
      this.changed()
    }

    return hid
  }

  /**
  Clears the notice now, such as when the screen it was about closes.
  */
  clearNotice(): void {
    if (this.notes === undefined) {
      return
    }

    this.notes = undefined
    this.changed()
  }

  /**
  What the message line shows now: the newest problem not dismissed, else
  the notice while it lasts, else nothing.
  */
  current(): ShownMessage | undefined {
    const problem = this.problemList.findLast((each) => !each.dismissed)
    if (problem) {
      return problem
    }

    const { notes } = this
    if (notes === undefined || notes.until <= this.now()) {
      return undefined
    }

    return {
      kind: 'notice',
      text: notes.text,
      ...(notes.short !== undefined && { short: notes.short }),
    }
  }

  /**
  Every problem still standing, shown or dismissed, oldest first.
  */
  get problems(): readonly Problem[] {
    return this.problemList
  }

  /**
  The problems still standing, as lines for the help screen's notes, so a
  problem from start-up that scrolled by or was dismissed can be found
  again: "! No sound player: install SoX".
  */
  recall(): string[] {
    return this.problemList.map(({ text }) => `${PROBLEM_MARK} ${text}`)
  }

  /**
  Milliseconds until the line changes on its own, as the notice fades, or
  `undefined` when nothing is due.
  */
  nextChange(): number | undefined {
    const { notes } = this
    return notes === undefined
      ? undefined
      : Math.max(0, notes.until - this.now())
  }

  /**
  Hear every change. Returns a function that stops listening.
  */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

/**
A message's line as it reads without colour: a problem starts with "! ".
*/
export const messageText = (message: ShownMessage, short = false): string => {
  const text =
    short && message.short !== undefined ? message.short : message.text
  return message.kind === 'problem' ? `${PROBLEM_MARK} ${text}` : text
}
