import fs from 'node:fs'
import path from 'node:path'
import test from 'ava'
import { actionKeyLabel, keyMap } from '../keymap.js'
import { temporaryFolder, type Teardown } from '../testing/folders.js'
import {
  andList,
  boundKeysHelp,
  filePlayersText,
  HELP_TEXT_WIDTH,
  helpParagraph,
  keepWhole,
  keyHelpLine,
  keyReleaseHelpText,
  keysHelpText,
  orList,
  settingsHelpText,
  soundHelpText,
  streamPlayersText,
  SYNC_APPS,
  syncPartnersText,
  syncHelpText,
  wrapWords,
} from '../help-text.js'

const widest = (text: string) =>
  Math.max(...text.split('\n').map((line) => line.length))

test('lists join with commas and or or and', (t) => {
  t.is(orList([]), '')
  t.is(orList(['a']), 'a')
  t.is(orList(['a', 'b']), 'a or b')
  t.is(orList(['a', 'b', 'c']), 'a, b or c')
  t.is(
    andList(['--output', '--stream', '--latency']),
    '--output, --stream and --latency'
  )
})

test('wrapWords breaks at spaces, a long word on its own line', (t) => {
  t.deepEqual(wrapWords('one two three', 7), ['one two', 'three'])
  t.deepEqual(wrapWords('a verylongword b', 5), ['a', 'verylongword', 'b'])
  t.deepEqual(wrapWords('  spaced   out  ', 80), ['spaced out'])
})

test('a paragraph is its title, then its text indented under it', (t) => {
  t.is(
    helpParagraph('Recording', 'tSampler records through a program.'),
    '  Recording\n    tSampler records through a program.'
  )
  const long = helpParagraph('Long', 'word '.repeat(60))
  t.true(widest(long) <= HELP_TEXT_WIDTH)
  t.true(
    long
      .split('\n')
      .slice(1)
      .every((line) => line.startsWith('    w'))
  )
})

test('the players come from the player lists, so the help keeps up with them', (t) => {
  t.is(
    streamPlayersText(),
    'pacat or aplay on Linux, SoX (play) or ffplay anywhere'
  )
  t.is(
    filePlayersText(),
    'afplay (macOS), pw-play/paplay (Linux) or PowerShell (Windows)'
  )
})

test('the Sound paragraph, plain and with file players', (t) => {
  t.is(
    soundHelpText('tBass'),
    [
      '  Sound',
      '    tBass makes its own audio and streams it to a player on your PATH: pacat',
      '    or aplay on Linux, SoX (play) or ffplay anywhere. Install SoX for the',
      '    best sound: brew install sox, apt install sox, or winget install sox.',
    ].join('\n')
  )
  const drums = soundHelpText('tDrums', {
    verb: 'mixes',
    files: { each: 'hit', after: ', with looser timing' },
  })
  t.true(drums.startsWith('  Sound\n    tDrums mixes its own audio'))
  t.true(
    drums
      .replaceAll(/\n\s+/gv, ' ')
      .includes(
        'Without one it plays each hit through afplay (macOS), pw-play/paplay (Linux) or PowerShell (Windows), with looser timing. Install SoX'
      )
  )
  t.false(soundHelpText('tBand', { install: false }).includes('Install'))
  t.true(widest(drums) <= HELP_TEXT_WIDTH)
})

test('Playing together names the app first, then every other app that syncs', (t) => {
  const text = syncHelpText('tBass').replaceAll(/\n\s+/gv, ' ')
  t.true(
    text.startsWith(
      '  Playing together Start tBass, tPiano, tDrums, tBand or tSynth with --sync in separate terminals.'
    )
  )
  t.true(text.includes('; play starts on the next bar, and a tempo change'))
  for (const app of SYNC_APPS) {
    t.true(text.includes(app))
  }

  const synth = syncHelpText('tSynth', {
    starts: 'the loop starts on the next bar',
    more: 'Until then, the top line counts down the beats.',
  }).replaceAll(/\n\s+/gv, ' ')
  t.true(synth.includes('; the loop starts on the next bar, and'))
  t.true(synth.endsWith('Until then, the top line counts down the beats.'))
})

test('Settings names the flags, the file, the app’s own and the shared settings', (t) => {
  const text = settingsHelpText({
    file: '~/.config/tbass/settings.json',
    flags: ['output', 'stream', 'latency'],
    more: '"exportFolder" sets where exports go.',
  })
  const flat = text.replaceAll(/\n\s+/gv, ' ')
  t.true(
    flat.startsWith(
      '  Settings Defaults for --output, --stream and --latency can be kept in ~/.config/tbass/settings.json as JSON, e.g. {"output": "sox", "latency": 0.06}. "exportFolder" sets where exports go. "theme"'
    )
  )
  t.true(flat.includes('"playerBuffer" (1-4)'))
  t.true(
    flat.includes(
      '"keys" changes which key does a shared action, e.g. {"keys": {"record": "Ctrl+R"}}. This help lists the default keys.'
    )
  )
  const own = settingsHelpText({
    file: 'f',
    flags: ['output'],
    keysExample: { action: 'loop', key: 'Ctrl+L' },
  }).replaceAll(/\n\s+/gv, ' ')
  t.true(own.includes('e.g. {"keys": {"loop": "Ctrl+L"}}.'))
  t.false(own.includes('record'))
  t.true(flat.endsWith('Flags typed on the command line win.'))
  const bare = settingsHelpText({
    file: 'f',
    flags: ['output'],
    theme: false,
    playerBuffer: false,
    keys: false,
  }).replaceAll(/\n\s+/gv, ' ')
  t.false(bare.includes('theme'))
  t.false(bare.includes('playerBuffer'))
  t.false(bare.includes('"keys"'))
})

test('key releases name the terminals that report them', (t) => {
  const text = keyReleaseHelpText(
    'Holding notes',
    'A note sounds for as long as you hold its key in'
  ).replaceAll(/\n\s+/gv, ' ')
  t.is(
    text,
    '  Holding notes A note sounds for as long as you hold its key in a terminal that reports key releases (kitty keyboard protocol): kitty, Ghostty, WezTerm, iTerm2, Alacritty, foot, Windows Terminal 1.25+ or VS Code. Elsewhere releases are estimated.'
  )
})

test('the keys, as the apps wrote them, and long keys on their own line', (t) => {
  t.is(
    keysHelpText([
      ['Play', [['Space', 'play / stop'], { keys: 'Enter', label: 'record' }]],
      { title: 'Screens', rows: [['Ctrl+C', 'quit']] },
    ]),
    [
      '',
      '  Keys: play',
      '    Space            play / stop',
      '    Enter            record',
      '',
      '  Keys: screens',
      '    Ctrl+C           quit',
    ].join('\n')
  )
  t.is(
    keyHelpLine('Shift+1 to Shift+4', 'keep the patch'),
    '    Shift+1 to Shift+4\n                     keep the patch'
  )
  t.is(keyHelpLine('S', 'save', 20), `    S${' '.repeat(19)}save`)
})

test('a path with spaces stays on one line', (t) => {
  const file = '~/Library/Application Support/tbass/settings.json'
  const text = settingsHelpText({
    file,
    flags: ['output', 'stream', 'latency', 'undo', 'count-in', 'tempo'],
  })
  t.true(text.split('\n').some((line) => line.includes(file)))
  t.false(text.includes('\u{A0}'))
  t.is(
    helpParagraph('P', `aaa ${keepWhole('b c d')}`, 10),
    '  P\n    aaa\n    b c d'
  )
})

test('the other apps that sync, for the --sync flag', (t) => {
  t.is(syncPartnersText('tBass'), 'tPiano, tDrums, tBand or tSynth')
  t.is(
    syncPartnersText('tBass', { self: true }),
    'tPiano, tDrums, tBand, tSynth or a second tBass'
  )
})

test('the keys sentence says whether the help follows the keys setting', (t) => {
  const flat = (boundKeys: boolean) =>
    settingsHelpText({ file: 'f', flags: ['output'], boundKeys }).replaceAll(
      /\n\s+/gv,
      ' '
    )
  t.true(flat(false).includes('This help lists the default keys.'))
  t.true(flat(true).includes('This help lists the keys as it sets them.'))
})

/**
The help `boundKeysHelp` builds from a settings file holding `content`
(none: no file), and the texts it built.
*/
const boundHelp = (t: Teardown, content?: string) => {
  const folder = temporaryFolder('tsoundkit-help-', t)
  const file = path.join(folder, 'settings.json')
  if (content !== undefined) {
    fs.writeFileSync(file, content)
  }

  const map = keyMap({})
  const built: string[] = []
  const help = boundKeysHelp(
    map,
    {
      file,
      app: 'tBass',
      own: { note: { keys: [{ char: 'a' }], label: 'play a note' } },
    },
    (keys) => {
      const text = keysHelpText([
        [
          'Loop',
          [
            ['Space', 'play / stop'],
            [actionKeyLabel(keys, 'record'), 'record'],
          ],
        ],
      ])
      built.push(text)
      return `\n  Usage\n    $ tbass\n${text}\n`
    }
  )
  return { help, built, file }
}

test('boundKeysHelp builds the help only when asked, with the keys bound', (t) => {
  const { help, built } = boundHelp(t, '{"keys": {"record": "Ctrl+R"}}')
  t.deepEqual(built, [])
  const text = help()
  t.true(text.includes('    Ctrl+R           record'))
  t.false(text.includes('!'))
})

test('boundKeysHelp with no settings file lists the default keys', (t) => {
  const text = boundHelp(t).help()
  t.true(text.includes('    Enter            record'))
  t.false(text.includes('!'))
})

test('a settings file that is not JSON gives the defaults and one line', (t) => {
  const { help, file } = boundHelp(t, '{"keys": ')
  const text = help()
  t.true(text.includes('    Enter            record'))
  t.true(
    text.endsWith(
      `\n\n  ! ${file} isn't valid JSON, so it was skipped. This help lists the default keys.\n`
    )
  )
})

test('a keys setting of the wrong shape gives the defaults and one line', (t) => {
  const text = boundHelp(t, '{"keys": {"record": 5}}').help()
  t.true(text.includes('    Enter            record'))
  t.regex(text, /\n {2}! "keys" in .* This help lists the default keys\.\n$/v)
})

test('a binding the app turns down keeps its key, and says why', (t) => {
  const text = boundHelp(t, '{"keys": {"record": "a"}}').help()
  t.true(text.includes('    Enter            record'))
  t.regex(text, /\n {2}! "keys" in .*record can't be on A.*\n$/v)
})
