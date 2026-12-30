import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'ava'
import {
  LIGHTS_VARIABLE,
  MidiInput,
  wantsMidiLights,
  type MidiInputEvent,
  type MidiInputOptions,
  type MidiOutputPort,
} from '../midi-input.js'
import {
  appScreen,
  pauseLights,
  resumeLights,
  screenText,
} from '../midi-lights.js'
import { fakeMidi } from './fake-midi.js'

const PLAY = 'Launchkey MK3 49 LKMK3 MIDI Out'
const SIDE = 'Launchkey MK3 49 LKMK3 DAW Out'
const OUTPUTS = [
  'Launchkey MK3 49 LKMK3 MIDI In',
  'Launchkey MK3 49 LKMK3 DAW In',
]

/**
A Launchkey MK3 that every app made with its driver shares. It tells them all
of its modes, as a real one does.
*/
const fakeLaunchkey = (...ports: string[]) => {
  const midi = fakeMidi(...(ports.length === 0 ? [PLAY, SIDE] : ports))
  const screen = ['', '']
  const lights = new Map<number, number>()
  const sent: number[][] = []
  let outputs = 0
  const key = { on: false, sent, screen, lights, outputs: () => outputs }
  const tell = (...bytes: number[]) => {
    if (midi.openNames().includes(SIDE)) {
      midi.send(SIDE, ...bytes)
    }
  }

  class Output implements MidiOutputPort {
    private name = ''
    constructor() {
      outputs++
    }

    getPortCount() {
      return OUTPUTS.length
    }

    getPortName(port: number) {
      return OUTPUTS[port]!
    }

    openPort(port: number) {
      this.name = OUTPUTS[port]!
    }

    destroy() {
      outputs--
    }

    sendMessage(bytes: number[]) {
      if (this.name !== OUTPUTS[1]) {
        throw new Error(`Sent to ${this.name}`)
      }

      sent.push(bytes)
      const [status, what = 0, value = 0] = bytes
      if (status === 0x9f && what === 12) {
        key.on = value > 0
        screen.fill('')
        lights.clear()
        tell(...bytes)
      } else if (status === 0xbf) {
        tell(...bytes)
      } else if (status === 0x99 && key.on) {
        lights.set(what, value)
      } else if (status === 0xf0 && bytes[6] === 4 && key.on) {
        screen[bytes[7]!] = String.fromCodePoint(...bytes.slice(8, -1))
      } else if (status === 0xf0 && bytes[6] === 6) {
        screen.fill('')
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/naming-convention -- the native module's name
  const driver = { ...midi.driver, Output }
  const open = (options: MidiInputOptions = {}) => {
    const input = new MidiInput(driver, {
      pollMs: 60_000,
      lightsOptions: { startMs: 0 },
      ...options,
    })
    const events: MidiInputEvent[] = []
    input.listen({
      event(event) {
        events.push(event)
      },
    })
    return { input, events }
  }

  return Object.assign(key, { midi, open })
}

/**
Until it holds, for a machine that is busy.
*/
const until = async (holds: () => boolean) => {
  for (let tries = 0; tries < 200 && !holds(); tries++) {
    // eslint-disable-next-line no-await-in-loop -- one look after another
    await delay(10)
  }

  return holds()
}

test('nothing is sent until an app shows something', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open()
  await delay(60)
  t.deepEqual(key.sent, [])
  input.close()
  t.deepEqual(key.sent, [])
  t.is(key.midi.inputs(), 0)
  t.is(key.outputs(), 0)
})

test('shows the screen and pads, and hands the controller back', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open()
  input.show({
    screen: ['tDrums', 'playing'],
    pads: new Map([
      [36, 'red'],
      [38, 'green'],
      [99, 'blue'],
    ]),
  })
  t.true(await until(() => key.lights.size === 16))
  t.deepEqual(key.screen, ['tDrums', 'playing'])
  t.is(key.lights.get(36), 5)
  t.is(key.lights.get(38), 21)
  t.is(key.lights.get(37), 0)
  // Knobs and faders in the mode that sends what they always do.
  t.deepEqual(key.sent.slice(0, 4), [
    [0x9f, 12, 127],
    [0xbf, 3, 1],
    [0xbf, 9, 6],
    [0xbf, 10, 6],
  ])

  input.show({ screen: ['tDrums', 'recording'] })
  t.is(key.screen[1], 'recording')
  const count = key.sent.length
  input.show({ screen: ['tDrums', 'recording'], pads: new Map([[36, 'red']]) })
  input.show({ pads: new Map([[36, 'red']]) })
  t.is(key.sent.length, count + 16, 'only the pads changed, and once')

  input.close()
  t.false(key.on)
  t.deepEqual(key.sent.at(-1), [0x9f, 12, 0])
  t.is(key.midi.inputs(), 0)
  t.is(key.outputs(), 0)
})

test('what was just picked shows for a moment, whatever else it says', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open({ lightsOptions: { startMs: 0, pickedMs: 60 } })
  const recording = ['tPiano', '* RECORDING'] as const
  input.show({ screen: recording, picked: 'piano' })
  t.true(await until(() => key.screen[1] === '* RECORDING'))
  input.show({ screen: recording, picked: 'organ' })
  t.deepEqual(key.screen, ['tPiano', 'organ'])
  t.true(await until(() => key.screen[1] === '* RECORDING'))
  // What it is doing goes first when that changes.
  input.show({ screen: recording, picked: 'pad' })
  t.is(key.screen[1], 'pad')
  input.show({ screen: ['tPiano', '> playing'], picked: 'pad' })
  t.is(key.screen[1], '> playing')
  input.close()
})

test('of several things picked, the one that changed shows', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open({ lightsOptions: { startMs: 0, pickedMs: 60 } })
  const screen = ['tPiano', '> playing'] as const
  input.show({ screen, picked: ['organ', 'Loop 1', ''] })
  t.true(await until(() => key.screen[1] === '> playing'))
  input.show({ screen, picked: ['organ', 'Loop 2', ''] })
  t.is(key.screen[1], 'Loop 2')
  input.show({ screen, picked: ['organ', 'Loop 2', '3 layers'] })
  t.is(key.screen[1], '3 layers')
  t.true(await until(() => key.screen[1] === '> playing'))
  input.show({ screen, picked: ['organ', 'Loop 2', ''] })
  t.is(key.screen[1], '> playing')
  input.close()
})

test('pads and buttons play from the second port', (t) => {
  const key = fakeLaunchkey()
  const { input, events } = key.open()
  t.deepEqual(input.devices, ['Launchkey MK3 49'])
  key.midi.send(SIDE, 0x99, 38, 90)
  // The mode ended meanwhile, so it is let go of on the other port.
  key.midi.send(PLAY, 0x99, 38, 0)
  key.midi.send(SIDE, 0xbf, 115, 127)
  t.deepEqual(
    events.map((event) => [
      event.type,
      'source' in event ? event.source : undefined,
      'control' in event ? event.control?.name : undefined,
    ]),
    [
      ['noteOn', 'pads', undefined],
      ['noteOff', 'pads', undefined],
      ['control', undefined, 'play'],
    ]
  )
  input.close()
})

test('what is for a DAW plays nothing', (t) => {
  const key = fakeLaunchkey()
  const { input, events } = key.open()
  for (const bytes of [
    [0x9f, 12, 127],
    [0x9f, 11, 127],
    [0xbf, 3, 2],
    [0xbf, 9, 3],
    [0xbf, 10, 1],
    // The pads in the session mode, and Shift.
    [0x90, 96, 100],
    [0xb0, 108, 127],
    [0xef, 0, 0],
    [0xbf, 123, 0],
  ]) {
    key.midi.send(SIDE, ...bytes)
  }

  t.deepEqual(events, [])
  // Chords from the pads are for playing.
  key.midi.send(SIDE, 0xbf, 3, 3)
  key.midi.send(SIDE, 0x90, 60, 100)
  t.is(events[0]?.type, 'noteOn')
  input.close()
})

test('Up and Down are only that, and the two beside the pads work', async (t) => {
  const key = fakeLaunchkey()
  const { input, events } = key.open()
  const pressed = () =>
    events
      .splice(0)
      .filter((event) => event.type === 'control')
      .filter((event) => event.value > 0)
      .map((event) => event.control?.name)
  // Up and Down send a second number, before or after their own.
  key.midi.send(SIDE, 0xbf, 106, 127)
  key.midi.send(SIDE, 0xbf, 104, 127)
  key.midi.send(SIDE, 0xbf, 104, 0)
  key.midi.send(SIDE, 0xbf, 106, 0)
  key.midi.send(SIDE, 0xbf, 105, 127)
  key.midi.send(SIDE, 0xbf, 107, 127)
  key.midi.send(SIDE, 0xbf, 105, 0)
  key.midi.send(SIDE, 0xbf, 107, 0)
  await delay(60)
  t.deepEqual(pressed(), ['up', 'down'])
  key.midi.send(SIDE, 0xb0, 104, 127)
  key.midi.send(SIDE, 0xb0, 105, 127)
  await delay(60)
  t.deepEqual(pressed(), ['scene launch', 'stop solo mute'])
  // One that comes alone on the other channel is the button too.
  key.midi.send(SIDE, 0xbf, 105, 127)
  await delay(60)
  t.deepEqual(pressed(), ['stop solo mute'])
  input.close()
})

test('the knobs and faders work in the modes for a DAW too', (t) => {
  const key = fakeLaunchkey()
  const { input, events } = key.open({ want: 'auto' })
  key.midi.send(SIDE, 0xbf, 21, 10)
  key.midi.send(SIDE, 0xbf, 61, 20)
  t.deepEqual(
    events.map((event) => event.type === 'control' && event.control),
    [
      { kind: 'knob', number: 1 },
      { kind: 'fader', number: 9 },
    ]
  )
  input.close()
})

test('a pad is white while it is held', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open()
  input.show({ pads: new Map([[36, 'red']]) })
  await until(() => key.lights.size === 16)
  key.midi.send(SIDE, 0x99, 36, 90)
  t.is(key.lights.get(36), 3)
  key.midi.send(SIDE, 0x99, 36, 0)
  t.is(key.lights.get(36), 5)
  input.close()
})

test('apps share it: the active one has the screen', async (t) => {
  const key = fakeLaunchkey()
  const bass = key.open({ want: 'auto:active' })
  const drums = key.open({ want: 'auto:pads+active' })
  bass.input.setActive(true)
  drums.input.setActive(false)
  bass.input.show({ screen: ['tBass', 'stopped'] })
  drums.input.show({
    screen: ['tDrums', 'stopped'],
    pads: new Map([[36, 'red']]),
  })
  t.true(await until(() => key.lights.size === 16 && key.screen[0] !== ''))
  t.is(key.screen[0], 'tBass')

  bass.input.setActive(false)
  drums.input.setActive(true)
  t.is(key.screen[0], 'tDrums')
  bass.input.show({ screen: ['tBass', 'playing'] })
  t.is(key.screen[0], 'tDrums')
  bass.input.close()
  drums.input.close()
})

test('a knob shows its name and value, and the active app comes back', async (t) => {
  const key = fakeLaunchkey()
  const lightsOptions = { startMs: 0, pickedMs: 60 }
  const bass = key.open({ want: 'auto:active', lightsOptions })
  const effects = key.open({ want: 'auto:knobs', lightsOptions })
  effects.input.setActive(false)
  effects.input.listen({
    event(event) {
      if (event.type === 'control') {
        effects.input.turned(event.device, 'Echo mix', `${event.value}%`)
      }
    },
  })
  bass.input.show({ screen: ['tBass', '> playing'] })
  effects.input.show({ screen: ['tFx', ''] })
  t.true(await until(() => key.screen[0] === 'tBass'))
  await delay(80)
  key.midi.send(PLAY, 0xb0, 21, 40)
  t.deepEqual(key.screen, ['Echo mix', '40%'])
  key.midi.send(PLAY, 0xb0, 21, 41)
  t.deepEqual(key.screen, ['Echo mix', '41%'])
  t.true(await until(() => key.screen[0] === 'tBass'))
  t.is(key.screen[1], '> playing')
  // What the app is doing takes over from its own knob at once.
  bass.input.turned('Launchkey MK3 49', 'Cutoff', '62%')
  bass.input.turned(bass.input.devices[0]!, 'Cutoff', '62%')
  t.deepEqual(key.screen, ['Cutoff', '62%'])
  bass.input.show({ screen: ['tBass', '* RECORDING'] })
  t.deepEqual(key.screen, ['tBass', '* RECORDING'])
  bass.input.close()
  effects.input.close()
})

test('an app that quits leaves the others their lights', async (t) => {
  const key = fakeLaunchkey()
  const apps = [key.open(), key.open(), key.open({ want: 'auto:active' })]
  apps[0]!.input.show({ screen: ['first', ''], pads: new Map([[36, 'red']]) })
  await until(() => key.lights.size === 16)
  apps[2]!.input.setActive(false)
  apps[2]!.input.show({ screen: ['third', ''] })
  await until(() => key.sent.filter(([, what]) => what === 12).length === 2)

  apps[2]!.input.close()
  t.false(key.on)
  t.true(await until(() => key.on && key.lights.size === 16))
  t.is(key.lights.get(36), 5)
  t.is(key.screen[0], 'first')
  for (const { input } of apps) {
    input.close()
  }

  await delay(200)
  t.false(key.on, 'the last to quit leaves it as it was')
})

test('gives way to a program that keeps ending the mode', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open()
  input.show({ screen: ['tBass', ''] })
  await until(() => key.on)
  let ended = 0
  for (; ended < 20; ended++) {
    key.on = false
    key.midi.send(SIDE, 0x9f, 12, 0)
    // eslint-disable-next-line no-await-in-loop -- one after another
    if (!(await until(() => key.on))) {
      break
    }
  }

  t.is(ended, 6)
  input.close()
})

test('a pad mode picked on the controller is kept', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open()
  input.show({ pads: new Map([[36, 'red']]) })
  await until(() => key.lights.size === 16)
  key.midi.send(SIDE, 0xbf, 3, 3)
  key.sent.length = 0
  input.show({ pads: new Map([[36, 'blue']]) })
  await delay(80)
  t.deepEqual(key.sent, [], 'the chords keep their own colors')
  key.midi.send(SIDE, 0xbf, 3, 1)
  t.true(await until(() => key.lights.get(36) === 45))
  input.close()
})

test.serial('a stopped app hands it back until it goes on', async (t) => {
  const key = fakeLaunchkey()
  const { input } = key.open()
  input.show({ screen: ['tBass', ''] })
  await until(() => key.screen[0] === 'tBass')
  pauseLights()
  t.false(key.on)
  await delay(200)
  t.false(key.on)
  resumeLights()
  t.true(await until(() => key.screen[0] === 'tBass'))
  input.close()
  t.false(key.on)
})

test('plugged in later, or again, it shows the same', async (t) => {
  const key = fakeLaunchkey('Some Keyboard')
  const { input } = key.open()
  input.show({ screen: ['tBass', 'playing'] })
  key.midi.ports.push(PLAY)
  input.look()
  key.midi.ports.push(SIDE)
  input.look()
  t.true(await until(() => key.screen[0] === 'tBass'))
  key.midi.ports.splice(1, 2)
  input.look()
  t.is(key.outputs(), 0)
  key.screen.fill('')
  key.midi.ports.push(PLAY, SIDE)
  input.look()
  t.true(await until(() => key.screen[0] === 'tBass'))
  input.close()
})

test('left alone when turned off, held, doubled or asked for by name', async (t) => {
  for (const [options, ports, busy] of [
    [{ lights: false }, [PLAY, SIDE], []],
    [{}, [PLAY, SIDE], [SIDE]],
    [{}, [PLAY, SIDE, PLAY, SIDE], []],
    [{ want: 'daw out' }, [PLAY, SIDE], []],
    [{}, [PLAY], []],
  ] as const) {
    const key = fakeLaunchkey(...ports)
    for (const name of busy) {
      key.midi.busy.add(name)
    }

    const { input } = key.open(options)
    input.show({ screen: ['tBass', ''] })
    t.false(input.problems.length > 0)
    // eslint-disable-next-line no-await-in-loop -- one case after another
    await delay(30)
    t.deepEqual(key.sent, [])
    t.is(key.outputs(), 0)
    input.close()
    t.is(key.midi.inputs(), 0)
  }
})

test('the screen gets plain letters', (t) => {
  t.is(screenText('Café F♯ · B♭'), 'Cafe F# - Bb')
  t.is(screenText('日本'), '??')
  t.is(screenText('A very long name for a sound'), 'A very long name')
})

test('the player can turn it off for every app', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lights-'))
  /* eslint-disable @typescript-eslint/naming-convention -- variables */
  const environment = { TSOUNDKIT_CONFIG_DIR: home }
  t.true(await wantsMidiLights(environment))
  fs.mkdirSync(path.join(home, 'tsoundkit'))
  const file = path.join(home, 'tsoundkit', 'settings.json')
  fs.writeFileSync(file, '{"midiLights": false}')
  t.false(await wantsMidiLights(environment))
  t.true(await wantsMidiLights({ ...environment, [LIGHTS_VARIABLE]: 'on' }))
  fs.writeFileSync(file, 'broken')
  t.true(await wantsMidiLights(environment))
  t.false(await wantsMidiLights({ ...environment, [LIGHTS_VARIABLE]: 'off' }))
  /* eslint-enable @typescript-eslint/naming-convention */
  fs.rmSync(home, { recursive: true })
})

test('the lines say what matters most', (t) => {
  t.deepEqual(appScreen('tBass', { idle: 'Acid' }), ['tBass', 'Acid'])
  const playing = { playing: true, idle: 'Acid' }
  t.is(appScreen('tBass', playing)[1], '> playing')
  t.is(appScreen('tBass', { ...playing, recording: true })[1], '* RECORDING')
  t.is(appScreen('tBass', { ...playing, muted: true })[1], 'muted')
})

test('in a jam, the faders work in an app that is not the one played', (t) => {
  const key = fakeLaunchkey()
  const { input, events } = key.open({
    want: 'auto:faders+active+active-knobs',
  })
  const heard = () =>
    events
      .splice(0)
      .filter((event) => event.type === 'control')
      .map((event) => event.control?.kind)
  input.setActive(false)
  key.midi.send(SIDE, 0xbf, 53, 20)
  key.midi.send(SIDE, 0xbf, 21, 20)
  t.deepEqual(heard(), ['fader'])
  input.setActive(true)
  key.midi.send(SIDE, 0xbf, 53, 40)
  key.midi.send(SIDE, 0xbf, 21, 40)
  t.deepEqual(heard(), ['fader', 'knob'])
  input.close()
})
