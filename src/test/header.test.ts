import test from 'ava'
import {
  fitHeader,
  fxPart,
  headerParts,
  headerWidth,
  soundPart,
  unlessDefault,
  type HeaderPart,
} from '../header.js'

const texts = (parts: readonly HeaderPart[]) => parts.map(({ text }) => text)

const parts = (swing: number, sound: Parameters<typeof soundPart>[0]) =>
  headerParts([
    { text: 'tDrums', bold: true },
    { text: '▶ playing', short: '▶' },
    { text: '120 BPM', strong: '120' },
    unlessDefault(swing, 50, (value) => ({
      text: `swing ${value}%`,
      drop: 2,
    })),
    { text: 'kit Circuit', drop: 5 },
    soundPart(sound),
    fxPart({ type: 'state', strip: 'tdrums', look: 'Dub', delay: 0 }),
  ])

test('values at their defaults and a working player are left out', (t) => {
  t.deepEqual(texts(parts(50, { player: 'sox' })), [
    'tDrums',
    '▶ playing',
    '120 BPM',
    'kit Circuit',
    '→ tFx Dub',
  ])
  t.deepEqual(texts(parts(60, { player: 'sox' })).slice(3, 4), ['swing 60%'])
})

test('headerParts leaves out what is false or undefined', (t) => {
  t.deepEqual(
    texts(headerParts([{ text: 'a' }, false, undefined, { text: 'b' }])),
    ['a', 'b']
  )
})

test('sound problems have a short form and are never dropped', (t) => {
  t.like(soundPart({ off: true }), { text: 'sound: off', problem: true })
  t.like(soundPart({ noPlayer: true }), { text: 'sound: no player' })
  t.like(soundPart({ player: 'powershell', looseTiming: true }), {
    text: 'sound: powershell (loose timing)',
    short: 'loose timing',
  })
  t.is(soundPart({ player: 'sox' }), undefined)

  const all = parts(60, { off: true })
  for (let width = 60; width >= 20; width--) {
    const shown = fitHeader(all, width)
    t.true(
      shown.some(({ text }) => text === 'sound: off' || text === 'no sound'),
      `sound shown at ${width}`
    )
  }
})

test('the tFx part drops first, after shortening to "→ tFx"', (t) => {
  const all = parts(60, { player: 'sox' })
  const full = headerWidth(all)
  t.deepEqual(texts(fitHeader(all, full)), texts(all))
  const shorter = texts(fitHeader(all, full - 1))
  t.is(shorter.at(-1), '→ tFx')
  t.true(shorter.includes('swing 60%'))
  const narrower = texts(fitHeader(all, full - 6))
  t.false(narrower.some((text) => text.startsWith('→')))
  t.true(narrower.includes('swing 60%'), 'swing stays while tFx goes')
  t.is(fxPart(undefined), undefined)
})

test('parts go whole, highest drop first, and fixed parts shorten last', (t) => {
  const all = parts(60, { off: true })
  t.deepEqual(texts(fitHeader(all, 49)), [
    'tDrums',
    '▶ playing',
    '120 BPM',
    'swing 60%',
    'sound: off',
  ])
  t.deepEqual(texts(fitHeader(all, 48)), [
    'tDrums',
    '▶ playing',
    '120 BPM',
    'sound: off',
  ])
  // The playing part shortens before the problem does.
  t.deepEqual(texts(fitHeader(all, 37)), [
    'tDrums',
    '▶',
    '120 BPM',
    'sound: off',
  ])
  t.deepEqual(texts(fitHeader(all, 29)), ['tDrums', '▶', '120 BPM', 'no sound'])
  for (const width of [49, 48, 37, 29]) {
    t.true(headerWidth(fitHeader(all, width)) <= width)
  }
})

test('widths are in cells', (t) => {
  t.is(headerWidth([{ text: 'ドラム' }, { text: 'a' }]), 6 + 2 + 1)
})
