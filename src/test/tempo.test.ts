import test from 'ava'
import { TapTempo } from '../tempo.js'

test('two taps set the tempo', (t) => {
  const tempo = new TapTempo()
  t.is(tempo.tap(1), undefined)
  t.is(tempo.tap(1.5), 120)
})

test('averages the last few taps', (t) => {
  const tempo = new TapTempo({ keep: 3 })
  tempo.tap(0)
  tempo.tap(1)
  tempo.tap(1.5)
  t.is(tempo.tap(2), 120)
  t.is(tempo.count, 3)
})

test('a long pause starts over', (t) => {
  const tempo = new TapTempo()
  tempo.tap(0)
  tempo.tap(0.5)
  t.is(tempo.tap(5), undefined)
  t.is(tempo.count, 1)
  t.is(tempo.tap(5.6), 100)
})

test('keeps within its range', (t) => {
  const tempo = new TapTempo({ min: 40, max: 240 })
  tempo.tap(0)
  t.is(tempo.tap(0.1), 240)
  tempo.reset()
  tempo.tap(10)
  t.is(tempo.tap(12.4), 40)
})
