import process from 'node:process'

/**
The screen and the pad lights of a controller, for one that lets a program
have them: a Novation Launchkey MK3. It does so in its DAW mode, where its
pads and buttons speak on its second port, so `MidiInput` listens to that one
too and hands the same events on.

Several apps can share one controller. Nobody keeps track of them: the
controller tells every app when its mode changes. So each app that shows
something puts the mode back when another one that quit ended it, and draws
its own part again. The last to quit leaves the controller as it was.
*/

/**
A pad's color, or `off`.
*/
export type PadColor = keyof typeof COLORS

/**
Their places in Novation's palette.
*/
const COLORS = {
  off: 0,
  gray: 1,
  white: 3,
  red: 5,
  orange: 9,
  yellow: 13,
  green: 21,
  cyan: 37,
  blue: 45,
  purple: 49,
  pink: 53,
} as const

/**
What an app shows. What is left out stays as it was.
*/
export type MidiShow = {
  /**
  The screen's two lines, of 16 characters each. Only the active app of a jam
  has it.
  */
  readonly screen?: readonly [string, string]
  /**
  What the player picks with the buttons, such as the sound's name. When it
  changes, the second line shows it for a moment, whatever else that says.
  With several, such as the sound and the loop, the one that changed shows. An
  empty one never does.
  */
  readonly picked?: string | readonly string[]
  /**
  Colors for the pads, by the note each plays. One without a color is off.
  Only an app that listens to the pads has them; without `pads` they are all
  one color.
  */
  readonly pads?: ReadonlyMap<number, PadColor>
}

/**
The screen's lines as every app writes them: its name, and under it the one
thing that says most of what it is doing, or `idle`, such as the sound's name,
when it does nothing.
*/
export const appScreen = (
  app: string,
  {
    recording = false,
    countingIn = false,
    playing = false,
    muted = false,
    idle = '',
  }: {
    readonly recording?: boolean
    readonly countingIn?: boolean
    readonly playing?: boolean
    readonly muted?: boolean
    readonly idle?: string
  }
): readonly [string, string] => [
  app,
  countingIn
    ? 'count-in'
    : recording
      ? '* RECORDING'
      : muted
        ? 'muted'
        : playing
          ? '> playing'
          : idle,
]

/**
How a device's lights and screen are reached, in its profile.
*/
export type MidiLightsProfile = {
  /**
  Matches the port to send to.
  */
  readonly output: RegExp
  /**
  The notes of the pads that have a light.
  */
  readonly pads: readonly number[]
}

export type LightsOptions = {
  /**
  How long to wait before the first look at the controller, in ms: an app in
  a jam knows by then whether it is the active one. Default 400.
  */
  readonly startMs?: number
  /**
  How long the screen shows what was just picked, in ms. Default 1500.
  */
  readonly pickedMs?: number
}

type LightsHost = LightsOptions & {
  readonly send: (bytes: number[]) => void
  readonly pads: readonly number[]
  /**
  Whether the screen is this app's now.
  */
  readonly hasScreen: () => boolean
  readonly hasPads: () => boolean
}

const HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0f]
const MODE_NOTE = 0x9f
const DAW_MODE = 12
const MODE_CONTROL = 0xbf
const PAD_MODE = 3
const KNOB_MODE = 9
const FADER_MODE = 10
const DRUM_PADS = 1
/**
Session, device select and navigation: there the pads are for a DAW to work.
*/
const DAW_PADS: ReadonlySet<number> = new Set([2, 9, 10])
/**
In the first custom mode they send what they do outside the DAW mode, on the
port to play from.
*/
const CUSTOM = 6
const PAD_NOTE = 0x99
const WIDTH = 16

const START_MS = 400
const PICKED_MS = 1500
/**
Several messages come with one change of mode, and more with several apps.
*/
const SETTLE_MS = 40
/**
How long to wait before putting the mode back: up to twice this, so that one
of several apps does it.
*/
const RETURN_MS = 80
/**
A program for the same controller, such as a DAW, may want the mode off. When
it has ended it this often in `RETURNS_MS`, it can have it.
*/
const MOST_RETURNS = 6
const RETURNS_MS = 10_000

const PLAIN: PadColor = 'blue'
const HIT: PadColor = 'white'

/**
What the screen can show of a text: plain letters, without their accents.
*/
export const screenText = (text: string): string =>
  text
    .normalize('NFKD')
    .replaceAll(/\p{Mark}/gv, '')
    .replaceAll('♯', '#')
    .replaceAll('♭', 'b')
    .replaceAll(/[‘’]/gv, "'")
    .replaceAll(/[“”]/gv, '"')
    .replaceAll(/[\p{Dash_Punctuation}·•]/gv, '-')
    .replaceAll('…', '...')
    .replaceAll(/[^\u{20}-\u{7E}]/gv, '?')
    .slice(0, WIDTH)

/**
All that are on, for the ways out that don't close them one by one.
*/
const lit = new Set<MidiLights>()

const closeAll = (): void => {
  for (const lights of lit) {
    lights.close()
  }
}

/**
Hand every controller back while the process is stopped, as by Ctrl+Z.
*/
export const pauseLights = (): void => {
  for (const lights of lit) {
    lights.pause()
  }
}

export const resumeLights = (): void => {
  for (const lights of lit) {
    lights.resume()
  }
}

/**
The screen and lights of one controller. `MidiInput` makes one for each.
*/
export class MidiLights {
  private screen: readonly [string, string] | undefined
  private picked: readonly string[] = []
  /**
  The one of them that changed last.
  */
  private lastPicked = ''
  /**
  Runs while the second line shows what was picked.
  */
  private pickedTimer: ReturnType<typeof setTimeout> | undefined
  /**
  A knob's name and value, while the screen shows them.
  */
  private turnedLines: readonly [string, string] | undefined
  private turnedTimer: ReturnType<typeof setTimeout> | undefined
  private touchedTimer: ReturnType<typeof setTimeout> | undefined
  private pads: ReadonlyMap<number, PadColor> | undefined
  private readonly down = new Set<number>()
  private state: 'idle' | 'starting' | 'on' | 'paused' | 'closed' = 'idle'
  /**
  The modes the controller was last in, which the player can change on it.
  */
  private padMode = DRUM_PADS
  private knobMode = CUSTOM
  private faderMode = CUSTOM
  private drawTimer: ReturnType<typeof setTimeout> | undefined
  private modeTimer: ReturnType<typeof setTimeout> | undefined
  private returns: number[] = []

  constructor(private readonly host: LightsHost) {}

  /**
  Whether the notes the pads send on the second port are for playing: drums,
  chords, or what the player set them to.
  */
  get padsPlay(): boolean {
    return !DAW_PADS.has(this.padMode)
  }

  /**
  Show something. The controller is left alone until the first time.
  */
  show({ screen, picked, pads }: MidiShow): void {
    if (this.state === 'closed') {
      return
    }

    if (screen !== undefined) {
      const lines = [screenText(screen[0]), screenText(screen[1])] as const
      if (lines[0] !== this.screen?.[0] || lines[1] !== this.screen?.[1]) {
        // What it is doing matters more than what was picked.
        this.stopShowingPicked()
        this.stopShowingTurned()
        this.screen = lines
        this.drawScreen()
      }
    }

    if (picked !== undefined) {
      this.showPicked(
        (typeof picked === 'string' ? [picked] : picked).map((each) =>
          screenText(each)
        )
      )
    }

    if (pads !== undefined && !isSame(pads, this.pads)) {
      this.pads = new Map(pads)
      this.drawPads()
    }

    if (this.state !== 'idle') {
      return
    }

    this.state = 'starting'
    if (lit.size === 0) {
      process.on('exit', closeAll)
    }

    lit.add(this)
    this.enterAfter(this.host.startMs ?? START_MS)
  }

  /**
  A knob moved something: show its name and its value for a moment. The app
  that hears the knob shows them, whichever has the screen. Sent each time,
  as the controller itself writes a plain number over them.
  */
  turned(name: string, value: string): void {
    if (this.state !== 'on') {
      return
    }

    this.stopShowingPicked()
    this.stopShowingTurned()
    this.turnedLines = [screenText(name), screenText(value)]
    this.turnedTimer = setTimeout(() => {
      this.stopShowingTurned()
      this.drawScreen()
    }, this.host.pickedMs ?? PICKED_MS)
    this.turnedTimer.unref()
    this.writeScreen(this.turnedLines)
  }

  /**
  A knob or fader was moved, whoever it is for: the controller, or another
  app, writes on the screen, so the app that has it writes its own again
  after.
  */
  touched(): void {
    clearTimeout(this.touchedTimer)
    if (this.state !== 'on' || this.screen === undefined) {
      return
    }

    this.touchedTimer = setTimeout(
      () => {
        this.drawScreen()
      },
      (this.host.pickedMs ?? PICKED_MS) + SETTLE_MS
    )
    this.touchedTimer.unref()
  }

  /**
  The app became the active one, or stopped being it.
  */
  activeChanged(): void {
    this.drawScreen()
  }

  /**
  A pad went down or came up: it is white for as long as it is held.
  */
  hit(note: number, down: boolean): void {
    if (!this.host.pads.includes(note)) {
      return
    }

    if (down) {
      this.down.add(note)
    } else {
      this.down.delete(note)
    }

    if (this.canDrawPads()) {
      this.drawPad(note)
    }
  }

  /**
  Takes a message from the second port that is about the modes. False for
  any other.
  */
  hear(bytes: ArrayLike<number>): boolean {
    const status = bytes[0] ?? 0
    const what = bytes[1] ?? 0
    const value = bytes[2] ?? 0
    if (status === MODE_NOTE) {
      if (what === DAW_MODE) {
        this.modeChanged(value > 0)
      }

      return true
    }

    if (status !== MODE_CONTROL) {
      return false
    }

    switch (what) {
      case PAD_MODE: {
        this.padMode = value
        this.drawSoon()
        return true
      }

      case KNOB_MODE: {
        this.knobMode = value
        return true
      }

      case FADER_MODE: {
        this.faderMode = value
        return true
      }

      default: {
        return false
      }
    }
  }

  pause(): void {
    const wasOn = this.state === 'on'
    if (!wasOn && this.state !== 'starting') {
      return
    }

    // First, so that it doesn't answer its own message.
    this.stopTimers()
    this.state = 'paused'
    if (wasOn) {
      this.leave()
    }
  }

  resume(): void {
    if (this.state !== 'paused') {
      return
    }

    this.state = 'starting'
    this.enterAfter(0)
  }

  /**
  Hand the controller back as it was.
  */
  close(): void {
    if (this.state === 'closed') {
      return
    }

    const wasOn = this.state === 'on'
    this.stopTimers()
    this.state = 'closed'
    if (wasOn) {
      this.leave()
    }

    if (lit.delete(this) && lit.size === 0) {
      process.off('exit', closeAll)
    }
  }

  private modeChanged(isOn: boolean): void {
    if (this.state !== 'on') {
      return
    }

    clearTimeout(this.modeTimer)
    if (isOn) {
      this.drawSoon()
      return
    }

    clearTimeout(this.drawTimer)
    const now = performance.now()
    this.returns = this.returns.filter((at) => now - at < RETURNS_MS)
    if (this.returns.length >= MOST_RETURNS) {
      return
    }

    this.returns.push(now)
    this.enterAfter(RETURN_MS * (1 + Math.random()))
  }

  private enterAfter(ms: number): void {
    clearTimeout(this.modeTimer)
    this.modeTimer = setTimeout(() => {
      this.enter()
    }, ms)
    this.modeTimer.unref()
  }

  private enter(): void {
    this.state = 'on'
    this.send([MODE_NOTE, DAW_MODE, 127])
    this.send([MODE_CONTROL, PAD_MODE, this.padMode])
    this.send([MODE_CONTROL, KNOB_MODE, this.knobMode])
    this.send([MODE_CONTROL, FADER_MODE, this.faderMode])
    this.drawSoon()
  }

  private leave(): void {
    this.sysex(6)
    this.send([MODE_NOTE, DAW_MODE, 0])
  }

  private stopTimers(): void {
    clearTimeout(this.drawTimer)
    clearTimeout(this.modeTimer)
    clearTimeout(this.touchedTimer)
    this.stopShowingPicked()
    this.stopShowingTurned()
  }

  private drawSoon(): void {
    if (this.state !== 'on') {
      return
    }

    clearTimeout(this.drawTimer)
    this.drawTimer = setTimeout(() => {
      this.drawScreen()
      this.drawPads()
    }, SETTLE_MS)
    this.drawTimer.unref()
  }

  /**
  Show what was just picked, for a moment. The first is what the app started
  with, so it isn't news, and neither is one the screen says already.
  */
  private showPicked(picked: readonly string[]): void {
    const before = this.picked
    this.picked = picked
    const changed = picked.find(
      (each, index) => before[index] !== undefined && each !== before[index]
    )
    if (changed === undefined || changed === '') {
      return
    }

    this.stopShowingPicked()
    if (this.screen?.[1] === changed) {
      return
    }

    this.lastPicked = changed

    this.pickedTimer = setTimeout(() => {
      this.stopShowingPicked()
      this.drawScreen()
    }, this.host.pickedMs ?? PICKED_MS)
    this.pickedTimer.unref()
    this.drawScreen()
  }

  private stopShowingPicked(): void {
    clearTimeout(this.pickedTimer)
    this.pickedTimer = undefined
  }

  private stopShowingTurned(): void {
    clearTimeout(this.turnedTimer)
    this.turnedLines = undefined
  }

  private drawScreen(): void {
    if (this.turnedLines !== undefined) {
      if (this.state === 'on') {
        this.writeScreen(this.turnedLines)
      }

      return
    }

    if (
      this.state !== 'on' ||
      this.screen === undefined ||
      !this.host.hasScreen()
    ) {
      return
    }

    const [name, status] = this.screen
    this.writeScreen([
      name,
      this.pickedTimer === undefined ? status : this.lastPicked,
    ])
  }

  private writeScreen(lines: readonly [string, string]): void {
    for (const [row, line] of lines.entries()) {
      this.sysex(4, row, ...[...line].map((each) => each.codePointAt(0)!))
    }
  }

  private canDrawPads(): boolean {
    return (
      this.state === 'on' && this.padMode === DRUM_PADS && this.host.hasPads()
    )
  }

  private drawPads(): void {
    if (!this.canDrawPads()) {
      return
    }

    for (const note of this.host.pads) {
      this.drawPad(note)
    }
  }

  private drawPad(note: number): void {
    const color = this.down.has(note)
      ? HIT
      : this.pads === undefined
        ? PLAIN
        : (this.pads.get(note) ?? 'off')
    this.send([PAD_NOTE, note, COLORS[color]])
  }

  private sysex(...bytes: number[]): void {
    this.send([...HEADER, ...bytes, 0xf7])
  }

  private send(bytes: number[]): void {
    try {
      this.host.send(bytes)
    } catch {
      // It was pulled out: the next look for devices sees that.
    }
  }
}

const isSame = (
  a: ReadonlyMap<number, PadColor>,
  b: ReadonlyMap<number, PadColor> | undefined
): boolean =>
  a.size === b?.size && [...a].every(([note, color]) => b.get(note) === color)
