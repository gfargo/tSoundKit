import {
  Box as InkBox,
  useApp,
  useBoxMetrics,
  useInput,
  type RenderOptions,
} from 'ink'
import React, { useEffect, useReducer, useRef, useState } from 'react'
import {
  LATENCY_CHECK_TEMPO,
  LatencyCheck,
  type LatencyCheckOptions,
  type LatencyMeasurement,
} from './calibrate.js'
import {
  clickDots,
  problemLines,
  resultDetail,
  resultHeadline,
  saveLatency,
  type CalibrationClock,
  type CalibrationOutcome,
  type SaveOutcome,
} from './calibrate-parts.js'
import { Text } from './ink.js'
import { normalizeKey, splitKeys, type KeyPress } from './keys.js'
import { renderApp } from './start.js'
import {
  CannotSuspendError,
  suspendToShell,
  type SuspendTerminal,
} from './terminal.js'
import { cellWidth, homeShort } from './text.js'
import { ink } from './theme.js'

/**
The words and keys that are each app's own. Everything else on the screen
is the same in every app.
*/
export type CalibrateWording = {
  /**
  The app's name, for the title: `tBass latency check`.
  */
  readonly app: string
  /**
  The title's and the dots' colour. Default the theme's cyan.
  */
  readonly color?: string
  /**
  The colour of a failed measurement. Default the theme's yellow.
  */
  readonly warning?: string
  /**
  What Enter does when there is nothing to save, after "Enter": `plays`,
  `starts tPiano`. Default `starts <app>`.
  */
  readonly goOn?: string
  /**
  The keys that tap, in words: "Tap Space on each click you hear". Default
  `Space`.
  */
  readonly tapKeys?: string
  /**
  Whether a key press is a tap. Default Space; tDrums also taps on its pad
  keys.
  */
  readonly isTap?: (press: KeyPress) => boolean
  /**
  What saving the latency does for the player, after where it is saved.
  Default "What you record then lines up with what you heard."
  */
  readonly savedMeans?: string
  /**
  What to say when there is no sound output to measure, before
  "There's no sound output to measure, so nothing was saved." (which always
  shows, so a player is told nothing was saved), as in "The check needs a
  player that streams audio."
  */
  readonly unavailable?: string
}

export type CalibrateScreenProps = CalibrateWording & {
  /**
  Start a check: its clicks begin a moment later. Undefined when there's no
  sound output to measure.
  */
  readonly start: (() => LatencyCheck) | undefined
  /**
  Stop the clicks still to come, as `CalibrationClock.cancel` does. Called
  when the screen ends and before Ctrl+Z suspends.
  */
  readonly cancel?: () => void
  /**
  Why there's no sound output, shown under the "nothing was saved" line.
  */
  readonly problems?: readonly string[]
  /**
  The settings file the latency is saved to, to say where.
  */
  readonly file: string
  /**
  Save a measured latency, when the player presses Enter. Default
  `saveLatency(file, latency)`.
  */
  readonly save?: (latency: number) => SaveOutcome | undefined
  readonly onFinish: (outcome: CalibrationOutcome) => void
  /**
  How often the screen redraws while the clicks play, in milliseconds.
  */
  readonly tick?: number
  /**
  Hand the terminal to the shell on Ctrl+Z. Default `suspendToShell`; for
  tests.
  */
  readonly suspend?: (suspendTerminal: SuspendTerminal) => Promise<void>
}

const isSpace = (press: KeyPress): boolean => press.name === 'space'

const DEFAULT_SAVED_MEANS = 'What you record then lines up with what you heard.'

const NO_OUTPUT = "There's no sound output to measure, so nothing was saved."

const NO_PROBLEMS: readonly string[] = []

/**
What the screen says when there is no sound output to measure: why, and
what went wrong trying.
*/
function NoOutput({
  unavailable,
  problems,
}: {
  readonly unavailable: string | undefined
  readonly problems: readonly string[]
}) {
  return (
    <>
      {unavailable === undefined || unavailable === '' ? null : (
        <Text wrap="wrap">{unavailable}</Text>
      )}
      <Text wrap="wrap">{NO_OUTPUT}</Text>
      {problems.length === 0 ? null : (
        <Text dimColor wrap="wrap">
          {problems.join('; ')}
        </Text>
      )}
    </>
  )
}

/**
The longest of a footer's forms, longest first, that fits `width` columns;
the shortest when none does (it is cut at the edge then).
*/
export const fitFooter = (forms: readonly string[], width: number): string =>
  forms.find((form) => cellWidth(form) <= width) ?? forms.at(-1)!

/**
The latency check every app shows before its main screen (`--calibrate`):
a bar of clicks to find the beat, then three to tap along to, and the
typical gap between a click and its tap. Enter saves it as the latency
setting and goes on, Esc goes on without saving it, R measures again,
Ctrl+Z suspends and Ctrl+C quits.
*/
export function CalibrateScreen({
  app,
  color,
  warning,
  goOn = `starts ${app}`,
  tapKeys = 'Space',
  isTap = isSpace,
  savedMeans = DEFAULT_SAVED_MEANS,
  unavailable,
  start,
  cancel,
  problems = NO_PROBLEMS,
  file,
  save,
  onFinish,
  tick = 50,
  suspend = suspendToShell,
}: CalibrateScreenProps) {
  const { exit, suspendTerminal } = useApp()
  const [check, setCheck] = useState(() => start?.())
  const [result, setResult] = useState<LatencyMeasurement | undefined>()
  const [suspendProblem, setSuspendProblem] = useState<string | undefined>()
  const [, redraw] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    if (check === undefined || result !== undefined) {
      return
    }

    const timer = setInterval(() => {
      if (!check.done) {
        redraw()
        return
      }

      // Once: another tick can come before the screen has moved on.
      clearInterval(timer)
      setResult(check.result())
    }, tick)
    return () => {
      clearInterval(timer)
    }
  }, [check, result, tick])

  const again = () => {
    if (start === undefined) {
      return
    }

    setResult(undefined)
    setCheck(start())
  }

  const finish = (outcome: CalibrationOutcome) => {
    // Skipped while the clicks play, the rest would play on into the app.
    cancel?.()
    onFinish(outcome)
    exit()
  }

  const suspendNow = () => {
    // The clicks would play on while suspended: the check starts again after.
    const wasRunning = check !== undefined && result === undefined
    cancel?.()
    setSuspendProblem(undefined)
    suspend(suspendTerminal)
      .catch((error: unknown) => {
        setSuspendProblem(
          error instanceof CannotSuspendError
            ? `${error.message}: this terminal has no job control`
            : `Couldn't suspend: ${error instanceof Error ? error.message : String(error)}`
        )
      })
      .finally(() => {
        if (wasRunning) {
          again()
        }
      })
  }

  /**
  Handle one key; true to leave the rest of this read alone, as when the
  screen ends or the check starts again.
  */
  const handle = (press: KeyPress): boolean => {
    if (press.ctrl && press.char === 'c') {
      finish({ quit: true })
      return true
    }

    if (press.ctrl && press.char === 'z') {
      suspendNow()
      return true
    }

    if (check !== undefined && result === undefined) {
      if (press.name === 'escape') {
        finish({ quit: false })
        return true
      }

      if (isTap(press)) {
        check.tap()
        redraw()
      }

      return false
    }

    if (press.name === 'return' && result?.ok) {
      const { latency } = result
      const saved =
        save === undefined ? saveLatency(file, latency) : save(latency)
      finish({ quit: false, latency, ...saved })
      return true
    }

    if (press.name === 'return' || press.name === 'escape') {
      // Esc goes on without saving, even after a measurement.
      finish({ quit: false })
      return true
    }

    if (start !== undefined && !press.ctrl && press.char === 'r') {
      again()
      return true
    }

    return false
  }

  useInput((input, key) => {
    // Two taps that reach the app in one read still count as two.
    for (const [each, flags] of splitKeys(input, key)) {
      const press = normalizeKey(each, flags)
      if (press.type === 'release' || press.type === 'repeat') {
        continue
      }

      if (handle(press)) {
        return
      }
    }
  })

  const frameRef = useRef(null)
  const { width, hasMeasured } = useBoxMetrics(frameRef)
  const brand = color ?? ink('cyan')
  const problemColor = warning ?? ink('yellow')
  let body: React.ReactNode
  let keys: readonly string[]
  if (check === undefined) {
    body = <NoOutput unavailable={unavailable} problems={problems} />
    keys = [
      `Enter ${goOn}  Esc goes on  Ctrl+C quits`,
      `Enter ${goOn}  Esc on  Ctrl+C quits`,
      `Enter ${goOn}  Esc on`,
    ]
  } else if (result === undefined) {
    body = (
      <>
        <Text wrap="wrap">Tap {tapKeys} on each click you hear.</Text>
        <Text dimColor wrap="wrap">
          The first bar counts you in; the next three count.
        </Text>
        <Text> </Text>
        <Text wrap="truncate-end">
          <Text color={brand}>
            {clickDots(check.clicks.length, check.played)}
          </Text>
          <Text dimColor>
            {check.phase === 'listen' ? '  count-in' : '  tap along'}
          </Text>
        </Text>
        <Text>
          Taps: <Text bold>{check.tapCount}</Text>
        </Text>
      </>
    )
    keys = [
      `${tapKeys} taps  Esc skips  Ctrl+C quits`,
      `${tapKeys} taps  Esc skips`,
    ]
  } else if (result.ok) {
    body = (
      <>
        <Text bold wrap="wrap">
          {resultHeadline(result)}
        </Text>
        <Text wrap="wrap">{resultDetail(result)}</Text>
        <Text> </Text>
        <Text wrap="wrap">
          Enter saves it as the latency in {homeShort(file)}.
        </Text>
        {savedMeans === '' ? null : <Text wrap="wrap">{savedMeans}</Text>}
        <Text dimColor wrap="wrap">
          Esc {goOn} without saving it.
        </Text>
      </>
    )
    keys = [
      'Enter saves  Esc skips  R measures again  Ctrl+C quits',
      'Enter saves  Esc skips  R again  Ctrl+C quits',
      'Enter saves  Esc skips  R again',
    ]
  } else {
    body = (
      <>
        {problemLines(result.problem).map((line, index) => (
          <Text
            key={line}
            bold={index === 0}
            color={index === 0 ? problemColor : undefined}
            wrap="wrap"
          >
            {line}
          </Text>
        ))}
        <Text dimColor>Nothing was saved.</Text>
      </>
    )
    keys = [
      `R tries again  Enter ${goOn}  Esc goes on  Ctrl+C quits`,
      `R again  Enter ${goOn}  Esc on  Ctrl+C quits`,
      `R again  Enter ${goOn}  Esc on`,
    ]
  }

  return (
    <InkBox ref={frameRef} flexDirection="column" paddingX={1} width="100%">
      <Text wrap="truncate-end">
        <Text bold color={brand}>
          {app}
        </Text>
        <Text> latency check</Text>
        <Text dimColor>{`  ${check?.tempo ?? LATENCY_CHECK_TEMPO} BPM`}</Text>
      </Text>
      <Text> </Text>
      {body}
      {suspendProblem === undefined ? null : (
        <Text color={problemColor} wrap="wrap">
          {suspendProblem}
        </Text>
      )}
      <Text> </Text>
      <Text dimColor wrap="truncate-end">
        {fitFooter(keys, hasMeasured ? width - 2 : Infinity)}
      </Text>
    </InkBox>
  )
}

/**
The sound a check plays through: its clock, undefined when sound isn't
streaming and there is nothing to measure, with why not.
*/
export type CalibrationSound = {
  readonly clock: CalibrationClock | undefined
  /**
  Why there's no sound output, or other problems opening it.
  */
  readonly problems?: readonly string[]
  /**
  Called once the screen has ended: close an output opened for the check,
  or let the clicks go back to tFx.
  */
  readonly close?: () => void
}

export type CalibrateLatencyOptions = CalibrateWording & {
  /**
  The settings file the latency is saved to.
  */
  readonly file: string
  /**
  Open the sound the check plays its clicks through. The clicks aren't
  music, so keep them out of tFx: open an output of its own with no send,
  or hold the app's send while the check runs and let it go in `close`.
  */
  readonly open: () => CalibrationSound | Promise<CalibrationSound>
  /**
  Save the latency. Default `saveLatency(file, latency)`.
  */
  readonly save?: (latency: number) => SaveOutcome | undefined
  /**
  The check's tempo, clicks and timing. Default the shared check.
  */
  readonly check?: LatencyCheckOptions
  /**
  Ink's options, over those every app draws with (`renderApp`), and the
  check's own: the few lines are drawn whole each time.
  */
  readonly renderOptions?: RenderOptions
}

/**
Run the latency check before the main screen (`--calibrate`): open its
sound, show `CalibrateScreen` the way every app draws (`renderApp`: raw
mode early, the kitty keyboard, the alternate screen and Ctrl+C left to the
screen), then close the sound. Returns how it ended: quit, or go on with
the latency the player saved, if any.

```tsx
const track = new ClickTrack(SAMPLE_RATE)
const outcome = await calibrateLatency({
  app: 'tBass',
  goOn: 'plays',
  file: settingsFile,
  async open() {
    const { output, problems } = await openOutput(track, options)
    return {
      clock: output.kind === 'stream' ? clickTrackClock(output, track) : undefined,
      problems,
      close: () => output.close(),
    }
  },
})
```
*/
export const calibrateLatency = async ({
  open,
  check,
  renderOptions,
  ...props
}: CalibrateLatencyOptions): Promise<CalibrationOutcome> => {
  const { clock, problems, close } = await open()
  const begin =
    clock === undefined ? undefined : () => new LatencyCheck(clock, check)
  let outcome: CalibrationOutcome = { quit: false }
  try {
    const screen = renderApp(
      <CalibrateScreen
        {...props}
        start={begin}
        cancel={clock?.cancel?.bind(clock)}
        problems={problems}
        onFinish={(finished) => {
          outcome = finished
        }}
      />,
      { incrementalRendering: false, ...renderOptions }
    )
    await screen.waitUntilExit()
  } finally {
    close?.()
  }

  return outcome
}
