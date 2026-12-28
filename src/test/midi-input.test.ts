import test from 'ava'
import {
  MidiInput,
  midiDeviceName,
  midiPart,
  midiReason,
  openMidiInput,
  readMidiMessage,
  wantsMidiPort,
  type MidiDriver,
  type MidiInputEvent,
  type MidiPort,
} from '../midi-input.js'

/**
MIDI devices that are plugged in, played and pulled out by the test.
*/
const fakeMidi = (...plugged: string[]) => {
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
      open.find((port) => port.name === name)!.send(bytes)
    },
  }
}

const listening = (midi: ReturnType<typeof fakeMidi>, want?: string) => {
  const input = new MidiInput(midi.driver, { want, pollMs: 60_000 })
  const events: MidiInputEvent[] = []
  const changes: Array<{
    connected: readonly string[]
    gone: readonly string[]
  }> = []
  const problems: string[] = []
  input.listen({
    event(event) {
      events.push(event)
    },
    devices(change) {
      changes.push(change)
    },
    problem(text) {
      problems.push(text)
    },
  })
  return {
    input,
    events,
    changes,
    problems,
    /**
    The events in short, such as `noteOn 60`.
    */
    heard: () =>
      events.map((event) =>
        'note' in event
          ? `${event.type} ${event.note}`
          : event.type === 'pedal'
            ? `pedal ${event.down ? 'down' : 'up'}`
            : event.type
      ),
  }
}

test('reads the messages that say something about playing', (t) => {
  t.deepEqual(readMidiMessage([0x90, 60, 100]), {
    type: 'noteOn',
    channel: 0,
    note: 60,
    velocity: 100,
  })
  t.deepEqual(readMidiMessage([0x83, 60, 64]), {
    type: 'noteOff',
    channel: 3,
    note: 60,
  })
  // Velocity 0 is a note let go.
  t.is(readMidiMessage([0x90, 60, 0])?.type, 'noteOff')
  t.deepEqual(readMidiMessage([0xb1, 1, 99]), {
    type: 'control',
    channel: 1,
    controller: 1,
    value: 99,
  })
})

test('the pitch wheel goes from -1 to 1', (t) => {
  const bend = (...data: [number, number]) => {
    const message = readMidiMessage([0xe0, ...data])
    return message?.type === 'pitchBend' ? message.value : undefined
  }

  t.is(bend(0, 0), -1)
  t.is(bend(0, 64), 0)
  t.is(bend(127, 127), 1)
})

test('leaves out other messages and broken ones', (t) => {
  t.is(readMidiMessage([]), undefined)
  t.is(readMidiMessage([0xf8]), undefined) // A clock tick
  t.is(readMidiMessage([0xd0, 40]), undefined) // Aftertouch
  t.is(readMidiMessage([0xc0, 5]), undefined) // A program change
  t.is(readMidiMessage([0x90, 60]), undefined)
  t.is(readMidiMessage([0x90, 200, 100]), undefined)
})

test('names a device without what ALSA adds to it', (t) => {
  t.is(midiDeviceName('Launchkey:Launchkey MIDI 1 20:0'), 'Launchkey MIDI 1')
  t.is(midiDeviceName('loopMIDI: port'), 'loopMIDI: port')
  t.is(midiDeviceName('KeyStep 37'), 'KeyStep 37')
})

test('auto takes every device but the loopback, off none, a name its own', (t) => {
  t.true(wantsMidiPort('auto', 'KeyStep 37'))
  t.true(wantsMidiPort('AUTO', 'KeyStep 37'))
  t.false(wantsMidiPort('auto', 'Midi Through:Midi Through Port-0 14:0'))
  t.false(wantsMidiPort('off', 'KeyStep 37'))
  t.true(wantsMidiPort('keystep', 'KeyStep 37'))
  t.false(wantsMidiPort('launchkey', 'KeyStep 37'))
  t.true(wantsMidiPort('through', 'Midi Through:Midi Through Port-0 14:0'))
})

test('a midi setting only has to say something', (t) => {
  t.is(midiReason(undefined), undefined)
  t.is(midiReason('KeyStep'), undefined)
  t.truthy(midiReason(' '))
})

test('hands on notes with how hard they were struck', (t) => {
  const midi = fakeMidi('Keys')
  const { input, events } = listening(midi)
  midi.send('Keys', 0x90, 60, 33)
  midi.send('Keys', 0x90, 60, 0)
  const [on, off] = events
  t.like(on, { type: 'noteOn', note: 60, velocity: 33, device: 'Keys' })
  t.like(off, { type: 'noteOff', note: 60 })
  t.is((on as { key: string }).key, (off as { key: string }).key)
  input.close()
})

test('every note on has one note off', (t) => {
  const midi = fakeMidi('Keys')
  const { input, heard } = listening(midi)
  midi.send('Keys', 0x90, 60, 80)
  midi.send('Keys', 0x90, 60, 90) // Again, without being let go
  midi.send('Keys', 0x80, 60, 0)
  midi.send('Keys', 0x80, 60, 0) // Let go twice
  t.deepEqual(heard(), ['noteOn 60', 'noteOff 60', 'noteOn 60', 'noteOff 60'])
  input.close()
})

test('the same note on two devices or channels is two keys', (t) => {
  const midi = fakeMidi('A', 'B')
  const { input, events } = listening(midi)
  midi.send('A', 0x90, 60, 80)
  midi.send('B', 0x90, 60, 80)
  midi.send('B', 0x91, 60, 80)
  t.is(new Set(events.map((event) => (event as { key: string }).key)).size, 3)
  input.close()
})

test('the pedal is told once each way, from half way down', (t) => {
  const midi = fakeMidi('A', 'B')
  const { input, heard } = listening(midi)
  for (const value of [10, 63, 64, 90, 127, 70]) {
    midi.send('A', 0xb0, 64, value)
  }

  t.deepEqual(heard(), ['pedal down'])
  // Down on both: it's up once both are.
  midi.send('B', 0xb0, 64, 127)
  midi.send('A', 0xb0, 64, 0)
  t.true(input.pedalDown)
  midi.send('B', 0xb0, 64, 0)
  t.deepEqual(heard(), ['pedal down', 'pedal up'])
  input.close()
})

test('all notes off lets go of its channel, other knobs are handed on', (t) => {
  const midi = fakeMidi('Keys')
  const { input, heard } = listening(midi)
  midi.send('Keys', 0x90, 60, 80)
  midi.send('Keys', 0x91, 62, 80)
  midi.send('Keys', 0xb0, 123, 0)
  midi.send('Keys', 0xb0, 1, 50)
  t.deepEqual(heard(), ['noteOn 60', 'noteOn 62', 'noteOff 60', 'control'])
  input.close()
})

test('connects to a device plugged in later', (t) => {
  const midi = fakeMidi()
  const { input, changes, heard } = listening(midi)
  t.deepEqual(input.devices, [])
  midi.ports.push('Keys')
  input.look()
  input.look()
  t.deepEqual(input.devices, ['Keys'])
  t.deepEqual(changes, [{ connected: ['Keys'], gone: [] }])
  midi.send('Keys', 0x90, 60, 80)
  t.deepEqual(heard(), ['noteOn 60'])
  input.close()
})

test('a device pulled out lets go of its notes and pedal', (t) => {
  const midi = fakeMidi('A', 'B')
  const { input, changes, heard } = listening(midi)
  midi.send('A', 0x90, 60, 80)
  midi.send('B', 0x90, 62, 80)
  midi.send('A', 0xb0, 64, 127)
  midi.ports.shift()
  input.look()
  t.deepEqual(heard().slice(3), ['noteOff 60', 'pedal up'])
  t.deepEqual(changes, [{ connected: [], gone: ['A'] }])
  t.deepEqual(midi.openNames(), ['B'])
  input.close()
})

test('two of one device: one going leaves the other connected', (t) => {
  const midi = fakeMidi('Keys', 'Keys')
  const { input, changes } = listening(midi)
  t.is(input.devices.length, 2)
  midi.ports.pop()
  input.look()
  t.deepEqual(input.devices, ['Keys'])
  t.deepEqual(changes, [{ connected: [], gone: ['Keys'] }])
  t.deepEqual(midi.openNames(), ['Keys'])
  input.close()
})

test('a device in use is named once and tried again when plugged in again', (t) => {
  const midi = fakeMidi()
  const { input, problems } = listening(midi)
  midi.busy.add('Keys')
  midi.ports.push('Keys')
  input.look()
  input.look()
  t.is(midi.tries(), 1)
  t.is(problems.length, 1)
  t.true(problems[0]!.includes('Keys'))
  midi.ports.pop()
  input.look()
  midi.busy.clear()
  midi.ports.push('Keys')
  input.look()
  t.deepEqual(input.devices, ['Keys'])
  input.close()
})

test('closing lets go of everything, so the process can end', (t) => {
  const midi = fakeMidi('A', 'B')
  const { input, heard } = listening(midi)
  midi.send('A', 0x90, 60, 80)
  input.close()
  input.close()
  input.look()
  t.is(midi.inputs(), 0)
  t.deepEqual(heard(), ['noteOn 60', 'noteOff 60'])
  t.deepEqual(input.devices, [])
})

test('off opens nothing, not even the native module', async (t) => {
  const opened = await openMidiInput({
    want: 'off',
    async load() {
      throw new Error('loaded')
    },
  })
  t.deepEqual(opened, {})
})

test('no MIDI on the machine matters only when a device was asked for', async (t) => {
  const missing = {
    async load(): Promise<MidiDriver> {
      throw new Error('no binding')
    },
    hasMidi: () => true,
  }
  t.deepEqual(await openMidiInput(missing), {})
  const named = await openMidiInput({ ...missing, want: 'keystep' })
  t.true(named.problem?.includes('@julusian/midi'))

  const noSequencer = {
    load: async () => fakeMidi('Keys').driver,
    hasMidi: () => false,
  }
  t.deepEqual(await openMidiInput(noSequencer), {})
  const asked = await openMidiInput({ ...noSequencer, want: 'keys' })
  t.truthy(asked.problem)
})

test('a name nothing matches says what there is, and connects later', async (t) => {
  const midi = fakeMidi('KeyStep 37')
  const { input, problem } = await openMidiInput({
    want: 'launchkey',
    load: async () => midi.driver,
    hasMidi: () => true,
  })
  t.true(problem?.includes('"launchkey"'))
  t.true(problem?.includes('KeyStep 37'))
  midi.ports.push('Launchkey Mini')
  input!.look()
  t.deepEqual(input!.devices, ['Launchkey Mini'])
  input!.close()
})

test('a device in use at the start is named, with auto too', async (t) => {
  const midi = fakeMidi('Keys')
  midi.busy.add('Keys')
  const { input, problem } = await openMidiInput({
    load: async () => midi.driver,
    hasMidi: () => true,
  })
  t.true(problem?.includes("Couldn't open the MIDI device Keys"))
  input!.close()
})

test('the header part names one device and counts more', (t) => {
  t.is(midiPart([]), undefined)
  t.is(midiPart(['KeyStep 37'])?.text, 'midi: KeyStep 37')
  t.is(midiPart(['A', 'B'])?.text, 'midi: 2 devices')
})
