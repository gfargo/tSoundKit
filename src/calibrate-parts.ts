/**
The parts of the latency check that aren't the screen: a renderer that
plays only the clicks, the clock a check runs on, the result in words, and
saving it. `@gfargo/tsoundkit/calibrate` exports them with the screen.
*/
import type { LatencyCheckClock, LatencyMeasurement } from './calibrate.js'
import { clickSounds } from './click.js'
import { updateSettings } from './settings.js'
import type { Renderer } from './stream.js'
import { fileReason } from './text.js'

/**
The clock a check runs on (see `LatencyCheckClock`), with a way to stop the
clicks still to come: when the player skips the check, quits, or suspends
with Ctrl+Z, whose clicks would otherwise play on.
*/
export type CalibrationClock = LatencyCheckClock & {
  cancel?(): void
}

export type ClickTrackOptions = {
  /**
  Channels in each frame, as the output was opened with. Default 2.
  */
  channels?: number
  /**
  How loud the clicks are. Default 0.55.
  */
  volume?: number
  /**
  The two clicks: `high` for the first beat of a bar, `low` for the rest.
  Default the shared click (`clickSounds`).
  */
  sounds?: { high: Float32Array; low: Float32Array }
}

/**
What a latency check plays when the app opens an output of its own for it:
the clicks and nothing else, each on the exact frame it was asked for.
*/
export class ClickTrack implements Renderer {
  /**
  The next frame `render` produces.
  */
  frame = 0
  volume: number
  readonly channels: number
  private readonly sounds: { high: Float32Array; low: Float32Array }
  /**
  Clicks still to play or still ringing, by the frame they start on.
  */
  private waiting: Array<{ at: number; sound: Float32Array }> = []

  constructor(
    readonly sampleRate: number,
    {
      channels = 2,
      volume = 0.55,
      sounds = clickSounds(sampleRate),
    }: ClickTrackOptions = {}
  ) {
    this.channels = channels
    this.volume = volume
    this.sounds = sounds
  }

  /**
  Play a click starting at `frame`: the higher one for the first beat of a
  bar. A frame already rendered plays at the next one.
  */
  schedule(frame: number, accent: boolean): void {
    this.waiting.push({
      at: Math.max(this.frame, Math.round(frame)),
      sound: accent ? this.sounds.high : this.sounds.low,
    })
  }

  /**
  Forget the clicks that haven't started; one already ringing rings out.
  */
  cancel(): void {
    this.waiting = this.waiting.filter(({ at }) => at < this.frame)
  }

  render(frames: number): Float32Array {
    const { channels } = this
    const output = new Float32Array(frames * channels)
    const from = this.frame
    const to = from + frames
    for (const { at, sound } of this.waiting) {
      const start = Math.max(from, at)
      const end = Math.min(to, at + sound.length)
      for (let frame = start; frame < end; frame++) {
        const value = sound[frame - at]! * this.volume
        for (let channel = 0; channel < channels; channel++) {
          output[(frame - from) * channels + channel] = value
        }
      }
    }

    this.waiting = this.waiting.filter(
      ({ at, sound }) => at + sound.length > to
    )
    this.frame = to
    return output
  }
}

/**
The clock for a check that plays a `ClickTrack` through an output from
`openOutput` (`@gfargo/tsoundkit/output`): clicks go into the track at the
frame for their time, and taps read `sentTime()`, the time of the sound
reaching the player with the time it spent in the app left out.
*/
export const clickTrackClock = (
  output: { sentTime(): number },
  track: ClickTrack
): CalibrationClock => ({
  now: () => output.sentTime(),
  click(time, accent) {
    track.schedule(time * track.sampleRate, accent)
  },
  cancel() {
    track.cancel()
  },
})

/**
A latency in words: `62 ms`.
*/
export const describeLatency = (latency: number): string =>
  `${Math.round(latency * 1000)} ms`

/**
A failed measurement's problem as short lines: what went wrong, then what
to do. "Only 0 taps" reads "No taps".
*/
export const problemLines = (problem: string): string[] =>
  problem
    .replace(/^Only 0 taps /v, 'No taps ')
    .replace(/^Only 1 taps /v, 'Only 1 tap ')
    .replace(/at least \d+$/v, (text) => `${text} clicks`)
    .split('; ')
    .map((part) => `${part[0]!.toUpperCase()}${part.slice(1)}.`)

/**
What a finished check says first: the latency, or what went wrong.
*/
export const resultHeadline = (result: LatencyMeasurement): string =>
  result.ok
    ? `Your sound plays ${describeLatency(result.latency)} late.`
    : problemLines(result.problem)[0]!

/**
The line under the headline of a measurement: how many taps it is from and
how even they were.
*/
export const resultDetail = (
  result: Extract<LatencyMeasurement, { ok: true }>
): string =>
  `From ${result.taps} taps, most within ${describeLatency(result.spread)} of each other.`

/**
The clicks as dots, a bar at a time: `●` for one played, `○` for one to
come, as in `●●●● ●●○○ ○○○○ ○○○○`.
*/
export const clickDots = (
  total: number,
  played: number,
  beatsPerBar = 4
): string => {
  const bars: string[] = []
  for (let start = 0; start < total; start += beatsPerBar) {
    let bar = ''
    for (
      let index = start;
      index < Math.min(total, start + beatsPerBar);
      index++
    ) {
      bar += index < played ? '●' : '○'
    }

    bars.push(bar)
  }

  return bars.join(' ')
}

/**
How saving the latency went: why it couldn't be saved, or a note to show
beside it, such as where a settings file with a mistake in it was kept.
Undefined when it saved and there is nothing to say.
*/
export type SaveOutcome = {
  readonly problem?: string
  readonly note?: string
}

/**
Keep a measured latency in the settings file with `updateSettings`, the
rest of the file as it was, and say how that went.
*/
export const saveLatency = (
  file: string,
  latency: number
): SaveOutcome | undefined => {
  try {
    const backup = updateSettings(file, { latency })
    return backup === undefined
      ? undefined
      : {
          note: `The file had a mistake in it, so the old one is kept as ${backup}`,
        }
  } catch (error) {
    return { problem: fileReason(error) }
  }
}

/**
How a latency check ended: go on into the app, or quit (Ctrl+C).

Going on, `latency` is there only when the player saved a measurement with
Enter, with `problem` when it couldn't be written to the file (the app
should still use it until it quits, and say why it wasn't kept) and `note`
for anything else to say, such as where a broken settings file was kept.
Esc, or Enter with nothing measured, goes on without one.
*/
export type CalibrationOutcome =
  | { readonly quit: true }
  | {
      readonly quit: false
      readonly latency?: number
      readonly problem?: string
      readonly note?: string
    }

/**
What to tell the player once the app has started, after a check that saved
a latency: why it couldn't be kept, then any note from saving it. Empty
when there is nothing to say.
*/
export const calibrationNotes = (
  outcome: CalibrationOutcome,
  app: string
): string[] => {
  if (outcome.quit || outcome.latency === undefined) {
    return []
  }

  return [
    ...(outcome.problem === undefined
      ? []
      : [
          `Couldn't save the latency: ${outcome.problem}. ${app} uses ${describeLatency(outcome.latency)} until you quit`,
        ]),
    ...(outcome.note === undefined ? [] : [outcome.note]),
  ]
}
