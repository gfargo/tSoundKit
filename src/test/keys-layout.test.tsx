import { setTimeout as delay } from 'node:timers/promises'
import test from 'ava'
import { Text, useInput } from 'ink'
import { render } from 'ink-testing-library'
import React from 'react'
import {
  KITTY_KEYBOARD,
  normalizeKey,
  reportsKeyText,
  setReportsKeyText,
  splitKeys,
} from '../keys.js'

/**
What a handler sees for each sequence the terminal sends, read by Ink as in
the apps: `char` or the key's name, with `+shift` where set.
*/
const pressesOf = async (sequences: string[]): Promise<string[]> => {
  const seen: string[] = []
  function Keys() {
    useInput((input, key) => {
      for (const [each, eachKey] of splitKeys(input, key)) {
        const press = normalizeKey(each, eachKey)
        seen.push(
          (press.name ?? press.char) +
            (press.shift ? '+shift' : '') +
            (press.type === 'release' ? ' up' : '')
        )
      }
    })
    return <Text>keys</Text>
  }

  const { stdin, unmount } = render(<Keys />)
  await delay(20)
  for (const sequence of sequences) {
    stdin.write(sequence)
    // eslint-disable-next-line no-await-in-loop
    await delay(5)
  }

  unmount()
  return seen
}

// The kitty protocol: CSI key ; modifiers [: event] ; text u. Modifiers are
// 1 plus the bits: Shift 1, Caps Lock 64.
const shiftWithText = (key: string, text: string) =>
  `\u{1B}[${key.codePointAt(0)};2;${text.codePointAt(0)}u`

test.serial.beforeEach(() => {
  setReportsKeyText(undefined)
})

test('the kitty options ask for the text each key types', (t) => {
  t.deepEqual(KITTY_KEYBOARD, {
    mode: 'auto',
    flags: [
      'disambiguateEscapeCodes',
      'reportEventTypes',
      'reportAllKeysAsEscapeCodes',
      'reportAssociatedText',
    ],
  })
})

test.serial('a German keyboard types ? and / with Shift', async (t) => {
  // Shift+A first shows the terminal sends text, as any capital does.
  const presses = await pressesOf([
    shiftWithText('a', 'A'),
    // Shift+ß types ?, Shift+7 types /.
    shiftWithText('ß', '?'),
    shiftWithText('7', '/'),
    // Shift+0 types =, Shift+1 types !.
    shiftWithText('0', '='),
    shiftWithText('1', '!'),
  ])
  t.deepEqual(presses, ['a+shift', '/+shift', '/', '=', '1+shift'])
  t.true(reportsKeyText())
})

test.serial('a French keyboard types ?, / and digits', async (t) => {
  const presses = await pressesOf([
    shiftWithText('a', 'A'),
    // Shift+, types ?, Shift+: types /, Shift+& types 1.
    shiftWithText(',', '?'),
    shiftWithText(':', '/'),
    shiftWithText('&', '1'),
    // Unshifted keys type their own symbol: ! and : on their own keys.
    '\u{1B}[33;1;33u',
    '\u{1B}[58;1;58u',
  ])
  t.deepEqual(presses, ['a+shift', '/+shift', '/', '1', '1+shift', ';+shift'])
})

test.serial('a US keyboard reads as before', async (t) => {
  const presses = await pressesOf([
    shiftWithText('/', '?'),
    shiftWithText('1', '!'),
    shiftWithText('a', 'A'),
    '\u{1B}[47u',
    '\u{1B}[49u',
  ])
  t.deepEqual(presses, ['/+shift', '1+shift', 'a+shift', '/', '1'])
})

test.serial(
  'without the text, Shift and the key read as on a US keyboard',
  async (t) => {
    // Shift+A with no text tells the terminal sends only keys.
    const presses = await pressesOf([
      '\u{1B}[97;2u',
      '\u{1B}[55;2u',
      '\u{1B}[47;2u',
    ])
    t.deepEqual(presses, ['a+shift', '7+shift', '/+shift'])
    t.false(reportsKeyText())
  }
)

test.serial('until a letter shows the text, Shift is kept', async (t) => {
  // A terminal that may or may not send text: Shift+7 keeps its Shift, so a
  // US Shift+7 is never misread.
  t.deepEqual(await pressesOf([shiftWithText('7', '/')]), ['/+shift'])
  t.is(reportsKeyText(), undefined)
})

test.serial('releases carry no text and keep their Shift', async (t) => {
  const presses = await pressesOf([
    shiftWithText('a', 'A'),
    '\u{1B}[47;2:3u',
    '\u{1B}[97;2:3u',
  ])
  t.deepEqual(presses, ['a+shift', '/+shift up', 'a+shift up'])
})

test.serial('Caps Lock is not Shift in kitty terminals', async (t) => {
  const presses = await pressesOf([
    // Caps Lock on: A types A, with no Shift.
    '\u{1B}[97;65;65u',
    // Caps Lock and Shift: a.
    '\u{1B}[97;66;97u',
    // Caps Lock, no text sent.
    '\u{1B}[97;65u',
  ])
  t.deepEqual(presses, ['a', 'a+shift', 'a'])
})

test('without the protocol a capital still means Shift', (t) => {
  // Caps Lock can't be told from Shift there.
  const press = normalizeKey('A', {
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
  })
  t.like(press, { char: 'a', shift: true })
})
