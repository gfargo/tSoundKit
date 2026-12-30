/**
What a Launchkey MK3's second port sends for its knobs, faders and right-hand
buttons, as the port to play from sends it, which is how the profile has them.

In its DAW mode the two buttons at the right of the pads speak on channel 1.
Up and Down speak on channel 16, and each sends the number of one of those two
there as well, for programs made for the smaller model. Taken as it comes, Up
would also play from the top, and Down would mute.
*/

const DAW_CHANNEL = 15
const UP = 106
const DOWN = 107
const SCENE_LAUNCH = 104
const STOP_SOLO_MUTE = 105

/**
How long an echo may come before or after the button it belongs to, in ms.
*/
const ECHO_MS = 30

const ECHO_OF: ReadonlyMap<number, number> = new Map([
  [SCENE_LAUNCH, UP],
  [STOP_SOLO_MUTE, DOWN],
])

/**
The knobs and faders, in the modes that are for a DAW, by the first number of
each row there and on the port to play from.
*/
const ROWS = [
  { from: 21, to: 21, count: 8 },
  { from: 53, to: 71, count: 9 },
] as const

export class SideButtons {
  private readonly heardAt = new Map<number, number>()
  private readonly waiting = new Map<
    number,
    { readonly timer: ReturnType<typeof setTimeout>; messages: number[][] }
  >()

  constructor(
    private readonly send: (bytes: ArrayLike<number>) => void,
    private readonly now: () => number = () => performance.now()
  ) {}

  /**
  Takes a message, and hands it on, as it should be, by `send`.
  */
  hear(bytes: ArrayLike<number>): void {
    const [status = 0, controller = 0, value = 0] = [
      bytes[0],
      bytes[1],
      bytes[2],
    ]
    if (Math.floor(status / 16) !== 0xb) {
      this.send(bytes)
      return
    }

    const channel = status % 16
    if (channel === 0 && ECHO_OF.has(controller)) {
      // The button itself. Should it have an echo too, that one is dropped.
      this.heardAt.set(controller, this.now())
      this.drop(controller)
      this.send([0xb0 + DAW_CHANNEL, controller, value])
      return
    }

    if (channel !== DAW_CHANNEL) {
      this.send(bytes)
      return
    }

    const row = ROWS.find(
      ({ from, count }) => controller >= from && controller < from + count
    )
    if (row !== undefined) {
      this.send([0xb0, controller - row.from + row.to, value])
      return
    }

    const real = ECHO_OF.get(controller)
    if (real !== undefined) {
      this.mayBeEcho(controller, real, [status, controller, value])
      return
    }

    for (const [echo, button] of ECHO_OF) {
      if (button !== controller) {
        continue
      }

      this.heardAt.set(controller, this.now())
      this.drop(echo)
    }

    this.send(bytes)
  }

  close(): void {
    for (const { timer } of this.waiting.values()) {
      clearTimeout(timer)
    }

    this.waiting.clear()
  }

  /**
  An echo is dropped. One on its own is the button, on a model that sends it
  here, so it is handed on once nothing it could echo has come.
  */
  private mayBeEcho(controller: number, real: number, bytes: number[]): void {
    const now = this.now()
    const isEcho = [real, controller].some(
      (each) => now - (this.heardAt.get(each) ?? -Infinity) < ECHO_MS
    )
    if (isEcho) {
      return
    }

    const waiting = this.waiting.get(controller)
    if (waiting !== undefined) {
      waiting.messages.push(bytes)
      return
    }

    const messages = [bytes]
    const timer = setTimeout(() => {
      this.waiting.delete(controller)
      for (const message of messages) {
        this.send(message)
      }
    }, ECHO_MS)
    this.waiting.set(controller, { timer, messages })
  }

  private drop(controller: number): void {
    clearTimeout(this.waiting.get(controller)?.timer)
    this.waiting.delete(controller)
  }
}
