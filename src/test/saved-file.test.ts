import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { keepAside, loadSavedFile } from '../autosave.js'

const folder = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-saved-file-'))

type Bank = { notes: number[] }

const parse = (text: string): Bank => {
  const value = JSON.parse(text) as unknown
  if (
    typeof value !== 'object' ||
    value === null ||
    !Array.isArray((value as Bank).notes)
  ) {
    throw new Error('it has no notes')
  }

  return value as Bank
}

const options = {
  parse,
  fresh: (): Bank => ({ notes: [] }),
  serialize: (bank: Bank) => JSON.stringify(bank),
  what: 'patterns',
  app: 'tBass',
  now: () => new Date(2026, 11, 18, 9, 30, 5),
}

// A folder can't be written, so a copy into it fails. Root writes anyway.
const canLockFolders = process.platform !== 'win32' && process.getuid?.() !== 0
const lockable = canLockFolders ? test : test.skip

test('no file starts fresh with nothing to say', (t) => {
  const file = path.join(folder(), 'bank.json')
  t.deepEqual(loadSavedFile(file, options), {
    value: { notes: [] },
    isNew: true,
    keep: false,
  })
})

test('a good file reads, with a byte order mark too', (t) => {
  const file = path.join(folder(), 'bank.json')
  fs.writeFileSync(file, '﻿{"notes":[1,2]}')
  const loaded = loadSavedFile(file, options)
  t.deepEqual(loaded.value, { notes: [1, 2] })
  t.false(loaded.isNew)
  t.false(loaded.keep)
  t.is(loaded.saved, '{"notes":[1,2]}')
  t.is(loaded.problem, undefined)
})

test('a file that is there but cannot be read is never saved over', (t) => {
  // A folder where the file should be reads with EISDIR on every system.
  const file = path.join(folder(), 'bank.json')
  fs.mkdirSync(file)
  const loaded = loadSavedFile(file, options)
  t.true(loaded.keep)
  t.true(loaded.isNew)
  t.deepEqual(loaded.value, { notes: [] })
  t.regex(
    loaded.problem!,
    /^Couldn't read .*bank\.json \(.+\), so tBass started fresh and won't save over it\.$/v
  )
  t.is(loaded.backup, undefined)
})

test('a broken file is copied aside under a local-time name, and can be saved over', (t) => {
  const directory = folder()
  const file = path.join(directory, 'bank.json')
  fs.writeFileSync(file, '{"notes": oops')
  const loaded = loadSavedFile(file, options)
  t.false(loaded.keep)
  t.true(loaded.isNew)
  t.is(loaded.backup, path.join(directory, 'bank.broken-20261218-093005.json'))
  t.is(fs.readFileSync(loaded.backup!, 'utf8'), '{"notes": oops')
  t.is(
    loaded.problem,
    `Couldn't read the patterns in ${file} (${loaded.problem!.slice(loaded.problem!.indexOf('(') + 1, loaded.problem!.indexOf('), so'))}), so tBass started fresh. The old file is kept as bank.broken-20261218-093005.json.`
  )
})

test('a file the app turns down names the reason', (t) => {
  const file = path.join(folder(), 'bank.json')
  fs.writeFileSync(file, '{"tempo": 120}')
  t.regex(
    loadSavedFile(file, options).problem!,
    /\(it has no notes\), so tBass started fresh/v
  )
})

test('a second broken file never replaces the copy of the first', (t) => {
  const directory = folder()
  const file = path.join(directory, 'bank.json')
  fs.writeFileSync(file, 'first')
  const first = loadSavedFile(file, options).backup!
  fs.writeFileSync(file, 'second')
  const second = loadSavedFile(file, options).backup!
  t.not(first, second)
  t.is(second, path.join(directory, 'bank.broken-20261218-093005-2.json'))
  t.is(fs.readFileSync(first, 'utf8'), 'first')
  t.is(fs.readFileSync(second, 'utf8'), 'second')
})

test('keepAside names a file without an extension too', (t) => {
  const file = path.join(folder(), 'state')
  fs.writeFileSync(file, 'x')
  const aside = keepAside(file, new Date(2026, 0, 2, 3, 4, 5))
  t.is(path.basename(aside), 'state.broken-20260102-030405')
})

lockable(
  'a broken file that cannot be copied aside is never saved over',
  (t) => {
    const directory = folder()
    const file = path.join(directory, 'bank.json')
    fs.writeFileSync(file, 'broken')
    fs.chmodSync(directory, 0o555)
    try {
      const loaded = loadSavedFile(file, options)
      t.true(loaded.keep)
      t.is(loaded.backup, undefined)
      t.regex(
        loaded.problem!,
        /^Couldn't read the patterns in .* or copy it aside \(.+\), so tBass started fresh and won't save over it\.$/v
      )
    } finally {
      fs.chmodSync(directory, 0o755)
    }

    t.is(fs.readFileSync(file, 'utf8'), 'broken')
    t.deepEqual(fs.readdirSync(directory), ['bank.json'])
  }
)

test('a file from a newer version is kept and flagged', (t) => {
  const file = path.join(folder(), 'bank.json')
  fs.writeFileSync(file, '{"version": 99, "notes": []}')
  const loaded = loadSavedFile(file, {
    ...options,
    newer: (text) => (JSON.parse(text) as { version: number }).version > 1,
  })
  t.true(loaded.keep)
  t.true(loaded.newer)
  t.is(
    loaded.problem,
    `${file} was saved by a newer tBass, so tBass started fresh and won't save over it. Update tBass to open it.`
  )
  t.is(fs.readdirSync(path.dirname(file)).length, 1)
})
