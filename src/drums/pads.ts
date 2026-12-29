/**
The twelve pads: what each one plays and which key plays it. The keyboard
layout is a 4 x 3 block under the left hand, like a pad controller:

  Q Rim      W Cowbell  E Ride     R Crash
  A Clap     S Low tom  D Mid tom  F High tom
  Z Kick     X Snare    C Hat      V Open hat
*/

import type { PadColor } from '../midi-lights.js'

export type PadId =
  | 'kick'
  | 'snare'
  | 'clap'
  | 'rim'
  | 'closedHat'
  | 'openHat'
  | 'lowTom'
  | 'midTom'
  | 'highTom'
  | 'crash'
  | 'ride'
  | 'cowbell'

export type PadFamily = 'kick' | 'snare' | 'hat' | 'tom' | 'cymbal' | 'perc'

export type Pad = {
  id: PadId
  name: string
  /**
  Short label for narrow layouts.
  */
  short: string
  key: string
  family: PadFamily
  /**
  General MIDI drum note, used when exporting a pattern as MIDI.
  */
  midi: number
  pan: number
  level: number
  chokeGroup?: string
  /**
  File names (without extension) that `--samples` matches for this pad.
  */
  aliases: string[]
}

/**
Pads in track order: the order of rows in the step sequencer.
*/
export const PADS: readonly Pad[] = [
  {
    id: 'kick',
    name: 'Kick',
    short: 'BD',
    key: 'z',
    family: 'kick',
    midi: 36,
    pan: 0,
    level: 1,
    aliases: ['kick', 'bd', 'bassdrum', 'kickdrum'],
  },
  {
    id: 'snare',
    name: 'Snare',
    short: 'SN',
    key: 'x',
    family: 'snare',
    midi: 38,
    pan: 0,
    level: 0.85,
    aliases: ['snare', 'sd', 'snaredrum'],
  },
  {
    id: 'clap',
    name: 'Clap',
    short: 'CP',
    key: 'a',
    family: 'snare',
    midi: 39,
    pan: -0.1,
    level: 0.75,
    aliases: ['clap', 'cp', 'handclap'],
  },
  {
    id: 'rim',
    name: 'Rim',
    short: 'RM',
    key: 'q',
    family: 'snare',
    midi: 37,
    pan: 0.15,
    level: 0.6,
    aliases: ['rim', 'rimshot', 'rs', 'sidestick', 'stick'],
  },
  {
    id: 'closedHat',
    name: 'Hat',
    short: 'CH',
    key: 'c',
    family: 'hat',
    midi: 42,
    pan: 0.25,
    level: 0.55,
    chokeGroup: 'hat',
    aliases: ['closedhat', 'hat', 'hihat', 'ch', 'chh', 'closedhihat', 'hh'],
  },
  {
    id: 'openHat',
    name: 'Open hat',
    short: 'OH',
    key: 'v',
    family: 'hat',
    midi: 46,
    pan: 0.25,
    level: 0.5,
    chokeGroup: 'hat',
    aliases: ['openhat', 'oh', 'ohh', 'openhihat'],
  },
  {
    id: 'lowTom',
    name: 'Low tom',
    short: 'LT',
    key: 's',
    family: 'tom',
    midi: 45,
    pan: -0.35,
    level: 0.75,
    aliases: ['lowtom', 'tomlow', 'lt', 'tom1', 'floortom'],
  },
  {
    id: 'midTom',
    name: 'Mid tom',
    short: 'MT',
    key: 'd',
    family: 'tom',
    midi: 47,
    pan: -0.05,
    level: 0.75,
    aliases: ['midtom', 'tommid', 'mt', 'tom2', 'tom'],
  },
  {
    id: 'highTom',
    name: 'High tom',
    short: 'HT',
    key: 'f',
    family: 'tom',
    midi: 50,
    pan: 0.25,
    level: 0.7,
    aliases: ['hightom', 'tomhigh', 'ht', 'tom3', 'hitom'],
  },
  {
    id: 'crash',
    name: 'Crash',
    short: 'CR',
    key: 'r',
    family: 'cymbal',
    midi: 49,
    pan: -0.3,
    level: 0.5,
    aliases: ['crash', 'cr', 'cymbal', 'crashcymbal'],
  },
  {
    id: 'ride',
    name: 'Ride',
    short: 'RD',
    key: 'e',
    family: 'cymbal',
    midi: 51,
    pan: 0.35,
    level: 0.45,
    aliases: ['ride', 'rd', 'ridecymbal'],
  },
  {
    id: 'cowbell',
    name: 'Cowbell',
    short: 'CB',
    key: 'w',
    family: 'perc',
    midi: 56,
    pan: 0.15,
    level: 0.5,
    aliases: ['cowbell', 'cb', 'bell', 'perc'],
  },
]

/**
Rows of the pad block as drawn on screen, top to bottom.
*/
export const PAD_ROWS: ReadonlyArray<readonly PadId[]> = [
  ['rim', 'cowbell', 'ride', 'crash'],
  ['clap', 'lowTom', 'midTom', 'highTom'],
  ['kick', 'snare', 'closedHat', 'openHat'],
]

/**
The color of each kind of drum on a controller's pads.
*/
const FAMILY_LIGHTS: Readonly<Record<PadFamily, PadColor>> = {
  kick: 'red',
  snare: 'orange',
  hat: 'yellow',
  tom: 'green',
  cymbal: 'cyan',
  perc: 'purple',
}

/**
Colors for a controller's pads, by the kind of drum each note plays, to pass
to `MidiInput.show` as `pads`. `padAt` gives the drum a MIDI note plays, if
any.
*/
export const drumPadColors = (
  padAt: (note: number) => Pick<Pad, 'family'> | undefined
): Map<number, PadColor> => {
  const colors = new Map<number, PadColor>()
  for (let note = 0; note < 128; note++) {
    const pad = padAt(note)
    if (pad) {
      colors.set(note, FAMILY_LIGHTS[pad.family])
    }
  }

  return colors
}

export const padIndex = (id: PadId): number =>
  PADS.findIndex((pad) => pad.id === id)

/**
The pad keys for the keyboard layouts the drum apps know, in track order. Each
puts the pads on the same keys by position: the bottom-left four, the
four above them and the four above those, as on a US keyboard.
*/
export const PAD_LAYOUTS = {
  qwerty: PADS.map((pad) => pad.key),
  // A and Q, and Z and W, trade places.
  azerty: PADS.map(
    (pad) => ({ a: 'q', q: 'a', z: 'w', w: 'z' })[pad.key] ?? pad.key
  ),
} as const satisfies Record<string, readonly string[]>

export type PadLayout = keyof typeof PAD_LAYOUTS

let padKeys: readonly string[] = PAD_LAYOUTS.qwerty
let byKey = new Map(padKeys.map((key, index) => [key, index]))

/**
Play the pads with these keys, one for each track in order, from now on.
An app with a `padKeys` setting does this once, as it starts.
*/
export const setPadKeys = (keys: readonly string[]): void => {
  padKeys = keys.map((key) => key.toLowerCase())
  byKey = new Map(padKeys.map((key, index) => [key, index]))
}

/**
The key that plays a track's pad.
*/
export const padKey = (track: number): string => padKeys[track] ?? ''

/**
The pad keys row by row, as on the Pads screen: `QWER ASDF ZXCV`.
*/
export const padKeyRows = (): string =>
  PAD_ROWS.map((row) =>
    row.map((id) => padKey(padIndex(id)).toUpperCase()).join('')
  ).join(' ')

/**
The track index a key plays, if any.
*/
export const trackForKey = (key: string): number | undefined =>
  byKey.get(key.toLowerCase())
