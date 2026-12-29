import type { MidiDriver, MidiPort } from '../midi-input.js'

/**
MIDI devices that are plugged in, played and pulled out by the test.
*/
export const fakeMidi = (...plugged: string[]) => {
  const ports = [...plugged]
  const open: Array<{ name: string; send: (bytes: number[]) => void }> = []
  const busy = new Set<string>()
  let tries = 0
  let inputs = 0
  class Input implements MidiPort {
    private listener: ((deltaTime: number, bytes: number[]) => void) | undefined
    private opened: (typeof open)[number] | undefined

    constructor() {
      inputs++
    }

    getPortCount() {
      return ports.length
    }

    getPortName(port: number) {
      return ports[port]!
    }

    openPort(port: number) {
      tries++
      const name = ports[port]!
      if (busy.has(name)) {
        throw new Error('Internal RtMidi error')
      }

      this.opened = {
        name,
        send: (bytes) => {
          this.listener?.(0, bytes)
        },
      }
      open.push(this.opened)
    }

    destroy() {
      inputs--
      if (this.opened) {
        open.splice(open.indexOf(this.opened), 1)
      }
    }

    on(_event: 'message', listener: typeof this.listener) {
      this.listener = listener
    }
  }

  // eslint-disable-next-line @typescript-eslint/naming-convention -- the native module's name
  const driver: MidiDriver = { Input }
  return {
    driver,
    ports,
    busy,
    openNames: () => open.map(({ name }) => name),
    tries: () => tries,
    /**
    Native inputs not destroyed yet: each keeps the process alive.
    */
    inputs: () => inputs,
    send(name: string, ...bytes: number[]) {
      const listening = open.filter((port) => port.name === name)
      if (listening.length === 0) {
        throw new Error(`Nothing listens to ${name}`)
      }

      for (const port of listening) {
        port.send(bytes)
      }
    },
  }
}
