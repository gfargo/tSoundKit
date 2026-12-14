import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import test from 'ava'
import {
  DRUM_CHANNEL,
  encodeMidi,
  fileStamp,
  midiOptionsProblem,
  variableLength,
  writeNewFile,
} from '../midi.js'

type Parsed = {
  format: number
  ticksPerBeat: number
  tracks: Array<Array<{ tick: number; bytes: number[] }>>
}

const readLength = (bytes: Uint8Array, at: number): [number, number] => {
  let value = 0
  let index = at
  for (;;) {
    const byte = bytes[index++]!
    value = value * 128 + (byte % 128)
    if (byte < 128) {
      return [value, index]
    }
  }
}

const parse = (bytes: Uint8Array): Parsed => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const format = view.getUint16(8)
  const count = view.getUint16(10)
  const ticksPerBeat = view.getUint16(12)
  const tracks: Parsed['tracks'] = []
  let at = 14
  for (let track = 0; track < count; track++) {
    const size = view.getUint32(at + 4)
    const end = at + 8 + size
    let index = at + 8
    let tick = 0
    const events: Array<{ tick: number; bytes: number[] }> = []
    while (index < end) {
      const [delta, next] = readLength(bytes, index)
      tick += delta
      index = next
      const status = bytes[index]!
      let length: number
      if (status === 0xff) {
        const [metaLength, dataAt] = readLength(bytes, index + 2)
        length = dataAt - index + metaLength
      } else {
        length = status >= 0xc0 && status < 0xe0 ? 2 : 3
      }

      events.push({ tick, bytes: [...bytes.slice(index, index + length)] })
      index += length
    }

    tracks.push(events)
    at = end
  }

  return { format, ticksPerBeat, tracks }
}

const notesOf = (events: Parsed['tracks'][number]) =>
  events
    .filter(({ bytes }) => bytes[0]! < 0xa0)
    .map(({ tick, bytes }) => [
      tick,
      bytes[0]! >= 0x90 ? 'on' : 'off',
      bytes[1],
    ])

test('variable-length quantities', (t) => {
  t.deepEqual(variableLength(0), [0])
  t.deepEqual(variableLength(127), [0x7f])
  t.deepEqual(variableLength(128), [0x81, 0x00])
  t.deepEqual(variableLength(0x0f_ff_ff_ff), [0xff, 0xff, 0xff, 0x7f])
})

test('one track makes a type 0 file with tempo and name', (t) => {
  const file = parse(
    encodeMidi(
      [
        {
          channel: 0,
          program: 0,
          notes: [{ tick: 0, note: 60, velocity: 96, duration: 48 }],
        },
      ],
      { tempo: 120, name: 'tPiano loop' }
    )
  )
  t.is(file.format, 0)
  t.is(file.ticksPerBeat, 96)
  t.is(file.tracks.length, 1)
  const [name, tempo] = file.tracks[0]!
  t.deepEqual(name!.bytes.slice(0, 3), [0xff, 0x03, 11])
  t.deepEqual(tempo!.bytes, [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20])
  t.deepEqual(notesOf(file.tracks[0]!), [
    [0, 'on', 60],
    [48, 'off', 60],
  ])
  t.deepEqual(file.tracks[0]!.at(-1), { tick: 48, bytes: [0xff, 0x2f, 0x00] })
})

test('a long name keeps its whole length', (t) => {
  const name = 'x'.repeat(200)
  const file = parse(
    encodeMidi([{ channel: 0, notes: [] }], { tempo: 100, name })
  )
  const meta = file.tracks[0]![0]!.bytes
  t.deepEqual(meta.slice(0, 4), [0xff, 0x03, 0x81, 0x48])
  t.is(meta.length, 4 + 200)
})

test('a note that ends where the next starts stays separate', (t) => {
  const file = parse(
    encodeMidi(
      [
        {
          channel: 0,
          notes: [
            { tick: 0, note: 60, velocity: 90, duration: 96 },
            { tick: 96, note: 60, velocity: 90, duration: 96 },
          ],
        },
      ],
      { tempo: 120 }
    )
  )
  t.deepEqual(notesOf(file.tracks[0]!), [
    [0, 'on', 60],
    [96, 'off', 60],
    [96, 'on', 60],
    [192, 'off', 60],
  ])
})

test('an end keeps the loop whole and cuts what runs past it', (t) => {
  const file = parse(
    encodeMidi(
      [
        {
          channel: 0,
          notes: [
            { tick: 0, note: 60, velocity: 90, duration: 10 },
            { tick: 300, note: 62, velocity: 90, duration: 200 },
            { tick: 384, note: 64, velocity: 90, duration: 10 },
          ],
        },
      ],
      { tempo: 120, end: 384 }
    )
  )
  t.deepEqual(notesOf(file.tracks[0]!), [
    [0, 'on', 60],
    [10, 'off', 60],
    [300, 'on', 62],
    [384, 'off', 62],
  ])
  t.is(file.tracks[0]!.at(-1)!.tick, 384)
})

test('a silent last bar still ends the file at its end', (t) => {
  const file = parse(
    encodeMidi(
      [
        {
          channel: DRUM_CHANNEL,
          notes: [{ tick: 0, note: 36, velocity: 100, duration: 12 }],
        },
      ],
      { tempo: 100, end: 768 }
    )
  )
  t.is(file.tracks[0]!.at(-1)!.tick, 768)
  t.is(file.tracks[0]!.find(({ bytes }) => bytes[0] === 0x99)?.bytes[1], 36)
})

test('several tracks make a type 1 file with a tempo track', (t) => {
  const file = parse(
    encodeMidi(
      [
        {
          name: 'Keys',
          channel: 0,
          program: 4,
          notes: [{ tick: 0, note: 60, velocity: 80, duration: 96 }],
        },
        {
          name: 'Drums',
          channel: DRUM_CHANNEL,
          notes: [{ tick: 48, note: 38, velocity: 120, duration: 12 }],
        },
      ],
      { tempo: 90, name: 'Song', end: 384 }
    )
  )
  t.is(file.format, 1)
  t.is(file.tracks.length, 3)
  t.false(file.tracks[0]!.some(({ bytes }) => bytes[0]! < 0xf0))
  t.deepEqual(file.tracks[1]![1]!.bytes, [0xc0, 4])
  t.deepEqual(notesOf(file.tracks[2]!), [
    [48, 'on', 38],
    [60, 'off', 38],
  ])
  for (const track of file.tracks) {
    t.is(track.at(-1)!.tick, 384)
  }
})

test('several long tracks encode without running out of stack', (t) => {
  // Run in its own process: AVA's worker threads have a bigger stack than
  // an app's main thread, which hid the overflow.
  const script = `
    import { encodeMidi } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, '..', 'midi.js')).href)}
    const notes = Array.from({ length: 50000 }, (_, index) => ({
      tick: index * 24, note: 60, velocity: 80, duration: 12,
    }))
    const bytes = encodeMidi([{ channel: 0, notes }, { channel: 1, notes }], { tempo: 120 })
    process.stdout.write(String(bytes.length))
  `
  const output = execFileSync(
    process.execPath,
    ['--input-type=module', '--eval', script],
    { encoding: 'utf8' }
  )
  t.true(Number(output) > 0)
})

test('values out of range are brought into range', (t) => {
  const file = parse(
    encodeMidi(
      [
        {
          channel: 20,
          notes: [{ tick: -5, note: 200, velocity: 0, duration: 0 }],
        },
      ],
      { tempo: 120 }
    )
  )
  t.deepEqual(
    file.tracks[0]!.filter(({ bytes }) => bytes[0]! < 0xf0).map(
      ({ tick, bytes }) => [tick, ...bytes]
    ),
    [
      [0, 0x9f, 127, 1],
      [1, 0x8f, 127, 0],
    ]
  )
})

test('options that cannot be used are named', (t) => {
  t.truthy(midiOptionsProblem({ tempo: 0 }))
  t.truthy(midiOptionsProblem({ tempo: 120, ticksPerBeat: 0 }))
  t.truthy(midiOptionsProblem({ tempo: 120, end: -1 }))
  t.is(midiOptionsProblem({ tempo: 120 }), undefined)
  t.throws(() => encodeMidi([], { tempo: NaN }), {
    instanceOf: RangeError,
  })
})

test('writes a new file each time', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-midi-'))
  const bytes = new Uint8Array([1, 2, 3])
  t.is(
    writeNewFile(directory, 'loop', '.mid', bytes),
    path.join(directory, 'loop.mid')
  )
  t.is(
    writeNewFile(directory, 'loop', '.mid', bytes),
    path.join(directory, 'loop-2.mid')
  )
  t.is(
    writeNewFile(directory, 'loop', '.mid', bytes),
    path.join(directory, 'loop-3.mid')
  )
  t.deepEqual(
    [...fs.readFileSync(path.join(directory, 'loop-2.mid'))],
    [1, 2, 3]
  )
  fs.rmSync(directory, { recursive: true })
})

test('a file stamp is the local date and time, sortable and safe in a name', (t) => {
  t.is(fileStamp(new Date(2026, 11, 14, 9, 30, 5)), '20261214-093005')
  t.is(fileStamp(new Date(2027, 0, 1, 23, 59, 59)), '20270101-235959')
  t.regex(fileStamp(), /^\d{8}-\d{6}$/v)
  t.true(
    fileStamp(new Date(2026, 8, 30, 23, 0, 0)) <
      fileStamp(new Date(2026, 9, 1, 0, 0, 0))
  )
})

test('a file stamp follows the time zone, not UTC', (t) => {
  // 02:00 UTC on 14 December is still the evening of the 13th in New York
  // and already the afternoon of the 14th in Auckland.
  const module = pathToFileURL(
    path.join(import.meta.dirname, '..', 'midi.js')
  ).href
  const script = `
    import { fileStamp } from ${JSON.stringify(module)}
    process.stdout.write(fileStamp(new Date('2026-12-14T02:00:00Z')))
  `
  const stampIn = (zone: string) =>
    execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
      encoding: 'utf8',
      env: { ...process.env, ...Object.fromEntries([['TZ', zone]]) },
    })
  t.is(stampIn('America/New_York'), '20261213-210000')
  t.is(stampIn('Pacific/Auckland'), '20261214-150000')
  t.is(stampIn('UTC'), '20261214-020000')
})

test('a file stamp refuses an invalid date', (t) => {
  t.throws(() => fileStamp(new Date(NaN)), { instanceOf: RangeError })
})
