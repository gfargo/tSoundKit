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
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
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
Soft saturation; `amount` 2 is gentle, 4 is heavy, and 1 or less leaves the
sound as it is.
*/
export const drive = (data: Float32Array, amount: number): Float32Array => {
  if (amount <= 1) {
    return data
  }

  const scale = Math.tanh(amount)
  for (let index = 0; index < data.length; index++) {
    data[index] = Math.tanh(data[index]! * amount) / scale
  }

  return data
}

/**
Lower the bit depth and sample rate, for a gritty, old-sampler sound.
*/
export const crush = (
  data: Float32Array,
  bits: number,
  hold: number
): Float32Array => {
  const steps = 2 ** (bits - 1)
  let held = 0
  for (let index = 0; index < data.length; index++) {
    if (index % hold === 0) {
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
Drop the silent tail of a sound.
*/
export const trimSilence = (
  data: Float32Array,
  threshold = 0.0005
): Float32Array => {
  let end = data.length
  while (end > 1 && Math.abs(data[end - 1]!) < threshold) {
    end--
  }

  return data.subarray(0, end)
}

export type LimiterOptions = {
  sampleRate: number
  /**
  Interleaved channels in the audio given to `process`.
  */
  channels?: number
  /**
  The loudest the output may get. Below 1 leaves room for the player's own
  resampling, which can overshoot between samples.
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
A look-ahead peak limiter for the master bus. Where a plain clipper or
waveshaper bends the waveform (and is heard as crackle on loud chords), this
turns the whole mix down smoothly for the few milliseconds a peak needs, so
the output never passes the ceiling and the sound keeps its shape.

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
  The delayed audio, a ring of `window` frames.
  */
  private readonly delay: Float32Array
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
    this.latency = this.window - 1
    this.releaseCoefficient = Math.exp(-1 / Math.max(1, release * sampleRate))
    this.delay = new Float32Array(this.window * channels)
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
    const { channels, ceiling, window, span, delay, smoothing } = this
    const capacity = span + 1
    const frames = Math.floor(data.length / channels)
    for (let frame = 0; frame < frames; frame++) {
      const base = frame * channels
      let peak = 0
      for (let channel = 0; channel < channels; channel++) {
        const magnitude = Math.abs(data[base + channel]!)
        if (magnitude > peak) {
          peak = magnitude
        }
      }

      const needed = peak > ceiling ? ceiling / peak : 1
      const at = this.position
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
      const written = slot * channels
      const read = ((at + 1) % window) * channels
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
