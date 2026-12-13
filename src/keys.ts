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
One key event, the same whether the terminal speaks the kitty keyboard
protocol or not.
*/
export type KeyPress = {
  /**
  The unshifted character on the key, lowercased: `z` for both `z` and `Z`,
  `1` for `!`. Empty for named keys.
  */
  char: string
  name: KeyName | undefined
  shift: boolean
  ctrl: boolean
  meta: boolean
  /**
  Press, repeat or release; undefined when the terminal doesn't say.
  */
  type: KeyEventType | undefined
}

// US layout: shifted symbol -> key.
const UNSHIFTED: Record<string, string> = {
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

/**
Turn Ink's `useInput` arguments into a `KeyPress`.
*/
export const normalizeKey = (input: string, key: Key): KeyPress => {
  let name: KeyName | undefined
  if (key.upArrow) {
    name = 'up'
  } else if (key.downArrow) {
    name = 'down'
  } else if (key.leftArrow) {
    name = 'left'
  } else if (key.rightArrow) {
    name = 'right'
  } else if (key.return) {
    name = 'return'
  } else if (key.escape) {
    name = 'escape'
  } else if (key.tab) {
    name = 'tab'
  } else if (key.backspace || key.delete) {
    name = 'backspace'
  } else if (input === ' ') {
    name = 'space'
  }

  let char = name === undefined ? input : ''
  let { shift } = key
  if (char.length === 1) {
    const base = UNSHIFTED[char]
    if (base !== undefined) {
      char = base
      shift = true
    } else if (char !== char.toLowerCase()) {
      char = char.toLowerCase()
      shift = true
    }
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
The kitty keyboard options for Ink's `render`, as all three apps use them:
on where the terminal supports it, with key releases. Letters report releases
only when every key is sent as an escape code.
*/
export const KITTY_KEYBOARD: KittyKeyboardOptions = {
  mode: 'auto',
  flags: [
    'disambiguateEscapeCodes',
    'reportEventTypes',
    'reportAllKeysAsEscapeCodes',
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
