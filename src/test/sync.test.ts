import fs from 'node:fs'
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
  t.true(syncAddress('linux').endsWith('.sock'))
  t.regex(syncAddress('win32'), /^\\\\\.\\pipe\\tsoundkit-sync-/v)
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

posixOnly('a socket left by a crashed leader is cleared', async (t) => {
  const where = address('stale')
  fs.writeFileSync(where, '')
  const drums = await joinSync({ app: 'tdrums', tempo: 100, address: where })
  t.is(drums.role, 'leader')
  close(drums)
})
