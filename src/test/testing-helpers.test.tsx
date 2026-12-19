import fs from 'node:fs'
import test from 'ava'
import { Text, useInput, useWindowSize } from 'ink'
import { render } from 'ink-testing-library'
import React, { useState } from 'react'
import {
  delay,
  eventually,
  FakeSyncLink,
  FakeTime,
  inkKey,
  keyPress,
  kittyKey,
  namedKey,
  nextTurn,
  peakOf,
  plain,
  RecordingSink,
  resize,
  rms,
  shows,
  sine,
  temporaryFolder,
} from '../testing.js'
import { renderSized } from '../testing/ink.js'
import type { SyncChange } from '../sync.js'

test('eventually waits for a check to come true, and gives up', async (t) => {
  let ready = false
  setTimeout(() => {
    ready = true
  }, 30)
  t.true(await eventually(() => ready))
  t.false(await eventually(() => false, { ms: 30 }))
  let frame = 'Loading'
  setTimeout(() => {
    frame = 'Saved song.json'
  }, 20)
  t.true(await shows(() => frame, 'Saved'))
  t.true(await shows(() => frame, /song\.json$/v))
  t.false(await shows(() => undefined, 'x', { ms: 20 }))
  let later = false
  setImmediate(() => {
    later = true
  })
  await nextTurn()
  t.true(later)
  const start = Date.now()
  await delay(20)
  t.true(Date.now() - start >= 15)
})

test('key helpers give what Ink, tSoundKit and kitty terminals give', (t) => {
  const key = inkKey({ pageDown: true })
  t.true(key.pageDown)
  t.false(key.ctrl)
  t.is(Object.values(inkKey()).filter(Boolean).length, 0)
  t.deepEqual(keyPress('z', { shift: true }), {
    char: 'z',
    name: undefined,
    shift: true,
    ctrl: false,
    meta: false,
    type: undefined,
  })
  t.is(namedKey('return').name, 'return')
  t.is(namedKey('down', { type: 'press' }).type, 'press')
  t.is(kittyKey('a'), '\u{1B}[97;1:1u')
  t.is(kittyKey('a', 'repeat'), '\u{1B}[97;1:2u')
  t.is(kittyKey('a', 'release'), '\u{1B}[97;1:3u')
  t.is(kittyKey('x', 'press', { shift: true }), '\u{1B}[120;2:1u')
  t.is(kittyKey('y', 'press', { ctrl: true }), '\u{1B}[121;5:1u')
  t.is(kittyKey('Up', 'release'), '\u{1B}[1;1:3A')
  t.is(kittyKey('Enter'), '\u{1B}[13;1:1u')
})

test('a fake sync link echoes the leader, and plays the other apps', (t) => {
  const changes: SyncChange[] = []
  let now = 10
  const link = new FakeSyncLink({
    role: 'leader',
    self: 'tbass',
    apps: ['tbass'],
    now: () => now,
  })
  const stop = link.onChange((change) => {
    changes.push(change)
  })
  t.is(link.grid.tempo, 120)
  link.setTempo(100)
  t.deepEqual(link.tempos, [100])
  t.is(link.grid.tempo, 100)
  t.is(changes.at(-1)?.app, 'tbass')
  now = 12
  link.changeTempo(90, 'tdrums')
  t.is(link.grid.tempo, 90)
  t.is(link.now, 12)
  link.announce(['tbass', 'tdrums'], 'follower')
  t.is(changes.at(-1)?.reason, 'apps')
  link.setTempo(80)
  t.is(link.grid.tempo, 90, 'a follower only asks')
  t.is(link.listening, 1)
  stop()
  t.is(link.listening, 0)
  link.close()
  t.true(link.closed)
  const still = new FakeSyncLink({ now: 5, grid: { tempo: 60 } })
  t.is(still.now, 5)
  still.now = 6
  t.is(still.now, 6)
  const skewed = new FakeSyncLink({ now: () => now, offset: 0.5 })
  t.is(skewed.now, 12.5)
  skewed.offset += 0.012
  t.true(Math.abs(skewed.now - 12.512) < 1e-9)
  t.is(still.role, 'follower')
})

test('fake time runs timers in time order as it moves', (t) => {
  const time = new FakeTime(1)
  const ran: string[] = []
  time.timers.set(() => {
    ran.push(`b ${time.time}`)
  }, 200)
  time.timers.set(() => {
    ran.push(`a ${time.time}`)
  }, 100)
  const every = time.timers.repeat(() => {
    ran.push('tick')
  }, 150)
  const dropped = time.timers.set(() => {
    ran.push('never')
  }, 50)
  time.timers.clear(dropped)
  t.is(time.count, 3)
  time.advance(0.31)
  t.deepEqual(ran, ['a 1.1', 'tick', 'b 1.2', 'tick'])
  t.is(time.clock(), 1.31)
  time.timers.clearRepeat(every)
  time.stall(5)
  t.is(time.count, 0)
  t.true(Math.abs(time.time - 6.31) < 1e-9)
})

test('a recording sink reads back what a stream wrote', (t) => {
  const sink = new RecordingSink()
  const chunk = new Uint8Array(8)
  const view = new DataView(chunk.buffer)
  view.setInt16(0, 16_384, true)
  view.setInt16(2, -16_384, true)
  view.setInt16(4, 8192, true)
  view.setInt16(6, 0, true)
  t.true(sink.write(chunk))
  t.is(sink.frames, 2)
  t.deepEqual(sink.left, [0.5, 0.25])
  t.deepEqual(sink.right, [-0.5, 0])
  t.deepEqual(sink.mono, [0, 0.25])
  sink.write(chunk.slice(0, 4))
  t.is(sink.frames, 3)
  t.deepEqual(sink.samples.slice(-2), [0.5, -0.5])
  sink.finish()
  sink.close()
  t.true(sink.finished && sink.closed)
})

test('sound helpers measure a sine wave', (t) => {
  const wave = sine(100, 1, 8000, 0.5)
  t.is(wave.length, 8000)
  t.true(Math.abs(peakOf(wave) - 0.5) < 1e-3)
  t.true(Math.abs(rms(wave) - 0.5 / Math.SQRT2) < 1e-3)
  t.is(peakOf(undefined), 0)
  t.is(rms([], 0, 0), 0)
})

test('a temporary folder goes when the test ends', (t) => {
  const ends: Array<() => void> = []
  const folder = temporaryFolder('tsk-helper-', {
    teardown(run) {
      ends.push(run)
    },
  })
  t.true(fs.statSync(folder).isDirectory())
  for (const end of ends) {
    end()
  }

  t.false(fs.existsSync(folder))
  const kept = temporaryFolder()
  t.true(fs.existsSync(kept))
  fs.rmSync(kept, { recursive: true })
})

const Sized = () => {
  const { columns, rows } = useWindowSize()
  const [typed, setTyped] = useState('')
  const [released, setReleased] = useState('')
  useInput((input, key) => {
    if (key.eventType === 'release') {
      setReleased(input)
    } else {
      setTyped((before) => before + input)
    }
  })
  return (
    <Text color="green">
      {columns}x{rows} typed {typed} up {released}
    </Text>
  )
}

test.serial(
  'renderSized draws at a set size, takes keys and resizes',
  async (t) => {
    const app = renderSized(<Sized />, 60, 20)
    t.true(await shows(app.frame, '60x20'))
    t.is(plain(app.lastFrame()), app.frame())
    await app.press('a', 'b')
    t.true(app.frame().includes('typed ab'))
    app.stdin.write(kittyKey('q', 'release'))
    t.true(await shows(app.frame, 'up q'))
    app.resize(100, 30)
    t.true(await shows(app.frame, '100x30'))
    t.deepEqual(app.lines(), [app.frame()])
    t.true(app.stdout.written > 1)
    app.unmount()
  }
)

test.serial('resize sizes ink-testing-library’s screen', async (t) => {
  const app = render(<Sized />)
  resize(app.stdout, 40, 10)
  t.true(await shows(app.lastFrame, '40x10'))
  resize(app.stdout, 50)
  t.true(await shows(app.lastFrame, '50x10'))
  t.is(plain('\u{1B}[32mgreen\u{1B}[39m'), 'green')
  app.unmount()
})
