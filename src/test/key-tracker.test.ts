import test from 'ava'
import {
  KeyTracker,
  type KeyTrackerOptions,
  type TrackerTimers,
} from '../key-tracker.js'

const setup = (options: Partial<KeyTrackerOptions> = {}) => {
  let time = 0
  const pending = new Map<number, { at: number; callback: () => void }>()
  let nextId = 1
  const timers: TrackerTimers = {
    set(callback, ms) {
      const id = nextId++
      pending.set(id, { at: time + ms, callback })
      return id
    },
    clear(handle) {
      pending.delete(handle as number)
    },
  }
  const events: string[] = []
  const tracker = new KeyTracker({
    onDown(key) {
      events.push(`down ${key}`)
    },
    onUp(key) {
      events.push(`up ${key}`)
    },
    now: () => time,
    timers,
    ...options,
  })
  const advance = (ms: number) => {
    const end = time + ms
    for (;;) {
      const due = [...pending]
        .filter(([, timer]) => timer.at <= end)
        .toSorted((a, b) => a[1].at - b[1].at)[0]
      if (!due) {
        break
      }

      time = due[1].at
      pending.delete(due[0])
      due[1].callback()
    }

    time = end
  }

  return { tracker, events, advance }
}

test('uses real key releases when the terminal reports them', (t) => {
  const { tracker, events } = setup()
  tracker.handle('a', 'press')
  tracker.handle('a', 'repeat')
  tracker.handle('a', 'repeat')
  tracker.handle('s', 'press')
  tracker.handle('a', 'release')
  tracker.handle('s', 'release')
  t.is(tracker.mode, 'native')
  t.deepEqual(events, ['down a', 'down s', 'up a', 'up s'])
})

test('a press for a key whose release was lost strikes it again', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', 'press')
  tracker.handle('a', 'release')
  tracker.handle('a', 'press')
  // The release never arrives, then the key is pressed again much later.
  advance(3000)
  tracker.handle('a', 'press')
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'up a', 'down a', 'up a', 'down a', 'up a'])
})

test('auto-repeat sent as presses keeps a key held', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('s', 'press')
  tracker.handle('s', 'release')
  tracker.handle('a', 'press')
  advance(400)
  for (let index = 0; index < 10; index++) {
    tracker.handle('a', 'press')
    advance(90)
  }

  tracker.handle('a', 'release')
  t.deepEqual(events, ['down s', 'up s', 'down a', 'up a'])
})

test('presses alone, with no releases yet, are treated as auto-repeat', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', 'press')
  advance(30)
  for (let index = 0; index < 10; index++) {
    tracker.handle('a', 'press')
    advance(30)
  }

  t.true(tracker.isHeld('a'))
  advance(300)
  t.false(tracker.isHeld('a'))
  t.deepEqual(events, ['down a', 'up a'])
})

test('a repeat for a key it missed counts as a press', (t) => {
  const { tracker, events } = setup()
  tracker.handle('a', 'repeat')
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'up a'])
})

test('estimates the release from auto-repeat in legacy terminals', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', undefined)
  t.is(tracker.mode, 'estimated')
  advance(500)
  // OS auto-repeat starts after the initial delay: one re-strike, then held.
  for (let index = 0; index < 10; index++) {
    tracker.handle('a', undefined)
    advance(33)
  }

  t.true(tracker.isHeld('a'))
  advance(200)
  t.false(tracker.isHeld('a'))
  t.deepEqual(events, ['down a', 'up a', 'down a', 'up a'])
})

test('macOS auto-repeat every 90 ms keeps a key held', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', undefined)
  advance(90)
  for (let index = 0; index < 10; index++) {
    tracker.handle('a', undefined)
    advance(90)
  }

  t.true(tracker.isHeld('a'))
  advance(300)
  t.deepEqual(events, ['down a', 'up a'])
})

test('learns the delay before auto-repeat, so later holds never re-strike', (t) => {
  const { tracker, events, advance } = setup()
  const hold = (key: string) => {
    tracker.handle(key, undefined)
    advance(375)
    for (let index = 0; index < 10; index++) {
      tracker.handle(key, undefined)
      advance(90)
    }

    advance(400)
  }

  hold('a')
  t.deepEqual(events, ['down a', 'up a', 'down a', 'up a'])
  events.length = 0
  hold('s')
  hold('a')
  t.deepEqual(events, ['down s', 'up s', 'down a', 'up a'])
})

test('learns a delay before auto-repeat longer than the first hold', (t) => {
  // KDE waits 600 ms before auto-repeat and plain X 660 ms, longer than a
  // key first counts as held.
  const { tracker, events, advance } = setup()
  const hold = (key: string) => {
    tracker.handle(key, undefined)
    advance(660)
    for (let index = 0; index < 20; index++) {
      tracker.handle(key, undefined)
      advance(40)
    }

    advance(1000)
  }

  hold('a')
  events.length = 0
  hold('s')
  hold('a')
  t.deepEqual(events, ['down s', 'up s', 'down a', 'up a'])
})

test('striking the same key twice still plays it twice', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', undefined)
  advance(200)
  tracker.handle('a', undefined)
  advance(1000)
  t.deepEqual(events, ['down a', 'up a', 'down a', 'up a'])
})

test('a quick tap releases on its own', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('d', undefined)
  advance(600)
  t.deepEqual(events, ['down d', 'up d'])
})

test('switches to real releases once the protocol turns on', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', undefined)
  tracker.handle('a', 'release')
  advance(1000)
  t.is(tracker.mode, 'native')
  t.deepEqual(events, ['down a', 'up a'])
})

test('a key held by an estimate is let go when the protocol turns on', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', undefined)
  tracker.handle('b', 'press')
  tracker.handle('b', 'release')
  advance(2000)
  t.is(tracker.mode, 'native')
  t.false(tracker.isHeld('a'))
  t.deepEqual(events, ['down a', 'down b', 'up a', 'up b'])
})

test('releaseAll lets go of every key', (t) => {
  const { tracker, events } = setup()
  tracker.handle('a', 'press')
  tracker.handle('s', 'press')
  tracker.releaseAll()
  t.deepEqual(events, ['down a', 'down s', 'up a', 'up s'])
})

test('without word that releases are on, the first held key is let go by the clock', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', 'press')
  advance(2000)
  t.is(tracker.mode, 'unknown')
  t.deepEqual(events, ['down a', 'up a'])
})

test('told that releases are on, the first held key stays down until its release', (t) => {
  const { tracker, events, advance } = setup({ reportsReleases: true })
  t.is(tracker.mode, 'native')
  tracker.handle('a', 'press')
  advance(2000)
  t.true(tracker.isHeld('a'))
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'up a'])
})

test('told that releases are on, auto-repeat sent as presses keeps the first key held', (t) => {
  const { tracker, events, advance } = setup({ reportsReleases: true })
  tracker.handle('a', 'press')
  advance(500)
  for (let index = 0; index < 10; index++) {
    tracker.handle('a', 'press')
    advance(30)
  }

  advance(500)
  t.true(tracker.isHeld('a'))
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'up a'])
})

test('told that releases are on, keys with no event type are still estimated', (t) => {
  const { tracker, events, advance } = setup({ reportsReleases: true })
  tracker.handle('a', undefined)
  advance(1000)
  t.deepEqual(events, ['down a', 'up a'])
})

test('noteReleaseReporting trusts presses from the first key', (t) => {
  const { tracker, events, advance } = setup()
  tracker.noteReleaseReporting()
  t.is(tracker.mode, 'native')
  tracker.handle('a', 'press')
  tracker.handle('s', 'press')
  advance(2000)
  tracker.handle('s', 'release')
  advance(1000)
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'down s', 'up s', 'up a'])
})

test('noteReleaseReporting keeps a key pressed before it held until its release', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', 'press')
  advance(100)
  tracker.noteReleaseReporting()
  advance(2000)
  t.true(tracker.isHeld('a'))
  tracker.handle('a', 'release')
  t.deepEqual(events, ['down a', 'up a'])
})

test('noteReleaseReporting lets go of a key held with no event type', (t) => {
  const { tracker, events, advance } = setup()
  tracker.handle('a', undefined)
  tracker.noteReleaseReporting()
  t.false(tracker.isHeld('a'))
  tracker.handle('b', 'press')
  advance(2000)
  tracker.handle('b', 'release')
  t.deepEqual(events, ['down a', 'up a', 'down b', 'up b'])
})
