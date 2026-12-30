import { outputLevel } from './output-level.js'
import type { HubState } from './fx-protocol.js'
import { barWait, type BarWait } from './sync.js'
import { cellWidth } from './text.js'
import type { ThemeToken } from './theme.js'

export type { HubState } from './fx-protocol.js'
export type { ThemeToken } from './theme.js'

/**
One part of an app's header line, such as "120 BPM" or "swing 60%".

Parts with a `drop` go when the window is too narrow, highest first, whole,
so nothing is cut mid-word. Parts without one always stay. A part with a
`short` text and a `shorten` step takes the short text at that step, before
anything with a lower number goes; parts that always stay take their short
text, if they have one, only once nothing is left to drop.

A part with `between` texts takes those in turn, longest first, each time
it would take its short text, and `short` only after them: "sync: following
tdrums", then "sync: following", then "sync: follow".
*/
export type HeaderPart = {
  readonly text: string
  readonly short?: string
  /**
  Wordings between `text` and `short`, longest first, taken one at a time
  before `short`. Only used with a `short`; a header that doesn't know them
  goes from `text` straight to `short`, as before.
  */
  readonly between?: readonly string[]
  readonly shorten?: number
  readonly drop?: number
  /**
  The start of the text drawn bold, such as the tempo's number.
  */
  readonly strong?: string
  readonly bold?: boolean
  readonly dim?: boolean
  /**
  A theme token, or any Ink colour for an app's own colours.
  */
  readonly color?: ThemeToken | (string & {})
  /**
  Something is wrong (no player, loose timing): never dropped, drawn in the
  error colour, and the last to take its short text.
  */
  readonly problem?: boolean
}

/**
The space between parts.
*/
export const HEADER_GAP = '  '

/**
The drop step for parts that go before any other, like the tFx link.
*/
export const DROP_FIRST = 100

/**
How wide a line of these parts is, in cells.
*/
export const headerWidth = (parts: readonly HeaderPart[]): number =>
  parts.reduce((total, part) => total + cellWidth(part.text), 0) +
  HEADER_GAP.length * Math.max(0, parts.length - 1)

/**
The parts, without the ones left out: write a part as
`condition && { … }` or with `unlessDefault`, and pass the list here.
*/
export const headerParts = (
  parts: ReadonlyArray<HeaderPart | false | undefined>
): HeaderPart[] =>
  parts.filter(
    (part): part is HeaderPart => part !== false && part !== undefined
  )

/**
A part for a setting that is shown only when it isn't at its usual value,
so the header says only what is unusual: `unlessDefault(swing, 50, { text:
\`swing ${swing}%\`, drop: 2 })` shows nothing at 50%.
*/
export const unlessDefault = <T>(
  value: T,
  usual: T,
  part: HeaderPart | ((value: T) => HeaderPart)
): HeaderPart | undefined =>
  Object.is(value, usual)
    ? undefined
    : typeof part === 'function'
      ? part(value)
      : part

/**
The parts that fit in `width` cells. The ones that go first are left out,
whole, or take their short text, until the rest fit. Problems are never
left out. If even the parts that always stay don't fit, those with a short
text take it, problems last; past that the line is cut at its end.
*/
export const fitHeader = (
  parts: readonly HeaderPart[],
  width: number
): HeaderPart[] => {
  let shown = [...parts]
  const shorten = (part: HeaderPart) => {
    shown = shown.map((each) => {
      if (each !== part) {
        return each
      }

      const [next, ...rest] = each.between ?? []
      if (next !== undefined) {
        return { ...each, text: next, between: rest }
      }

      return {
        ...each,
        text: each.short!,
        short: undefined,
        between: undefined,
      }
    })
  }

  while (headerWidth(shown) > width) {
    // The next step: the highest drop or shorten still to take, the last
    // part on a tie.
    let step: { part: HeaderPart; drop: boolean; at: number } | undefined
    for (const part of shown) {
      if (
        part.drop !== undefined &&
        !part.problem &&
        part.drop >= (step?.at ?? 0)
      ) {
        step = { part, drop: true, at: part.drop }
      }

      if (
        part.short !== undefined &&
        part.shorten !== undefined &&
        part.shorten >= (step?.at ?? 0)
      ) {
        step = { part, drop: false, at: part.shorten }
      }
    }

    if (step !== undefined) {
      if (step.drop) {
        const { part } = step
        shown = shown.filter((each) => each !== part)
      } else {
        shorten(step.part)
      }

      continue
    }

    // Nothing left to drop: the parts that stay take their short texts,
    // problems last, one at a time from the end.
    const next =
      shown.findLast((part) => part.short !== undefined && !part.problem) ??
      shown.findLast((part) => part.short !== undefined)
    if (next === undefined) {
      break
    }

    shorten(next)
  }

  return shown
}

export type SoundState = {
  /**
  The player's name, such as `sox`. Left out while the player is still
  starting, which is fine: only `noPlayer` says there is none.
  */
  readonly player?: string
  /**
  The player turned the sound off, as with `--output none`: shown, plain,
  and never dropped, but not a problem.
  */
  readonly off?: boolean
  /**
  The player muted the app for now, as with tPiano's M: "muted", plain and
  never dropped.
  */
  readonly muted?: boolean
  /**
  No player was found.
  */
  readonly noPlayer?: boolean
  /**
  The player was found but stopped working, and the app gave up on it.
  With `player`, the one that played last and gave up ("sound: sox
  failed"); without it, players were tried and none started ("sound:
  failed").
  */
  readonly failed?: boolean
  /**
  The player plays with loose timing, as PowerShell does.
  */
  readonly looseTiming?: boolean
  /**
  How loud the app is, when a fader has it below full: `vol 64%`. Default
  what `outputLevel` says.
  */
  readonly volume?: string | undefined
}

/**
The sound part of the header: nothing while a player works as it should,
or is still starting. When the player turned the sound off, "sound: off"
(short "no sound"), and when they muted it, "muted": plain, never dropped,
not problems. Below full volume, "vol 64%". When something is wrong, a problem, never dropped and drawn
in the error colour: "sound: no player", "sound: failed" ("sound: sox
failed" when `player` names the one that gave up) or "sound: powershell
(loose timing)", each with a short form.
*/
export const soundPart = ({
  player,
  off = false,
  muted = false,
  noPlayer = false,
  failed = false,
  looseTiming = false,
  volume = outputLevel.text,
}: SoundState): HeaderPart | undefined => {
  if (off) {
    return { text: 'sound: off', short: 'no sound' }
  }

  if (noPlayer) {
    return { text: 'sound: no player', short: 'no player', problem: true }
  }

  if (failed) {
    return {
      text: player === undefined ? 'sound: failed' : `sound: ${player} failed`,
      short: 'no sound',
      problem: true,
    }
  }

  if (looseTiming) {
    return {
      text: `sound: ${player ?? 'player'} (loose timing)`,
      short: 'loose timing',
      problem: true,
    }
  }

  if (muted) {
    return { text: 'muted', color: 'muted' }
  }

  return volume === undefined ? undefined : { text: volume }
}

/**
The tFx part: "→ tFx Dub" while the app is linked to tFx, with the look
tFx plays it through, and nothing otherwise. It drops before any other
part, after first shortening to "→ tFx". Give it what `FxSend.state` or
`onState` says.
*/
export const fxPart = (state: HubState | undefined): HeaderPart | undefined =>
  state === undefined
    ? undefined
    : {
        text: state.look === '' ? '→ tFx' : `→ tFx ${state.look}`,
        short: '→ tFx',
        shorten: DROP_FIRST + 1,
        drop: DROP_FIRST,
        color: 'link',
      }

/**
A header part that can wait for the other apps' next bar: while `wait` is
set, `showWait` puts the countdown in its place.
*/
export type WaitingPart = HeaderPart & {
  /**
  When play starts on the shared bar, from `--sync`, or nothing once it has.
  */
  readonly wait?: BarWait | undefined
}

/**
The play part: "▶ playing", bold in the playing colour, or "■ stopped",
with "▶" and "■" as their short texts. Give it the wait for the other apps'
next bar, and `showWait` counts down the beats in its place.
*/
export const playPart = ({
  playing,
  wait,
}: {
  readonly playing: boolean
  readonly wait?: BarWait | undefined
}): WaitingPart =>
  playing
    ? {
        text: '▶ playing',
        short: '▶',
        bold: true,
        color: 'playing',
        ...(wait !== undefined && { wait }),
      }
    : { text: '■ stopped', short: '■' }

/**
The tempo part, "120 BPM" with the number bold. A tempo with a fraction
shows one decimal place, "92.5 BPM".
*/
export const tempoPart = (bpm: number): HeaderPart => {
  const tempo = String(Math.round(bpm * 10) / 10)
  return { text: `${tempo} BPM`, strong: tempo }
}

export type RecordState = {
  /**
  Recording is on: REC shows.
  */
  readonly armed: boolean
  /**
  The beats left to count in, while the count-in runs.
  */
  readonly countingIn?: number | undefined
  /**
  Notes are going in now: playing, and not waiting for a bar or a count-in.
  REC is dim until then.
  */
  readonly rolling: boolean
  /**
  The bar of the take being made, shown after REC while it rolls.
  */
  readonly bar?: number | undefined
  /**
  The drop step of the dim REC while counting in, so the count, which
  matters more, keeps its room. It stays by default.
  */
  readonly countInDrop?: number | undefined
}

/**
The recording parts: nothing while recording is off; "● REC" dim while it
is armed and waits; dim beside "count-in 3", bold in the waiting colour,
while counting in; and "● REC bar 2", bold in the recording colour, while
notes go in.
*/
export const recordParts = ({
  armed,
  countingIn,
  rolling,
  bar,
  countInDrop,
}: RecordState): HeaderPart[] => {
  if (!armed) {
    return []
  }

  if (countingIn !== undefined) {
    return [
      {
        text: '● REC',
        dim: true,
        ...(countInDrop !== undefined && { drop: countInDrop }),
      },
      { text: `count-in ${countingIn}`, bold: true, color: 'wait' },
    ]
  }

  if (!rolling) {
    return [{ text: '● REC', dim: true }]
  }

  return [
    {
      text: `● REC${bar === undefined ? '' : ` bar ${bar}`}`,
      bold: true,
      color: 'record',
    },
  ]
}

/**
The parts that fit in `width`, as `fitHeader` leaves them, with each part
that waits for the other apps' next bar saying so instead: "starts on the
next bar, in 3 beats" down to "in 3", bold in the waiting colour, the
longest that fits in the room the part had and any left at the end of the
line, so the other parts stay put.

```ts
<HeaderLine parts={showWait(parts, width)} width={width} />
```
*/
export const showWait = (
  parts: readonly WaitingPart[],
  width: number
): HeaderPart[] => {
  const shown: readonly WaitingPart[] = fitHeader(parts, width)
  const spare = Math.max(0, width - headerWidth(shown))
  return shown.map(({ wait, ...part }) => {
    if (wait === undefined) {
      return part
    }

    const text = barWait({ ...wait, room: cellWidth(part.text) + spare })
    return text === undefined
      ? part
      : { text, bold: part.bold, color: 'wait' as const }
  })
}
