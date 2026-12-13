/**
Small sound-shaping helpers shared by the synthesized instruments.
*/

export type FilterType = 'lowpass' | 'highpass' | 'bandpass'

/**
Run a 12 dB/octave biquad filter over `data` in place (RBJ cookbook).
*/
export type FilterOptions = {
  type: FilterType
  frequency: number
  q: number
  sampleRate: number
}

export const filter = (
  data: Float32Array,
  { type, frequency, q, sampleRate }: FilterOptions
): Float32Array => {
  const w0 = (2 * Math.PI * Math.min(frequency, sampleRate * 0.49)) / sampleRate
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  let b0: number
  let b1: number
  let b2: number
  if (type === 'lowpass') {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = b0
  } else if (type === 'highpass') {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = b0
  } else {
    b0 = alpha
    b1 = 0
    b2 = -alpha
  }

  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  // Indexed loops: `entries()` makes these several times slower.
  for (let index = 0; index < data.length; index++) {
    const x = data[index]!
    let y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    // As a sound decays to silence the filter's state shrinks toward
    // subnormal numbers, which the CPU handles many times slower. Anything
    // this small is hundreds of decibels below hearing, so call it silence.
    if (y < 1e-30 && y > -1e-30) {
      y = 0
    }

    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    data[index] = y
  }

  return data
}

/**
A deterministic noise source, so every run makes the same sounds.
*/
export const noise = (seed: number): (() => number) => {
  let state = seed >>> 0
  if (state === 0) {
    state = 1
  }

  return () => {
    // Xorshift32.
    state ^= state << 13
    state >>>= 0
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    return (state / 0xff_ff_ff_ff) * 2 - 1
  }
}

/**
Scale `data` so its loudest sample is `peak`.
*/
export const normalize = (data: Float32Array, peak = 0.9): Float32Array => {
  let max = 0
  // Indexed loops: on long sounds they are several times faster here.
  // eslint-disable-next-line unicorn/no-for-loop, @typescript-eslint/prefer-for-of
  for (let index = 0; index < data.length; index++) {
    const magnitude = Math.abs(data[index]!)
    if (magnitude > max) {
      max = magnitude
    }
  }

  if (max > 0) {
    const gain = peak / max
    // eslint-disable-next-line unicorn/no-for-loop
    for (let index = 0; index < data.length; index++) {
      data[index]! *= gain
    }
  }

  return data
}

/**
Taps of the filter `drive` runs at twice the sample rate, before and after
the saturation.
*/
const OVERSAMPLE_TAPS = 80

/**
A Kaiser-windowed low-pass at a quarter of the doubled rate: flat to about
43% of the original rate (19 kHz at 44.1 kHz) and over 80 dB down by 57%
(25 kHz), so what the saturation adds above the original Nyquist is removed
instead of folding back down.
*/
let oversampleTable: Float64Array | undefined
const oversampleFilter = (): Float64Array => {
  if (oversampleTable) {
    return oversampleTable
  }

  const beta = 8
  const bessel = (x: number): number => {
    let sum = 1
    let term = 1
    for (let k = 1; k < 40; k++) {
      term *= (x / (2 * k)) ** 2
      sum += term
    }

    return sum
  }

  const middle = (OVERSAMPLE_TAPS - 1) / 2
  const table = new Float64Array(OVERSAMPLE_TAPS)
  let total = 0
  for (let index = 0; index < OVERSAMPLE_TAPS; index++) {
    const x = index - middle
    const r = x / (middle + 0.5)
    table[index] =
      (Math.sin((Math.PI * x) / 2) / (Math.PI * x)) *
      (bessel(beta * Math.sqrt(1 - r * r)) / bessel(beta))
    total += table[index]!
  }

  for (let index = 0; index < OVERSAMPLE_TAPS; index++) {
    table[index]! /= total
  }

  oversampleTable = table
  return table
}

/**
Soft saturation; `amount` 2 is gentle, 4 is heavy, and 1 or less leaves the
sound as it is.

The curve runs at twice the sample rate. Saturation adds overtones, and
those above the Nyquist frequency would otherwise fold back down as harsh,
unrelated tones, most audibly on high notes and cymbals.
*/
export const drive = (data: Float32Array, amount: number): Float32Array => {
  if (amount <= 1) {
    return data
  }

  const taps = oversampleFilter()
  const scale = Math.tanh(amount)
  const count = data.length
  const half = OVERSAMPLE_TAPS / 2
  // The sound with silence on both sides, so the filter never reads past
  // either end.
  const padded = new Float64Array(count + OVERSAMPLE_TAPS - 2)
  padded.set(data, half - 1)
  // The doubled-rate sound, long enough to hold the filter's ring after the
  // last sample. Every other sample of the doubled stream would be a zero,
  // so each of its two phases uses every other tap; doubling the sum makes
  // up for the zeros.
  const high = new Float64Array(count * 2 + OVERSAMPLE_TAPS - 2)
  const gain = 2 * amount
  for (let index = 0; index < count + half - 1; index++) {
    const newest = index + half - 1
    let even = 0
    let odd = 0
    for (let step = 0; step < half; step++) {
      const sample = padded[newest - step]!
      even += taps[2 * step]! * sample
      odd += taps[2 * step + 1]! * sample
    }

    high[2 * index] = Math.tanh(even * gain)
    high[2 * index + 1] = Math.tanh(odd * gain)
  }

  // Filter again and keep every other sample. The two filters delay the
  // sound by `OVERSAMPLE_TAPS - 1` doubled-rate samples, which is skipped so
  // the output lines up with the input.
  for (let index = 0; index < count; index++) {
    const top = index * 2 + OVERSAMPLE_TAPS - 1
    let sum = 0
    for (let tap = 0; tap < OVERSAMPLE_TAPS; tap++) {
      sum += taps[tap]! * high[top - tap]!
    }

    data[index] = sum / scale
  }

  return data
}

/**
Lower the bit depth and sample rate, for a gritty, old-sampler sound. Each
sample is held for `hold` samples, rounded to a whole number.
*/
export const crush = (
  data: Float32Array,
  bits: number,
  hold: number
): Float32Array => {
  const steps = 2 ** (bits - 1)
  // A whole number of samples, at least one: a hold of 0 would never take a
  // sample and leave silence, and a fraction would skip most of them.
  const every = Math.max(1, Math.round(hold))
  let held = 0
  for (let index = 0; index < data.length; index++) {
    if (index % every === 0) {
      held = Math.round(data[index]! * steps) / steps
    }

    data[index] = held
  }

  return data
}

/**
Fade the first and last few milliseconds so a sound never starts or stops
on a click.
*/
export const fadeEdges = (
  data: Float32Array,
  sampleRate: number,
  attack = 0.0015,
  release = 0.01
): Float32Array => {
  const attackFrames = Math.min(data.length, Math.round(attack * sampleRate))
  const releaseFrames = Math.min(data.length, Math.round(release * sampleRate))
  for (let index = 0; index < attackFrames; index++) {
    data[index]! *= index / attackFrames
  }

  for (let index = 0; index < releaseFrames; index++) {
    data[data.length - 1 - index]! *= index / releaseFrames
  }

  return data
}

/**
Drop the silent tail of a sound. Where the tail is cut, the last `fade`
samples are faded out, so the sound ends at zero instead of stepping down
from the threshold, which can click. When a quarter or more of `data` is
cut, the result is a copy, so a short sound doesn't keep a long buffer in
memory; otherwise it is a view of `data`.
*/
export const trimSilence = (
  data: Float32Array,
  threshold = 0.0005,
  fade = 64
): Float32Array => {
  let end = data.length
  while (end > 1 && Math.abs(data[end - 1]!) < threshold) {
    end--
  }

  if (end < data.length) {
    const frames = Math.min(end, Math.max(0, Math.round(fade)))
    for (let index = 0; index < frames; index++) {
      data[end - 1 - index]! *= index / frames
    }
  }

  return end <= data.length * 0.75 ? data.slice(0, end) : data.subarray(0, end)
}

export type LimiterOptions = {
  sampleRate: number
  /**
  Interleaved channels in the audio given to `process`.
  */
  channels?: number
  /**
  The loudest the output may get, measured between the samples as well as at
  them (the true peak), since a converter or the player's own resampling
  rebuilds the wave that passes through them. Below 1 leaves a little room
  for the estimate.
  */
  ceiling?: number
  /**
  Seconds the limiter looks ahead, so it can turn the level down before a
  peak arrives instead of clipping it. The audio is delayed by this much.
  */
  lookahead?: number
  /**
  Seconds the level holds after a peak before it comes back up. Without a
  hold the gain would rise between the peaks of a loud bass note and dip
  again at each one, which is heard as buzz.
  */
  hold?: number
  /**
  Seconds the level takes to come back up after a peak.
  */
  release?: number
}

/**
Samples of context the true-peak estimate reads around each frame, and so
the frames of delay it adds.
*/
const TRUE_PEAK_TAPS = 16
const TRUE_PEAK_DELAY = TRUE_PEAK_TAPS / 2

/**
Points a quarter, half and three quarters of the way to the next sample,
each a windowed-sinc interpolation over `TRUE_PEAK_TAPS` samples. A wave can
crest between two samples well above both of them (over 2 dB on bright
sounds), and a limiter that only looks at the samples lets that through.
*/
let truePeakTable: Float64Array | undefined
const truePeakFilter = (): Float64Array => {
  if (truePeakTable) {
    return truePeakTable
  }

  const beta = 7
  const bessel = (x: number): number => {
    let sum = 1
    let term = 1
    for (let k = 1; k < 40; k++) {
      term *= (x / (2 * k)) ** 2
      sum += term
    }

    return sum
  }

  const table = new Float64Array(3 * TRUE_PEAK_TAPS)
  for (let phase = 0; phase < 3; phase++) {
    const fraction = (phase + 1) / 4
    let total = 0
    for (let tap = 0; tap < TRUE_PEAK_TAPS; tap++) {
      // Distance from the point to the sample this tap reads.
      const x = fraction - (tap - (TRUE_PEAK_DELAY - 1))
      const r = x / TRUE_PEAK_DELAY
      const weight =
        (Math.sin(Math.PI * x) / (Math.PI * x)) *
        (bessel(beta * Math.sqrt(Math.max(0, 1 - r * r))) / bessel(beta))
      table[phase * TRUE_PEAK_TAPS + tap] = weight
      total += weight
    }

    for (let tap = 0; tap < TRUE_PEAK_TAPS; tap++) {
      table[phase * TRUE_PEAK_TAPS + tap]! /= total
    }
  }

  truePeakTable = table
  return table
}

/**
A look-ahead peak limiter for the master bus. Where a plain clipper or
waveshaper bends the waveform (and is heard as crackle on loud chords), this
turns the whole mix down smoothly for the few milliseconds a peak needs, so
the output never passes the ceiling and the sound keeps its shape. Peaks
are measured between samples too, so the wave a converter rebuilds stays
under the ceiling as well.

All channels share one gain, so the stereo image doesn't move.
*/
export class Limiter {
  /**
  Frames of delay the limiter adds.
  */
  readonly latency: number
  private readonly channels: number
  private readonly ceiling: number
  private readonly releaseCoefficient: number
  private readonly window: number
  /**
  Frames over which the lowest needed gain is held: the look-ahead and the
  hold.
  */
  private readonly span: number
  /**
  The delayed audio, a ring of `size` frames: the look-ahead and the frames
  the true-peak estimate waits for.
  */
  private readonly delay: Float32Array
  private readonly size: number
  /**
  The last `TRUE_PEAK_TAPS` input frames of each channel, for the true-peak
  estimate: a ring written twice, `TRUE_PEAK_TAPS` apart, so the frames
  always read in order from the oldest without wrapping.
  */
  private readonly history: Float64Array
  /**
  Below this, a sample can't make the wave around it pass the ceiling, so
  while a channel's history holds none louder its true-peak estimate is
  skipped. `loud` counts the louder ones in each channel's history.
  */
  private readonly quiet: number
  private readonly loud: Int32Array
  /**
  Gains needed by the frames in the window, a ring of `window` entries, and
  their running sum for the smoothing average.
  */
  private readonly smoothing: Float64Array
  private smoothingSum: number
  /**
  A monotonic queue over the span: frame positions whose needed gain could
  still be the span's lowest.
  */
  private readonly queueFrames: Float64Array
  private readonly queueGains: Float64Array
  private queueHead = 0
  private queueTail = 0
  private envelope = 1
  private position = 0
  private lowest = 1

  constructor({
    sampleRate,
    channels = 2,
    ceiling = 0.89,
    lookahead = 0.0015,
    hold = 0.02,
    release = 0.12,
  }: LimiterOptions) {
    this.channels = channels
    this.ceiling = ceiling
    this.window = Math.max(1, Math.round(lookahead * sampleRate))
    this.span = this.window + Math.max(0, Math.round(hold * sampleRate))
    this.size = this.window + TRUE_PEAK_DELAY
    this.latency = this.size - 1
    this.releaseCoefficient = Math.exp(-1 / Math.max(1, release * sampleRate))
    this.delay = new Float32Array(this.size * channels)
    this.history = new Float64Array(2 * TRUE_PEAK_TAPS * channels)
    this.loud = new Int32Array(channels)
    // The most an interpolated point can reach for samples no louder than 1.
    const table = truePeakFilter()
    let reach = 1
    for (let phase = 0; phase < 3; phase++) {
      let sum = 0
      for (let tap = 0; tap < TRUE_PEAK_TAPS; tap++) {
        sum += Math.abs(table[phase * TRUE_PEAK_TAPS + tap]!)
      }

      reach = Math.max(reach, sum)
    }

    this.quiet = ceiling / reach
    this.smoothing = new Float64Array(this.window).fill(1)
    this.smoothingSum = this.window
    this.queueFrames = new Float64Array(this.span + 1)
    this.queueGains = new Float64Array(this.span + 1)
  }

  /**
  The lowest gain applied since the last call, 1 when the limiter did
  nothing. For a gain-reduction meter.
  */
  takeReduction(): number {
    const { lowest } = this
    this.lowest = 1
    return lowest
  }

  /**
  Limit interleaved audio in place. The output is the input delayed by
  `latency` frames.
  */
  process(data: Float32Array): Float32Array {
    const {
      channels,
      ceiling,
      window,
      size,
      span,
      delay,
      smoothing,
      history,
      quiet,
      loud,
    } = this
    const table = truePeakFilter()
    const capacity = span + 1
    const frames = Math.floor(data.length / channels)
    for (let frame = 0; frame < frames; frame++) {
      const base = frame * channels
      const at = this.position
      const newest = at % TRUE_PEAK_TAPS
      // The oldest frame in the history is the one after this one in the
      // ring; its second copy starts a run of all of them in order.
      const oldest = newest + 1
      // The peak around the frame `TRUE_PEAK_DELAY` back: the sample itself
      // and the wave between it and the next one.
      let peak = 0
      for (let channel = 0; channel < channels; channel++) {
        const row = channel * 2 * TRUE_PEAK_TAPS
        const sample = data[base + channel]!
        if (Math.abs(history[row + newest]!) > quiet) {
          loud[channel]!--
        }

        if (Math.abs(sample) > quiet) {
          loud[channel]!++
        }

        history[row + newest] = sample
        history[row + newest + TRUE_PEAK_TAPS] = sample
        if (loud[channel] === 0) {
          continue
        }

        const start = row + oldest
        let magnitude = Math.abs(history[start + TRUE_PEAK_DELAY - 1]!)
        for (let phase = 0; phase < 3; phase++) {
          const offset = phase * TRUE_PEAK_TAPS
          let value = 0
          for (let tap = 0; tap < TRUE_PEAK_TAPS; tap++) {
            value += table[offset + tap]! * history[start + tap]!
          }

          if (Math.abs(value) > magnitude) {
            magnitude = Math.abs(value)
          }
        }

        if (magnitude > peak) {
          peak = magnitude
        }
      }

      const needed = peak > ceiling ? ceiling / peak : 1
      // Keep the queue rising from head to tail, so its head is the lowest
      // gain needed by any frame in the span: the frames still waiting in the
      // delay and those played in the last `hold` seconds.
      while (
        this.queueTail !== this.queueHead &&
        this.queueGains[(this.queueTail + capacity - 1) % capacity]! >= needed
      ) {
        this.queueTail = (this.queueTail + capacity - 1) % capacity
      }

      this.queueFrames[this.queueTail] = at
      this.queueGains[this.queueTail] = needed
      this.queueTail = (this.queueTail + 1) % capacity
      while (this.queueFrames[this.queueHead]! <= at - span) {
        this.queueHead = (this.queueHead + 1) % capacity
      }

      const held = this.queueGains[this.queueHead]!
      // Drop at once to what the window needs; recover gently.
      this.envelope =
        held < this.envelope
          ? held
          : held - (held - this.envelope) * this.releaseCoefficient
      // Average the last `window` envelope values: the gain glides down over
      // the look-ahead and reaches the peak's level just as the peak leaves
      // the delay.
      const slot = at % window
      this.smoothingSum += this.envelope - smoothing[slot]!
      smoothing[slot] = this.envelope
      const gain = Math.min(1, this.smoothingSum / window)
      if (gain < this.lowest) {
        this.lowest = gain
      }

      // Store this frame, then play the one from `latency` frames ago.
      const written = (at % size) * channels
      const read = ((at + 1) % size) * channels
      for (let channel = 0; channel < channels; channel++) {
        delay[written + channel] = data[base + channel]!
      }

      for (let channel = 0; channel < channels; channel++) {
        const output = delay[read + channel]! * gain
        // Rounding in the running average can leave a hair over the ceiling.
        data[base + channel] = Math.min(ceiling, Math.max(-ceiling, output))
      }

      this.position++
    }

    return data
  }
}
