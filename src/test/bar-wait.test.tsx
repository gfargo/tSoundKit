import { stripVTControlCharacters } from 'node:util'
import test from 'ava'
import { Text } from 'ink'
import { render } from 'ink-testing-library'
import React from 'react'
import { BarWaitText } from '../ink.js'
import { barWait, barWaitChoices, beatsUntil, nextBarAt } from '../sync.js'

// At 60 BPM a beat is a second, and a 4/4 bar is 4 seconds.
const grid = { tempo: 60, beatsPerBar: 4, anchor: 0 }

test('beats left until play starts, rounded up', (t) => {
  t.is(beatsUntil(4, 0, 60), 4)
  t.is(beatsUntil(4, 0.5, 60), 4)
  t.is(beatsUntil(4, 1, 60), 3)
  t.is(beatsUntil(4, 3.9, 60), 1)
  t.is(beatsUntil(4, 4, 60), 0)
  t.is(beatsUntil(4, 5, 60), 0)
  // 120 BPM: two beats a second.
  t.is(beatsUntil(4, 2.6, 120), 3)
})

test('a time a rounding error before the start counts as started', (t) => {
  t.is(beatsUntil(0.3, 0.1 + 0.2, 60), 0)
})

test('the wording counts down to the bar the follower waits for', (t) => {
  const now = 1.2
  const startsAt = nextBarAt(grid, now, 0.1)
  t.is(startsAt, 4)
  t.is(
    barWait({ startsAt, now, tempo: grid.tempo }),
    'starts on the next bar, in 3 beats'
  )
  t.is(
    barWait({ startsAt, now: 3.5, tempo: grid.tempo }),
    'starts on the next bar, in 1 beat'
  )
  t.is(barWait({ startsAt, now: 4, tempo: grid.tempo }), undefined)
})

test('the longest wording that fits is picked', (t) => {
  const wait = { startsAt: 4, now: 1, tempo: 60 }
  t.deepEqual(barWaitChoices(wait), [
    'starts on the next bar, in 3 beats',
    'starts on the next bar',
    'starts in 3 beats',
    'in 3 beats',
    'in 3',
  ])
  t.is(barWait({ ...wait, room: 34 }), 'starts on the next bar, in 3 beats')
  t.is(barWait({ ...wait, room: 33 }), 'starts on the next bar')
  t.is(barWait({ ...wait, room: 21 }), 'starts in 3 beats')
  t.is(barWait({ ...wait, room: 12 }), 'in 3 beats')
  t.is(barWait({ ...wait, room: 9 }), 'in 3')
  t.is(barWait({ ...wait, room: 2 }), 'in 3')
})

test('nothing to say once play has started', (t) => {
  t.deepEqual(barWaitChoices({ startsAt: 4, now: 4, tempo: 60 }), [])
})

const frame = (element: React.ReactElement): string => {
  const app = render(element)
  const text = stripVTControlCharacters(app.lastFrame() ?? '')
  app.unmount()
  return text
}

test('BarWaitText shows the wait, then what it wraps', (t) => {
  const playing = <Text>▶ playing</Text>
  t.is(
    frame(
      <BarWaitText startsAt={4} now={1} tempo={60}>
        {playing}
      </BarWaitText>
    ),
    'starts on the next bar, in 3 beats'
  )
  t.is(
    frame(
      <BarWaitText startsAt={4} now={1} tempo={60} room={12}>
        {playing}
      </BarWaitText>
    ),
    'in 3 beats'
  )
  t.is(
    frame(
      <BarWaitText startsAt={4} now={4} tempo={60}>
        {playing}
      </BarWaitText>
    ),
    '▶ playing'
  )
  t.is(
    frame(
      <BarWaitText startsAt={undefined} now={1} tempo={60}>
        {playing}
      </BarWaitText>
    ),
    '▶ playing'
  )
})
