/**
How loud and how bright the whole app sounds, from a controller's fader and
knob. A process plays one app, so there is one of these, and every stream goes
through it on its way to the player.
*/

/**
Seconds the sound takes to follow a fader, so that moving one doesn't click.
*/
const GLIDE_SECONDS = 0.02

const LOWEST_HERTZ = 150
const HIGHEST_HERTZ = 18_000

const clamp = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1

export class OutputLevel {
  private volumeValue = 1
  private toneValue = 1

  /**
  Where the fader is, 0 to 1. At 1 the sound is as the app makes it.
  */
  get volume(): number {
    return this.volumeValue
  }

  set volume(value: number) {
    this.volumeValue = clamp(value)
  }

  /**
  How open the tone is, 0 (dark) to 1 (as the app makes it).
  */
  get tone(): number {
    return this.toneValue
  }

  set tone(value: number) {
    this.toneValue = clamp(value)
  }

  /**
  `Volume 64%`, or undefined at full.
  */
  get text(): string | undefined {
    return this.volumeValue === 1 ? undefined : `vol ${percent(this.volume)}`
  }
}

export const percent = (value: number): string => `${Math.round(value * 100)}%`

/**
The one the app's stream follows.
*/
export const outputLevel = new OutputLevel()

/**
Puts a stream's sound at an `OutputLevel`, in place.
*/
export class LevelFilter {
  private gain: number
  private open: number
  /**
  Two smoothing stages a channel, for a slope of 12 dB an octave.
  */
  private readonly stages: Float64Array

  constructor(
    private readonly level: Pick<OutputLevel, 'volume' | 'tone'>,
    private readonly sampleRate: number,
    private readonly channels: number
  ) {
    this.gain = level.volume ** 2
    this.open = level.tone
    this.stages = new Float64Array(channels * 2)
  }

  process(audio: Float32Array): Float32Array {
    // Squared, so the fader's travel sounds even.
    const gain = this.level.volume ** 2
    const { tone } = this.level
    if (gain === 1 && tone === 1 && this.gain === 1 && this.open === 1) {
      return audio
    }

    const { channels, stages } = this
    const glide = 1 - Math.exp(-1 / (GLIDE_SECONDS * this.sampleRate))
    let coefficient = 1
    for (let frame = 0; frame * channels < audio.length; frame++) {
      this.gain += (gain - this.gain) * glide
      this.open += (tone - this.open) * glide
      if (frame % 16 === 0) {
        coefficient = this.coefficient()
      }

      for (let channel = 0; channel < channels; channel++) {
        const index = frame * channels + channel
        const input = audio[index]!
        const first = channel * 2
        stages[first]! += (input - stages[first]!) * coefficient
        stages[first + 1]! +=
          (stages[first]! - stages[first + 1]!) * coefficient
        // Near the top it fades into the sound as it was made.
        const dry = Math.max(0, (this.open - 0.9) * 10)
        const toned = stages[first + 1]! + (input - stages[first + 1]!) * dry
        audio[index] = toned * this.gain
      }
    }

    if (Math.abs(this.gain - gain) < 1e-5) {
      this.gain = gain
    }

    if (Math.abs(this.open - tone) < 1e-5) {
      this.open = tone
    }

    return audio
  }

  private coefficient(): number {
    const hertz = LOWEST_HERTZ * (HIGHEST_HERTZ / LOWEST_HERTZ) ** this.open
    return 1 - Math.exp((-2 * Math.PI * hertz) / this.sampleRate)
  }
}
