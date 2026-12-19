/*
The tests tPiano had for its own copy of the looper, run on the kit's looper
as tPiano binds it (see ./tpiano.ts), so the two stay one.
*/
import test from 'ava'
import {
  barWait,
  beatsUntil,
  SyncFollower,
  type SyncGrid,
  type SyncRole,
} from '../../sync.js'
import {
  BAR_TICKS,
  LoopSync,
  MAX_TEMPO,
  MIN_TEMPO,
  PPQ,
  type FrameClock,
} from '../../looper.js'
import { LINK_START } from '../loop-helpers.js'
import { FakeEngine, FakeLink, Looper } from './tpiano.js'

const SYNC_APP = 'tpiano'

/**
The fake engine runs at 9600 frames a second: at 60 bpm a beat is 9600
frames and a bar 38 400.
*/
const RATE = 9600
const BEAT = PPQ * 100
const BAR = BAR_TICKS * 100
/**
Frame 0 is due at 1000 s on the link's clock and heard 70 ms later.
*/
const START = LINK_START
const DELAY = 0.07

const fakeClock = (): FrameClock => ({
  heardAt: (frame) => START + frame / RATE + DELAY,
  frameHeardAt: (time) => (time - START - DELAY) * RATE,
})

const setup = (
  role: SyncRole = 'leader',
  grid: Partial<SyncGrid> = {},
  tempo = 60
) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo })
  const link = new FakeLink(role, grid)
  link.self = SYNC_APP
  const clock = fakeClock()
  const remote: string[] = []
  const follower = new SyncFollower(link, {
    self: SYNC_APP,
    name: 'tPiano',
    appTempo: () => looper.tempo,
    setTempo(next) {
      looper.followTempo(next)
    },
    range: { min: MIN_TEMPO, max: MAX_TEMPO },
    say(message) {
      remote.push(message)
    },
  })
  const sync = new LoopSync({ link, clock, looper, follower })
  return { engine, looper, link, clock, sync, remote }
}

/**
Grid bars from `from` up to `to`, as times on the link's clock rounded to
the millisecond.
*/
const gridBars = (grid: SyncGrid, from: number, to: number): number[] => {
  const bar = (grid.beatsPerBar * 60) / grid.tempo
  const bars: number[] = []
  for (
    let time = grid.anchor + Math.ceil((from - grid.anchor) / bar) * bar;
    time < to;
    time += bar
  ) {
    bars.push(Math.round(time * 1000) / 1000)
  }

  return bars
}

/**
When the accented clicks are heard, rounded to the millisecond.
*/
const accentTimes = (engine: FakeEngine, clock: FrameClock): number[] =>
  engine.clicks
    .filter((click) => click.accent)
    .map((click) => Math.round(clock.heardAt(click.frame) * 1000) / 1000)

/**
Count in, play `midi` 3000 frames (0.31 s) after the grid's second bar, and
close a one-bar loop. Returns the frame the loop starts on.
*/
const recordOnGrid = (engine: FakeEngine, looper: Looper, midi = 60) => {
  looper.record()
  // The grid bar at 1000.53 s is heard from frame 4416.
  const loopStart = 4416 + BAR
  engine.advanceTo(loopStart + 3000)
  const handle = looper.noteStart(midi)
  engine.advance(1000)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + BAR - 500)
  looper.record()
  return loopStart
}

test('following, tPiano takes the grid tempo and passes nothing back', (t) => {
  const { looper, link } = setup('follower', { tempo: 123.4 }, 96)
  t.is(looper.tempo, 123.4)
  t.deepEqual(link.tempos, [])
})

test('the count-in waits for the grid bar, as heard after the latency', (t) => {
  const { engine, looper, link, clock } = setup()
  looper.record()
  t.is(looper.state, 'armed')
  engine.advance(3 * BAR)
  // The first bar after 1000.07 s, the time frame 0 is heard, plus the
  // lead: 1000.53 s, which is heard from frame (0.53 - 0.07) * 9600.
  t.is(engine.clicks[0]?.frame, 4416)
  t.true(engine.clicks[0]?.accent)
  t.is(engine.clicks[1]?.frame, 4416 + BEAT)
  t.deepEqual(
    accentTimes(engine, clock),
    gridBars(link.grid, START, clock.heardAt(engine.frame))
  )
})

test('the first note starts the loop on the nearest grid bar', (t) => {
  const { engine, looper } = setup()
  const loopStart = recordOnGrid(engine, looper)
  t.is(looper.loopTicks, BAR_TICKS)
  engine.advanceTo(loopStart + 3 * BAR)
  // Played 30 ticks into the bar, it plays back there on every pass.
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on),
    [loopStart + BAR + 3000, loopStart + 2 * BAR + 3000]
  )
})

test('a first note played just before a grid bar starts the loop on it', (t) => {
  const { engine, looper } = setup()
  looper.record()
  const bar = 4416 + BAR
  engine.advanceTo(bar - 1000)
  const handle = looper.noteStart(60)
  engine.advance(500)
  looper.noteEnd(handle)
  engine.advanceTo(bar + BAR - 1500)
  looper.record()
  engine.advanceTo(bar + 3 * BAR)
  // Ten ticks early, it folds round to the end of the one-bar loop.
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on),
    [bar + BAR - 1000, bar + 2 * BAR - 1000, bar + 3 * BAR - 1000]
  )
})

test('playing a loop again starts on the next grid bar', (t) => {
  const { engine, looper, clock, link } = setup()
  recordOnGrid(engine, looper)
  looper.playStop()
  t.is(looper.state, 'stopped')
  engine.advance(12_345)
  const from = engine.frame
  engine.notes = []
  looper.playStop()
  engine.advance(2 * BAR)
  const [next] = gridBars(
    link.grid,
    clock.heardAt(from) + 0.1,
    clock.heardAt(from) + 5
  )
  const first = engine.notesFor(60)[0]!
  t.is(Math.round(clock.heardAt(first.on - 3000) * 1000) / 1000, next!)
})

test("another app's tempo is taken without being passed back", (t) => {
  const { looper, link, remote } = setup('follower')
  link.change(72, 'tdrums')
  t.is(looper.tempo, 72)
  t.deepEqual(link.tempos, [])
  t.deepEqual(remote, ['tdrums set the tempo to 72 BPM'])
})

test('a tempo set here goes to the other apps once', (t) => {
  const leading = setup('leader')
  leading.looper.setTempo(100)
  // The leader hears its own change back, and leaves it.
  t.deepEqual(leading.link.tempos, [100])
  t.deepEqual(leading.remote, [])
  t.is(leading.looper.tempo, 100)

  const following = setup('follower')
  following.looper.tap(0)
  following.looper.tap(RATE / 2)
  t.deepEqual(following.link.tempos, [120])
})

test('after a tempo change the bars come back onto the grid', (t) => {
  const { engine, looper, link, clock } = setup()
  const loopStart = recordOnGrid(engine, looper)
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  // The leader changed it a little before tPiano heard about it.
  link.change(90, 'tdrums', clock.heardAt(engine.frame) - 0.2)
  engine.clicks = []
  engine.notes = []
  const from = clock.heardAt(engine.frame)
  engine.advance(4 * RATE * 3)
  t.deepEqual(
    accentTimes(engine, clock),
    gridBars(link.grid, from, clock.heardAt(engine.frame))
  )
  // The loop's note still plays once a pass, 30 ticks after each bar.
  const ticks = (30 * RATE * 60) / (90 * PPQ)
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on),
    engine.clicks
      .filter((click) => click.accent)
      .map((click) => Math.round(click.frame + ticks))
  )
})

for (const drift of [0.005, -0.005]) {
  test(`drift of ${drift * 1000} ms is taken up at the next bar`, (t) => {
    const { engine, looper, link, clock } = setup()
    const loopStart = recordOnGrid(engine, looper)
    engine.advanceTo(loopStart + 2 * BAR + BEAT)
    link.grid = { ...link.grid, anchor: link.grid.anchor + drift }
    engine.notes = []
    engine.clicks = []
    engine.advanceTo(loopStart + 6 * BAR)
    // One note a pass, none doubled or skipped, each on the moved bar.
    t.deepEqual(
      engine.notesFor(60).map((note) => note.on),
      [3, 4, 5].map(
        (bar) => loopStart + bar * BAR + Math.round(drift * RATE) + 3000
      )
    )
    t.deepEqual(
      accentTimes(engine, clock),
      gridBars(
        link.grid,
        clock.heardAt(loopStart + 2.5 * BAR),
        clock.heardAt(loopStart + 6 * BAR)
      )
    )
  })
}

test('on a grid of three beats, beats line up instead of bars', (t) => {
  const { engine, looper, link, clock } = setup('follower', {
    beatsPerBar: 3,
  })
  recordOnGrid(engine, looper)
  link.grid = { ...link.grid, anchor: link.grid.anchor + 0.004 }
  engine.advance(BEAT)
  engine.clicks = []
  engine.advance(2 * BAR)
  t.is(engine.clicks.length, 8)
  for (const { frame } of engine.clicks) {
    const beats = clock.heardAt(frame) - link.grid.anchor
    // On a grid beat, to the frame.
    t.true(Math.abs(beats - Math.round(beats)) <= 1 / RATE)
  }
})

test('let go of, the looper keeps its own time again', (t) => {
  const { looper, link, sync } = setup()
  sync.dispose()
  t.is(looper.grid, undefined)
  looper.setTempo(80)
  t.deepEqual(link.tempos, [])
})

/**
Beats the looper says are left before play starts on the grid's bar, or
nothing when it isn't waiting.
*/
const beatsLeft = (looper: Looper): number | undefined => {
  const wait = looper.barWait()
  return wait && beatsUntil(wait.startsAt, wait.now, wait.tempo)
}

test('Space waits for the next grid bar with a countdown, then plays', (t) => {
  const { engine, looper } = setup()
  const loopStart = recordOnGrid(engine, looper)
  looper.stop()
  t.is(looper.barWait(), undefined)
  // Half way through the second beat of a grid bar: 2.5 beats to go.
  engine.advanceTo(loopStart + 3 * BAR + 1.5 * BEAT)
  looper.play()
  t.is(looper.state, 'playing')
  t.is(
    barWait({ ...looper.barWait()!, room: 40 }),
    'starts on the next bar, in 3 beats'
  )
  engine.advance(BEAT)
  t.is(beatsLeft(looper), 2)
  engine.advanceTo(loopStart + 4 * BAR - 100)
  t.is(beatsLeft(looper), 1)
  // From the first downbeat on, it no longer waits.
  engine.advanceTo(loopStart + 4 * BAR + 100)
  t.is(looper.barWait(), undefined)
  t.is(looper.state, 'playing')
  // Enter on a stopped loop overdubs from the next bar, and waits too.
  looper.stop()
  looper.record()
  t.is(looper.state, 'overdub')
  t.is(beatsLeft(looper), 4)
})

test('the count-in never waits: its clicks start on the next grid beat', (t) => {
  // The grid's next bar is three and a half beats away, heard from frame
  // (3.53 - 0.07) * 9600 = 33 216; its beats come every 9600 frames.
  const { engine, looper } = setup('follower', { anchor: START + 3.53 })
  looper.record()
  t.is(looper.state, 'armed')
  t.is(looper.barWait(), undefined)
  engine.advanceTo(BEAT)
  t.is(engine.clicks[0]?.frame, 33_216 - 3 * BEAT)
  t.is(looper.barWait(), undefined)
})

test('without a grid, play starts at once and never counts down', (t) => {
  // The output is heard 100 ms after a frame is mixed, so play, which
  // starts 10 ms after the frame being mixed, is heard a little later than
  // now: no wait for a bar all the same.
  const engine = Object.assign(new FakeEngine(), {
    heardFrame(this: FakeEngine) {
      return this.frame - 960
    },
  })
  const looper = new Looper(engine, { tempo: 60 })
  looper.record()
  engine.advance(BEAT)
  looper.noteStart(60)
  engine.advance(BAR)
  looper.record()
  t.is(looper.loopTicks, BAR_TICKS)
  looper.stop()
  looper.play()
  t.is(looper.state, 'playing')
  t.true(looper.tickAt(looper.heard) < 0)
  t.is(looper.barWait(), undefined)
  engine.advance(BEAT / 4)
  t.is(looper.barWait(), undefined)
})

test('a tempo tPiano cannot play is said, and tPiano stays out of time', (t) => {
  const { looper, link, remote } = setup('follower')
  link.change(300, 'tdrums')
  t.is(looper.tempo, 240)
  t.deepEqual(remote, [
    "The others play at 300 BPM; tPiano goes from 40 to 240, so it can't keep in time",
  ])
})
