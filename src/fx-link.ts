import {
  FX_CHANNELS,
  MAX_BLOCK_FRAMES,
  sharedClock,
  type HubState,
} from './fx-protocol.js'
import { copyName, copyNumber } from './copies.js'
import { FxSink } from './fx-sink.js'
import { LevelFilter, outputLevel, type OutputLevel } from './output-level.js'
import type { Renderer } from './stream.js'

// Everything in the protocol, `HubState` included: what tFx says about the
// app's strip, as `FxSend.state` and `fxPart` take it.
export * from './fx-protocol.js'
export { FxSink, type FxSinkOptions } from './fx-sink.js'

/**
The rate tFx mixes at. A send at any other rate is converted to it first.
*/
export const FX_RATE = 44_100

export type FxSendOptions = {
  /**
  The app's name, such as `tband`.
  */
  app: string
  /**
  The name tFx shows it by. Default the app's, or `tband-2` for the second of
  two (`claimCopy`).
  */
  name?: string
  /**
  The renderer's rate and channels: 1 (mono) or 2 (interleaved stereo).
  */
  sampleRate: number
  channels: number
  /**
  The socket to send to. Defaults to where tFx listens.
  */
  address?: string
  /**
  Milliseconds between tries to reach tFx while it isn't there.
  */
  retryMs?: number
  /**
  Called when tFx tells the app about its strip, and with `undefined` when
  tFx goes away.
  */
  onState?(state: HubState | undefined): void
  /**
  The volume and tone tFx hears the app at, and turns. Default `outputLevel`,
  which the app's stream plays at.
  */
  level?: OutputLevel
  /**
  Where the blocks go. Only for tests; normally an `FxSink` on `address`.
  */
  sink?: Pick<FxSink, 'send' | 'close' | 'linked'>
}

/**
An app's renderer with a send to tFx. It plays the app's sound exactly as
before, and when tFx is running it also hands tFx a copy of every block,
stamped with when it's heard, so tFx can play its reverb and echo back in
time with the dry sound. While tFx isn't running the copies are dropped
and the sink tries again every couple of seconds, so the app never waits
on it.

Wrap the renderer an app passes to `openStream`, then set `heardFrame`
once the stream exists:

```ts
const send = new FxSend(engine, { app: 'tbass', sampleRate, channels })
const { stream } = await openStream({ renderer: send, sampleRate, channels, ... })
send.heardFrame = () => stream.heardFrame()
```
*/
export class FxSend implements Renderer {
  /**
  The output frame being heard now, from the app's stream. Until it's set,
  nothing is sent.
  */
  heardFrame: (() => number) | undefined
  private readonly sink: Pick<FxSink, 'send' | 'close' | 'linked'>
  private readonly toRate: RateConverter
  private readonly level: LevelFilter
  private stateValue: HubState | undefined
  private readonly stateListeners = new Set<
    (state: HubState | undefined) => void
  >()

  constructor(
    readonly renderer: Renderer,
    private readonly options: FxSendOptions
  ) {
    if (options.channels !== 1 && options.channels !== 2) {
      throw new RangeError(
        `An FxSend takes 1 or 2 channels, not ${options.channels}`
      )
    }

    this.sink =
      options.sink ??
      new FxSink({
        app: options.app,
        name:
          options.name ??
          (copyNumber(options.app) > 1 ? copyName(options.app) : undefined),
        sampleRate: FX_RATE,
        address: options.address,
        retryMs: options.retryMs,
        level: options.level ?? outputLevel,
        onState: (state) => {
          this.setState(state)
        },
      })
    this.toRate = new RateConverter(options.sampleRate)
    this.level = new LevelFilter(
      options.level ?? outputLevel,
      options.sampleRate,
      FX_CHANNELS
    )
  }

  get frame(): number {
    return this.renderer.frame
  }

  get latency(): number | undefined {
    return this.renderer.latency
  }

  /**
  Whether tFx is there to send to.
  */
  get linked(): boolean {
    return this.sink.linked
  }

  /**
  What tFx last said about this app's strip (its name and look there), or
  `undefined` while the app isn't linked. For a header part such as
  `fxPart(send.state)` from `@gfargo/tsoundkit/header`.
  */
  get state(): HubState | undefined {
    return this.stateValue
  }

  /**
  Hear each change of `state`, as `onState` does, from any part of the app.
  Returns a function that stops listening.
  */
  onStateChange(listener: (state: HubState | undefined) => void): () => void {
    this.stateListeners.add(listener)
    return () => {
      this.stateListeners.delete(listener)
    }
  }

  /**
  Takes what tFx said. The sink calls it; tests call it too.

  @internal
  */
  setState(state: HubState | undefined): void {
    this.stateValue = state
    this.options.onState?.(state)
    for (const listener of this.stateListeners) {
      listener(state)
    }
  }

  render(frames: number): Float32Array {
    const from = this.renderer.frame
    const audio = this.renderer.render(frames)
    const { heardFrame } = this
    if (heardFrame === undefined || !this.sink.linked) {
      // Start again cleanly when tFx comes back.
      this.toRate.reset()
      this.level.reset()
      return audio
    }

    const time = sharedClock() + (from - heardFrame()) / this.options.sampleRate
    // The stream puts the app's own sound at its level after this, so the copy
    // needs it too: an app turned down would keep all of its reverb.
    const stereo = this.toRate.convert(
      this.level.process(toStereo(audio, this.options.channels))
    )
    for (
      let start = 0;
      start < stereo.length / FX_CHANNELS;
      start += MAX_BLOCK_FRAMES
    ) {
      const end = Math.min(
        stereo.length / FX_CHANNELS,
        start + MAX_BLOCK_FRAMES
      )
      this.sink.send(
        time + start / FX_RATE,
        stereo.slice(start * FX_CHANNELS, end * FX_CHANNELS)
      )
    }

    return audio
  }

  close(): void {
    this.sink.close()
  }
}

/**
Interleaved stereo from mono or stereo. Stereo is copied, since the
renderer may reuse its buffer.
*/
export const toStereo = (
  audio: Float32Array,
  channels: number
): Float32Array => {
  if (channels === 2) {
    return new Float32Array(audio)
  }

  const stereo = new Float32Array(audio.length * 2)
  for (const [index, element] of audio.entries()) {
    stereo[index * 2] = element!
    stereo[index * 2 + 1] = element!
  }

  return stereo
}

/**
Converts interleaved stereo blocks to tFx's rate, by linear interpolation
that carries over from one block to the next so the seams stay smooth. At
tFx's own rate it passes blocks through.
*/
export class RateConverter {
  private readonly step: number
  /**
  Where the next output frame falls, in input frames from the start of the
  next block. It starts at 0 and can be negative: between the last frame of
  the previous block and the first of the next.
  */
  private position = 0
  private last: [number, number] | undefined

  constructor(readonly sampleRate: number) {
    this.step = sampleRate / FX_RATE
  }

  convert(stereo: Float32Array): Float32Array {
    if (this.sampleRate === FX_RATE) {
      return stereo
    }

    const frames = stereo.length / 2
    const out: number[] = []
    while (this.position < frames - 1) {
      const index = Math.floor(this.position)
      const fraction = this.position - index
      for (let channel = 0; channel < 2; channel++) {
        const a =
          index < 0 ? this.last![channel]! : stereo[index * 2 + channel]!
        const b = stereo[(index + 1) * 2 + channel]!
        out.push(a + (b - a) * fraction)
      }

      this.position += this.step
    }

    this.last = [stereo[(frames - 1) * 2]!, stereo[(frames - 1) * 2 + 1]!]
    // The next block's frame 0 follows this block's last frame.
    this.position -= frames
    return Float32Array.from(out)
  }

  reset(): void {
    this.position = 0
    this.last = undefined
  }
}
