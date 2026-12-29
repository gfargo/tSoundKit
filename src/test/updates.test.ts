/* eslint-disable @typescript-eslint/naming-convention -- environment variable names */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type ExecutionContext } from 'ava'
import {
  hushReminders,
  installedPackage,
  isNewer,
  knownVersions,
  latestVersions,
  remindOfUpdate,
  updateCommand,
  updatesAreOn,
} from '../updates.js'

const HOUR = 60 * 60 * 1000

/**
A made-up computer with tBass 0.19.0 installed by `npm` in `prefix`.
*/
const computer = (t: ExecutionContext, inside = 'node/lib/node_modules') => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-updates-'))
  const root = fs.realpathSync(made)
  t.teardown(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })
  const folder = path.join(root, inside, '@gfargo/tbass')
  const file = path.join(folder, 'dist/bin.js')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '')
  fs.writeFileSync(
    path.join(folder, 'package.json'),
    JSON.stringify({ name: '@gfargo/tbass', version: '0.19.0' })
  )
  const environment = { TSOUNDKIT_CONFIG_DIR: path.join(root, 'config') }
  return { root, file, prefix: path.join(root, 'node'), environment }
}

test('a newer version is a later release', (t) => {
  t.true(isNewer('0.19.1', '0.19.0'))
  t.true(isNewer('0.20.0', '0.19.9'))
  t.true(isNewer('1.0.0', '0.99.9'))
  t.true(isNewer('0.10.0', '0.9.0'))
  t.false(isNewer('0.19.0', '0.19.0'))
  t.false(isNewer('0.18.9', '0.19.0'))
  t.false(isNewer('1.0.0-beta.1', '0.19.0'))
})

test('npm is asked once a day for each package, and offline is quiet', async (t) => {
  const { environment } = computer(t)
  const asked: string[] = []
  let time = 1_000_000_000_000
  let online = false
  const look = async (names: string[], fresh = false) =>
    latestVersions(names, {
      environment,
      fresh,
      now: () => time,
      async ask(name) {
        asked.push(name)
        return online ? '2.0.0' : undefined
      },
    })
  t.deepEqual(await look(['a']), {})
  online = true
  t.deepEqual(await look(['a']), { a: '2.0.0' })
  t.deepEqual(await look(['a', 'b']), { a: '2.0.0', b: '2.0.0' })
  t.deepEqual(asked, ['a', 'a', 'b'])
  time += 25 * HOUR
  online = false
  // What was known still stands.
  t.deepEqual(await look(['a']), { a: '2.0.0' })
  t.is(asked.length, 4)
  await look(['b'], true)
  t.is(asked.length, 5)
  t.deepEqual(knownVersions(['b', 'c'], environment), { b: '2.0.0' })
})

test('updates are off in CI, by the variable and by the setting', (t) => {
  const { environment } = computer(t)
  t.true(updatesAreOn(environment))
  t.false(updatesAreOn({ ...environment, CI: 'true' }))
  t.false(updatesAreOn({ ...environment, TSOUNDKIT_UPDATES: 'off' }))
  const folder = path.join(environment.TSOUNDKIT_CONFIG_DIR, 'tsoundkit')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'settings.json'), '{"updates": false}')
  t.false(updatesAreOn(environment))
  t.true(updatesAreOn({ ...environment, TSOUNDKIT_UPDATES: 'on' }))
})

test('an install is told from npx, a project and the source', (t) => {
  const npm = computer(t)
  const found = installedPackage(npm.file)
  t.is(found?.by, 'npm')
  t.is(found?.prefix, npm.prefix)
  t.is(found?.version, '0.19.0')
  for (const inside of [
    '.npm/_npx/abc123/node_modules',
    'project/node_modules',
    'source',
  ]) {
    t.is(installedPackage(computer(t, inside).file)?.by, undefined)
  }

  const pnpm = computer(t, 'Library/pnpm/global/5/.pnpm/x/node_modules')
  t.is(installedPackage(pnpm.file)?.by, 'pnpm')
  t.is(installedPackage('/nowhere/at/all.js'), undefined)
})

test('the command updates the install that runs, whichever npm comes first', (t) => {
  const { file, prefix, root } = computer(t)
  const own = installedPackage(file)!
  const bin = path.join(prefix, 'bin')
  const other = path.join(root, 'other/bin')
  for (const folder of [bin, other]) {
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'npm'), '')
  }

  const command = (...folders: string[]) =>
    updateCommand(own, { PATH: folders.join(path.delimiter) })
  t.is(command(bin, other), 'npm install --global @gfargo/tbass@latest')
  t.is(
    command(other, bin),
    `npm install --global --prefix ${prefix} @gfargo/tbass@latest`
  )
  t.is(updateCommand({ name: 'x', by: 'pnpm' }), 'pnpm add --global x@latest')
})

test('an app reminds once a day, and not after a jam spoke for it', async (t) => {
  const { file, environment } = computer(t)
  const said: string[] = []
  let time = 1_000_000_000_000
  const remind = async (live: string | undefined = '0.19.1') =>
    remindOfUpdate({
      app: 'tBass',
      from: file,
      environment,
      now: () => time,
      sayAfterMs: 0,
      ask: async () => live,
      say(text) {
        said.push(text)
      },
      print() {
        // Not in a test.
      },
    })
  await remind()
  t.deepEqual(said, [
    'tBass 0.19.1 is out (you have 0.19.0): quit to see how to update',
  ])
  await remind()
  t.is(said.length, 1)
  time += 25 * HOUR
  hushReminders(['@gfargo/tbass'], environment, time)
  await remind()
  t.is(said.length, 1)
  time += 25 * HOUR
  await remind()
  t.is(said.length, 2)
})

test('an app says nothing when it is up to date, turned off or not installed', async (t) => {
  let asked = 0
  const remind = async (
    { file, environment }: ReturnType<typeof computer>,
    live: string,
    extra = {}
  ) =>
    remindOfUpdate({
      app: 'tBass',
      from: file,
      environment: { ...environment, ...extra },
      sayAfterMs: 0,
      async ask() {
        asked++
        return live
      },
      say(text) {
        t.fail(text)
      },
    })
  await remind(computer(t), '0.19.0')
  t.is(asked, 1)
  await remind(computer(t), '9.0.0', { TSOUNDKIT_UPDATES: 'off' })
  await remind(computer(t, 'source'), '9.0.0')
  t.is(asked, 1)
})
