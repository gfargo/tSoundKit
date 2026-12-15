import { fadeEdges, noise } from './dsp.js'
import type { SettingsSchema } from './settings.js'

/**
The metronome every app shares: one short, bright tick with a little
noise, higher on the first beat of each bar, and the beats it falls on
between two points in time, counting in included.
*/

/**
Pitch of the click on the first beat of a bar and on the others, in Hz.
*/
export const CLICK_FREQUENCIES = { accent: 2000, beat: 1400 } as const

/**
How long a click lasts, in seconds.
*/
export const CLICK_LENGTH = 0.03

/**
The settings entry for an app that keeps its click volume in its settings
file, from 0 (silent) to 1 (full).
*/
export const CLICK_SETTINGS = {
  clickVolume: 'number',
} as const satisfies SettingsSchema

/**
Why a click volume can't be used, worded to follow its name, or nothing
when it is fine. Works as a check for `loadSettings`.
*/
export const clickVolumeReason = (value: number): string | undefined =>
  Number.isFinite(value) && value >= 0 && value <= 1
    ? undefined
    : 'must be a number from 0 to 1'

export type ClickSoundOptions = {
  /**
  How loud the click is, from 0 (silent) to 1 (full). Default 1.
  */
  level?: number
  /**
  How loud the click on the first beat of a bar is, from 0 to 1. Default
  `level`.
  */
  accentLevel?: number
}

const levelOf = (level: number | undefined, fallback: number): number =>
  level === undefined || Number.isNaN(level)
    ? fallback
    : Math.min(1, Math.max(0, level))

/**
One click at `sampleRate`: a decaying tone with a touch of seeded noise, so
every click sounds the same, and faded at both edges so it never clicks
itself. `accent` gives the higher one for the first beat of a bar.
*/
export const clickSound = (
  sampleRate: number,
  accent: boolean,
  { level, accentLevel }: ClickSoundOptions = {}
): Float32Array => {
  const frequency = accent ? CLICK_FREQUENCIES.accent : CLICK_FREQUENCIES.beat
  const beatLevel = levelOf(level, 1)
  const gain = accent ? levelOf(accentLevel, beatLevel) : beatLevel
  const length = Math.max(1, Math.round(sampleRate * CLICK_LENGTH))
  const sound = new Float32Array(length)
  const random = noise(7)
  for (let index = 0; index < length; index++) {
    const time = index / sampleRate
    sound[index] =
      gain *
      Math.exp(-time / 0.006) *
      (0.8 * Math.sin(2 * Math.PI * frequency * time) + 0.1 * random())
  }

  return fadeEdges(sound, sampleRate, 0.0005, 0.003)
}

/**
Both clicks at `sampleRate`: `high` for the first beat of a bar, `low` for
the rest.
*/
export const clickSounds = (
  sampleRate: number,
  options: ClickSoundOptions = {}
): { high: Float32Array; low: Float32Array } => ({
  high: clickSound(sampleRate, true, options),
  low: clickSound(sampleRate, false, options),
})

export type ClickBeat = {
  /**
  The beat, counting from 0 at the start. Count-in beats are below 0.
  */
  beat: number
  /**
  The first beat of a bar, to play the higher click on.
  */
  accent: boolean
}

export type BeatsBetweenOptions = {
  /**
  Beats in a bar. Default 4.
  */
  beatsPerBar?: number
  /**
  How many units of `from` and `to` make a beat, such as the ticks per
  beat of a loop. Default 1, so they count beats.
  */
  ticksPerBeat?: number
}

/**
The whole beats from `from` up to but not including `to`, so blocks laid
end to end click each beat once. Beat 0 starts a bar, and so does every
`beatsPerBar` beats from it, before it as well as after.
*/
export const beatsBetween = (
  from: number,
  to: number,
  { beatsPerBar = 4, ticksPerBeat = 1 }: BeatsBetweenOptions = {}
): ClickBeat[] => {
  const bar = Math.max(1, Math.round(beatsPerBar))
  const beats: ClickBeat[] = []
  // Adding 0 turns the -0 that Math.ceil gives just below 0 into 0.
  for (
    let beat = Math.ceil(from / ticksPerBeat) + 0;
    beat * ticksPerBeat < to;
    beat++
  ) {
    beats.push({ beat, accent: ((beat % bar) + bar) % bar === 0 })
  }

  return beats
}

export type ClickTimesOptions = {
  /**
  When beat 0 is, in seconds on the clock `from` and `to` use.
  */
  start: number
  /**
  Beats per minute.
  */
  tempo: number
  /**
  Beats in a bar. Default 4.
  */
  beatsPerBar?: number
  /**
  Bars of clicks before `start`. Default 0.
  */
  countIn?: number
  /**
  Click on every beat after the count-in too. Default true; turn it off to
  count in alone, as the apps do with the click switched off.
  */
  metronome?: boolean
  /**
  The last beat to click before, when the clicks should stop, such as at
  the end of a take. Default none.
  */
  until?: number
}

export type ClickTime = ClickBeat & {
  /**
  When to play it, on the same clock as `start`.
  */
  time: number
  /**
  Beats left in the count-in, this one included, or undefined once it's
  over: 4, 3, 2, 1 for a bar of four.
  */
  countingIn: number | undefined
}

/**
The clicks that fall from `from` up to but not including `to`, in seconds,
for a stream that renders a block at a time: the count-in bars before
`start` and, with the metronome on, every beat from `start` on.

@deprecated No app uses it: tDrums, tPiano, tBand and tBass schedule their clicks
with `beatsBetween` or their own count-in. It stays for now and may go in a
later release.
*/
export const clicksBetween = (
  from: number,
  to: number,
  {
    start,
    tempo,
    beatsPerBar = 4,
    countIn = 0,
    metronome = true,
    until = Infinity,
  }: ClickTimesOptions
): ClickTime[] => {
  const beat = 60 / tempo
  const first = -Math.max(0, Math.round(countIn)) * Math.max(1, beatsPerBar)
  const last = metronome ? until : Math.min(0, until)
  return beatsBetween((from - start) / beat, (to - start) / beat, {
    beatsPerBar,
  })
    .filter((click) => click.beat >= first && click.beat < last)
    .map((click) => ({
      ...click,
      time: start + click.beat * beat,
      countingIn: click.beat < 0 ? -click.beat : undefined,
    }))
}

/**
How long a count-in of `bars` lasts, in seconds, to start playback that
long before the bar it should land on.

@deprecated No app uses it: the apps work out their own count-in. It stays
for now and may go in a later release.
*/
export const countInLength = (
  bars: number,
  tempo: number,
  beatsPerBar = 4
): number => (Math.max(0, Math.round(bars)) * beatsPerBar * 60) / tempo
