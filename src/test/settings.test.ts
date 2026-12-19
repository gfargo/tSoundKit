import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { streamPlayers } from '../players.js'
import { QUANTIZE_SETTINGS, quantizeReason } from '../quantize.js'
import {
  configDirectory,
  latencyProblem,
  latencyReason,
  loadSettings,
  oneOfCheck,
  MAX_LATENCY,
  MAX_PLAYER_BUFFER,
  mergeOptions,
  playerBufferReason,
  rangeCheck,
  saveSettings,
  settingFolder,
  settingsPath,
  sharedSettings,
  SHARED_SETTING_CHECKS,
  ALL_SHARED_SETTINGS,
  SHARED_SETTINGS,
  updateSettings,
  type SettingsSchema,
} from '../settings.js'
import { undoBudgetReason } from '../undo.js'

const temporary = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-settings-'))

test('config folder on each platform', (t) => {
  t.is(
    configDirectory('tdrums', {
      environment: {},
      platform: 'linux',
      home: '/home/a',
    }),
    '/home/a/.config/tdrums'
  )
  t.is(
    configDirectory('tdrums', {
      environment: {},
      platform: 'darwin',
      home: '/Users/a',
    }),
    '/Users/a/Library/Application Support/tdrums'
  )
  t.is(
    configDirectory('tdrums', {
      environment: Object.fromEntries([
        ['APPDATA', 'C:\\Users\\a\\AppData\\Roaming'],
      ]),
      platform: 'win32',
      home: 'C:\\Users\\a',
    }),
    'C:\\Users\\a\\AppData\\Roaming\\tdrums'
  )
  t.is(
    configDirectory('tdrums', {
      environment: {},
      platform: 'win32',
      home: 'C:\\Users\\a',
    }),
    'C:\\Users\\a\\AppData\\Roaming\\tdrums'
  )
  t.is(
    configDirectory('tband', {
      environment: Object.fromEntries([['XDG_CONFIG_HOME', '/x']]),
      platform: 'darwin',
      home: '/Users/a',
    }),
    '/x/tband'
  )
  t.is(
    settingsPath('tpiano', { environment: {}, platform: 'linux', home: '/h' }),
    '/h/.config/tpiano/settings.json'
  )
})

test('TSOUNDKIT_CONFIG_DIR moves every app, before XDG_CONFIG_HOME', (t) => {
  t.is(
    configDirectory('tpiano', {
      environment: Object.fromEntries([
        ['TSOUNDKIT_CONFIG_DIR', '/opt/profile'],
        ['XDG_CONFIG_HOME', '/home/a/cfg'],
      ]),
      platform: 'linux',
      home: '/home/a',
    }),
    '/opt/profile/tpiano'
  )
  t.is(
    configDirectory('tband', {
      environment: Object.fromEntries([['TSOUNDKIT_CONFIG_DIR', 'D:\\tsk']]),
      platform: 'win32',
      home: 'C:\\Users\\a',
    }),
    'D:\\tsk\\tband'
  )
  t.is(
    settingsPath('tdrums', {
      environment: Object.fromEntries([['TSOUNDKIT_CONFIG_DIR', '/opt/p']]),
      platform: 'darwin',
      home: '/Users/a',
    }),
    '/opt/p/tdrums/settings.json'
  )
  // A relative or empty one is ignored, like XDG_CONFIG_HOME.
  t.is(
    configDirectory('tpiano', {
      environment: Object.fromEntries([['TSOUNDKIT_CONFIG_DIR', 'profile']]),
      platform: 'linux',
      home: '/home/a',
    }),
    '/home/a/.config/tpiano'
  )
  t.is(
    configDirectory('tpiano', {
      environment: Object.fromEntries([['TSOUNDKIT_CONFIG_DIR', '']]),
      platform: 'darwin',
      home: '/Users/a',
    }),
    '/Users/a/Library/Application Support/tpiano'
  )
})

test('a missing file reads as empty', (t) => {
  const loaded = loadSettings(
    path.join(temporary(), 'settings.json'),
    SHARED_SETTINGS
  )
  t.deepEqual(loaded, { values: {}, raw: {}, problems: [] })
})

test('reads the settings it knows and names wrong ones', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      output: 'pacat',
      latency: 'soon',
      tempo: 100,
      stream: null,
    })
  )
  const loaded = loadSettings(file, { ...SHARED_SETTINGS, tempo: 'number' })
  t.deepEqual(loaded.values, { output: 'pacat', tempo: 100 })
  t.deepEqual(loaded.problems, [
    `"latency" in ${file} must be a number, so it was skipped`,
  ])
  t.is(loaded.raw['latency'], 'soon')
})

test('a broken file is skipped and named', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, '{ "output": ')
  const loaded = loadSettings(file, SHARED_SETTINGS)
  t.deepEqual(loaded.values, {})
  t.regex(loaded.problems[0]!, /isn't valid JSON/v)
  fs.writeFileSync(file, '[1]')
  t.deepEqual(loadSettings(file, SHARED_SETTINGS).problems, [
    `${file} must be one JSON object, so it was skipped`,
  ])
})

test('a value of the wrong kind is named with the kind it must be', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(
    file,
    JSON.stringify({ tempo: '120', output: 7, click: 'yes' })
  )
  const loaded = loadSettings(file, {
    tempo: 'number',
    output: 'string',
    click: 'boolean',
  })
  t.deepEqual(loaded.values, {})
  t.deepEqual(loaded.problems, [
    `"tempo" in ${file} must be a number, so it was skipped`,
    `"output" in ${file} must be a string, so it was skipped`,
    `"click" in ${file} must be true or false, so it was skipped`,
  ])
})

test('saves, and updates without losing other settings', (t) => {
  const file = path.join(temporary(), 'deep', 'settings.json')
  saveSettings(file, { output: 'aplay', extra: true })
  updateSettings(file, { latency: 0.042, output: undefined })
  t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    extra: true,
    latency: 0.042,
  })
  t.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.json'])
})

test('flags win over the file, which wins over defaults', (t) => {
  t.deepEqual(
    mergeOptions(
      { output: 'auto', latency: 0, tempo: 96 },
      { output: 'pacat', latency: 0.05 },
      { output: undefined, latency: 0.08 }
    ),
    { output: 'pacat', latency: 0.08, tempo: 96 }
  )
})

test('a byte order mark at the start of the file is fine', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, '\u{FEFF}{"output": "sox", "latency": 0.05}')
  const { values, problems } = loadSettings(file, SHARED_SETTINGS)
  t.deepEqual(problems, [])
  t.deepEqual(values, { output: 'sox', latency: 0.05 })
})

test('a broken file is kept aside before it is replaced', (t) => {
  const folder = temporary()
  const file = path.join(folder, 'settings.json')
  const broken = '{"output": "sox", "latency": 0.05,}'
  fs.writeFileSync(file, broken)
  const now = new Date(2026, 11, 18, 9, 30, 5)
  const backup = updateSettings(file, { roll: 'below' }, { now })
  t.is(backup, path.join(folder, 'settings.broken-20261218-093005.json'))
  t.is(fs.readFileSync(backup!, 'utf8'), broken)
  t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { roll: 'below' })
})

test('a second broken file never replaces the first copy', (t) => {
  const folder = temporary()
  const file = path.join(folder, 'settings.json')
  const now = new Date(2026, 11, 18, 9, 30, 5)
  fs.writeFileSync(file, '{"one",}')
  const first = updateSettings(file, { roll: 'below' }, { now })
  fs.writeFileSync(file, '{"two",}')
  const second = updateSettings(file, { roll: 'below' }, { now })
  t.is(path.basename(second!), 'settings.broken-20261218-093005-2.json')
  t.is(fs.readFileSync(first!, 'utf8'), '{"one",}')
  t.is(fs.readFileSync(second!, 'utf8'), '{"two",}')
})

test('a settings.json.bak left from before is never read or touched', (t) => {
  const folder = temporary()
  const file = path.join(folder, 'settings.json')
  fs.writeFileSync(`${file}.bak`, '{"output": "pacat",')
  fs.writeFileSync(file, '{"output": "sox"}')
  t.deepEqual(loadSettings(file, SHARED_SETTINGS).values, { output: 'sox' })
  t.is(updateSettings(file, { latency: 0.05 }), undefined)
  t.is(fs.readFileSync(`${file}.bak`, 'utf8'), '{"output": "pacat",')
})

test('no backup when the file reads fine or is missing', (t) => {
  const folder = temporary()
  const file = path.join(folder, 'settings.json')
  t.is(updateSettings(file, { output: 'sox' }), undefined)
  t.is(updateSettings(file, { latency: 0.05 }), undefined)
  t.deepEqual(fs.readdirSync(folder), ['settings.json'])
})

test('a failed save leaves no temporary file behind', (t) => {
  const folder = temporary()
  const file = path.join(folder, 'settings.json')
  // A folder where the file should go makes the rename fail.
  fs.mkdirSync(file)
  t.throws(() => {
    saveSettings(file, { output: 'sox' })
  })
  t.deepEqual(fs.readdirSync(folder), ['settings.json'])
})

test('a relative XDG_CONFIG_HOME or APPDATA is ignored', (t) => {
  t.is(
    configDirectory('tpiano', {
      environment: Object.fromEntries([['XDG_CONFIG_HOME', 'cfg']]),
      platform: 'linux',
      home: '/home/a',
    }),
    '/home/a/.config/tpiano'
  )
  t.is(
    configDirectory('tpiano', {
      environment: Object.fromEntries([['APPDATA', '']]),
      platform: 'win32',
      home: 'C:\\Users\\a',
    }),
    'C:\\Users\\a\\AppData\\Roaming\\tpiano'
  )
})

test('latency from 0 to MAX_LATENCY seconds', (t) => {
  t.is(MAX_LATENCY, 2)
  t.is(latencyReason(undefined), undefined)
  t.is(latencyReason(0), undefined)
  t.is(latencyReason(2), undefined)
  t.is(latencyReason(2.01), 'must be a number of seconds from 0 to 2')
  t.is(latencyReason(-0.1), 'must be a number of seconds from 0 to 2')
  t.is(latencyReason(NaN), 'must be a number of seconds from 0 to 2')
  t.is(latencyProblem(0.05), undefined)
  t.is(latencyProblem(undefined), undefined)
  t.is(latencyProblem(60), '--latency must be a number of seconds from 0 to 2')
  t.is(
    latencyProblem(-1, 'mic-latency'),
    '--mic-latency must be a number of seconds from 0 to 2'
  )
})

test('a range check for numbers and whole numbers', (t) => {
  const seconds = rangeCheck(0, 2)
  t.is(seconds(1.5), undefined)
  t.is(seconds(3), 'must be a number from 0 to 2')
  const octaves = rangeCheck(1, 4, { wholeNumber: true })
  t.is(octaves(4), undefined)
  t.is(octaves(2.5), 'must be a whole number from 1 to 4')
  t.is(octaves(0), 'must be a whole number from 1 to 4')
})

test('one of a list of choices', (t) => {
  const layout = oneOfCheck(['qwerty', 'azerty', 'qwertz'])
  t.is(layout('azerty'), undefined)
  t.is(layout('AZERTY'), 'must be one of: qwerty, azerty, qwertz')
  t.is(layout(''), 'must be one of: qwerty, azerty, qwertz')
  t.is(oneOfCheck(['on', 'off'])('maybe'), 'must be one of: on, off')

  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ layout: 'dvorak' }))
  t.deepEqual(
    loadSettings(file, { layout: 'string' }, { checks: { layout } }).problems,
    [
      `"layout" in ${file} must be one of: qwerty, azerty, qwertz, so it was skipped`,
    ]
  )
})

test('checks turn down values and give the bare reason', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      output: 'pacat',
      latency: 60,
      stream: "'pacat",
      player: ' '.repeat(3),
      octaves: 2,
      tempo: 900,
      quantize: '1/12',
      undo: 5,
    })
  )
  const loaded = loadSettings(
    file,
    {
      ...SHARED_SETTINGS,
      ...QUANTIZE_SETTINGS,
      octaves: 'number',
      tempo: 'number',
      undo: 'number',
    },
    {
      checks: {
        ...SHARED_SETTING_CHECKS,
        quantize: quantizeReason,
        octaves: rangeCheck(1, 4, { wholeNumber: true }),
        tempo: rangeCheck(40, 240),
        undo: undoBudgetReason,
      },
    }
  )
  t.deepEqual(loaded.values, { output: 'pacat', octaves: 2, undo: 5 })
  t.deepEqual(loaded.problems, [
    `"stream" in ${file} has an unclosed ' quote, so it was skipped`,
    `"player" in ${file} is empty, so it was skipped`,
    `"latency" in ${file} must be a number of seconds from 0 to 2, so it was skipped`,
    `"quantize" in ${file} must be off, 1/4, 1/8, 1/16 or 1/32, so it was skipped`,
    `"tempo" in ${file} must be a number from 40 to 240, so it was skipped`,
  ])
  t.is(loaded.raw['latency'], 60)
})

test('a check only sees values of the right kind', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ latency: 'soon', valueOf: 1 }))
  const seen: unknown[] = []
  // A setting named like something every object has, such as valueOf,
  // gets no check it wasn't given.
  const schema: SettingsSchema = Object.fromEntries([
    ['latency', 'number'],
    ['valueOf', 'number'],
  ])
  const loaded = loadSettings(file, schema, {
    checks: {
      latency(value) {
        seen.push(value)
        return undefined
      },
    },
  })
  t.deepEqual(seen, [])
  t.deepEqual(loaded.values, { valueOf: 1 })
  t.deepEqual(loaded.problems, [
    `"latency" in ${file} must be a number, so it was skipped`,
  ])
})

test('the shared checks let good values through', (t) => {
  const file = path.join(temporary(), 'settings.json')
  const settings = {
    output: 'sox',
    stream: 'pacat --latency-msec=30',
    player: '"C:\\Program Files\\mpv\\mpv.exe" {file}',
    latency: 0.062,
    playerBuffer: 2,
  }
  fs.writeFileSync(file, JSON.stringify(settings))
  t.deepEqual(
    loadSettings(file, ALL_SHARED_SETTINGS, { checks: SHARED_SETTING_CHECKS }),
    { values: settings, raw: settings, problems: [] }
  )
})

test('playerBuffer is a number from 1 to 4', (t) => {
  const file = path.join(temporary(), 'settings.json')
  for (const playerBuffer of [1, 1.5, 4]) {
    fs.writeFileSync(file, JSON.stringify({ playerBuffer }))
    t.deepEqual(
      loadSettings(file, ALL_SHARED_SETTINGS, { checks: SHARED_SETTING_CHECKS })
        .values,
      { playerBuffer }
    )
  }

  for (const playerBuffer of [0, 0.5, 5, -1]) {
    fs.writeFileSync(file, JSON.stringify({ playerBuffer }))
    t.deepEqual(
      loadSettings(file, ALL_SHARED_SETTINGS, {
        checks: SHARED_SETTING_CHECKS,
      }),
      {
        values: {},
        raw: { playerBuffer },
        problems: [
          `"playerBuffer" in ${file} must be a number from 1 to 4, so it was skipped`,
        ],
      }
    )
  }

  fs.writeFileSync(file, JSON.stringify({ playerBuffer: 'big' }))
  t.deepEqual(loadSettings(file, ALL_SHARED_SETTINGS).problems, [
    `"playerBuffer" in ${file} must be a number, so it was skipped`,
  ])
  // An app that spreads SHARED_SETTINGS doesn't read it, as before.
  t.deepEqual(loadSettings(file, SHARED_SETTINGS), {
    values: {},
    raw: { playerBuffer: 'big' },
    problems: [],
  })
  t.is(playerBufferReason(undefined), undefined)
  t.is(playerBufferReason(MAX_PLAYER_BUFFER), undefined)
  t.is(playerBufferReason(NaN), 'must be a number from 1 to 4')
})

test('playerBuffer goes to streamPlayers as bufferScale', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ playerBuffer: 2 }))
  const { values } = loadSettings(file, ALL_SHARED_SETTINGS, {
    checks: SHARED_SETTING_CHECKS,
  })
  const [pacat] = streamPlayers('linux', 'tTest', {
    bufferScale: values.playerBuffer,
  })
  t.is(pacat?.latency, 0.06)
  t.is(
    streamPlayers('linux', 'tTest', { bufferScale: undefined })[0]?.latency,
    0.03
  )
})

test('an app takes some shared settings, and hears about the rest', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      output: 'sox',
      player: 'mpv {file}',
      latency: 0.1,
      tempo: 90,
    })
  )
  const shared = sharedSettings(['output', 'stream', 'latency', 'keys'])
  t.deepEqual(Object.keys(shared.schema), [
    'output',
    'stream',
    'latency',
    'keys',
  ])
  t.deepEqual(Object.keys(shared.checks), ['stream', 'latency', 'keys'])
  const loaded = loadSettings(
    file,
    { ...shared.schema, tempo: 'number' },
    { checks: shared.checks, app: 'tSynth' }
  )
  t.deepEqual(loaded.values, { output: 'sox', latency: 0.1, tempo: 90 })
  t.deepEqual(loaded.problems, [
    `"player" in ${file} has no effect in tSynth, so it was skipped`,
  ])
  // Without the app's name nothing is said, as before.
  t.deepEqual(
    loadSettings(file, { ...shared.schema, tempo: 'number' }).problems,
    []
  )
})

test('shared settings an app takes are checked as before', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ latency: 5, playerBuffer: 2 }))
  const shared = sharedSettings(['latency'])
  t.deepEqual(
    loadSettings(file, shared.schema, { checks: shared.checks, app: 'tFx' })
      .problems,
    [
      `"latency" in ${file} must be a number of seconds from 0 to 2, so it was skipped`,
      `"playerBuffer" in ${file} has no effect in tFx, so it was skipped`,
    ]
  )
})

test('an app that takes every shared setting hears nothing new', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ player: 'mpv', keys: {} }))
  t.deepEqual(
    loadSettings(file, ALL_SHARED_SETTINGS, {
      checks: SHARED_SETTING_CHECKS,
      app: 'tPiano',
    }).problems,
    []
  )
  t.deepEqual(
    sharedSettings(
      Object.keys(ALL_SHARED_SETTINGS) as Array<
        keyof typeof ALL_SHARED_SETTINGS
      >
    ).schema,
    ALL_SHARED_SETTINGS
  )
})

test('an app that spreads SHARED_SETTINGS hears the newer ones have no effect', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ playerBuffer: 2, keys: {} }))
  t.deepEqual(loadSettings(file, SHARED_SETTINGS, { app: 'tDrums' }).problems, [
    `"playerBuffer" in ${file} has no effect in tDrums, so it was skipped`,
    `"keys" in ${file} has no effect in tDrums, so it was skipped`,
  ])
})

test('exportFolder is a shared folder setting, made a full path', (t) => {
  const directory = temporary()
  const file = path.join(directory, 'settings.json')
  const shared = sharedSettings(['exportFolder'])
  const read = (exportFolder: string) => {
    fs.writeFileSync(file, JSON.stringify({ exportFolder }))
    return loadSettings(file, shared.schema, {
      checks: shared.checks,
      home: '/home/me',
    })
  }

  t.is(read('~/Music').values.exportFolder, path.join('/home/me', 'Music'))
  t.is(read('~').values.exportFolder, '/home/me')
  t.is(read('exports').values.exportFolder, path.join(directory, 'exports'))
  t.is(read('/music/out').values.exportFolder, path.resolve('/music/out'))
  t.deepEqual(read('  ').problems, [
    `"exportFolder" in ${file} is empty, so it was skipped`,
  ])
})

test('a check that wants a full path takes ~ in exportFolder', (t) => {
  // Apps such as tBand and tPiano turned down `~/Music`; their checks now see the full path.
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ exportFolder: '~/Music' }))
  const { values, problems } = loadSettings(
    file,
    { exportFolder: 'string' },
    {
      checks: {
        exportFolder: (value) =>
          path.isAbsolute(value) ? undefined : 'must be a full path',
      },
      home: '/home/me',
    }
  )
  t.deepEqual(problems, [])
  t.is(values.exportFolder, path.join('/home/me', 'Music'))
})

test('folders names more folder settings', (t) => {
  const directory = temporary()
  const file = path.join(directory, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ samples: 'kits', other: 'kits' }))
  t.deepEqual(
    loadSettings(
      file,
      { samples: 'string', other: 'string' },
      { folders: ['samples'] }
    ).values,
    { samples: path.join(directory, 'kits'), other: 'kits' }
  )
})

test('SHARED_SETTINGS stays as it was without exportFolder', (t) => {
  t.false(Object.hasOwn(SHARED_SETTINGS, 'exportFolder'))
  t.is(ALL_SHARED_SETTINGS.exportFolder, 'string')
  t.is(
    settingFolder('~/a', '/x/settings.json', { home: '/h' }),
    path.join('/h', 'a')
  )
})
