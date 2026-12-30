import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import {
  fitToScale,
  harmonicasFor,
  keyReason,
  parseScale,
  PlayKey,
  SCALE_INSTRUMENTS,
  SCALE_KINDS,
  scaleNotes,
} from '../scales.js'
import { changeJamKey, joinSync } from '../sync.js'
import { delay } from '../testing.js'

const read = (text: string): string | undefined => {
  const scale = parseScale(text)
  return scale && `${scale.name}: ${scaleNotes(scale).join(' ')}`
}

test('reads scales by name', (t) => {
  t.is(read('D celtic'), 'D celtic: D E F G A C')
  t.is(read('d  Amara'), 'D celtic: D E F G A C')
  t.is(read('D kurd'), 'D minor: D E F G A Bb C')
  t.is(read('Am'), 'A minor: A B C D E F G')
  t.is(read('F#m'), 'F# minor: F# G# A B C# D E')
  t.is(read('Bb'), 'Bb major: Bb C D Eb F G A')
  t.is(read('E minor pentatonic'), 'E minor pentatonic: E G A B D')
  t.is(read('A blues'), 'A blues: A C D D# E G')
})

test('reads instruments, and the positions of a harmonica', (t) => {
  t.is(read('C harmonica'), 'C major: C D E F G A B')
  t.is(read('C harmonica 2nd'), 'G mixolydian: G A B C D E F')
  t.is(read('C harp 3rd'), 'D dorian: D E F G A B C')
  t.is(read('tin whistle'), 'D major: D E F# G A B C#')
  t.is(read('G native american flute'), 'G minor pentatonic: G Bb C D F')
  t.is(read('ukulele'), 'C major: C D E F G A B')
  t.is(read('D uke'), 'D major: D E F# G A B C#')
})

test('reads a list of notes, the main one first', (t) => {
  t.is(read('D3 A3 C4 D4 E4 F4 G4 A4 C5'), 'D celtic: D E F G A C')
  t.is(read('D / A, C, D, E, F, G, A'), 'D celtic: D E F G A C')
  t.is(read('D E G A#'), 'D E G A#: D E G A#')
})

test('anything else is not a scale', (t) => {
  for (const text of [
    '',
    'H minor',
    'D wrong',
    'celtic',
    '2nd',
    'D D D',
    'D kalimba 2nd',
  ]) {
    t.is(parseScale(text), undefined, `read ${text}`)
  }

  t.is(keyReason('D celtic'), undefined)
  t.true(keyReason('D wrong')?.includes('must be a scale'))
})

test('every scale and instrument reads back by its name', (t) => {
  for (const { name, also = [], steps } of SCALE_KINDS) {
    for (const each of [name, ...also]) {
      for (const root of ['C', 'F#', 'Bb']) {
        const scale = parseScale(`${root} ${each}`)
        t.deepEqual(scale?.steps, steps, `for ${each}`)
        t.deepEqual(parseScale(scale!.name), scale)
      }
    }
  }

  for (const { name, also = [], steps } of SCALE_INSTRUMENTS) {
    for (const each of [name, ...also]) {
      t.deepEqual(parseScale(`E ${each}`)?.steps, steps, `for ${each}`)
      t.truthy(parseScale(each), `for ${each}`)
    }
  }
})

test('moves a note to the nearest one in the scale', (t) => {
  const celtic = parseScale('D celtic')!
  t.is(fitToScale(62, celtic), 62)
  t.is(fitToScale(70, celtic), 69, 'Bb to A')
  t.is(fitToScale(71, celtic), 72, 'B to C')
  t.is(fitToScale(66, celtic), 65, 'the lower of two as near')
  for (let note = 0; note < 128; note++) {
    const fitted = fitToScale(note, celtic)
    t.true(fitted >= 0 && fitted <= 127)
    t.is(fitToScale(fitted, celtic), fitted)
  }
})

test('says which harmonicas have every note', (t) => {
  t.deepEqual(harmonicasFor(parseScale('D celtic')!), ['C', 'F'])
  t.deepEqual(harmonicasFor(parseScale('D kurd')!), ['F'])
  t.deepEqual(harmonicasFor(parseScale('A blues')!), [])
})

test('the key says when it changes, and keeps what it cannot read out', (t) => {
  const key = new PlayKey()
  let changes = 0
  key.listen(() => {
    changes++
  })
  t.is(key.fit(61), 61)
  t.true(key.set('D celtic'))
  t.true(key.set('D amara'))
  t.false(key.set('nonsense'))
  t.is(changes, 1)
  t.deepEqual(key.fitAll([67, 70, 74]), [67, 69, 74])
  t.deepEqual(key.fitAll([69, 70]), [69])
  t.true(key.set(''))
  t.true(key.has(61))
  t.is(changes, 2)
})

test('a jam is in one key, changed from inside or outside it', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-'))
  const address =
    process.platform === 'win32'
      ? String.raw`\\.\pipe\tsoundkit-key-test-${process.pid}`
      : path.join(folder, 's.sock')
  t.is(await changeJamKey('C', { address }), undefined, 'no jam')
  const until = async (check: () => boolean) => {
    for (let tries = 0; tries < 300 && !check(); tries++) {
      // eslint-disable-next-line no-await-in-loop -- polling a socket
      await delay(10)
    }

    return check()
  }

  const join = async (app: string, text = '') => {
    const key = new PlayKey(text)
    return { key, link: await joinSync({ app, tempo: 100, address, key }) }
  }

  const drums = await join('tdrums', 'D celtic')
  const piano = await join('tpiano')
  t.true(await until(() => piano.key.text === 'D celtic'))
  piano.link.jam.setKey?.('G major')
  t.true(await until(() => drums.key.text === 'G major'))
  t.is(await changeJamKey('Am', { address }), 'A minor')
  t.true(await until(() => piano.key.text === 'A minor'))
  t.is(drums.link.apps.length, 2, 'the one asking is no app')
  t.is(await changeJamKey('nonsense', { address }), 'A minor')
  t.is(await changeJamKey('', { address }), '')
  t.true(await until(() => piano.key.text === ''))
  piano.link.close()
  drums.link.close()
})
