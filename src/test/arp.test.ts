import test from 'ava'
import {
  ARP_RATES,
  Arpeggiator,
  arpPattern,
  arpRateBeats,
  DEFAULT_ARP,
  parseArpSettings,
} from '../arp.js'

const steps = (arp: Arpeggiator, count: number): number[][] =>
  Array.from({ length: count }, () => arp.next())

test('patterns run up, down and both ways without repeating the ends', (t) => {
  const keys = [64, 60, 67]
  t.deepEqual(arpPattern(keys, 'up', 1), [60, 64, 67])
  t.deepEqual(arpPattern(keys, 'down', 1), [67, 64, 60])
  t.deepEqual(arpPattern(keys, 'up-down', 1), [60, 64, 67, 64])
  t.deepEqual(arpPattern(keys, 'down-up', 1), [67, 64, 60, 64])
  t.deepEqual(arpPattern(keys, 'order', 1), [64, 60, 67])
  t.deepEqual(arpPattern([60, 64], 'up-down', 1), [60, 64])
  t.deepEqual(arpPattern([], 'up', 2), [])
})

test('patterns climb the octaves asked for', (t) => {
  t.deepEqual(arpPattern([60, 64], 'up', 2), [60, 64, 72, 76])
  t.deepEqual(arpPattern([60], 'down', 3), [84, 72, 60])
  t.deepEqual(arpPattern([60], 'up', 9), [60, 72, 84, 96])
})

test('steps through held keys and stops when they are let go', (t) => {
  const arp = new Arpeggiator(DEFAULT_ARP)
  t.deepEqual(arp.next(), [])
  arp.press(60)
  arp.press(64)
  t.deepEqual(steps(arp, 3), [[60], [64], [60]])
  arp.release(60)
  arp.release(64)
  t.false(arp.active)
  t.deepEqual(arp.next(), [])
})

test('a key added mid-run joins without restarting the pattern', (t) => {
  const arp = new Arpeggiator(DEFAULT_ARP)
  arp.press(60)
  arp.press(67)
  t.deepEqual(steps(arp, 1), [[60]])
  arp.press(64)
  t.deepEqual(steps(arp, 3), [[64], [67], [60]])
})

test('hold keeps playing after the keys are up, and a new press replaces it', (t) => {
  const arp = new Arpeggiator({ ...DEFAULT_ARP, hold: true })
  arp.press(60)
  arp.press(64)
  arp.release(60)
  arp.release(64)
  t.deepEqual(arp.notes, [60, 64])
  t.deepEqual(steps(arp, 2), [[60], [64]])
  arp.press(62)
  t.deepEqual(arp.notes, [62])
  // A key pressed while another is down adds to the held pattern.
  arp.press(65)
  t.deepEqual(arp.notes, [62, 65])
  arp.release(62)
  arp.release(65)
  arp.setHold(false)
  t.false(arp.active)
})

test('chord mode plays every note on each step', (t) => {
  const arp = new Arpeggiator({ ...DEFAULT_ARP, mode: 'chord', octaves: 2 })
  arp.press(60)
  arp.press(67)
  t.deepEqual(arp.next(), [60, 67, 72, 79])
})

test('random mode picks held notes, the same way for the same seed', (t) => {
  const run = () => {
    const arp = new Arpeggiator({ ...DEFAULT_ARP, mode: 'random' }, 7)
    arp.press(60)
    arp.press(64)
    arp.press(67)
    return steps(arp, 16).flat()
  }

  const first = run()
  t.deepEqual(first, run())
  t.true(first.every((note) => [60, 64, 67].includes(note)))
  t.true(new Set(first).size > 1)
})

test('rates are in beats', (t) => {
  t.is(arpRateBeats('1/4'), 1)
  t.is(arpRateBeats('1/16'), 0.25)
  t.is(arpRateBeats('1/8t'), 1 / 3)
  for (const rate of ARP_RATES) {
    t.true(arpRateBeats(rate) > 0)
  }
})

test('reads saved settings, keeping defaults for anything wrong', (t) => {
  t.deepEqual(parseArpSettings(undefined), DEFAULT_ARP)
  t.deepEqual(
    parseArpSettings({
      mode: 'down',
      rate: '1/8t',
      octaves: 7,
      gate: 2,
      hold: true,
    }),
    { mode: 'down', rate: '1/8t', octaves: 4, gate: 1, hold: true }
  )
  t.deepEqual(parseArpSettings({ mode: 'sideways', rate: 3 }), DEFAULT_ARP)
})
