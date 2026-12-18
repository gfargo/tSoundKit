import type { Key } from 'ink'
import { normalizeKey, type KeyName, type KeyPress } from './keys.js'

/**
One key map for the actions tPiano, tDrums, tBand, tBass, tSampler, tSynth and
tFx share, so a key does the same thing in each and the help screens name it the
same way. Each app keeps its own keys for everything else, and can move a
shared action to another key where its own layout needs that key.
*/

export type SharedAction =
  | 'record'
  | 'playStop'
  | 'takeBackNote'
  | 'takeBackLayer'
  | 'bringBack'
  | 'clear'
  | 'tempoDown'
  | 'tempoUp'
  | 'tapTempo'
  | 'click'
  | 'quantize'
  | 'snapLoop'
  | 'exportMidi'
  | 'sampleSets'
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
  bringBack: {
    keys: [{ char: 'y', ctrl: true }],
    label: 'Bring back what was taken back',
  },
  clear: { keys: [{ char: '\\', shift: false }], label: 'Clear (press twice)' },
  tempoDown: { keys: [{ char: '-' }], label: 'Tempo down (Shift: by 5)' },
  tempoUp: { keys: [{ char: '=' }], label: 'Tempo up (Shift: by 5)' },
  tapTempo: { keys: [{ char: '0', shift: false }], label: 'Tap the tempo' },
  click: { keys: [{ char: '5', shift: false }], label: 'Click on / off' },
  quantize: {
    keys: [{ char: '8', shift: false }],
    label: 'Snap new notes to a grid',
  },
  snapLoop: {
    keys: [{ char: '8', shift: true }],
    label: 'Snap the loop to the grid',
  },
  exportMidi: {
    keys: [{ char: '9', shift: false }],
    label: 'Save as a MIDI file',
  },
  sampleSets: {
    keys: [{ char: '`', shift: false }],
    label: 'Pick a sample set',
  },
  help: {
    keys: [
      { char: '/', shift: true },
      { char: '/', shift: false },
    ],
    label: 'Show or hide the help',
  },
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
Whether one press could match both bindings.
*/
const overlap = (a: KeyBinding, b: KeyBinding): boolean =>
  a.name === b.name &&
  (a.name !== undefined || a.char === b.char) &&
  (a.shift === undefined || b.shift === undefined || a.shift === b.shift) &&
  (a.ctrl ?? false) === (b.ctrl ?? false) &&
  (a.meta ?? false) === (b.meta ?? false)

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

/**
The apps that share these keys.
*/
export type AppName =
  'tpiano' | 'tdrums' | 'tband' | 'tbass' | 'tsampler' | 'tsynth' | 'tfx'

export const APPS: readonly AppName[] = [
  'tpiano',
  'tdrums',
  'tband',
  'tbass',
  'tsampler',
  'tsynth',
  'tfx',
]

/**
One way an app's keys differ from `SHARED_KEYS`:

- `missing`: the app doesn't have a shared action.
- `keys`: the app has a shared action on other or extra keys, all of them
  listed in `keys`, in the app's order.
- `ownKey`: one of the app's own keys lands on a key `SHARED_KEYS` uses for
  a shared action.
- `otherApp`: one of the app's own keys lands on a key another app has
  moved or added a shared action to.
- `clash`: two of the app's actions share a key, as `keyClashes` finds.

Keys in `ownKey`, `otherApp` and `clash` are written as help screens write
them.
*/
export type KeyDifference =
  | { kind: 'missing'; action: SharedAction }
  | { kind: 'keys'; action: SharedAction; keys: KeyBinding[] }
  | { kind: 'ownKey'; own: string; key: string; action: SharedAction }
  | {
      kind: 'otherApp'
      own: string
      key: string
      app: AppName
      action: SharedAction
    }
  | { kind: 'clash'; first: string; second: string; key: string }

/**
A binding with only the fields that matter, so two that match the same
presses compare equal.
*/
const plainBinding = (binding: KeyBinding): KeyBinding => {
  const plain: KeyBinding = {}
  if (binding.name !== undefined) {
    plain.name = binding.name
  } else if (binding.char !== undefined) {
    plain.char = binding.char
  }

  if (binding.shift !== undefined) {
    plain.shift = binding.shift
  }

  if (binding.ctrl === true) {
    plain.ctrl = true
  }

  if (binding.meta === true) {
    plain.meta = true
  }

  return plain
}

const sameBindings = (
  a: readonly KeyBinding[],
  b: readonly KeyBinding[]
): boolean =>
  JSON.stringify(a.map((binding) => plainBinding(binding))) ===
  JSON.stringify(b.map((binding) => plainBinding(binding)))

const sharedActions = Object.keys(SHARED_KEYS) as SharedAction[]

/**
Whether a press of the binding could match any of the keys.
*/
const landsOn = (binding: KeyBinding, keys: readonly KeyBinding[]): boolean =>
  keys.some((other) => overlap(binding, other))

/**
Every way an app's keys differ from `SHARED_KEYS`, in a fixed order: shared
actions it lacks, shared actions on other keys, its own keys on shared
keys, its own keys on keys other apps gave shared actions, then clashes.
Pass the app's shared map, its own keys, and, to check across apps, the
other apps' shared maps.
*/
export const keyDifferences = (
  shared: Partial<KeyMap>,
  ownKeys: Record<string, ActionKeys> = {},
  otherApps: Partial<Record<AppName, Partial<KeyMap>>> = {}
): KeyDifference[] => {
  const missing = sharedActions
    .filter((action) => shared[action] === undefined)
    .map((action): KeyDifference => ({ kind: 'missing', action }))
  const moved = sharedActions.flatMap((action): KeyDifference[] => {
    const keys = shared[action]?.keys
    return keys === undefined || sameBindings(keys, SHARED_KEYS[action].keys)
      ? []
      : [
          {
            kind: 'keys',
            action,
            keys: keys.map((binding) => plainBinding(binding)),
          },
        ]
  })
  const ownBindings = Object.entries(ownKeys).flatMap(([name, { keys }]) =>
    keys.map((binding) => ({
      own: name,
      binding,
      key: formatBinding(binding),
    }))
  )
  const onShared = ownBindings.flatMap(({ own, binding, key }) =>
    sharedActions
      .filter((action) => landsOn(binding, SHARED_KEYS[action].keys))
      .map((action): KeyDifference => ({ kind: 'ownKey', own, key, action }))
  )
  const onOtherApps = ownBindings.flatMap(({ own, binding, key }) =>
    APPS.flatMap((app) =>
      sharedActions
        .filter(
          (action) =>
            landsOn(binding, otherApps[app]?.[action]?.keys ?? []) &&
            !landsOn(binding, SHARED_KEYS[action].keys)
        )
        .map((action): KeyDifference => ({
          kind: 'otherApp',
          own,
          key,
          app,
          action,
        }))
    )
  )
  const clashes = keyClashes({ ...shared, ...ownKeys }).map(
    ([first, second, key]): KeyDifference => ({
      kind: 'clash',
      first,
      second,
      key,
    })
  )
  return [...missing, ...moved, ...onShared, ...onOtherApps, ...clashes]
}

/**
A key difference in a sentence, for test failures and notes.
*/
export const describeKeyDifference = (difference: KeyDifference): string => {
  const sharedKeys = (action: SharedAction) =>
    SHARED_KEYS[action].keys.map((binding) => formatBinding(binding)).join(', ')
  switch (difference.kind) {
    case 'missing': {
      return `${difference.action} isn't here (shared: ${sharedKeys(difference.action)})`
    }

    case 'keys': {
      const keys = difference.keys.map((binding) => formatBinding(binding))
      return `${difference.action} is on ${keys.length === 0 ? 'no key' : keys.join(', ')} (shared: ${sharedKeys(difference.action)})`
    }

    case 'ownKey': {
      return `${difference.own} is on ${difference.key}, the shared key for ${difference.action}`
    }

    case 'otherApp': {
      return `${difference.own} is on ${difference.key}, which is ${difference.action} in ${difference.app}`
    }

    case 'clash': {
      return `${difference.first} and ${difference.second} share ${difference.key}`
    }
  }
}

/**
A difference an app keeps on purpose, and why.
*/
export type KnownKeyDifference = {
  difference: KeyDifference
  reason: string
}

const DRUMS_LETTERS =
  'tDrums keeps T, B, O and Shift+U beside the shared keys; letters play notes in the other apps'
const BAND_SLASH = 'Plain / picks the next scene; help is on ?'
const SAMPLER_NO_TEMPO = 'tSampler has no tempo, click, grid or MIDI'
const SAMPLER_ZOOM = 'tSampler has no tempo, so - and = zoom'
const NO_SET_PICKER = 'tSynth plays its own patches, not sample sets'
const BAND_SETS =
  "Sets show in each track's sound list, and ` opens the piano roll"
const SAMPLER_SETS = 'L opens a set to cut again; tSampler plays no set'
const FX_LOOKS = '1 to 7 pick looks, and tFx has no click'
const SAMPLER_SLICES =
  '1 to 9 and 0 play slices; tSampler has no tempo, click, grid or MIDI'

/**
The differences each app keeps on purpose. `unexpectedKeyDifferences`
checks an app's keys against this list.
*/
export const KNOWN_KEY_DIFFERENCES: Readonly<
  Record<AppName, readonly KnownKeyDifference[]>
> = {
  tpiano: (
    [
      ['notes', 'T', 'tapTempo'],
      ['notes', 'O', 'exportMidi'],
      ['accent', 'Shift+T', 'tapTempo'],
      ['accent', 'Shift+U', 'takeBackNote'],
      ['accent', 'Shift+O', 'exportMidi'],
    ] as const
  ).map(([own, key, action]): KnownKeyDifference => ({
    difference: { kind: 'otherApp', own, key, app: 'tdrums', action },
    reason: DRUMS_LETTERS,
  })),
  tdrums: [
    {
      difference: { kind: 'missing', action: 'takeBackLayer' },
      reason: 'tDrums has no layers to take back',
    },
    {
      difference: { kind: 'missing', action: 'quantize' },
      reason: 'Steps are always on the grid',
    },
    {
      difference: { kind: 'missing', action: 'snapLoop' },
      reason: 'Steps are always on the grid',
    },
    {
      difference: {
        kind: 'keys',
        action: 'takeBackNote',
        keys: [
          { name: 'backspace', shift: false },
          { char: 'u', shift: true },
        ],
      },
      reason: 'Shift+U took back the last hit before the shared keys',
    },
    {
      difference: {
        kind: 'keys',
        action: 'tapTempo',
        keys: [{ char: '0', shift: false }, { char: 't' }],
      },
      reason: 'T tapped the tempo before the shared 0',
    },
    {
      difference: { kind: 'keys', action: 'click', keys: [{ char: 'b' }] },
      reason: '1 to 8 pick patterns, so the click is on B',
    },
    {
      difference: {
        kind: 'keys',
        action: 'exportMidi',
        keys: [{ char: '9', shift: false }, { char: 'o' }],
      },
      reason: 'O exported before the shared 9',
    },
    {
      difference: {
        kind: 'ownKey',
        own: 'patterns',
        key: '5',
        action: 'click',
      },
      reason: '1 to 8 pick patterns, so the click is on B',
    },
    {
      difference: {
        kind: 'ownKey',
        own: 'patterns',
        key: '8',
        action: 'quantize',
      },
      reason: '1 to 8 pick patterns; tDrums has no snap to a grid',
    },
    {
      difference: {
        kind: 'ownKey',
        own: 'patterns',
        key: '8',
        action: 'snapLoop',
      },
      reason: '1 to 8 pick patterns; tDrums has no snap to a grid',
    },
  ],
  tband: [
    {
      difference: { kind: 'missing', action: 'sampleSets' },
      reason: BAND_SETS,
    },
    {
      difference: {
        kind: 'ownKey',
        own: 'roll',
        key: '`',
        action: 'sampleSets',
      },
      reason: BAND_SETS,
    },
    {
      difference: { kind: 'missing', action: 'exportMidi' },
      reason: '9 changes the scale; saving MIDI is on the Song screen',
    },
    {
      difference: {
        kind: 'ownKey',
        own: 'scale',
        key: '9',
        action: 'exportMidi',
      },
      reason: '9 changes the scale; saving MIDI is on the Song screen',
    },
    {
      difference: {
        kind: 'keys',
        action: 'help',
        keys: [{ char: '/', shift: true }],
      },
      reason: BAND_SLASH,
    },
    {
      difference: {
        kind: 'ownKey',
        own: 'nextScene',
        key: '/',
        action: 'help',
      },
      reason: BAND_SLASH,
    },
    ...(
      [
        ['play', 'B', 'click'],
        ['play', 'T', 'tapTempo'],
        ['play', 'U', 'takeBackNote'],
        ['screens', 'O', 'exportMidi'],
      ] as const
    ).map(([own, key, action]): KnownKeyDifference => ({
      difference: { kind: 'otherApp', own, key, app: 'tdrums', action },
      reason: DRUMS_LETTERS,
    })),
  ],
  tbass: [
    {
      difference: { kind: 'missing', action: 'takeBackLayer' },
      reason: 'tBass has no layers; Backspace takes back any change',
    },
    {
      difference: { kind: 'missing', action: 'quantize' },
      reason: 'Every note is on a step already',
    },
    {
      difference: { kind: 'missing', action: 'snapLoop' },
      reason: 'Every note is on a step already',
    },
    ...(
      [
        ['notes', 'B', 'click'],
        ['knobs', 'T', 'tapTempo'],
        ['knobs', 'U', 'takeBackNote'],
        ['knobs', 'O', 'exportMidi'],
      ] as const
    ).map(([own, key, action]): KnownKeyDifference => ({
      difference: { kind: 'otherApp', own, key, app: 'tdrums', action },
      reason: DRUMS_LETTERS,
    })),
  ],
  tsampler: [
    ...(
      [
        ['takeBackLayer', 'tSampler has no layers to take back'],
        ['tempoDown', SAMPLER_NO_TEMPO],
        ['tempoUp', SAMPLER_NO_TEMPO],
        ['tapTempo', SAMPLER_NO_TEMPO],
        ['click', SAMPLER_NO_TEMPO],
        ['quantize', SAMPLER_NO_TEMPO],
        ['snapLoop', SAMPLER_NO_TEMPO],
        ['exportMidi', 'tSampler saves slices on S, not MIDI'],
        ['sampleSets', SAMPLER_SETS],
      ] as const
    ).map(([action, reason]): KnownKeyDifference => ({
      difference: { kind: 'missing', action },
      reason,
    })),
    ...(
      [
        ['zoomOut', '-', 'tempoDown', SAMPLER_ZOOM],
        ['zoomIn', '=', 'tempoUp', SAMPLER_ZOOM],
        ['slices', '5', 'click', SAMPLER_SLICES],
        ['slices', '8', 'quantize', SAMPLER_SLICES],
        ['slices', '9', 'exportMidi', SAMPLER_SLICES],
        ['slices', '0', 'tapTempo', SAMPLER_SLICES],
      ] as const
    ).map(([own, key, action, reason]): KnownKeyDifference => ({
      difference: { kind: 'ownKey', own, key, action },
      reason,
    })),
    ...(
      [
        ['detect', 'T', 'tapTempo'],
        ['trimOut', 'O', 'exportMidi'],
      ] as const
    ).map(([own, key, action]): KnownKeyDifference => ({
      difference: { kind: 'otherApp', own, key, app: 'tdrums', action },
      reason:
        'tDrums keeps T and O beside the shared keys; here they cut and trim',
    })),
  ],
  tsynth: [
    {
      difference: { kind: 'missing', action: 'sampleSets' },
      reason: NO_SET_PICKER,
    },
    ...(
      [
        ['notes', 'T', 'tapTempo'],
        ['notes', 'U', 'takeBackNote'],
        ['notes', 'O', 'exportMidi'],
      ] as const
    ).map(([own, key, action]): KnownKeyDifference => ({
      difference: { kind: 'otherApp', own, key, app: 'tdrums', action },
      reason: DRUMS_LETTERS,
    })),
  ],
  tfx: [
    ...(
      [
        [
          'record',
          'tFx plays nothing of its own, so there is nothing to record',
        ],
        [
          'playStop',
          'tFx has no play or stop; the other apps play, and Space does nothing here',
        ],
        [
          'takeBackNote',
          'tFx records nothing, so there is nothing to take back',
        ],
        ['takeBackLayer', 'tFx has no layers to take back'],
        ['bringBack', 'tFx records nothing, so there is nothing to bring back'],
        ['clear', 'tFx has nothing to clear; R puts a look back'],
        ['click', 'tFx has no click; the other apps keep the beat'],
        ['quantize', 'tFx has no notes to snap to a grid'],
        ['snapLoop', 'tFx has no loop to snap'],
        ['exportMidi', 'tFx has no notes to save as MIDI'],
        ['sampleSets', 'tFx plays no sample sets; it only adds effects'],
      ] as const
    ).map(([action, reason]): KnownKeyDifference => ({
      difference: { kind: 'missing', action },
      reason,
    })),
    {
      difference: {
        kind: 'ownKey',
        own: 'looks',
        key: '5',
        action: 'click',
      },
      reason: FX_LOOKS,
    },
  ],
}

/**
An app's shared map as the known list has it: `SHARED_KEYS` with the app's
known `missing` and `keys` differences. Labels are the shared ones.
*/
export const knownKeyMap = (app: AppName): Partial<KeyMap> => {
  const changes: Partial<Record<SharedAction, ActionKeys | undefined>> = {}
  for (const { difference } of KNOWN_KEY_DIFFERENCES[app]) {
    if (difference.kind === 'missing') {
      changes[difference.action] = undefined
    } else if (difference.kind === 'keys') {
      changes[difference.action] = {
        ...SHARED_KEYS[difference.action],
        keys: difference.keys,
      }
    }
  }

  return keyMap(changes)
}

/**
A difference as text that doesn't depend on the order its fields were
written in.
*/
const differenceKey = (difference: KeyDifference): string =>
  JSON.stringify(difference, (_, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b))
        )
      : value
  )

export type UnexpectedKeyDifference = {
  /**
  `unexpected`: the app's keys differ in a way the known list doesn't have.
  `gone`: the known list has a difference the app's keys no longer show.
  */
  status: 'unexpected' | 'gone'
  difference: KeyDifference
}

/**
The differences between an app's keys and `SHARED_KEYS`, other apps
included, that `KNOWN_KEY_DIFFERENCES` doesn't list, then the listed ones
that no longer apply. An app's whole key test:

```ts
t.deepEqual(unexpectedKeyDifferences('tband', BAND_KEYS, APP_KEYS), [])
```
*/
export const unexpectedKeyDifferences = (
  app: AppName,
  shared: Partial<KeyMap>,
  own: Record<string, ActionKeys> = {}
): UnexpectedKeyDifference[] => {
  const otherApps: Partial<Record<AppName, Partial<KeyMap>>> = {}
  for (const other of APPS) {
    if (other !== app) {
      otherApps[other] = knownKeyMap(other)
    }
  }

  const found = keyDifferences(shared, own, otherApps)
  const known = KNOWN_KEY_DIFFERENCES[app].map(({ difference }) => difference)
  const foundKeys = new Set(
    found.map((difference) => differenceKey(difference))
  )
  const knownKeys = new Set(
    known.map((difference) => differenceKey(difference))
  )
  return [
    ...found
      .filter((difference) => !knownKeys.has(differenceKey(difference)))
      .map((difference) => ({ status: 'unexpected' as const, difference })),
    ...known
      .filter((difference) => !foundKeys.has(differenceKey(difference)))
      .map((difference) => ({ status: 'gone' as const, difference })),
  ]
}
