import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import anyTest from 'ava'
import {
  claimCopy,
  COPY_VARIABLE,
  copyFile,
  copyName,
  copyNumber,
  copyTitle,
  forgetCopy,
  readCopyName,
} from '../copies.js'
import { Jam, type JamMessage } from '../jam-link.js'
import { appsNews, joinSync, syncWords } from '../sync.js'

// The number is the process's, so one test at a time.
const test = anyTest.serial
const isWindows = process.platform === 'win32'

const folderOf = (t: { teardown(run: () => void): void }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-copies-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return {
    folder,
    addressOf: (number: number) =>
      isWindows
        ? String.raw`\\.\pipe\${path.basename(folder)}-${number}`
        : path.join(folder, `${number}.sock`),
  }
}

test.afterEach(() => {
  forgetCopy()
})

test('each copy of an app takes the first number free', async (t) => {
  const { addressOf } = folderOf(t)
  const claim = async (environment = {}) =>
    claimCopy('tpiano', { addressOf, environment })
  t.is(copyName('tpiano'), 'tpiano')
  t.is(await claim(), 1)
  t.is(copyName('tpiano'), 'tpiano')
  t.is(copyTitle('tPiano'), 'tPiano')
  t.is(copyFile('tpiano', '/work/loop.json'), '/work/loop.json')
  t.is(await claim({ [COPY_VARIABLE]: '3' }), 3)
  t.is(await claim({ [COPY_VARIABLE]: '3' }), 2)
  t.is(copyNumber('tpiano'), 2)
  t.is(copyName('tpiano'), 'tpiano-2')
  t.is(copyTitle('tPiano'), 'tPiano 2')
  t.is(
    copyFile('tpiano', path.join('a', 'loop.json')),
    path.join('a', 'loop-2.json')
  )
  // Another app's name in this process stays as it is.
  t.is(copyName('tbass'), 'tbass')
  t.is(await claim({ [COPY_VARIABLE]: 'two' }), 4)
})

// Pipes go with the process, and have no folder.
const onSockets = isWindows ? test.skip : test

onSockets('a number that a crashed app held is free again', async (t) => {
  const { addressOf } = folderOf(t)
  const address = addressOf(1)
  spawnSync(process.execPath, [
    '-e',
    `require('node:net').createServer().listen(${JSON.stringify(address)}, () => process.kill(process.pid, 'SIGKILL'))`,
  ])
  t.true(fs.existsSync(address))
  t.is(await claimCopy('tpiano', { addressOf, environment: {} }), 1)
  t.is(await claimCopy('tpiano', { addressOf, environment: {} }), 2)
})

onSockets(
  'something else at the address is left alone, and a folder that is missing makes it the first',
  async (t) => {
    const { folder, addressOf } = folderOf(t)
    fs.writeFileSync(addressOf(1), 'mine')
    t.is(await claimCopy('tbass', { addressOf, environment: {} }), 2)
    t.is(fs.readFileSync(addressOf(1), 'utf8'), 'mine')
    forgetCopy()
    const gone = (number: number) => path.join(folder, 'gone', String(number))
    t.is(await claimCopy('tbass', { addressOf: gone, environment: {} }), 1)
    t.is(copyName('tbass'), 'tbass')
  }
)

test('the second copy goes by its own name on the link and in the words about it', async (t) => {
  const { folder, addressOf } = folderOf(t)
  const address = isWindows ? addressOf(9) : path.join(folder, 'sync.sock')
  const first = await joinSync({ app: 'tpiano', tempo: 120, address })
  t.teardown(() => {
    first.close()
  })
  const environment = { [COPY_VARIABLE]: '2' }
  t.is(await claimCopy('tpiano', { addressOf, environment }), 2)
  const second = await joinSync({ app: 'tpiano', tempo: 120, address })
  t.teardown(() => {
    second.close()
  })
  const apps = ['tpiano', 'tpiano-2']
  t.deepEqual(second.apps, apps)
  t.is(
    syncWords({ role: 'follower', apps }, { self: 'tpiano' })[0],
    'sync: following tpiano'
  )
  t.is(appsNews(['tpiano-2'], apps, 'tpiano'), 'tpiano joined in time')
  forgetCopy()
  t.is(
    syncWords({ role: 'leader', apps }, { self: 'tpiano' })[0],
    'sync: leading (tpiano-2)'
  )
})

test('copies come one after the other when the controller goes through the apps', (t) => {
  const told: JamMessage[] = []
  const jam = new Jam<string>('tdrums', {
    toLeader() {
      // It leads.
    },
    toAll(message) {
      told.push(message)
    },
  })
  jam.lead()
  jam.offer()
  // Ids the other way round: the numbers decide.
  jam.heardFrom('c', 'tband', { t: 'offer', id: 'a', first: false })
  jam.heardFrom('b', 'tpiano-2', { t: 'offer', id: 'b', first: false })
  jam.heardFrom('a', 'tpiano', { t: 'offer', id: 'c', first: false })
  t.is(jam.activeApp, 'tpiano')
  jam.heardFrom('a', 'tpiano', { t: 'switch', id: 'c', step: 1 })
  t.is(jam.activeApp, 'tpiano-2')
  jam.close()
  t.deepEqual(readCopyName('tpiano-2'), { app: 'tpiano', number: 2 })
  t.deepEqual(readCopyName('tpiano'), { app: 'tpiano', number: 1 })
  t.deepEqual(readCopyName('my-app'), { app: 'my-app', number: 1 })
})
