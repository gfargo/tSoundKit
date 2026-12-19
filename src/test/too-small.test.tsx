import { stripVTControlCharacters } from 'node:util'
import test from 'ava'
import type { Key } from 'ink'
import { render } from 'ink-testing-library'
import React from 'react'
import { keyMap, resolveKeyMap } from '../keymap.js'
import { splitKeys } from '../keys.js'
import {
  isTooSmall,
  TOO_SMALL_KEYS,
  TooSmallScreen,
  tooSmallAllows,
  tooSmallKeys,
} from '../too-small.js'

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

const MINIMUM = { columns: 60, rows: 20 }

test('a window smaller either way is too small', (t) => {
  t.false(isTooSmall({ columns: 60, rows: 20 }, MINIMUM))
  t.true(isTooSmall({ columns: 59, rows: 40 }, MINIMUM))
  t.true(isTooSmall({ columns: 120, rows: 19 }, MINIMUM))
  // No size known: draw the app.
  t.false(isTooSmall({ columns: 0, rows: 0 }, MINIMUM))
})

test('the screen says what the app needs and how to quit', (t) => {
  const { lastFrame } = render(
    <TooSmallScreen
      app="tDrums"
      columns={44}
      rows={12}
      minimum={MINIMUM}
      keepsGoing="The beat keeps playing."
    />
  )
  t.is(
    stripVTControlCharacters(lastFrame() ?? '').replaceAll('\n', ' '),
    [
      'tDrums needs a bigger window',
      "It's 44×12; make it at least 60×20.",
      'The beat keeps playing. Esc silences, Ctrl+Z suspends, Ctrl+C quits.',
    ].join(' ')
  )
})

test('the screen says nothing keeps going unless told', (t) => {
  const { lastFrame } = render(
    <TooSmallScreen app="tBass" columns={30} rows={10} minimum={MINIMUM} />
  )
  const text = stripVTControlCharacters(lastFrame() ?? '').replaceAll('\n', ' ')
  t.true(text.endsWith(`make it at least 60×20. ${TOO_SMALL_KEYS}`))
  t.false(text.includes('keeps'))
})

test('only Ctrl+C, Ctrl+Z, Esc and releases act behind the screen', (t) => {
  t.true(tooSmallAllows('c', { ...plain, ctrl: true }))
  t.true(tooSmallAllows('z', { ...plain, ctrl: true }))
  t.true(tooSmallAllows('', { ...plain, escape: true }))
  t.true(tooSmallAllows('a', { ...plain, eventType: 'release' }))
  t.false(tooSmallAllows('a', plain))
  t.false(tooSmallAllows('c', plain))
  t.false(tooSmallAllows(' ', plain))
  t.false(tooSmallAllows('', { ...plain, return: true }))
  t.false(tooSmallAllows('', { ...plain, upArrow: true }))
  t.false(tooSmallAllows('a', { ...plain, eventType: 'press' }))
  t.false(tooSmallAllows('a', { ...plain, eventType: 'repeat' }))
  t.false(tooSmallAllows('x', { ...plain, ctrl: true }))
})

test('Ctrl+C in a run of keys still gets through', (t) => {
  // A legacy read with a note and Ctrl+C in it.
  const allowed = splitKeys('a\u{3}', plain).filter(([each, eachKey]) =>
    tooSmallAllows(each, eachKey)
  )
  t.deepEqual(
    allowed.map(([each]) => each),
    ['c']
  )
})

test('with a key map, the silence keys are where the user put them', (t) => {
  const { map } = resolveKeyMap(keyMap(), { silence: ['q', 'Esc'] })
  t.true(tooSmallAllows('q', plain, map))
  t.true(tooSmallAllows('', { ...plain, escape: true }, map))
  t.true(tooSmallAllows('c', { ...plain, ctrl: true }, map))
  t.true(tooSmallAllows('z', { ...plain, ctrl: true }, map))
  t.true(tooSmallAllows('a', { ...plain, eventType: 'release' }, map))
  t.false(tooSmallAllows(' ', plain, map))
  t.false(tooSmallAllows('w', plain, map))
  t.false(tooSmallAllows('q', plain))

  // Moved off Esc, Esc no longer silences behind the screen.
  const moved = resolveKeyMap(keyMap(), { silence: 'q' }).map
  t.true(tooSmallAllows('q', plain, moved))
  t.false(tooSmallAllows('', { ...plain, escape: true }, moved))

  // A map without silence still lets Ctrl+C and Ctrl+Z through.
  const none = keyMap({ silence: undefined })
  t.false(tooSmallAllows('', { ...plain, escape: true }, none))
  t.true(tooSmallAllows('c', { ...plain, ctrl: true }, none))
})

test('the screen names the bound silence keys', (t) => {
  const { map } = resolveKeyMap(keyMap(), { silence: ['q', 'Esc'] })
  t.is(tooSmallKeys(map), 'Q or Esc silences, Ctrl+Z suspends, Ctrl+C quits.')
  t.is(tooSmallKeys(keyMap()), TOO_SMALL_KEYS)
  t.is(tooSmallKeys(), 'Esc silences, Ctrl+Z suspends, Ctrl+C quits.')
  t.is(
    tooSmallKeys(keyMap({ silence: undefined })),
    'Ctrl+Z suspends, Ctrl+C quits.'
  )
  const { lastFrame } = render(
    <TooSmallScreen
      app="tFx"
      columns={30}
      rows={10}
      minimum={MINIMUM}
      keys={map}
    />
  )
  const text = stripVTControlCharacters(lastFrame() ?? '').replaceAll('\n', ' ')
  t.true(text.endsWith('Q or Esc silences, Ctrl+Z suspends, Ctrl+C quits.'))
})
