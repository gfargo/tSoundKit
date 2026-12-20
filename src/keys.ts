import type { Key, KittyKeyboardOptions } from 'ink'
import type { KeyEventType } from './key-tracker.js'

export type KeyName =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'return'
  | 'escape'
  | 'tab'
  | 'backspace'
  | 'space'

/**
The Page Up and Page Down keys, which `normalizeKey` names only with
`pageKeys`, so a `switch` over `KeyName` that lists every name still
compiles.
*/
export type PageKeyName = 'pageUp' | 'pageDown'

/**
One key event, the same whether the terminal speaks the kitty keyboard
protocol or not. `normalizeKey` with `keepDelete` gives a
`KeyPress<KeyName | 'delete'>`, where the Delete key keeps its own name.
*/
export type KeyPress<Name extends string = KeyName> = {
  /**
  The key as it sits on a US keyboard, unshifted and lowercased: `z` for
  both `z` and `Z`, `1` for `!`, `/` for `?`. Where the terminal reports the
  text a key types (kitty terminals, see `KITTY_KEYBOARD`), that text decides,
  so `?` is `/` with Shift on any layout. Empty for named keys.
  */
  char: string
  name: Name | undefined
  shift: boolean
  ctrl: boolean
  meta: boolean
  /**
  Press, repeat or release; undefined when the terminal doesn't say.
  */
  type: KeyEventType | undefined
}

/**
The key each symbol is on with Shift, on a US keyboard: `?` is Shift+`/`.
*/
export const US_UNSHIFTED: Readonly<Record<string, string>> = {
  '!': '1',
  '@': '2',
  '#': '3',
  $: '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
  _: '-',
  '+': '=',
  '{': '[',
  '}': ']',
  '|': '\\',
  ':': ';',
  '"': "'",
  '<': ',',
  '>': '.',
  '?': '/',
  '~': '`',
}

const UNSHIFTED: Partial<Record<string, string>> = US_UNSHIFTED

/**
Whether the terminal sends the text each key types along with the key (the
kitty protocol's "report associated text"). `undefined` until a key shows it
one way or the other: a capital letter in a kitty event means yes, a
lowercase letter with Shift (and no Caps Lock) means no.
*/
let keyText: boolean | undefined

/**
Whether the terminal has been seen to send the text each key types: `true`,
`false`, or `undefined` before a key has shown it.
*/
export const reportsKeyText = (): boolean | undefined => keyText

/**
Say whether the terminal sends the text each key types, for an app that
knows, or `undefined` to learn it again from the keys (as tests do).
*/
export const setReportsKeyText = (reports: boolean | undefined): void => {
  keyText = reports
}

const hasCase = (character: string) =>
  character.toLowerCase() !== character.toUpperCase()

/**
A key without the kitty protocol: the character it typed. A capital letter
means Shift, as Caps Lock can't be told apart here, and a US shifted symbol
is its key with Shift.
*/
const fromLegacyText = (
  character: string,
  shift: boolean
): [char: string, shift: boolean] => {
  const base = UNSHIFTED[character]
  if (base !== undefined) {
    return [base, true]
  }

  const lower = character.toLowerCase()
  return lower === character ? [character, shift] : [lower, true]
}

/**
A kitty protocol key. The terminal says when Shift is down, so a letter's
case (Caps Lock) never means Shift. Where the terminal sends the text the
key typed, a symbol is read from that text, so `/` typed with Shift+7 on a
German keyboard is `/`, not Shift+7. Where it sends only the key, which is
the unshifted key of the user's layout, Shift and that key are read as on a
US keyboard. Releases carry no text.
*/
const fromKittyText = (
  character: string,
  key: Key
): [char: string, shift: boolean] => {
  const typed = key.eventType !== 'release' && !key.ctrl && !key.meta
  if (hasCase(character)) {
    const lower = character.toLowerCase()
    if (typed && lower !== character) {
      keyText = true
    } else if (typed && key.shift && !key.capsLock) {
      keyText = false
    }

    return [lower, key.shift]
  }

  const base = UNSHIFTED[character]
  // With the text, Shift was spent typing this character.
  return base === undefined
    ? [character, key.shift && !(typed && keyText === true)]
    : [base, true]
}

export type NormalizeKeyOptions = {
  /**
  Name the Delete key `delete` instead of reading it as Backspace, for an
  app that gives Delete its own action. Default false: both are
  `backspace`, as they always have been.
  */
  keepDelete?: boolean
  /**
  Name Page Up and Page Down `pageUp` and `pageDown`, as `helpOwnsKey` and
  `helpPageStep` read them. Default false: they have no name, as before.
  */
  pageKeys?: boolean
}

/**
Turn Ink's `useInput` arguments into a `KeyPress`. Backspace and Delete are
both `backspace`, unless `keepDelete` is set. Page Up and Page Down have no
name unless `pageKeys` is set.
*/
export function normalizeKey(
  input: string,
  key: Key,
  options?: NormalizeKeyOptions & { keepDelete?: false; pageKeys?: false }
): KeyPress
export function normalizeKey(
  input: string,
  key: Key,
  options: NormalizeKeyOptions & { pageKeys?: false }
): KeyPress<KeyName | 'delete'>
export function normalizeKey(
  input: string,
  key: Key,
  options: NormalizeKeyOptions & { pageKeys: true }
): KeyPress<KeyName | 'delete' | PageKeyName>
export function normalizeKey(
  input: string,
  key: Key,
  options: NormalizeKeyOptions = {}
): KeyPress<KeyName | 'delete' | PageKeyName> {
  const name = nameOfKey(input, key, options)
  let char = name === undefined ? input : ''
  let { shift } = key
  if (char.length === 1) {
    ;[char, shift] =
      key.eventType === undefined
        ? fromLegacyText(char, shift)
        : fromKittyText(char, key)
  } else if (char.length > 1) {
    // A paste or an unknown sequence: not a key we act on.
    char = ''
  }

  return {
    char,
    name,
    shift,
    ctrl: key.ctrl,
    meta: key.meta,
    type: key.eventType,
  }
}

/**
The name Ink's flags give a key, or undefined for one typed as text.
*/
function nameOfKey(
  input: string,
  key: Key,
  options: NormalizeKeyOptions
): KeyName | 'delete' | PageKeyName | undefined {
  let name: KeyName | 'delete' | PageKeyName | undefined
  if (key.upArrow) {
    name = 'up'
  } else if (key.downArrow) {
    name = 'down'
  } else if (key.leftArrow) {
    name = 'left'
  } else if (key.rightArrow) {
    name = 'right'
  } else if (options.pageKeys && key.pageUp) {
    name = 'pageUp'
  } else if (options.pageKeys && key.pageDown) {
    name = 'pageDown'
  } else if (key.return) {
    name = 'return'
  } else if (key.escape) {
    name = 'escape'
  } else if (key.tab) {
    name = 'tab'
  } else if (key.backspace) {
    name = 'backspace'
  } else if (key.delete) {
    // Ink reads Backspace (DEL, 0x7F) as backspace and the Delete key
    // (ESC [3~) as delete.
    name = options.keepDelete ? 'delete' : 'backspace'
  } else if (input === ' ') {
    name = 'space'
  }

  return name
}

/**
The kitty keyboard options for Ink's `render`, as every app uses them:
on where the terminal supports it, with key releases and the text each key
types. Letters report releases only when every key is sent as an escape
code. The text lets `normalizeKey` read `?`, `/` and other symbols right on
any keyboard layout, not only on a US one.
*/
export const KITTY_KEYBOARD: KittyKeyboardOptions = {
  mode: 'auto',
  flags: [
    'disambiguateEscapeCodes',
    'reportEventTypes',
    'reportAllKeysAsEscapeCodes',
    'reportAssociatedText',
  ],
}

const NAMED_KEYS = {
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
  tab: false,
  backspace: false,
  delete: false,
} as const

/**
One control character as Ink reports it when it comes on its own. Enter
from Ctrl+J (a line feed) counts as Enter.
*/
const controlKey = (character: string, plain: Key): [string, Key] => {
  switch (character) {
    case '\r':
    case '\n': {
      return ['', { ...plain, return: true }]
    }

    case '\t': {
      return ['', { ...plain, tab: true }]
    }

    case '\b':
    case '\u{7F}': {
      return ['', { ...plain, backspace: true }]
    }

    case '\u{0}': {
      // Ctrl+Space.
      return [' ', { ...plain, ctrl: true }]
    }

    default: {
      // Ctrl+A to Ctrl+Z as the letter with Ctrl, and the four after Esc as
      // the symbol with Ctrl, from Ctrl+\ to Ctrl+_.
      const code = character.codePointAt(0)!
      return [
        String.fromCodePoint(code + (code <= 26 ? 96 : 64)),
        { ...plain, ctrl: true },
      ]
    }
  }
}

/**
Split keys that reached the app in one read into one key each, as Ink would
have reported them one at a time.

Without the kitty keyboard protocol (tmux, screen, SSH and many terminals),
keys pressed together, or typed while a frame was drawing, can reach stdin
in a single read: "adg" for a chord, "a\r" for a key and Enter, "z " for a
key and Space. Ink hands such a read over as one string, which matches no
key. Each character here becomes its own key: Shift is set for a capital
letter, and Enter, Tab, Backspace and Ctrl keys get their flags.

A single key, a kitty protocol event, a Ctrl or Meta key, and a read with an
escape character in it (Ink's to parse) come back as they are.

```ts
useInput((input, key) => {
  for (const [each, eachKey] of splitKeys(input, key)) {
    handle(normalizeKey(each, eachKey))
  }
})
```
*/
export const splitKeys = (
  input: string,
  key: Key
): Array<[input: string, key: Key]> => {
  const characters = [...input]
  if (
    characters.length < 2 ||
    key.eventType !== undefined ||
    key.ctrl ||
    key.meta ||
    input.includes('\u{1B}')
  ) {
    return [[input, key]]
  }

  const plain: Key = { ...key, ...NAMED_KEYS, shift: false }
  return characters.map((character) =>
    character === '\u{7F}' || character < ' '
      ? controlKey(character, plain)
      : [character, { ...plain, shift: character !== character.toLowerCase() }]
  )
}
