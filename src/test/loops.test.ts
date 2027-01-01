import test from 'ava'
import { parseLoop, serializeLoop, type LoopFormat } from '../loop-file.js'
import { copyLoopNow, doubleLoopNow } from '../loop-text.js'
import { BAR_TICKS, Looper, PPQ, type LoopSettings } from '../looper.js'
import { FakeEngine } from './loop-helpers.js'

/*
Several loops to pick from, and capturing what was played while nothing was
recorded. At 60 bpm a tick is 100 frames.
*/

const TICK = 100
const BEAT = PPQ * TICK
const BAR = BAR_TICKS * TICK

const newLooper = (settings: LoopSettings = {}) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo: 60, loops: 4, ...settings })
  const play = (midi: number, frames = 1000) => {
    const handle = looper.noteStart(midi)
    engine.advance(frames)
    looper.noteEnd(handle)
  }

  return { engine, looper, play }
}

/**
A loop of one bar with a note on its first beat.
*/
const loopOf = (midi: number, bars = 1) => ({
  tempo: 60,
  quantize: 'off' as const,
  click: false,
  loopTicks: bars * BAR_TICKS,
  layers: [[{ midi, tick: 0, length: 48, velocity: 80 }]],
})

const midis = (looper: Looper) => looper.notes().map(({ midi }) => midi)

test('a loop picked while one plays starts on the next bar', (t) => {
  const { engine, looper } = newLooper()
  looper.open({ ...loopOf(60, 2), others: [{ slot: 1, ...loopOf(72) }] })
  looper.play()
  const start = engine.frame + 96
  engine.advanceTo(start + BEAT)
  t.is(looper.pickLoop(1), 'next-bar')
  t.is(looper.loopIndex, 0)
  t.is(looper.nextLoop, 1)
  engine.advanceTo(start + 2 * BAR + BEAT)
  t.is(looper.loopIndex, 1)
  t.is(looper.nextLoop, undefined)
  t.is(looper.state, 'playing')
  t.is(looper.barWait(), undefined)
  t.deepEqual(
    engine.notesFor(72).map(({ on }) => on),
    [start + BAR, start + 2 * BAR]
  )
  t.is(engine.notesFor(60).length, 1)
})

test('picking the loop there is calls off one that waits', (t) => {
  const { engine, looper } = newLooper()
  looper.open({ ...loopOf(60), others: [{ slot: 1, ...loopOf(72) }] })
  looper.play()
  engine.advance(BEAT)
  looper.pickLoop(1)
  t.is(looper.pickLoop(0), 'now')
  engine.advance(2 * BAR)
  t.is(looper.loopIndex, 0)
  t.deepEqual(engine.notesFor(72), [])
})

test('an empty loop stops on the bar, and records its own', (t) => {
  const { engine, looper, play } = newLooper()
  looper.open(loopOf(60))
  looper.play()
  engine.advance(BEAT)
  looper.pickLoop(-1)
  engine.advance(BAR)
  t.is(looper.loopIndex, 3)
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
  looper.record()
  engine.advance(BEAT)
  play(65)
  engine.advance(BAR - 2000)
  looper.record()
  looper.stop()
  t.deepEqual(midis(looper), [65])
  t.is(looper.pickLoop(0), 'now')
  t.deepEqual(midis(looper), [60])
  t.is(looper.undoNote().result, 'undone', 'each has its own history')
  looper.pickLoop(3)
  t.deepEqual(midis(looper), [65])
})

test('stopping goes to the loop picked at once', (t) => {
  const { engine, looper } = newLooper()
  looper.open({ ...loopOf(60), others: [{ slot: 1, ...loopOf(72) }] })
  looper.play()
  engine.advance(BEAT)
  looper.pickLoop(1)
  looper.stop()
  t.deepEqual(midis(looper), [72])
  t.is(looper.state, 'stopped')
})

test('a clear can be taken back after going to another loop', (t) => {
  const { looper } = newLooper()
  looper.open(loopOf(60))
  looper.clear()
  looper.pickLoop(1)
  t.false(looper.canTakeBackClear)
  looper.pickLoop(0)
  t.is(looper.undoNote().result, 'uncleared')
  t.deepEqual(midis(looper), [60])
})

test('a copy plays on where the loop is, and leaves the first as it was', (t) => {
  const { engine, looper } = newLooper()
  looper.open({ ...loopOf(60, 2), others: [{ slot: 1, ...loopOf(72) }] })
  looper.play()
  const start = engine.frame + 96
  engine.advanceTo(start + BAR + BEAT)
  t.is(looper.copyLoop(), 1, 'right after it, with loop 2 moved over')
  t.is(looper.loopIndex, 1)
  t.is(looper.state, 'playing')
  engine.advanceTo(start + 2 * BAR + BEAT)
  t.deepEqual(
    engine.notesFor(60).map(({ on }) => on),
    [start, start + 2 * BAR]
  )
  looper.undoNote()
  t.deepEqual(midis(looper), [])
  looper.stop()
  looper.pickLoop(0)
  t.deepEqual(midis(looper), [60])
})

test('a copy goes beside the loop, wherever the empty place is', (t) => {
  const { looper } = newLooper()
  looper.open({
    ...loopOf(60),
    slot: 1,
    others: [
      { slot: 2, ...loopOf(72) },
      { slot: 3, ...loopOf(74) },
    ],
  })
  t.is(copyLoopNow(looper), "Copied loop 1 to loop 2, and you're on the copy")
  t.is(looper.loopIndex, 1)
  const all = [0, 1, 2, 3].map((index) => {
    looper.pickLoop(index)
    return midis(looper)
  })
  t.deepEqual(all, [[60], [60], [72], [74]])
})

test('there is no copy of nothing, or with every loop full', (t) => {
  const { looper } = newLooper({ loops: 2 })
  t.is(looper.copyLoop(), undefined)
  looper.open(loopOf(60))
  t.is(looper.copyLoop({ to: 0 }), undefined, 'onto itself')
  t.is(looper.copyLoop({ to: 7 }), undefined)
  t.is(looper.copyLoop({ to: 1 }), 1)
  t.is(looper.copyLoop({ to: 0 }), undefined, 'onto notes')
  t.is(looper.copyLoop(), undefined)
  t.is(new Looper(new FakeEngine()).copyLoop(), undefined)
})

test('every loop is kept in the file, and opens again', (t) => {
  const { looper } = newLooper()
  looper.open({ ...loopOf(60), others: [{ slot: 2, ...loopOf(72, 2) }] })
  looper.pickLoop(2)
  const format: LoopFormat = { meter: true }
  const text = serializeLoop(looper.keptLoops()!, format)
  const again = newLooper().looper
  again.open(parseLoop(text, format))
  t.is(again.loopIndex, 2)
  t.is(again.bars, 2)
  t.deepEqual(midis(again), [72])
  again.pickLoop(0)
  t.deepEqual(midis(again), [60])
  // From an empty one, the first with notes is the one to open.
  again.pickLoop(1)
  t.is(again.keptLoops()?.slot, 0)
  t.is(again.kept(), undefined)
  t.throws(() => parseLoop(text.replace('"slot": 0', '"slot": -1'), format))
})

test('starting fresh leaves the kept loops where they are', (t) => {
  const { looper } = newLooper({ tempo: 90, loops: 3 })
  const last = {
    ...loopOf(60),
    slot: 1,
    others: [{ slot: 0, ...loopOf(72) }],
  }
  t.true(looper.openBeside(last))
  t.is(looper.loopIndex, 2)
  t.is(looper.tempo, 90)
  t.false(looper.hasLoop)
  t.is(looper.keptLoops()?.slot, 0)
  looper.pickLoop(1)
  t.deepEqual(midis(looper), [60])
  const { looper: small } = newLooper({ loops: 2 })
  t.false(small.openBeside(last), 'no empty one')
  t.is(small.keptLoops(), undefined)
})

test('one loop alone is kept as it always was', (t) => {
  const { looper } = newLooper()
  looper.open(loopOf(60))
  t.deepEqual(looper.keptLoops(), looper.kept())
})

test('captures what was played with no loop, at its own tempo', (t) => {
  const { engine, looper, play } = newLooper({ tempo: 96 })
  play(40)
  engine.advance(5 * 9600)
  // Eight eighths at 120 bpm: a bar.
  const eighth = 9600 / 4
  for (let index = 0; index < 8; index++) {
    play(60 + index, 1200)
    engine.advance(eighth - 1200)
  }

  engine.advance(3000)
  t.deepEqual(looper.capture(), {
    result: 'loop',
    notes: 8,
    bars: 1,
    tempo: 120,
  })
  t.is(looper.state, 'playing')
  t.deepEqual(
    looper.notes().map(({ tick }) => tick),
    [0, 48, 96, 144, 192, 240, 288, 336]
  )
  t.is(looper.capture().result, 'nothing')
  t.true(looper.undoLayer())
})

test('captures the last pass played over the loop as a layer', (t) => {
  const { engine, looper, play } = newLooper()
  looper.open(loopOf(60))
  looper.play()
  const start = engine.frame + 96
  engine.advanceTo(start + BEAT)
  play(70)
  engine.advanceTo(start + BAR + 2 * BEAT)
  play(72)
  engine.advanceTo(start + 2 * BAR + BEAT / 2)
  play(74)
  t.is(engine.notesFor(72).length, 0)
  t.deepEqual(looper.capture(), { result: 'layer', notes: 2 })
  t.deepEqual(midis(looper), [60, 72, 74])
  t.deepEqual(
    looper.notes().map(({ tick }) => tick),
    [0, 2 * PPQ, PPQ / 2]
  )
  engine.advanceTo(start + 2 * BAR + 3 * BEAT)
  t.is(engine.notesFor(72).length, 1, 'what is still ahead plays this pass')
  looper.undoLayer()
  t.deepEqual(midis(looper), [60])
})

test('says when there is nothing to capture', (t) => {
  const { engine, looper, play } = newLooper()
  t.is(looper.capture().result, 'nothing')
  looper.open(loopOf(60))
  play(64)
  t.is(looper.capture().result, 'stopped')
  looper.play()
  looper.record()
  engine.advance(BEAT)
  play(64)
  t.is(looper.capture().result, 'recording')
})

test('with a shared grid, a capture starts on its bars', (t) => {
  const { engine, looper, play } = newLooper()
  looper.grid = {
    beatsPerBar: 4,
    barAfter: (frame) => Math.ceil(frame / BAR) * BAR,
    nearest(frame, unit) {
      const length = unit === 'bar' ? BAR : BEAT
      return Math.round(frame / length) * length
    },
  }
  engine.advanceTo(BAR - BEAT)
  play(59)
  engine.advanceTo(BAR + 2 * BEAT)
  play(62)
  const { result } = looper.capture()
  t.is(result, 'loop')
  t.is(looper.tempo, 60)
  t.deepEqual(
    looper.notes().map(({ tick }) => tick),
    [3 * PPQ, 2 * PPQ],
    'a pickup wraps to the end'
  )
})

test('a doubled loop plays on without a break and sounds the same', (t) => {
  const { engine, looper } = newLooper()
  looper.open(loopOf(60))
  looper.play()
  const start = engine.frame + 96
  engine.advanceTo(start + BAR + BEAT)
  t.deepEqual(looper.doubleLoop(), { result: 'doubled', bars: 2 })
  t.is(looper.state, 'playing')
  engine.advanceTo(start + 4 * BAR + BEAT)
  t.deepEqual(
    engine.notesFor(60).map(({ on }) => on),
    [0, 1, 2, 3, 4].map((bar) => start + bar * BAR)
  )
  t.is(looper.notes().length, 2)
})

test('doubling goes back as one step, and comes again', (t) => {
  const { engine, looper } = newLooper()
  looper.open(loopOf(60))
  looper.play()
  const start = engine.frame + 96
  looper.doubleLoop()
  engine.advanceTo(start + BAR + BEAT)
  t.deepEqual(looper.undoNote(), { result: 'undoubled', bars: 1 })
  t.is(looper.notes().length, 1)
  engine.advanceTo(start + 2 * BAR + BEAT)
  t.deepEqual(looper.bringBack(), { result: 'doubled', bars: 2 })
  t.deepEqual(
    looper.notes().map(({ tick }) => tick),
    [0, BAR_TICKS]
  )
  engine.advanceTo(start + 4 * BAR + BEAT)
  t.deepEqual(
    engine.notesFor(60).map(({ on }) => on),
    [0, 1, 2, 3, 4].map((bar) => start + bar * BAR)
  )
  t.is(looper.undoDouble(), 1)
  t.is(looper.undoDouble(), undefined)
})

test('a note over the second half goes back before the doubling', (t) => {
  const { engine, looper, play } = newLooper()
  looper.open(loopOf(60))
  looper.doubleLoop()
  looper.record()
  const start = engine.frame + 96
  engine.advanceTo(start + BAR + BEAT)
  play(64)
  t.is(looper.undoDouble(), undefined)
  t.is(looper.undoNote().result, 'undone')
  t.is(looper.undoNote().result, 'undoubled')
  t.deepEqual(midis(looper), [60])
  // Newest first, each where it was.
  t.is(looper.bringBack().result, 'doubled')
  t.is(looper.bringBack().result, 'note')
  t.is(looper.notes().find(({ midi }) => midi === 64)!.tick, BAR_TICKS + PPQ)
})

test('a copy edited goes back before the doubling', (t) => {
  const { looper } = newLooper()
  looper.open(loopOf(60))
  looper.doubleLoop()
  const copy = looper.editableNotes()[1]!
  looper.changeNote(copy, { midi: 67 })
  t.deepEqual(midis(looper), [60, 67])
  t.is(looper.undoNote().result, 'unedited')
  t.is(looper.undoNote().result, 'undoubled')
  t.is(looper.bringBack().result, 'doubled')
  t.is(looper.bringBack().result, 'edited')
  t.deepEqual(midis(looper), [60, 67])
})

test('a layer taken back from a doubled loop comes back whole', (t) => {
  const { looper } = newLooper()
  looper.open(loopOf(60))
  looper.doubleLoop()
  looper.undoLayer()
  t.is(looper.bringBack().result, 'layer')
  t.is(looper.undoNote().result, 'undoubled')
  t.is(looper.notes().length, 1)
})

test('doubling ends an overdub, and a note just played is heard once', (t) => {
  const { engine, looper, play } = newLooper()
  looper.open(loopOf(60))
  looper.record()
  const start = engine.frame + 96
  engine.advanceTo(start + BAR + 2 * BEAT)
  play(64)
  t.is(looper.doubleLoop().result, 'doubled')
  t.is(looper.state, 'playing')
  engine.advanceTo(start + 4 * BAR)
  t.deepEqual(
    engine.notesFor(64).map(({ on }) => on),
    [2, 3].map((bar) => start + bar * BAR + 2 * BEAT)
  )
})

test('what cannot be doubled says why', (t) => {
  const { engine, looper, play } = newLooper()
  t.is(doubleLoopNow(looper), 'There is no loop to double')
  looper.record()
  play(60)
  t.is(doubleLoopNow(looper), 'Close the loop first, then double it')
  looper.record()
  engine.advance(BEAT)
  t.is(
    doubleLoopNow(looper, 'Undo'),
    'Doubled the loop: 2 bars, the second half a copy · Undo takes it back'
  )
  looper.open(loopOf(60, 40))
  t.is(doubleLoopNow(looper), 'The loop is 40 bars: twice that is over 64')
  t.is(looper.bars, 40)
})
