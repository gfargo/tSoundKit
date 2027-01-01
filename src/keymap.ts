import type { Key } from 'ink'
import {
  normalizeKey,
  US_UNSHIFTED,
  type KeyName,
  type KeyPress,
  type PageKeyName,
} from './keys.js'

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
  name?: KeyName | 'delete' | PageKeyName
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
  silence: {
    keys: [{ name: 'escape' }],
    label: 'Silence everything, or close help',
  },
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
  name: KeyName | 'delete' | PageKeyName | undefined
  shift: boolean
  ctrl: boolean
  meta: boolean
}

/**
Whether a press matches a binding, exactly: Alt+key doesn't match a binding
without Alt. `actionFor` lets Alt+key fall back to the key alone.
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

Alt+key matches an Alt binding first, such as Alt+Backspace for taking
back a layer. With none, it does what the key does without Alt: some Mac
terminals send Alt with every key while Option is set to act as Meta, and
the key should still work there. An app with its own Alt+key looks for it
before asking here.
*/
export function actionFor(
  map: Partial<KeyMap>,
  press: KeyPress<KeyName | 'delete' | PageKeyName>
): SharedAction | undefined
export function actionFor(
  map: Partial<KeyMap>,
  input: string,
  key: Key
): SharedAction | undefined
export function actionFor(
  map: Partial<KeyMap>,
  inputOrPress: string | KeyPress<KeyName | 'delete' | PageKeyName>,
  key?: Key
): SharedAction | undefined {
  const press: Pressed =
    typeof inputOrPress === 'string'
      ? // Ink sets ctrl with the letter itself for Ctrl+C and Ctrl+Z.
        normalizeKey(inputOrPress, key!, { keepDelete: true })
      : inputOrPress
  return (
    exactActionFor(map, press) ??
    (press.meta ? exactActionFor(map, { ...press, meta: false }) : undefined)
  )
}

const exactActionFor = (
  map: Partial<KeyMap>,
  press: Pressed
): SharedAction | undefined => {
  for (const [action, keys] of Object.entries(map) as Array<
    [SharedAction, ActionKeys]
  >) {
    if (keys.keys.some((binding) => matchesBinding(binding, press))) {
      return action
    }
  }

  return undefined
}

const NAMES: Record<KeyName | 'delete' | PageKeyName, string> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  return: 'Enter',
  escape: 'Esc',
  tab: 'Tab',
  backspace: 'Backspace',
  space: 'Space',
  pageUp: 'PgUp',
  pageDown: 'PgDn',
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

const DRUMS_CLICK =
  'tDrums keeps the click on B beside the shared keys; letters play notes in the other apps'
const SAMPLER_NO_TEMPO = 'tSampler has no tempo, click, grid or MIDI'
const SAMPLER_ZOOM = 'tSampler has no tempo, so - and = zoom'
const NO_SET_PICKER = 'tSynth plays its own patches, not sample sets'
const SAMPLER_SLICES =
  '1 to 9 and 0 play slices; tSampler has no tempo, click, grid or MIDI'
const FX_LOOKS = '1 to 7 pick looks, and tFx has no click'

/**
The differences each app keeps on purpose. `unexpectedKeyDifferences`
checks an app's keys against this list.
*/
export const KNOWN_KEY_DIFFERENCES: Readonly<
  Record<AppName, readonly KnownKeyDifference[]>
> = {
  tpiano: [],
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
      difference: { kind: 'keys', action: 'click', keys: [{ char: 'b' }] },
      reason: '1 to 8 pick patterns, so the click is on B',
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
  // TBand has every shared key where the others have it. Its own keys that
  // were on some of them are on the same key with Shift: ( changes the
  // scale, ~ places the piano roll and " picks the next scene.
  tband: [
    {
      difference: {
        kind: 'otherApp',
        own: 'play',
        key: 'B',
        app: 'tdrums',
        action: 'click',
      },
      reason: DRUMS_CLICK,
    },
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
    {
      difference: {
        kind: 'otherApp',
        own: 'notes',
        key: 'B',
        app: 'tdrums',
        action: 'click',
      },
      reason: DRUMS_CLICK,
    },
    {
      difference: {
        kind: 'ownKey',
        own: 'double',
        key: '8',
        action: 'quantize',
      },
      reason: 'With no grid to pick, 8 doubles the pattern',
    },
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
  ],
  tsynth: [
    {
      difference: { kind: 'missing', action: 'sampleSets' },
      reason: NO_SET_PICKER,
    },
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

/**
The `keys` setting: shared action names (as in `SHARED_KEYS`) to a key, or a
list of keys, written as help screens write them:
`{"record": "Ctrl+R", "playStop": ["Space", "p"]}`.
*/
export type KeysSetting = Readonly<Record<string, string | readonly string[]>>

/**
The actions the `keys` setting can't move: Ctrl+C and Ctrl+Z are what the
terminal and the shell expect, in every app.
*/
export const FIXED_ACTIONS: ReadonlySet<SharedAction> = new Set([
  'quit',
  'suspend',
])

/**
The actions that do more with Shift on whatever key they are on: the tempo
keys step by 1, and by 5 with Shift. A key the `keys` setting gives one of
them matches with or without Shift, and the app reads the step from the
press's Shift. The setting can't give them a key that needs Shift, such as
`Shift+]` or `+`, as Shift is the step by 5 there: that key would only ever
step by 5. On any other action, a key without `Shift+` matches only without
it.
*/
export const SHIFT_EITHER: ReadonlySet<SharedAction> = new Set([
  'tempoDown',
  'tempoUp',
])

const NAMED_KEYS: Readonly<Record<string, KeyName | 'delete'>> = {
  enter: 'return',
  return: 'return',
  esc: 'escape',
  escape: 'escape',
  tab: 'tab',
  backspace: 'backspace',
  space: 'space',
  delete: 'delete',
  del: 'delete',
  up: 'up',
  '↑': 'up',
  down: 'down',
  '↓': 'down',
  left: 'left',
  '←': 'left',
  right: 'right',
  '→': 'right',
}

/**
Keys the apps can't tell apart, or keep for something else, and why.
*/
const UNBINDABLE_NAMES: ReadonlyArray<[RegExp, string]> = [
  [
    /^(?:f\d{1,2}|home|end|insert|ins)$/v,
    "the apps can't tell function keys, Home, End or Insert apart",
  ],
  [/^(?:pgup|pgdn|pageup|pagedown)$/v, 'PgUp and PgDn turn the help pages'],
]

const MODIFIER = /^(?<modifier>ctrl|control|alt|meta|option|shift)\+(?=.)/iv

export type ParsedKey =
  | { binding: KeyBinding; problem?: undefined }
  | { binding?: undefined; problem: string }

/**
Read a key as help screens write it, for the `keys` setting: `Enter`,
`Space`, `Esc`, `Tab`, `Backspace`, `Delete`, the arrows (`Up` or `↑`), a
letter, digit or symbol (`r`, `5`, `?`, `\`), with `Ctrl+`, `Alt+` and
`Shift+` in front. Names and letters are read in any case, so `R` and `r`
are both the R key; `Shift+R` needs Shift. A symbol typed with Shift on a
US keyboard, such as `?` or `*`, is its key with Shift. Without `Shift+`,
`shift` is false, or left out when `shiftEither` is set, so the key matches
with or without Shift.
*/
export const parseKey = (
  text: string,
  { shiftEither = false }: { shiftEither?: boolean } = {}
): ParsedKey => {
  let rest = text.trim()
  if (rest === '') {
    return { problem: 'is empty' }
  }

  const binding: KeyBinding = {}
  let shift: boolean | undefined
  for (
    let match = MODIFIER.exec(rest);
    match !== null;
    match = MODIFIER.exec(rest)
  ) {
    const modifier = match.groups!['modifier']!.toLowerCase()
    if (modifier === 'shift') {
      shift = true
    } else if (modifier === 'ctrl' || modifier === 'control') {
      binding.ctrl = true
    } else {
      binding.meta = true
    }

    rest = rest.slice(match[0].length)
  }

  const lower = rest.toLowerCase()
  const name = Object.hasOwn(NAMED_KEYS, lower) ? NAMED_KEYS[lower] : undefined
  if (name !== undefined) {
    binding.name = name
  } else if (rest !== ' ' && [...rest].length === 1) {
    const base = Object.hasOwn(US_UNSHIFTED, rest)
      ? US_UNSHIFTED[rest]
      : undefined
    if (base === undefined) {
      binding.char = lower
    } else {
      binding.char = base
      shift = true
    }
  } else {
    const unbindable = UNBINDABLE_NAMES.find(([pattern]) => pattern.test(lower))
    return {
      problem:
        unbindable === undefined
          ? `has ${JSON.stringify(text)}, which isn't a key`
          : `can't use ${rest}: ${unbindable[1]}`,
    }
  }

  if (shift !== undefined || !shiftEither) {
    binding.shift = shift ?? false
  }

  return { binding }
}

/**
Whether a binding is Ctrl+C or Ctrl+Z, which always quit and suspend.
*/
const fixedKey = (binding: KeyBinding): SharedAction | undefined => {
  for (const action of FIXED_ACTIONS) {
    if (
      SHARED_KEYS[action].keys.some((fixed) =>
        overlap({ ...binding, meta: false, shift: undefined }, fixed)
      )
    ) {
      return action
    }
  }

  return undefined
}

export type ResolveKeysOptions = {
  /**
  The app's own keys, as for `keyClashes`: its note or play keys and the
  rest, in the keyboard layout it is using, so a key the layout moved is
  checked where it is now. Default none.
  */
  own?: Readonly<Record<string, ActionKeys>>
  /**
  The app's name, for problems: "tDrums has no quantize".
  */
  app?: string
  /**
  Where the setting came from, for problems, such as the settings file.
  */
  source?: string
}

export type ResolvedKeys = {
  /**
  The map with every binding that could be used, and the app's own keys for
  the rest. The map passed in is left as it was.
  */
  map: Partial<KeyMap>
  /**
  What was wrong, one line each, in the words `loadSettings` uses. Each
  action named here stays on its keys in the map passed in.
  */
  problems: string[]
  /**
  The actions the setting moved.
  */
  bound: SharedAction[]
}

const keysText = (keys: readonly KeyBinding[]): string =>
  keys.length === 0
    ? 'no key'
    : keys.map((binding) => formatBinding(binding)).join(', ')

/**
The action name closest to one that isn't, such as `playStop` for
`play-stop` or `PlayStop`.
*/
const meantAction = (name: string): SharedAction | undefined => {
  const plain = name.replaceAll(/[\s\-_]/gv, '').toLowerCase()
  return sharedActions.find((action) => action.toLowerCase() === plain)
}

/**
An action's keys from the setting, or why they can't be used. The tempo
keys take Shift for bigger steps, on any key, so they can't have a key that
needs Shift.
*/
const readBindings = (
  action: SharedAction,
  texts: readonly string[]
): KeyBinding[] | string => {
  const bindings: KeyBinding[] = []
  for (const text of texts) {
    const parsed = parseKey(text, { shiftEither: SHIFT_EITHER.has(action) })
    if (parsed.problem !== undefined) {
      return `${action} ${parsed.problem}`
    }

    if (SHIFT_EITHER.has(action) && parsed.binding.shift === true) {
      const plain = formatBinding({ ...parsed.binding, shift: undefined })
      return `${action} can't be on ${formatBinding(parsed.binding)}: Shift with a tempo key steps by 5 (bind ${plain} for both steps)`
    }

    const fixed = fixedKey(parsed.binding)
    if (fixed !== undefined) {
      const key = formatBinding(parsed.binding)
      return `${action} can't be on ${key}: ${key} always does "${SHARED_KEYS[fixed].label}"`
    }

    if (bindings.every((binding) => !overlap(binding, parsed.binding))) {
      bindings.push(parsed.binding)
    }
  }

  return bindings
}

/**
The effective key map: an app's shared map (`keyMap` with its changes, and
in a layout, its keys there) with the user's `keys` setting on top. Pass
the app's own keys in `options.own` so no binding lands on a note key or
any other key the app uses.

A binding is turned down, and the action keeps its keys, when the action
isn't one, the app doesn't have it, it is `quit` or `suspend`, a key can't
be read or is Ctrl+C or Ctrl+Z, or a key is already another action's,
shared or the app's own. Each says so in `problems`: the action by its
name in the setting, and what the key already does by its help label, as
people see it: `record can't be on M: M already does "Cut here (add a
marker)" in tSampler, so record stays on Enter`.
Actions can swap keys: `{"record": "Space", "playStop": "Enter"}` works.
Where two moved actions want the same key, the one later in the map gets
it.

```ts
const { map, problems } = resolveKeyMap(KEYS, settings.keys, {
  own: appKeys(layout),
  app: 'tPiano',
  source: file,
})
actionFor(map, input, key)
```
*/
export const resolveKeyMap = (
  map: Partial<KeyMap>,
  keys: Readonly<Record<string, unknown>> | undefined,
  { own = {}, app, source }: ResolveKeysOptions = {}
): ResolvedKeys => {
  const prefix = `"keys"${source === undefined ? '' : ` in ${source}`}: `
  const problems: string[] = []
  const wanted = new Map<SharedAction, KeyBinding[]>()
  const stays = (action: SharedAction) =>
    `so ${action} stays on ${keysText(map[action]?.keys ?? [])}`
  for (const [name, value] of Object.entries(keys ?? {})) {
    if (!Object.hasOwn(SHARED_KEYS, name)) {
      const meant = meantAction(name)
      const hint = meant === undefined ? '' : ` (did you mean "${meant}"?)`
      problems.push(
        `${prefix}"${name}"${hint} isn't an action, so it was skipped`
      )
      continue
    }

    const action = name as SharedAction
    if (FIXED_ACTIONS.has(action)) {
      problems.push(
        `${prefix}${action} always stays on ${keysText(SHARED_KEYS[action].keys)}, so it was skipped`
      )
      continue
    }

    if (map[action] === undefined) {
      problems.push(
        `${prefix}${app ?? 'this app'} has no ${action} ("${SHARED_KEYS[action].label}"), so it was skipped`
      )
      continue
    }

    const texts: unknown[] = Array.isArray(value) ? value : [value]
    if (texts.length === 0 || texts.some((text) => typeof text !== 'string')) {
      problems.push(
        `${prefix}${action} must be a key or a list of keys, ${stays(action)}`
      )
      continue
    }

    const read = readBindings(action, texts as string[])
    if (typeof read === 'string') {
      problems.push(`${prefix}${read}, ${stays(action)}`)
    } else {
      wanted.set(action, read)
    }
  }

  // Turn down one clashing binding at a time, as turning one down puts its
  // action back on its old keys, which may clash with another.
  const clashProblems = new Map<SharedAction, string>()
  for (;;) {
    const current: Partial<KeyMap> = {}
    for (const [action, entry] of Object.entries(map) as Array<
      [SharedAction, ActionKeys]
    >) {
      const moved = wanted.get(action)
      current[action] = moved === undefined ? entry : { ...entry, keys: moved }
    }

    const clash = clashFor(wanted, current, own, app)
    if (clash === undefined) {
      const bound = sharedActions.filter((action) => wanted.has(action))
      return {
        map: current,
        problems: [
          ...problems,
          ...sharedActions
            .map((action) => clashProblems.get(action))
            .filter((problem) => problem !== undefined),
        ],
        bound,
      }
    }

    wanted.delete(clash.action)
    clashProblems.set(
      clash.action,
      `${prefix}${clash.action} can't be on ${clash.key}: ${clash.key} already does ${clash.other}, ${stays(clash.action)}`
    )
  }
}

/**
A moved action with a key that another action has, with the key and the
other action as problems name it: by its help label, as people see it on
the help screen, and for one of the app's own keys, the app's name after
it: `"Play / stop"`, `"Cut here (add a marker)" in tSampler`. Clashes with the app's own keys and with
actions that didn't move come first, as only the moved action can give way
there. Of two moved actions on one key, this finds the earlier in the map,
so the later keeps the key.
*/
const clashFor = (
  wanted: ReadonlyMap<SharedAction, readonly KeyBinding[]>,
  current: Partial<KeyMap>,
  own: Readonly<Record<string, ActionKeys>>,
  app: string | undefined
): { action: SharedAction; key: string; other: string } | undefined => {
  const inApp = app === undefined ? '' : ` in ${app}`
  const others = (action: SharedAction, moved: boolean) => [
    ...(Object.entries(current) as Array<[SharedAction, ActionKeys]>)
      .filter(([other]) => other !== action && wanted.has(other) === moved)
      .map(([, entry]) => ({ name: `"${entry.label}"`, keys: entry.keys })),
    ...(moved
      ? []
      : Object.values(own).map((entry) => ({
          name: `"${entry.label}"${inApp}`,
          keys: entry.keys,
        }))),
  ]
  for (const moved of [false, true]) {
    for (const action of sharedActions) {
      for (const binding of wanted.get(action) ?? []) {
        const other = others(action, moved).find(({ keys }) =>
          landsOn(binding, keys)
        )
        if (other !== undefined) {
          return { action, key: formatBinding(binding), other: other.name }
        }
      }
    }
  }

  return undefined
}

/**
The shared maps `applyKeysSetting` has changed, with the keys each had
before, so a second call starts from those again.
*/
const appliedDefaults = new WeakMap<Partial<KeyMap>, Partial<KeyMap>>()

/**
`resolveKeyMap` in place: changes the app's own map object, so everything
that already reads it (its `sharedAction`, help rows and footers) follows
the user's keys with no other change. Call it once on start, after any
keyboard layout is set; calling it again starts from the map's keys before
the first call. Returns the problems.

```ts
// On start, after setLayout:
problems.push(
  ...applyKeysSetting(KEYS, settings.keys, { own: APP_KEYS, app: 'tDrums', source: file })
)
```
*/
export const applyKeysSetting = (
  map: Partial<KeyMap>,
  keys: Readonly<Record<string, unknown>> | undefined,
  options: ResolveKeysOptions = {}
): string[] => {
  const defaults = appliedDefaults.get(map) ?? { ...map }
  appliedDefaults.set(map, defaults)
  const resolved = resolveKeyMap(defaults, keys, options)
  for (const action of sharedActions) {
    const entry = resolved.map[action]
    if (entry === undefined) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the action names are fixed
      delete map[action]
    } else {
      map[action] = entry
    }
  }

  return resolved.problems
}

export type ActionKeyLabelOptions = {
  /**
  Only the action's first key, as footers write it. Default false: every
  key.
  */
  first?: boolean
  /**
  Between keys. Default `, `.
  */
  separator?: string
}

/**
How help screens and footers write an action's keys in a map: `Enter`, or
`?, /`, so a footer's "Enter rec" names the key the user bound. Empty for an
action the map doesn't have.

```ts
`${actionKeyLabel(KEYS, 'record', { first: true })} rec`
```
*/
export const actionKeyLabel = (
  map: Partial<KeyMap>,
  action: SharedAction,
  { first = false, separator = ', ' }: ActionKeyLabelOptions = {}
): string => {
  const keys = map[action]?.keys ?? []
  return (first ? keys.slice(0, 1) : keys)
    .map((binding) => formatBinding(binding))
    .join(separator)
}

/**
Why a `keys` setting can't be read at all, worded to follow its name, or
undefined when its shape is right: every value a key or a list of keys.
Which actions and keys can be used is `resolveKeyMap`'s to say, one action
at a time, as it knows the app's keys.
*/
export const keysSettingReason = (
  value: Readonly<Record<string, unknown>>
): string | undefined => {
  for (const [name, keys] of Object.entries(value)) {
    const list: unknown[] = Array.isArray(keys) ? keys : [keys]
    if (list.length === 0 || list.some((key) => typeof key !== 'string')) {
      return `must give each action a key or a list of keys, as in {"record": "Ctrl+R"}, and "${name}" doesn't`
    }
  }

  return undefined
}
