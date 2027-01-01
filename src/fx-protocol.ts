import { Buffer } from 'node:buffer'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

/**
How apps and tFx talk: a stream of frames over a local socket. Each frame is
its length (32-bit, little-endian, not counting itself), one byte for its
kind, then the payload.

- A message is JSON, such as an app's `hello` or tFx's `state`.
- An audio block is the stream it belongs to (one byte), a spare byte, its
  length in frames (16-bit), the time its first frame is heard on the
  shared clock (64-bit float, seconds), then interleaved stereo as 32-bit
  floats.

The shared clock is the system's monotonic clock, which every process on
the machine reads the same, so no clock offsets need measuring.
*/

export const FX_PROTOCOL = 1
export const FX_CHANNELS = 2

/**
The most frames one block may carry: about 186 ms at 44.1 kHz.
*/
export const MAX_BLOCK_FRAMES = 8192

const MESSAGE = 1
const AUDIO = 2
const AUDIO_HEADER = 12
const MAX_MESSAGE_BYTES = 65_536

/**
Seconds on the clock every process on this machine shares.
*/
export const sharedClock = (): number => Number(process.hrtime.bigint()) / 1e9

/**
Seconds to add to a time on `performance.now()`'s clock, the one
tSoundKit's stream keeps, to get the shared clock. Both tick together, so
measure it once.
*/
export const sharedClockOffset = (): number =>
  sharedClock() - performance.now() / 1000

/**
What an app tells tFx when it connects.
*/
export type Hello = {
  type: 'hello'
  protocol: number
  /**
  The app's name, such as `tband`.
  */
  app: string
  /**
  The name tFx shows it by, when the sender gives one (`FxSend`'s `name`).
  Without it tFx uses the app's name, numbered when two of one app send.
  */
  name?: string
  sampleRate: number
  /**
  `sends`: the dry sound plays through the app's own player and tFx gets
  one stream to send to its buses.
  */
  mode: 'sends'
}

/**
What tFx tells an app: once on joining, then whenever its strip changes.
*/
export type HubState = {
  type: 'state'
  /**
  The name tFx shows it by.
  */
  strip: string
  look: string
  /**
  Seconds after the dry sound that its effects are heard.
  */
  delay: number
}

/**
How loud an app is. The app says so once it has said hello and whenever its
volume moves, and tFx says so when it is changed there. Either end leaves it
alone when it is from before this, so an app that never says it can't be
turned down or muted from tFx.
*/
export type LevelMessage = {
  type: 'level'
  /**
  0 to 1, as the app's fader is.
  */
  volume?: number
  muted?: boolean
  /**
  TFx numbers each volume it sets, counting up. The app answers with the
  volume it has then, so that both show the same one even when its fader moved
  at the same moment.
  */
  id?: number
  /**
  The last `id` the app had taken when it said this. TFx leaves out a volume
  from before its own latest: the answer to that is on its way.
  */
  heard?: number
  /**
  The controller's fader this volume is on, from 1, or 0 for none. TFx lists
  the apps in the order of their faders.
  */
  fader?: number
}

export type Message =
  Hello | HubState | LevelMessage | { type: 'bye'; reason: string }

export type AudioBlock = {
  stream: number
  /**
  When the first frame is heard, on the shared clock.
  */
  time: number
  /**
  Interleaved stereo.
  */
  audio: Float32Array
}

export const encodeMessage = (message: Message): Uint8Array => {
  const json = Buffer.from(JSON.stringify(message), 'utf8')
  const frame = Buffer.allocUnsafe(5 + json.length)
  frame.writeUInt32LE(1 + json.length, 0)
  frame.writeUInt8(MESSAGE, 4)
  json.copy(frame, 5)
  return frame
}

export const encodeAudio = ({
  stream,
  time,
  audio,
}: AudioBlock): Uint8Array => {
  const frames = audio.length / FX_CHANNELS
  if (
    !Number.isSafeInteger(frames) ||
    frames < 1 ||
    frames > MAX_BLOCK_FRAMES
  ) {
    throw new RangeError(
      `A block holds 1 to ${MAX_BLOCK_FRAMES} stereo frames, not ${frames}`
    )
  }

  const frame = Buffer.allocUnsafe(5 + AUDIO_HEADER + audio.byteLength)
  frame.writeUInt32LE(1 + AUDIO_HEADER + audio.byteLength, 0)
  frame.writeUInt8(AUDIO, 4)
  frame.writeUInt8(stream, 5)
  frame.writeUInt8(0, 6)
  frame.writeUInt16LE(frames, 7)
  frame.writeDoubleLE(time, 9)
  Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).copy(
    frame,
    5 + AUDIO_HEADER
  )
  return frame
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
A well-formed hello, or why it isn't one.
*/
export const parseHello = (value: unknown): Hello | string => {
  if (!isRecord(value) || value['type'] !== 'hello') {
    return 'expected a hello first'
  }

  if (value['protocol'] !== FX_PROTOCOL) {
    return `speaks link version ${String(value['protocol'])}, tFx speaks ${FX_PROTOCOL}`
  }

  const { app } = value
  if (typeof app !== 'string' || !/^[a-z][\w\-]{0,23}$/iv.test(app)) {
    return 'has no usable app name'
  }

  const { name } = value
  if (
    name !== undefined &&
    (typeof name !== 'string' || !/^[a-z][\w\-]{0,23}$/iv.test(name))
  ) {
    return 'has a name tFx cannot show'
  }

  const { sampleRate } = value
  if (
    typeof sampleRate !== 'number' ||
    !Number.isSafeInteger(sampleRate) ||
    sampleRate < 8000 ||
    sampleRate > 192_000
  ) {
    return 'has no usable sample rate'
  }

  if (value['mode'] !== 'sends') {
    return `asked for ${String(value['mode'])} mode, and tFx plays sends only for now`
  }

  return {
    type: 'hello',
    protocol: FX_PROTOCOL,
    app: app.toLowerCase(),
    ...(name !== undefined && { name: name.toLowerCase() }),
    sampleRate,
    mode: 'sends',
  }
}

/**
What a message says of an app's level, or undefined when it isn't about that.
A part that can't be read is left out.
*/
export const parseLevel = (
  value: unknown
): Omit<LevelMessage, 'type'> | undefined => {
  if (!isRecord(value) || value['type'] !== 'level') {
    return undefined
  }

  const { volume, muted, id, heard, fader } = value
  return {
    ...(typeof volume === 'number' && volume >= 0 && volume <= 1 && { volume }),
    ...(typeof muted === 'boolean' && { muted }),
    ...(isCount(id) && { id }),
    ...(isCount(heard) && { heard }),
    ...(isCount(fader) && { fader }),
  }
}

/**
Splits a byte stream back into messages and audio blocks. A frame that
can't be read ends the stream: `onError` says why, and nothing after it is
read.
*/
export class FrameReader {
  private pending = Buffer.alloc(0)
  private broken = false

  constructor(
    private readonly handlers: {
      onMessage(message: unknown): void
      onAudio(block: AudioBlock): void
      onError(reason: string): void
    }
  ) {}

  push(chunk: Uint8Array): void {
    if (this.broken) {
      return
    }

    this.pending =
      this.pending.length === 0
        ? Buffer.from(chunk)
        : Buffer.concat([this.pending, chunk])
    while (this.pending.length >= 5) {
      const length = this.pending.readUInt32LE(0)
      const kind = this.pending.readUInt8(4)
      const limit =
        kind === AUDIO
          ? 1 + AUDIO_HEADER + MAX_BLOCK_FRAMES * FX_CHANNELS * 4
          : MAX_MESSAGE_BYTES
      if (
        length < 1 ||
        length > limit ||
        (kind !== AUDIO && kind !== MESSAGE)
      ) {
        this.fail('sent a frame tFx cannot read')
        return
      }

      if (this.pending.length < 4 + length) {
        return
      }

      const body = this.pending.subarray(5, 4 + length)
      this.pending = this.pending.subarray(4 + length)
      if (kind === MESSAGE) {
        let message: unknown
        try {
          message = JSON.parse(body.toString('utf8'))
        } catch {
          this.fail('sent a message that is not JSON')
          return
        }

        this.handlers.onMessage(message)
      } else {
        const frames = body.readUInt16LE(2)
        if (frames < 1 || body.length !== AUDIO_HEADER + frames * 8) {
          this.fail('sent a block whose length is wrong')
          return
        }

        // Copied out, so the samples are aligned and the chunk can go.
        const audio = new Float32Array(frames * FX_CHANNELS)
        new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength).set(
          body.subarray(AUDIO_HEADER)
        )
        this.handlers.onAudio({
          stream: body.readUInt8(0),
          time: body.readDoubleLE(4),
          audio,
        })
      }
    }
  }

  private fail(reason: string): void {
    this.broken = true
    this.pending = Buffer.alloc(0)
    this.handlers.onError(reason)
  }
}

/**
Where tFx listens: a socket beside the sync link's, in the user's own
runtime folder when there is one, and a named pipe on Windows.
*/
export const fxAddress = (
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env
): string => {
  const user = os.userInfo()
  if (platform === 'win32') {
    return String.raw`\\.\pipe\tfx-${user.username}`
  }

  const runtime = environment['XDG_RUNTIME_DIR']
  return runtime !== undefined && runtime !== '' && path.isAbsolute(runtime)
    ? path.join(runtime, 'tfx.sock')
    : path.join(os.tmpdir(), `tfx-${user.uid}.sock`)
}
