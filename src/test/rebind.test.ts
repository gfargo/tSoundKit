import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import type { Key } from 'ink'
import { helpFooterText } from '../ink.js'
import {
  actionFor,
  actionKeyLabel,
  applyKeysSetting,
  formatBinding,
  helpRows,
  keyMap,
  keysSettingReason,
  parseKey,
  resolveKeyMap,
  SHARED_KEYS,
  type ActionKeys,
  type SharedAction,
} from '../keymap.js'
import {
  loadSettings,
  ALL_SHARED_SETTINGS,
  SHARED_SETTING_CHECKS,
} from '../settings.js'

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

/**
A tDrums-like app: the click on B, no snap, and its own keys.
*/
const drums = () =>
  keyMap({
    click: { keys: [{ char: 'b' }] },
    quantize: undefined,
    snapLoop: undefined,
  })

const DRUM_KEYS: Record<string, ActionKeys> = {
  pads: { keys: [...'qweasd'].map((char) => ({ char })), label: 'play' },
  pasteRow: { keys: [{ char: 'p', shift: false }], label: 'paste the row' },
  copyRow: { keys: [{ char: 'p', shift: true }], label: 'copy the row' },
}

test('reads keys the way help screens write them', (t) => {
  t.deepEqual(parseKey('Enter'), { binding: { name: 'return', shift: false } })
  t.is(parseKey('return').binding?.name, 'return')
  t.is(parseKey('ESC').binding?.name, 'escape')
  t.is(parseKey(' Space ').binding?.name, 'space')
  t.is(parseKey('Delete').binding?.name, 'delete')
  t.is(parseKey('↑').binding?.name, 'up')
  t.deepEqual(parseKey('p'), { binding: { char: 'p', shift: false } })
  t.deepEqual(parseKey('P'), { binding: { char: 'p', shift: false } })
  t.deepEqual(parseKey('Shift+P'), { binding: { char: 'p', shift: true } })
  t.deepEqual(parseKey('?'), { binding: { char: '/', shift: true } })
  t.deepEqual(parseKey('*'), { binding: { char: '8', shift: true } })
  t.deepEqual(parseKey('+'), { binding: { char: '=', shift: true } })
  t.deepEqual(parseKey('\\'), { binding: { char: '\\', shift: false } })
  t.deepEqual(parseKey('Ctrl+R'), {
    binding: { char: 'r', ctrl: true, shift: false },
  })
  t.deepEqual(parseKey('ctrl+shift+a'), {
    binding: { char: 'a', ctrl: true, shift: true },
  })
  t.deepEqual(parseKey('Alt+x'), {
    binding: { char: 'x', meta: true, shift: false },
  })
  t.deepEqual(parseKey('Ctrl++'), {
    binding: { char: '=', ctrl: true, shift: true },
  })
  t.deepEqual(parseKey('[', { shiftEither: true }), { binding: { char: '[' } })
  t.deepEqual(parseKey('Shift+[', { shiftEither: true }), {
    binding: { char: '[', shift: true },
  })
})

test('turns down keys that cannot be read or told apart', (t) => {
  t.deepEqual(parseKey(''), { problem: 'is empty' })
  t.deepEqual(parseKey('ab'), { problem: 'has "ab", which isn\'t a key' })
  t.deepEqual(parseKey('Ctrl+'), { problem: 'has "Ctrl+", which isn\'t a key' })
  t.deepEqual(parseKey('Hyper+a'), {
    problem: 'has "Hyper+a", which isn\'t a key',
  })
  t.deepEqual(parseKey('F5'), {
    problem:
      "can't use F5: the apps can't tell function keys, Home, End or Insert apart",
  })
  t.true(parseKey('Home').problem?.startsWith("can't use Home"))
  t.deepEqual(parseKey('PgUp'), {
    problem: "can't use PgUp: PgUp and PgDn turn the help pages",
  })
})

test('every shared key reads back as the binding it was written from', (t) => {
  for (const { keys } of Object.values(SHARED_KEYS)) {
    for (const binding of keys) {
      const parsed = parseKey(formatBinding(binding)).binding
      t.is(parsed && formatBinding(parsed), formatBinding(binding))
    }
  }
})

test('the keys setting moves shared actions', (t) => {
  const shared = keyMap()
  const { map, problems, bound } = resolveKeyMap(shared, {
    record: 'Ctrl+R',
    playStop: ['Space', 'p'],
  })
  t.deepEqual(problems, [])
  t.deepEqual(bound, ['record', 'playStop'])
  t.deepEqual(map.record?.keys, [{ char: 'r', ctrl: true, shift: false }])
  t.is(map.record?.label, SHARED_KEYS.record.label)
  t.is(actionKeyLabel(map, 'playStop'), 'Space, P')
  // The map passed in is left as it was.
  t.is(actionKeyLabel(shared, 'record'), 'Enter')
})

test('the maintainer example: F5 is turned down, the rest is used', (t) => {
  const { map, problems } = resolveKeyMap(
    keyMap(),
    { record: 'F5', playStop: ['Space', 'p'] },
    { source: 'settings.json' }
  )
  t.deepEqual(problems, [
    `"keys" in settings.json: record can't use F5: the apps can't tell function keys, Home, End or Insert apart, so record stays on Enter`,
  ])
  t.is(actionKeyLabel(map, 'record'), 'Enter')
  t.is(actionKeyLabel(map, 'playStop'), 'Space, P')
})

test('a key another shared action has is turned down, naming both', (t) => {
  const { map, problems } = resolveKeyMap(keyMap(), { record: 'Space' })
  t.deepEqual(problems, [
    `"keys": record can't be on Space: Space already does "Play / stop", so record stays on Enter`,
  ])
  t.is(actionKeyLabel(map, 'record'), 'Enter')
})

test("a key the app's own keys have is turned down, naming both", (t) => {
  const { map, problems } = resolveKeyMap(
    drums(),
    { playStop: 'p', tapTempo: 'q', exportMidi: 'Shift+P' },
    { own: DRUM_KEYS, app: 'tDrums' }
  )
  t.deepEqual(problems, [
    `"keys": playStop can't be on P: P already does "paste the row" in tDrums, so playStop stays on Space`,
    `"keys": tapTempo can't be on Q: Q already does "play" in tDrums, so tapTempo stays on 0`,
    `"keys": exportMidi can't be on Shift+P: Shift+P already does "copy the row" in tDrums, so exportMidi stays on 9`,
  ])
  t.deepEqual(map, drums())
})

test('two actions can swap keys', (t) => {
  const { map, problems } = resolveKeyMap(keyMap(), {
    record: 'Space',
    playStop: 'Enter',
  })
  t.deepEqual(problems, [])
  t.is(actionFor(map, ' ', key()), 'record')
  t.is(actionFor(map, '', key({ return: true })), 'playStop')
})

test('of two moved actions on one key, the later one keeps it', (t) => {
  const { map, problems } = resolveKeyMap(keyMap(), {
    playStop: 'r',
    record: 'r',
  })
  t.deepEqual(problems, [
    `"keys": record can't be on R: R already does "Play / stop", so record stays on Enter`,
  ])
  t.is(actionKeyLabel(map, 'playStop'), 'R')
})

test('a binding turned down puts its keys back, which may turn down another', (t) => {
  // PlayStop can have Enter only if record moves, and record can't have P.
  const { map, problems } = resolveKeyMap(
    drums(),
    { record: 'p', playStop: 'Enter' },
    { own: DRUM_KEYS, app: 'tDrums' }
  )
  t.deepEqual(problems, [
    `"keys": record can't be on P: P already does "paste the row" in tDrums, so record stays on Enter`,
    `"keys": playStop can't be on Enter: Enter already does "Record, close the loop, overdub", so playStop stays on Space`,
  ])
  t.deepEqual(map, drums())
})

test('unknown actions, missing ones and bad values are named', (t) => {
  const { map, problems } = resolveKeyMap(
    drums(),
    {
      recrod: 'r',
      'play-stop': 'r',
      quantize: 'r',
      record: 5,
      click: [],
      tapTempo: ['t', 'Shift+Tab', 'xy'],
    },
    { app: 'tDrums' }
  )
  t.deepEqual(problems, [
    `"keys": "recrod" isn't an action, so it was skipped`,
    `"keys": "play-stop" (did you mean "playStop"?) isn't an action, so it was skipped`,
    `"keys": tDrums has no quantize ("Snap new notes to a grid"), so it was skipped`,
    `"keys": record must be a key or a list of keys, so record stays on Enter`,
    `"keys": click must be a key or a list of keys, so click stays on B`,
    `"keys": tapTempo has "xy", which isn't a key, so tapTempo stays on 0`,
  ])
  t.deepEqual(map, drums())
})

test('Ctrl+C and Ctrl+Z stay quit and suspend', (t) => {
  const { map, problems } = resolveKeyMap(keyMap(), {
    quit: 'q',
    suspend: 'Ctrl+S',
    record: 'Ctrl+C',
    playStop: ['Space', 'Ctrl+Shift+Z'],
  })
  t.deepEqual(problems, [
    `"keys": quit always stays on Ctrl+C, so it was skipped`,
    `"keys": suspend always stays on Ctrl+Z, so it was skipped`,
    `"keys": record can't be on Ctrl+C: Ctrl+C always does "Quit", so record stays on Enter`,
    `"keys": playStop can't be on Ctrl+Shift+Z: Ctrl+Shift+Z always does "Suspend (fg brings it back)", so playStop stays on Space`,
  ])
  t.deepEqual(map, keyMap())
})

test('a moved tempo key still takes Shift for bigger steps', (t) => {
  const { map } = resolveKeyMap(keyMap(), { tempoDown: '[', record: 'r' })
  t.is(actionFor(map, '[', key()), 'tempoDown')
  t.is(actionFor(map, '{', key({ shift: true })), 'tempoDown')
  // Record takes the key alone, so Shift+R stays free.
  t.is(actionFor(map, 'r', key()), 'record')
  t.is(actionFor(map, 'R', key({ shift: true })), undefined)
})

test('a tempo key that needs Shift is turned down, as Shift steps by 5', (t) => {
  const { map, problems } = resolveKeyMap(keyMap(), {
    tempoUp: 'Shift+]',
    tempoDown: ['[', '_'],
  })
  t.deepEqual(problems, [
    `"keys": tempoUp can't be on Shift+]: Shift with a tempo key steps by 5 (bind ] for both steps), so tempoUp stays on =`,
    `"keys": tempoDown can't be on Shift+-: Shift with a tempo key steps by 5 (bind - for both steps), so tempoDown stays on -`,
  ])
  t.is(actionKeyLabel(map, 'tempoUp'), '=')
  t.is(actionKeyLabel(map, 'tempoDown'), '-')
  // Any other action may need Shift.
  t.deepEqual(resolveKeyMap(keyMap(), { tapTempo: 'Shift+T' }).problems, [])
})

test('presses match the moved keys, and the old ones no longer', (t) => {
  const { map } = resolveKeyMap(keyMap(), {
    record: 'Ctrl+R',
    help: ['h', '?'],
    takeBackLayer: 'Delete',
  })
  t.is(actionFor(map, 'r', key({ ctrl: true })), 'record')
  t.is(actionFor(map, '', key({ return: true })), undefined)
  t.is(actionFor(map, 'h', key()), 'help')
  t.is(actionFor(map, '?', key({ shift: true })), 'help')
  t.is(actionFor(map, '/', key()), undefined)
  t.is(actionFor(map, '', key({ delete: true })), 'takeBackLayer')
  t.is(actionFor(map, '', key({ backspace: true, shift: true })), undefined)
})

test('help rows, labels and the help footer show the bound keys', (t) => {
  const { map } = resolveKeyMap(keyMap(), {
    record: 'r',
    help: ['h', '?'],
    silence: 'q',
  })
  const rows = new Map(helpRows(map).map((row) => [row.action, row.keys]))
  t.is(rows.get('record'), 'R')
  t.is(rows.get('help'), 'H, ?')
  t.is(`${actionKeyLabel(map, 'record', { first: true })} rec`, 'R rec')
  t.is(actionKeyLabel(map, 'help', { separator: ' ' }), 'H ?')
  t.is(actionKeyLabel(drums(), 'quantize'), '')
  t.is(helpFooterText(1, Infinity, map), 'H or Q closes help')
  t.is(
    helpFooterText(3, Infinity, map),
    '↑↓ PgUp PgDn turn pages  H or Q closes help'
  )
  t.is(helpFooterText(3, 30, map), '↑↓ turn pages  H or Q closes help')
  // The shared map and no map at all say the same.
  t.is(helpFooterText(1, Infinity, keyMap()), helpFooterText(1))
  t.is(helpFooterText(3, Infinity, keyMap()), helpFooterText(3))
})

test('a keyboard layout is applied first: its own keys are checked where they are', (t) => {
  // An app whose layout moves a job from ; to M, as tBand's AZERTY does.
  const ownKeys = (
    layout: 'qwerty' | 'azerty'
  ): Record<string, ActionKeys> => ({
    layers: {
      keys: [{ char: layout === 'qwerty' ? ';' : 'm' }],
      label: 'The Layers screen',
    },
  })
  const keys = { record: 'm' }
  t.deepEqual(
    resolveKeyMap(keyMap(), keys, { own: ownKeys('qwerty'), app: 'tBand' })
      .problems,
    []
  )
  t.deepEqual(
    resolveKeyMap(keyMap(), keys, { own: ownKeys('azerty'), app: 'tBand' })
      .problems,
    [
      `"keys": record can't be on M: M already does "The Layers screen" in tBand, so record stays on Enter`,
    ]
  )
})

test('no keys setting leaves the map as it is', (t) => {
  t.deepEqual(resolveKeyMap(drums(), undefined), {
    map: drums(),
    problems: [],
    bound: [],
  })
  t.deepEqual(resolveKeyMap(drums(), {}).map, drums())
})

test('applyKeysSetting changes the map in place, from its first keys each time', (t) => {
  const map = drums()
  const sharedAction = (
    input: string,
    pressed: Key
  ): SharedAction | undefined => actionFor(map, input, pressed)
  t.deepEqual(
    applyKeysSetting(map, { record: 'r' }, { own: DRUM_KEYS, app: 'tDrums' }),
    []
  )
  t.is(sharedAction('r', key()), 'record')
  t.is(actionKeyLabel(map, 'record'), 'R')
  // Again, with other keys: record is back on Enter before they apply.
  t.deepEqual(
    applyKeysSetting(
      map,
      { playStop: 'Enter' },
      { own: DRUM_KEYS, app: 'tDrums' }
    ),
    [
      `"keys": playStop can't be on Enter: Enter already does "Record, close the loop, overdub", so playStop stays on Space`,
    ]
  )
  t.is(sharedAction('r', key()), undefined)
  t.deepEqual(map, drums())
  t.false(Object.hasOwn(map, 'quantize'))
})

test('the keys setting is read from the settings file and its shape checked', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-keys-'))
  const file = path.join(folder, 'settings.json')
  const keys = { record: 'Ctrl+R', playStop: ['Space', 'p'] }
  fs.writeFileSync(file, JSON.stringify({ keys }))
  const loaded = loadSettings(file, ALL_SHARED_SETTINGS, {
    checks: SHARED_SETTING_CHECKS,
  })
  t.deepEqual(loaded.values, { keys })
  t.deepEqual(loaded.problems, [])
  const { map } = resolveKeyMap(keyMap(), loaded.values.keys)
  t.is(actionKeyLabel(map, 'record'), 'Ctrl+R')

  for (const [value, problem] of [
    ['F5', 'must be a JSON object'],
    [['F5'], 'must be a JSON object'],
    [
      { record: 5 },
      `must give each action a key or a list of keys, as in {"record": "Ctrl+R"}, and "record" doesn't`,
    ],
    [
      { record: [] },
      `must give each action a key or a list of keys, as in {"record": "Ctrl+R"}, and "record" doesn't`,
    ],
  ] as const) {
    fs.writeFileSync(file, JSON.stringify({ keys: value }))
    t.deepEqual(
      loadSettings(file, ALL_SHARED_SETTINGS, { checks: SHARED_SETTING_CHECKS })
        .problems,
      [`"keys" in ${file} ${problem}, so it was skipped`]
    )
  }

  t.is(keysSettingReason({ record: 'r', help: ['h', '?'] }), undefined)
})

test('problems name what a key already does in words, not action names', (t) => {
  const { problems } = resolveKeyMap(
    keyMap(),
    { record: 'm' },
    {
      own: {
        addMarker: { keys: [{ char: 'm' }], label: 'Cut here (add a marker)' },
      },
      app: 'tSampler',
    }
  )
  t.deepEqual(problems, [
    `"keys": record can't be on M: M already does "Cut here (add a marker)" in tSampler, so record stays on Enter`,
  ])
  t.false(problems[0]!.includes('addMarker'))
  // An app's own label for a shared action is the one problems use.
  const relabelled = keyMap({ playStop: { label: 'Play the take' } })
  t.deepEqual(resolveKeyMap(relabelled, { record: 'Space' }).problems, [
    `"keys": record can't be on Space: Space already does "Play the take", so record stays on Enter`,
  ])
})
