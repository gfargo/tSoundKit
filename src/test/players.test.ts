import process from 'node:process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  commandProblem,
  ffplayChannelArguments,
  ffplayProgress,
  filePlayers,
  installHint,
  isOnPath,
  MAC_PLAYER,
  MAC_PLAYER_VARIABLE,
  parseFilePlayer,
  parseStreamPlayer,
  splitCommand,
  soxProgress,
  soxReadBlock,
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

const fakePath = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-path-'))
  const empty = path.join(folder, 'empty')
  const bin = path.join(folder, 'ffmpeg bin')
  fs.mkdirSync(empty)
  fs.mkdirSync(bin)
  for (const name of ['ffplay.exe', 'pacat']) {
    fs.writeFileSync(path.join(bin, name), '')
    fs.chmodSync(path.join(bin, name), 0o755)
  }

  return { empty, bin }
}

/**
An environment from name and value pairs, spelled as the platform does.
*/
const variables = (...pairs: Array<[string, string]>) =>
  Object.fromEntries(pairs)

test('a command is found on a Windows PATH', (t) => {
  const { empty, bin } = fakePath()
  const environment = variables(
    ['PATH', `${empty};"${bin}"`],
    ['PATHEXT', '.COM;.EXE;.BAT']
  )
  t.true(isOnPath('ffplay', environment, 'win32'))
  t.true(isOnPath('ffplay.exe', environment, 'win32'))
  t.false(isOnPath('sox', environment, 'win32'))
  // Windows spells it Path, and a copy of the environment keeps that.
  const copied = variables(['Path', bin], ['PATHEXT', '.EXE'])
  t.true(isOnPath('ffplay', copied, 'win32'))
  t.true(isOnPath('ffplay', variables(['Path', bin]), 'win32'))
})

test('a command is found on a macOS or Linux PATH', (t) => {
  const { empty, bin } = fakePath()
  const environment = variables(['PATH', [empty, bin].join(path.delimiter)])
  t.true(isOnPath('pacat', environment, 'linux'))
  t.false(isOnPath('ffplay', environment, 'linux'))
  t.false(isOnPath('pacat', variables(['PATH', empty]), 'linux'))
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
  const [, sox, ffplay] = streamPlayers('darwin')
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

test('SoX says how much input it reads at once, which grows with its buffer', (t) => {
  const blockOf = (
    platform: NodeJS.Platform,
    rate: number,
    bufferScale?: number
  ) =>
    streamPlayers(platform, 'tTest', { bufferScale })
      .find((player) => player.name === 'sox')
      ?.readBlock?.(rate, 2)
  // Two reads of 2048 samples: 2048 stereo frames.
  t.is(blockOf('darwin', 22_050), 2048 / 22_050)
  t.is(blockOf('darwin', 44_100), 2048 / 44_100)
  t.is(blockOf('darwin', 22_050, 2), 4096 / 22_050)
  t.is(blockOf('linux', 44_100), 512 / 44_100)
  t.is(soxReadBlock(1000, 1000, 1), 2)
  // The others read what is there.
  t.true(
    streamPlayers('linux')
      .filter((player) => player.name !== 'sox')
      .every((player) => player.readBlock === undefined)
  )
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

test('bufferScale makes each player hold more, and counts the delay', (t) => {
  const argumentAfter = (playerArguments: string[], flag: string) =>
    playerArguments[playerArguments.indexOf(flag) + 1]
  const linux = streamPlayers('linux', 'tTest', { bufferScale: 2 })
  const byName = (name: string) => linux.find((player) => player.name === name)!
  t.true(byName('pacat').args(44_100, 2).includes('--latency-msec=60'))
  t.is(byName('pacat').latency, 0.06)
  t.true(byName('aplay').args(44_100, 2).includes('--buffer-time=100000'))
  t.is(byName('aplay').latency, 0.1)
  t.is(argumentAfter(byName('sox').args(44_100, 2), '--buffer'), '1024')
  t.is(byName('sox').latency, 0.1)
  t.is(byName('ffplay').latency, 0.1)
  const mac = streamPlayers('darwin', 'tTest', { bufferScale: 1.5 })
  t.is(argumentAfter(mac[1]!.args(44_100, 2), '--buffer'), '3072')
  t.is(mac[0]!.name, 'coreaudio')
  t.is(mac[0]!.readBlock?.(44_100, 2), 0.025)
})

test('bufferScale stays between 1 and 8', (t) => {
  const pacatLatency = (bufferScale: number) =>
    streamPlayers('linux', 'tTest', { bufferScale })[0]?.latency
  t.is(pacatLatency(0.1), 0.03)
  t.is(pacatLatency(NaN), 0.03)
  t.is(pacatLatency(100), 0.24)
  t.true(
    streamPlayers('linux', 'tTest', { bufferScale: 100 })[0]
      ?.args(44_100, 2)
      .includes('--latency-msec=240')
  )
})

const soxOn = (
  platform: NodeJS.Platform,
  installed: readonly string[]
): { command: string; args: string[] } => {
  const sox = streamPlayers(platform, 'tTest', {
    isInstalled: (command) => installed.includes(command),
  }).find((player) => player.name === 'sox')!
  return { command: sox.command, args: sox.args(44_100, 2) }
}

test('SoX on Windows plays through sox -d where there is no play', (t) => {
  const { command, args: playerArguments } = soxOn('win32', ['sox'])
  t.is(command, 'sox')
  t.deepEqual(playerArguments, [
    '--buffer',
    '512',
    '-V1',
    '-S',
    '--ignore-length',
    '-t',
    'raw',
    '-r',
    '44100',
    '-e',
    'signed-integer',
    '-b',
    '16',
    '--endian',
    'little',
    '-c',
    '2',
    '-',
    '-d',
  ])
})

test('SoX on Windows keeps play where it is installed', (t) => {
  for (const installed of [['play', 'sox'], ['play'], []]) {
    const { command, args: playerArguments } = soxOn('win32', installed)
    const message = installed.join(', ')
    t.is(command, 'play', message)
    t.is(playerArguments.at(-1), '-', message)
  }
})

test('SoX elsewhere is always play, with no -d', (t) => {
  for (const platform of ['darwin', 'linux'] as const) {
    const { command, args: playerArguments } = soxOn(platform, ['sox'])
    t.is(command, 'play', `on ${platform}`)
    t.false(playerArguments.includes('-d'), `on ${platform}`)
  }
})

test('sox -d keeps the bigger buffer it is given', (t) => {
  const sox = streamPlayers('win32', 'tTest', {
    bufferScale: 2,
    isInstalled: (command) => command === 'sox',
  }).find((player) => player.name === 'sox')!
  const playerArguments = sox.args(48_000, 1)
  t.is(playerArguments[playerArguments.indexOf('--buffer') + 1], '1024')
  t.deepEqual(playerArguments.slice(-2), ['-', '-d'])
})

test('SoX on Windows is found on a Windows PATH without play', (t) => {
  const { bin } = fakePath()
  fs.writeFileSync(path.join(bin, 'sox.exe'), '')
  fs.chmodSync(path.join(bin, 'sox.exe'), 0o755)
  const environment = variables(['PATH', bin], ['PATHEXT', '.EXE'])
  t.is(
    streamPlayers('win32', 'tTest', {
      isInstalled: (command) => isOnPath(command, environment, 'win32'),
    }).find((player) => player.name === 'sox')?.command,
    'sox'
  )
})

test('the Windows install advice names FFmpeg first', (t) => {
  t.is(
    installHint('tTest', 'win32'),
    'Install FFmpeg (winget install ffmpeg) or SoX (winget install sox) and put it on your PATH to hear tTest.'
  )
})

test('a Mac tries its own player first, then SoX and ffplay', (t) => {
  const [own, ...others] = streamPlayers('darwin')
  t.deepEqual(
    others.map((each) => each.name),
    ['sox', 'ffplay']
  )
  t.is(own?.command, MAC_PLAYER)
  t.true(own?.closesItself)
  t.true(others.every((each) => each.closesItself !== true))
  t.deepEqual(own?.progress?.('played 12.345'), { readSeconds: 12.345 })
  t.is(own?.progress?.("can't open the sound device (error -50)"), undefined)
  // It ships ready to run.
  t.true(isOnPath(MAC_PLAYER))
  // Under gaps it keeps twice as much ahead, then four times, and no more.
  const [, bigger] = [own, own?.roomier?.()]
  t.is(bigger?.readBlock?.(44_100, 2), 0.05)
  t.is(bigger?.roomier?.().roomier, undefined)
})

test.serial('TSOUNDKIT_MAC_PLAYER=off leaves it out, for silent tests', (t) => {
  process.env[MAC_PLAYER_VARIABLE] = 'off'
  t.teardown(() => {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- as it was
    delete process.env[MAC_PLAYER_VARIABLE]
  })
  t.is(streamPlayers('darwin')[0]?.name, 'sox')
})
