import process from 'node:process'

/**
Which terminal window, tab or pane the player is in. A terminal asked to
says when the one an app is in becomes the one typed into, as a sequence
among the keys. tmux passes it on to its panes with `focus-events` on.
*/

const REPORT_ON = '\u{1B}[?1004h'
const REPORT_OFF = '\u{1B}[?1004l'
const FOCUS_IN = '\u{1B}[I'
const FOCUS_OUT = '\u{1B}[O'

/**
How long after drawing starts to ask: Ink asks the terminal about its
keyboard first, and gives it 200 ms to answer.
*/
const ASK_MS = 500

/**
Tmux says how things stand as soon as it is asked, which isn't the player
picking this pane. Nothing heard this soon counts.
*/
const FIRST_REPORT_MS = 1000

/**
The parts of stdin used here.
*/
export type FocusInput = {
  read(size?: number): unknown
}

/**
The parts of stdout used here.
*/
export type FocusOutput = {
  readonly isTTY?: boolean
  write(text: string): unknown
}

/**
Asks the terminal for its reports, and takes them out of what is typed
before Ink reads it, which would take them for keys. It asks only once the
app draws and something listens, and stops when nothing does any more.
*/
export class TerminalFocus {
  private readonly listeners = new Set<() => void>()
  private output: FocusOutput | undefined
  private readonly inputs = new WeakSet<FocusInput>()
  private asking = false
  private paused = false
  private askedAt = 0
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly askMs = ASK_MS,
    private readonly now = () => performance.now()
  ) {}

  /**
  The app draws on `output` and reads its keys from `input`.
  */
  attach(input: FocusInput, output: FocusOutput): void {
    this.stopAsking()
    this.output = output.isTTY === true ? output : undefined
    if (!this.inputs.has(input)) {
      this.inputs.add(input)
      const read = input.read.bind(input)
      input.read = (size) => this.takeOut(read(size))
    }

    this.askSoon()
  }

  /**
  Hear that the player came to this window, tab or pane. Returns a function
  that stops listening.
  */
  listen(listener: () => void): () => void {
    this.listeners.add(listener)
    this.askSoon()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) {
        this.stopAsking()
      }
    }
  }

  /**
  Another program has the terminal for now, and wouldn't know the reports.
  */
  pause(): void {
    this.paused = true
    this.stopAsking()
  }

  resume(): void {
    this.paused = false
    this.askSoon()
  }

  private askSoon(): void {
    if (
      this.asking ||
      this.paused ||
      this.output === undefined ||
      this.listeners.size === 0
    ) {
      return
    }

    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.asking = true
      this.askedAt = this.now()
      this.output?.write(REPORT_ON)
      process.on('exit', this.stopAsking)
    }, this.askMs)
    this.timer.unref()
  }

  private readonly stopAsking = (): void => {
    clearTimeout(this.timer)
    if (!this.asking) {
      return
    }

    this.asking = false
    process.off('exit', this.stopAsking)
    this.output?.write(REPORT_OFF)
  }

  private takeOut(chunk: unknown): unknown {
    if (typeof chunk !== 'string' || !chunk.includes('\u{1B}[')) {
      return chunk
    }

    // One sent just before it was asked to stop is no key either.
    if (
      this.asking &&
      chunk.includes(FOCUS_IN) &&
      this.now() - this.askedAt >= FIRST_REPORT_MS
    ) {
      for (const listener of this.listeners) {
        listener()
      }
    }

    return chunk.replaceAll(FOCUS_IN, '').replaceAll(FOCUS_OUT, '')
  }
}

/**
The terminal the app is in.
*/
export const terminalFocus = new TerminalFocus()
