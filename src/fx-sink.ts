import net from 'node:net'
import {
  encodeAudio,
  encodeMessage,
  FrameReader,
  FX_PROTOCOL,
  fxAddress,
  parseLevel,
  type HubState,
  type LevelMessage,
} from './fx-protocol.js'
import type { OutputLevel } from './output-level.js'

/**
An app's end of the link: it finds tFx, says hello, and sends its blocks
while tFx is there. When tFx isn't running, or quits, blocks are dropped
and it tries again every couple of seconds, so an app never waits on tFx
and its own sound is never touched.
*/

export type FxSinkOptions = {
  app: string
  name?: string
  sampleRate: number
  address?: string
  retryMs?: number
  onState?(state: HubState | undefined): void
  /**
  The app's volume, for tFx to show and turn. Without it tFx only changes what
  its buses get. An app muted there is heard again when tFx goes.
  */
  level?: OutputLevel
}

/**
Bytes queued on the socket past which blocks are dropped: tFx has stalled,
and sending more would only pile up late sound.
*/
const MAX_QUEUED = 1024 * 1024

export class FxSink {
  state: HubState | undefined
  sent = 0
  dropped = 0
  private socket: net.Socket | undefined
  private connected = false
  private closed = false
  private retry: NodeJS.Timeout | undefined
  /**
  The number of the last volume tFx set, when it numbers them.
  */
  private heard: number | undefined
  private readonly stopLevel: (() => void) | undefined

  constructor(private readonly options: FxSinkOptions) {
    this.stopLevel = options.level?.listen(({ what, from }) => {
      // TFx knows what it said itself.
      if (what === 'volume' && from === 'app') {
        this.tellLevel({ volume: options.level?.volume })
      } else if (what === 'fader') {
        this.tellLevel({ fader: options.level?.fader ?? 0 })
      }
    })
    this.connect()
  }

  get linked(): boolean {
    return this.connected
  }

  /**
  Send one block of interleaved stereo, heard at `time` on the shared
  clock. Returns whether it went.
  */
  send(time: number, audio: Float32Array, stream = 0): boolean {
    const { socket } = this
    if (!socket || !this.connected || socket.writableLength > MAX_QUEUED) {
      this.dropped++
      return false
    }

    socket.write(encodeAudio({ stream, time, audio }))
    this.sent++
    return true
  }

  close(): void {
    this.closed = true
    clearTimeout(this.retry)
    this.stopLevel?.()
    this.socket?.destroy()
  }

  /**
  The mute is said only on connecting: only tFx changes it, and one that
  crossed with a fader's move would seem taken back.
  */
  private tellLevel(level: Omit<LevelMessage, 'type'>): void {
    if (!this.connected) {
      return
    }

    const { heard } = this
    this.socket?.write(
      encodeMessage({
        type: 'level',
        ...level,
        ...(heard !== undefined && { heard }),
      })
    )
  }

  /**
  Take what tFx says. A volume with a number is answered with where it is
  now, as the fader may have moved while it was on its way.
  */
  private takeLevel({ id, volume, muted }: Omit<LevelMessage, 'type'>): void {
    const { level } = this.options
    if (level === undefined) {
      return
    }

    level.setFromFx({ volume, muted })
    if (id === undefined) {
      return
    }

    this.heard = id
    this.tellLevel({ volume: level.volume })
  }

  private connect(): void {
    if (this.closed) {
      return
    }

    const { app, name, sampleRate } = this.options
    const socket = net.createConnection(this.options.address ?? fxAddress())
    this.socket = socket
    socket.setNoDelay(true)
    // The app's own input keeps it running; a link left open as it quits
    // doesn't hold the process, as sync's sockets don't.
    socket.unref()
    const reader = new FrameReader({
      onMessage: (message) => {
        const level = parseLevel(message)
        if (level !== undefined) {
          this.takeLevel(level)
          return
        }

        const value = message as { type?: unknown }
        if (value.type !== 'state') {
          return
        }

        this.state = message as HubState
        this.options.onState?.(this.state)
      },
      onAudio() {
        // TFx sends no sound back in Sends mode.
      },
      onError() {
        socket.destroy()
      },
    })
    socket.on('connect', () => {
      this.connected = true
      this.heard = undefined
      socket.write(
        encodeMessage({
          type: 'hello',
          protocol: FX_PROTOCOL,
          app,
          ...(name !== undefined && { name }),
          sampleRate,
          mode: 'sends',
        })
      )
      const { level } = this.options
      if (level !== undefined) {
        this.tellLevel({
          volume: level.volume,
          muted: level.muted,
          ...(level.fader !== undefined && { fader: level.fader }),
        })
      }
    })
    socket.on('data', (chunk: Uint8Array) => {
      reader.push(chunk)
    })
    socket.on('error', () => {
      // Closed below.
    })
    socket.on('close', () => {
      const was = this.connected
      this.connected = false
      this.options.level?.leaveFx()
      if (was || this.state) {
        this.state = undefined
        this.options.onState?.(undefined)
      }

      if (this.closed) {
        return
      }

      this.retry = setTimeout(() => {
        this.connect()
      }, this.options.retryMs ?? 2000)
      this.retry.unref()
    })
  }
}
