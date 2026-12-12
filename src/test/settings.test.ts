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
