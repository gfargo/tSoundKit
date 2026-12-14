import test from 'ava'
import {
  clampUndoBudget,
  DEFAULT_UNDO_STEPS,
  MAX_UNDO_STEPS,
  undoBudgetProblem,
  undoBudgetReason,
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

  history.forget((item) => item % 2 === 0)
  t.is(history.takeBack(), 3)
  history.clear()
  t.is(history.takeBack(), undefined)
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
