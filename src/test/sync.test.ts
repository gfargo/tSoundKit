import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import {
  barSeconds,
  beatAt,
  isGrid,
  joinSync,
  nextBarAt,
  retempo,
  type SyncChange,
  type SyncLink,
  syncAddress,
  timeOfBeat,
} from '../sync.js'

const grid = { tempo: 120, beatsPerBar: 4, anchor: 10 }

test('bars and beats on the grid', (t) => {
  t.is(barSeconds(grid), 2)
  t.is(beatAt(grid, 11), 2)
  t.is(timeOfBeat(grid, 6), 13)
  t.is(nextBarAt(grid, 10), 10)
  t.is(nextBarAt(grid, 10.1), 12)
  t.is(nextBarAt(grid, 11.9, 0.5), 14)
  t.is(nextBarAt(grid, 3), 4)
})

test('a time on a bar before the anchor is on that bar', (t) => {
  t.is(nextBarAt(grid, 4), 4)
  t.is(nextBarAt(grid, 8), 8)
  t.is(nextBarAt(grid, 7.5, 0.5), 8)
  t.is(nextBarAt(grid, 4 - 1e-13), 4)
  t.is(nextBarAt(grid, 4.1), 6)
  t.is(nextBarAt(grid, -99), -98)
})

test('a new tempo keeps the beat where it is', (t) => {
  const faster = retempo(grid, 240, 13)
  t.is(faster.tempo, 240)
  t.is(beatAt(faster, 13), 6)
  t.is(timeOfBeat(faster, 8), 13.5)
  t.is(retempo(grid, 1000, 0).tempo, 300)
})

test('only a sound grid is taken from the socket', (t) => {
  t.true(isGrid(grid))
  t.false(isGrid({ ...grid, tempo: 0 }))
  t.false(isGrid({ ...grid, beatsPerBar: 2.5 }))
  t.false(isGrid({ ...grid, anchor: Infinity }))
  t.false(isGrid('grid'))
})

test('the address is per user', (t) => {
  t.true(syncAddress('linux', {}).endsWith('.sock'))
  t.is(path.dirname(syncAddress('linux', {})), os.tmpdir())
  t.regex(syncAddress('win32'), /^\\\\\.\\pipe\\tsoundkit-sync-/v)
})

const runtimeFolder = (folder: string) =>
  syncAddress('linux', Object.fromEntries([['XDG_RUNTIME_DIR', folder]]))

test("the address is in the user's runtime folder when there is one", (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-run-'))
  t.is(runtimeFolder(folder), path.join(folder, 'tsoundkit-sync.sock'))
  // Not an absolute path to a folder that is there: the temp folder.
  t.is(path.dirname(runtimeFolder('run/user')), os.tmpdir())
  const gone = path.join(folder, 'gone')
  t.is(path.dirname(runtimeFolder(gone)), os.tmpdir())
})

const address = (name: string): string => {
  if (process.platform === 'win32') {
    return String.raw`\\.\pipe\tsoundkit-sync-test-${name}-${process.pid}`
  }

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-'))
  return path.join(folder, 's.sock')
}

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 100 && !check(); tries++) {
    // eslint-disable-next-line no-await-in-loop -- polling a socket
    await wait(10)
  }
}

const close = (...links: SyncLink[]) => {
  for (const link of links) {
    link.close()
  }
}

test.serial(
  'the first app leads and the next one follows its grid',
  async (t) => {
    const where = address('follow')
    const drums = await joinSync({ app: 'tdrums', tempo: 100, address: where })
    const piano = await joinSync({ app: 'tpiano', tempo: 140, address: where })
    t.is(drums.role, 'leader')
    t.is(piano.role, 'follower')
    t.is(piano.grid.tempo, 100)
    t.true(Math.abs(piano.grid.anchor - drums.grid.anchor) < 0.005)
    await until(() => drums.apps.length === 2 && piano.apps.length === 2)
    t.deepEqual(drums.apps, ['tdrums', 'tpiano'])
    t.deepEqual(piano.apps, ['tdrums', 'tpiano'])
    close(piano, drums)
  }
)

test.serial(
  'a follower on another clock gets the grid in its own time',
  async (t) => {
    const where = address('clock')
    const drums = await joinSync({ app: 'tdrums', tempo: 100, address: where })
    const band = await joinSync({
      app: 'tband',
      tempo: 90,
      address: where,
      clock: () => performance.now() / 1000 + 500,
    })
    t.true(Math.abs(band.grid.anchor - (drums.grid.anchor + 500)) < 0.005)
    close(band, drums)
  }
)

test.serial('a tempo change in any app reaches all of them', async (t) => {
  const where = address('tempo')
  const drums = await joinSync({ app: 'tdrums', tempo: 100, address: where })
  const piano = await joinSync({ app: 'tpiano', tempo: 100, address: where })
  const band = await joinSync({ app: 'tband', tempo: 100, address: where })
  const heard: SyncChange[] = []
  drums.onChange((change) => {
    heard.push(change)
  })
  piano.setTempo(128)
  await until(() => drums.grid.tempo === 128 && band.grid.tempo === 128)
  t.is(drums.grid.tempo, 128)
  t.is(band.grid.tempo, 128)
  await until(() => piano.grid.tempo === 128)
  t.is(piano.grid.tempo, 128)
  t.like(
    heard.find((change) => change.reason === 'tempo'),
    { app: 'tpiano' }
  )
  drums.setTempo(90)
  await until(() => band.grid.tempo === 90)
  t.is(band.grid.tempo, 90)
  close(band, piano, drums)
})

test.serial(
  'when the leader quits another app takes over with the same grid',
  async (t) => {
    const where = address('takeover')
    const drums = await joinSync({ app: 'tdrums', tempo: 100, address: where })
    const piano = await joinSync({ app: 'tpiano', tempo: 100, address: where })
    const band = await joinSync({ app: 'tband', tempo: 100, address: where })
    drums.setTempo(111)
    await until(() => band.grid.tempo === 111 && piano.grid.tempo === 111)
    const { anchor } = piano.grid
    drums.close()
    await until(
      () =>
        [piano.role, band.role].includes('leader') &&
        piano.apps.length === 2 &&
        band.apps.length === 2
    )
    t.deepEqual([piano.role, band.role].toSorted(), ['follower', 'leader'])
    t.is(piano.grid.tempo, 111)
    t.is(band.grid.tempo, 111)
    t.true(Math.abs(piano.grid.anchor - anchor) < 0.005)
    t.true(Math.abs(band.grid.anchor - anchor) < 0.005)
    t.deepEqual(piano.apps.toSorted(), ['tband', 'tpiano'])
    close(piano, band)
  }
)

const posixOnly = process.platform === 'win32' ? test.skip : test.serial

/**
A leader in its own process, to stop, resume or kill.
*/
const leaderProcess = async (where: string): Promise<ChildProcess> => {
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { joinSync } = await import(process.argv[1])
await joinSync({ app: 'tband', tempo: 100, address: process.argv[2] })
console.log('ready')
setInterval(() => {}, 1000)`,
      new URL('../sync.js', import.meta.url).href,
      where,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  )
  await new Promise((resolve) => {
    child.stdout.once('data', resolve)
  })
  return child
}

const exited = async (child: ChildProcess) =>
  new Promise((resolve) => {
    child.once('exit', resolve)
  })

posixOnly('a socket left by a crashed leader is cleared', async (t) => {
  const where = address('stale')
  const band = await leaderProcess(where)
  band.kill('SIGKILL')
  await exited(band)
  t.true(fs.lstatSync(where).isSocket())
  const drums = await joinSync({ app: 'tdrums', tempo: 100, address: where })
  t.is(drums.role, 'leader')
  close(drums)
})

posixOnly(
  'two apps clearing a crashed leader’s socket at once end up together',
  async (t) => {
    const where = address('race')
    const band = await leaderProcess(where)
    band.kill('SIGKILL')
    await exited(band)
    const [drums, piano] = await Promise.all([
      joinSync({ app: 'tdrums', tempo: 100, address: where }),
      joinSync({ app: 'tpiano', tempo: 120, address: where }),
    ])
    t.deepEqual([drums.role, piano.role].toSorted(), ['follower', 'leader'])
    await until(() => drums.apps.length === 2 && piano.apps.length === 2)
    t.deepEqual(drums.apps.toSorted(), ['tdrums', 'tpiano'])
    drums.setTempo(150)
    await until(() => piano.grid.tempo === 150)
    t.is(piano.grid.tempo, 150)
    close(drums, piano)
  }
)

posixOnly(
  'a leader whose socket another leader replaced joins that one',
  async (t) => {
    const where = address('replaced')
    const drums = await joinSync({ app: 'tdrums', tempo: 100, address: where })
    const piano = await joinSync({ app: 'tpiano', tempo: 100, address: where })
    // What a lost race leaves: another app removed the socket and leads.
    fs.unlinkSync(where)
    const band = await joinSync({ app: 'tband', tempo: 90, address: where })
    t.is(band.role, 'leader')
    for (let tries = 0; tries < 40 && band.apps.length < 3; tries++) {
      // eslint-disable-next-line no-await-in-loop -- polling a socket
      await wait(100)
    }

    t.is(drums.role, 'follower')
    t.is(piano.role, 'follower')
    t.deepEqual(band.apps.toSorted(), ['tband', 'tdrums', 'tpiano'])
    t.is(drums.grid.tempo, 90)
    t.is(piano.grid.tempo, 90)
    // The old leader quitting leaves the new one's socket alone.
    drums.close()
    await wait(50)
    t.true(fs.lstatSync(where).isSocket())
    close(piano, band)
  }
)

posixOnly(
  'a stopped leader keeps the address and its group meets again',
  async (t) => {
    const where = address('stopped')
    const band = await leaderProcess(where)
    t.teardown(() => band.kill('SIGKILL'))
    band.kill('SIGSTOP')
    const drums = await joinSync({ app: 'tdrums', tempo: 90, address: where })
    // Nobody answered, so it plays alone without taking the address.
    t.is(drums.role, 'leader')
    t.deepEqual(drums.apps, ['tdrums'])
    const changes: SyncChange[] = []
    drums.onChange((change) => {
      changes.push(change)
    })
    band.kill('SIGCONT')
    for (let tries = 0; tries < 50 && drums.role !== 'follower'; tries++) {
      // eslint-disable-next-line no-await-in-loop -- polling a socket
      await wait(100)
    }

    t.is(drums.role, 'follower')
    t.is(drums.grid.tempo, 100)
    await until(() => drums.apps.length === 2)
    t.deepEqual(drums.apps, ['tband', 'tdrums'])
    t.true(changes.some((change) => change.reason === 'apps'))
    close(drums)
  }
)

posixOnly('a file at the address that is not a socket is left', async (t) => {
  const where = address('file')
  fs.writeFileSync(where, 'notes')
  await t.throwsAsync(joinSync({ app: 'tdrums', tempo: 100, address: where }), {
    message: /isn't this user's socket/v,
  })
  t.is(fs.readFileSync(where, 'utf8'), 'notes')
})

posixOnly("another user's socket is not joined or removed", async (t) => {
  const where = address('foreign')
  const server = net.createServer((socket) => {
    socket.destroy()
  })
  await new Promise<void>((resolve) => {
    server.listen(where, resolve)
  })
  let connections = 0
  server.on('connection', () => {
    connections++
  })
  const { getuid } = process
  process.getuid = () => getuid!() + 4242
  try {
    await t.throwsAsync(
      joinSync({ app: 'tdrums', tempo: 100, address: where }),
      { message: /isn't this user's socket/v }
    )
  } finally {
    process.getuid = getuid
  }

  t.is(connections, 0)
  t.true(fs.lstatSync(where).isSocket())
  server.close()
})
