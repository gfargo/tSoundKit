import test from 'ava'
import {
  dueForLink,
  heardOnLink,
  heardShift,
  nextBarAt,
  syncStatus,
  syncStatusChoices,
} from '../sync.js'

const link = { now: 100 }
const output = { now: () => 4, heardDelay: 0.07 }

test('a time on the output is heard later on the link', (t) => {
  t.is(heardShift(link, output), 96.07)
  t.is(heardOnLink(link, output, 5), 5 + 96.07)
  t.is(dueForLink(link, output, heardOnLink(link, output, 5)), 5)
})

test('a sound due for a grid bar is heard on it', (t) => {
  const grid = { tempo: 120, beatsPerBar: 4, anchor: 99 }
  const bar = nextBarAt(grid, link.now, 0.1)
  const due = dueForLink(link, output, bar)
  t.true(Math.abs(heardOnLink(link, output, due) - bar) < 1e-9)
  // The output's clock lags the link's by 96 s, and the sound is heard
  // 70 ms after its time.
  t.true(Math.abs(due - (bar - 96 - 0.07)) < 1e-9)
})

test('the shift is read fresh as the output clock moves', (t) => {
  let now = 4
  const moving = { now: () => now, heardDelay: 0.05 }
  const before = heardShift(link, moving)
  now = 4.02
  t.true(Math.abs(heardShift(link, moving) - (before - 0.02)) < 1e-9)
})

test('a leader names the other apps', (t) => {
  t.is(
    syncStatus({ role: 'leader', apps: ['tdrums', 'tpiano', 'tband'] }),
    'Sync: leading (tpiano, tband)'
  )
  t.is(
    syncStatus({ role: 'leader', apps: ['tdrums'] }),
    'Sync: leading, no other apps yet'
  )
})

test('a follower names the leader', (t) => {
  t.is(
    syncStatus({ role: 'follower', apps: ['tdrums', 'tpiano'] }),
    'Sync: following tdrums'
  )
  t.is(syncStatus({ role: 'follower', apps: [] }), 'Sync: following')
})

test('an app that cannot keep the tempo says so', (t) => {
  t.is(
    syncStatus(
      { role: 'leader', apps: ['tband', 'tpiano'] },
      { inTime: false }
    ),
    'Sync: out of time'
  )
  t.is(
    syncStatus(
      { role: 'follower', apps: ['tband'] },
      { inTime: false, room: 12 }
    ),
    'Sync: off'
  )
})

test('the longest wording that fits is picked', (t) => {
  const leading = {
    role: 'leader' as const,
    apps: ['tband', 'tdrums', 'tpiano'],
  }
  t.deepEqual(syncStatusChoices(leading), [
    'Sync: leading (tdrums, tpiano)',
    'Sync: leading',
    'Sync: lead',
  ])
  t.is(syncStatus(leading, { room: 40 }), 'Sync: leading (tdrums, tpiano)')
  t.is(syncStatus(leading, { room: 20 }), 'Sync: leading')
  t.is(syncStatus(leading, { room: 11 }), 'Sync: lead')
  t.is(syncStatus(leading, { room: 3 }), 'Sync: lead')
  const following = { role: 'follower' as const, apps: ['tpiano', 'tband'] }
  t.is(syncStatus(following, { room: 15 }), 'Sync: following')
  t.is(syncStatus(following, { room: 14 }), 'Sync: follow')
})

test('every wording starts the same way', (t) => {
  const all = [
    ...syncStatusChoices({ role: 'leader', apps: ['a', 'b'] }),
    ...syncStatusChoices({ role: 'leader', apps: ['a'] }),
    ...syncStatusChoices({ role: 'follower', apps: ['a', 'b'] }),
    ...syncStatusChoices({ role: 'follower', apps: [] }),
    ...syncStatusChoices({ role: 'leader', apps: [] }, { inTime: false }),
  ]
  for (const text of all) {
    t.true(text.startsWith('Sync: '), text)
  }
})
