import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  configDirectory,
  loadSettings,
  mergeOptions,
  saveSettings,
  settingsPath,
  SHARED_SETTINGS,
  updateSettings,
} from '../settings.js'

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
  t.is(loaded.problems.length, 1)
  t.regex(loaded.problems[0]!, /"latency" .* should be a number/v)
  t.is(loaded.raw['latency'], 'soon')
})

test('a broken file is skipped and named', (t) => {
  const file = path.join(temporary(), 'settings.json')
  fs.writeFileSync(file, '{ "output": ')
  const loaded = loadSettings(file, SHARED_SETTINGS)
  t.deepEqual(loaded.values, {})
  t.regex(loaded.problems[0]!, /isn't valid JSON/v)
  fs.writeFileSync(file, '[1]')
  t.regex(loadSettings(file, SHARED_SETTINGS).problems[0]!, /one JSON object/v)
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

test('a broken file is kept as a backup before it is replaced', (t) => {
  const file = path.join(temporary(), 'settings.json')
  const broken = '{"output": "sox", "latency": 0.05,}'
  fs.writeFileSync(file, broken)
  const backup = updateSettings(file, { roll: 'below' })
  t.is(backup, `${file}.bak`)
  t.is(fs.readFileSync(`${file}.bak`, 'utf8'), broken)
  t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { roll: 'below' })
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
