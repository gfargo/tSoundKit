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
