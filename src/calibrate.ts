/**
Measure how late the sound output plays by tapping along to a click: the
app plays clicks at known times, the player taps on each one they hear, and
the typical gap between a click and its tap is the output latency. Saved as
the latency setting, it lines up what gets recorded with what was heard.
*/

/**
Taps needed for a measurement.
*/
export const MIN_CALIBRATION_TAPS = 8

/**
Most latency a measurement will report, in seconds.
*/
export const MAX_CALIBRATION_LATENCY = 0.5

/**
How uneven the taps can be, in seconds (the median distance from the
typical gap), before the measurement is thrown out.
*/
export const MAX_CALIBRATION_SPREAD = 0.035

export type CalibrationClicks = {
  /**
  Beats per minute. Slow enough to tap each beat, fast enough to keep time;
  the default is 90.
  */
  tempo?: number
  /**
  Clicks before taps count, so the player can find the beat. Default 4.
  */
  leadIn?: number
  /**
  Clicks that count. Default 16.
  */
  beats?: number
}

/**
When to play each click, in seconds from `start`, lead-in included. The
first `leadIn` clicks are for finding the beat; give the rest to
measureLatency as the clicks to tap along to.
*/
export const calibrationClicks = (
  start: number,
  { tempo = 90, leadIn = 4, beats = 16 }: CalibrationClicks = {}
): { all: number[]; counted: number[] } => {
  const gap = 60 / tempo
  const all = Array.from(
    { length: leadIn + beats },
    (_, index) => start + index * gap
  )
  return { all, counted: all.slice(leadIn) }
}

export type LatencyMeasurement =
  | {
      ok: true
      /**
      Seconds from a click being sent to the player to the tap that
      answered it, rounded to the millisecond and never below 0.
      */
      latency: number
      /**
      Taps that were matched to a click.
      */
      taps: number
      /**
      How even the taps were: the median distance from the typical gap.
      */
      spread: number
    }
  | { ok: false; problem: string }

/**
The clock a latency check runs on: clicks are sent and taps are read on it.
*/
export type LatencyCheckClock = {
  /**
  Seconds: the time the sound being sent to the player now was due, before
  the player's own delay, so a tap's time less its click's is how late the
  player plays. On an `AudioStream` that is `stream.now() -
  stream.renderDelay / stream.sampleRate`: the time sound spends inside the
  app is left out, as the stream adds it again on top of the saved latency.
  */
  now(): number
  /**
  Send a click to the player at `time` seconds on the same clock, accented
  on the first beat of each bar.
  */
  click(time: number, accent: boolean): void
}

/**
The latency check every app runs: one bar of clicks at 90 BPM to find the
beat, then three bars that count. About ten seconds, with more taps than a
measurement needs.
*/
export const LATENCY_CHECK_TEMPO = 90
export const LATENCY_CHECK_LEAD_IN = 4
export const LATENCY_CHECK_BEATS = 12
/**
Seconds after the last click for its tap to come in.
*/
export const LATENCY_CHECK_TAIL = 0.6

export type LatencyCheckOptions = {
  /**
  Seconds from now to the first click, to read the screen. Default 1.
  */
  startIn?: number
  /**
  Default `LATENCY_CHECK_TEMPO`.
  */
  tempo?: number
  /**
  Clicks before taps count. Default `LATENCY_CHECK_LEAD_IN`.
  */
  leadIn?: number
  /**
  Clicks that count. Default `LATENCY_CHECK_BEATS`.
  */
  beats?: number
  /**
  Beats in a bar, for the accent. Default 4.
  */
  beatsPerBar?: number
  /**
  Seconds after the last click for its tap to come in. Default
  `LATENCY_CHECK_TAIL`.
  */
  tail?: number
}

/**
One latency check: it sends its clicks to the clock when it is made, takes
the taps that come back, and gives the latency they measure. Kept apart from
any screen, so a test can drive it with a fake clock.
*/
export class LatencyCheck {
  /**
  When each click plays, lead-in included.
  */
  readonly clicks: readonly number[]
  /**
  The clicks taps are measured against.
  */
  readonly counted: readonly number[]
  readonly tempo: number
  readonly leadIn: number
  private readonly clock: LatencyCheckClock
  private readonly taps: number[] = []
  /**
  Taps count from a quarter beat before the first click that counts.
  */
  private readonly countFrom: number
  private readonly end: number

  constructor(
    clock: LatencyCheckClock,
    {
      startIn = 1,
      tempo = LATENCY_CHECK_TEMPO,
      leadIn = LATENCY_CHECK_LEAD_IN,
      beats = LATENCY_CHECK_BEATS,
      beatsPerBar = 4,
      tail = LATENCY_CHECK_TAIL,
    }: LatencyCheckOptions = {}
  ) {
    this.clock = clock
    this.tempo = tempo
    this.leadIn = leadIn
    const { all, counted } = calibrationClicks(clock.now() + startIn, {
      tempo,
      leadIn,
      beats,
    })
    this.clicks = all
    this.counted = counted
    this.countFrom = (counted[0] ?? Infinity) - 60 / tempo / 4
    this.end = (all.at(-1) ?? clock.now()) + tail
    for (const [index, time] of all.entries()) {
      clock.click(time, index % beatsPerBar === 0)
    }
  }

  /**
  A tap on the beat, now. Taps during the lead-in, before a quarter beat
  ahead of the first click that counts, and after the check ends are left
  out. Returns whether it counted.
  */
  tap(): boolean {
    const now = this.clock.now()
    if (now < this.countFrom || now >= this.end) {
      return false
    }

    this.taps.push(now)
    return true
  }

  /**
  Taps that count so far.
  */
  get tapCount(): number {
    return this.taps.length
  }

  /**
  Clicks sent so far, lead-in included.
  */
  get played(): number {
    const now = this.clock.now()
    return this.clicks.filter((time) => time <= now).length
  }

  /**
  `listen` until the lead-in has played, `tap` while the clicks that count
  play, and `done` once the last tap has had time to come in.
  */
  get phase(): 'listen' | 'tap' | 'done' {
    if (this.done) {
      return 'done'
    }

    return this.played > this.leadIn ? 'tap' : 'listen'
  }

  /**
  Whether the clicks are over and the last tap has had time to come in.
  */
  get done(): boolean {
    return this.clock.now() >= this.end
  }

  /**
  The latency the taps measure, or why they don't.
  */
  result(): LatencyMeasurement {
    return measureLatency(this.counted, this.taps)
  }
}

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/**
Work out the output latency from the clicks that were sent and the taps
that came back, both in seconds on the same clock. Each click is matched to
its nearest tap that comes no earlier than a quarter beat before it and no
later than MAX_CALIBRATION_LATENCY after; taps far from the rest are left
out.
*/
export const measureLatency = (
  clicks: readonly number[],
  taps: readonly number[]
): LatencyMeasurement => {
  if (clicks.length < 2) {
    return { ok: false, problem: 'Not enough clicks to measure' }
  }

  const beat = median(
    clicks.slice(1).map((time, index) => time - clicks[index]!)
  )
  const early = Math.min(beat / 4, 0.1)
  const late = Math.min(MAX_CALIBRATION_LATENCY, beat - early)
  const remaining = taps.toSorted((a, b) => a - b)
  const gaps: number[] = []
  for (const click of clicks) {
    let best = -1
    for (const [index, tap] of remaining.entries()) {
      const gap = tap - click
      if (
        gap >= -early &&
        gap <= late &&
        (best === -1 || Math.abs(gap) < Math.abs(remaining[best]! - click))
      ) {
        best = index
      }
    }

    if (best === -1) {
      continue
    }

    gaps.push(remaining[best]! - click)
    remaining.splice(best, 1)
  }

  if (gaps.length < MIN_CALIBRATION_TAPS) {
    return {
      ok: false,
      problem: `Only ${gaps.length} taps landed near a click; tap along to at least ${MIN_CALIBRATION_TAPS}`,
    }
  }

  const typical = median(gaps)
  const spread = median(gaps.map((gap) => Math.abs(gap - typical)))
  const kept = gaps.filter(
    (gap) => Math.abs(gap - typical) <= Math.max(3 * spread, 0.01)
  )
  const keptSpread = median(kept.map((gap) => Math.abs(gap - typical)))
  if (
    kept.length < MIN_CALIBRATION_TAPS ||
    keptSpread > MAX_CALIBRATION_SPREAD
  ) {
    return {
      ok: false,
      problem:
        'The taps were too uneven to measure; try again, tapping on each click',
    }
  }

  const typicalKept = Math.round(median(kept) * 1000) / 1000
  const latency = Math.min(MAX_CALIBRATION_LATENCY, Math.max(0, typicalKept))
  return {
    ok: true,
    latency,
    taps: kept.length,
    spread: Math.round(keptSpread * 1000) / 1000,
  }
}

/**
The player's own delay from a measurement taken on the stream's clock: what
the taps measured, less `mixDelay`, the seconds the clicks spent inside the
app before the player got them (`stream.renderDelay / stream.sampleRate`).
The stream adds that again on top of the saved latency, so saving the
measurement as it is would count it twice. Rounded to the millisecond and
never below 0; a failed measurement comes back as it is.
*/
export const playerDelay = (
  measured: LatencyMeasurement,
  mixDelay: number
): LatencyMeasurement =>
  measured.ok
    ? {
        ...measured,
        latency:
          Math.round(Math.max(0, measured.latency - mixDelay) * 1000) / 1000,
      }
    : measured
