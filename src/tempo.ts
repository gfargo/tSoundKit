/**
Tempo by tapping: tap the beat two or more times and the tempo follows the
last few taps, the same way in every app.
*/

export type TapTempoOptions = {
  /**
  A tap this long after the last one starts over, in seconds. Default 2.5.
  */
  resetAfter?: number
  /**
  Taps averaged. Default 5.
  */
  keep?: number
  /**
  Lowest and highest tempo to return. Default 20 to 300.
  */
  min?: number
  max?: number
}

export class TapTempo {
  private taps: number[] = []
  private readonly resetAfter: number
  private readonly keep: number
  private readonly min: number
  private readonly max: number

  constructor({
    resetAfter = 2.5,
    keep = 5,
    min = 20,
    max = 300,
  }: TapTempoOptions = {}) {
    this.resetAfter = resetAfter
    this.keep = Math.max(2, Math.floor(keep))
    this.min = min
    this.max = max
  }

  /**
  How many taps count toward the next tempo.
  */
  get count(): number {
    return this.taps.length
  }

  /**
  Tap at `now` (seconds on any steady clock). Returns the tempo in whole
  beats per minute once there are two taps, or undefined after the first.
  */
  tap(now: number): number | undefined {
    const last = this.taps.at(-1)
    if (last !== undefined && (now - last > this.resetAfter || now <= last)) {
      this.taps = []
    }

    this.taps = [...this.taps, now].slice(-this.keep)
    if (this.taps.length < 2) {
      return undefined
    }

    const average = (this.taps.at(-1)! - this.taps[0]!) / (this.taps.length - 1)
    return Math.min(this.max, Math.max(this.min, Math.round(60 / average)))
  }

  reset(): void {
    this.taps = []
  }
}
