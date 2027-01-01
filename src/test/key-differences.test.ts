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

// These mirror the apps' key maps: tPiano's src/keys.ts, tBand's
// src/ui/keys.ts (with PLAY_ROWS from src/band/layout.ts), tDrums's
// src/ui/keys.ts, tBass's src/ui/keys.ts (with the knobs from src/sound.ts),
// tSampler's src/ui/keys.ts (its OWN list, with the slice keys 1 to 9 and 0
// as `slices`), tSynth's src/keys.ts and tFx's src/keys.ts. Every app passes
// ? and / for the help, the shared keys. ` opens the sample sets in tPiano,
// tDrums, tBass, tBand (for the selected track) and tSampler (where it does
// what L does), so tPiano's roll is on R alone and tBass plays the song on
// 7; tSynth and tFx pass sampleSets: undefined. tBand has every shared key,
// 9 exporting the scene as MIDI and WAV; its own keys that were on 9, ` and
// / are on the same key with Shift: ( changes the scale, ~ places the piano
// roll and " (Shift and the Scenes screen's ') picks the next scene. tDrums
// keeps only the click on B beside the shared keys. tFx is only the keys it
// shares: tempo, tap, bring back (a look a key replaced), help, Esc, Ctrl+Z
// and Ctrl+C, with its own keys for the rack and the looks. Update them when
// an app's keys change.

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
    sound: {
      keys: [{ char: 'v' }],
      label: 'Next sound (Shift: previous)',
    },
  } satisfies Record<string, ActionKeys>,
}

const band = {
  shared: keyMap({
    exportMidi: { label: 'Export the scene as MIDI and WAV' },
    sampleSets: { label: 'Pick a sample set for the selected track' },
  }),
  own: {
    play: { keys: chars('zxcvbnmasdfghjqwertyu'), label: 'Play' },
    track: { keys: chars('1234'), label: 'Pick a track' },
    nextScreen: { keys: [{ name: 'tab' }], label: 'Next screen (Shift: back)' },
    muteSolo: { keys: chars('67', false), label: 'Mute / solo' },
    scale: { keys: chars('9', true), label: 'Change the scale' },
    clearAll: { keys: chars('\\', true), label: 'Clear every track' },
    octave: { keys: chars('[]', false), label: 'Octave down / up' },
    section: { keys: chars('[]', true), label: 'Section (Sound)' },
    kit: { keys: chars(',.'), label: 'Change the kit' },
    screens: { keys: chars('oki'), label: 'Sound, Song, Convert' },
    layers: { keys: chars(';'), label: 'The Layers screen' },
    scenes: { keys: chars("'", false), label: 'The Scenes screen' },
    nextScene: { keys: chars("'", true), label: 'Next scene' },
    roll: { keys: chars('`', true), label: 'Piano roll' },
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
    takeBackLayer: undefined,
    click: { keys: [{ char: 'b' }] },
    quantize: undefined,
    snapLoop: undefined,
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

const slashHelp = {
  keys: [
    { char: '/', shift: true },
    { char: '/', shift: false },
  ],
}

const arrows = [
  { name: 'up' },
  { name: 'down' },
  { name: 'left' },
  { name: 'right' },
] satisfies KeyBinding[]

const bass = {
  shared: keyMap({
    takeBackNote: { keys: [{ name: 'backspace', shift: false }] },
    takeBackLayer: undefined,
    quantize: undefined,
    snapLoop: undefined,
    help: slashHelp,
  }),
  own: {
    double: { keys: chars('8', false), label: 'Double the pattern' },
    notes: {
      keys: chars('zsxdcvgbhnjm'),
      label: 'play a note (Shift: accent)',
    },
    octave: { keys: chars('[]', false), label: 'octave down / up' },
    transpose: { keys: chars('[]', true), label: 'transpose the pattern' },
    patterns: { keys: chars('1234'), label: 'pick or copy a pattern' },
    knobs: { keys: chars('qwertyuiop'), label: 'turn a knob' },
    wave: { keys: chars('a', false), label: 'saw / square / sample' },
    starters: { keys: chars('a', true), label: 'next starter sound' },
    swing: { keys: chars('f'), label: 'swing' },
    length: { keys: chars('l'), label: 'pattern length' },
    step: { keys: chars('.', false), label: 'step on / off' },
    accent: { keys: chars(',', false), label: 'accent' },
    slide: { keys: chars(';'), label: 'slide' },
    stepEntry: { keys: chars("'"), label: 'step entry on / off' },
    rotate: { keys: chars(',.', true), label: 'turn the pattern' },
    songAdd: { keys: chars('6'), label: 'add to the song' },
    songPlay: { keys: chars('7'), label: 'play the song' },
    move: { keys: arrows, label: 'move, pitch' },
  } satisfies Record<string, ActionKeys>,
}

const sampler = {
  shared: keyMap({
    takeBackLayer: undefined,
    tempoDown: undefined,
    tempoUp: undefined,
    tapTempo: undefined,
    click: undefined,
    quantize: undefined,
    snapLoop: undefined,
    exportMidi: undefined,
    help: slashHelp,
  }),
  own: {
    playTake: { keys: chars('p'), label: 'Play the trimmed take' },
    left: { keys: [{ name: 'left', shift: false }], label: '' },
    right: { keys: [{ name: 'right', shift: false }], label: '' },
    leftFar: { keys: [{ name: 'left', shift: true }], label: '' },
    rightFar: { keys: [{ name: 'right', shift: true }], label: '' },
    previousMarker: { keys: chars('['), label: 'Previous marker' },
    nextMarker: { keys: chars(']'), label: 'Next marker' },
    zoomOut: { keys: chars('-'), label: 'Zoom out' },
    zoomIn: { keys: chars('='), label: 'Zoom in' },
    addMarker: { keys: chars('m'), label: 'Cut here' },
    removeMarker: { keys: chars('x'), label: 'Remove the nearest marker' },
    detect: { keys: chars('t'), label: 'Cut at every hit' },
    sensitivityDown: { keys: chars(','), label: 'Fewer hits' },
    sensitivityUp: { keys: chars('.'), label: 'More hits' },
    even: { keys: chars('e'), label: 'Cut into equal slices' },
    trimIn: { keys: chars('i'), label: 'Start the take here' },
    trimOut: { keys: chars('o'), label: 'End the take here' },
    autoTrim: {
      keys: [{ char: 'z', shift: false, ctrl: false }],
      label: 'Trim the silence',
    },
    wholeTake: { keys: chars('z', true), label: 'Keep the whole take' },
    normalize: { keys: chars('n'), label: 'Make it louder' },
    kind: { keys: chars('k'), label: 'Hits or an instrument' },
    noteUp: { keys: [{ name: 'up' }], label: 'Note up' },
    noteDown: { keys: [{ name: 'down' }], label: 'Note down' },
    save: { keys: chars('s'), label: 'Save the slices' },
    open: { keys: chars('l'), label: 'Load a saved set' },
    switchScreen: { keys: [{ name: 'tab' }], label: 'Record and Chop' },
    slices: { keys: chars('1234567890', false), label: 'Play a slice' },
  } satisfies Record<string, ActionKeys>,
}

const synth = {
  shared: keyMap({ help: slashHelp, sampleSets: undefined }),
  own: {
    notes: {
      keys: chars("awsedftgyhujkolp;'"),
      label: 'play a note (Shift: louder)',
    },
    octave: { keys: chars('zx'), label: 'octave down / up' },
    chord: { keys: chars('c'), label: 'chord shape (Shift: back)' },
    arp: { keys: chars('q'), label: 'arpeggiator on / off' },
    hold: { keys: chars('r'), label: 'arpeggiator hold' },
    patch: { keys: chars('v'), label: 'next patch (Shift: back)' },
    slots: { keys: chars('1234'), label: 'play a kept patch (Shift: keep)' },
    panel: {
      keys: [{ name: 'tab' }, ...arrows],
      label: 'pick and change a setting',
    },
  } satisfies Record<string, ActionKeys>,
}

const fx = {
  shared: keyMap({
    record: undefined,
    playStop: undefined,
    takeBackNote: undefined,
    takeBackLayer: undefined,
    clear: undefined,
    click: undefined,
    quantize: undefined,
    snapLoop: undefined,
    exportMidi: undefined,
    sampleSets: undefined,
    help: slashHelp,
  }),
  own: {
    rows: { keys: [{ name: 'up' }, { name: 'down' }], label: 'Pick an app' },
    knob: { keys: [{ name: 'tab' }], label: 'Pick a knob (Shift: back)' },
    turn: {
      keys: [{ name: 'left' }, { name: 'right' }, ...chars('[]{}')],
      label: 'Turn the knob (Shift: further)',
    },
    mute: { keys: chars('m'), label: 'Mute / bypass' },
    looks: { keys: chars('1234567', false), label: 'Jump to a look' },
    lookStep: { keys: chars(',.'), label: 'Previous / next look' },
    reset: { keys: chars('r'), label: 'Put the look back' },
  } satisfies Record<string, ActionKeys>,
}

const apps = {
  tpiano: piano,
  tdrums: drums,
  tband: band,
  tbass: bass,
  tsampler: sampler,
  tsynth: synth,
  tfx: fx,
}

test('the shared keys differ from nothing', (t) => {
  t.deepEqual(keyDifferences(SHARED_KEYS), [])
  t.deepEqual(keyDifferences(keyMap()), [])
  // A label of its own is not a key difference.
  t.deepEqual(keyDifferences(keyMap({ quit: { label: 'Quit (saves)' } })), [])
})

test('keyDifferences lists each kind, in order', (t) => {
  const shared = keyMap({
    quantize: undefined,
    snapLoop: undefined,
    click: { keys: [{ char: 'b' }] },
    help: { keys: [{ char: '/' }] },
  })
  const own = {
    patterns: { keys: chars('58'), label: 'Pattern' },
    find: { keys: chars('/', false), label: 'Find' },
    metro: { keys: chars('b'), label: 'Metronome' },
  }
  t.deepEqual(
    keyDifferences(shared, own, { tdrums: drums.shared, tband: band.shared }),
    [
      { kind: 'missing', action: 'quantize' },
      { kind: 'missing', action: 'snapLoop' },
      { kind: 'keys', action: 'click', keys: [{ char: 'b' }] },
      { kind: 'keys', action: 'help', keys: [{ char: '/' }] },
      { kind: 'ownKey', own: 'patterns', key: '5', action: 'click' },
      { kind: 'ownKey', own: 'patterns', key: '8', action: 'quantize' },
      { kind: 'ownKey', own: 'patterns', key: '8', action: 'snapLoop' },
      { kind: 'ownKey', own: 'find', key: '/', action: 'help' },
      {
        kind: 'otherApp',
        own: 'metro',
        key: 'B',
        app: 'tdrums',
        action: 'click',
      },
      { kind: 'clash', first: 'click', second: 'metro', key: 'B' },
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
      "snapLoop isn't here (shared: *)",
      'click is on B (shared: 5)',
      'patterns is on 5, the shared key for click',
      'patterns is on 8, the shared key for quantize',
      'patterns is on 8, the shared key for snapLoop',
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
  // Before its fix, Backspace cleared the row in tDrums. With the click on
  // 5 as well, the known difference for B is gone.
  const before = keyMap({
    ...drums.shared,
    takeBackNote: { keys: [{ char: 'u', shift: true }] },
    takeBackLayer: undefined,
    clear: { keys: [{ char: '\\', shift: false }, { name: 'backspace' }] },
    click: { keys: SHARED_KEYS.click.keys },
    quantize: undefined,
    snapLoop: undefined,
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
      status: 'unexpected',
      difference: {
        kind: 'clash',
        first: 'click',
        second: 'patterns',
        key: '5',
      },
    },
    {
      status: 'gone',
      difference: { kind: 'keys', action: 'click', keys: [{ char: 'b' }] },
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

test('every app has a known list, and no entry twice', (t) => {
  t.deepEqual(Object.keys(KNOWN_KEY_DIFFERENCES), [...APPS])
  for (const app of APPS) {
    const sentences = KNOWN_KEY_DIFFERENCES[app].map(({ difference }) =>
      describeKeyDifference(difference)
    )
    t.deepEqual(sentences, [...new Set(sentences)], app)
  }
})

test('every app opens the help on ? and /, tBand too', (t) => {
  const helpOnSlash = APPS.filter((app) =>
    knownKeyMap(app).help?.keys.some(
      (binding) => binding.char === '/' && binding.shift === false
    )
  )
  t.deepEqual(helpOnSlash, [...APPS])
  for (const app of APPS) {
    t.false(
      KNOWN_KEY_DIFFERENCES[app].some(
        ({ difference }) =>
          difference.kind !== 'clash' && difference.action === 'help'
      ),
      app
    )
  }
})

test("tBand's own keys sit on the shared keys with Shift", (t) => {
  // ( changes the scale, ~ places the piano roll and " picks the next
  // scene, beside 9 export, ` sample sets and / help.
  t.deepEqual(band.own.scale.keys, [{ char: '9', shift: true }])
  t.deepEqual(band.own.roll.keys, [{ char: '`', shift: true }])
  t.deepEqual(band.own.nextScene.keys, [{ char: "'", shift: true }])
  t.deepEqual(
    KNOWN_KEY_DIFFERENCES.tband.map(({ difference }) => difference),
    [
      {
        kind: 'otherApp',
        own: 'play',
        key: 'B',
        app: 'tdrums',
        action: 'click',
      },
    ]
  )
})

test("tBand's keys from before 0.23 now show up", (t) => {
  t.deepEqual(
    unexpectedKeyDifferences(
      'tband',
      keyMap({
        exportMidi: undefined,
        sampleSets: undefined,
        help: { keys: [{ char: '/', shift: true }] },
      }),
      {
        ...band.own,
        scale: { keys: chars('9', false), label: 'Change the scale' },
        nextScene: { keys: chars('/', false), label: 'Next scene' },
        roll: { keys: chars('`', false), label: 'Piano roll' },
      }
    ).map(
      ({ status, difference }) =>
        `${status}: ${describeKeyDifference(difference)}`
    ),
    [
      "unexpected: exportMidi isn't here (shared: 9)",
      "unexpected: sampleSets isn't here (shared: `)",
      'unexpected: help is on ? (shared: ?, /)',
      'unexpected: scale is on 9, the shared key for exportMidi',
      'unexpected: nextScene is on /, the shared key for help',
      'unexpected: roll is on `, the shared key for sampleSets',
    ]
  )
})

test('the apps need no / of their own for the help', (t) => {
  const slashApps = [
    'tpiano',
    'tdrums',
    'tbass',
    'tsampler',
    'tsynth',
    'tfx',
  ] as const
  for (const app of slashApps) {
    const { shared, own } = apps[app]
    // Their ? and / for the help read as the shared keys.
    t.deepEqual(shared.help?.keys, SHARED_KEYS.help.keys, app)
    // So the help can be left to the shared keys, with nothing to list.
    t.deepEqual(
      unexpectedKeyDifferences(app, { ...shared, help: SHARED_KEYS.help }, own),
      [],
      app
    )
  }
})

test('tFx brings back on Ctrl+Y now', (t) => {
  t.deepEqual(fx.shared.bringBack?.keys, SHARED_KEYS.bringBack.keys)
  const { bringBack, ...without } = fx.shared
  t.truthy(bringBack)
  t.deepEqual(unexpectedKeyDifferences('tfx', without, fx.own), [
    {
      status: 'unexpected',
      difference: { kind: 'missing', action: 'bringBack' },
    },
  ])
})

test('tSynth brings back on Ctrl+Y and tSampler opens the help on /', (t) => {
  t.deepEqual(
    unexpectedKeyDifferences(
      'tsynth',
      keyMap({ ...synth.shared, bringBack: undefined, sampleSets: undefined }),
      synth.own
    ),
    [
      {
        status: 'unexpected',
        difference: { kind: 'missing', action: 'bringBack' },
      },
    ]
  )
  t.deepEqual(
    unexpectedKeyDifferences(
      'tsampler',
      {
        ...sampler.shared,
        help: { ...SHARED_KEYS.help, keys: [{ char: '/', shift: true }] },
      },
      sampler.own
    ),
    [
      {
        status: 'unexpected',
        difference: {
          kind: 'keys',
          action: 'help',
          keys: [{ char: '/', shift: true }],
        },
      },
    ]
  )
})

test('tSampler passes its slice keys as slices', (t) => {
  const { slices, ...withoutSlices } = sampler.own
  t.is(slices.keys.length, 10)
  t.deepEqual(
    unexpectedKeyDifferences('tsampler', sampler.shared, withoutSlices).map(
      ({ status, difference }) =>
        `${status}: ${describeKeyDifference(difference)}`
    ),
    [
      'gone: slices is on 5, the shared key for click',
      'gone: slices is on 8, the shared key for quantize',
      'gone: slices is on 9, the shared key for exportMidi',
      'gone: slices is on 0, the shared key for tapTempo',
    ]
  )
})
