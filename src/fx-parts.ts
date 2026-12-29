/**
The pieces the effects in `./fx` are built from: how settings are
described and stepped, note lengths at a tempo, and the delay lines and
filters inside the effects. Only `./fx` imports this file; apps import
the parts they need from there.
*/
import { hertzText, secondsText } from './patches.js'

// Settings

export type FxChoiceParam = {
  readonly key: string
  /**
  A short name, at most 7 characters, for a narrow panel.
  */
  readonly label: string
  readonly kind: 'choice'
  readonly choices: readonly string[]
  readonly default: string
}

export type FxNumberParam = {
  readonly key: string
  /**
  A short name, at most 7 characters, for a narrow panel.
  */
  readonly label: string
  readonly kind: 'number'
  readonly min: number
  readonly max: number
  readonly default: number
  /**
  `log` when each doubling should take an equal share of a knob, as for
  frequencies and times. One with a `min` of 0 can't, as no number of
  halvings reaches 0: it is stepped evenly instead.
  */
  readonly curve: 'linear' | 'log'
  /**
  How far one press moves it, and one press with Shift. On a `log` curve
  these are fractions of the whole knob.
  */
  readonly step: number
  readonly bigStep: number
  /**
  The value in words, as short as it can be: "1.2 kHz", "40 ms", "-6 dB".
  */
  readonly text: (value: number) => string
}

export type FxParam = FxChoiceParam | FxNumberParam
export type FxValue = number | string

const percent = (value: number): string => `${Math.round(value * 100)}%`
const decibelText = (value: number): string =>
  `${value > 0 ? '+' : ''}${Math.round(value * 10) / 10} dB`

type Range = readonly [min: number, max: number, fallback: number]

export const number = (
  key: string,
  label: string,
  [min, max, fallback]: Range,
  {
    text = percent,
    curve = 'linear',
    step = curve === 'log' ? 0.02 : (max - min) / 50,
  }: {
    text?: (value: number) => string
    curve?: 'linear' | 'log'
    step?: number
  } = {}
): FxNumberParam => ({
  key,
  label,
  kind: 'number',
  min,
  max,
  default: fallback,
  curve,
  step,
  bigStep: step * 5,
  text,
})

export const choice = (
  key: string,
  label: string,
  choices: readonly string[],
  fallback: string
): FxChoiceParam => ({
  key,
  label,
  kind: 'choice',
  choices,
  default: fallback,
})

export const hertz = (key: string, label: string, range: Range) =>
  number(key, label, range, { text: hertzText, curve: 'log' })
export const milliseconds = (key: string, label: string, range: Range) =>
  number(key, label, range, {
    text: (value) => secondsText(value / 1000),
    curve: 'log',
  })
export const decibels = (key: string, label: string, range: Range) =>
  number(key, label, range, { text: decibelText, step: 0.5 })
export const mixParam = (fallback: number) =>
  number('mix', 'mix', [0, 1, fallback])

/**
Move a setting `steps` presses up or down its knob, Shift-sized when `big`,
and for a choice to the next or previous one, round the end. A number that
isn't one, such as a NaN that was saved, steps from the default.
*/
export const stepParam = (
  param: FxParam,
  value: FxValue,
  steps: number,
  big = false
): FxValue => {
  if (param.kind === 'choice') {
    const at = Math.max(0, param.choices.indexOf(String(value)))
    const { length } = param.choices
    return param.choices[
      (((at + Math.sign(steps)) % length) + length) % length
    ]!
  }

  const share = big ? param.bigStep : param.step
  const current = clampParam(
    param,
    Number.isFinite(value) ? (value as number) : param.default
  )
  if (param.curve === 'log' && param.min > 0) {
    const span = Math.log(param.max / param.min)
    const position = Math.log(current / param.min) / span + steps * share
    return clampParam(param, param.min * Math.exp(position * span))
  }

  // A log curve's step is a share of the knob, a linear one's is an amount.
  const size = param.curve === 'log' ? share * (param.max - param.min) : share
  const raw = current + steps * size
  return clampParam(param, Number((Math.round(raw / size) * size).toFixed(4)))
}

export const clampParam = (param: FxNumberParam, value: number): number =>
  Math.min(param.max, Math.max(param.min, value))

// Tempo

/**
Note lengths a synced time can take, in beats: `.` is dotted, `t` a
triplet.
*/
export const DIVISIONS = {
  '1/32': 0.125,
  '1/16t': 1 / 6,
  '1/16': 0.25,
  '1/16.': 0.375,
  '1/8t': 1 / 3,
  '1/8': 0.5,
  '1/8.': 0.75,
  '1/4t': 2 / 3,
  '1/4': 1,
  '1/4.': 1.5,
  '1/2': 2,
  '1 bar': 4,
  '2 bars': 8,
  '4 bars': 16,
} as const satisfies Record<string, number>
export type Division = keyof typeof DIVISIONS

/**
Seconds a note length lasts at `tempo` beats a minute.
*/
export const divisionSeconds = (division: Division, tempo: number): number =>
  (DIVISIONS[division] * 60) / Math.max(1, tempo)

export const DELAY_DIVISIONS = [
  'off',
  '1/32',
  '1/16t',
  '1/16',
  '1/16.',
  '1/8t',
  '1/8',
  '1/8.',
  '1/4t',
  '1/4',
  '1/4.',
  '1/2',
  '1 bar',
] as const
export const LFO_DIVISIONS = [
  'off',
  '1/16',
  '1/8',
  '1/4',
  '1/2',
  '1 bar',
  '2 bars',
  '4 bars',
] as const
export const DUCK_SHAPES = ['follow', '1/16', '1/8', '1/4', '1/2'] as const

/**
A circular buffer read at any delay, between samples too.
*/
export class Line {
  private readonly buffer: Float32Array
  private index = 0

  constructor(length: number) {
    this.buffer = new Float32Array(Math.max(4, Math.ceil(length)))
  }

  write(value: number): void {
    this.buffer[this.index] = value
    this.index = this.index + 1 === this.buffer.length ? 0 : this.index + 1
  }

  /**
  The sample written `delay` samples ago (1 is the last one).
  */
  read(delay: number): number {
    const { length } = this.buffer
    const clamped = Math.min(Math.max(delay, 1), length - 2)
    let position = this.index - clamped
    if (position < 0) {
      position += length
      // A hair below 0 rounds up to the length itself, past the end.
      if (position >= length) {
        position = 0
      }
    }

    const base = Math.floor(position)
    const fraction = position - base
    const a = this.buffer[base]!
    const b = this.buffer[base + 1 === length ? 0 : base + 1]!
    return a + (b - a) * fraction
  }

  clear(): void {
    this.buffer.fill(0)
  }
}

/**
A one-pole low-pass, for tone controls and darker repeats.
*/
export class Tone {
  private state = 0

  process(input: number, coefficient: number): number {
    this.state += (input - this.state) * coefficient
    if (Math.abs(this.state) < 1e-20) {
      this.state = 0
    }

    return this.state
  }

  clear(): void {
    this.state = 0
  }
}

export const toneCoefficient = (cutoff: number, sampleRate: number): number =>
  1 -
  Math.exp((-2 * Math.PI * Math.min(cutoff, sampleRate * 0.45)) / sampleRate)

export class Comb {
  private readonly buffer: Float32Array
  private index = 0
  private store = 0
  length: number

  /**
  `capacity` is the longest the comb can be made by setting `length`.
  */
  constructor(
    readonly base: number,
    capacity: number
  ) {
    this.buffer = new Float32Array(Math.ceil(capacity) + 1)
    this.length = base
  }

  process(input: number, feedback: number, damping: number): number {
    if (this.index >= this.length) {
      this.index = 0
    }

    const output = this.buffer[this.index]!
    this.store = output * (1 - damping) + this.store * damping
    if (Math.abs(this.store) < 1e-20) {
      this.store = 0
    }

    this.buffer[this.index] = input + this.store * feedback
    this.index++
    return output
  }

  clear(): void {
    this.buffer.fill(0)
    this.store = 0
  }
}

export class Allpass {
  private readonly buffer: Float32Array
  private index = 0

  constructor(size: number) {
    this.buffer = new Float32Array(Math.max(1, size))
  }

  process(input: number, gain = 0.5): number {
    const buffered = this.buffer[this.index]!
    this.buffer[this.index] = input + buffered * gain
    this.index = this.index + 1 === this.buffer.length ? 0 : this.index + 1
    return buffered - input * gain
  }

  clear(): void {
    this.buffer.fill(0)
  }
}

type BiquadKind = 'lowshelf' | 'highshelf' | 'bell'

/**
One second-order section (the Audio EQ Cookbook's shelves and bell), for
both sides.
*/
export class Biquad {
  private b0 = 1
  private b1 = 0
  private b2 = 0
  private a1 = 0
  private a2 = 0
  private readonly state = [0, 0, 0, 0]

  constructor(private readonly sampleRate: number) {}

  set(
    kind: BiquadKind,
    frequency: number,
    gainDatabase: number,
    q: number
  ): void {
    const { sampleRate } = this
    const a = 10 ** (gainDatabase / 40)
    const w0 =
      (2 * Math.PI * Math.min(frequency, sampleRate * 0.45)) / sampleRate
    const cos = Math.cos(w0)
    const alpha = Math.sin(w0) / (2 * q)
    let b0: number
    let b1: number
    let b2: number
    let a0: number
    let a1: number
    let a2: number
    if (kind === 'bell') {
      b0 = 1 + alpha * a
      b1 = -2 * cos
      b2 = 1 - alpha * a
      a0 = 1 + alpha / a
      a1 = -2 * cos
      a2 = 1 - alpha / a
    } else {
      const root = 2 * Math.sqrt(a) * alpha
      const sign = kind === 'lowshelf' ? 1 : -1
      b0 = a * (a + 1 - sign * (a - 1) * cos + root)
      b1 = 2 * sign * a * (a - 1 - sign * (a + 1) * cos)
      b2 = a * (a + 1 - sign * (a - 1) * cos - root)
      a0 = a + 1 + sign * (a - 1) * cos + root
      a1 = -2 * sign * (a - 1 + sign * (a + 1) * cos)
      a2 = a + 1 + sign * (a - 1) * cos - root
    }

    this.b0 = b0 / a0
    this.b1 = b1 / a0
    this.b2 = b2 / a0
    this.a1 = a1 / a0
    this.a2 = a2 / a0
  }

  process(input: number, side: number): number {
    const { state } = this
    const z1 = side * 2
    const output = this.b0 * input + state[z1]!
    state[z1] = this.b1 * input - this.a1 * output + state[z1 + 1]!
    state[z1 + 1] = this.b2 * input - this.a2 * output
    if (Math.abs(state[z1]) < 1e-20) {
      state[z1] = 0
    }

    return output
  }

  clear(): void {
    this.state.fill(0)
  }
}
