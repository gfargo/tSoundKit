import process from 'node:process'
import test from 'ava'
import {
  MIDI_GROUPS,
  MidiInput,
  midiDeviceName,
  midiPart,
  midiReason,
  openMidiInput,
  readMidiMessage,
  readMidiSetting,
  wantedMidiPorts,
  wantsMidiPort,
  type MidiDriver,
  type MidiGroup,
  type MidiInputEvent,
} from '../midi-input.js'
import { fakeMidi } from './fake-midi.js'
import { LAUNCHKEY_MK3_49 } from './launchkey-mk3-49.js'

const listening = (
  midi: ReturnType<typeof fakeMidi>,
  want?: string,
  only?: readonly MidiGroup[]
) => {
  const input = new MidiInput(midi.driver, { want, only, pollMs: 60_000 })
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

test("a known device's port to play from goes by the device's name", (t) => {
  for (const [port, name] of [
    ['Launchkey MK3 49 LKMK3 MIDI Out', 'Launchkey MK3 49'],
    ['Launchkey MK3 49 LKMK3 DAW Out', 'Launchkey MK3 49 LKMK3 DAW Out'],
    ['Launchkey MK4 49 MIDI Out', 'Launchkey MK4 49'],
    ['Launchkey MK2 49 Launchkey MIDI', 'Launchkey MK2 49'],
    ['Launchkey MIDI', 'Launchkey'],
    ['Launchkey Mini MK3 MIDI Port', 'Launchkey Mini MK3'],
    ['Minilab3 MIDI', 'Minilab3'],
    ['CASIO USB-MIDI', 'CASIO USB-MIDI'],
    ['Some Synth MIDI Out', 'Some Synth MIDI Out'],
  ] as const) {
    t.is(midiDeviceName(port), name)
  }
})

test('one Launchkey is one device, by a short name', (t) => {
  const midi = fakeMidi(
    'Launchkey MK3 49 LKMK3 MIDI Out',
    'Launchkey MK3 49 LKMK3 DAW Out'
  )
  for (const want of ['auto', 'launchkey', 'Launchkey MK3 49']) {
    const { input } = listening(midi, want)
    t.deepEqual(input.devices, ['Launchkey MK3 49'])
    t.deepEqual(input.available, [
      'Launchkey MK3 49',
      'Launchkey MK3 49 LKMK3 DAW Out',
    ])
    t.is(midiPart(input.devices)?.text, 'midi: Launchkey MK3 49')
    input.close()
  }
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

/**
Keep the process from running for long enough to have been stopped.
*/
const stayAway = () => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100)
}

const until = async (done: () => boolean) => {
  while (!done()) {
    // eslint-disable-next-line no-await-in-loop -- one look after another
    await new Promise((resolve) => {
      setTimeout(resolve, 5)
    })
  }
}

test.serial(
  'leaves out what was played while the process was stopped',
  async (t) => {
    const midi = fakeMidi('Keys')
    const { input, heard, events } = listening(midi)
    midi.send('Keys', 0x90, 60, 80)
    midi.send('Keys', 0x90, 61, 80)
    midi.send('Keys', 0x90, 62, 80)
    midi.send('Keys', 0xb0, 64, 127)
    events.length = 0

    // What waited comes in before the signal, as from the native module.
    stayAway()
    midi.send('Keys', 0x80, 60, 0)
    midi.send('Keys', 0x90, 61, 80)
    midi.send('Keys', 0xb0, 64, 0)
    midi.send('Keys', 0xb0, 64, 127)
    midi.send('Keys', 0xb0, 64, 0)
    for (const note of [70, 71]) {
      midi.send('Keys', 0x90, note, 80)
      midi.send('Keys', 0x80, note, 0)
    }

    midi.send('Keys', 0x90, 72, 80)
    midi.send('Keys', 0xb0, 21, 99)
    midi.send('Keys', 0xe0, 0, 100)
    midi.send('Keys', 0xe0, 0, 64)
    t.deepEqual(heard(), [])
    process.emit('SIGCONT')
    t.deepEqual(heard(), ['noteOff 60', 'noteOff 61', 'pedal up'])

    // And some after it.
    midi.send('Keys', 0x90, 73, 80)
    midi.send('Keys', 0xb0, 1, 50)
    midi.send('Keys', 0xb0, 1, 40)
    await until(() => events.length > 4)
    t.deepEqual(heard().slice(3), ['pitchBend', 'control'])
    t.like(events[3], { value: 0 })
    t.like(events[4], { controller: 1, value: 40 })

    // From here on it plays as before, with one note off for each note on.
    events.length = 0
    midi.send('Keys', 0x80, 61, 0)
    midi.send('Keys', 0x80, 72, 0)
    midi.send('Keys', 0x80, 73, 0)
    midi.send('Keys', 0x80, 62, 0)
    midi.send('Keys', 0x90, 74, 80)
    t.deepEqual(heard(), ['noteOff 62', 'noteOn 74'])
    input.close()
  }
)

test.serial('a pedal down when the process goes on is down once', async (t) => {
  const midi = fakeMidi('Keys')
  const { input, heard } = listening(midi)
  process.emit('SIGCONT')
  midi.send('Keys', 0xb0, 64, 127)
  midi.send('Keys', 0xb0, 64, 0)
  midi.send('Keys', 0xb0, 64, 127)
  t.deepEqual(heard(), [])
  await until(() => input.pedalDown)
  t.deepEqual(heard(), ['pedal down'])
  input.close()
})

test.serial(
  'plays everything, in order, when the process was only busy',
  async (t) => {
    const midi = fakeMidi('Keys')
    const { input, heard } = listening(midi)
    stayAway()
    midi.send('Keys', 0x90, 60, 80)
    midi.send('Keys', 0x80, 60, 0)
    midi.send('Keys', 0x90, 62, 80)
    await until(() => heard().length > 2)
    t.deepEqual(heard(), ['noteOn 60', 'noteOff 60', 'noteOn 62'])
    input.close()
  }
)

test.serial(
  'someone already playing is heard soon after the process goes on',
  async (t) => {
    const midi = fakeMidi('Keys')
    const { input, heard } = listening(midi)
    process.emit('SIGCONT')
    await until(() => {
      midi.send('Keys', 0x90, 60, 80)
      return heard().length > 0
    })
    t.is(heard()[0], 'noteOn 60')
    input.close()
  }
)

test.serial(
  'closing while the process goes on again leaves nothing behind',
  async (t) => {
    const listeners = process.listenerCount('SIGCONT')
    const midi = fakeMidi('Keys')
    const { input, heard } = listening(midi)
    midi.send('Keys', 0x90, 60, 80)
    process.emit('SIGCONT')
    midi.send('Keys', 0xb0, 64, 127)
    input.close()
    t.is(process.listenerCount('SIGCONT'), listeners)
    await new Promise((resolve) => {
      setTimeout(resolve, 150)
    })
    t.deepEqual(heard(), ['noteOn 60', 'noteOff 60'])
  }
)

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

test('MIDI is opened only once its service is up, which is then let go of', async (t) => {
  const order: string[] = []
  const midi = fakeMidi('Keys')
  const options = {
    async load() {
      order.push('load')
      return midi.driver
    },
    hasMidi: () => true,
  }
  const { input } = await openMidiInput({
    ...options,
    async wake() {
      order.push('wake')
      return () => {
        order.push(`let go with ${midi.inputs()} open`)
      }
    },
  })
  t.deepEqual(order, ['wake', 'load', `let go with ${midi.inputs()} open`])
  t.true(midi.inputs() > 0)
  input!.close()

  order.length = 0
  const asleep = await openMidiInput({
    ...options,
    wake: async () => undefined,
  })
  t.is(asleep.input, undefined)
  t.true(asleep.problem?.includes("didn't start"))
  t.deepEqual(order, [])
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
  t.is(midiPart(['KeyStep 37'], { playing: 'tbass' })?.text, 'midi: on tbass')
  // Which app is played outlasts the tFx link and the app's own extras.
  t.is(midiPart(['KeyStep 37'], { playing: 'tbass' })?.drop, 1)
  t.is(midiPart([], { playing: 'tbass' }), undefined)
  t.is(midiPart(['A', 'B'])?.text, 'midi: 2 devices')
})

const MK4_MIDI = 'Launchkey MK4 49 MIDI Out'
const MK4_DAW = 'Launchkey MK4 49 DAW Out'

test('a setting can name parts of a device, and names keep their colons', (t) => {
  t.deepEqual(readMidiSetting('auto'), { device: 'auto' })
  t.deepEqual(readMidiSetting(' Auto:Pads '), {
    device: 'Auto',
    only: ['pads'],
  })
  t.deepEqual(readMidiSetting(':keys'), { device: 'auto', only: ['keys'] })
  t.deepEqual(readMidiSetting('launchkey:knobs+faders'), {
    device: 'launchkey',
    only: ['knobs', 'faders'],
  })
  t.deepEqual(readMidiSetting('Launchkey:Launchkey MIDI 1 20:0:pads'), {
    device: 'Launchkey:Launchkey MIDI 1 20:0',
    only: ['pads'],
  })
  for (const name of [
    'Launchkey:Launchkey MIDI 1 20:0',
    'loopMIDI: pads',
    'launchkey:drums',
    'launchkey:',
    'pads',
  ]) {
    t.deepEqual(readMidiSetting(name), { device: name })
  }
})

test('a part that is not one is refused where it cannot be a name', (t) => {
  t.is(midiReason('auto:pads+keys'), undefined)
  t.is(midiReason(':pads'), undefined)
  t.is(midiReason('Launchkey:Launchkey MIDI 1 20:0'), undefined)
  t.regex(midiReason('auto:drums')!, /keys, pads, knobs, faders, buttons/v)
  t.truthy(midiReason('auto:pads+drums'))
})

test('auto leaves out the port for a DAW, a name can still pick it', (t) => {
  const ports = [MK4_MIDI, MK4_DAW]
  t.deepEqual(wantedMidiPorts('auto', ports), [MK4_MIDI])
  t.deepEqual(wantedMidiPorts('auto:pads', ports), [MK4_MIDI])
  t.deepEqual(wantedMidiPorts('launchkey', ports), [MK4_MIDI])
  t.deepEqual(wantedMidiPorts('daw out', ports), [MK4_DAW])
  t.deepEqual(wantedMidiPorts('daw out:buttons', ports), [MK4_DAW])
  t.deepEqual(wantedMidiPorts('off:pads', ports), [])
  t.false(wantsMidiPort('auto', MK4_DAW))
  t.true(wantsMidiPort('launchkey', MK4_DAW))
})

test('notes say what played them and controls which they are', (t) => {
  const midi = fakeMidi(MK4_MIDI)
  const { input, events } = listening(midi)
  midi.send(MK4_MIDI, 0x90, 60, 100)
  midi.send(MK4_MIDI, 0x99, 36, 100)
  midi.send(MK4_MIDI, 0x89, 36, 0)
  midi.send(MK4_MIDI, 0xb0, 21, 5)
  midi.send(MK4_MIDI, 0xb0, 50, 5)
  input.close()
  t.deepEqual(
    events.map((event) => ('source' in event ? event.source : undefined)),
    ['keys', 'pads', 'pads', undefined, undefined, 'keys']
  )
  t.like(events[3], { type: 'control', control: { kind: 'knob', number: 1 } })
  t.false('control' in events[4]!)
})

test('each part can be listened to alone', (t) => {
  const heard = (want: string) => {
    const midi = fakeMidi(MK4_MIDI)
    const listener = listening(midi, want)
    midi.send(MK4_MIDI, 0x90, 60, 100)
    midi.send(MK4_MIDI, 0x80, 60, 0)
    midi.send(MK4_MIDI, 0x99, 36, 100)
    midi.send(MK4_MIDI, 0x89, 36, 0)
    midi.send(MK4_MIDI, 0xb0, 64, 127)
    midi.send(MK4_MIDI, 0xb0, 121, 0)
    midi.send(MK4_MIDI, 0xe0, 0, 64)
    midi.send(MK4_MIDI, 0xb0, 1, 9)
    midi.send(MK4_MIDI, 0xb0, 21, 9)
    midi.send(MK4_MIDI, 0xb0, 50, 9)
    midi.send(MK4_MIDI, 0xb0, 71, 9)
    midi.send(MK4_MIDI, 0xbf, 75, 127)
    listener.input.close()
    return listener.events.map((event) =>
      event.type === 'control'
        ? `control ${event.controller}`
        : 'note' in event
          ? `${event.type} ${event.note}`
          : event.type
    )
  }

  const keys = [
    'noteOn 60',
    'noteOff 60',
    'pedal',
    'pedal',
    'pitchBend',
    'control 1',
  ]
  t.deepEqual(heard('auto:keys'), keys)
  t.deepEqual(heard('auto:pads'), ['noteOn 36', 'noteOff 36'])
  // A control no profile names counts as a knob.
  t.deepEqual(heard('auto:knobs'), ['control 21', 'control 50'])
  t.deepEqual(heard('launchkey:faders+buttons'), ['control 71', 'control 75'])
  t.is(heard('auto').length, keys.length + 6)
})

test("the setting's parts win over the app's own", (t) => {
  const parts = (want?: string) => {
    const { input } = listening(fakeMidi(MK4_MIDI), want, ['pads'])
    input.close()
    return input.listensTo
  }

  t.deepEqual(parts(), ['pads'])
  t.deepEqual(parts('launchkey'), ['pads'])
  t.deepEqual(parts('auto:knobs+keys'), ['keys', 'knobs'])
})

test('all notes off reaches the pads when only they are listened to', (t) => {
  const midi = fakeMidi(MK4_MIDI)
  const { input, heard } = listening(midi, 'auto:pads')
  midi.send(MK4_MIDI, 0x99, 36, 100)
  midi.send(MK4_MIDI, 0xb9, 123, 0)
  t.deepEqual(heard(), ['noteOn 36', 'noteOff 36'])
  input.close()
})

test('the port to play from takes over from the one for a DAW', (t) => {
  const midi = fakeMidi(MK4_DAW)
  const { input } = listening(midi, 'launchkey')
  t.deepEqual(midi.openNames(), [MK4_DAW])
  midi.ports.push(MK4_MIDI)
  input.look()
  t.deepEqual(midi.openNames(), [MK4_MIDI])
  midi.ports.pop()
  input.look()
  t.deepEqual(midi.openNames(), [MK4_DAW])
  input.close()
  t.is(midi.inputs(), 0)
})

test('a name with parts that matches nothing is named without them', async (t) => {
  const { driver } = fakeMidi('KeyStep 37')
  const { input, problem } = await openMidiInput({
    want: 'launchkey:pads',
    load: async () => driver,
    hasMidi: () => true,
  })
  input?.close()
  t.regex(problem!, /matches "launchkey" yet/v)
  t.deepEqual(
    await openMidiInput({ want: 'off:pads', load: async () => driver }),
    {}
  )
})

test('a device pulled out with its pitch wheel bent lets it back', (t) => {
  const midi = fakeMidi('KeyStep 37')
  const { input, events } = listening(midi)
  midi.send('KeyStep 37', 0xe2, 127, 127)
  midi.ports.pop()
  input.look()
  t.deepEqual(events, [
    { type: 'pitchBend', device: 'KeyStep 37', channel: 2, value: 1 },
    { type: 'pitchBend', device: 'KeyStep 37', channel: 2, value: 0 },
  ])
  input.close()
  t.is(events.length, 2)
})

test('resetting the controllers lets the pitch wheel back on its channel', (t) => {
  const midi = fakeMidi('KeyStep 37')
  const { input, events } = listening(midi)
  midi.send('KeyStep 37', 0xe0, 0, 0)
  midi.send('KeyStep 37', 0xe1, 0, 0)
  midi.send('KeyStep 37', 0xb0, 121, 0)
  midi.send('KeyStep 37', 0xb0, 121, 0)
  t.deepEqual(
    events.map((event) =>
      event.type === 'pitchBend' ? [event.channel, event.value] : event.type
    ),
    [
      [0, -1],
      [1, -1],
      [0, 0],
    ]
  )
  input.close()
})

test('mode messages, aftertouch and bank changes are not knobs', (t) => {
  const midi = fakeMidi('KeyStep 37')
  const { input, events } = listening(midi)
  for (const controller of [120, 121, 122, 123, 124, 125, 126, 127]) {
    midi.send('KeyStep 37', 0xb0, controller, 0)
  }

  midi.send('KeyStep 37', 0xa9, 36, 80)
  midi.send('KeyStep 37', 0xd0, 80)
  midi.send('KeyStep 37', 0xc0, 5)
  t.deepEqual(events, [])
  input.close()
})

test('a port that moved between its name and opening is not mistaken', (t) => {
  const midi = fakeMidi('Launchkey', 'KeyStep 37', 'MPD218')
  const { input } = listening(midi, 'keystep')
  input.close()

  // The first device goes just as the list has been read.
  const moving = fakeMidi('Launchkey', 'KeyStep 37', 'MPD218')
  let inputs = 0
  class Input extends moving.driver.Input {
    constructor() {
      super()
      if (++inputs === 2) {
        moving.ports.shift()
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/naming-convention -- the native module's name
  const later = listening({ ...moving, driver: { Input } }, 'keystep')
  t.deepEqual(later.input.problems, [])
  later.input.look()
  t.deepEqual(moving.openNames(), ['KeyStep 37'])
  t.deepEqual(later.changes, [{ connected: ['KeyStep 37'], gone: [] }])
  later.input.close()
  t.is(moving.inputs(), 0)
})

test('a Launchkey MK3 answers to its name where Windows shortens it', (t) => {
  const ports = ['LKMK3 MIDI', 'MIDIIN2 (LKMK3 MIDI)']
  t.deepEqual(wantedMidiPorts('launchkey', ports), ['LKMK3 MIDI'])
  t.deepEqual(wantedMidiPorts('Launchkey MK3:pads', ports), ['LKMK3 MIDI'])
  t.deepEqual(wantedMidiPorts('midiin2', ports), ['MIDIIN2 (LKMK3 MIDI)'])
  t.deepEqual(wantedMidiPorts('launchpad', ports), [])
  t.is(midiDeviceName('LKMK3 MIDI'), 'Launchkey MK3')
  // A port that has the name itself goes first.
  t.deepEqual(wantedMidiPorts('launch', [...ports, 'Launch Control']), [
    'Launch Control',
  ])
})

test('knows everything a real Launchkey MK3 49 was heard to send', (t) => {
  const { port, messages } = LAUNCHKEY_MK3_49
  const midi = fakeMidi(port)
  const { input, events } = listening(midi)
  for (const message of messages) {
    midi.send(port, ...message)
  }

  const struck = events.filter((event) => event.type === 'noteOn')
  const notesOf = (source: string) =>
    struck.filter((event) => event.source === source).map(({ note }) => note)
  t.deepEqual(notesOf('keys'), [36, 84])
  t.deepEqual(
    notesOf('pads'),
    [36, 37, 38, 39, 44, 45, 46, 47, 40, 41, 42, 43, 48, 49, 50, 51]
  )
  t.is(events.filter(({ type }) => type === 'noteOff').length, struck.length)

  const controls = events
    .filter((event) => event.type === 'control')
    .map(
      ({ control }) => `${control?.kind} ${control?.number ?? control?.name}`
    )
  const upTo = (kind: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${kind} ${index + 1}`)
  t.deepEqual(
    [...new Set(controls)].toSorted(),
    [
      ...upTo('knob', 8),
      ...upTo('fader', 9),
      'wheel mod',
      'button play',
      'button stop',
      'button record',
      'button loop',
    ].toSorted()
  )
  input.close()
})

test.serial(
  'controllers reset while the process was stopped stay reset',
  async (t) => {
    const midi = fakeMidi('Keys')
    const { input, events } = listening(midi)
    midi.send('Keys', 0xe0, 0, 100)
    process.emit('SIGCONT')
    midi.send('Keys', 0xe0, 0, 120)
    midi.send('Keys', 0xb0, 121, 0)
    await new Promise((resolve) => {
      setTimeout(resolve, 200)
    })
    t.is(events.length, 2)
    t.like(events[1], { type: 'pitchBend', value: 0 })
    input.close()
  }
)

test('a setting can go by the active app of a jam', (t) => {
  t.deepEqual(readMidiSetting('auto:active'), {
    device: 'auto',
    only: ['keys', 'buttons'],
    active: ['keys', 'buttons'],
  })
  t.deepEqual(readMidiSetting('launchkey:Pads+active'), {
    device: 'launchkey',
    only: ['pads', 'keys', 'buttons'],
    active: ['keys', 'buttons'],
  })
  t.deepEqual(readMidiSetting('auto:keys+active').active, ['buttons'])
  t.deepEqual(readMidiSetting('auto:faders+active+active-knobs'), {
    device: 'auto',
    only: ['faders', 'keys', 'buttons', 'knobs'],
    active: ['keys', 'buttons', 'knobs'],
  })
  t.is(midiReason('auto:active+active-knobs'), undefined)
  t.is(midiReason('auto:active'), undefined)
  t.is(midiReason('auto:pads+active'), undefined)
  t.is(readMidiSetting('hw:active one').device, 'hw:active one')
})

const LAUNCHKEY = 'Launchkey MK3 49 LKMK3 MIDI Out'

test('only the active app hears the keys and buttons, and always the pads', (t) => {
  const midi = fakeMidi(LAUNCHKEY)
  const { input, heard } = listening(midi, 'auto:pads+active')
  t.true(input.followsActive)
  input.setActive(false)
  midi.send(LAUNCHKEY, 0x90, 60, 90)
  midi.send(LAUNCHKEY, 0x80, 60, 0)
  midi.send(LAUNCHKEY, 0xbf, 115, 127)
  midi.send(LAUNCHKEY, 0xb0, 1, 60)
  t.deepEqual(heard(), [])
  midi.send(LAUNCHKEY, 0x99, 36, 90)
  t.deepEqual(heard(), ['noteOn 36'])
  input.setActive(true)
  midi.send(LAUNCHKEY, 0x90, 60, 90)
  midi.send(LAUNCHKEY, 0xbf, 115, 127)
  t.deepEqual(heard(), ['noteOn 36', 'noteOn 60', 'control'])
  input.close()
})

test('what is held as another app takes over is let go of by hand', (t) => {
  const midi = fakeMidi(LAUNCHKEY)
  const { input, events, heard } = listening(midi, 'auto:active')
  midi.send(LAUNCHKEY, 0x90, 60, 90)
  midi.send(LAUNCHKEY, 0xb0, 64, 127)
  midi.send(LAUNCHKEY, 0xe0, 0, 100)
  input.setActive(false)
  t.is(events.length, 3)
  midi.send(LAUNCHKEY, 0xe0, 0, 64)
  midi.send(LAUNCHKEY, 0x90, 60, 0)
  midi.send(LAUNCHKEY, 0xb0, 64, 0)
  t.deepEqual(heard().slice(3), ['pitchBend', 'noteOff 60', 'pedal up'])
  // And none of it from then on.
  midi.send(LAUNCHKEY, 0xe0, 0, 100)
  midi.send(LAUNCHKEY, 0xb0, 64, 127)
  t.is(events.length, 6)
  t.false(input.pedalDown)
  input.close()
})

test('a pedal and wheel held as the app becomes active count', (t) => {
  const midi = fakeMidi(LAUNCHKEY)
  const { input, events } = listening(midi, 'auto:active')
  input.setActive(false)
  midi.send(LAUNCHKEY, 0xb0, 64, 127)
  midi.send(LAUNCHKEY, 0xe0, 0, 0)
  t.deepEqual(events, [])
  input.setActive(true)
  t.deepEqual(events, [
    { type: 'pedal', down: true },
    {
      type: 'pitchBend',
      device: 'Launchkey MK3 49',
      channel: 0,
      value: -1,
    },
  ])
  input.close()
})

test('without the word an app hears everything, active or not', (t) => {
  const midi = fakeMidi(LAUNCHKEY)
  const { input, heard } = listening(midi)
  t.false(input.followsActive)
  input.setActive(false)
  midi.send(LAUNCHKEY, 0x90, 60, 90)
  t.deepEqual(heard(), ['noteOn 60'])
  input.close()
})

const MPK_MIDI = 'MPK mini IV MIDI Port'
const MPK_DAW = 'MPK mini IV DAW Port'

/**
The controls heard, as `play 127`.
*/
const controlsOf = (events: readonly MidiInputEvent[]): string[] =>
  events
    .filter((event) => event.type === 'control')
    .map(
      ({ control, value }) =>
        `${control?.name ?? control?.number ?? '?'} ${value}`
    )

test('Play and Stop of a Launchkey MK4 are heard as its buttons', (t) => {
  const midi = fakeMidi(MK4_MIDI)
  const { input, events } = listening(midi)
  t.teardown(() => {
    input.close()
  })

  midi.send(MK4_MIDI, 0xfa)
  midi.send(MK4_MIDI, 0xfc)
  // Clock, continue and a byte that is nothing on its own.
  midi.send(MK4_MIDI, 0xf8)
  midi.send(MK4_MIDI, 0xfb)
  midi.send(MK4_MIDI, 0x90)
  t.deepEqual(controlsOf(events), ['play 127', 'play 0', 'stop 127', 'stop 0'])
})

test('start and stop mean nothing on a device whose profile has no such buttons', (t) => {
  const midi = fakeMidi('CASIO USB-MIDI', LAUNCHKEY_MK3_49.port)
  const { input, events } = listening(midi)
  t.teardown(() => {
    input.close()
  })

  midi.send('CASIO USB-MIDI', 0xfa)
  midi.send(LAUNCHKEY_MK3_49.port, 0xfa)
  t.deepEqual(events, [])
})

test('the buttons of an MPK mini IV come from its second port, and nothing else does', (t) => {
  const midi = fakeMidi(MPK_MIDI, MPK_DAW, 'MPK mini IV Plugin Port')
  const { input, events, heard } = listening(midi)
  t.deepEqual(input.devices, ['MPK mini IV'])
  t.deepEqual(midi.openNames(), [MPK_MIDI, MPK_DAW])
  // A pad, a knob that says which way it turned, the mod wheel, a pedal.
  midi.send(MPK_DAW, 0x99, 36, 100)
  midi.send(MPK_DAW, 0xb0, 24, 1)
  midi.send(MPK_DAW, 0xb0, 1, 64)
  midi.send(MPK_DAW, 0xb0, 64, 127)
  t.deepEqual(events, [])
  midi.send(MPK_DAW, 0xb0, 77, 127)
  t.deepEqual(controlsOf(events), ['record 127', 'record 0'])
  // Let go of by a unit that says so: no news.
  midi.send(MPK_DAW, 0xb0, 77, 0)
  t.is(events.length, 2)
  midi.send(MPK_MIDI, 0x99, 36, 100)
  midi.send(MPK_MIDI, 0xb0, 24, 90)
  t.deepEqual(heard().slice(2), ['noteOn 36', 'control'])
  t.is(controlsOf(events).at(-1), '1 90')
  input.close()
  t.is(midi.inputs(), 0)
})

test("an MPK mini IV's button port can come and go on its own", (t) => {
  const midi = fakeMidi(MPK_MIDI)
  const { input, changes } = listening(midi)
  midi.ports.push(MPK_DAW)
  input.look()
  t.deepEqual(midi.openNames(), [MPK_MIDI, MPK_DAW])
  midi.ports.pop()
  input.look()
  t.deepEqual(midi.openNames(), [MPK_MIDI])
  t.deepEqual(changes, [])
  midi.ports.push(MPK_DAW)
  input.look()
  midi.ports.length = 0
  input.look()
  t.deepEqual(midi.openNames(), [])
  input.close()
  t.is(midi.inputs(), 0)
})

test('the button port is left alone when the buttons are not wanted, when it is taken, and with two of one device', (t) => {
  const notWanted = fakeMidi(MPK_MIDI, MPK_DAW)
  const pads = listening(notWanted, 'auto:pads')
  t.deepEqual(notWanted.openNames(), [MPK_MIDI])
  pads.input.close()

  const taken = fakeMidi(MPK_MIDI, MPK_DAW)
  taken.busy.add(MPK_DAW)
  const busy = listening(taken)
  const tries = taken.tries()
  busy.input.look()
  t.is(taken.tries(), tries)
  t.deepEqual(busy.input.problems, [])
  t.deepEqual(taken.openNames(), [MPK_MIDI])
  busy.input.close()
  t.is(taken.inputs(), 0)

  const two = fakeMidi(MPK_MIDI, MPK_DAW, MPK_MIDI, MPK_DAW)
  const both = listening(two)
  t.deepEqual(two.openNames(), [MPK_MIDI, MPK_MIDI])
  both.input.close()
  t.is(two.inputs(), 0)
})

test('a setting without parts can take turns, and auto:all never does', (t) => {
  for (const [want, takesTurns] of [
    ['auto', true],
    ['launchkey', true],
    ['auto:all', false],
    ['auto:keys', false],
  ] as const) {
    const midi = fakeMidi(LAUNCHKEY)
    const { input, heard } = listening(midi, want)
    t.false(input.followsActive)
    input.takeTurns(['faders', 'pads'])
    t.is(input.followsActive, takesTurns)
    input.setActive(false)
    midi.send(LAUNCHKEY, 0x90, 60, 90)
    t.deepEqual(heard(), takesTurns ? [] : ['noteOn 60'])
    input.close()
  }

  t.is(midiReason('auto:all'), undefined)
  t.deepEqual(readMidiSetting('auto:all').only, [...MIDI_GROUPS])
})
