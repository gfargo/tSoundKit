import test from 'ava'
import { DEFAULT_UNDO_STEPS, MAX_UNDO_STEPS } from '../undo.js'
import {
  BAR_TICKS,
  Looper,
  PPQ,
  scheduleLoopNote,
  type BringBack,
  type LoopEngine,
  type LoopSettings,
  type ScheduledNote,
} from '../looper.js'
import { FakeEngine } from './loop-helpers.js'

/**
At 9600 frames a second and 60 bpm, a tick is exactly 100 frames, a beat
9600 and a bar 38 400, which keeps the expected frames easy to read.
*/
const RATE = 9600
const TICK = 100
const BEAT = PPQ * TICK
const BAR = BAR_TICKS * TICK

const newLooper = (settings: LoopSettings = {}) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, settings)
  looper.setTempo(60)
  return { engine, looper }
}

/**
Count in, play `midi` on the first beat for `held` frames, and close a
one-bar loop a little before the bar ends. Returns the loop's first frame.
*/
const recordOneBar = (
  engine: FakeEngine,
  looper: Looper,
  midi = 60,
  held = 1000
): number => {
  looper.record()
  // The count-in starts 10 ms (96 frames) after Enter.
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  const handle = looper.noteStart(midi)
  const loopStart = firstBeat + BEAT
  engine.advance(held)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + BAR - 500)
  looper.record()
  return loopStart
}

test('starts with the tempo, grid and click it is given', (t) => {
  const looper = new Looper(new FakeEngine(), {
    tempo: 300,
    quantize: '1/8',
    metronome: false,
  })
  t.is(looper.tempo, 240)
  t.is(looper.quantize, '1/8')
  t.false(looper.metronome)
  const plain = new Looper(new FakeEngine())
  t.is(plain.tempo, 96)
  t.is(plain.quantize, 'off')
  t.true(plain.metronome)
})

test('counts in with a click on every beat, accented on the bar', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  t.is(looper.state, 'armed')
  engine.advance(5 * BEAT)
  t.deepEqual(
    engine.clicks.map((click) => click.frame - 96),
    [0, BEAT, 2 * BEAT, 3 * BEAT, 4 * BEAT]
  )
  t.deepEqual(
    engine.clicks.map((click) => click.accent),
    [true, false, false, false, true]
  )
})

test('the first note starts the loop on the click it was played near', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  t.is(looper.loopTicks, BAR_TICKS)
  // Enter closes the first loop and keeps recording on top.
  t.is(looper.state, 'overdub')
  t.is(looper.layerCount, 1)
  engine.advanceTo(loopStart + 2 * BAR)
  // Played 2 ticks after the click, held for 10 ticks.
  t.deepEqual(engine.notesFor(60), [
    { midi: 60, on: loopStart + BAR + 200, off: loopStart + BAR + 1200 },
  ])
})

test('notes played along to the loop land where they were heard', (t) => {
  // The output plays 100 ms (960 frames) after a frame is due.
  const late = 960
  const engine = Object.assign(new FakeEngine(), {
    heardFrame(this: FakeEngine) {
      return this.frame - late
    },
  })
  const looper = new Looper(engine)
  looper.setTempo(60)
  const loopStart = recordOneBar(engine, looper)
  // The first note was played 200 frames after the click was due: heard
  // 760 frames before it, which is closer to the click than to anything
  // else, so the loop still starts on the click.
  t.is(looper.loopTicks, BAR_TICKS)
  // On the second pass, a note played on beat 2 as it is heard.
  engine.advanceTo(loopStart + BAR + BEAT + late)
  const handle = looper.noteStart(64)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  const note = looper.notes().find((loopNote) => loopNote.midi === 64)
  t.is(note?.tick, PPQ)
  t.is(note?.length, PPQ)
})

test('says which notes the loop sounds now', (t) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine)
  looper.setTempo(60)
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  const handle = looper.noteStart(64)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  t.false(looper.soundingNotes().includes(64), 'not while it is played')
  engine.advanceTo(loopStart + 2 * BAR + BEAT + BEAT / 2)
  t.true(looper.soundingNotes().includes(64))
  looper.setMuted(true)
  t.deepEqual(looper.soundingNotes(), [])
  looper.setMuted(false)
  engine.advanceTo(loopStart + 2 * BAR + 2.5 * BEAT)
  t.false(looper.soundingNotes().includes(64))
  looper.stop()
  t.deepEqual(looper.soundingNotes(), [])
})

/**
An engine whose output is heard `late` frames after a frame is mixed.
*/
const lateEngine = (late: number) =>
  Object.assign(new FakeEngine(), {
    heardFrame(this: FakeEngine) {
      return this.frame - late
    },
  })

test('the playhead is where the loop is heard, not where it is mixed', (t) => {
  const late = 960
  const engine = lateEngine(late)
  const looper = new Looper(engine)
  looper.setTempo(60)
  const loopStart = recordOneBar(engine, looper)
  t.is(looper.loopTicks, BAR_TICKS)
  // Beat 2 of the second pass is being heard, and mixed 960 frames on.
  engine.advanceTo(loopStart + BAR + BEAT + late)
  t.is(looper.position(), 0.25)
  t.deepEqual(looper.beatAt(), { bar: 1, beat: 2 })
  // Asked about a frame, it answers for that frame.
  t.true(Math.abs(looper.position(engine.frame) - (BEAT + late) / BAR) < 1e-9)
})

test('Enter closes the first loop at the length the loop line names', (t) => {
  // Half a beat between a frame being mixed and being heard.
  const late = BEAT / 2
  const engine = lateEngine(late)
  const looper = new Looper(engine)
  looper.setTempo(60)
  looper.record()
  const firstBeat = engine.frame + 96
  const loopStart = firstBeat + BEAT
  engine.advanceTo(loopStart + late)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  // A tick short of a bar and a half is heard; the mix is past it.
  engine.advanceTo(loopStart + 1.5 * BAR - TICK + late)
  t.is(looper.recordedBars(), 2)
  t.is(looper.closingBars(), 1)
  looper.record()
  t.is(looper.bars, 1)
})

test("a note played as a pass ends is in that pass's layer, as it was heard", (t) => {
  const late = BEAT / 2
  const engine = lateEngine(late)
  const looper = new Looper(engine)
  looper.setTempo(60)
  // Mix until `frame` is heard.
  const hear = (frame: number) => {
    engine.advanceTo(frame + late)
  }

  const tap = (midi: number) => {
    const handle = looper.noteStart(midi)
    engine.advance(10 * TICK)
    looper.noteEnd(handle)
  }

  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  hear(loopStart)
  tap(60)
  hear(loopStart + BAR - 500)
  looper.record()
  t.is(looper.loopTicks, BAR_TICKS)
  // The second pass: a note on beat 2, and one in its last moment, heard
  // while the third pass is already being mixed.
  hear(loopStart + BAR + BEAT)
  tap(62)
  hear(loopStart + 2 * BAR - 2 * TICK)
  tap(64)
  // The third pass.
  hear(loopStart + 2 * BAR + BEAT)
  tap(65)
  hear(loopStart + 2 * BAR + 2 * BEAT)
  t.deepEqual(
    looper.layers.map((layer) => layer.notes.map((note) => note.midi)),
    [[60], [62, 64]]
  )
  t.is(looper.layerCount, 3)
  // Delete takes back the third pass alone.
  looper.undoLayer()
  t.deepEqual(
    looper.notes().map((note) => note.midi),
    [60, 62, 64]
  )
})

test('a note played well away from a click starts the loop on the note', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const firstBeat = engine.frame + 96
  const played = firstBeat + BEAT + BEAT / 2
  engine.advanceTo(played)
  const handle = looper.noteStart(62)
  engine.advance(500)
  looper.noteEnd(handle)
  engine.advanceTo(played + 2 * BAR + 300)
  looper.record()
  t.is(looper.loopTicks, 2 * BAR_TICKS)
  engine.advanceTo(played + 5 * BAR)
  // Enter came 3 ticks late, so the first repeat is played at once.
  t.deepEqual(
    engine.notesFor(62).map((note) => note.on - played),
    [2 * BAR + 300, 4 * BAR]
  )
})

test('the loop keeps repeating', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + 4 * BAR)
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on - loopStart),
    [BAR + 200, 2 * BAR + 200, 3 * BAR + 200]
  )
})

test('an overdubbed note plays from the next pass, not twice in its own', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + 2 * BEAT)
  const handle = looper.noteStart(64)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + 2 * BAR)
  t.deepEqual(engine.notesFor(64), [])
  // The pass ended, so the overdub became a layer of its own.
  t.is(looper.layerCount, 2)
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(engine.notesFor(64), [
    {
      midi: 64,
      on: loopStart + 2 * BAR + 2 * BEAT,
      off: loopStart + 2 * BAR + 3 * BEAT,
    },
  ])
})

test('Enter stops overdubbing and the loop plays on', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.record()
  t.is(looper.state, 'playing')
  looper.noteEnd(looper.noteStart(67))
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(engine.notesFor(67), [])
  t.is(engine.notesFor(60).length, 2)
})

test('a note held past the end of the pass still gets a length', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + 3 * BEAT)
  const handle = looper.noteStart(65)
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + 4 * BAR)
  const played = engine.notesFor(65)
  t.true(played.length > 0)
  t.is(played[0]!.off - played[0]!.on, 2 * BEAT)
})

test('undoing a layer takes away the newest one and silences the loop', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.noteStart(64)
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  t.is(looper.layerCount, 2)
  const { silenced } = engine
  t.true(looper.undoLayer())
  t.is(looper.layerCount, 1)
  t.is(engine.silenced, silenced + 1)
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  // Only the first layer is left.
  t.deepEqual(
    engine.notes.map((note) => note.midi),
    [60]
  )
  t.true(looper.undoLayer())
  t.false(looper.undoLayer())
})

test('undoing a layer keeps a note held from an earlier one, so it still ends', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  // Held across the end of the pass: its layer closes while the key is down.
  engine.advanceTo(loopStart + BAR + 3 * BEAT)
  const held = looper.noteStart(65)
  engine.advanceTo(loopStart + 2 * BAR + BEAT / 2)
  // Something played on the new pass, then thrown away.
  looper.noteStart(67)
  t.true(looper.undoLayer())
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  looper.noteEnd(held)
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  const played = engine.notesFor(65)
  t.true(played.length > 0)
  // Two beats long, not the whole loop.
  t.is(played[0]!.off - played[0]!.on, 2 * BEAT)
  t.deepEqual(engine.notesFor(67), [])
})

test('8 cycles the grid through 1/32 and back to off', (t) => {
  const { looper } = newLooper()
  const grids = Array.from({ length: 5 }, () => looper.cycleQuantize())
  t.deepEqual(grids, ['1/4', '1/8', '1/16', '1/32', 'off'])
})

test('snaps notes to a 1/32 grid', (t) => {
  const { engine, looper } = newLooper({ quantize: '1/32' })
  const loopStart = recordOneBar(engine, looper)
  // 1/32 lines are 12 ticks apart: 17 ticks snaps to 12, 19 to 24.
  engine.advanceTo(loopStart + BAR + 17 * TICK)
  looper.noteEnd(looper.noteStart(70))
  engine.advanceTo(loopStart + BAR + BEAT + 19 * TICK)
  looper.noteEnd(looper.noteStart(72))
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(
    engine.notesFor(70).map((note) => note.on - loopStart),
    [2 * BAR + 12 * TICK]
  )
  t.deepEqual(
    engine.notesFor(72).map((note) => note.on - loopStart),
    [2 * BAR + BEAT + 24 * TICK]
  )
})

test('snaps notes to the grid when asked', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  looper.cycleQuantize() // 1/4
  t.is(looper.quantize, '1/4')
  engine.advanceTo(loopStart + BAR + BEAT + 30 * TICK)
  looper.noteEnd(looper.noteStart(70))
  engine.advanceTo(loopStart + BAR + 2 * BEAT + 70 * TICK)
  looper.noteEnd(looper.noteStart(72))
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(
    engine.notesFor(70).map((note) => note.on - loopStart),
    [2 * BAR + BEAT]
  )
  t.deepEqual(
    engine.notesFor(72).map((note) => note.on - loopStart),
    [2 * BAR + 3 * BEAT]
  )
})

test('changing the tempo keeps the loop in its place', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BAR / 4)
  const before = looper.position()
  looper.setTempo(120)
  t.is(looper.tempo, 120)
  t.true(Math.abs(looper.position() - before) < 1e-9)
  engine.clicks = []
  engine.advance(BEAT)
  // Twice as fast: two clicks in what was one beat.
  t.is(engine.clicks.length, 2)
  looper.setTempo(500)
  t.is(looper.tempo, 240)
})

test('Tab stops the loop and plays it again from the top', (t) => {
  const { engine, looper } = newLooper()
  recordOneBar(engine, looper)
  looper.playStop()
  t.is(looper.state, 'stopped')
  engine.notes = []
  engine.advance(3 * BAR)
  t.deepEqual(engine.notes, [])
  const top = engine.frame + 96
  looper.playStop()
  t.is(looper.state, 'playing')
  engine.advance(BAR)
  t.deepEqual(
    engine.notes.map((note) => note.on - top),
    [200]
  )
})

test('Tab during the first take keeps it, closed to whole bars', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT + 200)
  const handle = looper.noteStart(60)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  // 1.6 bars in: Enter would close at 2 bars, and so does Tab.
  engine.advance(Math.round(1.6 * BAR) - BEAT)
  t.is(looper.closingBars(), 2)
  looper.playStop()
  t.is(looper.state, 'stopped')
  t.true(looper.hasLoop)
  t.is(looper.bars, 2)
  t.is(looper.layerCount, 1)
})

test('stopping to suspend keeps the first take, where stop throws it away', (t) => {
  for (const [how, kept] of [
    ['stopKeepingTake', true],
    ['stop', false],
  ] as const) {
    const { engine, looper } = newLooper()
    looper.record()
    engine.advance(BEAT + 200)
    const handle = looper.noteStart(60)
    engine.advance(BEAT)
    looper.noteEnd(handle)
    engine.advance(Math.round(1.6 * BAR) - BEAT)
    looper[how]()
    const label: string = how
    t.is(looper.state, 'stopped', label)
    t.is(looper.hasLoop, kept, label)
    t.is(looper.layerCount, kept ? 1 : 0, label)
  }
})

test('stopping to suspend with no notes yet keeps nothing', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT * 3)
  looper.stopKeepingTake()
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
})

test('the first take closes to the nearest bar, at least one', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT + 200)
  looper.noteStart(60)
  engine.advance(BEAT)
  t.is(looper.closingBars(), 1)
  engine.advance(BAR)
  t.is(looper.closingBars(), 1)
  engine.advance(BAR / 2)
  t.is(looper.closingBars(), 2)
})

test('stopping before a note is played keeps nothing', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT * 3)
  looper.playStop()
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
})

test('stopping a first take whose notes were undone keeps nothing', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT + 200)
  const handle = looper.noteStart(60)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  t.true(looper.undoLayer())
  looper.playStop()
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
  t.is(looper.layerCount, 0)
})

test('with sound muted the loop keeps time but plays nothing', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  looper.setMuted(true)
  engine.notes = []
  engine.clicks = []
  engine.advanceTo(loopStart + 3 * BAR + BEAT)
  t.deepEqual(engine.notes, [])
  t.deepEqual(engine.clicks, [])
  t.is(looper.beatAt().beat, 2)
  looper.setMuted(false)
  engine.advanceTo(loopStart + 5 * BAR)
  t.is(engine.notesFor(60).length, 1)
})

test('the click can be turned off for playback but always counts in', (t) => {
  const { engine, looper } = newLooper()
  looper.toggleMetronome()
  looper.record()
  engine.advance(2 * BEAT)
  t.is(engine.clicks.length, 2)
  const loopStart = engine.frame
  looper.noteEnd(looper.noteStart(60))
  engine.clicks = []
  engine.advanceTo(loopStart + 2 * BEAT)
  t.deepEqual(engine.clicks, [])
})

test('clearing forgets the loop', (t) => {
  const { engine, looper } = newLooper()
  recordOneBar(engine, looper)
  looper.clear()
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
  t.is(looper.layerCount, 0)
  // Enter counts in again for a new first loop.
  looper.record()
  t.is(looper.state, 'armed')
})

test('tells listeners when something changes', (t) => {
  const { looper } = newLooper()
  let calls = 0
  const stop = looper.listen(() => {
    calls++
  })
  looper.record()
  looper.toggleMetronome()
  stop()
  looper.record()
  t.is(calls, 2)
})

test('closing the loop a moment late still plays the top of the next pass', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  engine.advanceTo(loopStart)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  // Enter comes 10 ticks after the bar ended: the note's time has passed.
  engine.advanceTo(loopStart + BAR + 10 * TICK)
  looper.record()
  t.is(looper.loopTicks, BAR_TICKS)
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(engine.notesFor(60), [
    // Played at once, ending where it would have.
    { midi: 60, on: loopStart + BAR + 10 * TICK, off: loopStart + BAR + 1000 },
    { midi: 60, on: loopStart + 2 * BAR, off: loopStart + 2 * BAR + 1000 },
  ])
})

test('no catching up when a note was played live after the bar ended', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  engine.advanceTo(loopStart)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(loopStart + BAR + 2 * TICK)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(loopStart + BAR + 10 * TICK)
  looper.record()
  engine.advanceTo(loopStart + 2 * BAR - 1)
  t.deepEqual(engine.notesFor(60), [])
})

test('closing the loop well past the bar waits for the next pass', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  engine.advanceTo(loopStart)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.record()
  engine.advanceTo(loopStart + 2 * BAR)
  t.deepEqual(engine.notesFor(60), [])
})

test('a first note played just before the click is caught up too', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  // A hair early: the loop still starts on the click.
  engine.advanceTo(loopStart - 2 * TICK)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + BAR + 5 * TICK)
  looper.record()
  engine.advanceTo(loopStart + 2 * BAR)
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on - loopStart),
    [BAR + 5 * TICK, 2 * BAR - 2 * TICK]
  )
})

test('closing the loop just before the bar line, as heard, keeps the downbeat', (t) => {
  const late = 960
  const engine = lateEngine(late)
  const looper = new Looper(engine)
  looper.setTempo(60)
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  engine.advanceTo(loopStart + late)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  // Enter 5 ticks before the bar line is heard: it has already been mixed.
  engine.advanceTo(loopStart + BAR - 5 * TICK + late)
  const close = engine.frame
  looper.record()
  t.is(looper.loopTicks, BAR_TICKS)
  engine.advanceTo(loopStart + 3 * BAR + late)
  t.deepEqual(engine.notesFor(60), [
    // Started at once, ending where it would have.
    { midi: 60, on: close, off: loopStart + BAR + 1000 },
    { midi: 60, on: loopStart + 2 * BAR, off: loopStart + 2 * BAR + 1000 },
    { midi: 60, on: loopStart + 3 * BAR, off: loopStart + 3 * BAR + 1000 },
  ])
})

test('tapping sets the tempo from the average of the last taps', (t) => {
  const { engine, looper } = newLooper()
  t.is(looper.tap(), undefined)
  t.is(looper.tempo, 60)
  // Half a second apart: 120 bpm.
  for (let index = 0; index < 4; index++) {
    engine.advance(RATE / 2)
    t.is(looper.tap(), 120)
  }

  // A long pause starts the count again.
  engine.advance(RATE * 3)
  t.is(looper.tap(), undefined)
  engine.advance(RATE)
  t.is(looper.tap(), 60)
})

test('tapping follows the last five taps and stops at 40 bpm', (t) => {
  const { engine, looper } = newLooper()
  looper.tap()
  // Two seconds apart is 30 bpm, below the looper's slowest tempo.
  engine.advance(RATE * 2)
  t.is(looper.tap(), 40)
  // Two quick taps: two seconds and two half seconds over three gaps is a
  // beat a second.
  engine.advance(RATE / 2)
  looper.tap()
  engine.advance(RATE / 2)
  t.is(looper.tap(), 60)
  // Two more and the slow gap is no longer among the last five taps.
  engine.advance(RATE / 2)
  looper.tap()
  engine.advance(RATE / 2)
  t.is(looper.tap(), 120)
})

test('tapped tempos stay in range and keep the loop in place', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR / 2)
  looper.tap()
  engine.advance(RATE / 10)
  const before = looper.position()
  t.is(looper.tap(), 240)
  t.is(looper.position(), before)
  t.is(looper.state, 'overdub')
})

test('lists every note of the loop, a held one with its length so far', (t) => {
  const { engine, looper } = newLooper()
  recordOneBar(engine, looper)
  const handle = looper.noteStart(64)
  engine.advance(BEAT)
  const notes = looper.notes()
  t.deepEqual(
    notes.map((note) => note.midi),
    [60, 64]
  )
  t.true(notes[1]!.length >= PPQ - 2 && notes[1]!.length <= PPQ + 2)
  looper.noteEnd(handle)
})

/**
Record a one-bar loop with 60 on its first beat, then overdub `midis` one
beat apart on the next pass, each its own short note. Returns the loop's
first frame.
*/
const overdub = (
  engine: FakeEngine,
  looper: Looper,
  midis: number[]
): number => {
  const loopStart = recordOneBar(engine, looper)
  for (const [index, midi] of midis.entries()) {
    engine.advanceTo(loopStart + BAR + (index + 1) * (BEAT / 2))
    const handle = looper.noteStart(midi)
    engine.advance(TICK * 10)
    looper.noteEnd(handle)
  }

  return loopStart
}

const midisIn = (looper: Looper): number[] =>
  looper
    .notes()
    .map((note) => note.midi)
    .toSorted((a, b) => a - b)

test('Backspace takes back notes one at a time, newest first', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = overdub(engine, looper, [62, 64, 65])
  t.deepEqual(midisIn(looper), [60, 62, 64, 65])
  const { silenced } = engine
  const undone = looper.undoNote()
  t.is(undone.result, 'undone')
  t.is(undone.result === 'undone' ? undone.note.midi : 0, 65)
  t.deepEqual(midisIn(looper), [60, 62, 64])
  // Only that pitch stops; the rest of the loop keeps playing.
  t.deepEqual(engine.silencedNotes, [65])
  t.is(engine.silenced, silenced)
  t.is(looper.undoNote().result, 'undone')
  t.deepEqual(midisIn(looper), [60, 62])
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  t.deepEqual(engine.notesFor(64), [])
  t.deepEqual(engine.notesFor(65), [])
  t.true(engine.notesFor(62).length > 0)
  t.true(engine.notesFor(60).length > 0)
})

test('taking back every note of a layer takes the layer away too', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62])
  // The overdub pass closes into its own layer.
  engine.advance(2 * BAR)
  t.is(looper.layerCount, 2)
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.layerCount, 1)
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.layerCount, 0)
  // The loop keeps its length, ready for new notes.
  t.true(looper.hasLoop)
  t.is(looper.undoNote().result, 'nothing')
})

test('note undo goes back only as far as its budget', (t) => {
  const { engine, looper } = newLooper({ undoNotes: 2 })
  t.is(looper.undoNotes, 2)
  overdub(engine, looper, [62, 64, 65])
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'used-up')
  t.deepEqual(midisIn(looper), [60, 62])
  // A whole layer can still be taken back.
  t.true(looper.undoLayer())
  t.deepEqual(midisIn(looper), [60])
})

test('a budget of 0 turns note undo off', (t) => {
  const { engine, looper } = newLooper({ undoNotes: 0 })
  overdub(engine, looper, [62])
  t.is(looper.undoNote().result, 'used-up')
  t.deepEqual(midisIn(looper), [60, 62])
})

test('the undo budget defaults to 50 and stays in range', (t) => {
  t.is(new Looper(new FakeEngine()).undoNotes, DEFAULT_UNDO_STEPS)
  t.is(DEFAULT_UNDO_STEPS, 50)
  t.is(new Looper(new FakeEngine(), { undoNotes: -3 }).undoNotes, 0)
  t.is(
    new Looper(new FakeEngine(), { undoNotes: 5000 }).undoNotes,
    MAX_UNDO_STEPS
  )
})

test('a note still held can be taken back, and letting go of it is harmless', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  const held = looper.noteStart(67)
  t.deepEqual(midisIn(looper), [60, 67])
  t.is(looper.undoNote().result, 'undone')
  engine.advance(BEAT)
  looper.noteEnd(held)
  t.deepEqual(midisIn(looper), [60])
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  t.deepEqual(engine.notesFor(67), [])
})

test('undoing a layer takes its notes out of the note history', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = overdub(engine, looper, [62])
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  looper.noteEnd(looper.noteStart(64))
  t.true(looper.undoLayer())
  t.deepEqual(midisIn(looper), [60, 62])
  // Next is the newest note still in the loop.
  const undone = looper.undoNote()
  t.is(undone.result === 'undone' ? undone.note.midi : 0, 62)
})

test('notes can be taken back while recording the first take', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT + 200)
  looper.noteEnd(looper.noteStart(60))
  engine.advance(BEAT)
  looper.noteEnd(looper.noteStart(62))
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.state, 'first')
  t.deepEqual(midisIn(looper), [60])
})

test('a new loop after a clear has only its own notes to take back', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62])
  looper.clear()
  overdub(engine, looper, [])
  t.false(looper.canTakeBackClear)
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'nothing')
})

test('Backspace brings back a cleared loop, and Ctrl+Y clears it again', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62, 64])
  const where = () =>
    looper.notes().map(({ midi, tick, length }) => ({ midi, tick, length }))
  const before = where()
  t.true(looper.clear())
  t.false(looper.hasLoop)
  t.true(looper.canTakeBackClear)
  t.deepEqual(looper.undoNote(), { result: 'uncleared', notes: 3 })
  t.false(looper.canTakeBackClear)
  t.is(looper.state, 'stopped')
  t.true(looper.hasLoop)
  t.is(looper.bars, 1)
  t.deepEqual(where(), before)
  t.is(looper.canBringBack, 1)
  t.deepEqual(looper.bringBack(), { result: 'cleared' })
  t.false(looper.hasLoop)
  t.true(looper.canTakeBackClear)
  t.is(looper.undoNote().result, 'uncleared')
  // It plays as before, and its notes can be taken back one at a time.
  looper.play()
  engine.notes = []
  engine.advanceTo(engine.frame + 2 * BAR)
  t.true(engine.notesFor(62).length > 0)
  t.is(looper.undoNote().result, 'undone')
  t.deepEqual(midisIn(looper), [60, 62])
})

test('a clear taken back keeps what could be brought back before it', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62, 64])
  t.is(looper.undoNote().result, 'undone')
  looper.clear()
  t.is(looper.undoNote().result, 'uncleared')
  t.is(looper.canBringBack, 2)
  // Bringing back clears again first, as it was done last.
  t.deepEqual(looper.bringBack(), { result: 'cleared' })
  t.is(looper.undoNote().result, 'uncleared')
  looper.undoNote()
  t.deepEqual(midisIn(looper), [60])
})

test('recording after a clear ends taking the clear back', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62])
  looper.clear()
  looper.record()
  t.true(looper.canTakeBackClear)
  engine.advance(BEAT * 2)
  looper.noteEnd(looper.noteStart(67))
  t.false(looper.canTakeBackClear)
  looper.clear()
  t.is(looper.undoNote().result, 'nothing')
})

test('a cleared loop can come back while armed for a new one', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62])
  looper.clear()
  looper.record()
  t.is(looper.state, 'armed')
  t.is(looper.undoNote().result, 'uncleared')
  t.is(looper.state, 'stopped')
  t.deepEqual(midisIn(looper), [60, 62])
})

test('clearing nothing keeps nothing to take back', (t) => {
  const { looper } = newLooper()
  t.false(looper.clear())
  t.false(looper.canTakeBackClear)
  t.is(looper.undoNote().result, 'nothing')
})

const midiOf = (back: BringBack): number | undefined =>
  back.result === 'note' ? back.note.midi : undefined

test('bringing back returns the notes taken back, last first', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = overdub(engine, looper, [62, 64])
  t.is(looper.canBringBack, 0)
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'undone')
  t.deepEqual(midisIn(looper), [60])
  t.is(looper.canBringBack, 2)
  t.is(midiOf(looper.bringBack()), 62)
  t.is(looper.canBringBack, 1)
  t.is(midiOf(looper.bringBack()), 64)
  t.is(looper.canBringBack, 0)
  t.deepEqual(midisIn(looper), [60, 62, 64])
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
  // They play where they were, and can be taken back again.
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  t.true(engine.notesFor(62).length > 0)
  t.true(engine.notesFor(64).length > 0)
  const undone = looper.undoNote()
  t.is(undone.result === 'undone' ? undone.note.midi : 0, 64)
})

test('a note comes back as it was, where it was in its layer', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62, 64, 65])
  const before = looper.notes()
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'undone')
  looper.bringBack()
  looper.bringBack()
  t.deepEqual(looper.notes(), before)
})

test('there is nothing to bring back before anything is taken back', (t) => {
  const { engine, looper } = newLooper()
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
  t.is(looper.canBringBack, 0)
  overdub(engine, looper, [62])
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
  t.deepEqual(midisIn(looper), [60, 62])
})

test('recording a new note ends bringing back', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = overdub(engine, looper, [62, 64])
  t.is(looper.undoNote().result, 'undone')
  t.true(looper.undoLayer())
  engine.advanceTo(loopStart + 3 * BAR + BEAT)
  looper.noteEnd(looper.noteStart(67))
  t.is(looper.canBringBack, 0)
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
  t.deepEqual(midisIn(looper), [60, 67])
  // The layer taken back is gone from the history too.
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'nothing')
})

test('bringing back returns a layer where it was, with its notes', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = overdub(engine, looper, [62, 64])
  engine.advanceTo(loopStart + 3 * BAR)
  t.is(looper.layerCount, 2)
  t.true(looper.undoLayer())
  t.deepEqual(midisIn(looper), [60])
  t.is(looper.canBringBack, 1)
  t.deepEqual(looper.bringBack(), { result: 'layer' })
  t.is(looper.layerCount, 2)
  t.deepEqual(midisIn(looper), [60, 62, 64])
  // It plays again.
  engine.notes = []
  engine.advanceTo(loopStart + 5 * BAR)
  t.true(engine.notesFor(64).length > 0)
  // It's the newest layer again, and its notes go one at a time again.
  const undone = looper.undoNote()
  t.is(undone.result === 'undone' ? undone.note.midi : 0, 64)
  t.true(looper.undoLayer())
  t.deepEqual(midisIn(looper), [60])
})

test('a layer being recorded comes back to recording', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.noteEnd(looper.noteStart(64))
  t.is(looper.layerCount, 2)
  t.true(looper.undoLayer())
  t.is(looper.layerCount, 1)
  t.deepEqual(looper.bringBack(), { result: 'layer' })
  t.is(looper.layers.length, 1)
  t.is(looper.layerCount, 2)
  // It closes into its own layer when the pass ends, as before.
  engine.advanceTo(loopStart + 3 * BAR)
  t.is(looper.layers.length, 2)
})

test('notes and layers come back in the order they were taken back', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = overdub(engine, looper, [62, 64])
  engine.advanceTo(loopStart + 3 * BAR)
  t.is(looper.undoNote().result, 'undone')
  t.true(looper.undoLayer())
  t.deepEqual(midisIn(looper), [60])
  t.is(looper.canBringBack, 2)
  t.deepEqual(looper.bringBack(), { result: 'layer' })
  t.deepEqual(midisIn(looper), [60, 62])
  t.is(midiOf(looper.bringBack()), 64)
  t.deepEqual(midisIn(looper), [60, 62, 64])
  t.is(looper.layerCount, 2)
})

test('a layer emptied note by note comes back with its note', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = overdub(engine, looper, [62])
  engine.advanceTo(loopStart + 3 * BAR)
  t.is(looper.layerCount, 2)
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.layerCount, 1)
  t.is(midiOf(looper.bringBack()), 62)
  t.is(looper.layerCount, 2)
  // Taking back a layer takes that one, not the first take.
  t.true(looper.undoLayer())
  t.deepEqual(midisIn(looper), [60])
})

test('notes come back only as far as the undo budget took them', (t) => {
  const { engine, looper } = newLooper({ undoNotes: 2 })
  overdub(engine, looper, [62, 64, 65])
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'used-up')
  // Only what was taken back can come back.
  t.is(looper.canBringBack, 2)
  t.is(midiOf(looper.bringBack()), 64)
  t.is(midiOf(looper.bringBack()), 65)
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
  t.deepEqual(midisIn(looper), [60, 62, 64, 65])
  // And they fit the budget again: two back, then used up.
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'used-up')
})

test('with a budget of 0, layers taken back still come back', (t) => {
  const { engine, looper } = newLooper({ undoNotes: 0 })
  overdub(engine, looper, [62])
  t.is(looper.undoNote().result, 'used-up')
  t.is(looper.canBringBack, 0)
  t.true(looper.undoLayer())
  t.true(looper.undoLayer())
  t.deepEqual(midisIn(looper), [])
  t.deepEqual(looper.bringBack(), { result: 'layer' })
  t.deepEqual(midisIn(looper), [60])
  t.deepEqual(looper.bringBack(), { result: 'layer' })
  t.deepEqual(midisIn(looper), [60, 62])
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
})

test('a note taken back in the first take comes back folded into the loop', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  const loopStart = firstBeat + BEAT
  looper.noteEnd(looper.noteStart(60))
  // Played in the second bar of a take that closes at one bar.
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.noteEnd(looper.noteStart(64))
  t.is(looper.undoNote().result, 'undone')
  engine.advanceTo(loopStart + BAR + BEAT + 200)
  looper.record()
  t.is(looper.bars, 1)
  t.is(midiOf(looper.bringBack()), 64)
  const note = looper.notes().find(({ midi }) => midi === 64)!
  t.true(note.tick >= 0 && note.tick < BAR_TICKS)
})

test('clearing, opening or stopping a first take leaves nothing to bring back', (t) => {
  const { engine, looper } = newLooper()
  overdub(engine, looper, [62])
  t.is(looper.undoNote().result, 'undone')
  looper.clear()
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
  looper.record()
  engine.advance(BEAT + 200)
  looper.noteEnd(looper.noteStart(60))
  t.is(looper.undoNote().result, 'undone')
  looper.stop()
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
  overdub(engine, looper, [62])
  const kept = looper.kept()!
  t.true(looper.undoLayer())
  looper.open(kept)
  t.is(looper.canBringBack, 0)
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
})

test('says which notes are in the newest layer, for drawing', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  // The first take is the only layer, so it is the newest.
  t.deepEqual(
    looper.drawnNotes().map(({ midi, newest }) => [midi, newest]),
    [[60, true]]
  )
  engine.advanceTo(loopStart + BAR + 2 * BEAT)
  const handle = looper.noteStart(64)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  // The note being overdubbed makes its layer the newest.
  t.deepEqual(
    looper.drawnNotes().map(({ midi, newest }) => [midi, newest]),
    [
      [60, false],
      [64, true],
    ]
  )
  t.deepEqual(
    looper.notes().map(({ midi }) => midi),
    [60, 64]
  )
})

test('the loop keeps how hard each note was struck, and plays it back so', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  looper.noteEnd(looper.noteStart(60, 120))
  engine.advance(BEAT)
  looper.noteEnd(looper.noteStart(64))
  const loopStart = firstBeat + BEAT
  engine.advanceTo(loopStart + BAR - 500)
  looper.record()
  t.deepEqual(
    looper.notes().map(({ midi, velocity }) => ({ midi, velocity })),
    [
      { midi: 60, velocity: 120 },
      { midi: 64, velocity: 80 },
    ]
  )
  engine.notes = []
  engine.velocities = []
  engine.advanceTo(loopStart + 2 * BAR)
  t.deepEqual(
    engine.notes.map(({ midi }) => midi),
    [60, 64]
  )
  t.deepEqual(engine.velocities, [120, 80])
})

test('keeps nothing until the first loop is closed', (t) => {
  const { engine, looper } = newLooper()
  t.is(looper.kept(), undefined)
  looper.record()
  engine.advanceTo(96 + BEAT + 200)
  looper.noteStart(60)
  t.is(looper.kept(), undefined)
})

test('keeps the loop with its layers, tempo, grid and click', (t) => {
  const { engine, looper } = newLooper({ quantize: '1/8', metronome: false })
  const loopStart = recordOneBar(engine, looper, 60, 1000)
  // An overdub still being played: the held note keeps its length so far.
  engine.advanceTo(loopStart + BAR + BEAT)
  const handle = looper.noteStart(64, 120)
  engine.advance(2400)
  const kept = looper.kept()!
  t.is(kept.tempo, 60)
  t.is(kept.quantize, '1/8')
  t.false(kept.click)
  t.is(kept.loopTicks, BAR_TICKS)
  t.is(kept.layers.length, 2)
  t.like(kept.layers[0]![0], { midi: 60, velocity: 80 })
  t.like(kept.layers[1]![0], { midi: 64, tick: PPQ, velocity: 120 })
  t.true(kept.layers[1]![0]!.length >= 24)
  looper.noteEnd(handle)
})

test('opens a kept loop at the tempo there is now, when asked to keep it', (t) => {
  const { looper } = newLooper()
  looper.followTempo(124.6)
  const tempos: number[] = []
  looper.onTempo = (tempo) => {
    tempos.push(tempo)
  }

  looper.open(
    {
      tempo: 90,
      quantize: '1/8',
      click: false,
      loopTicks: BAR_TICKS,
      layers: [[{ midi: 60, tick: 0, length: 96, velocity: 80 }]],
    },
    { keepTempo: true }
  )
  t.is(looper.tempo, 124.6)
  t.is(looper.quantize, '1/8')
  t.is(looper.layerCount, 1)
  // Nothing goes to the other apps.
  t.deepEqual(tempos, [])
})

test('opens a kept loop stopped, ready to play and take back', (t) => {
  const { engine, looper } = newLooper()
  const tempos: number[] = []
  looper.onTempo = (tempo) => {
    tempos.push(tempo)
  }

  looper.open({
    tempo: 120,
    quantize: '1/16',
    click: false,
    loopTicks: BAR_TICKS * 2,
    layers: [
      [{ midi: 60, tick: 0, length: 96, velocity: 80 }],
      [{ midi: 67, tick: 384, length: 96, velocity: 100 }],
    ],
  })
  t.is(looper.state, 'stopped')
  t.is(looper.bars, 2)
  t.is(looper.layerCount, 2)
  t.is(looper.tempo, 120)
  t.is(looper.quantize, '1/16')
  t.false(looper.metronome)
  // Other apps in time hear of the new tempo.
  t.deepEqual(tempos, [120])
  looper.play()
  engine.advance(RATE * 3)
  t.true(engine.notesFor(60).length > 0)
  t.true(engine.notesFor(67).length > 0)
  const undone = looper.undoNote()
  t.like(undone, { result: 'undone', note: { midi: 67 } })
  t.is(looper.layerCount, 1)
})

/**
A one-bar loop recorded with the grid off: 60 near the top, then 62 and 64
overdubbed off the grid. Returns the loop's first frame.
*/
const offGrid = (engine: FakeEngine, looper: Looper): number => {
  const loopStart = recordOneBar(engine, looper)
  for (const [tick, midi] of [
    [30, 62],
    [130, 64],
  ] as const) {
    engine.advanceTo(loopStart + BAR + tick * TICK)
    const handle = looper.noteStart(midi)
    engine.advance(TICK * 10)
    looper.noteEnd(handle)
  }

  return loopStart
}

const ticksOf = (looper: Looper): Array<[number, number]> =>
  looper
    .notes()
    .map((note): [number, number] => [note.midi, note.tick])
    .toSorted((a, b) => a[0] - b[0])

test('snaps a loop recorded off the grid, and Backspace puts it back', (t) => {
  const { engine, looper } = newLooper()
  offGrid(engine, looper)
  const played = ticksOf(looper)
  t.deepEqual(played, [
    [60, 2],
    [62, 30],
    [64, 130],
  ])
  looper.quantize = '1/16'
  t.deepEqual(looper.snapLoop(), {
    result: 'snapped',
    moved: 3,
    quantize: '1/16',
  })
  t.deepEqual(ticksOf(looper), [
    [60, 0],
    [62, 24],
    [64, 120],
  ])
  t.deepEqual(looper.undoNote(), { result: 'unsnapped', moved: 3 })
  t.deepEqual(ticksOf(looper), played)
  t.is(looper.canBringBack, 1)
  t.deepEqual(looper.bringBack(), { result: 'snapped', moved: 3 })
  t.deepEqual(ticksOf(looper), [
    [60, 0],
    [62, 24],
    [64, 120],
  ])
})

test('the snapped loop plays on the grid', (t) => {
  const { engine, looper } = newLooper({ quantize: '1/8' })
  looper.quantize = 'off'
  const loopStart = offGrid(engine, looper)
  looper.quantize = '1/8'
  looper.snapLoop()
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  t.deepEqual(
    engine.notesFor(62).map((note) => (note.on - loopStart) % BAR),
    [48 * TICK, 48 * TICK]
  )
  t.deepEqual(
    engine.notesFor(64).map((note) => (note.on - loopStart) % BAR),
    [144 * TICK, 144 * TICK]
  )
})

test('snapping the loop says why when there is nothing to snap', (t) => {
  const { engine, looper } = newLooper()
  t.deepEqual(looper.snapLoop(), { result: 'no-loop' })
  offGrid(engine, looper)
  t.deepEqual(looper.snapLoop(), { result: 'grid-off' })
  looper.quantize = '1/32'
  t.is(looper.snapLoop().result, 'snapped')
  t.deepEqual(looper.snapLoop(), { result: 'on-grid' })
  t.deepEqual(looper.undoNote(), { result: 'unsnapped', moved: 3 })
})

test("a controller's Quantise snaps the loop, and leaves the grid as it is", (t) => {
  const { engine, looper } = newLooper()
  // Nothing to snap yet: it is for the notes to come.
  t.deepEqual(looper.pressQuantize(), { result: 'grid', quantize: '1/4' })
  looper.quantize = 'off'
  offGrid(engine, looper)
  const played = ticksOf(looper)
  t.deepEqual(looper.pressQuantize(), {
    result: 'snapped',
    moved: 3,
    quantize: '1/16',
  })
  t.is(looper.quantize, 'off')
  t.is(looper.undoSnap(), 3)
  t.deepEqual(ticksOf(looper), played)
  // The layers are the button's next step, and still there.
  t.is(looper.undoSnap(), undefined)
  t.deepEqual(ticksOf(looper), played)
  looper.quantize = '1/32'
  t.like(looper.pressQuantize(), { result: 'snapped', quantize: '1/32' })
})

test('holding Quantise snaps again from where the notes were played', (t) => {
  const { engine, looper } = newLooper()
  offGrid(engine, looper)
  const played = ticksOf(looper)
  // Without a snap before it, only the grid moves on.
  t.deepEqual(looper.holdQuantize(), { quantize: '1/4' })
  t.deepEqual(ticksOf(looper), played)
  looper.pressQuantize()
  t.deepEqual(looper.holdQuantize(), { quantize: '1/8', moved: 3 })
  t.deepEqual(looper.holdQuantize(), { quantize: '1/16', moved: 3 })
  t.deepEqual(ticksOf(looper), [
    [60, 0],
    [62, 24],
    [64, 120],
  ])
  looper.holdQuantize()
  t.deepEqual(looper.holdQuantize(), { quantize: 'off', moved: 0 })
  t.deepEqual(ticksOf(looper), played)
})

test('looking for a snap that is not there leaves the undo order alone', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = offGrid(engine, looper)
  engine.advanceTo(loopStart + 2 * BAR + 250 * TICK)
  looper.noteEnd(looper.noteStart(67))
  looper.undoLayer()
  t.is(looper.undoSnap(), undefined)
  t.deepEqual(looper.bringBack(), { result: 'layer' })
  const undone = looper.undoNote()
  t.is(undone.result === 'undone' ? undone.note.midi : 0, 67)
})

test('a note recorded since a snap is not taken for it', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = offGrid(engine, looper)
  looper.pressQuantize()
  engine.advanceTo(loopStart + 2 * BAR + 250 * TICK)
  looper.noteEnd(looper.noteStart(67))
  const notes = ticksOf(looper)
  t.is(looper.undoSnap(), undefined)
  t.deepEqual(ticksOf(looper), notes)
  // Nor is it lost to the undo that comes after.
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoSnap(), 3)
})

test('Backspace takes back notes recorded after a snap before the snap', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = offGrid(engine, looper)
  looper.quantize = '1/4'
  looper.snapLoop()
  looper.quantize = 'off'
  engine.advanceTo(loopStart + 2 * BAR + 250 * TICK)
  looper.noteEnd(looper.noteStart(67))
  const undone = looper.undoNote()
  t.is(undone.result === 'undone' ? undone.note.midi : 0, 67)
  t.deepEqual(looper.undoNote(), { result: 'unsnapped', moved: 3 })
  const note = looper.undoNote()
  t.is(note.result === 'undone' ? note.note.midi : 0, 64)
})

test('a snap leaves held notes, and a new note ends bringing it back', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = offGrid(engine, looper)
  engine.advanceTo(loopStart + 2 * BAR + 250 * TICK)
  const held = looper.noteStart(67)
  looper.quantize = '1/4'
  t.deepEqual(looper.snapLoop(), {
    result: 'snapped',
    moved: 3,
    quantize: '1/4',
  })
  looper.noteEnd(held)
  t.deepEqual(ticksOf(looper).at(-1), [67, 250])
  t.is(looper.undoNote().result, 'unsnapped')
  engine.advance(TICK)
  looper.noteEnd(looper.noteStart(69))
  t.deepEqual(looper.bringBack(), { result: 'nothing' })
})

test('a note snapped past the playhead is not heard twice in that pass', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + 170 * TICK)
  looper.noteEnd(looper.noteStart(65))
  looper.record() // Stop overdubbing; the loop plays on.
  // Just after 65 played at tick 170 in this pass, it snaps ahead to 192.
  engine.advanceTo(loopStart + 3 * BAR + 180 * TICK)
  looper.quantize = '1/4'
  t.is(looper.snapLoop().result, 'snapped')
  engine.notes = []
  engine.advanceTo(loopStart + 5 * BAR)
  t.deepEqual(
    engine.notesFor(65).map((note) => note.on - loopStart),
    [4 * BAR + 192 * TICK]
  )
})

test('without sounds, notes keep none and the loop is in 4/4', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  t.is(looper.beatsPerBar, 4)
  t.is(looper.barTicks, BAR_TICKS)
  t.false(looper.notes().some((note) => 'sound' in note))
  t.false(
    looper
      .kept()!
      .layers.flat()
      .some((note) => 'sound' in note)
  )
  t.is(looper.kept()!.beatsPerBar, 4)
  engine.advanceTo(loopStart + 2 * BAR)
  t.true(engine.notes.length > 0)
  t.true(engine.sounds.every((sound) => sound === undefined))
})

test('a loop in 6/8 counts 6 beats to the bar and closes on them', (t) => {
  const counting = newLooper({ beatsPerBar: 6 })
  counting.looper.record()
  counting.engine.advance(7 * BEAT)
  t.deepEqual(
    counting.engine.clicks.map((click) => click.accent),
    [true, false, false, false, false, false, true]
  )
  const { engine, looper } = newLooper({ beatsPerBar: 6 })
  looper.record()
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(firstBeat + BEAT + 6 * BEAT - 500)
  looper.record()
  t.is(looper.loopTicks, 6 * PPQ)
  t.is(looper.bars, 1)
  t.is(looper.kept()?.beatsPerBar, 6)
})

test('a note let ring past an overdub keeps sounding into the loop', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  const handle = looper.noteStart(64)
  looper.letRing(handle)
  // Ending the overdub leaves it ringing; stopping ends it.
  looper.record()
  t.is(looper.state, 'playing')
  engine.advance(2 * BEAT)
  looper.noteEnd(handle)
  const note = looper.notes().find(({ midi }) => midi === 64)!
  t.is(note.length, 2 * PPQ)
  // Letting a note ring that isn't held does nothing.
  looper.letRing(handle)
  looper.letRing(undefined)
  t.is(looper.notes().find(({ midi }) => midi === 64)!.length, 2 * PPQ)
})

/**
An engine written with the object form of `scheduleNote`.
*/
class ObjectEngine implements LoopEngine<string> {
  readonly sampleRate = RATE
  frame = 0
  onBlock: ((from: number, to: number) => void) | undefined
  given: Array<ScheduledNote<string>> = []

  scheduleNote(note: ScheduledNote<string>): void {
    this.given.push(note)
  }

  scheduleClick(): void {
    // No clicks wanted.
  }

  silenceLoop(): void {
    // Nothing playing.
  }

  silenceLoopNote(): void {
    // Nothing playing.
  }

  advance(frames: number): void {
    const end = this.frame + frames
    while (this.frame < end) {
      const to = Math.min(end, this.frame + 110)
      this.onBlock?.(this.frame, to)
      this.frame = to
    }
  }
}

test('an engine taking the object form of scheduleNote gets the notes', (t) => {
  const engine = new ObjectEngine()
  const looper = new Looper<string>(engine, {})
  looper.setTempo(60)
  looper.record()
  engine.advance(96 + BAR)
  const held = looper.noteStart(62, 90, undefined, 'organ')
  engine.advance(1000)
  looper.noteEnd(held)
  looper.record()
  engine.advance(2 * BAR)
  t.true(engine.given.length > 0)
  const [note] = engine.given
  t.is(note?.midi, 62)
  t.is(note?.velocity, 90)
  t.is(note?.sound, 'organ')
  t.true(note!.off > note!.on)
})

test('scheduleNoteForm says which form a scheduleNote takes, whatever it declares', (t) => {
  const note = { midi: 60, on: 1, off: 2, velocity: 3, sound: 'x' }
  // A default parameter makes the declared count 0: it would be taken as positional.
  const given: unknown[][] = []
  const withDefault = {
    scheduleNote(first: ScheduledNote<string> = note, ...rest: unknown[]) {
      given.push([first, ...rest])
    },
    scheduleNoteForm: 'object' as const,
  }
  t.is(withDefault.scheduleNote.length, 0)
  scheduleLoopNote<string>(withDefault, note)
  t.deepEqual(given, [[note]])
  // One declared parameter, but positional.
  const positional: unknown[][] = []
  scheduleLoopNote<string>(
    {
      scheduleNote(...positionals: unknown[]) {
        positional.push(positionals)
      },
      scheduleNoteForm: 'positional',
    },
    note
  )
  t.deepEqual(positional, [[60, 1, 2, 3, 'x']])
  // Without it, the count still decides.
  const counted: unknown[][] = []
  scheduleLoopNote<string>(
    {
      scheduleNote(first: unknown) {
        counted.push([first])
      },
    },
    note
  )
  t.deepEqual(counted, [[note]])
})

test('scheduleLoopNote gives each kind of engine its own form', (t) => {
  const positional = new FakeEngine<string>()
  scheduleLoopNote(positional, {
    midi: 60,
    on: 10,
    off: 20,
    velocity: 70,
    sound: 'bell',
  })
  t.deepEqual(positional.notes, [{ midi: 60, on: 10, off: 20 }])
  t.deepEqual(positional.velocities, [70])
  t.deepEqual(positional.sounds, ['bell'])
  const objects: Array<ScheduledNote<string>> = []
  scheduleLoopNote<string>(
    {
      scheduleNote(note: ScheduledNote<string>) {
        objects.push(note)
      },
    },
    { midi: 61, on: 1, off: 2, velocity: 3 }
  )
  t.deepEqual(objects, [{ midi: 61, on: 1, off: 2, velocity: 3 }])
})

test('a loop button closes the take without overdubbing', (t) => {
  const { engine, looper } = newLooper()
  t.false(looper.closeTake())
  t.is(looper.state, 'stopped')
  looper.record()
  t.false(looper.closeTake())
  t.is(looper.state, 'armed')
  engine.advanceTo(96 + BEAT + 200)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(96 + BEAT + BAR - 500)
  t.true(looper.closeTake())
  t.is(looper.state, 'playing')
  t.is(looper.loopTicks, BAR_TICKS)
  t.is(looper.layerCount, 1)
  looper.record()
  t.true(looper.closeTake())
  t.is(looper.state, 'playing')
  looper.stop()
  t.true(looper.closeTake())
  t.is(looper.state, 'playing')
})
