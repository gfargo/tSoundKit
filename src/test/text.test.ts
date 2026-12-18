import path from 'node:path'
import test from 'ava'
import {
  cellWidth,
  fitCells,
  homeShort,
  padCells,
  shortPath,
  truncateCells,
} from '../text.js'

const home = path.join(path.sep, 'home', 'ana')
const file = (...parts: string[]) => path.join(home, ...parts)

test('cellWidth counts terminal cells, not characters', (t) => {
  t.is(cellWidth('kick'), 4)
  t.is(cellWidth('ドラム'), 6)
  t.is(cellWidth('é'), 1, 'a combining mark takes no cell')
  t.is(cellWidth('\u{1B}[31mred\u{1B}[39m'), 3, 'escape codes take none')
})

test('padCells pads by cells, on either side or both', (t) => {
  t.is(padCells('ドラム', 8), 'ドラム  ')
  t.is(padCells('ab', 5, 'right'), '   ab')
  t.is(padCells('ab', 5, 'center'), ' ab  ')
  t.is(padCells('too long', 3), 'too long')
})

test('truncateCells cuts by cells and never splits a wide character', (t) => {
  t.is(truncateCells('kick drum', 20), 'kick drum')
  t.is(truncateCells('kick drum', 6), 'kick …')
  const cut = truncateCells('ドラムキット', 6)
  t.true(cellWidth(cut) <= 6, cut)
  t.true(cut.endsWith('…'))
  t.is(truncateCells('abcdefghij', 5, { position: 'middle' }), 'ab…ij')
  t.is(truncateCells('anything', 0), '')
})

test('fitCells makes a fixed column', (t) => {
  t.is(fitCells('kick drum', 6), 'kick …')
  t.is(fitCells('hat', 6), 'hat   ')
  t.is(cellWidth(fitCells('ドラムキット', 7)), 7)
})

test('homeShort writes the home folder as ~', (t) => {
  t.is(
    homeShort(file('Music', 'kick.wav'), home),
    `~${path.sep}Music${path.sep}kick.wav`
  )
  t.is(homeShort(home, home), '~')
  t.is(homeShort(`${home}er${path.sep}x`, home), `${home}er${path.sep}x`)
  t.is(homeShort('/tmp/x.wav', ''), '/tmp/x.wav')
})

test('shortPath keeps the start and the file name, cutting the middle', (t) => {
  const long = file('Music', 'tDrums', 'exports', 'session-one', 'kick-2.wav')
  const full = homeShort(long, home)
  t.is(shortPath(long, 80, { home }), full)
  const short = shortPath(long, 24, { home })
  t.is(cellWidth(short), 24)
  t.true(short.startsWith('~'), short)
  t.true(short.endsWith(`${path.sep}kick-2.wav`), short)
  t.true(short.includes('…'))
  const tiny = shortPath(long, 8, { home })
  t.true(cellWidth(tiny) <= 8, tiny)
  t.true(tiny.includes('…'))
})
