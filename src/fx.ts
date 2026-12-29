import {
  Allpass,
  Biquad,
  choice,
  clampParam,
  Comb,
  decibels,
  DELAY_DIVISIONS,
  type Division,
  DIVISIONS,
  divisionSeconds,
  DUCK_SHAPES,
  type FxParam,
  type FxValue,
  hertz,
  LFO_DIVISIONS,
  Line,
  milliseconds,
  mixParam,
  number,
  Tone,
  toneCoefficient,
} from './fx-parts.js'
import { hertzText, secondsText } from './patches.js'
import {
  fastTanh,
  LadderFilter,
  smoothing,
  StateVariableFilter,
} from './synth.js'

/**
Effects that run while you play: reverb, delay, filter, drive, compressor,
duck, EQ and bit crush, each with one shape (`Effect`) and every setting
described (`FxParam`), so a screen, a command line or a saved file can
work any of them without knowing its insides. `Chain` runs effects in
order, chains save and load as plain JSON, and `LOOKS` are ready-made
sets for a reverb bus, an echo bus and a master.

Audio is interleaved stereo float, the format every renderer in the
family returns, processed in place.
*/

export {
  type Division,
  DIVISIONS,
  divisionSeconds,
  type FxChoiceParam,
  type FxNumberParam,
  type FxParam,
  type FxValue,
  stepParam,
} from './fx-parts.js'

// The effect shape

export type FxContext = {
  sampleRate: number
  /**
  Beats a minute, for synced settings. Default 120.
  */
  tempo?: number
}

/**
What every effect offers. `process` changes interleaved stereo in place;
settings changed with `set` ease to their new values over a few
milliseconds, so turning a knob doesn't crackle.
*/
export type Effect = {
  readonly kind: EffectKind
  readonly params: readonly FxParam[]
  /**
  Frames the effect delays its output by, so a mixer can line up stems.
  */
  readonly latency: number
  get(key: string): FxValue
  /**
  Change a setting. Numbers are clamped into range; a choice must be one
  of its choices.
  */
  set(key: string, value: FxValue): void
  /**
  Every setting by key.
  */
  values(): Record<string, FxValue>
  /**
  Process `frames` frames (default the whole buffer). `sidechain`, as long
  as the buffer, is what a compressor or duck listens to instead of its
  input.
  */
  process(buffer: Float32Array, frames?: number, sidechain?: Float32Array): void
  setTempo(tempo: number): void
  /**
  Where the beat is now, so synced movement lines up with the music.
  */
  setBeat(beat: number): void
  /**
  Seconds the effect will still sound for if its input stays silent, 0 when
  it has died away.
  */
  tail(): number
  /**
  Silence everything it holds, for a stop or the panic key.
  */
  reset(): void
}

const CHUNK = 32
const SMOOTH_SECONDS = 0.01
const SILENT = 1e-5

abstract class BaseEffect implements Effect {
  /**
  None of these effects looks ahead, so none delays its output.
  */
  get latency(): number {
    return 0
  }

  protected readonly sampleRate: number
  protected tempo: number
  protected beat = 0
  /**
  Numbers as eased toward their targets, read by `run`.
  */
  protected readonly now: Record<string, number> = {}
  private readonly targets: Record<string, FxValue> = {}
  private readonly step: number
  private quietFrames = Infinity

  constructor(
    readonly kind: EffectKind,
    readonly params: readonly FxParam[],
    context: FxContext
  ) {
    this.sampleRate = context.sampleRate
    this.tempo = context.tempo ?? 120
    this.step = smoothing(SMOOTH_SECONDS, this.sampleRate)
    for (const param of params) {
      this.targets[param.key] = param.default
      if (param.kind === 'number') {
        this.now[param.key] = param.default
      }
    }
  }

  get(key: string): FxValue {
    const value = this.targets[key]
    if (value === undefined) {
      throw new Error(`${this.kind} has no setting called ${key}`)
    }

    return value
  }

  set(key: string, value: FxValue): void {
    const param = this.params.find((each) => each.key === key)
    if (!param) {
      throw new Error(`${this.kind} has no setting called ${key}`)
    }

    if (param.kind === 'choice') {
      if (!param.choices.includes(String(value))) {
        throw new Error(
          `${this.kind} ${key} must be one of ${param.choices.join(', ')}`
        )
      }

      this.targets[key] = String(value)
      this.changed(key)
      return
    }

    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(`${this.kind} ${key} must be a number`)
    }

    this.targets[key] = clampParam(param, value)
  }

  values(): Record<string, FxValue> {
    return { ...this.targets }
  }

  setTempo(tempo: number): void {
    if (Number.isFinite(tempo) && tempo > 0) {
      this.tempo = tempo
    }
  }

  setBeat(beat: number): void {
    if (Number.isFinite(beat)) {
      this.beat = beat
    }
  }

  process(
    buffer: Float32Array,
    frames = buffer.length / 2,
    sidechain?: Float32Array
  ): void {
    for (let start = 0; start < frames; start += CHUNK) {
      const count = Math.min(CHUNK, frames - start)
      this.ease(count)
      if (this.loud(buffer, start, count)) {
        this.quietFrames = 0
      } else {
        this.quietFrames += count
      }

      this.run(buffer, start, count, sidechain)
      this.beat += (count * this.tempo) / 60 / this.sampleRate
    }
  }

  tail(): number {
    const ring = this.ringSeconds()
    return ring <= 0
      ? 0
      : Math.max(0, ring - this.quietFrames / this.sampleRate)
  }

  reset(): void {
    this.quietFrames = Infinity
    for (const param of this.params) {
      if (param.kind === 'number') {
        this.now[param.key] = this.targets[param.key] as number
      }
    }

    this.clear()
  }

  protected choice(key: string): string {
    return this.targets[key] as string
  }

  /**
  Called when a choice changes, for effects that rebuild something.
  */
  protected changed(_key: string): void {
    // Most effects read their choices as they run.
  }

  /**
  Seconds the effect rings for after its input stops; 0 for one that holds
  nothing.
  */
  protected ringSeconds(): number {
    return 0
  }

  protected abstract run(
    buffer: Float32Array,
    start: number,
    count: number,
    sidechain: Float32Array | undefined
  ): void

  protected abstract clear(): void

  private ease(count: number): void {
    const amount = 1 - (1 - this.step) ** count
    for (const param of this.params) {
      if (param.kind !== 'number') {
        continue
      }

      const target = this.targets[param.key] as number
      const current = this.now[param.key]!
      const next = current + (target - current) * amount
      this.now[param.key] =
        Math.abs(target - next) < Math.abs(target) * 1e-4 + 1e-6 ? target : next
    }
  }

  private loud(buffer: Float32Array, start: number, count: number): boolean {
    const end = (start + count) * 2
    for (let index = start * 2; index < end; index++) {
      if (Math.abs(buffer[index]!) > SILENT) {
        return true
      }
    }

    return false
  }
}

// Reverb

const COMB_SIZES = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
const ALLPASS_SIZES = [556, 441, 341, 225]
const PLATE_DIFFUSERS = [142, 107, 379, 277]
const SPREAD = 23
const MAX_SIZE = 1.4
const MAX_PREDELAY_MS = 250

export const REVERB_PARAMS: readonly FxParam[] = [
  choice('mode', 'mode', ['room', 'plate'], 'room'),
  number('size', 'size', [0, 1, 0.6]),
  number('decay', 'decay', [0.2, 12, 2.2], { text: secondsText, curve: 'log' }),
  number('damping', 'damp', [0, 1, 0.4]),
  milliseconds('predelay', 'pre', [0, MAX_PREDELAY_MS, 10]),
  hertz('tone', 'tone', [20, 20_000, 9000]),
  mixParam(0.3),
]

/**
A Schroeder-Moorer reverb in the Freeverb layout, as tBand has used, with
a size, a decay in seconds, pre-delay and a plate mode that smears the
attack through extra diffusers first.
*/
export class Reverb extends BaseEffect {
  private readonly combs: [Comb[], Comb[]]
  private readonly allpasses: [Allpass[], Allpass[]]
  private readonly diffusers: Allpass[]
  private readonly predelay: Line
  private readonly tones = [new Tone(), new Tone()]
  private sizeApplied = -1

  constructor(context: FxContext) {
    super('reverb', REVERB_PARAMS, context)
    const scale = this.sampleRate / 44_100
    const make = (offset: number) => ({
      combs: COMB_SIZES.map(
        (length) =>
          new Comb(
            Math.round((length + offset) * scale),
            Math.round((length + offset) * scale * MAX_SIZE)
          )
      ),
      allpasses: ALLPASS_SIZES.map(
        (length) => new Allpass(Math.round((length + offset) * scale))
      ),
    })
    const left = make(0)
    const right = make(SPREAD)
    this.combs = [left.combs, right.combs]
    this.allpasses = [left.allpasses, right.allpasses]
    this.diffusers = PLATE_DIFFUSERS.map(
      (length) => new Allpass(Math.round(length * scale))
    )
    this.predelay = new Line((this.sampleRate * MAX_PREDELAY_MS) / 1000 + 2)
  }

  protected override ringSeconds(): number {
    return this.now['decay']! * 1.2 + this.now['predelay']! / 1000
  }

  protected run(buffer: Float32Array, start: number, count: number): void {
    const { now, sampleRate } = this
    const size = 0.6 + now['size']! * (MAX_SIZE - 0.6)
    if (Math.abs(size - this.sizeApplied) > 0.002) {
      this.sizeApplied = size
      for (const comb of this.combs.flat()) {
        comb.length = Math.max(1, Math.round(comb.base * size))
      }
    }

    const plate = this.choice('mode') === 'plate'
    const decay = now['decay']!
    // Each comb loses 60 dB over the decay time.
    const feedback = this.combs.map((side) =>
      side.map((comb) => 10 ** ((-3 * comb.length) / sampleRate / decay))
    )
    const damping = now['damping']! * (plate ? 0.6 : 0.9)
    const delay = (now['predelay']! / 1000) * sampleRate
    const tone = toneCoefficient(now['tone']!, sampleRate)
    const mix = now['mix']!
    const wetGain = Math.sin((mix * Math.PI) / 2)
    const dryGain = Math.cos((mix * Math.PI) / 2)
    for (let frame = start; frame < start + count; frame++) {
      const left = buffer[frame * 2]!
      const right = buffer[frame * 2 + 1]!
      this.predelay.write((left + right) * 0.5)
      let input = delay < 1 ? (left + right) * 0.5 : this.predelay.read(delay)
      input *= 0.06
      if (plate) {
        for (const diffuser of this.diffusers) {
          input = diffuser.process(input, 0.7)
        }
      }

      for (let side = 0; side < 2; side++) {
        const combs = this.combs[side as 0 | 1]
        const gains = feedback[side]!
        let sum = 0
        for (const [index, comb] of combs.entries()) {
          sum += comb.process(input, gains[index]!, damping)
        }

        for (const allpass of this.allpasses[side as 0 | 1]) {
          sum = allpass.process(sum)
        }

        const wet = this.tones[side]!.process(sum, tone)
        buffer[frame * 2 + side] =
          buffer[frame * 2 + side]! * dryGain + wet * wetGain
      }
    }
  }

  protected clear(): void {
    for (const unit of [
      ...this.combs.flat(),
      ...this.allpasses.flat(),
      ...this.diffusers,
    ]) {
      unit.clear()
    }

    this.predelay.clear()
    for (const tone of this.tones) {
      tone.clear()
    }
  }
}

// Delay

const MAX_DELAY_SECONDS = 4

export const DELAY_PARAMS: readonly FxParam[] = [
  choice('sync', 'sync', DELAY_DIVISIONS, '1/8.'),
  milliseconds('time', 'time', [1, 2000, 375]),
  number('feedback', 'fdbk', [0, 0.95, 0.4]),
  choice('pingpong', 'ping', ['off', 'on'], 'off'),
  hertz('tone', 'tone', [20, 20_000, 5000]),
  number('wobble', 'wobble', [0, 1, 0]),
  mixParam(0.3),
]

/**
A stereo echo, its time in milliseconds or a note length at the tempo,
each repeat a little darker, bouncing between the sides with `pingpong`,
and drifting like tape with `wobble`.
*/
export class Delay extends BaseEffect {
  private readonly lines: [Line, Line]
  private readonly tones = [new Tone(), new Tone()]
  private readonly loopTones = [new Tone(), new Tone()]
  /**
  From one repeat to the next, and how much sooner than that they are heard.
  */
  private loopFrames = -1
  private earlyFrames = 0
  private wobblePhase = 0
  private compensation = 0

  constructor(context: FxContext) {
    super('delay', DELAY_PARAMS, context)
    const length = this.sampleRate * MAX_DELAY_SECONDS + 4
    this.lines = [new Line(length), new Line(length)]
  }

  /**
  Seconds sooner to play every echo, for a hub that hears its send this much
  late: a synced echo then still lands on the beat. The repeats stay as far
  apart as they were.
  */
  setCompensation(seconds: number): void {
    this.compensation = Math.max(0, seconds)
  }

  /**
  The time to the first echo now, in seconds, after compensation.
  */
  get seconds(): number {
    return Math.max(0.001, this.repeatSeconds - this.compensation)
  }

  /**
  Seconds from one repeat to the next.
  */
  private get repeatSeconds(): number {
    const sync = this.choice('sync')
    const time =
      sync === 'off'
        ? this.now['time']! / 1000
        : divisionSeconds(sync as Division, this.tempo)
    return Math.min(MAX_DELAY_SECONDS - 0.01, Math.max(0.001, time))
  }

  protected override ringSeconds(): number {
    const feedback = Math.max(0.001, this.now['feedback']!)
    // Repeats until they are 80 dB down.
    return this.repeatSeconds * (1 + Math.log(1e-4) / Math.log(feedback))
  }

  protected run(buffer: Float32Array, start: number, count: number): void {
    const { now, sampleRate } = this
    const loopTarget = this.repeatSeconds * sampleRate
    const earlyTarget = loopTarget - this.seconds * sampleRate
    if (this.loopFrames < 0) {
      this.loopFrames = loopTarget
      this.earlyFrames = earlyTarget
    }

    const feedback = now['feedback']!
    const pingpong = this.choice('pingpong') === 'on'
    const tone = toneCoefficient(now['tone']!, sampleRate)
    const wobble = now['wobble']!
    const mix = now['mix']!
    const wetGain = Math.min(1, mix * 2)
    const dryGain = Math.min(1, (1 - mix) * 2)
    // Glide to a new time, as a tape delay's head would, instead of jumping.
    const glide = smoothing(0.05, sampleRate)
    const wobbleStep = 0.7 / sampleRate
    const [left, right] = this.lines
    for (let frame = start; frame < start + count; frame++) {
      this.loopFrames += (loopTarget - this.loopFrames) * glide
      this.earlyFrames += (earlyTarget - this.earlyFrames) * glide
      let delay = this.loopFrames
      if (wobble > 0) {
        this.wobblePhase += wobbleStep
        if (this.wobblePhase >= 1) {
          this.wobblePhase -= 1
        }

        delay +=
          wobble *
          sampleRate *
          0.003 *
          (Math.sin(2 * Math.PI * this.wobblePhase) +
            0.4 * Math.sin(2 * Math.PI * this.wobblePhase * 3.1))
      }

      const heard = Math.max(1, delay - this.earlyFrames)
      const echoLeft = this.tones[0]!.process(left.read(heard), tone)
      const echoRight = this.tones[1]!.process(right.read(heard), tone)
      const backLeft = this.loopTones[0]!.process(left.read(delay), tone)
      const backRight = this.loopTones[1]!.process(right.read(delay), tone)
      const inLeft = buffer[frame * 2]!
      const inRight = buffer[frame * 2 + 1]!
      if (pingpong) {
        left.write((inLeft + inRight) * 0.5 + backRight * feedback)
        right.write(backLeft * feedback)
      } else {
        left.write(inLeft + backLeft * feedback)
        right.write(inRight + backRight * feedback)
      }

      buffer[frame * 2] = inLeft * dryGain + echoLeft * wetGain
      buffer[frame * 2 + 1] = inRight * dryGain + echoRight * wetGain
    }
  }

  protected clear(): void {
    for (const line of this.lines) {
      line.clear()
    }

    for (const tone of [...this.tones, ...this.loopTones]) {
      tone.clear()
    }

    this.loopFrames = -1
  }
}

// Filter

export const FILTER_PARAMS: readonly FxParam[] = [
  choice(
    'mode',
    'mode',
    ['lowpass', 'highpass', 'bandpass', 'notch', 'ladder'],
    'lowpass'
  ),
  hertz('cutoff', 'cutoff', [20, 20_000, 20_000]),
  number('resonance', 'reso', [0, 1, 0.1]),
  number('drive', 'drive', [0, 1, 0]),
  choice('lfo', 'lfo', LFO_DIVISIONS, 'off'),
  number('depth', 'depth', [0, 4, 1], {
    text: (value) => `${Math.round(value * 10) / 10} oct`,
  }),
  mixParam(1),
]

/**
A resonant filter to sweep: 12 dB low-pass, high-pass, band-pass or
notch, or the 24 dB ladder low-pass, with drive into it and an LFO locked
to the beat that moves the cutoff up to four octaves.
*/
export class Filter extends BaseEffect {
  private readonly svf: [StateVariableFilter, StateVariableFilter]
  private readonly ladder: [LadderFilter, LadderFilter]

  constructor(context: FxContext) {
    super('filter', FILTER_PARAMS, context)
    this.svf = [
      new StateVariableFilter(this.sampleRate),
      new StateVariableFilter(this.sampleRate),
    ]
    this.ladder = [
      new LadderFilter(this.sampleRate),
      new LadderFilter(this.sampleRate),
    ]
  }

  /**
  The cutoff now, in hertz, with the LFO's movement.
  */
  get cutoff(): number {
    const base = this.now['cutoff']!
    const lfo = this.choice('lfo')
    if (lfo === 'off') {
      return base
    }

    const phase = this.beat / DIVISIONS[lfo as Division]
    const swing = -Math.cos(2 * Math.PI * (phase - Math.floor(phase)))
    return Math.min(
      20_000,
      Math.max(20, base * 2 ** (swing * this.now['depth']! * 0.5))
    )
  }

  protected override changed(key: string): void {
    if (key === 'mode') {
      this.clear()
    }
  }

  protected run(buffer: Float32Array, start: number, count: number): void {
    const { now } = this
    const mode = this.choice('mode')
    const { cutoff } = this
    const resonance = now['resonance']!
    const drive = now['drive']!
    const gain = 1 + drive * 4
    const mix = now['mix']!
    for (let frame = start; frame < start + count; frame++) {
      for (let side = 0; side < 2; side++) {
        const index = frame * 2 + side
        const input = buffer[index]!
        let output: number
        if (mode === 'ladder') {
          output = this.ladder[side as 0 | 1].process(
            input,
            cutoff,
            resonance,
            drive
          )
        } else {
          const driven =
            drive > 0 ? fastTanh(input * gain) / fastTanh(gain) : input
          output = this.svf[side as 0 | 1].process(
            driven,
            cutoff,
            resonance,
            mode as 'lowpass' | 'highpass' | 'bandpass' | 'notch'
          )
        }

        buffer[index] = input + (output - input) * mix
      }
    }
  }

  protected clear(): void {
    for (const unit of [...this.svf, ...this.ladder]) {
      unit.reset()
    }
  }
}

// Drive

export const DRIVE_PARAMS: readonly FxParam[] = [
  choice('character', 'type', ['soft', 'tape', 'fold'], 'soft'),
  number('amount', 'amount', [0, 1, 0.3]),
  hertz('tone', 'tone', [20, 20_000, 12_000]),
  mixParam(1),
]

const TYPICAL = 0.25

const shape = (character: string, value: number): number => {
  switch (character) {
    case 'tape': {
      // Leans one way, so it adds even harmonics like tape does.
      const rounded = fastTanh(value)
      return (rounded + 0.15 * rounded * rounded) * 0.87
    }

    case 'fold': {
      return Math.sin(value)
    }

    default: {
      return fastTanh(value)
    }
  }
}

/**
Saturation: `soft` rounds the peaks off, `tape` leans to one side for
warmth, `fold` folds loud peaks back for a hard, metallic edge. The level
stays about the same as the amount goes up; `tone` softens the fizz.
*/
export class Drive extends BaseEffect {
  private readonly tones = [new Tone(), new Tone()]
  // A gentle high-pass after the shaper takes out the offset tape leaves.
  private readonly blockers = [0, 0, 0, 0]

  constructor(context: FxContext) {
    super('drive', DRIVE_PARAMS, context)
  }

  protected run(buffer: Float32Array, start: number, count: number): void {
    const { now, sampleRate } = this
    const character = this.choice('character')
    const gain = 1 + now['amount']! * 24
    // Turned back down so a sound at a typical level (about -12 dB) comes
    // out as loud as it went in, whatever the amount.
    const level =
      character === 'fold'
        ? 1 / (1 + now['amount']! * 1.5)
        : TYPICAL / Math.abs(shape(character, TYPICAL * gain))
    const tone = toneCoefficient(now['tone']!, sampleRate)
    const mix = now['mix']!
    const pole = 1 - (2 * Math.PI * 10) / sampleRate
    for (let frame = start; frame < start + count; frame++) {
      for (let side = 0; side < 2; side++) {
        const index = frame * 2 + side
        const input = buffer[index]!
        const shaped = shape(character, input * gain) * level
        const previousIn = this.blockers[side * 2]!
        const previousOut = this.blockers[side * 2 + 1]!
        const blocked = shaped - previousIn + pole * previousOut
        this.blockers[side * 2] = shaped
        this.blockers[side * 2 + 1] = Math.abs(blocked) < 1e-20 ? 0 : blocked
        const output = this.tones[side]!.process(blocked, tone)
        buffer[index] = input + (output - input) * mix
      }
    }
  }

  protected clear(): void {
    this.blockers.fill(0)
    for (const tone of this.tones) {
      tone.clear()
    }
  }
}

// Compressor

export const COMPRESSOR_PARAMS: readonly FxParam[] = [
  decibels('threshold', 'thresh', [-60, 0, -18]),
  number('ratio', 'ratio', [1, 20, 4], {
    text: (value) => `${Math.round(value * 10) / 10}:1`,
    curve: 'log',
  }),
  milliseconds('attack', 'attack', [0.1, 100, 10]),
  milliseconds('release', 'release', [10, 1000, 120]),
  decibels('makeup', 'makeup', [0, 24, 0]),
  choice('listen', 'listen', ['input', 'sidechain'], 'input'),
  mixParam(1),
]

const KNEE_DB = 6
const toDecibels = (level: number): number =>
  20 * Math.log10(Math.max(level, 1e-9))

/**
A compressor with a soft knee. With `listen` on `sidechain` it turns the
input down when the sidechain is loud, as for a bass ducking under a kick;
`reduction` is how far it is turning down now, for a meter.
*/
export class Compressor extends BaseEffect {
  /**
  Decibels of gain reduction now, 0 or below.
  */
  reduction = 0
  private envelope = 0

  constructor(context: FxContext) {
    super('compressor', COMPRESSOR_PARAMS, context)
  }

  protected run(
    buffer: Float32Array,
    start: number,
    count: number,
    sidechain: Float32Array | undefined
  ): void {
    const { now, sampleRate } = this
    const listen =
      sidechain && this.choice('listen') === 'sidechain' ? sidechain : buffer
    const attack = Math.exp(-1000 / (now['attack']! * sampleRate))
    const release = Math.exp(-1000 / (now['release']! * sampleRate))
    const threshold = now['threshold']!
    const slope = 1 / now['ratio']! - 1
    const makeup = 10 ** (now['makeup']! / 20)
    const mix = now['mix']!
    let reduction = 0
    for (let frame = start; frame < start + count; frame++) {
      const level = Math.max(
        Math.abs(listen[frame * 2] ?? 0),
        Math.abs(listen[frame * 2 + 1] ?? 0)
      )
      const coefficient = level > this.envelope ? attack : release
      this.envelope = level + (this.envelope - level) * coefficient
      const over = toDecibels(this.envelope) - threshold
      let change = 0
      if (over > KNEE_DB / 2) {
        change = slope * over
      } else if (over > -KNEE_DB / 2) {
        change = (slope * (over + KNEE_DB / 2) ** 2) / (2 * KNEE_DB)
      }

      reduction = change
      const gain = 10 ** (change / 20) * makeup
      for (let side = 0; side < 2; side++) {
        const index = frame * 2 + side
        const input = buffer[index]!
        buffer[index] = input + (input * gain - input) * mix
      }
    }

    this.reduction = reduction
  }

  protected clear(): void {
    this.envelope = 0
    this.reduction = 0
  }
}

// Duck

export const DUCK_PARAMS: readonly FxParam[] = [
  number('depth', 'depth', [0, 1, 0.7]),
  decibels('threshold', 'thresh', [-60, 0, -30]),
  milliseconds('attack', 'attack', [0.5, 50, 3]),
  milliseconds('release', 'release', [20, 1000, 180]),
  choice('shape', 'shape', DUCK_SHAPES, 'follow'),
]

/**
Pumping: the sound dips when the sidechain hits (a kick, usually) and
swells back. `follow` tracks the sidechain's level; a note length instead
starts a fixed dip at each hit that recovers over that length, so the
pump keeps time even with a soft kick. `trigger` starts one by hand, for
an app that knows when its kick plays without sending its audio.
*/
export class Duck extends BaseEffect {
  private envelope = 0
  private armed = true
  /**
  Seconds into the current fixed dip, or infinity when none is running.
  */
  private dipAt = Infinity
  private gain = 1

  constructor(context: FxContext) {
    super('duck', DUCK_PARAMS, context)
  }

  /**
  Start a dip now, as if the sidechain had hit.
  */
  trigger(): void {
    this.dipAt = 0
  }

  protected run(
    buffer: Float32Array,
    start: number,
    count: number,
    sidechain: Float32Array | undefined
  ): void {
    const { now, sampleRate } = this
    const shapeName = this.choice('shape')
    const depth = now['depth']!
    const threshold = 10 ** (now['threshold']! / 20)
    const attack = Math.exp(-1000 / (now['attack']! * sampleRate))
    const release = Math.exp(-1000 / (now['release']! * sampleRate))
    const length =
      shapeName === 'follow'
        ? 0
        : divisionSeconds(shapeName as Division, this.tempo)
    const glide = smoothing(now['attack']! / 1000, sampleRate)
    for (let frame = start; frame < start + count; frame++) {
      const level = sidechain
        ? Math.max(
            Math.abs(sidechain[frame * 2] ?? 0),
            Math.abs(sidechain[frame * 2 + 1] ?? 0)
          )
        : 0
      let target: number
      if (shapeName === 'follow') {
        const coefficient = level > this.envelope ? attack : release
        this.envelope = level + (this.envelope - level) * coefficient
        const amount = Math.min(1, this.envelope / threshold)
        target = 1 - depth * amount
        if (this.dipAt < Infinity) {
          // A dip started by hand still recovers over the release.
          const progress = (this.dipAt * 1000) / now['release']!
          target = Math.min(target, 1 - depth * Math.max(0, 1 - progress))
          this.dipAt = progress >= 1 ? Infinity : this.dipAt + 1 / sampleRate
        }
      } else {
        if (level >= threshold && this.armed) {
          this.dipAt = 0
          this.armed = false
        } else if (level < threshold * 0.5) {
          this.armed = true
        }

        if (this.dipAt < length) {
          const progress = this.dipAt / length
          target = 1 - depth * (1 - progress) ** 2
          this.dipAt += 1 / sampleRate
        } else {
          target = 1
        }
      }

      // The attack eases each dip in, so it doesn't click.
      this.gain += (target - this.gain) * (target < this.gain ? glide : 1)
      buffer[frame * 2] = buffer[frame * 2]! * this.gain
      buffer[frame * 2 + 1] = buffer[frame * 2 + 1]! * this.gain
    }
  }

  protected clear(): void {
    this.envelope = 0
    this.armed = true
    this.dipAt = Infinity
    this.gain = 1
  }
}

// EQ

export const EQ_PARAMS: readonly FxParam[] = [
  number('lowFreq', 'low Hz', [20, 1000, 100], {
    text: hertzText,
    curve: 'log',
  }),
  decibels('low', 'low', [-18, 18, 0]),
  number('midFreq', 'mid Hz', [100, 10_000, 1000], {
    text: hertzText,
    curve: 'log',
  }),
  decibels('mid', 'mid', [-18, 18, 0]),
  number('midQ', 'mid Q', [0.3, 8, 0.8], {
    text: (value) => `Q ${Math.round(value * 10) / 10}`,
    curve: 'log',
  }),
  number('highFreq', 'high Hz', [1000, 20_000, 8000], {
    text: hertzText,
    curve: 'log',
  }),
  decibels('high', 'high', [-18, 18, 0]),
  decibels('tilt', 'tilt', [-6, 6, 0]),
]

const TILT_HERTZ = 1000

/**
Three bands (a low shelf, a mid bell and a high shelf) and a tilt that
leans the whole sound darker or brighter around 1 kHz.
*/
export class Eq extends BaseEffect {
  private readonly bands = [
    new Biquad(this.sampleRate),
    new Biquad(this.sampleRate),
    new Biquad(this.sampleRate),
    new Biquad(this.sampleRate),
    new Biquad(this.sampleRate),
  ]

  private applied = ''

  constructor(context: FxContext) {
    super('eq', EQ_PARAMS, context)
  }

  protected run(buffer: Float32Array, start: number, count: number): void {
    const { now } = this
    const key = EQ_PARAMS.map((param) => now[param.key]).join(',')
    if (key !== this.applied) {
      this.applied = key
      const [low, mid, high, tiltLow, tiltHigh] = this.bands
      low!.set('lowshelf', now['lowFreq']!, now['low']!, 0.707)
      mid!.set('bell', now['midFreq']!, now['mid']!, now['midQ']!)
      high!.set('highshelf', now['highFreq']!, now['high']!, 0.707)
      tiltLow!.set('lowshelf', TILT_HERTZ, -now['tilt']! / 2, 0.5)
      tiltHigh!.set('highshelf', TILT_HERTZ, now['tilt']! / 2, 0.5)
    }

    const active = this.bands.filter(
      (_, index) => now[['low', 'mid', 'high', 'tilt', 'tilt'][index]!] !== 0
    )
    if (active.length === 0) {
      return
    }

    for (let frame = start; frame < start + count; frame++) {
      for (let side = 0; side < 2; side++) {
        let value = buffer[frame * 2 + side]!
        for (const band of active) {
          value = band.process(value, side)
        }

        buffer[frame * 2 + side] = value
      }
    }
  }

  protected clear(): void {
    for (const band of this.bands) {
      band.clear()
    }
  }
}

// Crush

export const CRUSH_PARAMS: readonly FxParam[] = [
  number('bits', 'bits', [1, 16, 8], {
    text: (value) => `${Math.round(value)} bit`,
    step: 1,
  }),
  number('rate', 'rate', [500, 44_100, 11_025], {
    text: hertzText,
    curve: 'log',
  }),
  mixParam(1),
]

/**
Fewer bits and a lower sample rate, held from one sample to the next, for
the gritty sound of early samplers and game consoles.
*/
export class Crush extends BaseEffect {
  private phase = 1
  private readonly held = [0, 0]

  constructor(context: FxContext) {
    super('crush', CRUSH_PARAMS, context)
  }

  protected run(buffer: Float32Array, start: number, count: number): void {
    const { now, sampleRate } = this
    const levels = 2 ** (Math.round(now['bits']!) - 1)
    const step = Math.min(1, now['rate']! / sampleRate)
    const mix = now['mix']!
    for (let frame = start; frame < start + count; frame++) {
      this.phase += step
      if (this.phase >= 1) {
        this.phase -= 1
        for (let side = 0; side < 2; side++) {
          const input = buffer[frame * 2 + side]!
          this.held[side] = Math.round(input * levels) / levels
        }
      }

      for (let side = 0; side < 2; side++) {
        const index = frame * 2 + side
        const input = buffer[index]!
        buffer[index] = input + (this.held[side]! - input) * mix
      }
    }
  }

  protected clear(): void {
    this.phase = 1
    this.held.fill(0)
  }
}

// The registry

export const EFFECT_KINDS = [
  'reverb',
  'delay',
  'filter',
  'drive',
  'compressor',
  'duck',
  'eq',
  'crush',
] as const
export type EffectKind = (typeof EFFECT_KINDS)[number]

/**
Every effect's settings, by kind, for a screen to list before making one.
*/
export const EFFECT_PARAMS: Readonly<Record<EffectKind, readonly FxParam[]>> = {
  reverb: REVERB_PARAMS,
  delay: DELAY_PARAMS,
  filter: FILTER_PARAMS,
  drive: DRIVE_PARAMS,
  compressor: COMPRESSOR_PARAMS,
  duck: DUCK_PARAMS,
  eq: EQ_PARAMS,
  crush: CRUSH_PARAMS,
}

export const isEffectKind = (value: unknown): value is EffectKind =>
  typeof value === 'string' &&
  (EFFECT_KINDS as readonly string[]).includes(value)

/**
A new effect of `kind`, with its settings at their defaults.
*/
export const createEffect = (kind: EffectKind, context: FxContext): Effect => {
  switch (kind) {
    case 'reverb': {
      return new Reverb(context)
    }

    case 'delay': {
      return new Delay(context)
    }

    case 'filter': {
      return new Filter(context)
    }

    case 'drive': {
      return new Drive(context)
    }

    case 'compressor': {
      return new Compressor(context)
    }

    case 'duck': {
      return new Duck(context)
    }

    case 'eq': {
      return new Eq(context)
    }

    case 'crush': {
      return new Crush(context)
    }
  }
}

// Chains

/**
The version of the chain format this code writes.
*/
export const CHAIN_VERSION = 1

export type SlotSpec = {
  effect: EffectKind
  bypass?: boolean
  /**
  Settings that differ from the defaults, by key.
  */
  params?: Record<string, FxValue>
}

/**
A chain as saved: plain JSON, with only the settings that differ from the
defaults.
*/
export type ChainSpec = {
  version: number
  name?: string
  slots: SlotSpec[]
}

export type ChainSlot = {
  readonly effect: Effect
  bypass: boolean
}

/**
Effects run one after another. Bypassed slots pass the sound through;
`tail` says how long the chain still rings, so a renderer can stop
processing a silent chain.
*/
export class Chain {
  name: string | undefined
  readonly slots: ChainSlot[] = []
  private readonly context: FxContext

  constructor(context: FxContext, spec?: ChainSpec) {
    this.context = { ...context }
    if (!spec) {
      return
    }

    this.name = spec.name
    for (const slot of spec.slots) {
      const added = this.add(slot.effect)
      added.bypass = slot.bypass ?? false
      for (const [key, value] of Object.entries(slot.params ?? {})) {
        added.effect.set(key, value)
      }

      added.effect.reset()
    }
  }

  /**
  Add an effect at `index` (default the end) and return its slot.
  */
  add(kind: EffectKind, index = this.slots.length): ChainSlot {
    const effect = createEffect(kind, this.context)
    const slot = { effect, bypass: false }
    this.slots.splice(Math.min(Math.max(0, index), this.slots.length), 0, slot)
    return slot
  }

  remove(index: number): void {
    this.slots.splice(index, 1)
  }

  /**
  Move the slot at `from` to `to`.
  */
  move(from: number, to: number): void {
    const [slot] = this.slots.splice(from, 1)
    if (slot) {
      this.slots.splice(Math.min(Math.max(0, to), this.slots.length), 0, slot)
    }
  }

  /**
  Frames of delay the chain adds.
  */
  get latency(): number {
    return this.slots.reduce(
      (total, slot) => total + (slot.bypass ? 0 : slot.effect.latency),
      0
    )
  }

  process(
    buffer: Float32Array,
    frames = buffer.length / 2,
    sidechain?: Float32Array
  ): void {
    for (const slot of this.slots) {
      if (!slot.bypass) {
        slot.effect.process(buffer, frames, sidechain)
      }
    }
  }

  setTempo(tempo: number): void {
    this.context.tempo = tempo
    for (const slot of this.slots) {
      slot.effect.setTempo(tempo)
    }
  }

  setBeat(beat: number): void {
    for (const slot of this.slots) {
      slot.effect.setBeat(beat)
    }
  }

  tail(): number {
    let longest = 0
    for (const slot of this.slots) {
      if (!slot.bypass) {
        longest = Math.max(longest, slot.effect.tail())
      }
    }

    return longest
  }

  reset(): void {
    for (const slot of this.slots) {
      slot.effect.reset()
    }
  }

  // `JSON.stringify` looks for this name.
  // eslint-disable-next-line @typescript-eslint/naming-convention
  toJSON(): ChainSpec {
    return {
      version: CHAIN_VERSION,
      ...(this.name !== undefined && { name: this.name }),
      slots: this.slots.map(({ effect, bypass }) => {
        const params: Record<string, FxValue> = {}
        const values = effect.values()
        for (const param of effect.params) {
          if (values[param.key] !== param.default) {
            params[param.key] = values[param.key]!
          }
        }

        return {
          effect: effect.kind,
          ...(bypass && { bypass }),
          ...(Object.keys(params).length > 0 && { params }),
        }
      }),
    }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseSetting = (param: FxParam, setting: unknown): FxValue | string[] => {
  if (param.kind === 'choice') {
    return typeof setting === 'string' && param.choices.includes(setting)
      ? setting
      : [`${param.key} must be one of ${param.choices.join(', ')}`]
  }

  return typeof setting === 'number' && Number.isFinite(setting)
    ? clampParam(param, setting)
    : [`${param.key} must be a number`]
}

const parseSlot = (
  raw: unknown,
  where: string,
  problems: string[]
): SlotSpec | undefined => {
  if (!isRecord(raw)) {
    problems.push(`${where} isn't an object`)
    return undefined
  }

  const kind = raw['effect']
  if (!isEffectKind(kind)) {
    problems.push(
      `${where} has an unknown effect; use one of ${EFFECT_KINDS.join(', ')}`
    )
    return undefined
  }

  const slot: SlotSpec = { effect: kind }
  if (raw['bypass'] === true) {
    slot.bypass = true
  } else if (raw['bypass'] !== undefined && raw['bypass'] !== false) {
    problems.push(`${where} bypass must be true or false`)
  }

  const given = raw['params']
  if (given === undefined) {
    return slot
  }

  if (!isRecord(given)) {
    problems.push(`${where} params must be an object`)
    return slot
  }

  const params: Record<string, FxValue> = {}
  for (const [key, setting] of Object.entries(given)) {
    const param = EFFECT_PARAMS[kind].find((each) => each.key === key)
    if (!param) {
      problems.push(`${where} ${kind} has no setting called ${key}`)
      continue
    }

    // JSON writes NaN as null. Neither says anything about the setting, so
    // it goes back to its default.
    if (
      param.kind === 'number' &&
      (setting === null || Number.isNaN(setting))
    ) {
      continue
    }

    const parsed = parseSetting(param, setting)
    if (Array.isArray(parsed)) {
      problems.push(...parsed.map((problem) => `${where} ${problem}`))
    } else {
      params[key] = parsed
    }
  }

  if (Object.keys(params).length > 0) {
    slot.params = params
  }

  return slot
}

/**
A chain from JSON as saved, checked: unknown effects and settings are
left out, numbers clamped into range, and a number saved as null or NaN
goes back to its default without a word. `problems` says what was wrong in
words; the chain that comes back is always safe to load.
*/
export const parseChain = (
  value: unknown
): { chain: ChainSpec; problems: string[] } => {
  const problems: string[] = []
  const chain: ChainSpec = { version: CHAIN_VERSION, slots: [] }
  if (!isRecord(value)) {
    return { chain, problems: ['A chain must be an object'] }
  }

  const { version, name, slots } = value
  if (
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1
  ) {
    problems.push("Its version isn't a whole number from 1 up")
  } else if (version > CHAIN_VERSION) {
    problems.push(
      'It was saved by a newer version, so some settings may be missing'
    )
  }

  if (typeof name === 'string' && name.trim() !== '') {
    chain.name = name.trim().slice(0, 40)
  }

  if (!Array.isArray(slots)) {
    problems.push('It has no list of slots')
    return { chain, problems }
  }

  for (const [index, raw] of (slots as unknown[]).entries()) {
    const slot = parseSlot(raw, `Slot ${index + 1}`, problems)
    if (slot) {
      chain.slots.push(slot)
    }
  }

  return { chain, problems }
}

// Offline

export type ApplyChainOptions = FxContext & {
  /**
  Keep going after the sound ends until the chain has died away, so a
  reverb or echo isn't cut off. Default true.
  */
  tail?: boolean
  /**
  The longest tail to add, in seconds. Default 10.
  */
  maxTail?: number
}

/**
Run a whole sound (interleaved stereo) through a chain, as an export
does, and return the result with the chain's tail added. The sound
passed in isn't changed.
*/
export const applyChain = (
  audio: Float32Array,
  chain: ChainSpec | Chain,
  options: ApplyChainOptions
): Float32Array => {
  const running = chain instanceof Chain ? chain : new Chain(options, chain)
  if (options.tempo !== undefined) {
    running.setTempo(options.tempo)
  }

  const block = 512
  const frames = audio.length / 2
  const output = new Float32Array(audio)
  for (let start = 0; start < frames; start += block) {
    const count = Math.min(block, frames - start)
    running.process(output.subarray(start * 2, (start + count) * 2), count)
  }

  if (options.tail === false) {
    return output
  }

  const limit = Math.round((options.maxTail ?? 10) * options.sampleRate)
  const tail: Float32Array[] = []
  let added = 0
  while (added < limit && running.tail() > 0) {
    const count = Math.min(block, limit - added)
    const silence = new Float32Array(count * 2)
    running.process(silence, count)
    tail.push(silence)
    added += count
  }

  if (added === 0) {
    return output
  }

  const result = new Float32Array(output.length + added * 2)
  result.set(output)
  let at = output.length
  for (const part of tail) {
    result.set(part, at)
    at += part.length
  }

  return result
}

// Looks

/**
A ready-made sound for a whole jam: how much each stem sends to the two
shared buses by default, and the chains on the Space (reverb) bus, the
Echo (delay) bus and the master.
*/
export type Look = {
  readonly name: string
  /**
  What it sounds like, in a few words.
  */
  readonly description: string
  /**
  Default send to Space and to Echo, 0 to 1.
  */
  readonly sendA: number
  readonly sendB: number
  readonly space: ChainSpec
  readonly echo: ChainSpec
  readonly master: ChainSpec
}

const slots = (...list: SlotSpec[]): ChainSpec => ({
  version: CHAIN_VERSION,
  slots: list,
})
const wet = { mix: 1 }

/**
Looks to step through: from no effects at all to a big room. On the buses
the effects are fully wet, since the dry sound comes from each stem.
*/
export const LOOKS: readonly Look[] = [
  {
    name: 'Dry',
    description: 'no effects',
    sendA: 0,
    sendB: 0,
    space: slots({ effect: 'reverb', params: wet }),
    echo: slots({ effect: 'delay', params: wet }),
    master: slots(),
  },
  {
    name: 'Room',
    description: 'a small room around everything',
    sendA: 0.25,
    sendB: 0,
    space: slots({
      effect: 'reverb',
      params: { ...wet, size: 0.3, decay: 0.8, damping: 0.5, predelay: 8 },
    }),
    echo: slots({ effect: 'delay', params: wet }),
    master: slots({
      effect: 'compressor',
      params: { threshold: -14, ratio: 2 },
    }),
  },
  {
    name: 'Dub',
    description: 'dark echoes that bounce and drift',
    sendA: 0.15,
    sendB: 0.35,
    space: slots({
      effect: 'reverb',
      params: { ...wet, mode: 'plate', decay: 2.5, tone: 5000 },
    }),
    echo: slots(
      {
        effect: 'delay',
        params: {
          ...wet,
          sync: '1/8.',
          feedback: 0.6,
          pingpong: 'on',
          tone: 2500,
          wobble: 0.3,
        },
      },
      { effect: 'filter', params: { mode: 'highpass', cutoff: 180 } }
    ),
    master: slots(
      { effect: 'eq', params: { low: 3, high: -2 } },
      { effect: 'compressor', params: { threshold: -16, ratio: 3 } }
    ),
  },
  {
    name: 'Lo-fi',
    description: 'crunchy, warm and a little worn',
    sendA: 0.2,
    sendB: 0.1,
    space: slots({
      effect: 'reverb',
      params: { ...wet, size: 0.4, decay: 1.2, tone: 4000 },
    }),
    echo: slots({
      effect: 'delay',
      params: { ...wet, sync: '1/4', wobble: 0.6 },
    }),
    master: slots(
      { effect: 'crush', params: { bits: 10, rate: 16_000, mix: 0.6 } },
      { effect: 'drive', params: { character: 'tape', amount: 0.35 } },
      { effect: 'filter', params: { mode: 'lowpass', cutoff: 7000 } }
    ),
  },
  {
    name: 'Wash',
    description: 'long shimmering tails',
    sendA: 0.45,
    sendB: 0.2,
    space: slots({
      effect: 'reverb',
      params: { ...wet, mode: 'plate', size: 0.9, decay: 7, predelay: 40 },
    }),
    echo: slots({
      effect: 'delay',
      params: { ...wet, sync: '1/4.', feedback: 0.55, pingpong: 'on' },
    }),
    master: slots({
      effect: 'compressor',
      params: { threshold: -18, ratio: 2 },
    }),
  },
  {
    name: 'Radio',
    description: 'thin and boxy, like an old speaker',
    sendA: 0.1,
    sendB: 0,
    space: slots({
      effect: 'reverb',
      params: { ...wet, size: 0.2, decay: 0.5 },
    }),
    echo: slots({ effect: 'delay', params: wet }),
    master: slots(
      {
        effect: 'filter',
        params: { mode: 'bandpass', cutoff: 1500, resonance: 0.3 },
      },
      { effect: 'drive', params: { amount: 0.5 } },
      { effect: 'compressor', params: { threshold: -24, ratio: 6, makeup: 6 } }
    ),
  },
  {
    name: 'Stadium',
    description: 'big, bright and punchy',
    sendA: 0.35,
    sendB: 0.1,
    space: slots({
      effect: 'reverb',
      params: { ...wet, size: 1, decay: 4, predelay: 30, tone: 12_000 },
    }),
    echo: slots({
      effect: 'delay',
      params: { ...wet, sync: '1/4', feedback: 0.3 },
    }),
    master: slots(
      { effect: 'eq', params: { low: 2, high: 3, mid: -1.5 } },
      { effect: 'compressor', params: { threshold: -20, ratio: 4, makeup: 3 } }
    ),
  },
]
