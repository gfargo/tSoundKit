import { noise } from './dsp.js'
import { noteFrequency } from './instrument.js'
import {
  cutoffHertz,
  DEFAULT_PATCH,
  envelopeSeconds,
  glideSeconds,
  lfoHertz,
  type LfoWave,
  type OscillatorWave,
  type Patch,
  vibratoSemitones,
} from './patches.js'

/**
The parts of a subtractive synthesizer, worked out a sample at a time so a
knob turned while notes ring is heard at once: band-limited oscillators,
envelopes, a four-pole ladder filter and a state-variable filter, an LFO,
and `PolySynth`, which puts them together into voices you play by note.

The sound itself, a `Patch`, lives in `patches`.
*/

// Building blocks

/**
A smooth curve from -1 to 1 that is close to `Math.tanh` and much cheaper,
for saturation inside per-sample loops.
*/
export const fastTanh = (x: number): number => {
  if (x > 3) {
    return 1
  }

  if (x < -3) {
    return -1
  }

  const square = x * x
  return (x * (27 + square)) / (27 + 9 * square)
}

/**
How much of the gap a one-pole smoother closes each sample, for a time
constant of `seconds`.
*/
export const smoothing = (seconds: number, sampleRate: number): number =>
  1 - Math.exp(-1 / Math.max(1, seconds * sampleRate))

/**
The correction that takes the alias out of a wave's jump (PolyBLEP).
`phase` and `increment` are in cycles, 0 to 1.
*/
export const blep = (phase: number, increment: number): number => {
  if (phase < increment) {
    const t = phase / increment
    return t + t - t * t - 1
  }

  if (phase > 1 - increment) {
    const t = (phase - 1) / increment
    return t * t + t + t + 1
  }

  return 0
}

const sawAt = (phase: number, increment: number): number =>
  2 * phase - 1 - blep(phase, increment)

/**
One sample of a wave at `phase` (0 to 1) moving `increment` cycles a
sample. `width` is the square wave's share high, 0.5 for a square and
toward 0.05 or 0.95 for a thin pulse. Saw and square are band-limited, so
high notes don't alias; the triangle's overtones are weak enough not to
need it.
*/
export const oscillator = (
  wave: OscillatorWave,
  phase: number,
  increment: number,
  width = 0.5
): number => {
  switch (wave) {
    case 'saw': {
      return sawAt(phase, increment)
    }

    case 'square': {
      // Two saws a width apart: their difference is a pulse with no offset.
      let other = phase - width
      if (other < 0) {
        other += 1
      }

      // Scaled so a thin pulse peaks at 1, as a square does.
      return (
        (sawAt(other, increment) - sawAt(phase, increment)) /
        (2 * Math.max(width, 1 - width))
      )
    }

    case 'triangle': {
      return 1 - 4 * Math.abs(phase - 0.5)
    }

    case 'sine': {
      return Math.sin(2 * Math.PI * phase)
    }
  }
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

export type EnvelopeStage = 'idle' | 'attack' | 'decay' | 'sustain' | 'release'

export type EnvelopeTimes = {
  /**
  Seconds to rise from silence to the top.
  */
  attack: number
  /**
  Seconds to fall most of the way to the sustain level.
  */
  decay: number
  /**
  The level held while the note is held, 0 to 1.
  */
  sustain: number
  /**
  Seconds to fall most of the way to silence after the note is let go.
  */
  release: number
}

/**
The steps a decay or release falls by, as time constants: after its time,
the gap is down to about 1% (-40 dB).
*/
const FALL_CONSTANTS = 4.6
/**
The attack aims past the top, as an analog envelope's capacitor does, so
it rises in a curve that still arrives on time.
*/
const ATTACK_TARGET = 1.25
const ATTACK_CONSTANTS = Math.log(ATTACK_TARGET / (ATTACK_TARGET - 1))

/**
An attack, decay, sustain and release envelope from 0 to 1. A new note
starts its attack from wherever the level is, so a note played again
before it has faded never clicks.
*/
export class Envelope {
  value = 0
  stage: EnvelopeStage = 'idle'
  private attackStep = 1
  private decayStep = 1
  private releaseStep = 1
  private sustainLevel = 1

  constructor(readonly sampleRate: number) {}

  /**
  Take new times, heard from the next sample: a turn of the knob reaches a
  note already playing.
  */
  set({ attack, decay, sustain, release }: EnvelopeTimes): void {
    const { sampleRate } = this
    this.attackStep = smoothing(attack / ATTACK_CONSTANTS, sampleRate)
    this.decayStep = smoothing(decay / FALL_CONSTANTS, sampleRate)
    this.releaseStep = smoothing(release / FALL_CONSTANTS, sampleRate)
    this.sustainLevel = clamp01(sustain)
  }

  get active(): boolean {
    return this.stage !== 'idle'
  }

  /**
  The note starts. `retrigger` false keeps a held envelope where it is, for
  a legato note that takes over from one still held.
  */
  gateOn(retrigger = true): void {
    if (
      !retrigger &&
      (this.stage === 'decay' ||
        this.stage === 'sustain' ||
        this.stage === 'attack')
    ) {
      return
    }

    this.stage = 'attack'
  }

  gateOff(): void {
    if (this.stage !== 'idle') {
      this.stage = 'release'
    }
  }

  /**
  Straight to silence, with no release.
  */
  reset(): void {
    this.stage = 'idle'
    this.value = 0
  }

  next(): number {
    switch (this.stage) {
      case 'attack': {
        this.value += (ATTACK_TARGET - this.value) * this.attackStep
        if (this.value >= 1) {
          this.value = 1
          this.stage = 'decay'
        }

        break
      }

      case 'decay': {
        this.value += (this.sustainLevel - this.value) * this.decayStep
        if (Math.abs(this.value - this.sustainLevel) < 1e-4) {
          this.value = this.sustainLevel
          this.stage = 'sustain'
        }

        break
      }

      case 'sustain': {
        // Follows the knob if it moves while the note is held.
        this.value += (this.sustainLevel - this.value) * this.decayStep
        break
      }

      case 'release': {
        this.value -= this.value * this.releaseStep
        if (this.value < 1e-5) {
          this.value = 0
          this.stage = 'idle'
        }

        break
      }

      case 'idle': {
        break
      }
    }

    return this.value
  }
}

/**
A four-pole (24 dB an octave) low-pass ladder filter with resonance that
rings toward self-oscillation at the top of its range. The four stages are
solved together with their feedback, so it tracks fast sweeps and stays in
tune, and the input is soft-clipped so high resonance growls rather than
bursts.
*/
export class LadderFilter {
  private readonly stages = [0, 0, 0, 0]

  constructor(readonly sampleRate: number) {}

  /**
  Filter one sample. `resonance` and `drive` run 0 to 1.
  */
  process(input: number, cutoff: number, resonance: number, drive = 0): number {
    const g = Math.tan(
      (Math.PI * Math.min(cutoff, this.sampleRate * 0.45)) / this.sampleRate
    )
    const gain = g / (1 + g)
    const { stages } = this
    const k = resonance * 3.95
    const g2 = gain * gain
    const total =
      g2 * gain * stages[0]! + g2 * stages[1]! + gain * stages[2]! + stages[3]!
    const sigma = total / (1 + g)
    const feedback = (input * (1 + drive * 0.5) - k * sigma) / (1 + k * g2 * g2)
    let x = fastTanh(feedback)
    for (let stage = 0; stage < 4; stage++) {
      const v = (x - stages[stage]!) * gain
      const y = v + stages[stage]!
      // A decaying filter's state shrinks toward subnormal numbers, which
      // the CPU handles many times slower; that small is silence.
      stages[stage] = Math.abs(y + v) < 1e-20 ? 0 : y + v
      x = y
    }

    // Resonance thins the low end; give some of it back.
    return x * (1 + resonance * 0.9)
  }

  reset(): void {
    this.stages.fill(0)
  }
}

export type SvfMode = 'lowpass' | 'highpass' | 'bandpass' | 'notch'

/**
A two-pole (12 dB an octave) state-variable filter, as low-pass,
high-pass, band-pass or notch, safe to sweep at audio rate (the
"topology-preserving" form).
*/
export class StateVariableFilter {
  private low = 0
  private band = 0

  constructor(readonly sampleRate: number) {}

  /**
  Filter one sample. `resonance` runs 0 (gentle) to 1 (ringing).
  */
  process(
    input: number,
    cutoff: number,
    resonance: number,
    mode: SvfMode = 'lowpass'
  ): number {
    const g = Math.tan(
      (Math.PI * Math.min(cutoff, this.sampleRate * 0.45)) / this.sampleRate
    )
    const k = 2 - 1.96 * clamp01(resonance)
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const a3 = g * a2
    const v3 = input - this.low
    const v1 = a1 * this.band + a2 * v3
    const v2 = this.low + a2 * this.band + a3 * v3
    this.band = Math.abs(2 * v1 - this.band) < 1e-20 ? 0 : 2 * v1 - this.band
    this.low = Math.abs(2 * v2 - this.low) < 1e-20 ? 0 : 2 * v2 - this.low
    switch (mode) {
      case 'lowpass': {
        return v2
      }

      case 'bandpass': {
        return v1
      }

      case 'highpass': {
        return input - k * v1 - v2
      }

      case 'notch': {
        return input - k * v1
      }
    }
  }

  reset(): void {
    this.low = 0
    this.band = 0
  }
}

/**
A low-frequency oscillator from -1 to 1. `random` holds a new random level
for each cycle (sample and hold).
*/
export class Lfo {
  wave: LfoWave = 'sine'
  /**
  Cycles a second.
  */
  rate = 4
  private phase = 0
  private held = 0
  private readonly random: () => number

  constructor(
    readonly sampleRate: number,
    seed = 1
  ) {
    this.random = noise(seed)
    this.held = this.random()
  }

  /**
  Start the cycle again from `phase` (0 to 1).
  */
  reset(phase = 0): void {
    this.phase = phase - Math.floor(phase)
  }

  next(): number {
    const { phase } = this
    let value: number
    switch (this.wave) {
      case 'sine': {
        value = Math.sin(2 * Math.PI * phase)
        break
      }

      case 'triangle': {
        value = 1 - 4 * Math.abs(((phase + 0.25) % 1) - 0.5)
        break
      }

      case 'square': {
        value = phase < 0.5 ? 1 : -1
        break
      }

      case 'saw': {
        value = 1 - 2 * phase
        break
      }

      case 'random': {
        value = this.held
        break
      }
    }

    this.phase += this.rate / this.sampleRate
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase)
      this.held = this.random()
    }

    return value
  }
}

// Voices

/**
How quickly each knob reaches a note already playing: quick enough to
follow a sweep, slow enough that a jump doesn't click.
*/
const KNOB_SECONDS = 0.012
/**
Octaves the filter envelope can move the cutoff at full amount.
*/
const ENV_OCTAVES = 6
const LFO_OCTAVES = 4
/**
How loud each voice is in the mix, so a chord of several voices leaves
room under a limiter.
*/
const VOICE_GAIN = 0.22
const MAX_DETUNE_CENTS = 50
/**
The quietest a note can play at full velocity sensitivity.
*/
const SOFTEST = 0.25

/**
The patch's continuous settings as voices hear them: each eases toward the
patch's value, so a turned knob never clicks.
*/
type Smoothed = {
  detune: number
  mix: number
  width: number
  sub: number
  noise: number
  cutoff: number
  resonance: number
  envAmount: number
  keyTrack: number
  drive: number
  lfoPitch: number
  lfoFilter: number
  lfoAmp: number
  lfoWidth: number
  volume: number
}

/**
What every voice shares for one sample, worked out once.
*/
type Frame = {
  /**
  Vibrato now, in cents.
  */
  vibrato: number
  /**
  How far the pitch wheel is bent, in cents, for the voices that follow it.
  */
  bend: number
  /**
  How each oscillator's pitch sits from the note's: detune, octave and
  semitones.
  */
  ratio1: number
  ratio2: number
  width: number
  /**
  Each oscillator's share of the mix.
  */
  gain1: number
  gain2: number
  /**
  The cutoff knob in hertz, before the envelope, LFO and keys move it.
  */
  cutoff: number
  lfoOctaves: number
  tremolo: number
  spread: number
}

const SMOOTHED_KEYS = [
  'detune',
  'mix',
  'width',
  'sub',
  'noise',
  'cutoff',
  'resonance',
  'envAmount',
  'keyTrack',
  'drive',
  'lfoPitch',
  'lfoFilter',
  'lfoAmp',
  'lfoWidth',
  'volume',
] as const satisfies ReadonlyArray<keyof Smoothed>

/**
One voice: two oscillators, a sub and noise, through a filter with its own
envelope, into an amp envelope. `PolySynth` plays them.
*/
export class SynthVoice {
  /**
  The note the voice plays (or last played).
  */
  note = -1
  /**
  Whether the note's key is down (or held by the sustain pedal).
  */
  gate = false
  /**
  Counts up with every note the synth starts, to find the oldest voice.
  */
  started = 0
  velocity = 1
  /**
  Whether the pitch wheel bends the note.
  */
  bends = true
  readonly amp: Envelope
  readonly filterEnvelope: Envelope
  private phase1 = 0
  private phase2 = 0
  private phaseSub = 0
  private frequency = 440
  private target = 440
  private glideStep = 1
  private readonly ladder: LadderFilter
  private readonly svf: StateVariableFilter
  private readonly noise: () => number
  /**
  Left and right gains for the voice's place in the stereo field.
  */
  private left = Math.SQRT1_2
  private right = Math.SQRT1_2
  private readonly pan: number
  private spreadFor = 0
  /**
  This voice's own small drift in pitch, in cents, scaled by the spread.
  */
  private readonly drift: number

  constructor(
    readonly sampleRate: number,
    readonly index = 0
  ) {
    this.amp = new Envelope(sampleRate)
    this.filterEnvelope = new Envelope(sampleRate)
    this.ladder = new LadderFilter(sampleRate)
    this.svf = new StateVariableFilter(sampleRate)
    this.noise = noise(0x9e_37 + index * 7919)
    // Alternate sides, further out for later voices: -1, 1, -0.5, 0.5, ...
    const side = index % 2 === 0 ? -1 : 1
    this.pan = side / (1 + Math.floor(index / 2) * 0.5)
    this.drift = ((index * 37) % 11) / 5 - 1
  }

  /**
  Whether the voice is making sound.
  */
  get sounding(): boolean {
    return this.amp.active
  }

  /**
  Start `note`. `from` is the pitch to glide from (a MIDI note), if the
  patch glides; `retrigger` false keeps the envelopes going, for legato.
  */
  start(
    note: number,
    velocity: number,
    {
      from,
      glide = 0,
      retrigger = true,
    }: { from?: number; glide?: number; retrigger?: boolean } = {}
  ): void {
    const silent = !this.amp.active
    this.note = note
    this.velocity = velocity
    this.gate = true
    this.target = noteFrequency(note)
    if (from !== undefined && glide > 0) {
      if (silent) {
        this.frequency = noteFrequency(from)
      }

      this.glideStep = smoothing(glide / 3, this.sampleRate)
    } else {
      this.frequency = this.target
      this.glideStep = 1
    }

    if (silent) {
      // From silence every note starts its waves in the same place, so
      // every hit sounds alike.
      this.phase1 = 0
      this.phase2 = 0
      this.phaseSub = 0
      this.ladder.reset()
      this.svf.reset()
    }

    this.amp.gateOn(retrigger)
    this.filterEnvelope.gateOn(retrigger)
  }

  release(): void {
    this.gate = false
    this.amp.gateOff()
    this.filterEnvelope.gateOff()
  }

  /**
  Straight to silence.
  */
  reset(): void {
    this.gate = false
    this.amp.reset()
    this.filterEnvelope.reset()
    this.ladder.reset()
    this.svf.reset()
  }

  /**
  Add one sample to `out[0]` (left) and `out[1]` (right).
  */
  tick(
    patch: Patch,
    knobs: Smoothed,
    frame: Frame,
    out: [number, number]
  ): void {
    const { sampleRate } = this
    this.frequency += (this.target - this.frequency) * this.glideStep

    // Pitch: vibrato and this voice's drift, then each oscillator's offset.
    const base =
      this.frequency *
      2 **
        ((frame.vibrato +
          (this.bends ? frame.bend : 0) +
          this.drift * frame.spread * 6) /
          1200)
    const increment1 = Math.min(0.45, (base * frame.ratio1) / sampleRate)
    const increment2 = Math.min(0.45, (base * frame.ratio2) / sampleRate)
    const incrementSub = increment1 / 2
    const { width } = frame

    let sound =
      oscillator(patch.wave1, this.phase1, increment1, width) * frame.gain1 +
      oscillator(patch.wave2, this.phase2, increment2, width) * frame.gain2
    if (knobs.sub > 0) {
      sound += knobs.sub * oscillator('square', this.phaseSub, incrementSub)
    }

    if (knobs.noise > 0) {
      sound += knobs.noise * this.noise()
    }

    this.phase1 += increment1
    if (this.phase1 >= 1) {
      this.phase1 -= 1
    }

    this.phase2 += increment2
    if (this.phase2 >= 1) {
      this.phase2 -= 1
    }

    this.phaseSub += incrementSub
    if (this.phaseSub >= 1) {
      this.phaseSub -= 1
    }

    // Filter.
    const filterLevel = this.filterEnvelope.next()
    const octaves =
      knobs.envAmount *
        filterLevel *
        ENV_OCTAVES *
        (0.6 + 0.4 * this.velocity) +
      frame.lfoOctaves +
      (knobs.keyTrack * (this.note - 60)) / 12
    const cutoff = Math.min(
      sampleRate * 0.45,
      Math.max(16, frame.cutoff * 2 ** octaves)
    )
    const input = sound * 0.5 * (1 + knobs.drive * 3)
    let filtered: number
    switch (patch.filter) {
      case 'lp24': {
        filtered = this.ladder.process(
          input,
          cutoff,
          knobs.resonance,
          knobs.drive
        )
        break
      }

      case 'lp12': {
        filtered = this.svf.process(input, cutoff, knobs.resonance, 'lowpass')
        break
      }

      case 'hp12': {
        filtered = this.svf.process(input, cutoff, knobs.resonance, 'highpass')
        break
      }

      case 'bp12': {
        filtered =
          this.svf.process(input, cutoff, knobs.resonance, 'bandpass') * 1.6
        break
      }
    }

    if (knobs.drive > 0) {
      // Level-matched, so the knob adds grit more than volume.
      const pre = 1 + knobs.drive * 3
      filtered = fastTanh(filtered) / fastTanh(pre) ** 0.3
    }

    // Amp.
    const level = this.amp.next()
    const loudness = 1 - patch.velocity * (1 - SOFTEST) * (1 - this.velocity)
    const value =
      filtered * level * frame.tremolo * loudness * knobs.volume * VOICE_GAIN
    if (frame.spread !== this.spreadFor) {
      const pan = this.pan * frame.spread
      this.spreadFor = frame.spread
      this.left = Math.cos(((pan + 1) * Math.PI) / 4)
      this.right = Math.sin(((pan + 1) * Math.PI) / 4)
    }

    out[0] += value * this.left
    out[1] += value * this.right
    if (!this.amp.active) {
      this.gate = false
    }
  }
}

export type PolySynthOptions = {
  /**
  How many notes can sound at once in `poly` mode (default 8).
  */
  voices?: number
  /**
  Seeds the LFO's random wave, for repeatable sound.
  */
  seed?: number
}

/**
A playable synthesizer: `noteOn` and `noteOff` by MIDI note, `render` to
get its sound. In `poly` mode each note takes a free voice, or the one
quietest or oldest when all are busy; in `mono` and `legato` one voice
plays the newest key held, and letting it go goes back to the one before.
Change `patch` at any time: continuous settings ease to their new values,
the rest take effect at once. Changing between `poly` and `mono` or
`legato` carries the keys held across: going to one voice, the newest held
note plays on and the others are let go; going to `poly`, the note playing
stays, and every key let go later stops its note.
*/
export class PolySynth {
  readonly voices: SynthVoice[]
  readonly lfo: Lfo
  /**
  The keys held, oldest first, for mono and legato.
  */
  private readonly keys: Array<{
    note: number
    velocity: number
    bends: boolean
  }> = []

  /**
  Notes let go while the sustain pedal is down, still sounding.
  */
  private readonly sustained = new Set<number>()
  private pedal = false
  /**
  Where the pitch wheel is, in semitones. Notes that follow it ease to it.
  Set it at any time.
  */
  bend = 0
  private count = 0
  /**
  The last note started, which the next glides from.
  */
  private lastNote: number | undefined
  private readonly knobs: Smoothed
  private readonly knobStep: number
  private readonly sample: [number, number] = [0, 0]
  private readonly frame: Frame = {
    vibrato: 0,
    bend: 0,
    ratio1: 1,
    ratio2: 1,
    width: 0.5,
    gain1: 1,
    gain2: 0,
    cutoff: 1000,
    lfoOctaves: 0,
    tremolo: 1,
    spread: 0,
  }

  private timesFrom: Patch | undefined
  private current: Patch

  constructor(
    readonly sampleRate: number,
    patch: Patch = DEFAULT_PATCH,
    { voices = 8, seed = 1 }: PolySynthOptions = {}
  ) {
    this.current = patch
    this.voices = Array.from(
      { length: Math.max(1, Math.round(voices)) },
      (_, index) => new SynthVoice(sampleRate, index)
    )
    this.lfo = new Lfo(sampleRate, seed)
    this.knobStep = smoothing(KNOB_SECONDS, sampleRate)
    this.knobs = Object.fromEntries(
      SMOOTHED_KEYS.map((key) => [key, patch[key]])
    ) as Smoothed
  }

  /**
  How many voices are sounding.
  */
  get sounding(): number {
    return this.voices.filter((voice) => voice.sounding).length
  }

  /**
  The notes sounding now, low to high, held or ringing out.
  */
  get notes(): number[] {
    return [
      ...new Set(
        this.voices.filter((voice) => voice.sounding).map((voice) => voice.note)
      ),
    ].toSorted((a, b) => a - b)
  }

  /**
  The notes whose keys are down (or held by the pedal), low to high.
  */
  get held(): number[] {
    return [
      ...new Set(
        this.voices.filter((voice) => voice.gate).map((voice) => voice.note)
      ),
    ].toSorted((a, b) => a - b)
  }

  get patch(): Patch {
    return this.current
  }

  set patch(patch: Patch) {
    const wasMono = this.mono
    this.current = patch
    if (this.mono !== wasMono) {
      this.changeVoiceMode()
    }
  }

  get mono(): boolean {
    return this.current.voiceMode !== 'poly'
  }

  /**
  Hand the notes held over between one voice and many, so that no voice is
  left gated with no key to let it go.
  */
  private changeVoiceMode(): void {
    if (!this.mono) {
      // From one voice: its note plays on, and poly's noteOff (or the
      // pedal) finds it by note. The older keys held aren't sounding.
      this.keys.length = 0
      return
    }

    // From many voices to one: the held keys, oldest first, become the
    // mono key stack, and the newest plays on in the first voice.
    const gated = this.voices
      .filter((voice) => voice.gate)
      .toSorted((a, b) => a.started - b.started)
    const held = gated.filter((voice) => !this.sustained.has(voice.note))
    this.keys.length = 0
    for (const voice of held) {
      const index = this.keys.findIndex((key) => key.note === voice.note)
      if (index !== -1) {
        this.keys.splice(index, 1)
      }

      this.keys.push({
        note: voice.note,
        velocity: voice.velocity,
        bends: voice.bends,
      })
    }

    const newest = held.at(-1) ?? gated.at(-1)
    const first = this.voices[0]!
    for (const voice of this.voices) {
      if (voice !== first && voice.gate) {
        voice.release()
      }
    }

    if (newest === undefined) {
      this.sustained.clear()
      return
    }

    // Only the newest note's pedal hold still matters.
    for (const note of this.sustained) {
      if (note !== newest.note) {
        this.sustained.delete(note)
      }
    }

    if (first.gate && first.note === newest.note) {
      return
    }

    first.started = ++this.count
    first.bends = held.at(-1)?.bends ?? gated.at(-1)?.bends ?? true
    first.start(newest.note, newest.velocity, {
      from: first.sounding ? first.note : this.lastNote,
      glide: 0,
      retrigger: true,
    })
    this.lastNote = newest.note
  }

  /**
  Start `note` (MIDI) at `velocity` (0 to 1). With `bends` false it stays
  on pitch whatever `bend` is, as a loop does under someone playing.
  */
  noteOn(
    note: number,
    velocity = 0.8,
    { bends = true }: { bends?: boolean } = {}
  ): void {
    const { patch } = this
    const glide = glideSeconds(patch.glide)
    const strength = clamp01(velocity)
    this.sustained.delete(note)
    if (this.mono) {
      const voice = this.voices[0]!
      const index = this.keys.findIndex((key) => key.note === note)
      if (index !== -1) {
        this.keys.splice(index, 1)
      }

      const overlapping = this.keys.length > 0 && voice.gate
      this.keys.push({ note, velocity: strength, bends })
      voice.started = ++this.count
      voice.bends = bends
      voice.start(note, strength, {
        from: voice.sounding ? voice.note : this.lastNote,
        // Legato glides only between overlapping notes; mono always glides.
        glide: !overlapping && patch.voiceMode === 'legato' ? 0 : glide,
        retrigger: patch.voiceMode === 'mono' || !overlapping,
      })
      this.lastNote = note
      return
    }

    const voice = this.voiceFor(note)
    voice.started = ++this.count
    // A held note played again by something that doesn't bend stays bent.
    voice.bends = bends || (voice.gate && voice.note === note && voice.bends)
    voice.start(note, strength, { from: this.lastNote, glide })
    this.lastNote = note
  }

  /**
  Let go of `note`. With the pedal down it rings on until the pedal comes
  up.
  */
  noteOff(note: number): void {
    if (this.mono) {
      const index = this.keys.findIndex((key) => key.note === note)
      if (index === -1) {
        return
      }

      const wasNewest = index === this.keys.length - 1
      this.keys.splice(index, 1)
      if (this.pedal) {
        this.sustained.add(note)
        return
      }

      if (!wasNewest) {
        return
      }

      const voice = this.voices[0]!

      const back = this.keys.at(-1)
      if (back === undefined) {
        voice.release()
        return
      }

      // Back to the key still held, as a monosynth does.
      voice.bends = back.bends
      voice.start(back.note, back.velocity, {
        from: voice.note,
        glide: glideSeconds(this.patch.glide),
        retrigger: this.patch.voiceMode === 'mono',
      })
      this.lastNote = back.note
      return
    }

    for (const voice of this.voices) {
      if (voice.gate && voice.note === note) {
        if (this.pedal) {
          this.sustained.add(note)
        } else {
          voice.release()
        }
      }
    }
  }

  /**
  The sustain pedal: while it's down, notes let go keep sounding.
  */
  setSustain(down: boolean): void {
    this.pedal = down
    if (down) {
      return
    }

    for (const note of this.sustained) {
      if (this.mono) {
        if (this.keys.length === 0 && this.voices[0]!.note === note) {
          this.voices[0]!.release()
        }

        continue
      }

      for (const voice of this.voices) {
        if (voice.gate && voice.note === note) {
          voice.release()
        }
      }
    }

    this.sustained.clear()
  }

  /**
  Let go of every note, letting each ring out.
  */
  releaseAll(): void {
    this.keys.length = 0
    this.sustained.clear()
    this.pedal = false
    for (const voice of this.voices) {
      voice.release()
    }
  }

  /**
  Every voice quiet at once.
  */
  silence(): void {
    this.keys.length = 0
    this.sustained.clear()
    this.pedal = false
    for (const voice of this.voices) {
      voice.reset()
    }
  }

  /**
  Add `count` frames of sound into `left` and `right` from `offset`.
  */
  render(
    left: Float32Array,
    right: Float32Array,
    offset: number,
    count: number
  ): void {
    const { patch, knobs, lfo, sample } = this
    if (patch !== this.timesFrom) {
      this.applyTimes(patch)
    }

    lfo.wave = patch.lfoWave
    lfo.rate = lfoHertz(patch.lfoRate)
    const step = this.knobStep
    const { frame } = this
    frame.spread = patch.spread
    const active = this.voices.filter((voice) => voice.sounding)
    for (let index = offset; index < offset + count; index++) {
      for (const key of SMOOTHED_KEYS) {
        knobs[key] += (patch[key] - knobs[key]) * step
      }

      frame.bend += (this.bend * 100 - frame.bend) * step
      if (active.length === 0) {
        // The LFO keeps time while nothing plays.
        lfo.next()
        continue
      }

      const modulation = lfo.next()

      const halfDetune = (knobs.detune * MAX_DETUNE_CENTS) / 2
      const angle = (knobs.mix * Math.PI) / 2
      frame.vibrato = vibratoSemitones(knobs.lfoPitch) * 100 * modulation
      frame.ratio1 = 2 ** (-halfDetune / 1200)
      frame.ratio2 =
        2 ** (patch.octave2 + (patch.semitone2 * 100 + halfDetune) / 1200)
      frame.width = Math.min(
        0.95,
        Math.max(
          0.05,
          0.5 + 0.45 * knobs.width + 0.4 * knobs.lfoWidth * modulation
        )
      )
      frame.gain1 = Math.cos(angle)
      frame.gain2 = Math.sin(angle)
      frame.cutoff = cutoffHertz(knobs.cutoff)
      frame.lfoOctaves = knobs.lfoFilter * modulation * LFO_OCTAVES
      frame.tremolo = 1 - knobs.lfoAmp * (0.5 + 0.5 * modulation)
      sample[0] = 0
      sample[1] = 0
      for (const voice of active) {
        voice.tick(patch, knobs, frame, sample)
      }

      left[index]! += sample[0]
      right[index]! += sample[1]
    }
  }

  /**
  `frames` frames of sound, interleaved stereo, for offline rendering.
  */
  renderInterleaved(frames: number): Float32Array {
    const left = new Float32Array(frames)
    const right = new Float32Array(frames)
    this.render(left, right, 0, frames)
    const out = new Float32Array(frames * 2)
    for (let index = 0; index < frames; index++) {
      out[index * 2] = left[index]!
      out[index * 2 + 1] = right[index]!
    }

    return out
  }

  private applyTimes(patch: Patch): void {
    this.timesFrom = patch
    const amp: EnvelopeTimes = {
      attack: envelopeSeconds(patch.attack),
      decay: envelopeSeconds(patch.decay),
      sustain: patch.sustain,
      release: envelopeSeconds(patch.release),
    }
    const filter: EnvelopeTimes = {
      attack: envelopeSeconds(patch.filterAttack),
      decay: envelopeSeconds(patch.filterDecay),
      sustain: patch.filterSustain,
      release: envelopeSeconds(patch.filterRelease),
    }
    for (const voice of this.voices) {
      voice.amp.set(amp)
      voice.filterEnvelope.set(filter)
    }
  }

  /**
  The voice for a new note: the one already on that note, a silent one,
  the quietest one ringing out, or the oldest one held.
  */
  private voiceFor(note: number): SynthVoice {
    const { voices } = this
    const same = voices.find((voice) => voice.sounding && voice.note === note)
    if (same !== undefined) {
      return same
    }

    const silent = voices.find((voice) => !voice.sounding)
    if (silent !== undefined) {
      return silent
    }

    let best: SynthVoice | undefined
    for (const voice of voices) {
      if (voice.gate) {
        continue
      }

      if (best === undefined || voice.amp.value < best.amp.value) {
        best = voice
      }
    }

    if (best !== undefined) {
      return best
    }

    let oldest = voices[0]!
    for (const voice of voices) {
      if (voice.started < oldest.started) {
        oldest = voice
      }
    }

    return oldest
  }
}
