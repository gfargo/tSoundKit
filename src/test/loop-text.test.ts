import test from 'ava'
import {
  capturedText,
  copyLoopNow,
  layersText,
  loopName,
  loopPlaceText,
  pickedLoopText,
} from '../loop-text.js'
import { BAR_TICKS, Looper } from '../looper.js'
import { FakeEngine } from './loop-helpers.js'

test('says what became of the loops', (t) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo: 60, loops: 3 })
  t.is(copyLoopNow(looper), 'There is no loop to copy')
  t.is(layersText(looper), '')
  looper.open({
    tempo: 60,
    quantize: 'off',
    click: false,
    loopTicks: 2 * BAR_TICKS,
    layers: [[{ midi: 60, tick: 0, length: 48, velocity: 80 }]],
  })
  t.is(layersText(looper), '1 layer')
  t.is(loopPlaceText(looper), undefined)
  t.is(copyLoopNow(looper, 0), 'This is loop 1 already')
  t.is(
    copyLoopNow(looper, 1),
    "Copied loop 1 to loop 2, and you're on the copy"
  )
  t.is(copyLoopNow(looper, 0), 'Loop 1 has notes: clear it first to copy there')
  t.is(pickedLoopText(looper, looper.pickLoop(2)), 'Loop 3 of 3 is empty')
  t.is(
    pickedLoopText(looper, looper.pickLoop(0)),
    'Loop 1 of 3: 2 bars, 1 note'
  )
  looper.play()
  engine.advance(1000)
  t.is(
    pickedLoopText(looper, looper.pickLoop(1)),
    'Loop 2 starts at the next bar'
  )
  t.is(loopName(looper), 'Loop 2')
  t.is(loopPlaceText(looper), 'loop 1/3 → 2')
  t.is(
    pickedLoopText(looper, looper.pickLoop(2)),
    'Loop 3 is empty: the loop stops at the next bar'
  )
  looper.stop()
  copyLoopNow(looper)
  looper.pickLoop(0)
  copyLoopNow(looper)
  t.is(copyLoopNow(looper), 'All 3 loops have notes: clear one to copy into')
})

test('says what a capture got', (t) => {
  t.is(
    capturedText({ result: 'loop', notes: 9, bars: 2, tempo: 104 }),
    'Captured 9 notes as a loop: 2 bars at 104 bpm'
  )
  t.is(
    capturedText({ result: 'layer', notes: 1 }),
    'Captured 1 note as a new layer'
  )
  for (const result of ['recording', 'stopped', 'nothing'] as const) {
    t.true(capturedText({ result }).length > 0)
  }
})
