import test from 'ava'
import {
  decodeMidi,
  DRUM_CHANNEL,
  encodeMidi,
  MAX_MIDI_BYTES,
  MidiDecodeError,
  type MidiTrack,
  variableLength,
} from '../midi.js'

const u32 = (value: number) => [
  Math.floor(value / 0x1_00_00_00) % 256,
  Math.floor(value / 0x1_00_00) % 256,
  Math.floor(value / 0x1_00) % 256,
  value % 256,
]

const ascii = (text: string) => [...text].map((char) => char.codePointAt(0)!)

const chunk = (type: string, bytes: readonly number[]) => [
  ...ascii(type),
  ...u32(bytes.length),
  ...bytes,
]

const smf = (
  format: number,
  division: number,
  tracks: ReadonlyArray<readonly number[]>,
  count = tracks.length
) =>
  new Uint8Array([
    ...chunk('MThd', [
      0,
      format,
      0,
      count,
      Math.floor(division / 256),
      division % 256,
    ]),
    ...tracks.flatMap((bytes) => chunk('MTrk', bytes)),
  ])

const endOfTrack = (delta = 0) => [...variableLength(delta), 0xff, 0x2f, 0x00]

/**
A track chunk's bytes, one event to a list.
*/
const events = (...list: ReadonlyArray<readonly number[]>) => list.flat()

/**
A file made by smf, read.
*/
const read = (...file: Parameters<typeof smf>) => decodeMidi(smf(...file))

const refusal = (bytes: Uint8Array, options = {}) => {
  try {
    decodeMidi(bytes, options)
  } catch (error) {
    if (error instanceof MidiDecodeError) {
      return error.message
    }

    throw error
  }

  return undefined
}

/**
Why a file made by smf is refused.
*/
const refused = (...file: Parameters<typeof smf>) => refusal(smf(...file))

test('reads back what encodeMidi writes for one track', (t) => {
  const track: MidiTrack = {
    channel: 0,
    program: 4,
    notes: [
      { tick: 0, note: 60, velocity: 96, duration: 48 },
      { tick: 0, note: 64, velocity: 80, duration: 48 },
      { tick: 48, note: 60, velocity: 70, duration: 96 },
    ],
  }
  const file = decodeMidi(
    encodeMidi([track], {
      tempo: 110,
      name: 'tPiano loop',
      timeSignature: [3, 4],
      end: 384,
    })
  )
  t.is(file.format, 0)
  t.is(file.ticksPerBeat, 96)
  t.is(file.name, 'tPiano loop')
  t.is(file.tempo, 110)
  t.deepEqual(file.timeSignature, [3, 4])
  t.is(file.end, 384)
  t.deepEqual(file.chunks, [{ name: 'tPiano loop', end: 384 }])
  t.deepEqual(file.tracks, [{ chunk: 0, ...track }])
})

test('reads back a type 1 song track by track', (t) => {
  const tracks: MidiTrack[] = [
    {
      name: 'Keys',
      channel: 0,
      program: 0,
      notes: [{ tick: 0, note: 60, velocity: 80, duration: 96 }],
    },
    {
      name: 'Drums (Round Kit)',
      channel: DRUM_CHANNEL,
      notes: [
        { tick: 0, note: 36, velocity: 110, duration: 12 },
        { tick: 48, note: 38, velocity: 120, duration: 12 },
        { tick: 96, note: 36, velocity: 1, duration: 12 },
      ],
    },
  ]
  const file = decodeMidi(
    encodeMidi(tracks, {
      tempo: 90,
      ticksPerBeat: 480,
      name: 'Song',
      end: 1920,
    })
  )
  t.is(file.format, 1)
  t.is(file.ticksPerBeat, 480)
  t.is(file.name, 'Song')
  t.deepEqual(
    file.chunks.map(({ name }) => name),
    ['Song', 'Keys', 'Drums (Round Kit)']
  )
  t.deepEqual(
    file.chunks.map(({ end }) => end),
    [1920, 1920, 1920]
  )
  t.deepEqual(file.tracks, [
    { chunk: 1, ...tracks[0]! },
    { chunk: 2, ...tracks[1]! },
  ])
})

test('decoding and encoding again gives the same bytes', (t) => {
  const bytes = encodeMidi(
    [
      {
        name: 'Bass',
        channel: 1,
        program: 33,
        notes: [
          { tick: 0, note: 40, velocity: 100, duration: 96 },
          { tick: 96, note: 40, velocity: 100, duration: 96 },
          { tick: 150, note: 43, velocity: 90, duration: 300 },
        ],
      },
      {
        name: 'Lead',
        channel: 2,
        notes: [{ tick: 24, note: 72, velocity: 64, duration: 24 }],
      },
    ],
    { tempo: 128, name: 'Jam', end: 384, timeSignature: [7, 8] }
  )
  const file = decodeMidi(bytes)
  const again = encodeMidi(file.tracks, {
    tempo: file.tempo!,
    ticksPerBeat: file.ticksPerBeat,
    name: file.name,
    end: file.end,
    timeSignature: file.timeSignature as [number, 8],
  })
  t.deepEqual([...again], [...bytes])
})

test('back-to-back and overlapping notes on one key stay apart', (t) => {
  const file = decodeMidi(
    encodeMidi(
      [
        {
          channel: 0,
          notes: [
            { tick: 0, note: 60, velocity: 90, duration: 96 },
            { tick: 96, note: 60, velocity: 91, duration: 96 },
            { tick: 120, note: 60, velocity: 92, duration: 200 },
          ],
        },
      ],
      { tempo: 120 }
    )
  )
  t.deepEqual(file.tracks[0]!.notes, [
    { tick: 0, note: 60, velocity: 90, duration: 96 },
    { tick: 96, note: 60, velocity: 91, duration: 96 },
    { tick: 120, note: 60, velocity: 92, duration: 200 },
  ])
})

test('reads running status and velocity 0 note offs', (t) => {
  // A note on, then four more events with no status byte, the offs as
  // note ons at velocity 0, as many programs write them.
  const file = read(0, 96, [
    events(
      [0x00, 0x90, 60, 100],
      [0x00, 64, 90],
      [0x60, 60, 0],
      [0x00, 64, 0],
      [0x00, 67, 80],
      endOfTrack(0x30)
    ),
  ])
  t.is(file.tempo, undefined)
  t.is(file.timeSignature, undefined)
  t.deepEqual(file.tracks[0]!.notes, [
    { tick: 0, note: 60, velocity: 100, duration: 96 },
    { tick: 0, note: 64, velocity: 90, duration: 96 },
    { tick: 96, note: 67, velocity: 80, duration: 48 },
  ])
  t.is(file.end, 144)
})

test('running status carries on past meta and system exclusive events', (t) => {
  const file = read(0, 96, [
    events(
      [0x00, 0x91, 60, 100],
      [0x10, 0xff, 0x01, 0x02, ...ascii('hi')],
      [0x00, 0xf0, 0x03, 0x7e, 0x09, 0xf7],
      [0x10, 60, 0],
      endOfTrack()
    ),
  ])
  t.deepEqual(file.tracks, [
    {
      chunk: 0,
      channel: 1,
      notes: [{ tick: 0, note: 60, velocity: 100, duration: 32 }],
    },
  ])
})

test('a type 0 file gives a track for each channel it plays on', (t) => {
  const file = read(0, 96, [
    events(
      [0x00, 0xff, 0x03, 0x04, ...ascii('Demo')],
      [0x00, 0xc9, 0x00],
      [0x00, 0x99, 36, 110],
      [0x00, 0x90, 60, 80],
      [0x0c, 0x89, 36, 0],
      [0x54, 0x80, 60, 0],
      endOfTrack()
    ),
  ])
  t.is(file.name, 'Demo')
  t.deepEqual(file.tracks, [
    {
      chunk: 0,
      channel: 0,
      notes: [{ tick: 0, note: 60, velocity: 80, duration: 96 }],
    },
    {
      chunk: 0,
      channel: DRUM_CHANNEL,
      program: 0,
      notes: [{ tick: 0, note: 36, velocity: 110, duration: 12 }],
    },
  ])
})

test('every tempo and time signature, the first as the file’s', (t) => {
  const file = read(1, 480, [
    events(
      [0x00, 0xff, 0x58, 0x04, 6, 3, 24, 8],
      [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20],
      [0x83, 0x60, 0xff, 0x51, 0x03, 0x09, 0x27, 0xc0],
      [0x00, 0xff, 0x58, 0x04, 4, 2, 24, 8],
      endOfTrack()
    ),
    events([0x00, 0x90, 48, 64], [0x81, 0x70, 0x80, 48, 64], endOfTrack()),
  ])
  t.is(file.tempo, 120)
  t.deepEqual(file.tempos, [
    { tick: 0, tempo: 120 },
    { tick: 480, tempo: 100 },
  ])
  t.deepEqual(file.timeSignature, [6, 8])
  t.deepEqual(file.timeSignatures, [
    { tick: 0, timeSignature: [6, 8] },
    { tick: 480, timeSignature: [4, 4] },
  ])
  t.is(file.name, undefined)
  t.deepEqual(file.chunks, [
    { name: undefined, end: 480 },
    { name: undefined, end: 240 },
  ])
  t.is(file.end, 480)
})

test('notes still held at the end stop there', (t) => {
  const file = read(0, 96, [
    events([0x00, 0x90, 60, 100], [0x00, 0x90, 60, 90], endOfTrack(0x60)),
  ])
  t.deepEqual(file.tracks[0]!.notes, [
    { tick: 0, note: 60, velocity: 100, duration: 96 },
    { tick: 0, note: 60, velocity: 90, duration: 96 },
  ])
})

test('a note off with nothing held and a note on and off together', (t) => {
  const file = read(0, 96, [
    events(
      [0x00, 0x80, 62, 0],
      [0x10, 0x90, 60, 100],
      [0x00, 0x80, 60, 0],
      endOfTrack()
    ),
  ])
  t.deepEqual(file.tracks[0]!.notes, [
    { tick: 16, note: 60, velocity: 100, duration: 1 },
  ])
  t.is(file.end, 17)
})

test('other events, other chunks and padded names are read past', (t) => {
  const lead = events(
    [0x00, 0xff, 0x03, 0x05, ...ascii('Lead'), 0],
    endOfTrack()
  )
  // No end of track: the chunk's length ends it.
  const pad = events(
    [0x00, 0xff, 0x03, 0x03, ...ascii('Pad')],
    [0x00, 0xb0, 7, 100],
    [0x00, 0xe0, 0, 64],
    [0x00, 0xd0, 30],
    [0x00, 0xa0, 60, 10],
    [0x00, 0x90, 60, 70],
    [0x30, 0x80, 60, 0]
  )
  const file = decodeMidi(
    new Uint8Array([
      ...chunk('MThd', [0, 1, 0, 2, 0, 96, 0xaa, 0xbb]),
      ...chunk('XFIH', [1, 2, 3]),
      ...chunk('MTrk', lead),
      ...chunk('MTrk', pad),
    ])
  )
  t.is(file.name, 'Lead')
  t.deepEqual(file.tracks, [
    {
      chunk: 1,
      name: 'Pad',
      channel: 0,
      notes: [{ tick: 0, note: 60, velocity: 70, duration: 48 }],
    },
  ])
  t.is(file.chunks[1]!.end, 48)
})

test('names keep their letters', (t) => {
  const name = 'Fête 🎹 ' + 'x'.repeat(300)
  const file = decodeMidi(
    encodeMidi([{ channel: 0, notes: [] }], { tempo: 120, name })
  )
  t.is(file.name, name)
  t.deepEqual(file.tracks, [])
})

test('files that are not MIDI or are broken are refused with a reason', (t) => {
  t.is(refusal(new Uint8Array()), "This isn't a MIDI file")
  const wave = new Uint8Array(ascii('RIFF....WAVE'))
  t.is(refusal(wave), "This isn't a MIDI file")
  const header = new Uint8Array([...ascii('MThd'), 0, 0, 0, 6, 0, 0])
  t.is(refusal(header), "The file's header is cut short")
  t.is(
    refused(3, 96, [endOfTrack()]),
    'The file is MIDI format 3; only formats 0, 1 and 2 can be read'
  )
  t.is(
    refused(1, 0xe2_50, [endOfTrack()]),
    'The file counts time in SMPTE frames, not beats'
  )
  t.is(refused(1, 0, [endOfTrack()]), 'The file has no beat length')
  t.is(refused(1, 96, []), 'The file has no tracks')
  t.is(
    refused(1, 96, [endOfTrack()], 3),
    'The file ends after 1 of its 3 tracks'
  )
  const cut = smf(0, 96, [
    [0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0, ...endOfTrack()],
  ])
  t.is(refusal(cut.subarray(0, -6)), 'The file ends in the middle of a track')
  t.is(
    refused(0, 96, [[0x00, 0x90, 60]]),
    'The file ends in the middle of a track'
  )
  t.is(
    refused(0, 96, [[0x00, 0xff, 0x03, 0x10, 0x41]]),
    'The file ends in the middle of a track'
  )
  t.is(
    refused(0, 96, [[0x81, 0x82, 0x83, 0x84, 0x05, 0x90, 60, 100]]),
    'A length in the file is too long (byte 22)'
  )
  t.is(
    refused(0, 96, [[0x00, 60, 100, ...endOfTrack()]]),
    "The file's events don't make sense (byte 23)"
  )
  t.is(
    refused(0, 96, [[0x00, 0x90, 60, 0x80, ...endOfTrack()]]),
    "The file's events don't make sense (byte 25)"
  )
  t.is(
    refused(0, 96, [[0x00, 0xf8, ...endOfTrack()]]),
    "The file's events don't make sense (byte 23)"
  )
})

test('files past the limits are refused', (t) => {
  const bytes = encodeMidi(
    [
      {
        channel: 0,
        notes: Array.from({ length: 20 }, (_, index) => ({
          tick: index * 24,
          note: 60,
          velocity: 80,
          duration: 12,
        })),
      },
    ],
    { tempo: 120 }
  )
  t.is(refusal(bytes, { maxNotes: 19 }), 'The file has more than 19 notes')
  t.is(decodeMidi(bytes, { maxNotes: 20 }).tracks[0]!.notes.length, 20)
  t.is(
    refusal(bytes, { maxBytes: 64 }),
    'The file is over 64 bytes, too big to read as MIDI'
  )
  t.is(
    refusal(new Uint8Array(MAX_MIDI_BYTES + 1)),
    'The file is over 16 MB, too big to read as MIDI'
  )
  t.is(
    refusal(new Uint8Array(3000), { maxBytes: 2048 }),
    'The file is over 2 kB, too big to read as MIDI'
  )
})

test('a refusal is a MidiDecodeError', (t) => {
  const error = t.throws(() => decodeMidi(new Uint8Array([1, 2, 3])), {
    instanceOf: MidiDecodeError,
  })
  t.is(error.name, 'MidiDecodeError')
  t.true(error instanceof Error)
})

test('random songs read back as they were written', (t) => {
  // A fixed linear congruential generator, so every run tests the same
  // songs. Its high bits are the random ones.
  let seed = 7
  const random = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((seed / 2_147_483_648) * below)
  }

  // Random notes by tick then note, as decodeMidi gives them, leaving out
  // any that start while the same key is still held, since which start a
  // shared key's end belongs to can't be told from the file.
  const randomNotes = () => {
    const ends = new Map<number, number>()
    return Array.from({ length: random(60) }, () => ({
      tick: random(1536),
      note: random(128),
      velocity: 1 + random(127),
      duration: 1 + random(400),
    }))
      .toSorted((a, b) =>
        a.tick === b.tick ? a.note - b.note : a.tick - b.tick
      )
      .filter(({ tick, note, duration }) => {
        if (tick < (ends.get(note) ?? 0)) {
          return false
        }

        ends.set(note, Math.min(1536, tick + duration))
        return true
      })
      .map((note) => ({
        ...note,
        duration: Math.min(note.duration, 1536 - note.tick),
      }))
  }

  for (let round = 0; round < 100; round++) {
    const tracks: MidiTrack[] = Array.from(
      { length: 1 + random(4) },
      (_, index) => ({
        name: `Track ${index + 1}`,
        channel: index === 3 ? DRUM_CHANNEL : index,
        program: random(128),
        notes: randomNotes(),
      })
    )
    const options = {
      tempo: 40 + random(200),
      ticksPerBeat: 96 * (1 + random(5)),
      name: `Song ${round}`,
      end: 1536,
      format: 1 as const,
    }
    const bytes = encodeMidi(tracks, options)
    const file = decodeMidi(bytes)
    t.is(file.tempo, options.tempo)
    t.is(file.end, 1536)
    t.deepEqual(
      file.tracks,
      tracks.map((track, index) => ({ chunk: index + 1, ...track }))
    )
    t.deepEqual(
      [
        ...encodeMidi(file.tracks, {
          ...options,
          tempo: file.tempo!,
          ticksPerBeat: file.ticksPerBeat,
          name: file.name,
        }),
      ],
      [...bytes]
    )
  }
})

test('a long song reads in good time', (t) => {
  const notes = Array.from({ length: 200_000 }, (_, index) => ({
    tick: index * 12,
    note: 36 + (index % 48),
    velocity: 90,
    duration: 24,
  }))
  const bytes = encodeMidi(
    [
      { channel: 0, notes },
      { channel: 1, notes },
    ],
    { tempo: 120 }
  )
  const started = performance.now()
  const file = decodeMidi(bytes)
  t.is(file.tracks[1]!.notes.length, 200_000)
  t.true(performance.now() - started < 5000)
})

test('many notes stacked on one key read back in order and in good time', (t) => {
  const count = 150_000
  const notes = Array.from({ length: count }, (_, index) => ({
    tick: index,
    note: 60,
    velocity: 1 + (index % 127),
    duration: count,
  }))
  const bytes = encodeMidi([{ channel: 0, notes }], { tempo: 120 })
  const started = performance.now()
  const file = decodeMidi(bytes)
  const elapsed = performance.now() - started
  t.deepEqual(file.tracks[0]!.notes, notes)
  t.true(elapsed < 1000, `took ${Math.round(elapsed)} ms`)
})
