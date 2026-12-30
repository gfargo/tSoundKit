import type { MidiLightsProfile } from './midi-lights.js'

/**
What common MIDI controllers send, so an app can tell a keyboard's keys from
its pads and say which knob was turned. Each is matched by the name of its
port and describes the device as it starts up, with its factory settings, or in
the mode its profile names: nothing here needs a DAW. Nothing is sent to it
either, unless its profile has `lights` and the app shows something on it (see
`midi-lights.ts`).

Each profile lists the documents it was read from; one that only says every
note comes from a pad, as its maker sells it as a pad grid, has none. Only a
Launchkey MK3 49 has been checked, on a Mac: its port names, keys, pads, knobs,
faders and wheels, and its buttons, are as given here. The buttons under its
faders sent nothing, and capture, stop solo mute and the two for a device
weren't tried: those are as the guide has them. The other devices haven't been checked. Many controllers keep presets, and one that was
changed sends something else. The fixtures in `test/midi-profiles.test.ts` say where each value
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
  /**
  For buttons that say they were pressed and not that they were let go of: each
  press is handed on as both, or it would count as held.
  */
  readonly pressOnly?: true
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
  Matches the port its buttons are on, for one that has them on another than
  the one to play from. Nothing but the buttons in `controls` is taken from it.
  */
  readonly buttonPort?: RegExp
  /**
  Its Play and Stop send MIDI's own start and stop messages, which have no
  channel or number. They count as the `play` and `stop` in `controls`.
  */
  readonly startStop?: true
  /**
  How to reach its screen and the lights of its pads, for one whose second
  port, which `skip` matches, gives them to a program.
  */
  readonly lights?: MidiLightsProfile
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

/**
The same port, to send to.
*/
const LAUNCHKEY_DAW_OUTPUT = /\bdaw\b|\bmidi ?out2\b|\(port 2\)| \d+:1$/iv

/**
The second port of other makers' controllers, by what the system calls it.
*/
const SECOND_PORT = /\bmidi ?in ?2\b|\bport ?2\b| \d+:1$/iv

/**
The Launchkey MK4's Play and Stop. The numbers are those of its DAW mode: on
the port to play from it sends MIDI's start and stop messages instead.
*/
const LAUNCHKEY_MK4_START_STOP: MidiControlGroup = {
  kind: 'button',
  channel: LAUNCHKEY_BUTTON_CHANNEL,
  controllers: { play: 115, stop: 116 },
  pressOnly: true,
}

const NOVATION = 'https://fael-downloads-prod.focusrite.com/customer/prod'
const INMUSIC = 'https://cdn.inmusicbrands.com'
const ARTURIA = 'https://dl.arturia.net/products'
const ARTURIA_HELP = 'https://support.arturia.com/hc/en-us/articles'
const KORG = 'https://cdn.korg.com/us/support/download/files'
const NI = 'https://docs.native-instruments.com/pdf-guides'
const NOVATION_HELP = 'https://support.novationmusic.com/hc/en-gb/articles'

const LAUNCHKEY_MK4_SOURCES = [
  `${NOVATION}/downloads/launchkey_mk4_programmer_s_reference_guide_v2_en.pdf`,
  `${NOVATION}/downloads/launchkey_mk4_49_user_guide_v3_en.pdf`,
  'https://userguides.novationmusic.com/hc/en-gb/articles/23754923378066',
  `${NOVATION_HELP}/20229018847506-Launchkey-MK4-Components-Guide`,
  `${NOVATION_HELP}/20499018257554-Launchkey-MK4-FL-Studio-Setup`,
]

/**
What the nine knobs and nine faders of Arturia's bigger keyboards send in a
user program that wasn't changed.
*/
const KEYLAB_KNOBS: readonly number[] = [74, 71, 76, 77, 93, 18, 19, 16, 17]
const KEYLAB_FADERS: readonly number[] = [73, 75, 79, 72, 80, 81, 82, 83, 85]

export const MIDI_PROFILES: readonly MidiProfile[] = [
  {
    name: 'Launchkey Mini MK4',
    match: /launchkey (?:mini\b.+\bmk4|mk4 mini)\b/iv,
    skip: LAUNCHKEY_DAW,
    startStop: true,
    controls: [
      // Stop is Shift and Play.
      LAUNCHKEY_MK4_START_STOP,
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
    // Its screen and pad colors need its DAW mode, as the MK3's do. The guide
    // doesn't say whether every app that shares the keyboard hears of that
    // mode, and one that didn't would lose the pads, so it has no `lights`.
    startStop: true,
    controls: [
      LAUNCHKEY_MK4_START_STOP,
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
          // As the guide's figure has them, and as a real one sends them.
          // Bitwig's script has these two the other way round.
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
      // From the custom mode Novation's Components starts with. They sent
      // nothing on a real one as it was switched on, and no document says
      // which mode they need: likely a fader custom mode picked with Shift.
      { kind: 'button', controllers: row(11, 9) },
      MOD_WHEEL,
    ],
    lights: {
      output: LAUNCHKEY_DAW_OUTPUT,
      // From the guide's figure of the drum mode, the lower row first.
      pads: row(36, 16),
    },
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
    // The Mini's guide doesn't give its pads' channel. The faders, of the 49
    // and 61, are from the custom mode Components starts with.
    name: 'FLkey',
    match: /\bflkey\b/iv,
    skip: LAUNCHKEY_DAW,
    controls: [
      { kind: 'knob', controllers: row(21, 8) },
      { kind: 'fader', controllers: row(71, 9) },
      MOD_WHEEL,
    ],
    sources: [
      `${NOVATION}/downloads/FLkey%2037%20User%20Guide%20v4%20English%20-%20EN.pdf`,
      `${NOVATION}/downloads/flkey_49_61_user_guide-pdf-en.pdf`,
      `${NOVATION}/downloads/FLkey%20Mini%20User%20Guide%20v4%20English%20-%20EN_1.pdf`,
      `${NOVATION_HELP}/6741279709714`,
    ],
  },
  {
    // As its first user template has it. Its buttons send notes, which aren't
    // for playing a tune, so they count as pads.
    name: 'Launch Control XL',
    match: /\blaunch control xl\b(?! 3)/iv,
    pads: 'all',
    controls: [
      {
        kind: 'knob',
        controllers: [...row(13, 8), ...row(29, 8), ...row(49, 8)],
      },
      { kind: 'fader', controllers: row(77, 8) },
      {
        kind: 'button',
        controllers: {
          up: 104,
          down: 105,
          'track left': 106,
          'track right': 107,
        },
      },
    ],
    sources: [
      `${NOVATION}/downloads/launch_control_xl_programmer_s_reference_guide.pdf`,
      `${NOVATION_HELP}/4411807214226-Launch-Control-XL-MK-1-and-2-Components-guide`,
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
    // The Pro MK3's port for a DAW is its third.
    skip: /\bdaw\b|\bmidiin3\b/iv,
    pads: 'all',
    controls: [],
    // Every model is a grid of pads, whatever channel it is set to.
    sources: [
      `${NOVATION}/s3fs-public/downloads/LPP3_prog_ref_guide_200415.pdf`,
    ],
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
    // The knobs are the same in all eight presets of Akai's editor.
    sources: [
      `${INMUSIC}/akai/MACEDITORS/AkaiProfessionalMPKminiPlusEditorOSX%201.0.7.dmg`,
      `${INMUSIC}/akai/attachments/MPK%20mini%20Plus%20FL%20Studio%20Beta%20Script.zip`,
      'https://github.com/bitwig/bitwig-extensions/tree/main/src/main/java/com/bitwig/extensions/controllers/akai/mpkminiplus',
    ],
  },
  {
    // Akai's guides give the ports and what each part is for, and only one of
    // the numbers. The rest is from Ableton's and Bitwig's scripts and from
    // three projects that listened to the keyboard or read its firmware. They
    // agree on the numbers. Whether a button says it was let go of they don't:
    // it said nothing when listened to.
    name: 'MPK mini IV',
    match: /\bmpk mini iv\b/iv,
    skip: /\bdaw\b|\bplugin\b|\bsoftware\b|\bdin\b|\bmidiin\d\b| \d+:[1-4]$/iv,
    buttonPort: /\bdaw\b|\bmidiin2\b| \d+:1$/iv,
    controls: [
      // On the port to play from, in its plug-in and user presets. In its DAW
      // preset they are on the DAW's port, where they say which way they turn
      // and not where they are, so those aren't taken.
      { kind: 'knob', channel: 0, controllers: row(24, 8) },
      {
        kind: 'button',
        channel: 0,
        pressOnly: true,
        controllers: {
          undo: 73,
          loop: 74,
          // Play and Stop are one button here.
          play: 76,
          record: 77,
          overdub: 78,
          // Printed - and +, with < Bank > above. Nothing on it is for
          // tracks, so what these two do here is our choice.
          'track left': 80,
          'track right': 81,
          tap: 82,
        },
      },
      MOD_WHEEL,
    ],
    sources: [
      `${INMUSIC}/akai/mpk-mini-4/guides/MPK%20mini%20IV%20-%20User%20Guide%20-%20v1.4.pdf`,
      'https://github.com/gluon/AbletonLive12_MIDIRemoteScripts/tree/main/MPK_mini_IV',
      'https://github.com/bitwig/bitwig-extensions/tree/main/src/main/java/com/bitwig/extensions/controllers/akai/mpkmk4',
      'https://github.com/bxshi/melodee-mpk-mini-4/blob/HEAD/docs/PROTOCOL.md',
      'https://github.com/giusmarci/open-mpk4/blob/HEAD/docs/hardware/hardware-map.md',
      'https://github.com/jamesccupps/mpk-mini-iv-tools/blob/HEAD/PROTOCOL.md',
    ],
  },
  {
    // The port for Live. Its knobs say which way they turn, not where they
    // are, so they aren't named.
    name: 'APC Key 25 mk2 control port',
    match: /\bapc key 25 mk2 control\b|\bmidiin2 \(apc key 25 mk2\b/iv,
    skip: /./v,
    pads: 'all',
    controls: [],
    sources: [
      `${INMUSIC}/akai/attachments/APC%20Key%2025%20mk2%20-%20Communication%20Protocol%20-%20v1.1.pdf`,
    ],
  },
  {
    // Only its keys are on this port.
    name: 'APC Key 25 mk2',
    match: /\bapc key 25 mk2\b/iv,
    skip: SECOND_PORT,
    pads: [],
    controls: [],
    sources: [
      `${INMUSIC}/akai/attachments/APC%20Key%2025%20mk2%20-%20Communication%20Protocol%20-%20v1.1.pdf`,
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
    // Every model is pads. What the knobs send differs by model, and on the
    // MPD226 by preset.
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
    // Two of its programs, which share no number: a user program as it comes,
    // and the DAW program, picked with Prog on the keyboard. Only the second
    // is known to send the buttons. Its pads are on channel 11 there.
    name: 'KeyLab Essential mk3',
    match: /\b(?:keylab|kl) essential\b.+\bmk3\b/iv,
    skip: /\bdaw\b|\bmidi ?in2\b|\bdin ?thru\b|\bmcu\b|\bhui\b|\balv\b/iv,
    pads: [9, 10],
    controls: [
      { kind: 'knob', controllers: KEYLAB_KNOBS },
      { kind: 'fader', controllers: KEYLAB_FADERS },
      { kind: 'knob', channel: 0, controllers: row(96, 9) },
      { kind: 'fader', channel: 0, controllers: row(105, 9) },
      {
        kind: 'button',
        channel: 0,
        controllers: {
          stop: 20,
          play: 21,
          record: 22,
          tap: 23,
          loop: 24,
          rewind: 25,
          forward: 26,
          metronome: 27,
          save: 40,
          quantise: 41,
          undo: 42,
          redo: 43,
        },
      },
      MOD_WHEEL,
    ],
    sources: [
      `${ARTURIA}/keylab-essential-49-mk3/manual/keylab-essential-mk3_Manual_1_1_6_EN.pdf`,
      'https://support.spectrasonics.net/manual/Omnisphere3HW/3/en/topic/setting-up-the-keylab-essential-88-mk3',
      'https://github.com/kalexis1994/rfcontroller-arturia-keylab-essential-mk3/blob/HEAD/controller/MIDI-MAP.md',
      'https://github.com/bitwig/bitwig-extensions/tree/main/src/main/java/com/bitwig/extensions/controllers/arturia/keylab/essentialMk3',
    ],
  },
  {
    // The documents don't give its knobs and faders.
    name: 'KeyLab Essential',
    match: /\bkeylab essential\b|\bkl essential\b/iv,
    skip: /\bdaw\b|\bmidi ?in2\b|\bdin ?thru\b|\bmcu\b|\bhui\b|\balv\b/iv,
    controls: [MOD_WHEEL],
    sources: [
      `${ARTURIA}/keylab-essential-49/manual/keylab-essential_Manual_1_0_0_EN.pdf`,
      `${ARTURIA_HELP}/4405741101458-KeyLab-Essential-General-Questions`,
    ],
  },
  {
    // As its user programs come. Its buttons are for a DAW in every program
    // and on the DAW's port, and the manual doesn't give what they send.
    name: 'KeyLab mk3',
    match: /\bkeylab \d\d mk3\b/iv,
    skip: /\bdaw\b|\bmidi ?in2\b| \d+:1$/iv,
    controls: [
      { kind: 'knob', controllers: KEYLAB_KNOBS },
      { kind: 'fader', controllers: KEYLAB_FADERS },
      MOD_WHEEL,
    ],
    sources: [
      `${ARTURIA}/keylab-49-mk3/manual/keylab-mk3_Manual_1_0_2_EN.pdf`,
      `${ARTURIA_HELP}/15604245986460-KeyLab-mk3-General-Questions`,
    ],
  },
  {
    // Its manual doesn't give the pads' channel, nor the knobs and faders.
    name: 'KeyLab mkII',
    match: /\bkeylab mkii\b/iv,
    skip: /\bdaw\b|\bmidiin2\b/iv,
    controls: [MOD_WHEEL],
    sources: [
      `${ARTURIA}/keylab-49-mkII/manual/keylab-mkii_Manual_2_2_0_EN.pdf`,
      `${ARTURIA_HELP}/4405748362002-KeyLab-MkII-Tips-Tricks`,
    ],
  },
  {
    // Its pads send on channel 1.
    name: 'BeatStep',
    match: /\bbeatstep\b(?! pro)/iv,
    pads: 'all',
    controls: [
      {
        kind: 'knob',
        controllers: [
          7, 74, 71, 76, 77, 93, 73, 75, 114, 18, 19, 16, 17, 91, 79, 72,
        ],
      },
    ],
    sources: [`${ARTURIA}/beatstep/manual/BeatStep_Manual_1_0_1_EN.pdf`],
  },
  {
    // Its knobs send these once its MIDI CC button is lit, in four banks. A
    // picture in the manual has 79 where its text has 97.
    name: 'KeyStep 37 mk2',
    match: /\bkeystep 37 mk ?(?:2|ii)\b/iv,
    pads: [],
    controls: [
      {
        kind: 'knob',
        controllers: [
          16, 17, 18, 19, 74, 71, 76, 77, 73, 75, 97, 72, 80, 81, 82, 83,
        ],
      },
      MOD_WHEEL,
    ],
    sources: [
      `${ARTURIA}/keystep-37-mk2/manual/keystep-37-mk2_Manual_1_1_0_EN.pdf`,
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
  {
    // What the pads, knobs and faders send depends on the preset, and the
    // guide doesn't say which it starts with.
    name: 'Oxygen Pro',
    match: /\boxygen pro\b/iv,
    skip: /\bmackie\b|\bhui\b|\beditor\b|\bmidiin[34]\b/iv,
    controls: [MOD_WHEEL],
    sources: [
      `${INMUSIC}/m-audio/maudio_documentation/Oxygen%20Pro%20Series%20-%20User%20Guide%20-v1.1.pdf`,
    ],
  },
  {
    // As above. The ports are those of the fifth series.
    name: 'Oxygen',
    match: /\boxygen \d\d\b/iv,
    skip: /\bmackie\b|\bhui\b|\beditor\b|\bmidiin[23]\b/iv,
    controls: [MOD_WHEEL],
    sources: [
      `${INMUSIC}/m-audio/maudio_documentation/Oxygen%20Series%20MKV%20-%20User%20Guide%20-%20v1.2.pdf`,
    ],
  },
  {
    // It has no pads. The second port is for its transport buttons.
    name: 'Keystation MK3',
    match: /\bkeystation\b.+\bmk3\b/iv,
    skip: SECOND_PORT,
    pads: [],
    controls: [MOD_WHEEL],
    sources: [
      `${INMUSIC}/m-audio/maudio_documentation/Keystation%2049%20MK3%20-%20User%20Guide%20-%20v1.6.pdf`,
    ],
  },
  {
    // The second port is for its editor.
    name: 'Alesis V49 MKII',
    match: /\bv49 mkii\b/iv,
    skip: /\beditor\b|\bmidiin2\b/iv,
    controls: [MOD_WHEEL],
    sources: [
      'https://www.alesis.com/rscdn/2071/documents/V49%20MKII%20-%20User%20Guide%20-%20v1.3.pdf',
    ],
  },
  {
    // The LX+ sends its pads on the keys' channel, so they count as keys, and
    // its knobs and faders depend on the preset. The GX has no pads.
    name: 'Nektar Impact',
    match: /\bimpact (?:lx|gx)/iv,
    skip: /\bmidi ?(?:in)?2\b|\bport ?2\b| \d+:1$/iv,
    controls: [MOD_WHEEL],
    sources: [
      'https://img.audiomania.ru/data/nektar_se61.pdf',
      'https://m.media-amazon.com/images/I/81QF6BkOvNL.pdf',
      'https://hookup.co.jp/assets/upload/support/attachments/2017/07/6274/Nektar-DAW-Integration-for-Impact-GX49-and-61_JP.pdf',
    ],
  },
  {
    // In its MIDI mode, with the template it comes with. It has no pads. Its
    // transport buttons speak to NI's software and to a DAW, and no document
    // gives a MIDI number for them. The names of the third port and of the
    // extra one that MIDI 2.0 adds are from NI's forum.
    name: 'Kontrol S MK3',
    match: /\bkontrol s\d\d mk3\b/iv,
    skip: /\bdaw\b|\bmidi ?in[23]\b|\bext\b|\(midi\)|\bmidi 2\.0\b| #\d$| \d+:[1-9]$/iv,
    pads: [],
    controls: [
      // The second eight are on its second page.
      { kind: 'knob', controllers: row(14, 16) },
      { kind: 'button', controllers: row(112, 8) },
      MOD_WHEEL,
    ],
    sources: [
      'https://docs.native-instruments.com/online-guides/kontrol-s-mk3-manual/en/midi-mode',
      `${NI}/komplete_kontrol/Kontrol_S_Series_MK3_Manual_English_270924.pdf`,
      'https://downloads.bitwig.com/extensions/Kontrol_S-Series_Mk3.pdf',
      'https://community.native-instruments.com/discussion/50372',
      'https://community.native-instruments.com/discussion/49554',
    ],
  },
  {
    // In its MIDI mode, with the template it comes with. None has pads. The
    // buttons are the S series'.
    name: 'Komplete Kontrol',
    match: /\bkomplete ?kontrol/iv,
    skip: /\bdaw\b/iv,
    pads: [],
    controls: [
      { kind: 'knob', controllers: row(14, 8) },
      { kind: 'button', controllers: row(112, 8) },
      MOD_WHEEL,
    ],
    sources: [
      `${NI}/komplete_kontrol/KOMPLETE_KONTROL_A-Series_Manual_English_04_2022.pdf`,
      `${NI}/komplete_kontrol/KOMPLETE_KONTROL_M32_Manual_English_28_10_2021.pdf`,
      `${NI}/komplete_kontrol/KOMPLETE_KONTROL_S-Series_MK2_Manual_English_04_2022.pdf`,
    ],
  },
  {
    // It has no pads.
    name: 'Roland A-49',
    match: /\ba-series keyboard\b|\ba-49\b/iv,
    pads: [],
    controls: [{ kind: 'knob', controllers: [74, 71] }, MOD_WHEEL],
    sources: ['https://static.roland.com/assets/media/pdf/A-49_eng10_W.pdf'],
  },
  {
    // Its USB port sends MIDI only once it is set to.
    name: 'Roland SPD-SX',
    match: /\bspd-sx\b/iv,
    pads: 'all',
    controls: [],
    sources: [
      'https://support.roland.com/hc/en-us/articles/209535646',
      'https://support.roland.com/hc/en-us/articles/201962799',
    ],
  },
  {
    // All of it is pads. Their notes depend on the scene.
    name: 'nanoPAD',
    match: /\bnanopad/iv,
    pads: 'all',
    controls: [],
    sources: [`${KORG}/221c8c97134f35a1e1407711f2f4ff2e.pdf`],
  },
  {
    // Neither has pads, unlike the nanoKEY Studio.
    name: 'nanoKEY2/microKEY',
    match: /\bnanokey2\b|\bmicrokey/iv,
    pads: [],
    controls: [MOD_WHEEL],
    sources: [
      `${KORG}/c1f942dee757c6f016ad96c675b9381f.pdf`,
      `${KORG}/13977b92122a7c9315999de40ddaa7ca.pdf`,
      `${KORG}/b1bcd53da366f5a7549c5ba0f7221c7c.pdf`,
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
    const control = controlIn(group, channel, controller)
    if (control) {
      return control
    }
  }

  return undefined
}

/**
Whether what sends this controller number only says that it was pressed.
*/
export const isPressOnly = (
  profile: MidiProfile | undefined,
  channel: number,
  controller: number
): boolean =>
  profile?.controls.find((group) => controlIn(group, channel, controller))
    ?.pressOnly ?? false

const START = 0xfa
const STOP = 0xfc

/**
MIDI's start or stop message as the press of the button that sent it, on a
device whose profile says so. Any other message as it is.
*/
export const readStartStop = (
  profile: MidiProfile | undefined,
  bytes: ArrayLike<number>
): ArrayLike<number> => {
  const status = bytes[0]
  if (
    bytes.length !== 1 ||
    profile?.startStop === undefined ||
    (status !== START && status !== STOP)
  ) {
    return bytes
  }

  const name = status === START ? 'play' : 'stop'
  for (const { kind, channel = 0, controllers } of profile.controls) {
    const number =
      kind === 'button' && !isRow(controllers) ? controllers[name] : undefined
    if (number !== undefined) {
      return [0xb0 + channel, number, 127]
    }
  }

  return bytes
}

const controlIn = (
  { kind, channel: only, controllers }: MidiControlGroup,
  channel: number,
  controller: number
): MidiControl | undefined => {
  if (only !== undefined && only !== channel) {
    return undefined
  }

  if (isRow(controllers)) {
    const index = controllers.indexOf(controller)
    return index === -1 ? undefined : { kind, number: index + 1 }
  }

  const named = Object.entries(controllers).find(
    ([, number]) => number === controller
  )
  return named && { kind, name: named[0] }
}

const isRow = (
  controllers: MidiControlGroup['controllers']
): controllers is readonly number[] => Array.isArray(controllers)

/**
How other makers name the ports that talk to a DAW or pass MIDI through.
*/
const OTHER_PORT =
  /\b(?:daw|mcu|hui|mackie|incontrol|alv|din ?thru|plugin|software control|editor)\b/iv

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
