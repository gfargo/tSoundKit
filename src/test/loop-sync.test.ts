import test from 'ava'
import { BAR_TICKS, type FrameClock, Looper, LoopSync, PPQ } from '../looper.js'
import { SyncFollower, type SyncGrid, type SyncRole } from '../sync.js'
import { FakeEngine, FakeLink, LINK_START } from './loop-helpers.js'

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
  const clock = fakeClock()
  const remote: Array<[number, string | undefined]> = []
  const sync = new LoopSync({
    link,
    clock,
    looper,
    onTempo(next, app) {
      remote.push([next, app])
    },
  })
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

test('following, the app takes the grid tempo and passes nothing back', (t) => {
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
  t.deepEqual(remote, [[72, 'tdrums']])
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
  // The leader changed it a little before this app heard about it.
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

test('without a follower, the grid tempo is held to the looper range', (t) => {
  const { looper, link, remote } = setup('follower', { tempo: 300 })
  t.is(looper.tempo, 240)
  link.change(20, 'tdrums')
  t.is(looper.tempo, 40)
  t.deepEqual(remote, [[20, 'tdrums']])
  // Still past the end: nothing changes, nothing said.
  link.change(10, 'tdrums')
  t.deepEqual(remote, [[20, 'tdrums']])
  t.deepEqual(link.tempos, [])
})

test('a range of the app’s own holds the grid tempo to it', (t) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo: 100 })
  const link = new FakeLink('follower', { tempo: 230 })
  const sync = new LoopSync({
    link,
    clock: fakeClock(),
    looper,
    range: { min: 60, max: 200 },
  })
  t.is(looper.tempo, 200)
  sync.dispose()
})

test('with a follower, one tempo follower keeps the looper in range', (t) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo: 100 })
  const link = new FakeLink('follower', { tempo: 120 })
  const said: string[] = []
  const follower = new SyncFollower(link, {
    self: 'tsynth',
    name: 'tSynth',
    appTempo: () => looper.tempo,
    setTempo(tempo) {
      looper.followTempo(tempo)
    },
    say(message) {
      said.push(message)
    },
  })
  const sync = new LoopSync({ link, clock: fakeClock(), looper, follower })
  t.is(looper.tempo, 120)
  t.is(looper.grid, sync)
  link.change(300, 'tdrums')
  t.is(looper.tempo, 240)
  t.false(follower.inTime)
  link.change(90, 'tdrums')
  t.is(looper.tempo, 90)
  t.true(said.includes('tdrums set the tempo to 90 BPM'))
  // The looper's own change goes through the follower to the link.
  looper.setTempo(110)
  t.deepEqual(link.tempos, [110])
  sync.dispose()
  t.is(looper.grid, undefined)
  t.is(looper.onTempo, undefined)
  follower.dispose()
})
