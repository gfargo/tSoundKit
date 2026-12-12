import test from 'ava'
import {
  commandProblem,
  ffplayChannelArguments,
  ffplayProgress,
  filePlayers,
  installHint,
  parseFilePlayer,
  parseStreamPlayer,
  splitCommand,
  soxProgress,
  streamPlayers,
  unavailablePlayer,
} from '../players.js'

test('players are chosen per platform', (t) => {
  t.deepEqual(
    streamPlayers('linux').map((player) => player.name),
    ['pacat', 'aplay', 'sox', 'ffplay']
  )
  t.true(filePlayers('darwin').some((player) => player.name === 'afplay'))
  t.true(
    filePlayers('win32').some((player) => player.command.includes('powershell'))
  )
})

test('custom player commands take placeholders', (t) => {
  const file = parseFilePlayer('mpv --really-quiet {file}')
  t.is(file?.command, 'mpv')
  t.deepEqual(file?.args('/tmp/a.wav'), ['--really-quiet', '/tmp/a.wav'])
  t.deepEqual(parseFilePlayer('afplay')?.args('x.wav'), ['x.wav'])
  const stream = parseStreamPlayer('mystream -r {rate} -c {channels}')
  t.deepEqual(stream?.args(48_000, 2), ['-r', '48000', '-c', '2'])
  t.is(parseFilePlayer(' '.repeat(3)), undefined)
})

test('reads the progress SoX and ffplay print', (t) => {
  t.deepEqual(
    soxProgress(
      'In:0.00% 00:00:01.23 [00:00:00.00] Out:27.1k [      |      ]        Clip:0    '
    ),
    { readSeconds: 1.23 }
  )
  t.deepEqual(soxProgress('In:0.00% 01:02:03.50 [00:00:00.00] Out:0'), {
    readSeconds: 3723.5,
  })
  t.is(soxProgress('  Encoding: Signed PCM'), undefined)
  t.is(soxProgress('play FAIL sox: no default audio device'), undefined)
  t.deepEqual(
    ffplayProgress(
      '   1.23 M-A:  0.000 fd=   0 aq=   12KB vq=    0KB sq=    0B f=0/0   '
    ),
    { playingSeconds: 1.23 }
  )
  t.deepEqual(
    ffplayProgress(
      '    nan M-A:    nan fd=   0 aq=    0KB vq=    0KB sq=    0B f=0/0'
    ),
    { queuedBytes: 0 }
  )
  t.is(ffplayProgress('pipe:: Invalid data found'), undefined)
  // Both players are asked to report progress, or there'd be none to read.
  const [sox, ffplay] = streamPlayers('darwin')
  t.true(sox?.args(44_100, 2).includes('-S'))
  t.false(sox?.args(44_100, 2).includes('-q'))
  t.true(ffplay?.args(44_100, 2).includes('-stats'))
})

test('ffplay gets its channel count the way its version takes it', (t) => {
  const newer = [
    'pcm demuxer AVOptions:',
    '  -sample_rate       <int>        .D.........',
    '  -channels          <int>        .D........P',
    '  -ch_layout         <channel_layout> .D.........',
  ].join('\n')
  const older = [
    'pcm demuxer AVOptions:',
    '  -sample_rate       <int>        .D.........',
    '  -channels          <int>        .D.........',
  ].join('\n')
  t.deepEqual(ffplayChannelArguments(newer, 2), ['-ch_layout', 'stereo'])
  t.deepEqual(ffplayChannelArguments(newer, 1), ['-ch_layout', 'mono'])
  t.deepEqual(ffplayChannelArguments(older, 2), ['-channels', '2'])
  // With no help to go on, the current way.
  t.deepEqual(ffplayChannelArguments('', 2), ['-ch_layout', 'stereo'])
})

test('custom commands keep quoted words and backslash-escaped spaces together', (t) => {
  t.deepEqual(splitCommand(`sh -c 'cat > /dev/null'`), [
    'sh',
    '-c',
    'cat > /dev/null',
  ])
  t.deepEqual(splitCommand('"/Applications/My Player/play" -q'), [
    '/Applications/My Player/play',
    '-q',
  ])
  t.deepEqual(splitCommand(String.raw`/opt/my\ player "say \"hi\""`), [
    '/opt/my player',
    'say "hi"',
  ])
  t.deepEqual(splitCommand(String.raw`C:\Tools\mpv.exe {file}`), [
    String.raw`C:\Tools\mpv.exe`,
    '{file}',
  ])
  t.deepEqual(splitCommand(`  a  ''  b `), ['a', '', 'b'])
})

test('{file} is replaced inside a word too', (t) => {
  const player = parseFilePlayer('"/opt/my player" --audio-file={file} -q')!
  t.is(player.command, '/opt/my player')
  t.deepEqual(player.args('x.wav'), ['--audio-file=x.wav', '-q'])
})

test('splits on spaces', (t) => {
  t.deepEqual(splitCommand('  mpv   --really-quiet {file} '), [
    'mpv',
    '--really-quiet',
    '{file}',
  ])
})

test('quotes keep spaces inside a word', (t) => {
  t.deepEqual(splitCommand(`"/My Apps/play er" --title='a b' "" x`), [
    '/My Apps/play er',
    '--title=a b',
    '',
    'x',
  ])
})

test('a backslash makes the next quote or space plain', (t) => {
  t.deepEqual(splitCommand(String.raw`say \"hi\" a\ b`), ['say', '"hi"', 'a b'])
})

test('other backslashes are kept, for Windows paths', (t) => {
  t.deepEqual(splitCommand(String.raw`C:\Tools\mpv.exe \\server\share`), [
    String.raw`C:\Tools\mpv.exe`,
    String.raw`\\server\share`,
  ])
})

test('an unclosed quote is a problem', (t) => {
  t.throws(() => splitCommand('"mpv {file}'))
  t.is(
    commandProblem('--player', "'mpv {file}"),
    "--player has an unclosed ' quote"
  )
  t.is(commandProblem('--player', 'mpv {file}'), undefined)
  t.is(commandProblem('--player', undefined), undefined)
})

test('{file} can sit inside an argument', (t) => {
  const player = parseFilePlayer('"/opt/my player/run" --input={file} -q')!
  t.is(player.command, '/opt/my player/run')
  t.is(player.name, 'run')
  t.deepEqual(player.args('/tmp/a b.wav'), ['--input=/tmp/a b.wav', '-q'])
})

test('the file is appended when {file} is missing', (t) => {
  const player = parseFilePlayer('mpv --really-quiet')!
  t.deepEqual(player.args('/tmp/x.wav'), ['--really-quiet', '/tmp/x.wav'])
})

test('a quoted stream command keeps its words whole', (t) => {
  const player = parseStreamPlayer(
    'pacat --raw "--client-name=tPiano piano" --rate={rate}'
  )!
  t.deepEqual(player.args(44_100, 2), [
    '--raw',
    '--client-name=tPiano piano',
    '--rate=44100',
  ])
})

test('pacat names the app in the volume controls', (t) => {
  const [pacat] = streamPlayers('linux', 'tBand')
  t.is(pacat?.name, 'pacat')
  t.true(pacat?.args(44_100, 2).includes('--client-name=tBand'))
  t.true(
    streamPlayers('linux')[0]
      ?.args(44_100, 2)
      .includes('--client-name=tSoundKit')
  )
})

test('SoX keeps a bigger buffer on macOS, where it also feeds the device', (t) => {
  const bufferOf = (platform: NodeJS.Platform) => {
    const playerArguments =
      streamPlayers(platform)
        .find((player) => player.name === 'sox')
        ?.args(44_100, 2) ?? []
    return playerArguments[playerArguments.indexOf('--buffer') + 1]
  }

  t.is(bufferOf('darwin'), '2048')
  t.is(bufferOf('linux'), '512')
})

test('a player asked for by name says why it cannot be used', (t) => {
  const players = [...streamPlayers('linux', 'tTest'), ...filePlayers('linux')]
  const options = {
    appName: 'tTest',
    players,
    platform: 'linux' as const,
    available: (player: { name: string }) =>
      player.name === 'ffplay' || player.name === 'paplay',
  }
  t.is(unavailablePlayer('ffplay', options), undefined)
  t.is(unavailablePlayer('none', options), undefined)
  t.is(
    unavailablePlayer('sox', options),
    "sox isn't installed. Installed here: ffplay, paplay."
  )
  t.regex(
    unavailablePlayer('winamp', options) ?? '',
    /^winamp isn't a player tTest knows\. Try pacat, .*, none\.$/v
  )
  t.is(
    unavailablePlayer('sox', { ...options, available: () => false }),
    `sox isn't installed. ${installHint('tTest', 'linux')}`
  )
})
