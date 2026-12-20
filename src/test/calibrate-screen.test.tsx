import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import {
  calibrateLatency,
  calibrationNotes,
  CalibrateScreen,
  clickDots,
  ClickTrack,
  clickTrackClock,
  describeLatency,
  fitFooter,
  LatencyCheck,
  problemLines,
  resultDetail,
  resultHeadline,
  saveLatency,
  type CalibrateScreenProps,
  type CalibrationOutcome,
} from '../calibrate-entry.js'
import { Box } from '../ink.js'

const ENTER = '\r'
const ESC = '\u{1B}'
const CTRL_C = '\u{3}'
const CTRL_Z = '\u{1A}'

const plain = (frame = ''): string =>
  stripVTControlCharacters(frame)
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')

/**
Wait for the screen to catch up, as slow as the machine is.
*/
const until = async (done: () => boolean): Promise<void> => {
  for (let waited = 0; waited < 5000; waited += 5) {
    if (done()) {
      return
    }

    // eslint-disable-next-line no-await-in-loop
    await delay(5)
  }

  throw new Error('The screen never caught up')
}

/**
Long enough for a key that should change nothing to have been read.
*/
const settle = async () => delay(80)

test.serial('a latency and a failed measurement in words', (t) => {
  t.is(describeLatency(0.0624), '62 ms')
  t.deepEqual(
    problemLines('Only 0 taps landed near a click; tap along to at least 8'),
    ['No taps landed near a click.', 'Tap along to at least 8 clicks.']
  )
  t.deepEqual(
    problemLines('Only 1 taps landed near a click; tap along to at least 8'),
    ['Only 1 tap landed near a click.', 'Tap along to at least 8 clicks.']
  )
  t.deepEqual(
    problemLines(
      'The taps were too uneven to measure; try again, tapping on each click'
    ),
    [
      'The taps were too uneven to measure.',
      'Try again, tapping on each click.',
    ]
  )
  const measured = {
    ok: true,
    latency: 0.062,
    taps: 11,
    spread: 0.008,
  } as const
  t.is(resultHeadline(measured), 'Your sound plays 62 ms late.')
  t.is(resultDetail(measured), 'From 11 taps, most within 8 ms of each other.')
  t.is(
    resultHeadline({ ok: false, problem: 'Not enough clicks to measure' }),
    'Not enough clicks to measure.'
  )
})

test.serial('after a check, the app says what saving it said', (t) => {
  t.deepEqual(calibrationNotes({ quit: true }, 'tBass'), [])
  t.deepEqual(calibrationNotes({ quit: false }, 'tBass'), [])
  t.deepEqual(calibrationNotes({ quit: false, latency: 0.062 }, 'tBass'), [])
  t.deepEqual(
    calibrationNotes(
      { quit: false, latency: 0.062, problem: 'EACCES: permission denied' },
      'tBass'
    ),
    [
      "Couldn't save the latency: EACCES: permission denied. tBass uses 62 ms until you quit",
    ]
  )
  t.deepEqual(
    calibrationNotes(
      { quit: false, latency: 0.062, note: 'The file had a mistake in it' },
      'tBand'
    ),
    ['The file had a mistake in it']
  )
})

test.serial('the dots show the clicks a bar at a time', (t) => {
  t.is(clickDots(16, 0), '○○○○ ○○○○ ○○○○ ○○○○')
  t.is(clickDots(16, 6), '●●●● ●●○○ ○○○○ ○○○○')
  t.is(clickDots(6, 4, 3), '●●● ●○○')
})

test.serial(
  'the click track plays each click on its frame, and cancel drops the rest',
  (t) => {
    const high = new Float32Array([1, 1])
    const low = new Float32Array([0.5])
    const track = new ClickTrack(100, {
      channels: 1,
      volume: 1,
      sounds: { high, low },
    })
    const clock = clickTrackClock({ sentTime: () => 0.25 }, track)
    t.is(clock.now(), 0.25)
    clock.click(0.02, true)
    clock.click(0.05, false)
    clock.click(0.09, false)
    t.deepEqual([...track.render(4)], [0, 0, 1, 1])
    t.deepEqual([...track.render(4)], [0, 0.5, 0, 0])
    clock.cancel!()
    t.deepEqual([...track.render(4)], [0, 0, 0, 0])
    // A click asked for in the past plays at the next frame.
    track.schedule(0, false)
    t.deepEqual([...track.render(2)], [0.5, 0])
    const stereo = new ClickTrack(100, { volume: 1, sounds: { high, low } })
    stereo.schedule(1, false)
    t.deepEqual([...stereo.render(2)], [0, 0, 0.5, 0.5])
  }
)

test.serial(
  'saveLatency keeps the rest of the file and says when it was broken',
  (t) => {
    const folder = fs.mkdtempSync(
      path.join(os.tmpdir(), 'tsoundkit-calibrate-')
    )
    const file = path.join(folder, 'settings.json')
    fs.writeFileSync(file, '{"tempo": 100}\n')
    t.is(saveLatency(file, 0.062), undefined)
    t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
      tempo: 100,
      latency: 0.062,
    })
    fs.writeFileSync(file, '{"tempo": 1')
    const kept = saveLatency(file, 0.05)
    t.regex(
      kept?.note ?? '',
      /^The file had a mistake in it, so the old one is kept as .*settings\.broken-/v
    )
    t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { latency: 0.05 })
    // A folder where the file should be can't be written.
    const blocked = path.join(folder, 'blocked')
    fs.mkdirSync(path.join(blocked, 'settings.json'), { recursive: true })
    t.truthy(saveLatency(path.join(blocked, 'settings.json'), 0.05)?.problem)
    fs.rmSync(folder, { recursive: true, force: true })
  }
)

/**
A clock that moves only when told, keeping the clicks sent and how often
they were cancelled.
*/
const fakeClock = () => {
  let time = 10
  const clicks: number[] = []
  let cancelled = 0
  return {
    clock: {
      now: () => time,
      click(at: number) {
        clicks.push(at)
      },
      cancel() {
        cancelled++
      },
    },
    clicks,
    cancelled: () => cancelled,
    moveTo(to: number) {
      time = to
    },
  }
}

const SETTINGS = '/settings/tbass/settings.json'

/**
The screen in a window `width` columns wide, with a check on a fake clock.
*/
const screen = (width: number, props: Partial<CalibrateScreenProps> = {}) => {
  const fake = fakeClock()
  const checks: LatencyCheck[] = []
  const outcomes: CalibrationOutcome[] = []
  const saved: number[] = []
  const app = render(
    <Box width={width}>
      <CalibrateScreen
        app="tBass"
        goOn="plays"
        file={SETTINGS}
        start={() => {
          const check = new LatencyCheck(fake.clock)
          checks.push(check)
          return check
        }}
        cancel={fake.clock.cancel}
        save={(latency) => {
          saved.push(latency)
          return undefined
        }}
        tick={5}
        onFinish={(outcome) => {
          outcomes.push(outcome)
        }}
        {...props}
      />
    </Box>
  )
  const check = () => checks.at(-1)!
  return {
    ...fake,
    app,
    frame: () => plain(app.lastFrame()),
    check,
    checks,
    outcomes,
    saved,
    /**
    Tap Space on each click that counts, `late` seconds after it, then let
    the check end.
    */
    async tapAlong(late: number) {
      const jitter = [0.004, -0.004, 0.002, -0.002, 0, 0]
      const before = check().tapCount
      for (const [index, click] of check().counted.entries()) {
        fake.moveTo(click + late + jitter[index % jitter.length]!)
        app.stdin.write(' ')
        // Each tap is read before the clock moves on.
        // eslint-disable-next-line no-await-in-loop
        await until(() => check().tapCount === before + index + 1)
      }

      fake.moveTo(check().clicks.at(-1)! + 1)
      await until(() => !plain(app.lastFrame()).includes('Taps:'))
    },
  }
}

test.serial('the screen while the clicks play, at 50 columns', async (t) => {
  const run = screen(50)
  t.is(
    run.frame(),
    [
      ' tBass latency check  90 BPM',
      '',
      ' Tap Space on each click you hear.',
      ' The first bar counts you in; the next three',
      ' count.',
      '',
      ' ○○○○ ○○○○ ○○○○ ○○○○  count-in',
      ' Taps: 0',
      '',
      ' Space taps  Esc skips  Ctrl+C quits',
    ].join('\n')
  )
  run.moveTo(run.check().counted[1]! + 0.01)
  run.app.stdin.write(' ')
  await until(() => run.frame().includes(' Taps: 1'))
  t.true(run.frame().includes(' ●●●● ●●○○ ○○○○ ○○○○  tap along'))
  t.true(run.frame().includes(' Taps: 1'))
  run.app.unmount()
})

test.serial('fitFooter takes the longest form that fits', (t) => {
  const forms = ['one two three', 'one two', 'one']
  t.is(fitFooter(forms, Infinity), 'one two three')
  t.is(fitFooter(forms, 13), 'one two three')
  t.is(fitFooter(forms, 12), 'one two')
  t.is(fitFooter(forms, 3), 'one')
  t.is(fitFooter(forms, 1), 'one', 'cut at the edge when none fits')
})

type FooterState = 'noSound' | 'tapping' | 'measured' | 'failed'

const FULL_FOOTERS: Record<FooterState, string> = {
  noSound: 'Enter plays  Esc goes on  Ctrl+C quits',
  tapping: 'Space taps  Esc skips  Ctrl+C quits',
  measured: 'Enter saves  Esc skips  R measures again  Ctrl+C quits',
  failed: 'R tries again  Enter plays  Esc goes on  Ctrl+C quits',
}

/**
The screen in one of its four states, in a window `width` columns wide.
*/
const screenIn = async (
  state: FooterState,
  width: number,
  goOn: string | undefined
) => {
  const run = screen(width, {
    goOn,
    ...(state === 'noSound' && { start: undefined }),
  })
  if (state === 'measured') {
    await run.tapAlong(0.08)
  } else if (state === 'failed') {
    run.moveTo(run.check().clicks.at(-1)! + 1)
    await until(() => run.frame().includes('Nothing was saved.'))
  }

  return run
}

test.serial('every footer fits whole at 50, 60 and 80 columns', async (t) => {
  // A long `goOn` is only at risk where the window is narrowest.
  for (const [goOn, widths] of [
    ['plays', [50, 60, 80]],
    ['starts tPiano', [50]],
  ] as const) {
    for (const width of widths) {
      for (const state of Object.keys(FULL_FOOTERS) as FooterState[]) {
        // eslint-disable-next-line no-await-in-loop
        const run = await screenIn(state, width, goOn)
        const footer = run.frame().split('\n').at(-1)!.trim()
        const label = `${state}, "${goOn}", ${width} columns: ${footer}`
        t.false(footer.includes('…'), `cut: ${label}`)
        t.true(footer.length + 2 <= width, `too wide: ${label}`)
        t.regex(footer, /Esc/v, label)
        // With room to spare, the whole wording.
        t.is(
          footer,
          width === 80 && goOn === 'plays' ? FULL_FOOTERS[state] : footer,
          label
        )

        run.app.unmount()
      }
    }
  }
})

test.serial('a measurement waits for Enter to be saved', async (t) => {
  const run = screen(60)
  await run.tapAlong(0.08)
  t.is(
    run.frame(),
    [
      ' tBass latency check  90 BPM',
      '',
      ' Your sound plays 80 ms late.',
      ' From 12 taps, most within 2 ms of each other.',
      '',
      ' Enter saves it as the latency in',
      ' /settings/tbass/settings.json.',
      ' What you record then lines up with what you heard.',
      ' Esc plays without saving it.',
      '',
      ' Enter saves  Esc skips  R measures again  Ctrl+C quits',
    ].join('\n')
  )
  t.deepEqual(run.saved, [], 'nothing saved before Enter')
  run.app.stdin.write(ENTER)
  await until(() => run.outcomes.length > 0)
  t.deepEqual(run.saved, [0.08])
  t.deepEqual(run.outcomes, [{ quit: false, latency: 0.08 }])
  t.is(run.cancelled(), 1, 'the clicks are stopped as the screen ends')
})

test.serial('Esc after a measurement goes on without saving it', async (t) => {
  const run = screen(60)
  await run.tapAlong(0.05)
  run.app.stdin.write(ESC)
  await until(() => run.outcomes.length > 0)
  t.deepEqual(run.saved, [])
  t.deepEqual(run.outcomes, [{ quit: false }])
})

test.serial('a save that fails comes back with the latency', async (t) => {
  const run = screen(60, {
    save: () => ({ problem: 'EACCES: permission denied' }),
  })
  await run.tapAlong(0.05)
  run.app.stdin.write(ENTER)
  await until(() => run.outcomes.length > 0)
  t.deepEqual(run.outcomes, [
    { quit: false, latency: 0.05, problem: 'EACCES: permission denied' },
  ])
})

test.serial('the app words its own lines and its own tap keys', async (t) => {
  const run = screen(70, {
    app: 'tDrums',
    goOn: 'starts tDrums',
    tapKeys: 'Space or a pad key',
    isTap: (press) => press.name === 'space' || press.char === 'q',
    savedMeans: 'Hits then land where you heard them.',
  })
  t.true(
    run.frame().includes(' Tap Space or a pad key on each click you hear.')
  )
  t.true(run.frame().includes(' Space or a pad key taps  Esc skips'))
  run.moveTo(run.check().counted[0]! + 0.02)
  run.app.stdin.write('q')
  await until(() => run.check().tapCount === 1)
  t.is(run.check().tapCount, 1)
  run.app.stdin.write('w')
  await settle()
  t.is(run.check().tapCount, 1, 'other keys do not tap')
  await run.tapAlong(0.04)
  t.true(
    run.frame().includes('Hits then land where you heard them.'),
    run.frame()
  )
  t.true(run.frame().includes(' Esc starts tDrums without saving it.'))
  run.app.unmount()
})

test.serial(
  'a failed measurement says why, saves nothing, and R tries again',
  async (t) => {
    const run = screen(50)
    run.moveTo(run.check().clicks.at(-1)! + 1)
    await until(() => run.frame().includes('Nothing was saved.'))
    t.is(
      run.frame(),
      [
        ' tBass latency check  90 BPM',
        '',
        ' No taps landed near a click.',
        ' Tap along to at least 8 clicks.',
        ' Nothing was saved.',
        '',
        ' R again  Enter plays  Esc on  Ctrl+C quits',
      ].join('\n')
    )
    run.app.stdin.write('r')
    await until(() => run.frame().includes('count-in'))
    t.is(run.checks.length, 2)
    t.true(run.frame().includes('count-in'))
    run.moveTo(run.check().clicks.at(-1)! + 1)
    await until(() => run.frame().includes('Nothing was saved.'))
    run.app.stdin.write(ENTER)
    await until(() => run.outcomes.length > 0)
    t.deepEqual(run.saved, [])
    t.deepEqual(run.outcomes, [{ quit: false }])
  }
)

test.serial('Esc while the clicks play skips, and Ctrl+C quits', async (t) => {
  const skipped = screen(50)
  skipped.app.stdin.write(ESC)
  await until(() => skipped.outcomes.length > 0)
  t.deepEqual(skipped.outcomes, [{ quit: false }])
  t.is(skipped.cancelled(), 1)
  const quit = screen(50)
  await quit.tapAlong(0.05)
  quit.app.stdin.write(CTRL_C)
  await until(() => quit.outcomes.length > 0)
  t.deepEqual(quit.outcomes, [{ quit: true }])
  t.deepEqual(quit.saved, [])
})

test.serial(
  'Ctrl+Z stops the clicks, suspends, and starts the check again',
  async (t) => {
    const suspended: number[] = []
    const run = screen(60, {
      async suspend() {
        suspended.push(run.cancelled())
      },
    })
    run.app.stdin.write(CTRL_Z)
    await until(() => run.checks.length === 2)
    t.deepEqual(suspended, [1], 'clicks cancelled before suspending')
    t.is(run.checks.length, 2, 'a new check after fg')
    t.deepEqual(run.outcomes, [])
    run.app.unmount()
  }
)

test.serial(
  'Ctrl+Z after a measurement keeps it, and says when it cannot suspend',
  async (t) => {
    const run = screen(60, {
      async suspend() {
        throw new Error('no shell')
      },
    })
    await run.tapAlong(0.05)
    run.app.stdin.write(CTRL_Z)
    await until(() => run.frame().includes("Couldn't suspend"))
    t.is(run.checks.length, 1)
    t.true(run.frame().includes("Couldn't suspend: no shell"))
    t.true(run.frame().includes('Your sound plays 50 ms late.'))
    run.app.unmount()
  }
)

test.serial('with no sound output there is nothing to measure', async (t) => {
  const run = screen(50, {
    start: undefined,
    problems: ['No sound player found'],
  })
  t.is(
    run.frame(),
    [
      ' tBass latency check  90 BPM',
      '',
      " There's no sound output to measure, so nothing",
      ' was saved.',
      ' No sound player found',
      '',
      ' Enter plays  Esc goes on  Ctrl+C quits',
    ].join('\n')
  )
  run.app.stdin.write(ENTER)
  await until(() => run.outcomes.length > 0)
  t.deepEqual(run.outcomes, [{ quit: false }])
  const esc = screen(50, { start: undefined })
  esc.app.stdin.write(ESC)
  await until(() => esc.outcomes.length > 0)
  t.deepEqual(esc.outcomes, [{ quit: false }])
  const worded = screen(50, {
    app: 'tPiano',
    goOn: undefined,
    start: undefined,
    unavailable: 'The check needs a player that streams audio.',
  })
  // Added to the default words, not in place of them.
  t.true(
    worded.frame().includes(' The check needs a player that streams audio.')
  )
  t.true(worded.frame().includes("There's no sound output to measure"))
  t.true(worded.frame().includes('was saved.'))
  t.true(
    worded.frame().includes(' Enter starts tPiano  Esc goes on  Ctrl+C quits')
  )
  worded.app.unmount()
})

/**
A terminal for `calibrateLatency` to draw on.
*/
const terminal = () => {
  const stdout = Object.assign(new PassThrough(), { columns: 60, rows: 20 })
  stdout.resume()
  const stdin = Object.assign(new PassThrough(), {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- as process.stdin has it
    isTTY: true,
    setRawMode() {
      return stdin
    },
    ref() {
      return stdin
    },
    unref() {
      return stdin
    },
  })
  return { stdout, stdin }
}

test.serial(
  'calibrateLatency opens the sound, runs the screen, and closes it',
  async (t) => {
    const { stdout, stdin } = terminal()
    let closed = 0
    const ran = calibrateLatency({
      app: 'tBand',
      file: SETTINGS,
      open: async () => ({
        clock: undefined,
        problems: ['No sound player found'],
        close() {
          closed++
        },
      }),
      renderOptions: {
        stdout: stdout as unknown as NodeJS.WriteStream,
        stdin: stdin as unknown as NodeJS.ReadStream,
        alternateScreen: false,
        kittyKeyboard: { mode: 'disabled' },
        patchConsole: false,
      },
    })
    await delay(50)
    t.is(closed, 0)
    // Until the screen is reading keys, as slow as the machine is.
    const pressing = setInterval(() => {
      stdin.write(ENTER)
    }, 50)
    const outcome = await ran
    clearInterval(pressing)
    t.deepEqual(outcome, { quit: false })
    t.is(closed, 1)
  }
)
