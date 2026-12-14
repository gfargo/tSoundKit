import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { Autosaver, type SaveTimers, writeFileAtomic } from '../autosave.js'

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-save-'))

const fakeTimers = () => {
  const pending = new Map<number, { ms: number; callback: () => void }>()
  const delays: number[] = []
  let next = 1
  const timers: SaveTimers = {
    set(callback, ms) {
      delays.push(ms)
      pending.set(next, { ms, callback })
      return next++
    },
    clear(handle) {
      pending.delete(handle as number)
    },
  }
  const fire = () => {
    for (const [id, { callback }] of pending) {
      pending.delete(id)
      callback()
    }
  }

  return { timers, pending, delays, fire }
}

test('writes in one step and leaves no temporary file', (t) => {
  const directory = folder()
  const file = path.join(directory, 'songs', 'a.json')
  writeFileAtomic(file, 'one')
  writeFileAtomic(file, new Uint8Array([116, 119, 111]))
  t.is(fs.readFileSync(file, 'utf8'), 'two')
  t.deepEqual(fs.readdirSync(path.dirname(file)), ['a.json'])
})

test('a failed write keeps the old file and cleans up', (t) => {
  const directory = folder()
  const file = path.join(directory, 'a.json')
  writeFileAtomic(file, 'old')
  // A folder where the file should go can't be renamed over.
  const blocked = path.join(directory, 'b.json')
  fs.mkdirSync(blocked)
  fs.writeFileSync(path.join(blocked, 'inside'), '')
  t.throws(() => {
    writeFileAtomic(blocked, 'new')
  })
  t.is(fs.readFileSync(file, 'utf8'), 'old')
  t.deepEqual(fs.readdirSync(directory).toSorted(), ['a.json', 'b.json'])
})

test('writing through a symbolic link keeps the link and updates its target', (t) => {
  const directory = folder()
  const dotfiles = path.join(directory, 'dotfiles')
  fs.mkdirSync(dotfiles)
  const target = path.join(dotfiles, 'settings.json')
  fs.writeFileSync(target, 'old')
  const link = path.join(directory, 'config', 'settings.json')
  fs.mkdirSync(path.dirname(link))
  fs.symlinkSync(path.join('..', 'dotfiles', 'settings.json'), link)
  writeFileAtomic(link, 'new')
  t.true(fs.lstatSync(link).isSymbolicLink())
  t.is(fs.readFileSync(target, 'utf8'), 'new')
  t.is(fs.readFileSync(link, 'utf8'), 'new')
  t.deepEqual(fs.readdirSync(dotfiles), ['settings.json'])
  t.deepEqual(fs.readdirSync(path.dirname(link)), ['settings.json'])
})

test('a link to a file that is not there yet makes that file', (t) => {
  const directory = folder()
  const target = path.join(directory, 'dotfiles', 'settings.json')
  const link = path.join(directory, 'settings.json')
  fs.symlinkSync(target, link)
  writeFileAtomic(link, 'first')
  t.true(fs.lstatSync(link).isSymbolicLink())
  t.is(fs.readFileSync(target, 'utf8'), 'first')
})

test('saves once a moment after the first change', (t) => {
  const file = path.join(folder(), 'bank.json')
  const { timers, pending, delays, fire } = fakeTimers()
  let text = 'a'
  const saved: Array<[string, number]> = []
  const saver = new Autosaver({
    file,
    content: () => text,
    delay: 800,
    timers,
    onSave(where, count) {
      saved.push([where, count])
    },
  })
  saver.change()
  text = 'b'
  saver.change()
  t.is(pending.size, 1)
  t.deepEqual(delays, [800])
  t.true(saver.pending)
  fire()
  t.false(saver.pending)
  t.is(fs.readFileSync(file, 'utf8'), 'b')
  t.deepEqual(saved, [[file, 1]])
  t.is(saver.saves, 1)
})

test('writes nothing new or empty', (t) => {
  const file = path.join(folder(), 'song.json')
  let text: string | undefined
  const saver = new Autosaver({
    file: () => file,
    content: () => text,
    saved: 'on disk',
    timers: fakeTimers().timers,
  })
  t.is(saver.flush(), undefined)
  text = 'on disk'
  t.is(saver.flush(), undefined)
  t.false(fs.existsSync(file))
  text = 'new'
  t.is(saver.flush(), file)
  t.is(saver.flush(), undefined)
  t.is(saver.saves, 1)
})

test('compares bytes, not the array the app reuses', (t) => {
  const file = path.join(folder(), 'a.bin')
  const bytes = new Uint8Array([1, 2, 3])
  const saver = new Autosaver({
    file,
    content: () => bytes,
    timers: fakeTimers().timers,
  })
  t.is(saver.flush(), file)
  t.is(saver.flush(), undefined)
  bytes[0] = 9
  t.is(saver.flush(), file)
  t.deepEqual([...fs.readFileSync(file)], [9, 2, 3])
})

test('reports a failure from the timer instead of throwing, then recovers', (t) => {
  const directory = folder()
  const blocked = path.join(directory, 'blocked')
  fs.writeFileSync(blocked, '')
  let file = path.join(blocked, 'song.json')
  const { timers, fire } = fakeTimers()
  const errors: Array<string | undefined> = []
  const saver = new Autosaver({
    file: () => file,
    content: () => 'notes',
    timers,
    onError(_error, where) {
      errors.push(where)
    },
  })
  saver.change()
  t.notThrows(fire)
  t.deepEqual(errors, [file])
  t.truthy(saver.problem)
  file = path.join(directory, 'song.json')
  saver.change()
  fire()
  t.is(saver.problem, undefined)
  t.is(fs.readFileSync(file, 'utf8'), 'notes')
})

test('a content or listener that throws never escapes', (t) => {
  const file = path.join(folder(), 'a.json')
  const errors: string[] = []
  const saver = new Autosaver({
    file,
    content() {
      throw new Error('broken')
    },
    timers: fakeTimers().timers,
    onError(error) {
      errors.push(error.message)
      throw new Error('listener')
    },
  })
  t.notThrows(() => saver.flush())
  t.deepEqual(errors, ['broken'])
})

test('close saves what is left and stops; stop drops it', (t) => {
  const directory = folder()
  const { timers, pending } = fakeTimers()
  const closing = new Autosaver({
    file: path.join(directory, 'a.json'),
    content: () => 'a',
    timers,
  })
  closing.change()
  t.is(closing.close(), path.join(directory, 'a.json'))
  t.is(pending.size, 0)
  closing.change()
  t.is(pending.size, 0)
  t.is(closing.close(), undefined)

  const stopping = new Autosaver({
    file: path.join(directory, 'b.json'),
    content: () => 'b',
    timers,
  })
  stopping.change()
  stopping.stop()
  t.is(pending.size, 0)
  t.false(fs.existsSync(path.join(directory, 'b.json')))
})

test('the real timer saves and does not hold the process open', async (t) => {
  const file = path.join(folder(), 'a.json')
  const saver = new Autosaver({ file, content: () => 'kept', delay: 10 })
  saver.change()
  await new Promise((resolve) => {
    setTimeout(resolve, 50)
  })
  t.is(fs.readFileSync(file, 'utf8'), 'kept')
})

test('markSaved makes a file just opened the baseline', (t) => {
  const directory = folder()
  const { timers, pending, fire } = fakeTimers()
  let name = 'a'
  let text = 'song a'
  const saver = new Autosaver({
    file: () => path.join(directory, `${name}.json`),
    content: () => text,
    timers,
  })
  t.is(saver.flush(), path.join(directory, 'a.json'))
  // Open another song: what's on disk for it needs no save.
  name = 'b'
  text = 'song b'
  saver.markSaved('song b')
  t.is(saver.flush(), undefined)
  saver.change()
  fire()
  t.false(fs.existsSync(path.join(directory, 'b.json')))
  // A change to it saves as usual.
  text = 'song b, edited'
  saver.change()
  t.is(pending.size, 1)
  fire()
  t.is(fs.readFileSync(path.join(directory, 'b.json'), 'utf8'), text)
  t.is(saver.saves, 2)
})

test('markSaved drops a waiting save and an old problem', (t) => {
  const directory = folder()
  const { timers, pending } = fakeTimers()
  let file = path.join(directory, 'blocked')
  fs.mkdirSync(file)
  fs.writeFileSync(path.join(file, 'inside'), '')
  let text = 'old song, edited'
  const saver = new Autosaver({ file: () => file, content: () => text, timers })
  t.is(saver.flush(), undefined)
  t.truthy(saver.problem)
  saver.change()
  t.true(saver.pending)
  file = path.join(directory, 'new.json')
  text = 'new song'
  saver.markSaved(text)
  t.false(saver.pending)
  t.is(pending.size, 0)
  t.is(saver.problem, undefined)
  t.is(saver.flush(), undefined)
  t.false(fs.existsSync(file))
})

test('markSaved copies bytes, and undefined means nothing is saved', (t) => {
  const file = path.join(folder(), 'a.bin')
  const bytes = new Uint8Array([1, 2, 3])
  let content: Uint8Array | undefined = bytes
  const saver = new Autosaver({
    file,
    content: () => content,
    timers: fakeTimers().timers,
  })
  saver.markSaved(bytes)
  t.is(saver.flush(), undefined)
  // The app changes the array it handed over: that's new work.
  bytes[0] = 9
  t.is(saver.flush(), file)
  t.deepEqual([...fs.readFileSync(file)], [9, 2, 3])
  saver.markSaved(undefined)
  t.is(saver.flush(), file)
  content = undefined
  saver.markSaved(undefined)
  t.is(saver.flush(), undefined)
  t.is(saver.saves, 2)
})
