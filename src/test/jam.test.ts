import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import {
  FADER,
  FIRST_APP,
  followJam,
  midiButton,
  type JamButton,
  type JamInput,
} from '../jam.js'
import { MidiInput, type MidiInputListener } from '../midi-input.js'
import { outputLevel } from '../output-level.js'
import { joinSync, type JamChange, type SyncLink } from '../sync.js'
import { delay } from '../testing.js'
import { fakeMidi } from './fake-midi.js'

const LAUNCHKEY = 'Launchkey MK3 49 LKMK3 MIDI Out'
const DEVICE_SELECT = 51
const DEVICE_LOCK = 52
const TRACK_LEFT = 102
const TRACK_RIGHT = 103
const PLAY = 115
const STOP = 116
const RECORD = 117

const address = (name: string): string => {
  if (process.platform === 'win32') {
    return String.raw`\\.\pipe\tsoundkit-jam-test-${name}-${process.pid}`
  }

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-'))
  return path.join(folder, 's.sock')
}

const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 400 && !check(); tries++) {
    // eslint-disable-next-line no-await-in-loop -- polling a socket
    await delay(10)
  }
}

/**
Apps in one jam, all hearing the same controller.
*/
const jamOf = async (
  name: string,
  apps: readonly string[],
  {
    first,
    want = 'auto:active',
    faders = {},
    keepsPads = [],
    platform = 'darwin',
  }: {
    first?: string
    want?: string | Readonly<Record<string, string>>
    faders?: Readonly<Record<string, string>>
    keepsPads?: readonly string[]
    platform?: NodeJS.Platform
  } = {}
) => {
  const where = address(name)
  const midi = fakeMidi(LAUNCHKEY)
  const join = async (app: string) => {
    const link = await joinSync({ app, tempo: 120, address: where })
    const input = new MidiInput(midi.driver, {
      want: typeof want === 'string' ? want : (want[app] ?? 'auto'),
      pollMs: 60_000,
    })
    const heard: string[] = []
    const buttons: JamButton[] = []
    const levels: string[] = []
    let stops = 0
    let shown = 0
    let time = 0
    let comeTo: (() => void) | undefined
    input.listen({
      event(event) {
        if (event.type === 'noteOn') {
          heard.push(String(event.note))
        }
      },
    })
    const leave = followJam({
      app,
      input,
      link: link.jam,
      button(button) {
        buttons.push(button)
      },
      stop() {
        stops++
      },
      show() {
        shown++
      },
      focus(listener) {
        comeTo = listener
        return () => {
          comeTo = undefined
        }
      },
      now: () => time,
      level(text) {
        levels.push(text)
      },
      keepsPads: keepsPads.includes(app),
      platform,
      environment: {
        ...(first !== undefined && { [FIRST_APP]: first }),
        ...(faders[app] !== undefined && { [FADER]: faders[app] }),
      },
    })
    return {
      app,
      levels,
      link,
      input,
      heard,
      buttons,
      stops: () => stops,
      shown: () => shown,
      focus() {
        comeTo?.()
      },
      wait(ms: number) {
        time += ms
      },
      quit() {
        leave()
        input.close()
        link.close()
      },
    }
  }

  const players: Array<Awaited<ReturnType<typeof join>>> = []
  // eslint-disable-next-line unicorn/prefer-array-from-async -- in turn
  for (const app of apps) {
    // eslint-disable-next-line no-await-in-loop -- the first one leads
    players.push(await join(app))
  }

  const active = () =>
    players.filter(({ input }) => input.active).map(({ app }) => app)
  return {
    players,
    where,
    join,
    active,
    press(controller: number) {
      midi.send(LAUNCHKEY, 0xbf, controller, 127)
      midi.send(LAUNCHKEY, 0xbf, controller, 0)
    },
    midi,
    async becomes(app: string) {
      await until(() => active().join(' ') === app)
      // Longer than the moment in which a press counts once.
      await delay(60)
      return active()
    },
    quit() {
      for (const { quit } of players) {
        quit()
      }
    },
  }
}

test('apps hear which notes the others sound', async (t) => {
  const where = address('notes')
  const piano = await joinSync({ app: 'tpiano', tempo: 120, address: where })
  const bass = await joinSync({ app: 'tbass', tempo: 120, address: where })
  const guide = await joinSync({ app: 'tguide', tempo: 120, address: where })
  const sounds = new Map<string, readonly number[]>()
  guide.jam.onNotes!(({ app, notes }) => {
    sounds.set(app, notes)
  })
  let playing = [64, 60, 60]
  const stop = followJam({
    app: 'tpiano',
    input: undefined,
    link: piano.jam,
    button() {
      t.fail()
    },
    stop() {
      t.fail()
    },
    sounding: () => playing,
  })
  bass.jam.shareNotes!([36])
  await until(() => sounds.size === 2)
  t.deepEqual(sounds.get('tpiano'), [60, 64])
  t.deepEqual(sounds.get('tbass'), [36])

  // One that joins later hears what sounds already.
  const late = await joinSync({ app: 'tsynth', tempo: 120, address: where })
  const known = new Map<string, readonly number[]>()
  late.jam.onNotes!(({ app, notes }) => {
    known.set(app, notes)
  })
  await until(() => known.size === 2)
  t.deepEqual(known.get('tpiano'), [60, 64])
  t.deepEqual(known.get('tbass'), [36])

  playing = []
  await until(() => sounds.get('tpiano')?.length === 0)
  t.deepEqual(sounds.get('tpiano'), [])

  // An app that leaves goes quiet.
  bass.close()
  await until(() => sounds.get('tbass')?.length === 0)
  t.deepEqual(sounds.get('tbass'), [])
  stop()
  for (const link of [piano, guide, late]) {
    link.close()
  }
})

test('an app plays chords on the active one', async (t) => {
  const jam = await jamOf('play', ['tpiano', 'tsynth'])
  const [piano, synth] = jam.players as [
    (typeof jam.players)[0],
    (typeof jam.players)[0],
  ]
  const [first] = await jam.becomes('tpiano')
  t.is(first, 'tpiano')
  const lets: number[] = []
  piano.input.listen({
    event(event) {
      if (event.type === 'noteOff') {
        lets.push(event.note)
      }
    },
  })
  const guide = await joinSync({
    app: 'tguide',
    tempo: 120,
    address: jam.where,
  })
  await until(() => guide.jam.activeApp === 'tpiano')
  t.is(guide.jam.activeApp, 'tpiano')
  guide.jam.playNotes!([48, 60, 64])
  await until(() => piano.heard.length === 3)
  t.deepEqual(piano.heard, ['48', '60', '64'])
  t.deepEqual(synth.heard, [])

  // The next chord takes the place of the last.
  guide.jam.playNotes!([53, 60])
  await until(() => piano.heard.length === 5)
  t.deepEqual(lets, [48, 60, 64])

  // It lets go as it leaves.
  guide.close()
  await until(() => lets.length === 5)
  t.deepEqual(lets, [48, 60, 64, 53, 60])
  jam.quit()
})

test('buttons go by their names, and only as they are pressed', (t) => {
  const press = (name: string, value = 127) =>
    midiButton({
      type: 'control',
      device: 'x',
      channel: 15,
      controller: 1,
      value,
      control: { kind: 'button', name },
    })
  t.is(press('play'), 'play')
  t.is(press('metronome'), 'click')
  t.is(press('quantise'), 'quantize')
  t.is(press('up'), 'previous')
  t.is(press('scene launch'), 'restart')
  t.is(press('stop solo mute'), 'mute')
  t.is(press('track right'), 'nextApp')
  t.is(press('play', 0), undefined)
  t.is(press('capture'), 'capture')
  t.is(press('rewind'), undefined)
  t.is(press('constructor'), undefined)
  t.is(midiButton({ type: 'pedal', down: true }), undefined)
})

test('holding Undo clears, and a short press takes back', async (t) => {
  const midi = fakeMidi(LAUNCHKEY)
  const input = new MidiInput(midi.driver, { pollMs: 60_000 })
  const heard: string[] = []
  const leave = followJam({
    app: 'tpiano',
    input,
    button(button) {
      heard.push(button)
    },
    held: {
      undo() {
        heard.push('clear')
      },
    },
    stop() {
      heard.push('stop all')
    },
    holdMs: 40,
  })
  const send = (controller: number, value: number) => {
    midi.send(LAUNCHKEY, 0xbf, controller, value)
  }

  const undo = 77
  send(undo, 127)
  t.deepEqual(heard, [], 'not known yet')
  send(undo, 0)
  t.deepEqual(heard, ['undo'])
  send(undo, 127)
  await until(() => heard.length > 1)
  send(undo, 0)
  t.deepEqual(heard, ['undo', 'clear'], 'and letting go does no more')
  // Another button in between is only that button.
  send(undo, 127)
  send(PLAY, 127)
  send(undo, 0)
  await delay(80)
  t.deepEqual(heard, ['undo', 'clear', 'play'])
  send(undo, 127)
  leave()
  await delay(80)
  t.is(heard.length, 3)
  input.close()
})

test('a real Launchkey MK3 49 says which button it is', (t) => {
  // As recorded from one, pressed in this order.
  const recorded: ReadonlyArray<[number, string]> = [
    [0x66, 'previousTrack'],
    [0x67, 'nextTrack'],
    [0x6a, 'previous'],
    [0x6b, 'next'],
    [0x68, 'restart'],
    [0x4b, 'quantize'],
    [0x4c, 'click'],
    [0x4d, 'undo'],
    [0x73, 'play'],
    [0x74, 'stop'],
    [0x75, 'record'],
    [0x76, 'loop'],
  ]
  const midi = fakeMidi(LAUNCHKEY)
  const input = new MidiInput(midi.driver, { pollMs: 60_000 })
  const pressed: Array<string | undefined> = []
  input.listen({
    event(event) {
      pressed.push(midiButton(event))
    },
  })
  for (const [controller] of recorded) {
    midi.send(LAUNCHKEY, 0xbf, controller, 0x7f)
  }

  t.deepEqual(
    pressed,
    recorded.map(([, button]) => button)
  )
  input.close()
})

test('the device buttons pick the app, and leave the track buttons to it', async (t) => {
  const jam = await jamOf('device-buttons', ['tdrums', 'tbass'], {
    first: 'tdrums',
  })
  t.deepEqual(await jam.becomes('tdrums'), ['tdrums'])
  jam.press(TRACK_RIGHT)
  jam.press(TRACK_LEFT)
  t.deepEqual(jam.players[0]!.buttons, ['nextTrack', 'previousTrack'])
  t.deepEqual(jam.players[1]!.buttons, [])
  jam.press(DEVICE_LOCK)
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  jam.press(TRACK_RIGHT)
  t.deepEqual(jam.players[1]!.buttons, ['nextTrack'])
  jam.press(DEVICE_SELECT)
  t.deepEqual(await jam.becomes('tdrums'), ['tdrums'])
  jam.quit()
})

test('without device buttons, the track buttons pick the app', (t) => {
  const press = (device: string, name: string) =>
    midiButton({
      type: 'control',
      device,
      channel: 15,
      controller: 1,
      value: 127,
      control: { kind: 'button', name },
    })
  for (const device of [
    'Launchkey Mini MK3 MIDI Port',
    'Launchkey MK4 49 MIDI Out',
    'Launchkey MK2 49 MIDI',
  ]) {
    t.is(press(device, 'track left'), 'previousApp', `${device} left`)
    t.is(press(device, 'track right'), 'nextApp', `${device} right`)
  }

  t.is(press(LAUNCHKEY, 'device select'), 'previousApp')
  t.is(press(LAUNCHKEY, 'device lock'), 'nextApp')
})

test('one button for play and stop does what the app is not doing', (t) => {
  const name = 'MPK mini IV'
  const listeners = new Set<MidiInputListener>()
  const input: JamInput = {
    listen(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  const buttons: string[] = []
  let playing = false
  const leave = followJam({
    app: 'tpiano',
    input,
    button(button) {
      buttons.push(button)
      playing = button === 'play'
    },
    playing: () => playing,
    stop() {
      t.fail()
    },
    environment: {},
  })
  for (let press = 0; press < 3; press++) {
    for (const listener of listeners) {
      listener.event?.({
        type: 'control',
        device: name,
        channel: 0,
        controller: 76,
        value: 127,
        control: { kind: 'button', name: 'play stop' },
      })
    }
  }

  t.deepEqual(buttons, ['play', 'stop', 'play'])
  leave()
})

test('an app on its own gets the buttons too', (t) => {
  const midi = fakeMidi(LAUNCHKEY)
  const input = new MidiInput(midi.driver, { pollMs: 60_000 })
  const buttons: string[] = []
  const leave = followJam({
    app: 'tpiano',
    input,
    button(button) {
      buttons.push(button)
    },
    stop() {
      t.fail()
    },
    environment: {},
  })
  for (const controller of [RECORD, DEVICE_LOCK, STOP, STOP, PLAY]) {
    midi.send(LAUNCHKEY, 0xbf, controller, 127)
    midi.send(LAUNCHKEY, 0xbf, controller, 0)
  }

  t.deepEqual(buttons, ['record', 'stop', 'stop', 'play'])
  leave()
  midi.send(LAUNCHKEY, 0xbf, PLAY, 127)
  t.is(buttons.length, 4)
  input.close()
})

test.serial('the track buttons go through the apps', async (t) => {
  const jam = await jamOf('switch', ['tdrums', 'tbass', 'tsynth', 'tpiano'])
  t.deepEqual(await jam.becomes('tpiano'), ['tpiano'])
  jam.press(DEVICE_SELECT)
  t.deepEqual(await jam.becomes('tsynth'), ['tsynth'])
  const shownBefore = jam.players[1]!.shown()
  jam.press(DEVICE_SELECT)
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  jam.midi.send(LAUNCHKEY, 0x90, 40, 90)
  jam.press(RECORD)
  t.deepEqual(
    jam.players.map(({ heard, buttons }) => [...heard, ...buttons]),
    [[], ['40', 'record'], [], []]
  )
  t.is(jam.players[1]!.shown(), shownBefore + 1)
  // Round from the last to the first.
  jam.press(DEVICE_LOCK)
  t.deepEqual(await jam.becomes('tsynth'), ['tsynth'])
  jam.press(DEVICE_LOCK)
  t.deepEqual(await jam.becomes('tpiano'), ['tpiano'])
  jam.press(DEVICE_LOCK)
  t.deepEqual(await jam.becomes('tdrums'), ['tdrums'])
  jam.quit()
})

test.serial("going to an app's pane makes it the active one", async (t) => {
  const jam = await jamOf('focus', ['tdrums', 'tbass', 'tsynth', 'tpiano'])
  const [drums, bass] = jam.players
  t.deepEqual(await jam.becomes('tpiano'), ['tpiano'])
  // Each was the active one for a moment as it joined.
  for (const { wait } of jam.players) {
    wait(1000)
  }

  // A follower's pane, then the leader's.
  bass!.focus()
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  drums!.focus()
  t.deepEqual(await jam.becomes('tdrums'), ['tdrums'])
  jam.midi.send(LAUNCHKEY, 0x90, 40, 90)
  t.deepEqual(
    jam.players.map(({ heard }) => heard.length),
    [1, 0, 0, 0]
  )
  // The track buttons go on from there.
  jam.press(DEVICE_LOCK)
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  jam.press(DEVICE_LOCK)
  t.deepEqual(await jam.becomes('tsynth'), ['tsynth'])
  // Word of the pane tBass brought up itself comes late: not the player.
  bass!.wait(400)
  bass!.focus()
  await delay(60)
  t.deepEqual(jam.active(), ['tsynth'])
  bass!.wait(200)
  bass!.focus()
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  jam.quit()
})

test.serial('an app that always listens leaves the others be', async (t) => {
  const jam = await jamOf('focus-always', ['tbass', 'tpiano'], {
    want: 'auto:all',
  })
  await delay(60)
  jam.players[0]!.focus()
  await delay(60)
  t.true(jam.players[1]!.link.jam.active)
  jam.quit()
})

test.serial(
  'an app started by itself takes turns with the jam, and has its own fader',
  async (t) => {
    // As tmusic starts the first two, and someone the last, in another window.
    const jam = await jamOf('outside', ['tpiano', 'tbass', 'tdrums'], {
      want: { tpiano: 'auto:faders+active', tbass: 'auto:faders+active' },
      faders: { tpiano: '1', tbass: '2' },
      keepsPads: ['tdrums'],
    })
    const [piano, bass, drums] = jam.players
    t.deepEqual(await jam.becomes('tpiano'), ['tpiano'])
    jam.press(RECORD)
    jam.midi.send(LAUNCHKEY, 0x90, 40, 90)
    jam.midi.send(LAUNCHKEY, 0x80, 40, 0)
    t.deepEqual(
      jam.players.map(({ heard, buttons }) => [...heard, ...buttons]),
      [['40', 'record'], [], []]
    )
    // Its pads play along all the same.
    jam.midi.send(LAUNCHKEY, 0x99, 36, 90)
    t.deepEqual(
      jam.players.map(({ heard }) => heard.at(-1)),
      ['40', undefined, '36']
    )
    // The device buttons reach it, and then only it hears the others.
    jam.press(DEVICE_LOCK)
    t.deepEqual(await jam.becomes('tdrums'), ['tdrums'])
    jam.press(PLAY)
    t.deepEqual(
      jam.players.map(({ buttons }) => buttons),
      [['record'], [], ['play']]
    )

    await until(() => drums!.link.jam.fader === 3)
    t.deepEqual(
      jam.players.map(({ link }) => link.jam.fader),
      [1, 2, 3]
    )
    for (const { levels } of jam.players) {
      levels.length = 0
    }

    // The third fader of a Launchkey MK3.
    jam.midi.send(LAUNCHKEY, 0xb0, 73, 64)
    t.deepEqual(piano!.levels, [])
    t.deepEqual(bass!.levels, [])
    t.deepEqual(drums!.levels, ['Volume 50%'])
    outputLevel.volume = 1
    jam.quit()
  }
)

test.serial('on Windows, the one app with the device keeps it', async (t) => {
  const jam = await jamOf('windows', ['tdrums', 'tpiano'], {
    want: 'auto',
    platform: 'win32',
  })
  await delay(60)
  t.deepEqual(
    jam.players.map(({ input }) => input.followsActive),
    [false, false]
  )
  jam.quit()
})

test.serial('faders are kept as others come, go and lead', async (t) => {
  const jam = await jamOf('faders', ['tdrums', 'tbass', 'tsynth'], {
    want: 'auto',
  })
  const faders = () => jam.players.map(({ link }) => link.jam.fader)
  await until(() => faders().join(' ') === '1 2 3')
  t.deepEqual(faders(), [1, 2, 3])
  // Each is told of its own, as it changes.
  const told: Array<number | undefined> = []
  jam.players[1]!.link.jam.onFader?.((fader) => {
    told.push(fader)
  })
  t.true([1, 2, 3].includes(outputLevel.fader!))
  // The leader goes: the others keep theirs, and the free one is given again.
  jam.players.shift()!.quit()
  await until(() => jam.players.some(({ link }) => link.role === 'leader'))
  jam.players.push(await jam.join('tpiano'))
  await until(() => faders().join(' ') === '2 3 1')
  t.deepEqual(faders(), [2, 3, 1])
  t.deepEqual(told, [])
  jam.quit()
  t.is(outputLevel.fader, undefined)
})

test.serial('an app that always listens has its own fader too', async (t) => {
  const jam = await jamOf('faders-all', ['tdrums', 'tbass', 'tpiano'], {
    want: { tbass: 'auto:all' },
  })
  const faders = () => jam.players.map(({ link }) => link.jam.fader)
  await until(() => faders().join(' ') === '1 2 3')
  t.deepEqual(faders(), [1, 2, 3])
  // It still takes no turn.
  t.false(jam.players[1]!.input.followsActive)
  jam.quit()
})

test.serial('with more apps than faders, the last one has none', async (t) => {
  const names = Array.from({ length: 9 }, (_, index) => `app${index}`)
  const jam = await jamOf('faders-nine', names, { want: 'auto' })
  await until(() => jam.players[8]!.link.jam.fader === 0)
  t.is(jam.players[8]!.link.jam.fader, 0)
  jam.midi.send(LAUNCHKEY, 0xb0, 71, 64)
  t.is(jam.players[0]!.levels.length, 1)
  t.is(jam.players[8]!.levels.length, 0)
  outputLevel.volume = 1
  jam.quit()
})

test.serial(
  'an app told its fader takes it from one that was not',
  async (t) => {
    const jam = await jamOf('faders-told', ['tdrums', 'tpiano'], {
      want: 'auto',
      faders: { tpiano: '1' },
    })
    const faders = () => jam.players.map(({ link }) => link.jam.fader)
    await until(() => faders().join(' ') === '2 1')
    t.deepEqual(faders(), [2, 1])
    jam.quit()
  }
)

test.serial('an app says what tFx did to its volume', async (t) => {
  const jam = await jamOf('fx-level', ['tbass'])
  const [bass] = jam.players
  outputLevel.setFromFx({ volume: 0.4 })
  outputLevel.setFromFx({ muted: true })
  outputLevel.setFromFx({ muted: false, volume: 1 })
  t.deepEqual(bass!.levels, [
    'Volume 40%, from tFx',
    'Muted in tFx: M there brings it back',
    'Volume 100%, from tFx',
    'Not muted in tFx any more',
  ])
  jam.quit()
})

test.serial('the one asked for is active first', async (t) => {
  const jam = await jamOf('first', ['tdrums', 'tbass', 'tsynth'], {
    first: 'tbass',
  })
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  jam.quit()
})

test.serial('an app that joins leaves the one picked alone', async (t) => {
  const jam = await jamOf('late', ['tdrums', 'tbass', 'tsynth'])
  await jam.becomes('tsynth')
  jam.press(DEVICE_SELECT)
  await jam.becomes('tbass')
  jam.players.push(await jam.join('tpiano'))
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  jam.quit()
})

test.serial('the next app takes over from one that quits', async (t) => {
  const jam = await jamOf('quit', ['tdrums', 'tbass', 'tsynth'])
  await jam.becomes('tsynth')
  jam.press(DEVICE_SELECT)
  await jam.becomes('tbass')
  const [bass] = jam.players.splice(1, 1)
  bass!.quit()
  t.deepEqual(await jam.becomes('tsynth'), ['tsynth'])
  jam.quit()
})

test.serial('the active app stays so when the leader quits', async (t) => {
  const jam = await jamOf('leader', ['tdrums', 'tbass', 'tsynth'])
  await jam.becomes('tsynth')
  jam.press(DEVICE_SELECT)
  await jam.becomes('tbass')
  const changes: JamChange[] = []
  for (const { link } of jam.players) {
    link.jam.onChange((change) => {
      changes.push(change)
    })
  }

  jam.players.shift()!.quit()
  const links = (): SyncLink[] => jam.players.map(({ link }) => link)
  await until(() => links().every(({ apps }) => apps.length === 2))
  await delay(100)
  t.deepEqual(jam.active(), ['tbass'])
  t.deepEqual(changes, [])
  jam.press(DEVICE_LOCK)
  t.deepEqual(await jam.becomes('tsynth'), ['tsynth'])
  jam.quit()
})

test.serial('a leader that quits while active hands over', async (t) => {
  const jam = await jamOf('active-leader', ['tsynth', 'tbass'])
  await jam.becomes('tsynth')
  jam.players.shift()!.quit()
  t.deepEqual(await jam.becomes('tbass'), ['tbass'])
  jam.quit()
})

test.serial('Stop twice stops every app', async (t) => {
  const jam = await jamOf('stop', ['tdrums', 'tsynth'])
  await jam.becomes('tsynth')
  const [drums, synth] = jam.players
  jam.press(STOP)
  synth!.wait(600)
  jam.press(STOP)
  t.deepEqual(synth!.buttons, ['stop', 'stop'])
  synth!.wait(200)
  jam.press(STOP)
  await until(() => drums!.stops() === 1 && synth!.stops() === 1)
  t.is(drums!.stops(), 1)
  t.is(synth!.stops(), 1)
  t.deepEqual(drums!.buttons, [])
  t.is(synth!.buttons.length, 2)
  jam.quit()
})

test.serial(
  'a fader is the volume, and knobs too in an app without its own',
  (t) => {
    const midi = fakeMidi(LAUNCHKEY)
    const input = new MidiInput(midi.driver, { want: 'auto', pollMs: 60_000 })
    const said: string[] = []
    const leave = followJam({
      app: 'tbass',
      input,
      button: () => undefined,
      stop: () => undefined,
      level(text) {
        said.push(text)
      },
      levelKnobs: true,
      environment: { [FADER]: '2' },
    })
    midi.send(LAUNCHKEY, 0xb0, 71, 0)
    t.is(outputLevel.volume, 1, "another app's fader")
    midi.send(LAUNCHKEY, 0xb0, 72, 0)
    t.is(outputLevel.volume, 0)
    midi.send(LAUNCHKEY, 0xb0, 79, 127)
    midi.send(LAUNCHKEY, 0xb0, 21, 0)
    midi.send(LAUNCHKEY, 0xb0, 21, 127)
    midi.send(LAUNCHKEY, 0xb0, 22, 5)
    midi.send(LAUNCHKEY, 0xb0, 28, 127)
    t.deepEqual(said, [
      'Volume 0%',
      'Volume 100%',
      'Tone 0%',
      'Tone 100%',
      'Volume 100%',
    ])
    leave()
    input.close()
  }
)
