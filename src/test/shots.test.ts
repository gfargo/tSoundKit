import { spawn } from 'node:child_process'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'ava'
import { fxAddress } from '../fx-protocol.js'
import { configDirectory } from '../settings.js'
import {
  ffmpegReadsSvg,
  frameHold,
  hidePaths,
  kittySequence,
  parseKey,
  parseScreen,
  pickScenes,
  pickSvgDecoder,
  prepareScene,
  readShotsArguments,
  removeWhenSettled,
  renderSvg,
  runParent,
  type Scene,
  sceneEnvironment,
  sceneFile,
  sceneFolders,
  scenesProblems,
  sessionName,
  SILENT_PLAYER_SCRIPT,
  socketProblem,
  svgToPngCommand,
  trimScreen,
  waitForExit,
  writeSilentPlayers,
} from '../shots.js'
import { syncAddress } from '../sync.js'

const temporaryFolder = (t: { teardown: (function_: () => void) => void }) => {
  const created = fs.mkdtempSync(path.join(runParent(), 'tsk-test-'))
  const folder = fs.realpathSync(created)
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return folder
}

// Reading scenes.

test('reads keys with their modifiers, held and let go', (t) => {
  t.deepEqual(parseKey('a'), {
    name: 'a',
    shift: false,
    alt: false,
    ctrl: false,
    held: false,
    release: false,
  })
  t.like(parseKey('S-/'), { name: '/', shift: true })
  t.like(parseKey('C-M-Up'), { name: 'Up', ctrl: true, alt: true })
  t.like(parseKey('+d'), { name: 'd', held: true, release: false })
  t.like(parseKey('-d'), { name: 'd', held: false, release: true })
  // A lone plus or minus is the key itself.
  t.like(parseKey('+'), { name: '+', held: false })
  t.like(parseKey('-'), { name: '-', release: false })
  t.is(parseKey('Enterr'), undefined)
  t.is(parseKey('ab'), undefined)
})

test('reads frames and how long they show', (t) => {
  t.is(frameHold('frame'), 150)
  t.is(frameHold('frame:900'), 900)
  t.is(frameHold('frames'), undefined)
  t.is(frameHold('frame:'), undefined)
  t.is(frameHold('f'), undefined)
})

test('names a scene by the file it makes', (t) => {
  t.is(sceneFile({ name: 'tfx-rack' }), 'tfx-rack.svg')
  t.is(sceneFile({ name: 'tfx-demo.gif' }), 'tfx-demo.gif')
  t.is(sessionName('tfx', { name: 'tfx-demo.gif' }), 'tfx-tfx-demo-gif')
})

const good = (scenes: unknown[]) => ({ APP: 'tfx', SCENES: scenes })

test('a scenes file the engine can take has no problems', (t) => {
  t.deepEqual(
    scenesProblems(
      good([
        {
          name: 'tfx-demo.gif',
          size: [80, 22],
          args: ['--demo'],
          start: 2500,
          keys: ['frame:900', 'Down', 'S-/', 160, 'frame'],
        },
        {
          name: 'tfx-looks',
          size: [100, 9],
          keys: [],
          sound: false,
          trim: true,
          title: 'tfx looks',
        },
        {
          name: 'held',
          size: [80, 24],
          kitty: true,
          keys: ['+d', 900, '-d'],
          files: { 'config/tfx/settings.json': { look: 'dub' } },
        },
      ])
    ),
    []
  )
})

test('says what is wrong with a scenes file', (t) => {
  const problems = scenesProblems({
    APP: 'not an app',
    OUTPUT: 3,
    SCENES: [
      { name: 'a', size: [80], keys: ['Enterr', -5, 'frame:x'] },
      { name: 'a', size: [80, 24], caption: 'A', wait: 1.5 },
      { name: 'b.gif', size: [80, 24], keys: ['Space'] },
      { name: 'c', size: [80, 24], keys: ['+d'] },
      { name: 'd', size: [80, 24], files: { '../outside': 'x' } },
      'scene',
      { size: [80, 24] },
    ],
  })
  const has = (text: string) => {
    t.true(
      problems.some((problem) => problem.includes(text)),
      `${text} in ${problems.join('\n')}`
    )
  }

  has('APP should be')
  has('OUTPUT should be')
  has('Scene a: size should be [columns, rows]')
  has('"Enterr" isn\'t a key')
  has("-5 isn't a wait")
  has('"frame:x" isn\'t a frame')
  has('Scene a makes a.svg, as scene 1 does')
  has('no scene field is called caption')
  has('wait should be whole milliseconds')
  has('Scene b.gif is a GIF but takes no frames')
  has('"+d" holds or lets go of a key, which needs kitty: true')
  has("../outside should be a path inside the scene's folder")
  has("Scene 6 isn't an object")
  has('Scene 7 has no name')
  t.deepEqual(scenesProblems({ APP: 'tfx', SCENES: [] }), [
    'SCENES should be a list of scenes, with at least one',
  ])
})

test('picks the scenes asked for, by name or file', (t) => {
  const scenes: Scene[] = [
    { name: 'one', size: [1, 1] },
    { name: 'two.gif', size: [1, 1] },
  ]
  t.deepEqual(pickScenes(scenes, []), { chosen: scenes, unknown: [] })
  t.deepEqual(pickScenes(scenes, ['one.svg', 'two.gif', 'three']), {
    chosen: scenes,
    unknown: ['three'],
  })
})

test('reads the command line', (t) => {
  t.deepEqual(readShotsArguments([]), {
    file: path.join('scripts', 'scenes.mjs'),
    only: [],
  })
  t.deepEqual(readShotsArguments(['tfx-rack']), {
    file: path.join('scripts', 'scenes.mjs'),
    only: ['tfx-rack'],
  })
  t.deepEqual(readShotsArguments(['shots/scenes.mjs', 'tfx-demo.gif']), {
    file: 'shots/scenes.mjs',
    only: ['tfx-demo.gif'],
  })
})

// Keeping each scene to itself.

test('a scene has its own home, config, runtime and temp folders', (t) => {
  const folders = sceneFolders('/tmp/tsk-shots-abc123', 4, 'tfx-rack')
  const environment = sceneEnvironment(folders, {
    PATH: '/usr/bin',
    HOME: '/Users/me',
    XDG_RUNTIME_DIR: '/run/user/501',
    XDG_CONFIG_HOME: '/Users/me/.config',
    TSOUNDKIT_CONFIG_DIR: '/Users/me/profile',
    TSOUNDKIT_SLICES_DIR: '/Users/me/slices',
    TPIANO_PLAYER: 'afplay',
    TMPDIR: '/var/folders/xy/T/',
    LANG: 'en_GB.UTF-8',
  })
  t.deepEqual(environment, {
    HOME: '/tmp/tsk-shots-abc123/homes/tfx-rack',
    TSOUNDKIT_UPDATES: 'off',
    TSOUNDKIT_MAC_PLAYER: 'off',
    XDG_CONFIG_HOME: '/tmp/tsk-shots-abc123/homes/tfx-rack/config',
    XDG_DATA_HOME: '/tmp/tsk-shots-abc123/homes/tfx-rack/data',
    XDG_STATE_HOME: '/tmp/tsk-shots-abc123/homes/tfx-rack/state',
    XDG_CACHE_HOME: '/tmp/tsk-shots-abc123/homes/tfx-rack/cache',
    XDG_RUNTIME_DIR: '/tmp/tsk-shots-abc123/r4',
    TMPDIR: '/tmp/tsk-shots-abc123/r4',
    TERM: 'xterm-256color',
    PATH: `/tmp/tsk-shots-abc123/players${path.delimiter}/usr/bin`,
    LANG: 'en_GB.UTF-8',
  })
  t.is(sceneEnvironment(folders, {})['LANG'], 'en_US.UTF-8')
})

test("a scene's tFx, sync and settings places are its own", (t) => {
  const run = temporaryFolder(t)
  const folders = sceneFolders(run, 0, 'tband-help')
  const configHome = prepareScene(
    'tband',
    { name: 'tband-help', size: [80, 24], files: { 'hum.wav': 'RIFF' } },
    folders
  )
  const environment = sceneEnvironment(folders)
  t.is(fxAddress('darwin', environment), path.join(folders.runtime, 'tfx.sock'))
  t.is(
    syncAddress('darwin', environment),
    path.join(folders.runtime, 'tsoundkit-sync.sock')
  )
  t.is(
    configDirectory('tband', { environment, platform: 'darwin' }),
    path.join(configHome, 'tband')
  )
  t.true(fs.statSync(path.join(configHome, 'tband')).isDirectory())
  t.is(fs.readFileSync(path.join(folders.home, 'hum.wav'), 'utf8'), 'RIFF')
  t.is(fs.statSync(folders.runtime).mode & 0o777, 0o700)
  for (const socket of ['tfx.sock', 'tsoundkit-sync.sock']) {
    t.true(Buffer.byteLength(path.join(folders.runtime, socket)) <= 103)
  }
})

test('JSON files are written as JSON, bytes as they are', (t) => {
  const run = temporaryFolder(t)
  const folders = sceneFolders(run, 1, 'tband-loop')
  prepareScene(
    'tband',
    {
      name: 'tband-loop',
      size: [80, 24],
      files: {
        'config/tband/songs/a.json': { tempo: 96 },
        'b.bin': Uint8Array.from([1, 2, 3]),
      },
    },
    folders
  )
  const song = fs.readFileSync(
    path.join(folders.home, 'config/tband/songs/a.json'),
    'utf8'
  )
  t.deepEqual(JSON.parse(song), { tempo: 96 })
  t.deepEqual([...fs.readFileSync(path.join(folders.home, 'b.bin'))], [1, 2, 3])
})

test("a long temp folder is swapped for /tmp, so sockets fit macOS's limit", (t) => {
  const macTemporary =
    '/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/a-much-longer-folder-than-usual'
  t.is(runParent(macTemporary, 'darwin'), '/tmp')
  t.is(runParent('/tmp', 'darwin'), '/tmp')
  t.is(runParent('/var/folders/zz/abc/T', 'darwin'), '/var/folders/zz/abc/T')
  t.is(socketProblem('/tmp/tsk-shots-abc123/r12'), undefined)
  t.regex(
    socketProblem(`/tmp/${'x'.repeat(90)}`) ?? '',
    /too long a path for a socket: 115 bytes/v
  )
})

test("the silent players read and drop what they're given", (t) => {
  const run = temporaryFolder(t)
  const sox = writeSilentPlayers(path.join(run, 'players'))
  t.is(sox, path.join(run, 'players', 'sox'))
  for (const name of ['sox', 'play', 'ffplay', 'aplay', 'afplay', 'pacat']) {
    const file = path.join(run, 'players', name)
    t.is(fs.readFileSync(file, 'utf8'), SILENT_PLAYER_SCRIPT)
    t.truthy(fs.statSync(file).mode & 0o100)
  }
})

test("paths of the scene's folders read as the places they stand for", (t) => {
  t.is(
    hidePaths('Saved to /r/homes/s/config/tfx/a.json from /r/homes/s', {
      home: '/r/homes/s',
      configHome: '/r/homes/s/config',
    }),
    'Saved to ~/.config/tfx/a.json from ~'
  )
})

// Cleaning up.

test('waits for processes to end, and says which are still running', async (t) => {
  const alive = new Set([1, 2])
  setTimeout(() => {
    alive.delete(1)
  }, 30)
  const left = await waitForExit([1, 2], {
    timeoutMs: 200,
    everyMs: 10,
    isAlive: (pid) => alive.has(pid),
  })
  t.deepEqual(left, [2])
  t.deepEqual(await waitForExit([], { timeoutMs: 10 }), [])
})

test('waits for a real process to quit', async (t) => {
  const child = spawn('sleep', ['5'])
  t.deepEqual(await waitForExit([child.pid!], { timeoutMs: 50 }), [child.pid!])
  child.kill()
  t.deepEqual(await waitForExit([child.pid!], { timeoutMs: 2000 }), [])
})

test("doesn't remove a folder until the app saving in it has quit", async (t) => {
  const run = temporaryFolder(t)
  const folder = path.join(run, 'run')
  fs.mkdirSync(folder)
  // An app that saves into its folder as it quits, a moment after it's told.
  const save = path.join(folder, 'homes', 'scene', 'config', 'settings.json')
  const child = spawn(
    process.execPath,
    [
      '-e',
      `process.on('SIGTERM', () => setTimeout(() => {
        require('node:fs').mkdirSync(require('node:path').dirname(${JSON.stringify(save)}), { recursive: true })
        require('node:fs').writeFileSync(${JSON.stringify(save)}, '{}')
        process.exit(0)
      }, 300)); setInterval(() => {}, 1000)`,
    ],
    { stdio: 'ignore' }
  )
  const exited = new Promise((resolve) => {
    child.once('exit', resolve)
  })
  await new Promise((resolve) => {
    child.once('spawn', resolve)
  })
  await new Promise((resolve) => {
    setTimeout(resolve, 200)
  })
  child.kill('SIGTERM')
  const gone = await removeWhenSettled(folder, {
    pids: [child.pid!],
    settleMs: 20,
  })
  t.true(gone)
  t.false(fs.existsSync(folder))
  // It did save, before the folder was removed.
  t.is(await exited, 0)
})

test('stops an app that will not quit, then removes its folder', async (t) => {
  const run = temporaryFolder(t)
  const folder = path.join(run, 'run')
  fs.mkdirSync(folder)
  const alive = new Set([7])
  const killed: number[] = []
  const gone = await removeWhenSettled(folder, {
    pids: [7],
    timeoutMs: 30,
    everyMs: 5,
    settleMs: 5,
    isAlive: (pid) => alive.has(pid),
    kill(pid) {
      killed.push(pid)
      alive.delete(pid)
    },
  })
  t.true(gone)
  t.deepEqual(killed, [7])
})

// Making GIFs.

test('draws SVG frames with ffmpeg when it can, else rsvg-convert', (t) => {
  const withRsvg =
    ' V....D librsvg              Librsvg rasterizer (codec svg)\n'
  const without =
    ' V....D png                  PNG (Portable Network Graphics) image\n'
  t.true(ffmpegReadsSvg(`Decoders:\n${without}${withRsvg}`))
  t.false(ffmpegReadsSvg(`Decoders:\n${without}`))
  t.deepEqual(pickSvgDecoder({ ffmpegDecoders: withRsvg, rsvgConvert: true }), {
    decoder: 'ffmpeg',
  })
  t.deepEqual(pickSvgDecoder({ ffmpegDecoders: without, rsvgConvert: true }), {
    decoder: 'rsvg-convert',
  })
  const neither = pickSvgDecoder({
    ffmpegDecoders: without,
    rsvgConvert: false,
  })
  t.true('problem' in neither)
  t.regex(
    'problem' in neither ? neither.problem : '',
    /no SVG decoder.*rsvg-convert/v
  )
  const noFfmpeg = pickSvgDecoder({
    ffmpegDecoders: undefined,
    rsvgConvert: true,
  })
  t.regex('problem' in noFfmpeg ? noFfmpeg.problem : '', /need ffmpeg/v)
  t.deepEqual(svgToPngCommand('rsvg-convert', 'a.svg', 'a.png', 960), [
    'rsvg-convert',
    ['-w', '960', 'a.svg', '-o', 'a.png'],
  ])
  t.deepEqual(svgToPngCommand('ffmpeg', 'a.svg', 'a.png', 960), [
    'ffmpeg',
    ['-v', 'error', '-y', '-width', '960', '-i', 'a.svg', 'a.png'],
  ])
})

// Drawing.

test('sends keys as the kitty keyboard protocol does', (t) => {
  const key = { name: 'a', shift: false, alt: false, ctrl: false }
  t.is(kittySequence(key, 1), '\u{1B}[97;1:1u')
  t.is(kittySequence({ ...key, name: 'Up', shift: true }, 3), '\u{1B}[1;2:3A')
  t.is(
    kittySequence({ ...key, name: 'Enter', ctrl: true }, 1),
    '\u{1B}[13;5:1u'
  )
})

test('reads colors and styles from a captured screen', (t) => {
  const screen = parseScreen(
    '\u{1B}[1;31mab\u{1B}[0m c\n\u{1B}[48;5;196m x',
    [4, 3]
  )
  t.is(screen.length, 3)
  t.is(screen[0]![0]!.character, 'a')
  t.like(screen[0]![0]!.style, { bold: true, fg: '#f38ba8' })
  t.like(screen[0]![3]!.style, { bold: false, fg: undefined })
  t.is(screen[1]![0]!.style.bg, '#ff0000')
  t.is(screen[2]!.map((cell) => cell.character).join(''), ' '.repeat(4))
})

test('trims blank edges and draws an SVG window', (t) => {
  const screen = parseScreen('\n  hi\n\n', [10, 4])
  const trimmed = trimScreen(screen)
  t.is(trimmed.length, 1)
  t.is(trimmed[0]!.length, 4)
  const svg = renderSvg(parseScreen('│a<b', [4, 1]), 'tfx & co')
  t.true(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="72"'))
  t.true(svg.includes('aria-label="tfx &amp; co"'))
  t.true(svg.includes('a&lt;b'))
  t.true(svg.includes('<path d="M22.5'))
})
