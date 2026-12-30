import test from 'ava'
import { MIDI_PROFILES, midiProfile, wantedMidiPorts } from '../midi-input.js'
import { isMidiSidePort, midiControl, midiSource } from '../midi-profiles.js'

/**
A device as documents describe it. Only what `source` or `keysSource` says was
seen on a device was.
Channels count from 1 here, as they do in the documents.
*/
type Fixture = {
  readonly profile: string
  /**
  What each system calls its ports: those to play from, and the rest.
  */
  readonly ports: ReadonlyArray<{
    readonly play: readonly string[]
    readonly side?: readonly string[]
    readonly source: string
  }>
  readonly keys?: readonly number[]
  readonly keysSource?: string
  readonly pads: readonly number[]
  readonly padsSource: string
  /**
  `channel controller: what it is`.
  */
  readonly controls: Readonly<Record<string, string>>
  readonly controlsSource: string
}

const BITWIG = 'the names Bitwig looks for, github.com/bitwig/bitwig-extensions'

const FIXTURES: readonly Fixture[] = [
  {
    profile: 'Launchkey MK1/MK2',
    ports: [
      {
        play: ['Launchkey MK2 49 Launchkey MIDI'],
        side: ['Launchkey MK2 49 Launchkey InControl'],
        source: `macOS: ${BITWIG}`,
      },
      {
        play: ['Launchkey MIDI'],
        side: ['MIDIIN2 (Launchkey MIDI)'],
        source: `Windows: ${BITWIG}`,
      },
      {
        play: ['Launchkey MK2 49:Launchkey MK2 49 Launchkey MIDI 20:0'],
        side: ['Launchkey MK2 49:Launchkey MK2 49 Launchkey InContro 20:1'],
        source: 'Linux: how ALSA builds names; not confirmed on the device',
      },
    ],
    keys: [1],
    pads: [10],
    padsSource:
      "Launchkey user guide (2013) and Launchkey MK2 user guide: the pads' default channel is 10",
    controls: {
      '1 1': 'wheel mod',
      '1 21': 'knob 1',
      '1 28': 'knob 8',
      '1 41': 'fader 1',
      '1 48': 'fader 8',
      '1 7': 'fader 9',
      '1 51': 'button 1',
      '1 59': 'button 9',
      '1 102': 'button track left',
      '1 104': 'button scene top',
      '1 115': 'button play',
      '1 117': 'button record',
    },
    controlsSource:
      "Launchkey MK2 programmer's reference guide 1.01; for the MK1, Novation's article 207561095 (knobs, faders, 104 and 105) and Ableton's script (the rest). The track buttons follow the scripts, which contradict the guide",
  },
  {
    profile: 'Launchkey MK3',
    ports: [
      {
        play: ['Launchkey MK3 49 LKMK3 MIDI Out'],
        side: ['Launchkey MK3 49 LKMK3 DAW Out'],
        source:
          "macOS: Launchkey MK3 programmer's reference guide v1, and seen on a Launchkey MK3 49 (2026-12-28)",
      },
      {
        play: ['LKMK3 MIDI'],
        side: ['MIDIIN2 (LKMK3 MIDI)'],
        source: "Windows: Launchkey MK3 programmer's reference guide v1",
      },
      {
        play: ['Launchkey MK3 49:Launchkey MK3 49 LKMK3 MIDI Out 24:0'],
        side: ['Launchkey MK3 49:Launchkey MK3 49 LKMK3 DAW Out 24:1'],
        source: 'Linux: how ALSA builds names; not confirmed on the device',
      },
    ],
    // Channel 2 is the chords its pads play.
    keys: [1, 2],
    keysSource:
      'user guide v6; channel 1 seen on a Launchkey MK3 49 (2026-12-28)',
    pads: [10],
    padsSource:
      'Launchkey MK3 user guide v6: drums on channel 10, chords on channel 2; channel 10 seen on a Launchkey MK3 49 (2026-12-28), notes 36 to 39 and 44 to 47 along the bottom, 40 to 43 and 48 to 51 along the top',
    controls: {
      '1 21': 'knob 1',
      '1 28': 'knob 8',
      '1 71': 'fader 1',
      '1 75': 'fader 5',
      '1 79': 'fader 9',
      '1 11': 'button 1',
      '1 19': 'button 9',
      '16 74': 'button capture',
      '16 75': 'button quantise',
      '16 102': 'button track left',
      '16 115': 'button play',
      '16 118': 'button loop',
    },
    controlsSource:
      "Launchkey MK3 programmer's reference guide v1, p. 5 (channel 16), and the factory custom modes in Novation's Components guide, article 360014619639; the knobs, faders, play, stop, record, loop and mod wheel seen on a Launchkey MK3 49 (2026-12-28), the other buttons not",
  },
  {
    profile: 'Launchkey MK4',
    ports: [
      {
        play: ['Launchkey MK4 49 MIDI Out'],
        side: ['Launchkey MK4 49 DAW Out'],
        source: "macOS: Launchkey MK4 programmer's reference guide v2",
      },
      {
        play: ['Launchkey 49 MIDI Out'],
        side: ['Launchkey 49 DAW Out'],
        source: 'macOS: as the Launchkey MK4 49 user guide v3 writes them',
      },
      {
        play: ['Launchkey MK4 49 MIDI'],
        side: [
          'MIDIIN2 (Launchkey MK4 49 MIDI)',
          'MIDIIN2 (Launchkey MK4 49 MIDI',
        ],
        source: `Windows: ${BITWIG}; Windows cuts names at 31 characters`,
      },
      {
        play: ['Launchkey MK4 49:Launchkey MK4 49 Launchkey MK4 49 MI 24:0'],
        side: ['Launchkey MK4 49:Launchkey MK4 49 Launchkey MK4 49 DA 24:1'],
        source: 'Linux: how ALSA builds names; not confirmed on the device',
      },
    ],
    // Part A, part B and the chords.
    keys: [1, 2, 3],
    pads: [10],
    padsSource:
      'Launchkey MK4 49 user guide v3: parts on 1 and 2, chords on 3, drums on 10',
    controls: {
      '1 21': 'knob 1',
      '1 29': 'knob 9',
      '1 36': 'knob 16',
      '1 71': 'fader 1',
      '1 79': 'fader 9',
      '1 11': 'button 1',
      '16 74': 'button capture',
      '16 103': 'button track left',
      '16 115': 'button play',
      '16 116': 'button stop',
      '16 117': 'button record',
    },
    controlsSource:
      "Launchkey MK4 programmer's reference guide v2 (channel 16; Play and Stop have numbers only in its DAW mode) and the factory custom modes in Novation's Components guide, article 20229018847506",
  },
  {
    profile: 'Launchkey Mini',
    ports: [
      {
        play: ['Launchkey Mini LK Mini MIDI'],
        side: ['Launchkey Mini LK Mini InControl'],
        source: `macOS: ${BITWIG}`,
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'Launchkey Mini user guide',
    controls: {
      '1 21': 'knob 1',
      '1 28': 'knob 8',
      '1 104': 'button up',
      '1 106': 'button track left',
      '1 108': 'button scene top',
    },
    controlsSource: 'Launchkey Mini user guide',
  },
  {
    profile: 'Launchkey Mini MK3',
    ports: [
      {
        play: ['Launchkey Mini MK3 MIDI Port'],
        side: ['Launchkey Mini MK3 DAW Port'],
        source: `macOS: ${BITWIG}`,
      },
      {
        play: ['Launchkey Mini MK3 MIDI'],
        side: ['MIDIIN2 (Launchkey Mini MK3 MID'],
        source: `Windows: ${BITWIG}`,
      },
    ],
    keys: [1],
    pads: [10],
    padsSource:
      'taken from the other Launchkeys: its own documents were not seen to say',
    controls: { '1 21': 'knob 1', '1 28': 'knob 8' },
    controlsSource: 'Launchkey Mini MK3 user guide 1.1',
  },
  {
    profile: 'Launchkey Mini MK4',
    ports: [
      {
        play: ['Launchkey Mini MK4 25 MIDI Out'],
        side: ['Launchkey Mini MK4 25 DAW Out'],
        source: `macOS: ${BITWIG}`,
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: "Launchkey MK4 programmer's reference guide v2",
    controls: {
      '1 21': 'knob 1',
      '16 115': 'button play',
      '16 117': 'button record',
    },
    controlsSource: "Launchkey MK4 programmer's reference guide v2",
  },
  {
    profile: 'Launchpad X/Mini MK3',
    ports: [
      {
        play: ['Launchpad X LPX MIDI Out'],
        side: ['Launchpad X LPX DAW Out'],
        source: "macOS: Launchpad X programmer's reference manual",
      },
      {
        play: ['MIDIIN2 (LPX MIDI)'],
        side: ['LPX MIDI'],
        source: "Windows: Launchpad X programmer's reference manual",
      },
    ],
    pads: [1, 10],
    padsSource: 'the whole device is pads',
    controls: {},
    controlsSource: 'it has none',
  },
  {
    profile: 'Launchpad',
    ports: [{ play: ['Launchpad MK2'], source: 'its product name' }],
    pads: [1, 10],
    padsSource: 'the whole device is pads',
    controls: {},
    controlsSource: 'it has none',
  },
  {
    profile: 'MPK mini MK3',
    ports: [{ play: ['MPK mini 3'], source: BITWIG }],
    keys: [1],
    pads: [10],
    padsSource: "Spectrasonics' Omnisphere guide and Bitwig's script",
    controls: { '1 1': 'wheel mod', '1 70': 'knob 1', '1 77': 'knob 8' },
    controlsSource: "Spectrasonics' Omnisphere guide and Bitwig's script",
  },
  {
    profile: 'MPK mini Plus',
    ports: [{ play: ['MPK mini Plus'], source: BITWIG }],
    keys: [1],
    pads: [10],
    padsSource: "Bitwig's script",
    controls: {
      '1 70': 'knob 1',
      '1 77': 'knob 8',
      '1 118': 'button play',
      '1 119': 'button record',
    },
    controlsSource: "Bitwig's script",
  },
  {
    profile: 'MPD218',
    ports: [{ play: ['MPD218'], source: 'its product name' }],
    pads: [10],
    padsSource: "preset 1 in Akai's factory presets",
    controls: { '1 3': 'knob 1', '1 9': 'knob 2', '1 27': 'knob 18' },
    controlsSource: "preset 1 in Akai's factory presets",
  },
  {
    profile: 'MPD',
    ports: [{ play: ['MPD226'], source: 'its product name' }],
    pads: [1, 10],
    padsSource: 'the whole device is pads',
    controls: { '1 20': '' },
    controlsSource: 'not looked up',
  },
  {
    profile: 'LPD8',
    ports: [{ play: ['LPD8'], source: 'its product name' }],
    pads: [1],
    padsSource: "Ableton's script: notes 36 to 43 on channel 1",
    controls: { '1 1': 'knob 1', '1 8': 'knob 8' },
    controlsSource: "Ableton's script",
  },
  {
    profile: 'MiniLab 3',
    ports: [
      {
        play: ['Minilab3 MIDI'],
        side: ['Minilab3 DIN THRU', 'Minilab3 MCU/HUI', 'Minilab3 ALV'],
        source: "Arturia's MiniLab 3 general questions",
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'MiniLab 3 manual 1.0.5',
    controls: {
      '1 74': 'knob 1',
      '1 16': 'knob 8',
      '1 82': 'fader 1',
      '1 17': 'fader 4',
      '1 107': 'button play',
    },
    controlsSource: "MiniLab 3 manual 1.0.5 and Arturia's general questions",
  },
  {
    profile: 'KeyStep',
    ports: [{ play: ['Arturia KeyStep 37'], source: 'KeyStep 37 manual 1.1' }],
    // It has no pads, so channel 10 is its keys too.
    keys: [1, 10],
    pads: [],
    padsSource: 'KeyStep 37 manual 1.1',
    controls: { '1 74': 'knob 1', '1 73': 'knob 5', '1 83': 'knob 16' },
    controlsSource: 'KeyStep 37 manual 1.1',
  },
  {
    profile: 'FLkey',
    ports: [
      {
        play: ['FLkey 61 FLkey MIDI Out'],
        side: ['FLkey 61 FLkey DAW Out'],
        source: 'macOS: a picture in the FLkey 49/61 user guide, p. 11',
      },
      {
        play: ['FLkey Mini MIDI Out'],
        side: ['FLkey Mini DAW Out'],
        source: 'macOS: a picture in the FLkey Mini user guide v4, p. 10',
      },
      {
        play: ['FLkey MIDI'],
        side: ['MIDIIN2 (FLkey MIDI)'],
        source:
          "Windows: made up from the guides' MIDIIN2; not confirmed on the device",
      },
    ],
    keys: [1, 2],
    pads: [10],
    padsSource:
      "FLkey 37 user guide v4, p. 39: keys on 1, chords on 2, drums on 10. The Mini's guide says nothing of its own",
    controls: {
      '1 21': 'knob 1',
      '1 28': 'knob 8',
      '1 71': 'fader 1',
      '1 79': 'fader 9',
    },
    controlsSource:
      "Novation's Components guide, article 6741279709714; the faders are from a new custom mode",
  },
  {
    profile: 'Launch Control XL',
    ports: [
      {
        play: ['Launch Control XL'],
        source: "macOS and Windows: programmer's reference guide, p. 3",
      },
    ],
    pads: [1],
    padsSource:
      'its buttons send notes on channel 1: Components guide, article 4411807214226',
    controls: {
      '1 13': 'knob 1',
      '1 29': 'knob 9',
      '1 56': 'knob 24',
      '1 77': 'fader 1',
      '1 84': 'fader 8',
      '1 104': 'button up',
      '1 107': 'button track right',
    },
    controlsSource:
      'the default user template in the Components guide, article 4411807214226',
  },
  {
    profile: 'APC Key 25 mk2',
    ports: [
      { play: ['APC Key 25 mk2 Keys'], source: `macOS and Linux: ${BITWIG}` },
      { play: ['APC Key 25 mk2'], source: `Windows: ${BITWIG}` },
    ],
    keys: [1, 10],
    pads: [],
    padsSource:
      'communication protocol v1.1, p. 15: this port has only the keys and the pedal',
    controls: { '1 48': '' },
    controlsSource:
      'communication protocol v1.1, p. 15: the knobs are on the other port',
  },
  {
    profile: 'APC Key 25 mk2 control port',
    ports: [
      {
        play: [],
        side: ['APC Key 25 mk2 Control'],
        source: `macOS and Linux: ${BITWIG}`,
      },
      {
        play: [],
        side: ['MIDIIN2 (APC Key 25 mk2)'],
        source: `Windows: ${BITWIG}`,
      },
    ],
    pads: [1],
    padsSource:
      'communication protocol v1.1, p. 15: notes 0 to 39 on channel 1',
    controls: { '1 48': '' },
    controlsSource: 'communication protocol v1.1, p. 15: relative, so left out',
  },
  {
    profile: 'MPK mini IV',
    ports: [
      {
        play: ['MPK Mini IV MIDI Port'],
        side: [
          'MPK Mini IV DAW Port',
          'MPK Mini IV Plugin Port',
          'MPK Mini IV Software Control Port',
          'MPK Mini IV Din Port',
        ],
        source: 'macOS: user guide v1.4, p. 8',
      },
      {
        play: ['MPK mini IV'],
        side: ['MIDIIN2 (MPK mini IV)'],
        source: `Windows: ${BITWIG}`,
      },
      {
        play: ['MPK mini IV:MPK mini IV MPK mini IV MIDI Po 24:0'],
        side: [
          'MPK mini IV:MPK mini IV MPK mini IV DAW Por 24:1',
          'MPK mini IV:MPK mini IV MPK mini IV Plugin  24:2',
        ],
        source: `Linux: the first two from ${BITWIG}; not confirmed on the device`,
      },
    ],
    keys: [1],
    pads: [10],
    padsSource:
      "read off the keyboard: github.com/bxshi/melodee-mpk-mini-4 and github.com/jamesccupps/mpk-mini-iv-tools; Akai's guide doesn't give it",
    controls: {
      '1 1': 'wheel mod',
      '1 24': 'knob 1',
      '1 31': 'knob 8',
      '1 70': '',
      '1 73': 'button undo',
      '1 74': 'button loop',
      '1 76': 'button play stop',
      '1 77': 'button record',
      '1 80': 'button track left',
      '1 81': 'button track right',
    },
    controlsSource:
      "Ableton's and Bitwig's scripts, and the three projects in the profile's sources that listened to the keyboard or read its firmware",
  },
  {
    profile: 'KeyLab Essential mk3',
    ports: [
      {
        play: ['KL Essential 49 mk3 MIDI'],
        side: [
          'KL Essential 49 mk3 DINTHRU',
          'KL Essential 49 mk3 MCU/HUI',
          'KL Essential 49 mk3 ALV',
        ],
        source: 'manual 1.1.6, p. 39',
      },
      { play: ['KeyLab Essential 61 mk3 MIDI'], source: `macOS: ${BITWIG}` },
    ],
    keys: [1],
    // Channel 11 in its DAW program.
    pads: [10, 11],
    padsSource:
      "manual 1.1.6, p. 16; the DAW program's read off a 61: github.com/kalexis1994/rfcontroller-arturia-keylab-essential-mk3",
    controls: {
      '1 1': 'wheel mod',
      '1 74': 'knob 1',
      '1 17': 'knob 9',
      '1 73': 'fader 1',
      '1 85': 'fader 9',
      '1 30': '',
      '1 96': 'knob 1',
      '1 104': 'knob 9',
      '1 105': 'fader 1',
      '1 113': 'fader 9',
      '1 20': 'button stop',
      '1 21': 'button play',
      '1 22': 'button record',
      '1 24': 'button loop',
      '1 41': 'button quantise',
      '1 42': 'button undo',
    },
    controlsSource:
      "the user program: Spectrasonics' Omnisphere 3 hardware guide; the DAW program: read off a 61 by the same project",
  },
  {
    profile: 'KeyLab mk3',
    ports: [
      {
        play: ['KeyLab 49 mk3 MIDI'],
        side: ['KeyLab 49 mk3 DAW'],
        source: 'manual 1.0.2, 2.1',
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'manual 1.0.2, 2.10',
    controls: {
      '1 1': 'wheel mod',
      '1 74': 'knob 1',
      '1 17': 'knob 9',
      '1 73': 'fader 1',
      '1 85': 'fader 9',
      '1 21': '',
    },
    controlsSource: 'manual 1.0.2, 5.4.10.4 and 5.4.11.3',
  },
  {
    profile: 'KeyStep 37 mk2',
    ports: [
      {
        play: ['KeyStep 37 mk2'],
        source:
          'its USB name in github.com/HelgeSverre/keystepmk2-firmware-sdk; the manual gives none',
      },
    ],
    keys: [1, 10],
    pads: [],
    padsSource: 'manual 1.1.0: it has none',
    controls: {
      '1 16': 'knob 1',
      '1 74': 'knob 5',
      '1 73': 'knob 9',
      '1 83': 'knob 16',
    },
    controlsSource: 'manual 1.1.0, 1.1.9.1',
  },
  {
    profile: 'Kontrol S MK3',
    ports: [
      {
        play: ['KONTROL S49 MK3 Main'],
        side: ['KONTROL S49 MK3 DAW', 'KONTROL S49 MK3 Ext'],
        source:
          "macOS: Bitwig's guide to it; the third from NI's forum, discussion 50372",
      },
      {
        play: ['KONTROL S61 MK3'],
        side: ['MIDIIN2 (KONTROL S61 MK3)', 'MIDIIN3 (KONTROL S61 MK3)'],
        source: "Windows: Bitwig's guide to it, and NI's manual for the third",
      },
      {
        play: ['KONTROL S88 MK3 KONTROL S88 MK3'],
        side: ['KONTROL S88 MK3 KONTROL S88 MK3 #2'],
        source: "Linux: Bitwig's guide to it; not confirmed on the device",
      },
    ],
    keys: [1, 10],
    pads: [],
    padsSource: "NI's manual: it has none",
    controls: {
      '1 1': 'wheel mod',
      '1 14': 'knob 1',
      '1 21': 'knob 8',
      '1 29': 'knob 16',
      '1 112': 'button 1',
      '1 119': 'button 8',
    },
    controlsSource:
      "NI's online manual, MIDI mode; the mod wheel from the manual of 27 September 2024",
  },
  {
    profile: 'KeyLab Essential',
    ports: [
      {
        play: ['Arturia Keylab Essential Midi In'],
        side: ['Arturia Keylab Essential MIDI IN2'],
        source: "Arturia's article 4405741101458",
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'manual 1.0.0, p. 11',
    controls: { '1 1': 'wheel mod', '1 74': '' },
    controlsSource: 'manual 1.0.0; the knobs and faders are not given',
  },
  {
    profile: 'KeyLab mkII',
    ports: [
      {
        play: ['KeyLab mkII 49 MIDI'],
        side: ['KeyLab mkII 49 DAW'],
        source:
          "macOS: as Arturia's article 4405748362002 calls them, with the size",
      },
      {
        play: ['KeyLab mkII 49'],
        side: ['MIDIIN2 (KeyLab mkII 49)'],
        source: `Windows: ${BITWIG}`,
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'the channel is not given; the usual rule',
    controls: { '1 1': 'wheel mod' },
    controlsSource: 'manual 2.2.0; the knobs and faders are not given',
  },
  {
    profile: 'BeatStep',
    ports: [
      { play: ['Arturia BeatStep'], source: 'the name DrivenByMoss looks for' },
    ],
    pads: [1],
    padsSource:
      'manual 1.0.1, p. 13 and 37: every pad on the global channel, which is 1',
    controls: { '1 7': 'knob 1', '1 114': 'knob 9', '1 72': 'knob 16' },
    controlsSource: 'manual 1.0.1, p. 37',
  },
  {
    profile: 'Oxygen Pro',
    ports: [
      {
        play: ['Oxygen Pro 49 USB MIDI', 'Oxygen Pro 49 MIDI DIN'],
        side: ['Oxygen Pro 49 MACKIE/HUI', 'Oxygen Pro 49 EDITOR'],
        source:
          'macOS: user guide v1.1, p. 110; what is plugged into its MIDI input plays too',
      },
      {
        play: ['Oxygen Pro 49', 'MIDIIN2 (Oxygen Pro 49)'],
        side: ['MIDIIN3 (Oxygen Pro 49)', 'MIDIIN4 (Oxygen Pro 49)'],
        source: 'Windows: user guide v1.1, p. 110',
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'the channel is not given; the usual rule',
    controls: { '1 1': 'wheel mod' },
    controlsSource: 'user guide v1.1, p. 11; the rest depends on the preset',
  },
  {
    profile: 'Oxygen',
    ports: [
      {
        play: ['Oxygen 49 USB MIDI'],
        side: ['Oxygen 49 MACKIE/HUI', 'Oxygen 49 EDITOR'],
        source: 'macOS: Oxygen MKV user guide v1.2, p. 33',
      },
      {
        play: ['Oxygen 49'],
        side: ['MIDIIN2 (Oxygen 49)', 'MIDIIN3 (Oxygen 49)'],
        source: 'Windows: Oxygen MKV user guide v1.2, p. 33',
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'the channel is not given; the usual rule',
    controls: { '1 1': 'wheel mod' },
    controlsSource: 'the rest depends on the preset',
  },
  {
    profile: 'Keystation MK3',
    ports: [
      {
        play: ['Keystation 49 MK3 Port 1'],
        side: ['Keystation 49 MK3 Port 2'],
        source:
          'macOS: from "Keystation 49 MK3 (Port 2)" in user guide v1.6, p. 5',
      },
      {
        play: ['Keystation 49 MK3'],
        side: ['MIDIIN2 (Keystation 49 MK3)'],
        source:
          'Windows: how it names a second port; not confirmed on the device',
      },
    ],
    keys: [1, 10],
    pads: [],
    padsSource: 'user guide v1.6: it has none',
    controls: { '1 1': 'wheel mod' },
    controlsSource: 'the modulation wheel',
  },
  {
    profile: 'Alesis V49 MKII',
    ports: [
      {
        play: ['V49 MKII'],
        side: ['V49 MKII EDITOR'],
        source: 'user guide v1.3, p. 6',
      },
    ],
    keys: [1],
    pads: [10],
    padsSource: 'the channel is not given; the usual rule',
    controls: { '1 1': 'wheel mod' },
    controlsSource:
      'user guide v1.3, p. 4; the knobs and buttons are not given',
  },
  {
    profile: 'Nektar Impact',
    ports: [
      {
        play: ['Impact LX+ MIDI 1'],
        side: ['Impact LX+ MIDI 2'],
        source: "macOS: Nektar's Pro Tools guide for the LX+",
      },
      {
        play: ['IMPACT LX+'],
        side: ['MIDIIN2 (IMPACT LX+)'],
        source: "Windows: Nektar's Pro Tools guide for the LX+",
      },
      {
        play: ['Impact GX Port 1'],
        side: ['Impact GX Port 2'],
        source: "macOS: Nektar's guide for the GX, Japanese edition, p. 16",
      },
    ],
    keys: [1],
    pads: [10],
    padsSource:
      'the LX+ user guide, p. 13: the pads follow the keys, so only pads moved to channel 10 are known',
    controls: { '1 1': 'wheel mod', '1 74': '' },
    controlsSource:
      'the LX+ user guide, p. 22 to 26: the knobs and faders depend on the preset',
  },
  {
    profile: 'Komplete Kontrol',
    ports: [
      {
        play: ['KOMPLETE KONTROL A25 MIDI'],
        side: ['Komplete Kontrol A DAW'],
        source: BITWIG,
      },
      {
        play: ['Komplete Kontrol M32 MIDI'],
        side: ['Komplete Kontrol M DAW'],
        source: `M32 manual (10/2021), p. 22, and ${BITWIG}`,
      },
      {
        play: ['KOMPLETE KONTROL - 1'],
        side: ['Komplete Kontrol DAW - 1'],
        source: `S-Series MK2 manual (04/2022), p. 29, and ${BITWIG}`,
      },
    ],
    keys: [1, 10],
    pads: [],
    padsSource: 'the manuals: none has any',
    controls: {
      '1 14': 'knob 1',
      '1 21': 'knob 8',
      '1 112': 'button 1',
      '1 119': 'button 8',
    },
    controlsSource:
      'A-Series manual (04/2022), p. 31, and M32 manual (10/2021), p. 30: pictures of Template 1; S-Series MK2 manual (04/2022), p. 79, for use without a computer',
  },
  {
    profile: 'Roland A-49',
    ports: [
      {
        play: ['A-Series Keyboard'],
        source: "with Roland's driver: user manual, p. 18",
      },
      { play: ['A-49'], source: 'its product name' },
    ],
    keys: [1, 10],
    pads: [],
    padsSource: 'user manual: it has none',
    controls: { '1 74': 'knob 1', '1 71': 'knob 2', '1 1': 'wheel mod' },
    controlsSource: 'user manual, p. 24',
  },
  {
    profile: 'Roland SPD-SX',
    ports: [{ play: ['SPD-SX'], source: 'its product name' }],
    pads: [10],
    padsSource: "Roland's article 209535646: pads 1 to 9 are notes 60 to 68",
    controls: {},
    controlsSource: 'it sends none of note',
  },
  {
    profile: 'nanoPAD',
    ports: [
      { play: ['nanoPAD2 PAD'], source: "macOS: owner's manual" },
      { play: ['nanoPAD2'], source: "Windows: owner's manual" },
    ],
    pads: [1, 10],
    padsSource: 'the whole device is pads',
    controls: {},
    controlsSource: 'the X-Y pad is not given',
  },
  {
    profile: 'nanoKEY2/microKEY',
    ports: [
      { play: ['nanoKEY2 KEYBOARD'], source: "macOS: owner's manual" },
      { play: ['microKEY KEYBOARD'], source: "macOS: owner's manual" },
    ],
    keys: [1, 10],
    pads: [],
    padsSource: "the owner's manuals: neither has any",
    controls: { '1 1': 'wheel mod' },
    controlsSource:
      "nanoKEY2 parameter guide: the MOD button; microKEY owner's manual: the wheel",
  },
]

for (const fixture of FIXTURES) {
  test(`${fixture.profile}: ports, pads and controls`, (t) => {
    for (const { play, side = [], source } of fixture.ports) {
      const all = [...side, ...play]
      for (const port of all) {
        t.is(midiProfile(port)?.name, fixture.profile, `${port} (${source})`)
      }

      t.deepEqual(wantedMidiPorts('auto', all), [...play], source)
      for (const port of side) {
        // Alone, any of them can still be asked for by name.
        t.deepEqual(wantedMidiPorts(port, [port]), [port], source)
      }
    }

    const profile = midiProfile(
      [...fixture.ports[0]!.play, ...(fixture.ports[0]!.side ?? [])][0]!
    )
    for (const channel of fixture.keys ?? []) {
      t.is(midiSource(profile, channel - 1), 'keys', `channel ${channel}`)
    }

    for (const channel of fixture.pads) {
      t.is(midiSource(profile, channel - 1), 'pads', `channel ${channel}`)
    }

    for (const [sent, expected] of Object.entries(fixture.controls)) {
      const [channel, controller] = sent.split(' ').map(Number)
      const control = midiControl(profile, channel! - 1, controller!)
      t.is(
        control ? `${control.kind} ${control.number ?? control.name}` : '',
        expected,
        `channel and controller ${sent}`
      )
    }
  })
}

test('every profile has a fixture', (t) => {
  t.deepEqual(
    MIDI_PROFILES.map(({ name }) => name).toSorted(),
    FIXTURES.map(({ profile }) => profile).toSorted()
  )
})

test('an unknown device: channel 10 is pads, and only the mod wheel is known', (t) => {
  const profile = midiProfile('CASIO USB-MIDI')
  t.is(profile, undefined)
  t.is(midiSource(profile, 0), 'keys')
  t.is(midiSource(profile, 9), 'pads')
  t.deepEqual(midiControl(profile, 0, 1), { kind: 'wheel', name: 'mod' })
  t.is(midiControl(profile, 0, 21), undefined)
})

test("an unknown device's DAW port is left out only beside one to play", (t) => {
  const ports = ['Some Keys 49 MIDI', 'Some Keys 49 Mackie/HUI']
  t.deepEqual(wantedMidiPorts('auto', ports), [ports[0]!])
  t.deepEqual(wantedMidiPorts('auto', [ports[1]!]), [ports[1]!])
  t.false(isMidiSidePort('My DAW'))
  // The user names these, so the name says nothing.
  const buses = ['IAC Driver Bus 1', 'IAC Driver DAW']
  t.deepEqual(wantedMidiPorts('auto', buses), buses)
  t.deepEqual(wantedMidiPorts('auto', ['DAW', 'KeyStep 37']), [
    'DAW',
    'KeyStep 37',
  ])
})

test('models that no document settles have no profile', (t) => {
  for (const port of [
    'MPKmini2',
    'Arturia MiniLab mkII',
    'LPD8 mk2',
    'nanoKONTROL2',
    'nanoKEY Studio',
    'Launch Control XL 3',
    'BeatStep Pro',
  ]) {
    t.is(midiProfile(port), undefined, `${port} has one`)
  }
})

test('the third port of a Launchpad Pro MK3 is for a DAW', (t) => {
  // Programmer's reference guide, p. 6.
  t.deepEqual(
    wantedMidiPorts('auto', ['LPProMK3 MIDI', 'MIDIIN3 (LPProMK3 MIDI)']),
    ['LPProMK3 MIDI']
  )
})
