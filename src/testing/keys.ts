import type { Key } from 'ink'
import type { KeyName, KeyPress } from '../keys.js'
import { kittySequence } from '../shots.js'

/**
A key as Ink's `useInput` reports it: every flag off but the ones given.
Only Ink's type is used, so this loads nothing from Ink.

```ts
controls.handleInput('', inkKey({ pageDown: true }))
```
*/
export const inkKey = (flags: Partial<Key> = {}): Key => ({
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
  ...flags,
})

/**
A key as tSoundKit's `KeyPress` has it: `char` with every modifier off and
no event type (as a terminal without key events reports it), but for the
changes given.

```ts
machine.handleKey(keyPress('z', { shift: true }))
```
*/
export const keyPress = <Name extends string = KeyName>(
  char: string,
  change: Partial<KeyPress<Name>> = {}
): KeyPress<Name> => ({
  char,
  name: undefined,
  shift: false,
  ctrl: false,
  meta: false,
  type: undefined,
  ...change,
})

/**
A named key, such as `return` or `down`, as `keyPress` gives it.
*/
export const namedKey = <Name extends string = KeyName>(
  name: Name,
  change: Partial<KeyPress<Name>> = {}
): KeyPress<Name> => keyPress<Name>('', { name, ...change })

/**
Which key event to send: a press, an auto-repeat or a release.
*/
export type KittyEvent = 'press' | 'repeat' | 'release'

const KITTY_EVENTS = { press: 1, repeat: 2, release: 3 } as const

export type KittyKeyOptions = {
  shift?: boolean
  alt?: boolean
  ctrl?: boolean
}

/**
The bytes a terminal with the kitty keyboard protocol sends for a key: a
character such as `a`, or one of `Enter`, `Tab`, `Space`, `Backspace`,
`Escape`, `Delete`, `Up`, `Down`, `Left`, `Right`, `PageUp` and
`PageDown`. Write them to the app's stdin to press, repeat and let go of
keys as kitty, Ghostty or WezTerm would.

```ts
stdin.write(kittyKey('a')) // A down
stdin.write(kittyKey('a', 'release')) // A up
stdin.write(kittyKey('x', 'press', { shift: true })) // Shift+X
```
*/
export const kittyKey = (
  key: string,
  event: KittyEvent = 'press',
  { shift = false, alt = false, ctrl = false }: KittyKeyOptions = {}
): string => kittySequence({ name: key, shift, alt, ctrl }, KITTY_EVENTS[event])
