/*
The tests tPiano had for its own copy of the looper, run on the kit's looper
as tPiano binds it (see ./tpiano.ts), so the two stay one.
*/
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import type { SaveTimers } from '../../autosave.js'
import { lockLoop } from '../../loop-file.js'
import { BAR_TICKS, PPQ } from '../../looper.js'
import {
  FakeEngine,
  keepLoop,
  Looper,
  parseLoop,
  readLoop,
  serializeLoop,
} from './tpiano.js'

const TICK = 100
const BEAT = PPQ * TICK
const BAR = BAR_TICKS * TICK

/**
Timers that fire only when a test says so.
*/
const manualTimers = () => {
  let waiting: (() => void) | undefined
  const timers: SaveTimers = {
    set(callback) {
      waiting = callback
      return 1
    },
    clear() {
      waiting = undefined
    },
  }
  return {
    timers,
    get pending() {
      return waiting !== undefined
    },
    fire() {
      const callback = waiting
      waiting = undefined
      callback?.()
    },
  }
}

const setUp = (t: { teardown: (function_: () => void) => void }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-keep-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const engine = new FakeEngine()
  const looper = new Looper(engine, {})
  looper.setTempo(60)
  return { file: path.join(folder, 'tpiano', 'loop.json'), engine, looper }
}

const recordOneBar = (engine: FakeEngine, looper: Looper) => {
  looper.record()
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  engine.advanceTo(firstBeat + BEAT + BAR - 500)
  looper.record()
}

test('writes nothing while nothing is recorded', async (t) => {
  const { file, engine, looper } = setUp(t)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, timers: time.timers })
  looper.record()
  engine.advance(BEAT * 2)
  looper.toggleMetronome()
  time.fire()
  // Saves from the timer are written in the background.
  await keeper.saver.settled()
  t.is(keeper.close(), undefined)
  t.false(fs.existsSync(file))
})

test('saves a moment after the loop changes, and on close', async (t) => {
  const { file, engine, looper } = setUp(t)
  const time = manualTimers()
  const saves: number[] = []
  const keeper = keepLoop({
    looper,
    file,
    timers: time.timers,
    onSave(_file, count) {
      saves.push(count)
    },
  })
  recordOneBar(engine, looper)
  t.true(time.pending)
  t.false(fs.existsSync(file))
  time.fire()
  await keeper.saver.settled()
  const first = parseLoop(fs.readFileSync(file, 'utf8'))
  t.is(first.tempo, 60)
  t.is(first.loopTicks, BAR_TICKS)
  t.deepEqual(
    first.layers.flat().map(({ midi }) => midi),
    [60]
  )
  // The tempo, grid and click are part of what's kept.
  looper.setTempo(100)
  looper.cycleQuantize()
  looper.toggleMetronome()
  t.is(keeper.close(), file)
  const last = parseLoop(fs.readFileSync(file, 'utf8'))
  t.is(last.tempo, 100)
  t.is(last.quantize, '1/4')
  t.false(last.click)
  t.deepEqual(saves, [1, 2])
})

test('quitting while the first take is recorded keeps it', (t) => {
  const { file, engine, looper } = setUp(t)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, timers: time.timers })
  looper.record()
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  engine.advanceTo(firstBeat + BEAT + BAR - 500)
  t.is(looper.state, 'first')
  t.is(keeper.close(), file)
  const kept = parseLoop(fs.readFileSync(file, 'utf8'))
  t.is(kept.loopTicks, BAR_TICKS)
  t.deepEqual(
    kept.layers.flat().map(({ midi }) => midi),
    [60]
  )
})

test('opening a kept loop and changing nothing writes nothing', async (t) => {
  const { file, looper } = setUp(t)
  const loop = {
    tempo: 60,
    quantize: 'off' as const,
    click: true,
    beatsPerBar: 4,
    loopTicks: BAR_TICKS,
    layers: [[{ midi: 62, tick: 96, length: 48, velocity: 80 }]],
  }
  const text = serializeLoop(loop)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  const before = fs.statSync(file).mtimeMs
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, saved: text, timers: time.timers })
  looper.open(loop)
  looper.play()
  looper.stop()
  time.fire()
  await keeper.saver.settled()
  t.is(keeper.close(), undefined)
  t.is(fs.statSync(file).mtimeMs, before)
})

test('a failed save is reported and tried again on close', async (t) => {
  const { file, engine, looper } = setUp(t)
  // A file where the folder should be.
  fs.mkdirSync(path.dirname(path.dirname(file)), { recursive: true })
  fs.writeFileSync(path.dirname(file), '')
  const time = manualTimers()
  const errors: string[] = []
  const keeper = keepLoop({
    looper,
    file,
    timers: time.timers,
    onError(error) {
      errors.push(error.message)
    },
  })
  recordOneBar(engine, looper)
  time.fire()
  await keeper.saver.settled()
  t.is(errors.length, 1)
  t.is(keeper.close(), undefined)
  t.is(errors.length, 2)
})

const KEPT = {
  tempo: 60,
  quantize: 'off' as const,
  click: true,
  beatsPerBar: 4,
  loopTicks: BAR_TICKS,
  layers: [[{ midi: 62, tick: 96, length: 48, velocity: 80 }]],
}

const writeKept = (file: string, text = serializeLoop(KEPT)) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  return text
}

test('clearing an opened loop keeps an empty one, so it is not offered again', (t) => {
  const { file, looper } = setUp(t)
  const text = writeKept(file)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, saved: text, timers: time.timers })
  looper.open(KEPT)
  looper.clear()
  t.true(time.pending)
  t.is(keeper.close(), file)
  const read = readLoop(file)
  t.is(read.loop, undefined)
  t.is(read.problem, undefined)
  // The tempo, grid and click stay.
  t.like(parseLoop(fs.readFileSync(file, 'utf8')), {
    tempo: 60,
    quantize: 'off',
    click: true,
    layers: [],
  })
})

test('a clear Backspace can still take back keeps the loop in the file', async (t) => {
  const { file, engine, looper } = setUp(t)
  const text = writeKept(file)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, saved: text, timers: time.timers })
  looper.open(KEPT)
  looper.clear()
  t.true(looper.canTakeBackClear)
  time.fire()
  await keeper.saver.settled()
  // Not written empty while it can come back.
  t.is(fs.readFileSync(file, 'utf8'), text)
  t.is(looper.undoNote().result, 'uncleared')
  time.fire()
  await keeper.saver.settled()
  t.is(fs.readFileSync(file, 'utf8'), text)
  // Cleared again, then a new note: the clear can't come back, so the file
  // follows the new loop.
  looper.bringBack()
  recordOneBar(engine, looper)
  time.fire()
  await keeper.saver.settled()
  t.is(readLoop(file).loop?.layers.flat()[0]?.midi, 60)
  keeper.close()
})

test('quitting with a clear that could be taken back keeps an empty loop', async (t) => {
  const { file, looper } = setUp(t)
  const text = writeKept(file)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, saved: text, timers: time.timers })
  looper.open(KEPT)
  looper.clear()
  time.fire()
  await keeper.saver.settled()
  t.is(keeper.close(), file)
  t.is(readLoop(file).loop, undefined)
})

test('clearing a loop opened with --last-loop keeps an empty one too', (t) => {
  const { file, looper } = setUp(t)
  const text = writeKept(file)
  looper.open(KEPT)
  const keeper = keepLoop({
    looper,
    file,
    saved: text,
    timers: manualTimers().timers,
  })
  looper.undoLayer()
  keeper.close()
  t.is(readLoop(file).loop, undefined)
})

test('clearing a new loop recorded over the kept one keeps neither', async (t) => {
  const { file, engine, looper } = setUp(t)
  const text = writeKept(file)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, saved: text, timers: time.timers })
  recordOneBar(engine, looper)
  time.fire()
  await keeper.saver.settled()
  t.is(readLoop(file).loop?.layers.flat()[0]?.midi, 60)
  looper.clear()
  keeper.close()
  t.is(readLoop(file).loop, undefined)
})

test('starting fresh and clearing a loop not yet closed leaves the kept one', async (t) => {
  const { file, engine, looper } = setUp(t)
  const text = writeKept(file)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, saved: text, timers: time.timers })
  looper.record()
  engine.advance(BEAT * 2)
  looper.clear()
  time.fire()
  await keeper.saver.settled()
  t.is(keeper.close(), undefined)
  t.is(fs.readFileSync(file, 'utf8'), text)
})

test('a file that is not a loop is copied aside before the first save', async (t) => {
  const { file, engine, looper } = setUp(t)
  writeKept(file, '{"tempo": 60}')
  const time = manualTimers()
  const keeper = keepLoop({
    looper,
    file,
    broken: true,
    timers: time.timers,
  })
  const folder = path.dirname(file)
  const read = (name: string) =>
    fs.readFileSync(path.join(folder, name), 'utf8')
  const copies = () =>
    fs
      .readdirSync(path.dirname(file))
      .filter((name) => name.includes('.broken-'))
  t.deepEqual(copies(), [])
  recordOneBar(engine, looper)
  time.fire()
  await keeper.saver.settled()
  t.is(copies().length, 1)
  const [copy] = copies()
  t.is(read(copy!), '{"tempo": 60}')
  t.truthy(readLoop(file).loop)
  // Only once: the second save leaves the copy as it was.
  fs.writeFileSync(path.join(path.dirname(file), copy!), 'kept')
  looper.setTempo(70)
  keeper.close()
  t.is(copies().length, 1)
  t.is(read(copy!), 'kept')
})

test('a file that is not a loop is not written over if it cannot be copied', (t) => {
  const { file, engine, looper } = setUp(t)
  writeKept(file, 'not a loop')
  const errors: string[] = []
  const keeper = keepLoop({
    looper,
    file,
    broken: true,
    keepAside() {
      throw new Error('disk full')
    },
    timers: manualTimers().timers,
    onError(error) {
      errors.push(error.message)
    },
  })
  recordOneBar(engine, looper)
  keeper.close()
  t.is(errors.length, 1)
  t.is(fs.readFileSync(file, 'utf8'), 'not a loop')
})

test('only one tPiano holds the kept loop at a time', (t) => {
  const { file } = setUp(t)
  const running = new Set([101, 202])
  const isRunning = (pid: number) => running.has(pid)
  const first = lockLoop(file, { pid: 101, running: isRunning })
  t.true(first.held)
  t.deepEqual(lockLoop(file, { pid: 202, running: isRunning }), {
    held: false,
    by: 101,
  })
  // Once the first lets go, the next one can take it.
  if (first.held) {
    first.release()
  }

  const second = lockLoop(file, { pid: 202, running: isRunning })
  t.true(second.held)
  t.is(fs.readFileSync(`${file}.lock`, 'utf8').trim(), '202')
})

test('a lock left by a tPiano that is gone is taken over', (t) => {
  const { file } = setUp(t)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.lock`, '303\n')
  const lock = lockLoop(file, { pid: 404, running: (pid) => pid === 404 })
  t.true(lock.held)
  t.is(fs.readFileSync(`${file}.lock`, 'utf8').trim(), '404')
  // Letting go of a lock that another tPiano has taken since leaves it.
  fs.writeFileSync(`${file}.lock`, '505\n')
  if (lock.held) {
    lock.release()
  }

  t.is(fs.readFileSync(`${file}.lock`, 'utf8').trim(), '505')
})

test('the real check sees this process running', (t) => {
  const { file } = setUp(t)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  // This test's own process holds it.
  fs.writeFileSync(`${file}.lock`, `${process.pid}\n`)
  t.deepEqual(lockLoop(file, { pid: process.pid + 1 }), {
    held: false,
    by: process.pid,
  })
})
