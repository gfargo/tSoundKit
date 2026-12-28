/**
What common MIDI controllers send, so an app can tell a keyboard's keys from
its pads and say which knob was turned. Each is matched by the name of its
port and describes the device as it starts up, with its factory settings:
nothing here needs a DAW or a special mode, and nothing is sent to it.

Each profile lists the documents it was read from; one that only says every
note comes from a pad, as its maker sells it as a pad grid, has none. Only a
Launchkey MK3 49 has been checked, on a Mac: its port names, keys, pads, knobs,
faders and wheels, and its play, stop, record and loop buttons, are as given
here. Its other buttons, the ones under the faders too, and the other devices
haven't been. The fixtures in `test/midi-profiles.test.ts` say where each value
was read.
*/

/**
What played a note: the keys, or the drum pads.
*/
export type MidiSource = 'keys' | 'pads'

/**
A knob, fader, button or wheel. Those in a row have a `number`, from 1 on the
left; those with a job of their own have a `name`, such as `play` or `mod`.
*/
export type MidiControl = {
  readonly kind: 'knob' | 'fader' | 'button' | 'wheel'
  readonly number?: number
  readonly name?: string
}

/**
Controls of one kind, by the controller number each sends.
*/
export type MidiControlGroup = {
  readonly kind: MidiControl['kind']
  /**
  The only channel they send on, 0 to 15. Any channel without it, as most
  follow the one the keys are set to.
  */
  readonly channel?: number
  /**
  Controller numbers of a row, from the left, or by name.
  */
  readonly controllers: readonly number[] | Readonly<Record<string, number>>
}

export type MidiProfile = {
  readonly name: string
  /**
  Matches the names of the device's ports.
  */
  readonly match: RegExp
  /**
  Matches those of its ports that aren't for playing, such as the one for a
  DAW. `auto` leaves them out.
  */
  readonly skip?: RegExp
  /**
  The channels, 0 to 15, whose notes come from the pads. Default channel 10,
  which is 9 here.
  */
  readonly pads?: readonly number[] | 'all'
  /**
  The first that matches names the control.
  */
  readonly controls: readonly MidiControlGroup[]
  /**
  Where all this was read.
  */
  readonly sources: readonly string[]
}

const DRUM_CHANNELS: readonly number[] = [9]
const LAUNCHKEY_BUTTON_CHANNEL = 15

/**
Controller numbers in a row, from `first`.
*/
const row = (first: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => first + index)

const MOD_WHEEL: MidiControlGroup = { kind: 'wheel', controllers: { mod: 1 } }

/**
A Launchkey's second port is for a DAW: named so on a Mac, `MIDIIN2 (...)` or
`... (Port 2)` on Windows, and port 1 of its ALSA client on Linux, where the
names can be cut short.
*/
const LAUNCHKEY_DAW = /\bincontrol\b|\bdaw\b|\bmidi ?in2\b|\(port 2\)| \d+:1$/iv

const NOVATION = 'https://fael-downloads-prod.focusrite.com/customer/prod'
const NOVATION_HELP = 'https://support.novationmusic.com/hc/en-gb/articles'

const LAUNCHKEY_MK4_SOURCES = [
  `${NOVATION}/downloads/launchkey_mk4_programmer_s_reference_guide_v2_en.pdf`,
  `${NOVATION}/downloads/launchkey_mk4_49_user_guide_v3_en.pdf`,
  `${NOVATION_HELP}/20229018847506-Launchkey-MK4-Components-Guide`,
  `${NOVATION_HELP}/20499018257554-Launchkey-MK4-FL-Studio-Setup`,
]

export const MIDI_PROFILES: readonly MidiProfile[] = [
  {
    name: 'Launchkey Mini MK4',
    match: /launchkey (?:mini\b.+\bmk4|mk4 mini)\b/iv,
    skip: LAUNCHKEY_DAW,
    controls: [
      {
        kind: 'button',
        channel: LAUNCHKEY_BUTTON_CHANNEL,
        controllers: { record: 117 },
      },
      // The second eight are on the encoders' second page.
      { kind: 'knob', controllers: row(21, 16) },
      MOD_WHEEL,
    ],
    sources: LAUNCHKEY_MK4_SOURCES,
  },
  {
    name: 'Launchkey Mini MK3',
    match: /launchkey mini\b.+\bmk3\b/iv,
    skip: LAUNCHKEY_DAW,
    controls: [{ kind: 'knob', controllers: row(21, 8) }, MOD_WHEEL],
    sources: [
      'https://fael-downloads-prod.focusrite.com/customer/test/s3fs-public/downloads/Launchkey%20Mini%20MK3%20User%20Guide%201.1%20English%20EN.pdf',
      `${NOVATION_HELP}/360009345719-Launchkey-Mini-MK3-Components-Guide`,
    ],
  },
  {
    name: 'Launchkey Mini',
    match: /launchkey mini\b|\blk mini\b/iv,
    skip: LAUNCHKEY_DAW,
    controls: [
      { kind: 'knob', controllers: row(21, 8) },
      {
        kind: 'button',
        controllers: {
          up: 104,
          down: 105,
          'track left': 106,
          'track right': 107,
          'scene top': 108,
          'scene bottom': 109,
        },
      },
      MOD_WHEEL,
    ],
    sources: [
      'https://fael-downloads-prod.focusrite.com/customer/dev/s3fs-public/novation/downloads/6945/launchkey-mini-ug-en.pdf',
    ],
  },
  {
    name: 'Launchkey MK4',
    // Novation's guide leaves out "MK4" in "Launchkey 49 MIDI Out".
    match:
      /\blaunchkey\b.+\bmk4\b|\blkmk4\b|\blaunchkey \d\d (?:midi|daw) (?:in|out)\b/iv,
    skip: LAUNCHKEY_DAW,
    controls: [
      // Play and Stop send MIDI's own start and stop messages instead.
      {
        kind: 'button',
        channel: LAUNCHKEY_BUTTON_CHANNEL,
        controllers: {
          capture: 74,
          quantise: 75,
          metronome: 76,
          undo: 77,
          'track right': 102,
          'track left': 103,
          record: 117,
          loop: 118,
        },
      },
      { kind: 'knob', controllers: row(21, 16) },
      { kind: 'fader', controllers: row(71, 9) },
      { kind: 'button', controllers: row(11, 9) },
      MOD_WHEEL,
    ],
    sources: LAUNCHKEY_MK4_SOURCES,
  },
  {
    name: 'Launchkey MK3',
    match: /\blaunchkey\b.+\bmk3\b|\blkmk3\b/iv,
    skip: LAUNCHKEY_DAW,
    controls: [
      {
        kind: 'button',
        channel: LAUNCHKEY_BUTTON_CHANNEL,
        controllers: {
          'device select': 51,
          'device lock': 52,
          capture: 74,
          quantise: 75,
          metronome: 76,
          undo: 77,
          // As the guide's figure has them. Bitwig's script has these two the
          // other way round.
          'track left': 102,
          'track right': 103,
          'scene launch': 104,
          'stop solo mute': 105,
          up: 106,
          down: 107,
          play: 115,
          stop: 116,
          record: 117,
          loop: 118,
        },
      },
      { kind: 'knob', controllers: row(21, 8) },
      { kind: 'fader', controllers: row(71, 9) },
      { kind: 'button', controllers: row(11, 9) },
      MOD_WHEEL,
    ],
    sources: [
      `${NOVATION}/downloads/launchkey_mk3_programmer_s_reference_guide_v1_en.pdf`,
      `${NOVATION}/downloads/Launchkey%20MK3%20User%20Guide%20v6%20-%20EN.pdf`,
      `${NOVATION_HELP}/360014619639-Launchkey-MK3-Components-Guide`,
    ],
  },
  {
    // The first and the MK2 send the same, and on Windows and Linux their
    // ports have the same names.
    name: 'Launchkey MK1/MK2',
    match: /\blaunchkey\b/iv,
    skip: LAUNCHKEY_DAW,
    controls: [
      { kind: 'knob', controllers: row(21, 8) },
      { kind: 'fader', controllers: [...row(41, 8), 7] },
      { kind: 'button', controllers: row(51, 9) },
      {
        kind: 'button',
        controllers: {
          // The guide has these two the other way round. Ableton's and
          // Bitwig's scripts for the keyboard agree on this.
          'track left': 102,
          'track right': 103,
          'scene top': 104,
          'scene bottom': 105,
          rewind: 112,
          forward: 113,
          stop: 114,
          play: 115,
          loop: 116,
          record: 117,
        },
      },
      MOD_WHEEL,
    ],
    sources: [
      `${NOVATION}/s3fs-public/novation/downloads/25528/launchkey-user-guide.pdf`,
      `${NOVATION_HELP}/207561095-Launchkey-MK1-MIDI-CC-Messages`,
      'https://fael-downloads-prod.focusrite.com/customer/dev/s3fs-public/novation/downloads/10535/launchkey-mk2-programmers-reference-guide.pdf',
      'https://fael-downloads-prod.focusrite.com/customer/dev/s3fs-public/novation/downloads/10577/launchkey-mk2-ug-en_0.pdf',
    ],
  },
  {
    name: 'Launchpad X/Mini MK3',
    match: /\blaunchpad (?:x|mini mk3)\b|\b(?:lpx|lpminimk3)\b/iv,
    // Here the DAW's port is the first, so on Windows it is the other one
    // that is called MIDIIN2.
    skip: /\bdaw\b|^(?:\d+- ?)?(?:lpx|lpminimk3) midi$| \d+:0$/iv,
    pads: 'all',
    controls: [],
    sources: [
      'https://fael-downloads-prod.focusrite.com/customer/test/s3fs-public/downloads/Launchpad%20X%20-%20Programmers%20Reference%20Manual.pdf',
      `${NOVATION}/s3fs-public/downloads/Launchpad%20Mini%20-%20Programmers%20Reference%20Manual.pdf`,
    ],
  },
  {
    name: 'Launchpad',
    match: /\blaunchpad\b|\blppromk3\b/iv,
    skip: /\bdaw\b/iv,
    pads: 'all',
    controls: [],
    // Every model is a grid of pads, whatever channel it is set to.
    sources: [],
  },
  {
    name: 'MPK mini Plus',
    match: /\bmpk mini plus\b(?! ii)/iv,
    controls: [
      { kind: 'knob', controllers: row(70, 8) },
      {
        kind: 'button',
        controllers: {
          rewind: 115,
          forward: 116,
          stop: 117,
          play: 118,
          record: 119,
        },
      },
      MOD_WHEEL,
    ],
    sources: [
      'https://github.com/bitwig/bitwig-extensions/tree/main/src/main/java/com/bitwig/extensions/controllers/akai/mpkminiplus',
    ],
  },
  {
    name: 'MPK mini MK3',
    match: /\bmpk mini 3\b/iv,
    controls: [{ kind: 'knob', controllers: row(70, 8) }, MOD_WHEEL],
    sources: [
      'https://support.spectrasonics.net/manual/Omnisphere3HW/3/en/topic/setting-up-the-mpk-mini-mk3',
      'https://github.com/bitwig/bitwig-extensions/tree/main/src/main/java/com/bitwig/extensions/controllers/akai/mpk_mini_mk3',
    ],
  },
  {
    name: 'MPD218',
    match: /\bmpd218\b/iv,
    pads: 'all',
    controls: [
      // Six knobs in three banks.
      { kind: 'knob', controllers: [3, 9, ...row(12, 16)] },
    ],
    sources: ['https://cdn.inmusicbrands.com/akai/MPD218-FactoryPresets.zip'],
  },
  {
    name: 'MPD',
    match: /\bmpd ?\d\d/iv,
    pads: 'all',
    controls: [],
    // Every model is pads. The knobs differ, and weren't looked up.
    sources: [],
  },
  {
    // Its pads send on channel 1.
    name: 'LPD8',
    match: /\blpd8\b(?! mk2)/iv,
    pads: 'all',
    controls: [{ kind: 'knob', controllers: row(1, 8) }],
    sources: [
      'https://github.com/gluon/AbletonLive12_MIDIRemoteScripts/tree/main/LPD8',
    ],
  },
  {
    name: 'MiniLab 3',
    match: /\bminilab ?3\b/iv,
    skip: /\bdin ?thru\b|\bmcu\b|\bhui\b|\balv\b/iv,
    controls: [
      { kind: 'knob', controllers: [74, 71, 76, 77, 93, 18, 19, 16] },
      { kind: 'fader', controllers: [82, 83, 85, 17] },
      {
        kind: 'button',
        controllers: { loop: 105, stop: 106, play: 107, record: 108, tap: 109 },
      },
      MOD_WHEEL,
    ],
    sources: [
      'https://support.arturia.com/hc/en-us/articles/6189475866396-MiniLab-3-General-Questions',
      'https://dl.arturia.net/products/minilab-3/manual/minilab-3_Manual_1_0_5_EN.pdf',
    ],
  },
  {
    // The KeyStep Pro has a drum track, so it follows the usual rule.
    name: 'KeyStep',
    match: /\bkeystep\b(?! pro)/iv,
    pads: [],
    controls: [
      // The 37's four knobs in four banks.
      {
        kind: 'knob',
        controllers: [
          74, 71, 76, 77, 73, 75, 79, 72, 18, 19, 16, 17, 80, 81, 82, 83,
        ],
      },
      MOD_WHEEL,
    ],
    sources: [
      'https://dl.arturia.net/products/keystep-37/manual/keystep-37_Manual_1_1_EN.pdf',
    ],
  },
]

/**
Any other device: notes on channel 10 are pads, the rest keys, and only the
modulation wheel is known.
*/
const UNKNOWN: Pick<MidiProfile, 'pads' | 'controls'> = {
  controls: [MOD_WHEEL],
}

/**
The profile of the device a port belongs to, by the port's name. Undefined
for one that isn't known.
*/
export const midiProfile = (port: string): MidiProfile | undefined =>
  MIDI_PROFILES.find(({ match }) => match.test(port))

/**
What played a note, from its channel, 0 to 15.
*/
export const midiSource = (
  profile: MidiProfile | undefined,
  channel: number
): MidiSource => {
  const { pads = DRUM_CHANNELS } = profile ?? UNKNOWN
  return pads === 'all' || pads.includes(channel) ? 'pads' : 'keys'
}

/**
Which knob, fader, button or wheel sends a controller number on a channel, 0
to 15. Undefined where it isn't known.
*/
export const midiControl = (
  profile: MidiProfile | undefined,
  channel: number,
  controller: number
): MidiControl | undefined => {
  for (const group of (profile ?? UNKNOWN).controls) {
    if (group.channel !== undefined && group.channel !== channel) {
      continue
    }

    const { kind, controllers } = group
    if (isRow(controllers)) {
      const index = controllers.indexOf(controller)
      if (index !== -1) {
        return { kind, number: index + 1 }
      }

      continue
    }

    const named = Object.entries(controllers).find(
      ([, number]) => number === controller
    )
    if (named) {
      return { kind, name: named[0] }
    }
  }

  return undefined
}

const isRow = (
  controllers: MidiControlGroup['controllers']
): controllers is readonly number[] => Array.isArray(controllers)

/**
How other makers name the ports that talk to a DAW or pass MIDI through.
*/
const OTHER_PORT =
  /\b(?:daw|mcu|hui|mackie|incontrol|alv|din ?thru|plugin|software control)\b/iv

/**
Whether a port isn't for playing. One of a device that isn't known counts
only when the device has another port to play from, among `ports`: a port
called "My DAW" on its own may well play. So may any bus of a Mac's IAC
driver, which the user names.
*/
export const isMidiSidePort = (
  port: string,
  ports: readonly string[] = []
): boolean => {
  const profile = midiProfile(port)
  if (profile) {
    return profile.skip?.test(port) ?? false
  }

  if (/^iac driver\b/iv.test(port)) {
    return false
  }

  const at = port.search(OTHER_PORT)
  const device = port.slice(0, Math.max(at, 0)).trim().toLowerCase()
  return (
    device.length > 2 &&
    ports.some(
      (other) =>
        other.toLowerCase().startsWith(device) && !OTHER_PORT.test(other)
    )
  )
}
