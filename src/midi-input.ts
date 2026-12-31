import fs from 'node:fs'
import process from 'node:process'
import { DROP_FIRST, type HeaderPart } from './header.js'
import { MidiLights, type LightsOptions, type MidiShow } from './midi-lights.js'
import {
  isMidiSidePort,
  isPressOnly,
  midiControl,
  midiProfile,
  midiSource,
  readStartStop,
  type MidiControl,
  type MidiProfile,
  type MidiSource,
} from './midi-profiles.js'
import { checkAway, RESUME_SIGNAL_MS, watchResume } from './resume-watch.js'
import { SideButtons } from './side-buttons.js'
import { wakeMidi } from './wake-midi.js'

export {
  MIDI_PROFILES,
  midiProfile,
  type MidiControl,
  type MidiControlGroup,
  type MidiProfile,
  type MidiSource,
} from './midi-profiles.js'

export { appScreen, type MidiShow, type PadColor } from './midi-lights.js'

/**
Play an app from a MIDI keyboard, or any other MIDI device: open the devices
that are plugged in, connect to one plugged in later, and hand the app notes,
the sustain pedal and knobs as events.

MIDI needs a native module, `@julusian/midi`, which is an optional peer
dependency: an app lists it in its `optionalDependencies`, and one that
can't load it plays on without MIDI.
*/

/**
What the `midi` setting and `--midi` take besides part of a device's name:
`auto` listens to every device, `off` to none. Any but `off` can say which
parts of the device to listen to: see `readMidiSetting`.
*/
export const MIDI_AUTO = 'auto'
export const MIDI_OFF = 'off'

/**
The parts of a controller an app can listen to. `keys` takes in what is
played along with them: the sustain pedal, the pitch wheel and the modulation
wheel. `knobs` takes in every control that no profile names, as it can't be
told what it is.
*/
export const MIDI_GROUPS = [
  'keys',
  'pads',
  'knobs',
  'faders',
  'buttons',
] as const

export type MidiGroup = (typeof MIDI_GROUPS)[number]

const isGroup = (text: string): text is MidiGroup =>
  (MIDI_GROUPS as readonly string[]).includes(text)

/**
The word among the parts for an app in a jam with others: the keys and the
buttons, only while the app is the active one. A part named beside it is
listened to all the time, as the pads are with `auto:pads+active`.
*/
export const MIDI_ACTIVE = 'active'

/**
The word beside it for the knobs, only while the app is the active one: for a
jam where no app has them all the time.
*/
export const MIDI_ACTIVE_KNOBS = 'active-knobs'

/**
The word for all of them, all the time. A setting without parts takes turns in
a jam, and this one doesn't.
*/
export const MIDI_ALL = 'all'

const ACTIVE_GROUPS: ReadonlyMap<string, readonly MidiGroup[]> = new Map([
  [MIDI_ACTIVE, ['keys', 'buttons']],
  [MIDI_ACTIVE_KNOBS, ['knobs']],
])

/**
What a `midi` setting asks for: the device, as `auto`, `off` or part of a
name, and after a colon the parts of it, joined by `+`, as in `auto:pads` or
`launchkey:knobs+faders`. Without a device, as in `:pads`, it is `auto`.

ALSA's names have colons too, so what follows one is read as parts only when
every word of it is one. Anything else is all part of the name.

`active` is there when one of the words was: the parts, among those in
`only`, to listen to only while the app is the active one of a jam.
*/
export const readMidiSetting = (
  value: string
): {
  readonly device: string
  readonly only?: readonly MidiGroup[]
  readonly active?: readonly MidiGroup[]
} => {
  const text = value.trim()
  const colon = text.lastIndexOf(':')
  const groups =
    colon === -1
      ? []
      : text
          .slice(colon + 1)
          .toLowerCase()
          .split('+')
  const named = groups.includes(MIDI_ALL)
    ? MIDI_GROUPS
    : groups.filter((group) => isGroup(group))
  const follows = groups.flatMap((group) => ACTIVE_GROUPS.get(group) ?? [])
  if (
    groups.length === 0 ||
    groups.some(
      (group) =>
        !(group === MIDI_ALL || ACTIVE_GROUPS.has(group) || isGroup(group))
    )
  ) {
    return { device: text }
  }

  const name = text.slice(0, colon).trim()
  const device = name === '' ? MIDI_AUTO : name
  if (follows.length === 0) {
    return { device, only: named }
  }

  const active = [...new Set(follows)].filter((group) => !named.includes(group))
  return { device, only: [...named, ...active], active }
}

/**
Why a `midi` setting can't be used, worded to follow its name, or undefined
when it is fine or not set.
*/
export const midiReason = (value: string | undefined): string | undefined => {
  if (value?.trim() === '') {
    return 'must be auto, off or part of a MIDI device name'
  }

  // What follows `auto:` can't be a name, so it is a part that isn't one.
  return value !== undefined &&
    /^\s*auto:/iv.test(readMidiSetting(value).device)
    ? `can only listen to ${[...MIDI_GROUPS, MIDI_ALL, ...ACTIVE_GROUPS.keys()].join(', ')}, joined by +, as in auto:keys+pads`
    : undefined
}

/**
Where an event came from: the device, by the name to show for it, and the
channel, 0 to 15.
*/
type From = {
  readonly device: string
  readonly channel: number
}

/**
One key of one device. `key` tells it from the same note on another device
or channel, so an app can keep what is held by it.
*/
type NoteEvent = From & {
  readonly key: string
  /**
  The MIDI note: 60 is middle C.
  */
  readonly note: number
  /**
  Whether a key or a drum pad played it, from the device's profile. For one
  that isn't known, notes on channel 10 are pads and the rest are keys.
  `MidiInput` always says; it is optional so events an app makes itself, as
  its tests do, needn't.
  */
  readonly source?: MidiSource
}

export type MidiInputEvent =
  /**
  A key struck, as hard as `velocity`, 1 to 127. Every `noteOn` is followed
  by one `noteOff` with its `key`, even when the device is unplugged with
  the key down.
  */
  | (NoteEvent & { readonly type: 'noteOn'; readonly velocity: number })
  | (NoteEvent & { readonly type: 'noteOff' })
  /**
  The sustain pedal going down or up. With pedals on more than one device
  it is down while any of them is.
  */
  | { readonly type: 'pedal'; readonly down: boolean }
  /**
  A knob, slider or button other than the pedal, 0 to 127.
  */
  | (From & {
      readonly type: 'control'
      readonly controller: number
      readonly value: number
      /**
      Which knob, fader, button or wheel it is, where the device's profile
      says.
      */
      readonly control?: MidiControl
    })
  /**
  The pitch wheel, from -1 to 1, 0 in the middle.
  */
  | (From & { readonly type: 'pitchBend'; readonly value: number })

/**
What a MIDI message says, before it is matched to what is held.
*/
export type MidiInputMessage =
  | {
      type: 'noteOn'
      channel: number
      note: number
      velocity: number
    }
  | { type: 'noteOff'; channel: number; note: number }
  | {
      type: 'control'
      channel: number
      controller: number
      value: number
    }
  | { type: 'pitchBend'; channel: number; value: number }

const SUSTAIN = 64
/**
Pedals that say how far down they are count from half way.
*/
const PEDAL_DOWN = 64
const ALL_SOUND_OFF = 120
const RESET_CONTROLLERS = 121
/**
Whether a keyboard's keys play its own sound. The mode messages above it, 123
to 127, all let go of every note.
*/
const LOCAL_CONTROL = 122

/**
Reads one MIDI message. Undefined for one that says nothing about playing,
such as a clock, aftertouch or a program change, and for a broken one. A
note struck with velocity 0 is a note let go, as MIDI has it.
*/
export const readMidiMessage = (
  bytes: ArrayLike<number>
): MidiInputMessage | undefined => {
  const [status = 0, first = 0, second = 0] = [bytes[0], bytes[1], bytes[2]]
  if (bytes.length !== 3 || first > 127 || second > 127) {
    return undefined
  }

  const channel = status & 0x0f
  switch (status & 0xf0) {
    case 0x80: {
      return { type: 'noteOff', channel, note: first }
    }

    case 0x90: {
      return second === 0
        ? { type: 'noteOff', channel, note: first }
        : { type: 'noteOn', channel, note: first, velocity: second }
    }

    case 0xb0: {
      return { type: 'control', channel, controller: first, value: second }
    }

    case 0xe0: {
      const bend = (second << 7) + first - 8192
      return {
        type: 'pitchBend',
        channel,
        value: bend / (bend < 0 ? 8192 : 8191),
      }
    }

    default: {
      return undefined
    }
  }
}

/**
The parts of `@julusian/midi`'s `Input` that are used here.
*/
export type MidiPort = {
  getPortCount(): number
  getPortName(port: number): string
  openPort(port: number): void
  /**
  Closes the port for good, and lets the process end.
  */
  destroy(): void
  on(
    event: 'message',
    listener: (deltaTime: number, bytes: number[]) => void
  ): unknown
}

/**
A port to send to.
*/
export type MidiOutputPort = {
  getPortCount(): number
  getPortName(port: number): string
  openPort(port: number): void
  destroy(): void
  sendMessage(bytes: number[]): void
}

export type MidiDriver = {
  readonly Input: new () => MidiPort
  /**
  Without it, nothing is shown on any device.
  */
  readonly Output?: new () => MidiOutputPort
}

/**
ALSA repeats the device's name and adds numbers, as in `Launchkey:Launchkey
MIDI 1 20:0`.
*/
const withoutAlsa = (port: string): string => {
  const name = port.replace(/ \d+:\d+$/v, '')
  const colon = name.indexOf(':')
  const device = name.slice(0, colon)
  const rest = name.slice(colon + 1)
  return colon > 0 && rest.startsWith(device) ? rest : name
}

/**
A port's name to show, without what the system adds to it. A known device's
port to play from goes by the device alone, so `Launchkey MK3 49 LKMK3 MIDI
Out` is `Launchkey MK3 49`; its other ports keep their names, to be told apart.
*/
export const midiDeviceName = (port: string): string => {
  const name = withoutAlsa(port)
  const profile = midiProfile(port)
  if (!profile || isMidiSidePort(port)) {
    return name
  }

  // On Windows a Launchkey MK3 goes by "LKMK3 MIDI".
  const device = name.replace(PLAYING_PORT, '')
  return /^lkmk\d$/iv.test(device) ? profile.name : device
}

/**
What makers put after a device's name for the port to play from.
*/
const PLAYING_PORT =
  /(?: (?:lkmk\d|lk mini|launchkey|flkey|lpx|lpminimk3|lppromk3|usb))? midi(?: (?:out|port))?$/iv

/**
ALSA's loopback, which is always there and isn't a device.
*/
const isLoopback = (port: string): boolean => /^midi through\b/iv.test(port)

/**
Whether the `midi` setting `want` can listen to a port. `auto` leaves out the
ports of known devices that aren't for playing. `wantedMidiPorts` picks from
all the ports there are, and is what `MidiInput` goes by.
*/
export const wantsMidiPort = (want: string, port: string): boolean => {
  const wanted = readMidiSetting(want).device.toLowerCase()
  return wanted === MIDI_AUTO
    ? !isLoopback(port) && !isMidiSidePort(port)
    : wanted !== MIDI_OFF && port.toLowerCase().includes(wanted)
}

/**
The ports the `midi` setting `want` listens to, among all there are. One that
isn't for playing, such as a controller's port for a DAW, is left out by
`auto`, and by a name that also matches a port to play from. A name that
matches only such ports, such as `daw`, still gets them. A name that no port
has is looked for among the profiles, for a device whose ports are named
otherwise: `launchkey` finds the `LKMK3 MIDI` of a Launchkey MK3 on Windows.
*/
export const wantedMidiPorts = (
  want: string,
  ports: readonly string[]
): string[] => {
  const wanted = readMidiSetting(want).device.toLowerCase()
  const isAuto = wanted === MIDI_AUTO
  const named = ports.filter((port) => wantsMidiPort(want, port))
  const matching =
    isAuto || wanted === MIDI_OFF || named.length > 0
      ? named
      : ports.filter((port) =>
          midiProfile(port)?.name.toLowerCase().startsWith(wanted)
        )
  const playing = matching.filter((port) => !isMidiSidePort(port, ports))
  return isAuto || playing.length > 0 ? playing : matching
}

export type MidiInputListener = {
  event?: (event: MidiInputEvent) => void
  /**
  Devices connected or gone since last time, by the names to show for them.
  */
  devices?: (change: {
    readonly connected: readonly string[]
    readonly gone: readonly string[]
  }) => void
  /**
  A device that is there but can't be opened.
  */
  problem?: (text: string) => void
}

export type MidiInputOptions = {
  /**
  The `midi` setting: `auto`, `off` or part of a device's name, with the
  parts of it to listen to, if any, as in `auto:pads`. Default `auto`.
  */
  want?: string
  /**
  What the app listens to when the setting doesn't say, such as `['pads']`.
  Default everything.
  */
  only?: readonly MidiGroup[]
  /**
  How often to look for devices plugged in or out, in ms. Default 250.
  */
  pollMs?: number
  /**
  Whether `show` may use a device's screen and lights. Default true.
  `openMidiInput` goes by what the player wants (see `wantsMidiLights`).
  */
  lights?: boolean
  /**
  Only for tests.
  */
  lightsOptions?: LightsOptions
}

/**
A device's second port, open to use its screen and lights.
*/
type SidePort = {
  readonly input: MidiPort
  readonly output: MidiOutputPort
  readonly lights: MidiLights
  readonly buttons: SideButtons
}

type OpenPort = {
  readonly name: string
  readonly device: string
  readonly profile: MidiProfile | undefined
  readonly port: MidiPort
}

type HeldNote = NoteEvent & { readonly port: OpenPort }

/**
A message as it came from a port.
*/
type Heard = { readonly port: OpenPort; readonly bytes: ArrayLike<number> }

/**
After the process was stopped, what was played meanwhile comes in all at
once. It has all come when nothing has for `CAUGHT_UP_MS`, or after
`CATCH_UP_MS` at most, for someone who is playing by then.
*/
const CAUGHT_UP_MS = 100
const CATCH_UP_MS = 500

/**
The part of a controller that a control belongs to.
*/
const groupOf = (control: MidiControl | undefined): MidiGroup => {
  if (control === undefined) {
    return 'knobs'
  }

  switch (control.kind) {
    case 'wheel': {
      return 'keys'
    }

    case 'knob': {
      return 'knobs'
    }

    case 'fader': {
      return 'faders'
    }

    case 'button': {
      return 'buttons'
    }
  }
}

/**
Counts the ports by name, since two of one device can share it.
*/
const countNames = (names: readonly string[]): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }

  return counts
}

/**
Listens to MIDI devices as they come and go. `openMidiInput` makes one with
the native module; tests give it a driver of their own.

```ts
const { input, problem } = await openMidiInput({ want: settings.midi })
const stop = input?.listen({
  event(event) {
    if (event.type === 'noteOn') engine.noteOn(event.note, event.velocity)
    if (event.type === 'noteOff') engine.noteOff(event.note)
  },
})
// On the way out, or the process stays alive:
input?.close()
```
*/
export class MidiInput {
  private readonly want: string
  private readonly only: ReadonlySet<MidiGroup>
  /**
  The parts listened to only while the app is the active one of a jam.
  */
  private whenActive: ReadonlySet<MidiGroup>
  /**
  Whether the setting names no parts, and so leaves it to a jam which of them
  take turns.
  */
  private readonly isWhole: boolean
  private activeValue = true
  private readonly scanner: MidiPort
  private readonly timer: ReturnType<typeof setInterval>
  private readonly listeners = new Set<MidiInputListener>()
  private ports: OpenPort[] = []
  private problemsValue: string[] = []
  /**
  The wanted ports at the last look, those that couldn't be opened too, so
  one is tried again only once something changes.
  */
  private seen: string[] = []
  private readonly held = new Map<string, HeldNote>()
  /**
  The pedals that are down, by port and channel, whether or not the app was
  told.
  */
  private readonly pedals = new Map<OpenPort, Set<number>>()
  /**
  Whether the app was last told that the pedal is down.
  */
  private pedalTold = false
  /**
  Where the pitch wheels that aren't in the middle are, by port and channel,
  whether or not the app was told.
  */
  private readonly wheels = new Map<OpenPort, Map<number, number>>()
  /**
  The channels the app was told are bent, by port.
  */
  private readonly bent = new Map<OpenPort, Set<number>>()
  /**
  The second ports, by the port to play from.
  */
  private readonly sides = new Map<OpenPort, SidePort>()
  private readonly sideTried = new Set<OpenPort>()
  /**
  The ports that only the buttons are on, by the port to play from. One that
  can't be opened is there as undefined, so it is tried once.
  */
  private readonly buttonPorts = new Map<OpenPort, MidiPort | undefined>()
  private readonly usesLights: boolean
  private readonly lightsOptions: LightsOptions
  private shown: MidiShow | undefined
  private nextPort = 0
  private readonly portIds = new Map<OpenPort, number>()
  private closed = false
  private readonly stopWatching: () => void
  /**
  What came in since the process was found to have been away, until it is
  known whether it was stopped.
  */
  private waiting: Heard[] | undefined
  private waitTimer: ReturnType<typeof setTimeout> | undefined
  /**
  While what was played with the process stopped comes in: where the pedals
  and wheels were left, to hand on at the end.
  */
  private missed: Map<string, Heard> | undefined
  private missedSince = 0
  private lastMissed = 0
  private missedTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly driver: MidiDriver,
    {
      want = MIDI_AUTO,
      only = MIDI_GROUPS,
      pollMs = 250,
      lights = true,
      lightsOptions = {},
    }: MidiInputOptions = {}
  ) {
    this.want = want
    const setting = readMidiSetting(want)
    this.only = new Set(setting.only ?? only)
    this.whenActive = new Set(setting.active)
    this.isWhole = setting.only === undefined
    this.usesLights = lights && driver.Output !== undefined
    this.lightsOptions = lightsOptions
    this.scanner = new driver.Input()
    this.look()
    this.timer = setInterval(() => {
      this.look()
    }, pollMs)
    this.timer.unref()
    this.stopWatching = watchResume({
      away: () => {
        this.wait()
      },
      resumed: () => {
        this.catchUp()
      },
    })
  }

  /**
  The devices it is listening to, by the names to show for them.
  */
  get devices(): readonly string[] {
    return this.ports.map(({ device }) => device)
  }

  /**
  The parts of them it hands on, from the setting or else the app.
  */
  get listensTo(): readonly MidiGroup[] {
    return MIDI_GROUPS.filter((group) => this.only.has(group))
  }

  /**
  Every device there is, wanted or not, for saying what can be picked.
  */
  get available(): readonly string[] {
    return this.portNames()
      .filter((name) => !isLoopback(name))
      .map((name) => midiDeviceName(name))
  }

  /**
  Devices that are there but couldn't be opened, when they last changed: for
  the start, before anything listens.
  */
  get problems(): readonly string[] {
    return this.problemsValue
  }

  /**
  Whether a sustain pedal is down, as the app was told.
  */
  get pedalDown(): boolean {
    return this.pedalTold
  }

  /**
  Whether the setting asks for some parts only while the app is the active
  one of a jam, as `auto:active` does.
  */
  get followsActive(): boolean {
    return this.whenActive.size > 0
  }

  /**
  Take turns with the other apps of a jam, for a setting that names no parts,
  such as `auto`: from now on the app hears the device only while it is the
  active one, but for the parts in `always`. A setting that names parts, as
  `auto:all` does, already says which, and stays as it is.
  */
  takeTurns(always: readonly MidiGroup[] = ['faders']): void {
    if (this.isWhole) {
      this.whenActive = new Set(
        this.listensTo.filter((group) => !always.includes(group))
      )
    }
  }

  /**
  Whether the app is the active one. It is until `setActive` says otherwise.
  */
  get active(): boolean {
    return this.activeValue
  }

  /**
  Say whether the app is the active one, for a setting that goes by it. What
  is held as it stops being active stays held until the player lets go, so a
  chord can ring on while the next app is picked. A pedal or pitch wheel
  that is held as it becomes active counts from then on.
  */
  setActive(active: boolean): void {
    if (this.closed || active === this.activeValue) {
      return
    }

    this.activeValue = active
    for (const { lights } of this.sides.values()) {
      lights.activeChanged()
    }

    if (!this.hears('keys')) {
      return
    }

    this.tellPedal()
    for (const [port, wheels] of this.wheels) {
      for (const [channel, value] of wheels) {
        this.bend(port, channel, value)
      }
    }
  }

  /**
  Show something on the devices that can: two lines on the screen, and colors
  on the pads. Call it whenever they change; what is the same is sent once. A
  device plugged in later gets it too. In a jam only the active app has the
  screen, and only an app that listens to the pads has those.

  ```ts
  input.show({ screen: ['tBass', 'recording'] })
  ```
  */
  show(what: MidiShow): void {
    this.shown = { ...this.shown, ...what }
    for (const { lights } of this.sides.values()) {
      lights.show(what)
    }
  }

  /**
  Say what a knob on `device` just did, such as `Cutoff` and `62%`: a screen
  shows it for a moment, in a jam too whichever app has it. For the app that
  heard the knob, each time it does.
  */
  turned(device: string, name: string, value: string): void {
    for (const [port, { lights }] of this.sides) {
      if (port.device === device) {
        lights.turned(name, value)
      }
    }
  }

  /**
  Play notes as if a key of a device struck them, or let go of them: how a
  jam plays a chord on the active app. Every `noteOn` needs its `noteOff`.
  */
  playNote(event: MidiInputEvent & { type: 'noteOn' | 'noteOff' }): void {
    if (!this.closed) {
      this.emit(event)
    }
  }

  /**
  Hear what is played and which devices come and go. Returns a function that
  stops listening.
  */
  listen(listener: MidiInputListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
  Look for devices plugged in or out now. It looks on its own every
  `pollMs`.
  */
  look(): void {
    if (this.closed) {
      return
    }

    const names = this.portNames()
    const wanted = wantedMidiPorts(this.want, names)
    const now = countNames(wanted)
    const before = countNames(this.seen)
    this.seen = [...wanted]
    // Two of one device share a name, so which of them went can't be told:
    // when their number changes, all of that name are opened again.
    const changed = new Set(
      [...now.keys(), ...before.keys()].filter(
        (name) => now.get(name) !== before.get(name)
      )
    )
    if (changed.size === 0) {
      this.openSides(names)
      this.openButtonPorts(names)
      return
    }

    const closing = this.ports.filter(({ name }) => changed.has(name))
    this.ports = this.ports.filter(({ name }) => !changed.has(name))
    for (const port of closing) {
      this.letGo(port)
    }

    const opened: OpenPort[] = []
    const problems: string[] = []
    for (const [index, name] of names.entries()) {
      // A port can stop being wanted while it is there, as a DAW's port does
      // once the one to play from appears.
      if (!changed.has(name) || !now.has(name)) {
        continue
      }

      try {
        const port = this.openPort(index, name)
        if (port) {
          opened.push(port)
        } else {
          // Not seen, so the next look tries again.
          this.seen.splice(this.seen.indexOf(name), 1)
        }
      } catch {
        problems.push(
          `Couldn't open the MIDI device ${midiDeviceName(name)}: another app may be using it`
        )
      }
    }

    this.problemsValue = problems
    this.ports.push(...opened)
    this.openSides(names)
    this.openButtonPorts(names)
    const connected = without(opened, closing)
    const gone = without(closing, opened)
    for (const listener of this.listeners) {
      if (connected.length > 0 || gone.length > 0) {
        listener.devices?.({ connected, gone })
      }

      for (const problem of problems) {
        listener.problem?.(problem)
      }
    }
  }

  /**
  Let go of every note and pedal, and close the devices. An open device
  keeps the process alive, so close it on the way out.
  */
  close(): void {
    if (this.closed) {
      return
    }

    this.closed = true
    clearInterval(this.timer)
    clearTimeout(this.waitTimer)
    clearTimeout(this.missedTimer)
    this.stopWatching()
    for (const port of this.ports) {
      this.letGo(port)
    }

    this.ports = []
    this.scanner.destroy()
  }

  private portNames(): string[] {
    if (this.closed) {
      return []
    }

    try {
      return Array.from({ length: this.scanner.getPortCount() }, (_, index) =>
        this.scanner.getPortName(index)
      )
    } catch {
      // A device went between the count and its name: the next look sees it.
      return this.seen
    }
  }

  /**
  Opens a port by its place in the list. Undefined when another is there by
  now, as when a device before it was just pulled out.
  */
  private openPort(index: number, name: string): OpenPort | undefined {
    const port = new this.driver.Input()
    const opened: OpenPort = {
      name,
      device: midiDeviceName(name),
      profile: midiProfile(name),
      port,
    }
    try {
      if (index >= port.getPortCount() || port.getPortName(index) !== name) {
        port.destroy()
        return undefined
      }

      port.on('message', (_deltaTime, bytes) => {
        this.hear(opened, bytes)
      })
      port.openPort(index)
    } catch (error) {
      port.destroy()
      throw error
    }

    this.portIds.set(opened, this.nextPort++)
    return opened
  }

  /**
  Open the second port of each device that has a screen and lights. It can
  come a moment after the one to play from, so every look tries. With two of
  one device it can't be told which second port is whose, so both are left
  alone. A second port that another program holds is tried once.
  */
  private openSides(names: readonly string[]): void {
    if (!this.usesLights) {
      return
    }

    for (const port of this.ports) {
      const { profile } = port
      if (profile?.lights === undefined || isMidiSidePort(port.name)) {
        continue
      }

      const ofDevice = names.filter((name) => midiProfile(name) === profile)
      const side = ofDevice.filter((name) => isMidiSidePort(name))
      const isOnly = side.length === 1 && ofDevice.length === 2
      if (!isOnly) {
        this.closeSide(port)
        this.sideTried.delete(port)
      } else if (!this.sideTried.has(port)) {
        this.sideTried.add(port)
        this.openSide(port, names.indexOf(side[0]!), side[0]!)
      }
    }
  }

  private openSide(port: OpenPort, index: number, name: string): void {
    const { driver } = this
    const { profile } = port
    if (profile?.lights === undefined || driver.Output === undefined) {
      return
    }

    const input = new driver.Input()
    const output = new driver.Output()
    try {
      const outputs = Array.from({ length: output.getPortCount() }, (_, each) =>
        output.getPortName(each)
      )
      const to = outputs.findIndex(
        (each) =>
          midiProfile(each) === profile && profile.lights!.output.test(each)
      )
      if (to === -1 || input.getPortName(index) !== name) {
        throw new Error('It is gone')
      }

      const lights = new MidiLights({
        ...this.lightsOptions,
        pads: profile.lights.pads,
        send(bytes) {
          output.sendMessage(bytes)
        },
        hasScreen: () => this.activeValue && this.only.has('keys'),
        hasPads: () => this.hears('pads'),
      })
      const buttons = new SideButtons((bytes) => {
        if (isFromSide(profile, lights, bytes)) {
          // As if from the port to play from: a pad held as the mode changes
          // is let go of on the other port.
          this.hear(port, bytes)
        }
      })
      input.on('message', (_deltaTime, bytes) => {
        if (!lights.hear(bytes)) {
          buttons.hear(bytes)
        }
      })
      input.openPort(index)
      output.openPort(to)
      this.sides.set(port, { input, output, lights, buttons })
      if (this.shown !== undefined) {
        lights.show(this.shown)
      }
    } catch {
      input.destroy()
      output.destroy()
    }
  }

  /**
  Open the port the buttons are on, of each device that has them on another
  than the one to play from. As with `openSides`, it can come later, and with
  two of one device both are left alone.
  */
  private openButtonPorts(names: readonly string[]): void {
    if (!this.only.has('buttons')) {
      return
    }

    for (const port of this.ports) {
      const { profile } = port
      if (profile?.buttonPort === undefined || isMidiSidePort(port.name)) {
        continue
      }

      const ofDevice = names.filter((name) => midiProfile(name) === profile)
      const found = ofDevice.filter((name) => profile.buttonPort!.test(name))
      const isOnly =
        found.length === 1 &&
        ofDevice.filter((name) => !isMidiSidePort(name)).length === 1
      if (!isOnly) {
        this.closeButtonPort(port)
      } else if (!this.buttonPorts.has(port)) {
        const name = found[0]!
        this.buttonPorts.set(
          port,
          this.openButtonPort(port, names.indexOf(name), name)
        )
      }
    }
  }

  private openButtonPort(
    port: OpenPort,
    index: number,
    name: string
  ): MidiPort | undefined {
    const input = new this.driver.Input()
    try {
      if (input.getPortName(index) !== name) {
        throw new Error('It is gone')
      }

      input.on('message', (_deltaTime, bytes) => {
        const message = readMidiMessage(bytes)
        if (
          message?.type === 'control' &&
          midiControl(port.profile, message.channel, message.controller)
            ?.kind === 'button'
        ) {
          this.hear(port, bytes)
        }
      })
      input.openPort(index)
      return input
    } catch {
      input.destroy()
      return undefined
    }
  }

  private closeButtonPort(port: OpenPort): void {
    try {
      this.buttonPorts.get(port)?.destroy()
    } catch {
      // It is gone already.
    }

    this.buttonPorts.delete(port)
  }

  private closeSide(port: OpenPort): void {
    const side = this.sides.get(port)
    if (side === undefined) {
      return
    }

    this.sides.delete(port)
    side.lights.close()
    side.buttons.close()
    for (const each of [side.input, side.output]) {
      try {
        each.destroy()
      } catch {
        // It is gone already.
      }
    }
  }

  /**
  Close a port, letting go of what is held on it.
  */
  private letGo(port: OpenPort): void {
    this.closeSide(port)
    this.sideTried.delete(port)
    this.closeButtonPort(port)
    try {
      port.port.destroy()
    } catch {
      // It is gone already.
    }

    this.releaseNotes((held) => held.port === port)
    this.changePedals(() => {
      this.pedals.delete(port)
    })
    for (const channel of this.bent.get(port) ?? []) {
      this.unbend(port, channel)
    }

    this.bent.delete(port)
    this.wheels.delete(port)
    this.portIds.delete(port)
  }

  private hear(port: OpenPort, bytes: ArrayLike<number>): void {
    checkAway()
    if (this.waiting) {
      this.waiting.push({ port, bytes })
    } else if (this.missed) {
      this.miss(this.missed, port, bytes)
    } else {
      this.play(port, bytes)
    }
  }

  /**
  Hold on to what comes in until it is known whether the process was stopped.
  If it was only busy, it is all played after all.
  */
  private wait(): void {
    if (this.waiting !== undefined || this.missed !== undefined) {
      return
    }

    this.waiting = []
    this.waitTimer = setTimeout(() => {
      const waiting = this.waiting ?? []
      this.waiting = undefined
      for (const { port, bytes } of waiting) {
        this.play(port, bytes)
      }
    }, RESUME_SIGNAL_MS)
    this.waitTimer.unref()
  }

  /**
  The process was stopped and goes on: leave out what was played meanwhile.
  */
  private catchUp(): void {
    clearTimeout(this.waitTimer)
    const waiting = this.waiting ?? []
    this.waiting = undefined
    const missed = this.missed ?? new Map<string, Heard>()
    this.missed = missed
    this.missedSince = performance.now()
    this.lastMissed = this.missedSince
    for (const { port, bytes } of waiting) {
      this.miss(missed, port, bytes)
    }

    this.waitUntilCaughtUp()
  }

  private waitUntilCaughtUp(): void {
    clearTimeout(this.missedTimer)
    this.missedTimer = setTimeout(() => {
      // On a busy machine this can be due before messages that are there
      // already: let those in first.
      setImmediate(() => {
        this.checkCaughtUp()
      })
    }, CAUGHT_UP_MS)
    this.missedTimer.unref()
  }

  private checkCaughtUp(): void {
    const { missed } = this
    if (!missed || this.closed) {
      return
    }

    const now = performance.now()
    if (
      now - this.lastMissed < CAUGHT_UP_MS &&
      now - this.missedSince < CATCH_UP_MS
    ) {
      this.waitUntilCaughtUp()
      return
    }

    this.missed = undefined
    for (const { port, bytes } of missed.values()) {
      this.play(port, bytes)
    }
  }

  /**
  Take a message from while the process was stopped. Notes and pedals let go
  of are let go of now, so nothing rings on. Notes struck, knobs and buttons
  are left out. A pedal put down, and a wheel moved, count only as they were
  left in the end, so those are kept in `missed`.
  */
  private miss(
    missed: Map<string, Heard>,
    port: OpenPort,
    bytes: ArrayLike<number>
  ): void {
    this.lastMissed = performance.now()
    const message = readMidiMessage(bytes)
    if (!message) {
      return
    }

    const { type, channel } = message
    const keyFor = (what: number | string) =>
      `${this.portIds.get(port)} ${channel} ${what}`
    switch (type) {
      case 'noteOn': {
        // Struck again, so it was let go of.
        const key = this.keyOf(port, channel, message.note)
        this.releaseNotes((held) => held.key === key)
        break
      }

      case 'noteOff': {
        this.play(port, bytes)
        break
      }

      case 'pitchBend': {
        missed.set(keyFor(type), { port, bytes })
        break
      }

      case 'control': {
        const { controller, value } = message
        if (controller === SUSTAIN && value >= PEDAL_DOWN) {
          missed.set(keyFor(SUSTAIN), { port, bytes })
        } else if (controller === RESET_CONTROLLERS || controller === SUSTAIN) {
          missed.delete(keyFor(SUSTAIN))
          if (controller === RESET_CONTROLLERS) {
            missed.delete(keyFor('pitchBend'))
          }

          this.play(port, bytes)
        } else if (controller >= ALL_SOUND_OFF) {
          this.play(port, bytes)
        } else if (
          midiControl(port.profile, channel, controller)?.kind === 'wheel'
        ) {
          missed.set(keyFor(controller), { port, bytes })
        }

        break
      }
    }
  }

  private play(port: OpenPort, bytes: ArrayLike<number>): void {
    const message = this.portIds.has(port)
      ? readMidiMessage(readStartStop(port.profile, bytes))
      : undefined
    if (!message) {
      return
    }

    const { channel } = message
    const from = { device: port.device, channel }
    switch (message.type) {
      case 'noteOn': {
        const { note, velocity } = message
        const source = midiSource(port.profile, channel)
        const key = this.keyOf(port, channel, note)
        // Struck again without being let go, as some pads do.
        this.releaseNotes((held) => held.key === key)
        if (!this.hears(source)) {
          break
        }

        this.held.set(key, { ...from, key, note, source, port })
        this.emit({ type: 'noteOn', ...from, key, note, source, velocity })
        if (source === 'pads') {
          this.sides.get(port)?.lights.hit(note, true)
        }

        break
      }

      case 'noteOff': {
        const key = this.keyOf(port, channel, message.note)
        this.releaseNotes((held) => held.key === key)
        break
      }

      case 'control': {
        this.control(port, channel, message.controller, message.value)
        break
      }

      case 'pitchBend': {
        const { value } = message
        const wheels = this.wheels.get(port) ?? new Map<number, number>()
        this.wheels.set(port, wheels)
        if (value === 0) {
          wheels.delete(channel)
        } else {
          wheels.set(channel, value)
        }

        // One bent before the app stopped being active comes back with the
        // player's hand.
        if (this.hears('keys') || this.bent.get(port)?.has(channel)) {
          this.bend(port, channel, value)
        }

        break
      }
    }
  }

  private control(
    port: OpenPort,
    channel: number,
    controller: number,
    value: number
  ): void {
    if (controller === SUSTAIN || controller === RESET_CONTROLLERS) {
      if (!this.only.has('keys')) {
        return
      }

      this.changePedals(() => {
        const channels = this.pedals.get(port) ?? new Set()
        this.pedals.set(port, channels)
        if (controller === SUSTAIN && value >= PEDAL_DOWN) {
          channels.add(channel)
        } else {
          channels.delete(channel)
        }
      })
      if (controller === RESET_CONTROLLERS) {
        this.unbend(port, channel)
      }

      return
    }

    if (controller >= ALL_SOUND_OFF) {
      // The one left over, local control, is for the device itself.
      if (controller !== LOCAL_CONTROL) {
        this.releaseNotes(
          (held) => held.port === port && held.channel === channel
        )
      }

      return
    }

    const control = midiControl(port.profile, channel, controller)
    if (control?.kind === 'knob' || control?.kind === 'fader') {
      this.sides.get(port)?.lights.touched()
    }

    if (!this.hears(groupOf(control))) {
      return
    }

    const tell = (now: number) => {
      this.emit({
        type: 'control',
        device: port.device,
        channel,
        controller,
        value: now,
        ...(control && { control }),
      })
    }

    if (!isPressOnly(port.profile, channel, controller)) {
      tell(value)
    } else if (value > 0) {
      // Let go of at once. Should one say so itself after all, that is not
      // news.
      tell(value)
      tell(0)
    }
  }

  /**
  Whether a part of a device is listened to now.
  */
  private hears(group: MidiGroup): boolean {
    return (
      this.only.has(group) && (this.activeValue || !this.whenActive.has(group))
    )
  }

  /**
  Tell the app where a pitch wheel is.
  */
  private bend(port: OpenPort, channel: number, value: number): void {
    const channels = this.bent.get(port) ?? new Set()
    this.bent.set(port, channels)
    if (value === 0) {
      channels.delete(channel)
    } else {
      channels.add(channel)
    }

    this.emit({ type: 'pitchBend', device: port.device, channel, value })
  }

  /**
  Let the pitch wheel back to the middle, if it was bent.
  */
  private unbend(port: OpenPort, channel: number): void {
    this.wheels.get(port)?.delete(channel)
    if (this.bent.get(port)?.has(channel)) {
      this.bend(port, channel, 0)
    }
  }

  private keyOf(port: OpenPort, channel: number, note: number): string {
    return `midi ${this.portIds.get(port)} ${channel} ${note}`
  }

  private releaseNotes(which: (held: HeldNote) => boolean): void {
    const released: HeldNote[] = []
    for (const held of this.held.values()) {
      if (which(held)) {
        released.push(held)
      }
    }

    for (const held of released) {
      this.held.delete(held.key)
      const { device, channel, key, note, source, port } = held
      this.emit({ type: 'noteOff', device, channel, key, note, source })
      if (source === 'pads') {
        this.sides.get(port)?.lights.hit(note, false)
      }
    }
  }

  private changePedals(change: () => void): void {
    change()
    this.tellPedal()
  }

  /**
  Tell the app where the pedal is, if that is news to it. One that went down
  before the app stopped being active still comes up.
  */
  private tellPedal(): void {
    let down = false
    for (const { size } of this.pedals.values()) {
      down ||= size > 0
    }

    if (down === this.pedalTold || (down && !this.hears('keys'))) {
      return
    }

    this.pedalTold = down
    this.emit({ type: 'pedal', down })
  }

  private emit(event: MidiInputEvent): void {
    for (const listener of this.listeners) {
      listener.event?.(event)
    }
  }
}

/**
Whether a message from a device's second port is the player's: a pad, or a
knob or button the profile has. The rest is for a DAW, such as the notes
its pads send there in other modes, which aren't for playing a tune.
*/
const isFromSide = (
  profile: MidiProfile,
  lights: MidiLights,
  bytes: ArrayLike<number>
): boolean => {
  const message = readMidiMessage(bytes)
  switch (message?.type) {
    case 'noteOn': {
      return lights.padsPlay
    }

    case 'noteOff': {
      return true
    }

    case 'control': {
      const { channel, controller } = message
      return (
        controller < ALL_SOUND_OFF &&
        midiControl(profile, channel, controller) !== undefined
      )
    }

    case 'pitchBend':
    case undefined: {
      return false
    }
  }
}

/**
The names of `ports` that aren't matched by one of `others`: what is left
of two of one device when one of them went.
*/
const without = (
  ports: readonly OpenPort[],
  others: readonly OpenPort[]
): string[] => {
  const left = countNames(others.map(({ name }) => name))
  return ports
    .filter(({ name }) => {
      const count = left.get(name) ?? 0
      left.set(name, count - 1)
      return count <= 0
    })
    .map(({ device }) => device)
}

export type OpenMidiInputOptions = MidiInputOptions & {
  /**
  Loads the native module. Only for tests.
  */
  load?: () => Promise<MidiDriver>
  /**
  Whether this machine has MIDI at all. Only for tests.
  */
  hasMidi?: () => boolean
  /**
  Gets the system's MIDI service up first, and lets go of it. Only for tests.
  */
  wake?: () => Promise<(() => void) | undefined>
}

/**
Turns the screens and lights off, or on, for every app at once: `off` or
`on` in this variable, or else `{"midiLights": false}` in the `settings.json`
of tSoundKit's own config folder. For a controller that a DAW uses too.
*/
export const LIGHTS_VARIABLE = 'TSOUNDKIT_MIDI_LIGHTS'

/**
Whether the player wants apps to use a controller's screen and lights. They
do unless they say otherwise.
*/
export const wantsMidiLights = async (
  environment: NodeJS.ProcessEnv = process.env
): Promise<boolean> => {
  const word = environment[LIGHTS_VARIABLE]?.trim().toLowerCase()
  if (word === 'off' || word === 'on') {
    return word === 'on'
  }

  // Loaded here, as it loads this module for the `midi` setting's check.
  const { settingsPath } = await import('./settings.js')
  try {
    const settings: unknown = JSON.parse(
      fs.readFileSync(settingsPath('tsoundkit', { environment }), 'utf8')
    )
    return !(
      typeof settings === 'object' &&
      settings !== null &&
      'midiLights' in settings &&
      settings.midiLights === false
    )
  } catch {
    return true
  }
}

const loadDriver = async (): Promise<MidiDriver> => import('@julusian/midi')

/**
ALSA's sequencer has to be there: without it the native module writes its
errors straight to the terminal, over the app's screen.
*/
const machineHasMidi = (): boolean =>
  process.platform !== 'linux' || fs.existsSync('/dev/snd/seq')

/**
Opens MIDI as the `midi` setting asks. `input` is missing with `off`, and
where MIDI can't be used. `problem` says what to tell the player, and only
when a device was asked for by name: with `auto`, a machine without MIDI is
nothing to mention. A device that is there but can't be opened is always
mentioned.
*/
export const openMidiInput = async ({
  load = loadDriver,
  hasMidi = machineHasMidi,
  wake = load === loadDriver ? wakeMidi : async () => () => undefined,
  ...options
}: OpenMidiInputOptions = {}): Promise<{
  input?: MidiInput
  problem?: string
}> => {
  const want = (options.want ?? MIDI_AUTO).trim()
  const { device } = readMidiSetting(want)
  const setting = device.toLowerCase()
  if (setting === MIDI_OFF) {
    return {}
  }

  const named = setting !== MIDI_AUTO
  if (!hasMidi()) {
    return named
      ? { problem: 'MIDI: this machine has no ALSA sequencer (/dev/snd/seq)' }
      : {}
  }

  const letGo = await wake()
  if (letGo === undefined) {
    return {
      problem:
        "MIDI: macOS's MIDI service didn't start, so MIDI devices can't play. Start the app again to retry",
    }
  }

  let input: MidiInput
  try {
    const driver = await load()
    const lights = options.lights ?? (await wantsMidiLights())
    input = new MidiInput(driver, { ...options, lights, want })
  } catch {
    return named
      ? {
          problem:
            "MIDI: couldn't load @julusian/midi, so MIDI devices can't play",
        }
      : {}
  } finally {
    letGo()
  }

  if (input.problems.length > 0) {
    return { input, problem: input.problems.join('; ') }
  }

  if (!named || input.devices.length > 0) {
    return { input }
  }

  const { available } = input
  const there =
    available.length === 0
      ? 'none are plugged in'
      : `there is ${available.join(', ')}`
  return {
    input,
    problem: `No MIDI device matches "${device}" yet (${there}). It connects once it's plugged in`,
  }
}

/**
The header part that names the MIDI device playing: `midi: Launchkey Mini`,
or how many there are. Nothing without one. While another app in the jam is
the active one, `playing` names it: `midi: on tbass`. That stays when a
device's name would have gone for lack of room.
*/
export const midiPart = (
  devices: readonly string[],
  { playing }: { readonly playing?: string | undefined } = {}
): HeaderPart | undefined => {
  if (devices.length === 0) {
    return undefined
  }

  const shared = { shorten: DROP_FIRST + 2, drop: DROP_FIRST - 1 }
  return playing === undefined
    ? {
        ...shared,
        text:
          devices.length === 1
            ? `midi: ${devices[0]!}`
            : `midi: ${devices.length} devices`,
        short: 'midi',
        color: 'link',
      }
    : {
        ...shared,
        drop: 1,
        text: `midi: on ${playing}`,
        short: `on ${playing}`,
        dim: true,
      }
}
