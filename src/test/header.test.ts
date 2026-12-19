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
  t.like(soundPart({ noPlayer: true }), {
    text: 'sound: no player',
    problem: true,
  })
  t.like(soundPart({ failed: true }), {
    text: 'sound: failed',
    short: 'no sound',
    problem: true,
  })
  t.like(soundPart({ player: 'sox', failed: true }), {
    text: 'sound: sox failed',
    short: 'no sound',
    problem: true,
  })
  t.like(soundPart({ player: 'powershell', looseTiming: true }), {
    text: 'sound: powershell (loose timing)',
    short: 'loose timing',
    problem: true,
  })
  t.is(soundPart({ player: 'sox' }), undefined)

  const all = parts(60, { noPlayer: true })
  for (let width = 60; width >= 20; width--) {
    const shown = fitHeader(all, width)
    t.true(
      shown.some(({ text }) => text.endsWith('no player')),
      `sound shown at ${width}`
    )
  }
})

test('a player still starting is fine, not "no player"', (t) => {
  t.is(soundPart({}), undefined)
  t.is(soundPart({ player: undefined }), undefined)
})

test('sound the player turned off or muted shows plainly, and stays', (t) => {
  const off = soundPart({ off: true })
  t.deepEqual(off, { text: 'sound: off', short: 'no sound' })
  t.like(soundPart({ off: true, noPlayer: true }), { text: 'sound: off' })
  t.deepEqual(soundPart({ player: 'sox', muted: true }), {
    text: 'muted',
    color: 'muted',
  })
  t.like(
    soundPart({ muted: true, noPlayer: true }),
    { problem: true },
    'a problem shows over muted'
  )

  for (const sound of [{ off: true }, { muted: true }]) {
    const all = parts(60, sound)
    for (let width = 60; width >= 20; width--) {
      const shown = fitHeader(all, width)
      t.true(
        shown.some(({ text }) =>
          ['sound: off', 'no sound', 'muted'].includes(text)
        ),
        `sound shown at ${width}`
      )
      t.false(shown.some(({ problem }) => problem === true))
    }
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
  const all = parts(60, { noPlayer: true })
  t.deepEqual(texts(fitHeader(all, 55)), [
    'tDrums',
    '▶ playing',
    '120 BPM',
    'swing 60%',
    'sound: no player',
  ])
  t.deepEqual(texts(fitHeader(all, 54)), [
    'tDrums',
    '▶ playing',
    '120 BPM',
    'sound: no player',
  ])
  // The playing part shortens before the problem does.
  t.deepEqual(texts(fitHeader(all, 43)), [
    'tDrums',
    '▶',
    '120 BPM',
    'sound: no player',
  ])
  t.deepEqual(texts(fitHeader(all, 29)), [
    'tDrums',
    '▶',
    '120 BPM',
    'no player',
  ])
  for (const width of [55, 54, 43, 29]) {
    t.true(headerWidth(fitHeader(all, width)) <= width)
  }
})

test('widths are in cells', (t) => {
  t.is(headerWidth([{ text: 'ドラム' }, { text: 'a' }]), 6 + 2 + 1)
})

test('a part with wordings between takes each before its short text', (t) => {
  const sync: HeaderPart = {
    text: 'sync: following tdrums',
    between: ['sync: following'],
    short: 'sync: follow',
    shorten: 4,
    drop: 3,
  }
  const all = [{ text: 'tBand' }, { text: '120 BPM' }, sync]
  // 'tBand  120 BPM  ' is 16 cells.
  t.is(texts(fitHeader(all, 38)).at(-1), 'sync: following tdrums')
  t.is(texts(fitHeader(all, 37)).at(-1), 'sync: following')
  t.is(texts(fitHeader(all, 31)).at(-1), 'sync: following')
  t.is(texts(fitHeader(all, 30)).at(-1), 'sync: follow')
  t.deepEqual(texts(fitHeader(all, 27)), ['tBand', '120 BPM'])
  // A part that always stays steps down the same way, once nothing drops.
  const fixed = [{ text: 'tBand' }, { ...sync, drop: undefined }]
  t.deepEqual(texts(fitHeader(fixed, 22)), ['tBand', 'sync: following'])
  t.deepEqual(texts(fitHeader(fixed, 20)), ['tBand', 'sync: follow'])
})
