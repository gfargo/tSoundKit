import net from 'node:net'
import {
  encodeAudio,
  encodeMessage,
  FrameReader,
  FX_PROTOCOL,
  fxAddress,
  type HubState,
} from './fx-protocol.js'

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

  constructor(private readonly options: FxSinkOptions) {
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
    this.socket?.destroy()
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
