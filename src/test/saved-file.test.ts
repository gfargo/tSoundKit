import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import {
  Autosaver,
  keepAside,
  newerFileText,
  loadSavedFile,
  saveProblems,
  type SaveTimers,
} from '../autosave.js'
import { MessageBoard } from '../messages.js'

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

const manualTimers = (): SaveTimers & { fire: () => void } => {
  let pending: (() => void) | undefined
  return {
    set(callback) {
      pending = callback
      return 1
    },
    clear() {
      pending = undefined
    },
    fire() {
      const callback = pending
      pending = undefined
      callback?.()
    },
  }
}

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
    /^Couldn't open the patterns; tBass started fresh and won't save over the file\. .*bank\.json: .+\.$/v
  )
  t.is(
    loaded.short,
    "Couldn't open the patterns; tBass won't save over the file"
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
  t.true(
    loaded.problem!.startsWith(
      `Couldn't read the patterns; the old file is kept aside as bank.broken-20261218-093005.json, and tBass started fresh. ${file}: `
    )
  )
  t.true(loaded.problem!.endsWith('.'))
  t.is(loaded.short, "Couldn't read the patterns; the old file is kept aside")
})

test('the problem leads with what fits an 80-column line', (t) => {
  // A long home folder must not push what happened off the line.
  const directory = path.join(folder(), 'a'.repeat(60), 'b'.repeat(60))
  fs.mkdirSync(directory, { recursive: true })
  const file = path.join(directory, 'bank.json')
  fs.writeFileSync(file, 'oops')
  const loaded = loadSavedFile(file, options)
  t.true(loaded.problem!.startsWith(loaded.short!))
  t.true(loaded.short!.length <= 78)
  t.false(loaded.short!.includes(directory))
})

test('a file the app turns down names the reason', (t) => {
  const file = path.join(folder(), 'bank.json')
  fs.writeFileSync(file, '{"tempo": 120}')
  t.regex(
    loadSavedFile(file, options).problem!,
    /bank\.json: it has no notes\.$/v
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
        /^Couldn't read the patterns or keep the file aside, so tBass started fresh and won't save over it\. .*bank\.json: .+; copying it aside: .+\.$/v
      )
      t.is(
        loaded.short,
        "Couldn't read the patterns; tBass won't save over the file"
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
    `A newer tBass saved the patterns; update tBass to open the file. tBass started fresh and won't save over ${file}.`
  )
  t.is(
    loaded.short,
    'A newer tBass saved the patterns; update tBass to open the file'
  )
  t.is(fs.readdirSync(path.dirname(file)).length, 1)
})

test('a file from a newer version names the way to open another', (t) => {
  const file = path.join(folder(), 'bank.json')
  fs.writeFileSync(file, '{"version": 99, "notes": []}')
  const loaded = loadSavedFile(file, {
    ...options,
    newer: () => true,
    other: '--bank',
  })
  t.is(
    loaded.problem,
    `A newer tBass saved the patterns; update tBass to open the file, or use --bank to open another file. tBass started fresh and won't save over ${file}.`
  )
  t.deepEqual(
    newerFileText(file, { what: 'patterns', app: 'tBass', other: '--bank' }),
    { text: loaded.problem!, short: loaded.short! }
  )
})

test('an app that stops on a newer file says so in the same words', (t) => {
  t.deepEqual(
    newerFileText('/home/me/bank.json', {
      what: 'patterns',
      app: 'tDrums',
      other: '--bank',
      stops: true,
    }),
    {
      text: 'A newer tDrums saved the patterns; update tDrums to open the file, or use --bank to open another file. tDrums stopped and left /home/me/bank.json as it is.',
      short:
        'A newer tDrums saved the patterns; update tDrums to open the file',
    }
  )
})

test('a save problem shows until a save works, and saving keeps trying', async (t) => {
  const directory = folder()
  // A folder in the way: the save fails until it goes.
  const file = path.join(directory, 'bank.json')
  fs.mkdirSync(file)
  const board = new MessageBoard()
  const timers = manualTimers()
  let content = 'one'
  const saved: string[] = []
  const saver = new Autosaver({
    file,
    content: () => content,
    timers,
    ...saveProblems(board, {
      text: (error) => `Couldn't save patterns: ${error.message}`,
      short: "Couldn't save",
      onSave(written) {
        saved.push(written)
      },
    }),
  })

  saver.change()
  timers.fire()
  await saver.settled()
  t.is(board.problems.length, 1)
  t.is(board.problems[0]!.id, 'save')
  t.is(board.problems[0]!.short, "Couldn't save")
  t.regex(board.problems[0]!.text, /^Couldn't save patterns: /v)

  // Still failing: the problem stays, once.
  content = 'two'
  saver.change()
  timers.fire()
  await saver.settled()
  t.is(board.problems.length, 1)

  fs.rmdirSync(file)
  content = 'three'
  saver.change()
  timers.fire()
  await saver.settled()
  t.deepEqual(board.problems, [])
  t.deepEqual(saved, [file])
  t.is(fs.readFileSync(file, 'utf8'), 'three')
  saver.stop()
})

test('a save problem waits for a board made later', (t) => {
  const later: { board?: MessageBoard } = {}
  const handlers = saveProblems(() => later.board, {
    text: (error) => error.message,
  })
  t.notThrows(() => {
    handlers.onError(new Error('early'), undefined)
  })
  const board = new MessageBoard()
  later.board = board
  handlers.onError(new Error('disk full'), 'bank.json')
  t.deepEqual(board.recall(), ['! disk full'])
  handlers.onSave('bank.json', 1)
  t.deepEqual(board.recall(), [])
})
