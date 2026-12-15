/**
A synth sound as plain JSON: every setting of `PolySynth` from `synth`,
what each one's knob means, how to step and write it, and a set of
ready-made sounds. `PATCH_PARAMS` describes every setting (its range, its
steps and how to write it), so an app can show and edit a patch without
knowing its fields.
*/

export const OSCILLATOR_WAVES = ['saw', 'square', 'triangle', 'sine'] as const
export type OscillatorWave = (typeof OSCILLATOR_WAVES)[number]

export const LFO_WAVES = [
  'sine',
  'triangle',
  'square',
  'saw',
  'random',
] as const
export type LfoWave = (typeof LFO_WAVES)[number]

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/**
Seconds for an envelope knob from 0 to 1: 1 ms to 10 s, on a curve that
gives the short times most of the knob.
*/
export const envelopeSeconds = (knob: number): number =>
  0.001 * 10_000 ** clamp01(knob)

/**
Hertz for a cutoff knob from 0 to 1: 20 Hz to 20 kHz, an equal share of
the knob for each octave.
*/
export const cutoffHertz = (knob: number): number => 20 * 1000 ** clamp01(knob)

/**
Hertz for an LFO rate knob from 0 to 1: 0.05 Hz to 20 Hz.
*/
export const lfoHertz = (knob: number): number => 0.05 * 400 ** clamp01(knob)

/**
Seconds a glide takes for a knob from 0 to 1: none to one second.
*/
export const glideSeconds = (knob: number): number => clamp01(knob) ** 2

export const FILTER_MODES = ['lp24', 'lp12', 'hp12', 'bp12'] as const
export type FilterMode = (typeof FILTER_MODES)[number]

export const VOICE_MODES = ['poly', 'mono', 'legato'] as const
/**
`poly` plays each note on its own voice; `mono` plays one note at a time
and starts its envelopes again on every note; `legato` plays one note at
a time and only starts them again from silence, so overlapping notes slide
into each other.
*/
export type VoiceMode = (typeof VOICE_MODES)[number]

/**
Every setting of a synth sound. Knobs run 0 to 1 unless said otherwise;
`PATCH_PARAMS` gives each one's range and how to write it.
*/
export type Patch = {
  name: string
  wave1: OscillatorWave
  wave2: OscillatorWave
  /**
  Octaves oscillator 2 sits from oscillator 1, -2 to 2.
  */
  octave2: number
  /**
  Semitones oscillator 2 sits from oscillator 1, -12 to 12.
  */
  semitone2: number
  /**
  How far the two oscillators drift apart, up to 50 cents.
  */
  detune: number
  /**
  0 is oscillator 1 alone, 1 is oscillator 2 alone.
  */
  mix: number
  /**
  The square waves' width: 0 is a square, 1 a thin pulse.
  */
  width: number
  /**
  A square an octave below oscillator 1.
  */
  sub: number
  noise: number
  filter: FilterMode
  cutoff: number
  resonance: number
  /**
  How far the filter envelope moves the cutoff, -1 (down) to 1 (up, six
  octaves).
  */
  envAmount: number
  /**
  How much the cutoff follows the note: 1 moves it an octave for every
  octave played.
  */
  keyTrack: number
  drive: number
  filterAttack: number
  filterDecay: number
  filterSustain: number
  filterRelease: number
  attack: number
  decay: number
  sustain: number
  release: number
  lfoWave: LfoWave
  lfoRate: number
  /**
  Vibrato depth: up to 12 semitones, on a curve that gives small depths
  most of the knob.
  */
  lfoPitch: number
  /**
  How far the LFO moves the cutoff, up to four octaves.
  */
  lfoFilter: number
  /**
  Tremolo depth.
  */
  lfoAmp: number
  /**
  How much the LFO narrows and widens the square waves.
  */
  lfoWidth: number
  voiceMode: VoiceMode
  glide: number
  /**
  How far the voices spread across the stereo field, with a little drift
  in pitch between them.
  */
  spread: number
  /**
  How much softer a softly played note is: 0 plays every note alike.
  */
  velocity: number
  volume: number
}

export type PatchKey = Exclude<keyof Patch, 'name'>

export const DEFAULT_PATCH: Readonly<Patch> = Object.freeze({
  name: 'Init',
  wave1: 'saw',
  wave2: 'saw',
  octave2: 0,
  semitone2: 0,
  detune: 0.2,
  mix: 0.5,
  width: 0,
  sub: 0,
  noise: 0,
  filter: 'lp24',
  cutoff: 0.6,
  resonance: 0.15,
  envAmount: 0.3,
  keyTrack: 0.5,
  drive: 0,
  filterAttack: 0,
  filterDecay: 0.45,
  filterSustain: 0.4,
  filterRelease: 0.4,
  attack: 0,
  decay: 0.45,
  sustain: 0.8,
  release: 0.35,
  lfoWave: 'sine',
  lfoRate: 0.55,
  lfoPitch: 0,
  lfoFilter: 0,
  lfoAmp: 0,
  lfoWidth: 0,
  voiceMode: 'poly',
  glide: 0,
  spread: 0.3,
  velocity: 0.5,
  volume: 0.8,
} satisfies Patch)

export const PATCH_SECTIONS = [
  'oscillators',
  'filter',
  'filter envelope',
  'amp envelope',
  'lfo',
  'voice',
] as const
export type PatchSection = (typeof PATCH_SECTIONS)[number]

type ParamBase = {
  readonly key: PatchKey
  /**
  A short name, at most 7 characters, for a narrow panel.
  */
  readonly label: string
  readonly section: PatchSection
}

export type ChoiceParam = ParamBase & {
  readonly kind: 'choice'
  readonly choices: readonly string[]
}

export type NumberParam = ParamBase & {
  readonly kind: 'number'
  readonly min: number
  readonly max: number
  /**
  How far one press moves it, and one press with Shift.
  */
  readonly step: number
  readonly bigStep: number
  /**
  The value in words, as short as it can be: "1.2 kHz", "40 ms", "70%".
  */
  readonly text: (value: number) => string
}

export type PatchParam = ChoiceParam | NumberParam

const percent = (value: number): string => `${Math.round(value * 100)}%`

/**
A time in the fewest characters: `4 ms`, `120 ms`, `1.2 s`, `10 s`.
*/
export const secondsText = (seconds: number): string => {
  if (seconds < 1) {
    return `${Math.round(seconds * 1000)} ms`
  }

  return seconds < 10
    ? `${Math.round(seconds * 10) / 10} s`
    : `${Math.round(seconds)} s`
}

/**
A frequency in the fewest characters: `80 Hz`, `1.2 kHz`, `20 kHz`.
*/
export const hertzText = (hertz: number): string => {
  if (hertz < 10) {
    return `${Math.round(hertz * 100) / 100} Hz`
  }

  if (hertz < 1000) {
    return `${Math.round(hertz)} Hz`
  }

  return hertz < 10_000
    ? `${Math.round(hertz / 100) / 10} kHz`
    : `${Math.round(hertz / 1000)} kHz`
}

const signed = (value: number, unit = ''): string =>
  `${value > 0 ? '+' : ''}${value}${unit}`

const knob = (
  key: PatchKey,
  label: string,
  section: PatchSection,
  text: (value: number) => string = percent
): NumberParam => ({
  key,
  label,
  section,
  kind: 'number',
  min: 0,
  max: 1,
  step: 0.02,
  bigStep: 0.1,
  text,
})

const envelope = (
  prefix: 'filter' | '',
  section: PatchSection
): NumberParam[] => {
  const key = (name: string) =>
    (prefix === ''
      ? name
      : `${prefix}${name[0]!.toUpperCase()}${name.slice(1)}`) as PatchKey
  return [
    knob(key('attack'), 'attack', section, (value) =>
      secondsText(envelopeSeconds(value))
    ),
    knob(key('decay'), 'decay', section, (value) =>
      secondsText(envelopeSeconds(value))
    ),
    knob(key('sustain'), 'sustain', section),
    knob(key('release'), 'release', section, (value) =>
      secondsText(envelopeSeconds(value))
    ),
  ]
}

/**
Every setting of a patch, in the order a panel shows them, grouped by
section.
*/
export const PATCH_PARAMS: readonly PatchParam[] = [
  {
    key: 'wave1',
    label: 'osc 1',
    section: 'oscillators',
    kind: 'choice',
    choices: OSCILLATOR_WAVES,
  },
  {
    key: 'wave2',
    label: 'osc 2',
    section: 'oscillators',
    kind: 'choice',
    choices: OSCILLATOR_WAVES,
  },
  {
    key: 'octave2',
    label: 'octave',
    section: 'oscillators',
    kind: 'number',
    min: -2,
    max: 2,
    step: 1,
    bigStep: 1,
    text: (value) => signed(value),
  },
  {
    key: 'semitone2',
    label: 'semis',
    section: 'oscillators',
    kind: 'number',
    min: -12,
    max: 12,
    step: 1,
    bigStep: 7,
    text: (value) => signed(value),
  },
  knob('detune', 'detune', 'oscillators', (value) =>
    value === 0 ? 'none' : `${Math.round(value * 50)} ct`
  ),
  knob('mix', 'mix', 'oscillators', (value) =>
    value === 0.5
      ? 'even'
      : value < 0.5
        ? `1: ${percent(1 - value)}`
        : `2: ${percent(value)}`
  ),
  knob('width', 'width', 'oscillators', (value) =>
    value === 0 ? 'square' : percent(0.5 + value * 0.45)
  ),
  knob('sub', 'sub', 'oscillators'),
  knob('noise', 'noise', 'oscillators'),
  {
    key: 'filter',
    label: 'type',
    section: 'filter',
    kind: 'choice',
    choices: FILTER_MODES,
  },
  knob('cutoff', 'cutoff', 'filter', (value) => hertzText(cutoffHertz(value))),
  knob('resonance', 'reso', 'filter'),
  {
    ...knob('envAmount', 'env', 'filter', (value) =>
      signed(Math.round(value * 100), '%')
    ),
    min: -1,
  },
  knob('keyTrack', 'keys', 'filter'),
  knob('drive', 'drive', 'filter'),
  ...envelope('filter', 'filter envelope'),
  ...envelope('', 'amp envelope'),
  {
    key: 'lfoWave',
    label: 'wave',
    section: 'lfo',
    kind: 'choice',
    choices: LFO_WAVES,
  },
  knob('lfoRate', 'rate', 'lfo', (value) => hertzText(lfoHertz(value))),
  knob('lfoPitch', 'pitch', 'lfo', (value) =>
    value === 0 ? 'off' : `${Math.round(vibratoSemitones(value) * 100)} ct`
  ),
  knob('lfoFilter', 'filter', 'lfo'),
  knob('lfoAmp', 'amp', 'lfo'),
  knob('lfoWidth', 'width', 'lfo'),
  {
    key: 'voiceMode',
    label: 'mode',
    section: 'voice',
    kind: 'choice',
    choices: VOICE_MODES,
  },
  knob('glide', 'glide', 'voice', (value) =>
    value === 0 ? 'off' : secondsText(glideSeconds(value))
  ),
  knob('spread', 'spread', 'voice'),
  knob('velocity', 'velo', 'voice'),
  knob('volume', 'volume', 'voice'),
]

const PARAMS_BY_KEY = new Map(PATCH_PARAMS.map((param) => [param.key, param]))

export const patchParam = (key: PatchKey): PatchParam => PARAMS_BY_KEY.get(key)!

/**
The settings in one section, in panel order.
*/
export const sectionParams = (section: PatchSection): PatchParam[] =>
  PATCH_PARAMS.filter((param) => param.section === section)

/**
Semitones of vibrato for the LFO pitch knob.
*/
export const vibratoSemitones = (depth: number): number =>
  12 * clamp01(depth) ** 2

/**
A setting in words, as a panel shows it.
*/
export const paramText = (patch: Patch, key: PatchKey): string => {
  const param = patchParam(key)
  const value = patch[key]
  return param.kind === 'choice' ? String(value) : param.text(value as number)
}

const roundToStep = (value: number, step: number): number =>
  Math.round(value / step) * step

/**
The patch with one setting moved by `steps` presses (negative is down),
`big` for the bigger Shift step. A choice moves to the next or previous
choice, and wraps round.
*/
export const nudgePatch = (
  patch: Patch,
  key: PatchKey,
  steps: number,
  big = false
): Patch => {
  const param = patchParam(key)
  if (param.kind === 'choice') {
    const { choices } = param
    const at = choices.indexOf(patch[key] as string)
    const next =
      (((at + Math.sign(steps)) % choices.length) + choices.length) %
      choices.length
    return { ...patch, [key]: choices[next] }
  }

  const size = big ? param.bigStep : param.step
  const raw = (patch[key] as number) + steps * size
  // Kept on the step's grid, so many small steps land on round numbers.
  const snapped = Number(roundToStep(raw, param.step).toFixed(4))
  const value = Math.min(param.max, Math.max(param.min, snapped))
  return { ...patch, [key]: value }
}

/**
A patch from JSON as saved: every known setting checked, missing ones
filled from `DEFAULT_PATCH`, numbers clamped into range. `problems` says
what was wrong in words; the patch is still usable.
*/
export const parsePatch = (
  value: unknown
): { patch: Patch; problems: string[] } => {
  const problems: string[] = []
  const patch: Patch = { ...DEFAULT_PATCH }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { patch, problems: ['A patch must be an object'] }
  }

  const record = value as Record<string, unknown>
  if (typeof record['name'] === 'string' && record['name'].trim() !== '') {
    patch.name = record['name'].trim().slice(0, 40)
  }

  for (const param of PATCH_PARAMS) {
    const raw = record[param.key]
    if (raw === undefined) {
      continue
    }

    if (param.kind === 'choice') {
      if (typeof raw === 'string' && param.choices.includes(raw)) {
        ;(patch as Record<string, unknown>)[param.key] = raw
      } else {
        problems.push(`${param.key} must be one of ${param.choices.join(', ')}`)
      }

      continue
    }

    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      problems.push(`${param.key} must be a number`)
      continue
    }

    ;(patch as Record<string, unknown>)[param.key] = Math.min(
      param.max,
      Math.max(param.min, raw)
    )
  }

  return { patch, problems }
}

/**
Whether two patches sound the same (their names aside).
*/
export const samePatch = (a: Patch, b: Patch): boolean =>
  PATCH_PARAMS.every((param) => a[param.key] === b[param.key])

const factory = (name: string, change: Partial<Patch>): Patch =>
  Object.freeze({ ...DEFAULT_PATCH, ...change, name })

/**
Ready-made sounds to start from, one or two of each kind.
*/
export const PATCHES: readonly Patch[] = [
  factory('Init', {}),
  factory('Warm Pad', {
    detune: 0.36,
    cutoff: 0.48,
    resonance: 0.1,
    envAmount: 0.18,
    filterAttack: 0.62,
    filterDecay: 0.7,
    filterSustain: 0.5,
    filterRelease: 0.72,
    attack: 0.66,
    decay: 0.7,
    sustain: 0.85,
    release: 0.75,
    lfoRate: 0.32,
    lfoFilter: 0.12,
    spread: 0.8,
    volume: 0.7,
  }),
  factory('Glass Pad', {
    wave1: 'triangle',
    wave2: 'saw',
    octave2: 1,
    detune: 0.12,
    mix: 0.4,
    filter: 'lp12',
    cutoff: 0.62,
    resonance: 0.35,
    envAmount: 0.25,
    filterAttack: 0.55,
    filterDecay: 0.72,
    filterSustain: 0.3,
    filterRelease: 0.7,
    attack: 0.58,
    decay: 0.75,
    sustain: 0.7,
    release: 0.78,
    lfoWave: 'triangle',
    lfoRate: 0.38,
    lfoPitch: 0.04,
    spread: 0.9,
    volume: 0.72,
  }),
  factory('Strings', {
    detune: 0.44,
    width: 0.3,
    wave2: 'square',
    mix: 0.35,
    cutoff: 0.55,
    resonance: 0.05,
    envAmount: 0.1,
    attack: 0.55,
    decay: 0.6,
    sustain: 0.9,
    release: 0.62,
    lfoRate: 0.62,
    lfoPitch: 0.05,
    lfoWidth: 0.4,
    spread: 0.85,
    volume: 0.7,
  }),
  factory('Brass', {
    detune: 0.18,
    cutoff: 0.4,
    resonance: 0.12,
    envAmount: 0.55,
    filterAttack: 0.38,
    filterDecay: 0.52,
    filterSustain: 0.45,
    attack: 0.28,
    decay: 0.5,
    sustain: 0.85,
    release: 0.38,
    lfoRate: 0.6,
    lfoPitch: 0.03,
    velocity: 0.7,
  }),
  factory('Saw Lead', {
    voiceMode: 'legato',
    glide: 0.22,
    detune: 0.28,
    sub: 0.3,
    cutoff: 0.66,
    resonance: 0.3,
    envAmount: 0.3,
    filterDecay: 0.5,
    sustain: 0.9,
    release: 0.3,
    lfoRate: 0.62,
    lfoPitch: 0.06,
    drive: 0.3,
    spread: 0.1,
  }),
  factory('Square Lead', {
    voiceMode: 'mono',
    wave1: 'square',
    wave2: 'square',
    octave2: 1,
    width: 0.2,
    detune: 0.1,
    mix: 0.3,
    filter: 'lp12',
    cutoff: 0.72,
    resonance: 0.2,
    envAmount: 0.2,
    lfoRate: 0.5,
    lfoWidth: 0.5,
    glide: 0.15,
    spread: 0,
  }),
  factory('Pluck', {
    wave2: 'square',
    octave2: 1,
    detune: 0.14,
    mix: 0.35,
    cutoff: 0.3,
    resonance: 0.3,
    envAmount: 0.62,
    filterDecay: 0.36,
    filterSustain: 0,
    filterRelease: 0.36,
    decay: 0.46,
    sustain: 0,
    release: 0.4,
    spread: 0.5,
  }),
  factory('Bell', {
    wave1: 'sine',
    wave2: 'sine',
    octave2: 1,
    semitone2: 7,
    detune: 0.08,
    mix: 0.45,
    filter: 'lp12',
    cutoff: 0.85,
    resonance: 0,
    envAmount: 0,
    decay: 0.72,
    sustain: 0,
    release: 0.7,
    lfoRate: 0.4,
    lfoAmp: 0.08,
    spread: 0.6,
  }),
  factory('Acid', {
    voiceMode: 'mono',
    wave1: 'saw',
    mix: 0,
    detune: 0,
    cutoff: 0.32,
    resonance: 0.78,
    envAmount: 0.6,
    keyTrack: 0.3,
    drive: 0.5,
    filterDecay: 0.38,
    filterSustain: 0,
    decay: 0.5,
    sustain: 0.6,
    release: 0.16,
    glide: 0.12,
    spread: 0,
  }),
  factory('Sub Bass', {
    voiceMode: 'mono',
    wave1: 'sine',
    wave2: 'square',
    octave2: -1,
    detune: 0,
    mix: 0.2,
    sub: 0.5,
    filter: 'lp24',
    cutoff: 0.38,
    resonance: 0.05,
    envAmount: 0.15,
    keyTrack: 0.2,
    release: 0.2,
    spread: 0,
  }),
  factory('Wobble', {
    voiceMode: 'mono',
    wave2: 'square',
    octave2: -1,
    detune: 0.16,
    sub: 0.4,
    cutoff: 0.3,
    resonance: 0.5,
    envAmount: 0.05,
    drive: 0.4,
    lfoWave: 'triangle',
    lfoRate: 0.5,
    lfoFilter: 0.65,
    spread: 0,
  }),
  factory('Arp Pluck', {
    wave1: 'square',
    wave2: 'saw',
    width: 0.4,
    octave2: 1,
    detune: 0.1,
    cutoff: 0.34,
    resonance: 0.45,
    envAmount: 0.5,
    filterDecay: 0.3,
    filterSustain: 0,
    decay: 0.34,
    sustain: 0,
    release: 0.3,
    spread: 0.7,
  }),
  factory('Organ', {
    wave1: 'sine',
    wave2: 'sine',
    octave2: 1,
    mix: 0.4,
    sub: 0.35,
    filter: 'lp12',
    cutoff: 0.8,
    resonance: 0,
    envAmount: 0,
    attack: 0.05,
    decay: 0.3,
    sustain: 1,
    release: 0.14,
    lfoRate: 0.66,
    lfoAmp: 0.12,
    spread: 0.4,
  }),
]
