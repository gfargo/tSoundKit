/**
The two kinds of message an app shows on its message line.

- A notice says what just happened ("Saved kick-2.wav"). It fades after a
  few seconds, and playing notes doesn't wipe it. A lasting notice says
  what is under way ("Exporting…") and stays until it is replaced or
  cleared.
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
  /**
  Keep it on the line until another notice replaces it or `clearNotice`
  takes it down, for work under way such as "Exporting…". Esc doesn't hide
  it.
  */
  readonly lasting?: boolean
  /**
  News that can wait its turn, such as "tpiano joined in time": while
  another notice shows, it waits until that one has faded, been hidden with
  Esc or been cleared, then shows for its own few seconds. Notices that wait
  show in the order given, and one the same as a notice showing or waiting
  isn't added again. A problem never holds it back: a notice shows over a
  problem as always. `SyncFollower` gives its news this way.
  */
  readonly wait?: boolean
}

export type ProblemOptions = {
  readonly short?: string
  /**
  What it is about. Giving a problem with an id already shown replaces it.
  The text by default.
  */
  readonly id?: string
}

type Notice = ShownMessage & {
  readonly until: number
  /**
  When it was given, against the problems' `given`, so the newer shows.
  */
  readonly given: number
}

/**
An app's messages: at most one notice at a time, which fades, and any
number of problems, which stay. The line shows the newer of the notice, while
it lasts, and the newest problem not yet dismissed: a notice given over a
standing problem shows for its few seconds, then the problem comes back.
Note keys need not touch it.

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
  /**
  Notices given with `wait`, waiting for the one showing to go.
  */
  private readonly waiting: Array<{ text: string; short?: string }> = []
  private readonly problemList: Problem[] = []
  /**
  When each problem was given, in the order of `problemList`.
  */
  private readonly problemGiven: number[] = []
  private given = 0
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
  Show a notice for a few seconds, in place of any notice before it, or,
  with `wait`, after it. Returns whether it was shown or will be: a `once`
  notice already given isn't, nor a `wait` one already showing or waiting.
  */
  notice(
    text: string,
    { short, once, lasting = false, wait = false }: NoticeOptions = {}
  ): boolean {
    if (once !== undefined) {
      if (this.onceKeys.has(once)) {
        return false
      }

      this.onceKeys.add(once)
    }

    if (wait) {
      this.advance()
      if (this.noticeLive()) {
        if (
          this.notes?.text === text ||
          this.waiting.some((each) => each.text === text)
        ) {
          return false
        }

        this.waiting.push({ text, ...(short !== undefined && { short }) })
        return true
      }
    }

    this.show(text, short, lasting)
    this.changed()
    return true
  }

  /**
  How many notices wait for the one showing to go.
  */
  get waitingNotices(): number {
    return this.waiting.length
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
      this.problemGiven.splice(index, 1)
    }

    this.problemGiven.push(++this.given)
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
    this.problemGiven.splice(index, 1)
    this.changed()
  }

  /**
  Esc: hides the problems showing, and leaves a notice alone, so a notice
  just given still shows. With no problem to hide, it hides the notice
  instead, unless that is a lasting one. Returns whether there was anything
  to hide, so the app knows whether Esc did its job here or should do its
  usual one.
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

    const { notes } = this
    if (
      !hid &&
      notes !== undefined &&
      notes.until !== Infinity &&
      notes.until > this.now()
    ) {
      this.notes = undefined
      hid = true
      // The notice was read: the next waiting one takes its place.
      this.advance()
    }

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
    this.advance()
    this.changed()
  }

  /**
  What the message line shows now: the notice while it lasts, when it is
  newer than every problem not dismissed, else the newest of those
  problems, else the notice while it lasts, else nothing.
  */
  current(): ShownMessage | undefined {
    this.advance()
    const shown = this.problemList.findLastIndex((each) => !each.dismissed)
    const { notes } = this
    const live = notes !== undefined && notes.until > this.now()
    if (shown !== -1 && (!live || notes.given < this.problemGiven[shown]!)) {
      return this.problemList[shown]
    }

    if (!live) {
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
  `undefined` when nothing is due: no notice, a lasting one, or one that
  has faded already.
  */
  nextChange(): number | undefined {
    this.advance()
    const { notes } = this
    if (notes === undefined || notes.until === Infinity) {
      return undefined
    }

    const left = notes.until - this.now()
    return left > 0 ? left : undefined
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

  private show(text: string, short: string | undefined, lasting = false): void {
    this.notes = {
      kind: 'notice',
      text,
      ...(short !== undefined && { short }),
      until: lasting ? Infinity : this.now() + this.noticeMs,
      given: ++this.given,
    }
  }

  private noticeLive(): boolean {
    return this.notes !== undefined && this.notes.until > this.now()
  }

  /**
  Once no notice shows, the first one waiting takes the line, for its own
  few seconds from now. Read lazily, as fading is, so no timer is needed:
  `nextChange` then says when that one fades.
  */
  private advance(): void {
    if (this.noticeLive()) {
      return
    }

    const next = this.waiting.shift()
    if (next !== undefined) {
      this.show(next.text, next.short)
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
