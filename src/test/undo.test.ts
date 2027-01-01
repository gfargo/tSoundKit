import test from 'ava'
import {
  clampUndoBudget,
  clearedMessage,
  DEFAULT_UNDO_STEPS,
  MAX_UNDO_STEPS,
  undoBudgetProblem,
  undoBudgetReason,
  unclearedMessage,
  UndoHistory,
} from '../undo.js'

test('takes items back newest first', (t) => {
  const history = new UndoHistory<string>()
  history.add('a')
  history.add('b')
  history.add('c')
  t.is(history.size, 3)
  t.is(history.takeBack(), 'c')
  t.is(history.takeBack(), 'b')
  t.is(history.takeBack(), 'a')
  t.is(history.takeBack(), undefined)
})

test('keeps only the newest items within its budget', (t) => {
  const history = new UndoHistory<number>(2)
  for (const item of [1, 2, 3, 4]) {
    history.add(item)
  }

  t.is(history.size, 2)
  t.is(history.takeBack(), 4)
  t.is(history.takeBack(), 3)
  t.is(history.takeBack(), undefined)
})

test('a budget of 0 keeps nothing', (t) => {
  const history = new UndoHistory<number>(0)
  history.add(1)
  t.is(history.size, 0)
  t.is(history.takeBack(), undefined)
})

test('takes back only what matches, and leaves the rest', (t) => {
  const history = new UndoHistory<{ track: number; id: string }>()
  history.add({ track: 0, id: 'a' })
  history.add({ track: 1, id: 'b' })
  history.add({ track: 0, id: 'c' })
  history.add({ track: 1, id: 'd' })
  const onTrack = (track: number) => (item: { track: number }) =>
    item.track === track
  t.is(history.takeBack({ matches: onTrack(0) })?.id, 'c')
  t.is(history.takeBack({ matches: onTrack(0) })?.id, 'a')
  t.is(history.takeBack({ matches: onTrack(0) }), undefined)
  t.is(history.size, 2)
  t.is(history.takeBack()?.id, 'd')
})

test('drops items that are gone on the way to one that is not', (t) => {
  const history = new UndoHistory<number>()
  for (const item of [1, 2, 3]) {
    history.add(item)
  }

  t.is(history.takeBack({ isGone: (item) => item === 3 }), 2)
  t.is(history.size, 1)
})

test('forgets items that went another way', (t) => {
  const history = new UndoHistory<number>()
  for (const item of [1, 2, 3, 4]) {
    history.add(item)
  }

  t.deepEqual(
    history.forget((item) => item % 2 === 0),
    [2, 4]
  )
  t.is(history.takeBack(), 3)
  history.clear()
  t.is(history.takeBack(), undefined)
})

test('brings back what was taken back, last first', (t) => {
  const history = new UndoHistory<string>()
  for (const item of ['a', 'b', 'c']) {
    history.add(item)
  }

  t.is(history.takeBack(), 'c')
  t.is(history.takeBack(), 'b')
  t.is(history.redoSize, 2)
  t.is(history.bringBack(), 'b')
  t.is(history.bringBack(), 'c')
  t.is(history.bringBack(), undefined)
  t.is(history.size, 3)
  t.is(history.redoSize, 0)
  // What came back can be taken back again.
  t.is(history.takeBack(), 'c')
  t.is(history.bringBack(), 'c')
})

test('a new item ends what can be brought back', (t) => {
  const history = new UndoHistory<string>()
  history.add('a')
  history.add('b')
  t.is(history.takeBack(), 'b')
  history.add('c')
  t.is(history.redoSize, 0)
  t.is(history.bringBack(), undefined)
  t.is(history.takeBack(), 'c')
  t.is(history.takeBack(), 'a')
})

test('brings back only what matches, and drops what cannot come back', (t) => {
  const history = new UndoHistory<{ track: number; id: string }>()
  for (const [track, id] of [
    [0, 'a'],
    [1, 'b'],
    [0, 'c'],
  ] as const) {
    history.add({ track, id })
  }

  t.is(history.takeBack()?.id, 'c')
  t.is(history.takeBack()?.id, 'b')
  t.is(history.takeBack()?.id, 'a')
  const onTrack = (track: number) => (item: { track: number }) =>
    item.track === track
  // A was taken back last, but b is the last on track 1.
  t.is(history.bringBack({ matches: onTrack(1) })?.id, 'b')
  t.is(history.redoSize, 2)
  // The layer a was on went, so it can't come back, and c comes back.
  t.is(history.bringBack({ isGone: (item) => item.id === 'a' })?.id, 'c')
  t.is(history.redoSize, 0)
})

test('forget and clear reach what was taken back too', (t) => {
  const history = new UndoHistory<number>()
  for (const item of [1, 2, 3, 4]) {
    history.add(item)
  }

  history.takeBack()
  history.takeBack()
  history.forget((item) => item === 4)
  t.is(history.bringBack(), 3)
  t.is(history.bringBack(), undefined)
  history.takeBack()
  history.clear()
  t.is(history.size, 0)
  t.is(history.redoSize, 0)
})

test('a budget of 0 brings nothing back', (t) => {
  const history = new UndoHistory<number>(0)
  history.add(1)
  t.is(history.takeBack(), undefined)
  t.is(history.bringBack(), undefined)
})

test('budgets come into range', (t) => {
  t.is(new UndoHistory().budget, DEFAULT_UNDO_STEPS)
  t.is(DEFAULT_UNDO_STEPS, 50)
  t.is(clampUndoBudget(-3), 0)
  t.is(clampUndoBudget(2.7), 2)
  t.is(clampUndoBudget(5000), MAX_UNDO_STEPS)
  t.is(clampUndoBudget(NaN), DEFAULT_UNDO_STEPS)
})

test('says when an undo flag is out of range', (t) => {
  t.is(undoBudgetProblem(0), undefined)
  t.is(undoBudgetProblem(1000), undefined)
  t.is(undoBudgetProblem(1001), '--undo must be a whole number from 0 to 1000')
  t.is(
    undoBudgetProblem(1.5, 'undo-hits'),
    '--undo-hits must be a whole number from 0 to 1000'
  )
})

test('an undo budget reason worded to follow its name', (t) => {
  t.is(undoBudgetReason(0), undefined)
  t.is(undoBudgetReason(1000), undefined)
  t.is(undoBudgetReason(-1), 'must be a whole number from 0 to 1000')
  t.is(undoBudgetReason(2.5), 'must be a whole number from 0 to 1000')
})

test('a clear says which key brings it back, and which clears it again', (t) => {
  t.is(
    clearedMessage('the loop'),
    'Cleared the loop · Backspace brings it back'
  )
  t.is(
    clearedMessage('the song', { takeBack: 'U' }),
    'Cleared the song · U brings it back'
  )
  t.is(
    unclearedMessage('the loop'),
    'Brought back the loop · Ctrl+Y clears it again'
  )
})
