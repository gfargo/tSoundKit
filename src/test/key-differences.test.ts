import test from 'ava'
import {
  APPS,
  describeKeyDifference,
  keyClashes,
  keyDifferences,
  keyMap,
  KNOWN_KEY_DIFFERENCES,
  knownKeyMap,
  SHARED_KEYS,
  unexpectedKeyDifferences,
  type ActionKeys,
  type KeyBinding,
} from '../keymap.js'

// These mirror the apps' key maps on their main branches: tPiano's
// src/keys.ts, tBand's src/ui/keys.ts (with PLAY_ROWS from
// src/band/layout.ts) and tDrums's src/ui/keys.ts, with tDrums's whole-row
// clear moved off Backspace. Update them when an app's keys change.

const chars = (text: string, shift?: boolean): KeyBinding[] =>
  [...text].map((char) => ({ char, shift }))

const pianoNoteKeys = "awsedftgyhujkolp;'"

const piano = {
  shared: keyMap({
    help: {
      keys: [
        { char: '/', shift: true },
        { char: '/', shift: false },
      ],
    },
  }),
  own: {
    notes: { keys: chars(pianoNoteKeys, false), label: 'Play notes' },
    accent: { keys: chars(pianoNoteKeys, true), label: 'Play a note louder' },
    pedal: { keys: [{ char: 'n' }], label: 'Sustain pedal' },
    octave: {
      keys: [{ char: 'z' }, { char: 'x' }, { name: 'down' }, { name: 'up' }],
      label: 'Octave down / up',
    },
    octaves: {
      keys: [{ name: 'left' }, { name: 'right' }],
      label: 'Show fewer / more octaves',
    },
    mute: { keys: [{ char: 'm' }], label: 'Mute' },
    roll: { keys: [{ char: 'r' }], label: 'Piano roll layout' },
    take: { keys: [{ char: 'c' }], label: 'Record a take as MIDI' },
    sound: { keys: [{ char: 'v' }], label: 'Next sound' },
  } satisfies Record<string, ActionKeys>,
}

const band = {
  shared: keyMap({ exportMidi: undefined }),
  own: {
    play: { keys: chars('zxcvbnmasdfghjqwertyu'), label: 'Play' },
    track: { keys: chars('1234'), label: 'Pick a track' },
    nextTrack: { keys: [{ name: 'tab' }], label: 'Next track' },
    muteSolo: { keys: chars('67', false), label: 'Mute / solo' },
    scale: { keys: chars('9', false), label: 'Change the scale' },
    clearAll: { keys: chars('\\', true), label: 'Clear every track' },
    octave: { keys: chars('[]', false), label: 'Octave down / up' },
    section: { keys: chars('[]', true), label: 'Section (Sound)' },
    kit: { keys: chars(',.'), label: 'Change the kit' },
    screens: { keys: chars('oki'), label: 'Sound, Song, Convert' },
    layers: { keys: chars(';'), label: 'The Layers screen' },
    scenes: { keys: chars("'"), label: 'The Scenes screen' },
    nextScene: { keys: chars('/', false), label: 'Next scene' },
    roll: { keys: chars('`', false), label: 'Piano roll' },
    pad: { keys: chars('p'), label: 'Hear the pad (Sound)' },
    reset: { keys: chars('l'), label: 'Reset (Sound)' },
    arrows: {
      keys: [
        { name: 'up' },
        { name: 'down' },
        { name: 'left' },
        { name: 'right' },
      ],
      label: 'Tone, space, or move',
    },
  } satisfies Record<string, ActionKeys>,
}

const drums = {
  shared: keyMap({
    takeBackNote: {
      keys: [
        { name: 'backspace', shift: false },
        { char: 'u', shift: true },
      ],
    },
    takeBackLayer: undefined,
    tapTempo: { keys: [{ char: '0', shift: false }, { char: 't' }] },
    click: { keys: [{ char: 'b' }] },
    quantize: undefined,
    exportMidi: { keys: [{ char: '9', shift: false }, { char: 'o' }] },
    help: {
      keys: [
        { char: '/', shift: true },
        { char: '/', shift: false },
      ],
    },
  }),
  own: {
    pads: { keys: chars('zxaqcvsdfrew'), label: 'play' },
    patterns: { keys: chars('12345678'), label: 'switch or copy pattern' },
    move: {
      keys: [
        { name: 'up' },
        { name: 'down' },
        { name: 'left' },
        { name: 'right' },
      ],
      label: 'move',
    },
    screens: { keys: [{ name: 'tab' }], label: 'next / previous screen' },
    step: { keys: chars('.,', false), label: 'step, accent, sound' },
    chance: { keys: chars(';'), label: 'chance a step plays' },
    ratchet: { keys: chars("'"), label: 'quick hits in a step' },
    shiftRow: { keys: chars(',.', true), label: 'shift the row' },
    copyRow: { keys: chars('p', true), label: 'copy the row' },
    pasteRow: { keys: chars('p', false), label: 'paste the row' },
    spreadHits: { keys: chars('h'), label: 'spread hits evenly' },
    song: { keys: chars('jk'), label: 'add to / play the song' },
    rowEnd: { keys: chars('\\', true), label: 'end the row here' },
    kits: { keys: chars('[]'), label: 'kit' },
    swing: { keys: chars('g'), label: 'swing' },
    repeat: { keys: chars('n'), label: 'note repeat' },
    countIn: { keys: chars('i'), label: 'count-in' },
    mute: { keys: chars('m'), label: 'mute' },
    length: { keys: chars('l'), label: 'pattern length' },
    undo: { keys: chars('u', false), label: 'undo' },
    redo: { keys: chars('y'), label: 'redo' },
  } satisfies Record<string, ActionKeys>,
}

const apps = { tpiano: piano, tdrums: drums, tband: band }

test('the shared keys differ from nothing', (t) => {
  t.deepEqual(keyDifferences(SHARED_KEYS), [])
  t.deepEqual(keyDifferences(keyMap()), [])
  // A label of its own is not a key difference.
  t.deepEqual(keyDifferences(keyMap({ quit: { label: 'Quit (saves)' } })), [])
})

test('keyDifferences lists each kind, in order', (t) => {
  const shared = keyMap({
    quantize: undefined,
    click: { keys: [{ char: 'b' }] },
    help: { keys: [{ char: '/' }] },
  })
  const own = {
    patterns: { keys: chars('58'), label: 'Pattern' },
    find: { keys: chars('/', false), label: 'Find' },
  }
  t.deepEqual(
    keyDifferences(shared, own, { tpiano: piano.shared, tband: band.shared }),
    [
      { kind: 'missing', action: 'quantize' },
      { kind: 'keys', action: 'click', keys: [{ char: 'b' }] },
      { kind: 'keys', action: 'help', keys: [{ char: '/' }] },
      { kind: 'ownKey', own: 'patterns', key: '5', action: 'click' },
      { kind: 'ownKey', own: 'patterns', key: '8', action: 'quantize' },
      {
        kind: 'otherApp',
        own: 'find',
        key: '/',
        app: 'tpiano',
        action: 'help',
      },
      { kind: 'clash', first: 'help', second: 'find', key: '/' },
    ]
  )
})

test('bindings that match the same presses are the same keys', (t) => {
  t.deepEqual(
    keyDifferences(
      keyMap({
        quit: { keys: [{ char: 'c', ctrl: true, meta: false }] },
        record: { keys: [{ name: 'return', char: 'x' }] },
      })
    ),
    []
  )
  // Without shift: false, Shift+Backspace would take back a note too.
  t.deepEqual(
    keyDifferences(keyMap({ takeBackNote: { keys: [{ name: 'backspace' }] } })),
    [
      { kind: 'keys', action: 'takeBackNote', keys: [{ name: 'backspace' }] },
      {
        kind: 'clash',
        first: 'takeBackNote',
        second: 'takeBackLayer',
        key: 'Backspace',
      },
    ]
  )
})

test('keyDifferences says each difference in a sentence', (t) => {
  t.deepEqual(
    keyDifferences(drums.shared, drums.own).map((difference) =>
      describeKeyDifference(difference)
    ),
    [
      "takeBackLayer isn't here (shared: Delete, Shift+Backspace, Alt+Backspace)",
      "quantize isn't here (shared: 8)",
      'takeBackNote is on Backspace, Shift+U (shared: Backspace)',
      'tapTempo is on 0, T (shared: 0)',
      'click is on B (shared: 5)',
      'exportMidi is on 9, O (shared: 9)',
      'help is on ?, / (shared: ?)',
      'patterns is on 5, the shared key for click',
      'patterns is on 8, the shared key for quantize',
    ]
  )
  t.is(
    describeKeyDifference({
      kind: 'otherApp',
      own: 'nextScene',
      key: '/',
      app: 'tpiano',
      action: 'help',
    }),
    'nextScene is on /, which is help in tpiano'
  )
  t.is(
    describeKeyDifference({ kind: 'clash', first: 'a', second: 'b', key: 'X' }),
    'a and b share X'
  )
})

test('the apps keys today match the known list', (t) => {
  for (const app of APPS) {
    const { shared, own } = apps[app]
    t.deepEqual(keyClashes({ ...shared, ...own }), [], app)
    t.deepEqual(unexpectedKeyDifferences(app, shared, own), [], app)
  }
})

test('the known list rebuilds each app shared keys', (t) => {
  for (const app of APPS) {
    const keysOf = (map: ReturnType<typeof keyMap>) =>
      Object.fromEntries(
        Object.entries(map).map(([action, { keys }]) => [action, keys])
      )
    t.deepEqual(keysOf(knownKeyMap(app)), keysOf(apps[app].shared), app)
  }
})

test('every known difference has a reason', (t) => {
  for (const app of APPS) {
    for (const { reason } of KNOWN_KEY_DIFFERENCES[app]) {
      t.regex(reason, /^\S.*[^.]$/v, app)
    }
  }
})

test('tPiano plays and stops on Space, and its pedal on N needs no entry', (t) => {
  t.deepEqual(piano.shared.playStop?.keys, SHARED_KEYS.playStop.keys)
  const otherApps = {
    tdrums: knownKeyMap('tdrums'),
    tband: knownKeyMap('tband'),
  }
  // N isn't a shared key and no app moved a shared action onto it. tDrums's
  // N is its own note-repeat key, which the check doesn't compare.
  t.deepEqual(
    keyDifferences(piano.shared, { pedal: piano.own.pedal }, otherApps),
    keyDifferences(piano.shared, {}, otherApps)
  )
  t.deepEqual(
    unexpectedKeyDifferences('tpiano', piano.shared, {
      pedal: piano.own.pedal,
    }).filter(({ status }) => status === 'unexpected'),
    []
  )
  // The old layout, with the pedal on Space and play / stop on Tab, now
  // shows up in tPiano, and Tab in tDrums and tBand no longer needs an entry.
  t.deepEqual(
    unexpectedKeyDifferences(
      'tpiano',
      keyMap({ ...piano.shared, playStop: { keys: [{ name: 'tab' }] } }),
      { ...piano.own, pedal: { keys: [{ name: 'space' }], label: 'Pedal' } }
    ),
    [
      {
        status: 'unexpected',
        difference: {
          kind: 'keys',
          action: 'playStop',
          keys: [{ name: 'tab' }],
        },
      },
      {
        status: 'unexpected',
        difference: {
          kind: 'ownKey',
          own: 'pedal',
          key: 'Space',
          action: 'playStop',
        },
      },
    ]
  )
  for (const app of APPS) {
    for (const { difference } of KNOWN_KEY_DIFFERENCES[app]) {
      t.false(
        JSON.stringify(difference).includes('"Tab"') ||
          JSON.stringify(difference).includes('"tab"'),
        describeKeyDifference(difference)
      )
    }
  }
})

test('a new clash with the shared keys shows up', (t) => {
  t.deepEqual(
    unexpectedKeyDifferences('tband', band.shared, {
      ...band.own,
      loop: { keys: chars('5', false), label: 'Loop' },
    }),
    [
      {
        status: 'unexpected',
        difference: { kind: 'ownKey', own: 'loop', key: '5', action: 'click' },
      },
      {
        status: 'unexpected',
        difference: { kind: 'clash', first: 'click', second: 'loop', key: '5' },
      },
    ]
  )
})

test('a key that does something else in another app shows up', (t) => {
  t.deepEqual(
    unexpectedKeyDifferences('tpiano', piano.shared, {
      ...piano.own,
      metronome: { keys: chars('b', false), label: 'Metronome' },
    }),
    [
      {
        status: 'unexpected',
        difference: {
          kind: 'otherApp',
          own: 'metronome',
          key: 'B',
          app: 'tdrums',
          action: 'click',
        },
      },
    ]
  )
})

test('a known difference that no longer applies shows up', (t) => {
  // Before its fix, Backspace cleared the row in tDrums.
  const before = keyMap({
    ...drums.shared,
    takeBackNote: { keys: [{ char: 'u', shift: true }] },
    takeBackLayer: undefined,
    clear: { keys: [{ char: '\\', shift: false }, { name: 'backspace' }] },
    quantize: undefined,
  })
  t.deepEqual(unexpectedKeyDifferences('tdrums', before, drums.own), [
    {
      status: 'unexpected',
      difference: {
        kind: 'keys',
        action: 'takeBackNote',
        keys: [{ char: 'u', shift: true }],
      },
    },
    {
      status: 'unexpected',
      difference: {
        kind: 'keys',
        action: 'clear',
        keys: [{ char: '\\', shift: false }, { name: 'backspace' }],
      },
    },
    {
      status: 'gone',
      difference: {
        kind: 'keys',
        action: 'takeBackNote',
        keys: [
          { name: 'backspace', shift: false },
          { char: 'u', shift: true },
        ],
      },
    },
  ])
})

test('keyClashes works as before', (t) => {
  t.deepEqual(keyClashes({ ...band.shared, ...band.own }), [])
  t.deepEqual(
    keyClashes({ ...SHARED_KEYS, scale: { keys: chars('9'), label: 'Scale' } }),
    [['exportMidi', 'scale', '9']]
  )
})
