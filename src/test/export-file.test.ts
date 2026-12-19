import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  exportFolder,
  exportTarget,
  fileStamp,
  freeBase,
  newExport,
  newExportSync,
  savedText,
  writeExportFile,
} from '../export-file.js'
import { fileStamp as midiFileStamp } from '../midi.js'

const folder = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-export-file-'))

test('one fileStamp, in local time', (t) => {
  t.is(fileStamp, midiFileStamp)
  // 21:30 in the evening stays 2130 on the same day, whatever the zone.
  t.is(fileStamp(new Date(2026, 11, 14, 21, 30, 5)), '20261214-213005')
})

test('freeBase takes extensions with or without dots', (t) => {
  const directory = folder()
  fs.writeFileSync(path.join(directory, 'loop.mid'), '')
  t.is(freeBase(directory, 'loop', ['wav']), 'loop')
  t.is(freeBase(directory, 'loop', ['.wav', '.mid']), 'loop-2')
  fs.writeFileSync(path.join(directory, 'loop-2.wav'), '')
  t.is(freeBase(directory, 'loop', ['wav', 'mid']), 'loop-3')
})

test('exportFolder is the setting, else the folder the app started in', (t) => {
  t.is(exportFolder(undefined, '/work'), path.resolve('/work'))
  t.is(exportFolder('/music/out', '/work'), path.resolve('/music/out'))
})

test('newExport makes the folder and a free stamped name', async (t) => {
  const directory = path.join(folder(), 'missing', 'exports')
  const first = await newExport({
    folder: directory,
    name: 'tbass-pattern-1',
    stamp: '20261218-093005',
  })
  t.true(fs.statSync(directory).isDirectory())
  t.is(first.base, 'tbass-pattern-1-20261218-093005')
  t.is(first.file('wav'), path.join(directory, `${first.base}.wav`))
  fs.writeFileSync(first.file('.mid'), '')
  const second = newExportSync({
    folder: directory,
    name: 'tbass-pattern-1',
    stamp: '20261218-093005',
  })
  t.is(second.base, 'tbass-pattern-1-20261218-093005-2')
  const plain = newExportSync({
    folder: directory,
    name: 'tpiano-loop',
    stamp: false,
  })
  t.is(plain.base, 'tpiano-loop')
})

test('savedText names the folder, shortened to fit', (t) => {
  const exported = {
    base: 'tbass-pattern-1-20261218-093005',
    extensions: ['.wav', '.mid'],
    folder: '/home/me/Music/exports',
  }
  t.is(
    savedText(exported, { columns: 120, home: '/home/me' }),
    'Saved tbass-pattern-1-20261218-093005.wav and .mid in ~/Music/exports'
  )
  const narrow = savedText(
    { ...exported, folder: '/home/me/Music/a/very/long/folder/name/exports' },
    { columns: 60, home: '/home/me' }
  )
  t.true(
    narrow.startsWith('Saved tbass-pattern-1-20261218-093005.wav and .mid in ~')
  )
  t.true(narrow.endsWith('exports'))
  t.true(narrow.includes('…'))
  t.is(
    savedText(
      { base: 'a', extensions: ['.mid', '.wav', '.json'], folder: '/x' },
      { columns: 80 }
    ),
    'Saved a.mid, .wav and .json in /x'
  )
})

test('export with no file named goes in the export folder, never refused', (t) => {
  const directory = path.join(folder(), 'out')
  const target = exportTarget({
    folder: directory,
    name: 'tsynth-loop',
    stamp: '20261218-093005',
  })
  t.false('problem' in target)
  if ('problem' in target) {
    return
  }

  t.is(target.file, path.join(directory, 'tsynth-loop-20261218-093005.wav'))
  t.false(target.named)
  writeExportFile(target, 'RIFF')
  t.is(fs.readFileSync(target.file, 'utf8'), 'RIFF')
  const again = exportTarget({
    folder: directory,
    name: 'tsynth-loop',
    stamp: '20261218-093005',
  })
  t.deepEqual(again, {
    file: path.join(directory, 'tsynth-loop-20261218-093005-2.wav'),
    named: false,
    replace: false,
  })
})

test('export with no folder setting goes in the folder it was run in', (t) => {
  const cwd = folder()
  t.deepEqual(
    exportTarget({ name: 'tband-song', extension: 'mid', stamp: false, cwd }),
    { file: path.join(cwd, 'tband-song.mid'), named: false, replace: false }
  )
})

test('a named export is refused over a file without --force', (t) => {
  const cwd = folder()
  fs.writeFileSync(path.join(cwd, 'take.wav'), 'old')
  t.deepEqual(exportTarget({ named: 'take.wav', name: 'x', cwd }), {
    problem: `${path.join(cwd, 'take.wav')} already exists. Add --force to replace it.`,
  })
  const target = exportTarget({
    named: 'take.wav',
    name: 'x',
    cwd,
    force: true,
  })
  t.deepEqual(target, {
    file: path.join(cwd, 'take.wav'),
    named: true,
    replace: true,
  })
  writeExportFile(target as Exclude<typeof target, { problem: string }>, 'new')
  t.is(fs.readFileSync(path.join(cwd, 'take.wav'), 'utf8'), 'new')
})

test('a named export into a missing folder fails rather than making it', (t) => {
  const cwd = folder()
  const target = exportTarget({ named: 'nowhere/take.wav', name: 'x', cwd })
  t.throws(() => {
    writeExportFile(target as Exclude<typeof target, { problem: string }>, 'x')
  })
})
