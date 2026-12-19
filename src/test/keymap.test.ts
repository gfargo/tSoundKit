import test from 'ava'
import type { Key } from 'ink'
import {
  actionFor,
  formatBinding,
  matchesBinding,
  helpRows,
  keyClashes,
  keyMap,
  SHARED_KEYS,
} from '../keymap.js'
import { normalizeKey, splitKeys } from '../keys.js'

const key = (changes: Partial<Key> = {}): Key => ({
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
  ...changes,
})

const shared = keyMap()

test('the shared keys', (t) => {
  t.is(actionFor(shared, '', key({ return: true })), 'record')
  t.is(actionFor(shared, ' ', key()), 'playStop')
  t.is(actionFor(shared, '', key({ backspace: true })), 'takeBackNote')
  t.is(
    actionFor(shared, '', key({ backspace: true, shift: true })),
    'takeBackLayer'
  )
  t.is(
    actionFor(shared, '', key({ backspace: true, meta: true })),
    'takeBackLayer'
  )
  t.is(actionFor(shared, '', key({ delete: true })), 'takeBackLayer')
  t.is(actionFor(shared, '\\', key()), 'clear')
  t.is(actionFor(shared, '0', key()), 'tapTempo')
  t.is(actionFor(shared, '5', key()), 'click')
  t.is(actionFor(shared, '8', key()), 'quantize')
  t.is(actionFor(shared, '9', key()), 'exportMidi')
  t.is(actionFor(shared, '?', key()), 'help')
  t.is(actionFor(shared, '/', key()), 'help')
  t.is(actionFor(shared, '', key({ escape: true })), 'silence')
  t.is(actionFor(shared, 'c', key({ ctrl: true })), 'quit')
  t.is(actionFor(shared, 'z', key({ ctrl: true })), 'suspend')
  t.is(actionFor(shared, 'y', key({ ctrl: true })), 'bringBack')
})

test('Ctrl+Y brings back, and plain Y does not', (t) => {
  // Ctrl+Y read together with a note, as splitKeys hands it over.
  const [input, raw] = splitKeys('a\u{19}', key())[1]!
  t.is(actionFor(shared, input, raw), 'bringBack')
  // Plain Y plays a note in some apps, so it must not bring back.
  t.is(actionFor(shared, 'y', key()), undefined)
  t.is(actionFor(shared, 'Y', key({ shift: true })), undefined)
  // With Shift too, as the kitty protocol can report it.
  t.is(actionFor(shared, 'Y', key({ ctrl: true, shift: true })), 'bringBack')
  t.is(formatBinding(SHARED_KEYS.bringBack.keys[0]!), 'Ctrl+Y')
})

test('actionFor takes a key press the app already made', (t) => {
  const press = (input: string, changes: Partial<Key> = {}) =>
    normalizeKey(input, key(changes), { keepDelete: true })
  t.is(actionFor(shared, press('', { return: true })), 'record')
  t.is(actionFor(shared, press('', { backspace: true })), 'takeBackNote')
  t.is(actionFor(shared, press('', { delete: true })), 'takeBackLayer')
  t.is(
    actionFor(shared, press('', { backspace: true, shift: true })),
    'takeBackLayer'
  )
  t.is(actionFor(shared, press('?')), 'help')
  t.is(actionFor(shared, press('C')), undefined)
  t.is(actionFor(shared, press('c', { ctrl: true })), 'quit')
  // A press made without keepDelete reads Delete as Backspace, as before.
  const folded = normalizeKey('', key({ delete: true }))
  t.is(actionFor(shared, folded), 'takeBackNote')
  // Either way in, the same answer.
  for (const changes of [
    { delete: true },
    { backspace: true },
    { delete: true, shift: true },
    { tab: true },
    { escape: true },
  ]) {
    t.is(
      actionFor(shared, press('', changes)),
      actionFor(shared, '', key(changes))
    )
  }
})

test('tempo keys match with and without Shift', (t) => {
  t.is(actionFor(shared, '-', key()), 'tempoDown')
  t.is(actionFor(shared, '_', key()), 'tempoDown')
  t.is(actionFor(shared, '=', key()), 'tempoUp')
  t.is(actionFor(shared, '+', key()), 'tempoUp')
})

test('? and plain / both show the help', (t) => {
  t.is(actionFor(shared, '?', key({ shift: true })), 'help')
  t.is(actionFor(shared, '/', key({ shift: false })), 'help')
  // An app that uses / for something else keeps the help on ? alone.
  const band = keyMap({ help: { keys: [{ char: '/', shift: true }] } })
  t.is(actionFor(band, '?', key()), 'help')
  t.is(actionFor(band, '/', key()), undefined)
  t.is(helpRows(band).find((row) => row.action === 'help')?.keys, '?')
})

test('other keys are not shared actions', (t) => {
  t.is(actionFor(shared, 'c', key()), undefined)
  t.is(actionFor(shared, '|', key()), undefined)
  t.is(actionFor(shared, ')', key()), undefined)
  t.is(actionFor(shared, 'a', key()), undefined)
})

test('an app can move or drop an action', (t) => {
  const app = keyMap({
    playStop: { keys: [{ name: 'tab' }] },
    quantize: { label: 'Snap new notes to a grid' },
    clear: undefined,
  })
  t.is(actionFor(app, ' ', key()), undefined)
  t.is(actionFor(app, '', key({ tab: true })), 'playStop')
  t.is(actionFor(app, '\\', key()), undefined)
  t.is(app.quantize?.label, 'Snap new notes to a grid')
  t.deepEqual(app.quantize?.keys, SHARED_KEYS.quantize.keys)
})

test('help rows name the keys', (t) => {
  const rows = helpRows(shared)
  t.deepEqual(rows[0], {
    action: 'record',
    keys: 'Enter',
    label: 'Record, close the loop, overdub',
  })
  t.is(
    rows.find((row) => row.action === 'takeBackLayer')?.keys,
    'Delete, Shift+Backspace, Alt+Backspace'
  )
  t.is(rows.find((row) => row.action === 'help')?.keys, '?, /')
  t.is(formatBinding({ char: 'c', ctrl: true }), 'Ctrl+C')
  t.is(formatBinding({ char: 'l', shift: true }), 'Shift+L')
})

test('the shared keys do not clash, and an app can check its own', (t) => {
  t.deepEqual(keyClashes(shared), [])
  t.deepEqual(
    keyClashes({
      ...shared,
      patterns: { keys: [{ char: '5' }, { char: '6' }], label: 'Pattern' },
    }),
    [['click', 'patterns', '5']]
  )
})

test('Alt+key does what the key does, unless Alt+key is bound itself', (t) => {
  const map = keyMap()
  const press = (char: string, changes: Partial<Key> = {}) =>
    actionFor(map, char, key(changes))
  t.is(press(' ', { meta: true }), 'playStop')
  t.is(press('0', { meta: true }), 'tapTempo')
  t.is(press('', { return: true, meta: true }), 'record')
  t.is(press('c', { ctrl: true, meta: true }), 'quit')
  // Alt+Backspace is a binding of its own: take back a layer, not a note.
  t.is(press('', { backspace: true, meta: true }), 'takeBackLayer')
  // Without that binding, it falls back to Backspace.
  const drums = keyMap({ takeBackLayer: undefined })
  t.is(
    actionFor(drums, '', key({ backspace: true, meta: true })),
    'takeBackNote'
  )
  // A press the app made itself falls back the same way.
  t.is(
    actionFor(map, {
      char: '\\',
      name: undefined,
      shift: false,
      ctrl: false,
      meta: true,
      type: undefined,
    }),
    'clear'
  )
  // The matcher for one binding stays exact.
  t.false(
    matchesBinding(
      { char: '0', shift: false },
      { char: '0', name: undefined, shift: false, ctrl: false, meta: true }
    )
  )
  t.is(press('q', { meta: true }), undefined)
})
