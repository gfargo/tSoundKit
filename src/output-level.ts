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

/**
What changed, and who changed it: the app itself, as with a fader, or tFx.
*/
export type LevelChange = {
  readonly what: 'volume' | 'tone' | 'muted' | 'fader'
  readonly from: 'app' | 'tfx'
}

export class OutputLevel {
  private volumeValue = 1
  /**
  Where the app itself last had it.
  */
  private ownVolume = 1
  private toneValue = 1
  private mutedValue = false
  private faderValue: number | undefined
  private readonly listeners = new Set<(change: LevelChange) => void>()

  /**
  Where the fader is, 0 to 1. At 1 the sound is as the app makes it.
  */
  get volume(): number {
    return this.volumeValue
  }

  set volume(value: number) {
    this.setVolume(value, 'app')
  }

  /**
  How open the tone is, 0 (dark) to 1 (as the app makes it).
  */
  get tone(): number {
    return this.toneValue
  }

  set tone(value: number) {
    const tone = clamp(value)
    if (tone === this.toneValue) {
      return
    }

    this.toneValue = tone
    this.emit({ what: 'tone', from: 'app' })
  }

  /**
  Which fader of a controller the volume is on, from 1. Undefined with none.
  */
  get fader(): number | undefined {
    return this.faderValue
  }

  set fader(value: number | undefined) {
    if (value === this.faderValue) {
      return
    }

    this.faderValue = value
    this.emit({ what: 'fader', from: 'app' })
  }

  /**
  Whether tFx has this app muted. The volume stays where it is for when it
  comes back. An app's own mute key is the app's affair and isn't this.
  */
  get muted(): boolean {
    return this.mutedValue
  }

  /**
  `vol 64%` or `muted in tFx`, or undefined at full.
  */
  get text(): string | undefined {
    if (this.mutedValue) {
      return 'muted in tFx'
    }

    return this.volumeValue === 1 ? undefined : `vol ${percent(this.volume)}`
  }

  /**
  Take what tFx says of the volume and the mute. What is left out stays.
  */
  setFromFx({
    volume,
    muted,
  }: {
    readonly volume?: number | undefined
    readonly muted?: boolean | undefined
  }): void {
    if (volume !== undefined) {
      this.setVolume(volume, 'tfx')
    }

    if (muted === undefined || muted === this.mutedValue) {
      return
    }

    this.mutedValue = muted
    this.emit({ what: 'muted', from: 'tfx' })
  }

  /**
  TFx is gone: a mute goes with it, and so does a volume it turned all the way
  down, as an app without a fader could never be heard again.
  */
  leaveFx(): void {
    this.setFromFx({
      muted: false,
      volume: this.volumeValue === 0 ? this.ownVolume : undefined,
    })
  }

  /**
  Hear each change. Returns a function that stops listening.
  */
  listen(listener: (change: LevelChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private setVolume(value: number, from: LevelChange['from']): void {
    const volume = clamp(value)
    if (from === 'app') {
      this.ownVolume = volume
    }

    if (volume === this.volumeValue) {
      return
    }

    this.volumeValue = volume
    this.emit({ what: 'volume', from })
  }

  private emit(change: LevelChange): void {
    for (const listener of this.listeners) {
      listener(change)
    }
  }
}

export const percent = (value: number): string => `${Math.round(value * 100)}%`

/**
The one the app's stream follows.
*/
export const outputLevel = new OutputLevel()

// Squared, so the fader's travel sounds even.
const gainOf = ({
  volume,
  muted = false,
}: Pick<OutputLevel, 'volume'> &
  Partial<Pick<OutputLevel, 'muted'>>): number => (muted ? 0 : volume ** 2)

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
    private readonly level: Pick<OutputLevel, 'volume' | 'tone'> &
      Partial<Pick<OutputLevel, 'muted'>>,
    private readonly sampleRate: number,
    private readonly channels: number
  ) {
    this.gain = gainOf(level)
    this.open = level.tone
    this.stages = new Float64Array(channels * 2)
  }

  /**
  Go to the level as it is now at once, for sound that starts anew.
  */
  reset(): void {
    this.gain = gainOf(this.level)
    this.open = this.level.tone
    this.stages.fill(0)
  }

  process(audio: Float32Array): Float32Array {
    const gain = gainOf(this.level)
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
