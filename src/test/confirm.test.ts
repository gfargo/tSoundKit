import test from 'ava'
import { ConfirmTwice, type CancelReason } from '../confirm.js'

/**
A `ConfirmTwice` on a clock the test moves by hand.
*/
const setUp = (options: { windowMs?: number; repeatGapMs?: number } = {}) => {
  let now = 0
  let nextId = 0
  const timers = new Map<number, { at: number; callback: () => void }>()
  const cancels: Array<[string, CancelReason]> = []
  let actions = 0
  const confirm = new ConfirmTwice({
    ...options,
    now: () => now,
    setTimer(callback, ms) {
      const id = nextId++
      timers.set(id, { at: now + ms, callback })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer(timer) {
      timers.delete(timer as unknown as number)
    },
    onCancel({ message }, reason) {
      cancels.push([message, reason])
    },
  })
  const advance = (ms: number) => {
    const until = now + ms
    for (;;) {
      const due = [...timers]
        .filter(([, timer]) => timer.at <= until)
        .toSorted(([, a], [, b]) => a.at - b.at)[0]
      if (due === undefined) {
        break
      }

      timers.delete(due[0])
      now = due[1].at
      due[1].callback()
    }

    now = until
  }

  const clear = () => {
    actions++
  }

  return {
    confirm,
    advance,
    cancels,
    clear,
    get actions() {
      return actions
    },
    get timers() {
      return timers.size
    },
  }
}

const ASK = 'Press \\ again to clear the loop'

test('a second press of the same key confirms', (t) => {
  const run = setUp()
  t.is(run.confirm.ask('clear', ASK, run.clear, 'press'), 'asked')
  t.deepEqual(run.confirm.pending, { key: 'clear', message: ASK })
  run.advance(500)
  run.confirm.key('clear', 'release')
  t.is(run.confirm.ask('clear', ASK, run.clear, 'press'), 'confirmed')
  t.is(run.actions, 1)
  t.is(run.confirm.pending, undefined)
  t.is(run.timers, 0)
})

test('the question lapses after the window', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear, 'press')
  run.advance(3000)
  t.is(run.confirm.pending, undefined)
  t.deepEqual(run.cancels, [[ASK, 'timeout']])
  // The next press asks again rather than clearing.
  t.is(run.confirm.ask('clear', ASK, run.clear, 'press'), 'asked')
  t.is(run.actions, 0)
})

test('the window can be set', (t) => {
  const run = setUp({ windowMs: 1000 })
  run.confirm.ask('clear', ASK, run.clear, 'press')
  run.advance(999)
  t.not(run.confirm.pending, undefined)
  run.advance(1)
  t.is(run.confirm.pending, undefined)
})

test('any other key cancels, notes and arrows included', (t) => {
  for (const other of [undefined, 'copy1']) {
    const run = setUp()
    run.confirm.ask('clear', ASK, run.clear, 'press')
    run.confirm.key(other, 'press')
    t.is(run.confirm.pending, undefined)
    t.deepEqual(run.cancels, [[ASK, 'otherKey']])
    t.is(run.confirm.ask('clear', ASK, run.clear, 'press'), 'asked')
    t.is(run.actions, 0)
  }
})

test('releases and repeats of other keys do not cancel', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear, 'press')
  // The key pressed before the question, let go after it.
  run.confirm.key(undefined, 'release')
  run.confirm.key(undefined, 'repeat')
  t.is(run.confirm.ask('clear', ASK, run.clear, 'press'), 'confirmed')
})

test('asking about another key replaces the question', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear, 'press')
  t.is(
    run.confirm.ask('copy1', 'Press Shift+2 again', run.clear, 'press'),
    'asked'
  )
  t.deepEqual(run.cancels, [[ASK, 'otherKey']])
  t.is(run.confirm.pending?.key, 'copy1')
})

test('kitty repeats of a held key never confirm', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear, 'press')
  for (let index = 0; index < 20; index++) {
    run.advance(30)
    run.confirm.key('clear', 'repeat')
    t.is(run.confirm.ask('clear', ASK, run.clear, 'repeat'), 'ignored')
  }

  t.is(run.actions, 0)
  t.not(run.confirm.pending, undefined)
})

test('legacy auto-repeat of a held key never confirms', (t) => {
  const run = setUp()
  // No event types: the press, then the system's repeat delay, then
  // repeats every 30 ms.
  run.confirm.ask('clear', ASK, run.clear)
  run.advance(400)
  t.is(run.confirm.ask('clear', ASK, run.clear), 'waiting')
  for (let index = 0; index < 10; index++) {
    run.advance(30)
    t.is(run.confirm.ask('clear', ASK, run.clear), 'ignored')
  }

  run.advance(200)
  t.is(run.actions, 0)
})

test('legacy auto-repeat sooner than the gap is ignored', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear)
  run.advance(100)
  t.is(run.confirm.ask('clear', ASK, run.clear), 'ignored')
  run.advance(1000)
  t.is(run.actions, 0)
})

test('a legacy second press confirms once no repeat follows', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear)
  run.advance(300)
  t.is(run.confirm.ask('clear', ASK, run.clear), 'waiting')
  run.advance(149)
  t.is(run.actions, 0)
  run.advance(1)
  t.is(run.actions, 1)
  t.is(run.confirm.pending, undefined)
  t.deepEqual(run.cancels, [])
})

test('a legacy second press after a held first one confirms', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear)
  run.advance(400)
  run.confirm.ask('clear', ASK, run.clear)
  run.advance(30)
  run.confirm.ask('clear', ASK, run.clear)
  // Let go, then press again.
  run.advance(500)
  t.is(run.confirm.ask('clear', ASK, run.clear), 'waiting')
  run.advance(150)
  t.is(run.actions, 1)
})

test('another key while a legacy press waits cancels it', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear)
  run.advance(300)
  run.confirm.ask('clear', ASK, run.clear)
  run.advance(50)
  run.confirm.key('note')
  run.advance(500)
  t.is(run.actions, 0)
  t.deepEqual(run.cancels, [[ASK, 'otherKey']])
})

test('cancel and dispose stop the timers', (t) => {
  const run = setUp()
  run.confirm.ask('clear', ASK, run.clear, 'press')
  run.confirm.cancel()
  t.deepEqual(run.cancels, [[ASK, 'cancel']])
  t.is(run.timers, 0)
  run.confirm.ask('clear', ASK, run.clear, 'press')
  run.confirm.dispose()
  t.is(run.timers, 0)
  t.is(run.cancels.length, 1)
  // Cancelling with nothing asked does nothing.
  run.confirm.cancel()
  t.is(run.cancels.length, 1)
})

test('real timers expire the question', async (t) => {
  const cancels: CancelReason[] = []
  const confirm = new ConfirmTwice({
    windowMs: 20,
    onCancel(_pending, reason) {
      cancels.push(reason)
    },
  })
  confirm.ask('clear', ASK, () => {
    t.fail()
  })
  await new Promise((resolve) => {
    setTimeout(resolve, 50)
  })
  t.deepEqual(cancels, ['timeout'])
})
