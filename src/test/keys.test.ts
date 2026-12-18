import test from 'ava'
import type { Key } from 'ink'
import {
  KITTY_KEYBOARD,
  normalizeKey,
  splitKeys,
  type KeyPress,
} from '../keys.js'

const plain: Key = {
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
}

/**
Each key of a read as the key a handler sees, in short: `char`, or the key's
name, with `+shift` or `+ctrl` where set.
*/
const keys = (input: string, key: Key = plain) =>
  splitKeys(input, key).map(([each, eachKey]) => {
    const press = normalizeKey(each, eachKey)
    return [
      press.name ?? press.char,
      ...(press.shift ? ['+shift'] : []),
      ...(press.ctrl ? ['+ctrl'] : []),
    ].join('')
  })

test('one key stays as it is', (t) => {
  t.deepEqual(splitKeys('a', plain), [['a', plain]])
  const shifted = { ...plain, shift: true }
  t.deepEqual(splitKeys('A', shifted), [['A', shifted]])
  const enter = { ...plain, return: true }
  t.deepEqual(splitKeys('', enter), [['', enter]])
})

test('keys that arrived in one read become one key each', (t) => {
  t.deepEqual(keys('adg'), ['a', 'd', 'g'])
})

test('a capital in a run gets Shift, the others do not', (t) => {
  t.deepEqual(keys('aD;', { ...plain, shift: true }), ['a', 'd+shift', ';'])
  t.deepEqual(keys('a!'), ['a', '1+shift'])
})

test('a key and Enter, Space or Tab in one read are both kept', (t) => {
  // TPiano's a and Enter, tDrums's q and Enter, tBand's z and Space.
  t.deepEqual(keys('a\r'), ['a', 'return'])
  t.deepEqual(keys('q\r'), ['q', 'return'])
  t.deepEqual(keys('z '), ['z', 'space'])
  t.deepEqual(keys('\tx\n'), ['tab', 'x', 'return'])
})

test('Enter, Tab and Backspace come with their flags and no text', (t) => {
  const [enter, tab, backspace, rubout] = splitKeys('\r\t\b\u{7F}', plain)
  t.deepEqual(enter, ['', { ...plain, return: true }])
  t.deepEqual(tab, ['', { ...plain, tab: true }])
  t.deepEqual(backspace, ['', { ...plain, backspace: true }])
  t.deepEqual(rubout, ['', { ...plain, backspace: true }])
})

test('Ctrl keys in a read become the letter with Ctrl', (t) => {
  // TBand's song name line: Enter, Ctrl+U, a name and Enter.
  t.deepEqual(keys('\r\u{15}My\r'), [
    'return',
    'u+ctrl',
    'm+shift',
    'y',
    'return',
  ])
  t.deepEqual(keys('a\u{3}'), ['a', 'c+ctrl'])
  t.deepEqual(keys('a\u{0}'), ['a', 'space+ctrl'])
  t.deepEqual(splitKeys('a\u{1C}', plain)[1], ['\\', { ...plain, ctrl: true }])
})

test('the named-key flags of the read are not copied to each key', (t) => {
  // Ink never sets them for a read like this, but a caller might.
  t.deepEqual(keys('ab', { ...plain, return: true, tab: true }), ['a', 'b'])
})

test('escape sequences, Ctrl, Meta and kitty events are left alone', (t) => {
  t.deepEqual(splitKeys('a\u{1B}b', plain), [['a\u{1B}b', plain]])
  t.is(splitKeys('ab', { ...plain, ctrl: true }).length, 1)
  t.is(splitKeys('ab', { ...plain, meta: true }).length, 1)
  t.is(splitKeys('ab', { ...plain, eventType: 'press' }).length, 1)
})

test('characters outside the basic plane stay whole', (t) => {
  t.deepEqual(
    splitKeys('a😀', plain).map(([each]) => each),
    ['a', '😀']
  )
})

test('the kitty options turn on key releases where the terminal can', (t) => {
  t.like(KITTY_KEYBOARD, { mode: 'auto' })
  t.true(KITTY_KEYBOARD.flags?.includes('reportEventTypes'))
  t.true(KITTY_KEYBOARD.flags?.includes('reportAllKeysAsEscapeCodes'))
})

test('Delete reads as Backspace unless the app keeps it', (t) => {
  const backspace = { ...plain, backspace: true }
  const forwardDelete = { ...plain, delete: true }
  // What every app has seen so far, typed as before.
  const folded: KeyPress = normalizeKey('', forwardDelete)
  t.is(folded.name, 'backspace')
  t.is(normalizeKey('', backspace).name, 'backspace')
  t.is(normalizeKey('', forwardDelete, {}).name, 'backspace')
  t.is(normalizeKey('', forwardDelete, { keepDelete: false }).name, 'backspace')
  // Kept apart on request, with its modifiers.
  t.is(normalizeKey('', forwardDelete, { keepDelete: true }).name, 'delete')
  t.is(normalizeKey('', backspace, { keepDelete: true }).name, 'backspace')
  const shifted = normalizeKey(
    '',
    { ...forwardDelete, shift: true, eventType: 'press' },
    { keepDelete: true }
  )
  t.like(shifted, { name: 'delete', char: '', shift: true, type: 'press' })
})

test('a DEL byte in a run of keys is still Backspace with keepDelete', (t) => {
  const presses = splitKeys('a\u{7F}', plain).map(([each, eachKey]) =>
    normalizeKey(each, eachKey, { keepDelete: true })
  )
  t.deepEqual(
    presses.map((press) => press.name ?? press.char),
    ['a', 'backspace']
  )
})

test('named keys get their names and no character', (t) => {
  const named: Array<[Partial<Key>, string]> = [
    [{ upArrow: true }, 'up'],
    [{ downArrow: true }, 'down'],
    [{ leftArrow: true }, 'left'],
    [{ rightArrow: true }, 'right'],
    [{ return: true }, 'return'],
    [{ escape: true }, 'escape'],
    [{ tab: true }, 'tab'],
    [{ backspace: true }, 'backspace'],
  ]
  for (const [flags, name] of named) {
    t.like(normalizeKey('', { ...plain, ...flags }), { name, char: '' })
  }

  t.like(normalizeKey(' ', plain), { name: 'space', char: '' })
})

test('a shifted symbol reads as its key with Shift', (t) => {
  t.like(normalizeKey('!', plain), { char: '1', shift: true })
  t.like(normalizeKey('(', plain), { char: '9', shift: true })
  t.like(normalizeKey('+', plain), { char: '=', shift: true })
  t.like(normalizeKey('=', plain), { char: '=', shift: false })
})

test('a capital reads as the letter with Shift', (t) => {
  t.like(normalizeKey('Q', plain), { char: 'q', shift: true })
  t.like(normalizeKey('q', plain), { char: 'q', shift: false })
  t.like(normalizeKey('q', { ...plain, shift: true }), {
    char: 'q',
    shift: true,
  })
})

test('a paste is no key', (t) => {
  t.like(normalizeKey('hello', plain), { char: '', name: undefined })
})

test('Ctrl, Meta and the event type come through', (t) => {
  const press = normalizeKey('c', {
    ...plain,
    ctrl: true,
    meta: true,
    eventType: 'release',
  })
  t.deepEqual(press, {
    char: 'c',
    name: undefined,
    shift: false,
    ctrl: true,
    meta: true,
    type: 'release',
  })
  t.is(normalizeKey('c', plain).type, undefined)
})
