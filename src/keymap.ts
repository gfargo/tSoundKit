import type { Key } from 'ink'
import { normalizeKey, type KeyName, type KeyPress } from './keys.js'

/**
One key map for the actions tPiano, tDrums and tBand share, so a key does
the same thing in each and the help screens name it the same way. Each app
keeps its own keys for everything else, and can move a shared action to
another key where its own layout needs that key (tPiano's Space is the
sustain pedal, so its loop plays and stops on Tab).
*/

export type SharedAction =
  | 'record'
  | 'playStop'
  | 'takeBackNote'
  | 'takeBackLayer'
  | 'clear'
  | 'tempoDown'
  | 'tempoUp'
  | 'tapTempo'
  | 'click'
  | 'quantize'
  | 'exportMidi'
  | 'help'
  | 'silence'
  | 'suspend'
  | 'quit'

/**
One way to press a key. Leave `shift` out to match with or without it (the
tempo keys take Shift for bigger steps); `ctrl` and `meta` must match, so
`c` never matches Ctrl+C.
*/
export type KeyBinding = {
  char?: string
  name?: KeyName | 'delete'
  shift?: boolean
  ctrl?: boolean
  meta?: boolean
}

export type ActionKeys = {
  keys: readonly KeyBinding[]
  /**
  What the action does, for help screens, in sentence case.
  */
  label: string
}

export type KeyMap = Record<SharedAction, ActionKeys>

/**
The shared keys. Order is the order help screens list them in.
*/
export const SHARED_KEYS: KeyMap = {
  record: {
    keys: [{ name: 'return' }],
    label: 'Record, close the loop, overdub',
  },
  playStop: { keys: [{ name: 'space' }], label: 'Play / stop' },
  takeBackNote: {
    keys: [{ name: 'backspace', shift: false }],
    label: 'Take back the last note',
  },
  takeBackLayer: {
    keys: [
      { name: 'delete' },
      { name: 'backspace', shift: true },
      { name: 'backspace', meta: true },
    ],
    label: 'Take back the last layer',
  },
  clear: { keys: [{ char: '\\', shift: false }], label: 'Clear (press twice)' },
  tempoDown: { keys: [{ char: '-' }], label: 'Tempo down (Shift: by 5)' },
  tempoUp: { keys: [{ char: '=' }], label: 'Tempo up (Shift: by 5)' },
  tapTempo: { keys: [{ char: '0', shift: false }], label: 'Tap the tempo' },
  click: { keys: [{ char: '5', shift: false }], label: 'Click on / off' },
  quantize: {
    keys: [{ char: '8', shift: false }],
    label: 'Snap to a grid',
  },
  exportMidi: {
    keys: [{ char: '9', shift: false }],
    label: 'Save as a MIDI file',
  },
  help: { keys: [{ char: '/', shift: true }], label: 'Show or hide the help' },
  silence: { keys: [{ name: 'escape' }], label: 'Silence everything, or back' },
  suspend: {
    keys: [{ char: 'z', ctrl: true }],
    label: 'Suspend (fg brings it back)',
  },
  quit: { keys: [{ char: 'c', ctrl: true }], label: 'Quit' },
}

/**
The shared map with an app's changes: new keys or labels for some actions,
or `undefined` for an action the app doesn't have.
*/
export const keyMap = (
  changes: Partial<Record<SharedAction, Partial<ActionKeys> | undefined>> = {}
): Partial<KeyMap> => {
  const map: Partial<KeyMap> = {}
  for (const action of Object.keys(SHARED_KEYS) as SharedAction[]) {
    const change = changes[action]
    if (change === undefined && Object.hasOwn(changes, action)) {
      continue
    }

    map[action] = { ...SHARED_KEYS[action], ...change }
  }

  return map
}

type Pressed = {
  char: string
  name: KeyName | 'delete' | undefined
  shift: boolean
  ctrl: boolean
  meta: boolean
}

/**
Whether a press matches a binding.
*/
export const matchesBinding = (binding: KeyBinding, press: Pressed): boolean =>
  (binding.name === undefined
    ? press.name === undefined && binding.char === press.char
    : binding.name === press.name) &&
  (binding.shift === undefined || binding.shift === press.shift) &&
  (binding.ctrl ?? false) === press.ctrl &&
  (binding.meta ?? false) === press.meta

/**
The shared action a key press stands for in this map, if any. Takes Ink's
`useInput` arguments, where the Delete key and Backspace are told apart, or
a `KeyPress` the app has already made with `normalizeKey`. Make that press
with `keepDelete` for Delete to match a `delete` binding; without it,
Delete reads as Backspace. Key releases and repeats are the app's to filter.
*/
export function actionFor(
  map: Partial<KeyMap>,
  press: KeyPress<KeyName | 'delete'>
): SharedAction | undefined
export function actionFor(
  map: Partial<KeyMap>,
  input: string,
  key: Key
): SharedAction | undefined
export function actionFor(
  map: Partial<KeyMap>,
  inputOrPress: string | KeyPress<KeyName | 'delete'>,
  key?: Key
): SharedAction | undefined {
  const press: Pressed =
    typeof inputOrPress === 'string'
      ? // Ink sets ctrl with the letter itself for Ctrl+C and Ctrl+Z.
        normalizeKey(inputOrPress, key!, { keepDelete: true })
      : inputOrPress
  for (const [action, keys] of Object.entries(map) as Array<
    [SharedAction, ActionKeys]
  >) {
    if (keys.keys.some((binding) => matchesBinding(binding, press))) {
      return action
    }
  }

  return undefined
}

const NAMES: Record<KeyName | 'delete', string> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  return: 'Enter',
  escape: 'Esc',
  tab: 'Tab',
  backspace: 'Backspace',
  space: 'Space',
  delete: 'Delete',
}

const SHIFTED: Partial<Record<string, string>> = {
  '/': '?',
  '\\': '|',
  '1': '!',
  '8': '*',
}

/**
How help screens write a binding: `Enter`, `0`, `?`, `Shift+Backspace`,
`Ctrl+C`.
*/
export const formatBinding = (binding: KeyBinding): string => {
  let main =
    binding.name === undefined ? (binding.char ?? '') : NAMES[binding.name]
  let shift = binding.shift ?? false
  const shifted = binding.char === undefined ? undefined : SHIFTED[binding.char]
  if (shift && shifted !== undefined) {
    main = shifted
    shift = false
  } else if (binding.char !== undefined && /^[a-z]$/v.test(binding.char)) {
    main = binding.char.toUpperCase()
  }

  return [
    binding.ctrl ? 'Ctrl+' : '',
    binding.meta ? 'Alt+' : '',
    shift ? 'Shift+' : '',
    main,
  ].join('')
}

/**
Rows for a help screen, in the map's order: the keys, as one string joined
with `, `, and the label.
*/
export const helpRows = (
  map: Partial<KeyMap>
): Array<{ action: SharedAction; keys: string; label: string }> =>
  (Object.entries(map) as Array<[SharedAction, ActionKeys]>).map(
    ([action, { keys, label }]) => ({
      action,
      keys: keys.map((binding) => formatBinding(binding)).join(', '),
      label,
    })
  )

/**
Bindings that two actions in the map share, as `[first, second, key]`. An
app can also pass its own keys as extra actions, to check that none of them
lands on a shared key. Two bindings clash when one press could match both.
*/
export const keyClashes = (
  map: Partial<Record<string, ActionKeys>>
): Array<[string, string, string]> => {
  const entries = Object.entries(map).filter(
    (entry): entry is [string, ActionKeys] => entry[1] !== undefined
  )
  const overlap = (a: KeyBinding, b: KeyBinding): boolean =>
    a.name === b.name &&
    (a.name !== undefined || a.char === b.char) &&
    (a.shift === undefined || b.shift === undefined || a.shift === b.shift) &&
    (a.ctrl ?? false) === (b.ctrl ?? false) &&
    (a.meta ?? false) === (b.meta ?? false)
  const clashes: Array<[string, string, string]> = []
  for (const [index, [first, firstKeys]] of entries.entries()) {
    for (const [second, secondKeys] of entries.slice(index + 1)) {
      for (const a of firstKeys.keys) {
        const b = secondKeys.keys.find((binding) => overlap(a, binding))
        if (b !== undefined) {
          clashes.push([first, second, formatBinding(a)])
        }
      }
    }
  }

  return clashes
}
