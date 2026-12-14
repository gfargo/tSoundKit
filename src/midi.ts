import fs from 'node:fs'
import path from 'node:path'

/**
Standard MIDI files for loops, patterns and songs, so each app writes the
same file the same way: notes that end where the next one starts stay
separate, a loop keeps its full length, and names of any length are kept.
*/

/**
Ticks per quarter note, unless the app says otherwise.
*/
export const DEFAULT_TICKS_PER_BEAT = 96

/**
The General MIDI channel for drums, counted from 0 (channel 10 to a player).
*/
export const DRUM_CHANNEL = 9

export type MidiNote = {
  /**
  When the note starts, in ticks from the start of the file.
  */
  tick: number
  /**
  MIDI note number, 0 to 127.
  */
  note: number
  /**
  1 to 127. Out-of-range values are brought into range.
  */
  velocity: number
  /**
  How long the note lasts, in ticks. Notes always last at least one tick.
  */
  duration: number
}

export type MidiTrack = {
  /**
  Shown as the track's name in a sequencer.
  */
  name?: string
  /**
  0 to 15. Use DRUM_CHANNEL for drums.
  */
  channel: number
  /**
  A General MIDI program, 0 to 127, set at the start of the track.
  */
  program?: number
  notes: readonly MidiNote[]
}

export type MidiFileOptions = {
  /**
  Beats per minute.
  */
  tempo: number
  ticksPerBeat?: number
  /**
  The file's name, shown by most sequencers as the song or first track name.
  */
  name?: string
  /**
  The tick the loop or song ends on, which is its length in ticks. Notes
  that start at or after it are left out, notes that run past it are cut
  short, and the file ends there even when its last bar is silent. Leave it
  out to end at the last note.
  */
  end?: number
  /**
  0 puts every track in one chunk; 1 gives a tempo track and then one chunk
  per track. The default is 0 for one track and 1 for more.
  */
  format?: 0 | 1
  /**
  Beats per bar and the beat's note value. The default is 4/4.
  */
  timeSignature?: readonly [number, 4 | 8 | 16 | 2]
}

type Event = {
  tick: number
  /**
  At the same tick: meta first, then note-offs, then note-ons.
  */
  order: number
  bytes: readonly number[]
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, Math.round(value)))

/**
A MIDI variable-length quantity.
*/
export const variableLength = (value: number): number[] => {
  let rest = Math.max(0, Math.floor(value))
  const bytes = [rest & 0x7f]
  rest = Math.floor(rest / 128)
  while (rest > 0) {
    bytes.unshift((rest & 0x7f) | 0x80)
    rest = Math.floor(rest / 128)
  }

  return bytes
}

const textEncoder = new TextEncoder()

const metaText = (type: number, text: string): number[] => {
  const bytes = [...textEncoder.encode(text)]
  return [0xff, type, ...variableLength(bytes.length), ...bytes]
}

const tempoMeta = (tempo: number): number[] => {
  const micros = clamp(60_000_000 / Math.max(1, tempo), 1, 0xff_ff_ff)
  return [
    0xff,
    0x51,
    0x03,
    (micros >> 16) & 0xff,
    (micros >> 8) & 0xff,
    micros & 0xff,
  ]
}

const timeSignatureMeta = ([beats, unit]: readonly [
  number,
  number,
]): number[] => [
  0xff,
  0x58,
  0x04,
  clamp(beats, 1, 255),
  Math.round(Math.log2(unit)),
  24,
  8,
]

const noteEvents = (track: MidiTrack, length: number | undefined): Event[] => {
  const channel = clamp(track.channel, 0, 15)
  const events: Event[] = []
  if (track.program !== undefined) {
    events.push({
      tick: 0,
      order: 0,
      bytes: [0xc0 | channel, clamp(track.program, 0, 127)],
    })
  }

  for (const { tick, note, velocity, duration } of track.notes) {
    const start = Math.max(0, Math.round(tick))
    if (length !== undefined && start >= length) {
      continue
    }

    let end = start + Math.max(1, Math.round(duration))
    if (length !== undefined) {
      end = Math.min(end, length)
    }

    const pitch = clamp(note, 0, 127)
    events.push(
      {
        tick: start,
        order: 2,
        bytes: [0x90 | channel, pitch, clamp(velocity, 1, 127)],
      },
      { tick: end, order: 1, bytes: [0x80 | channel, pitch, 0] }
    )
  }

  return events
}

const chunk = (events: Event[], end: number): number[] => {
  // Sorting is stable, so events at the same tick and order keep theirs.
  const sorted = events.toSorted((a, b) =>
    a.tick === b.tick ? a.order - b.order : a.tick - b.tick
  )
  const last = sorted.at(-1)?.tick ?? 0
  const bytes: number[] = []
  let now = 0
  for (const { tick, bytes: data } of sorted) {
    bytes.push(...variableLength(tick - now), ...data)
    now = tick
  }

  bytes.push(...variableLength(Math.max(end, last) - now), 0xff, 0x2f, 0x00)
  const size = bytes.length
  return [
    0x4d,
    0x54,
    0x72,
    0x6b,
    (size >>> 24) & 0xff,
    (size >> 16) & 0xff,
    (size >> 8) & 0xff,
    size & 0xff,
    ...bytes,
  ]
}

const header = (
  format: number,
  tracks: number,
  ticksPerBeat: number
): number[] => [
  0x4d,
  0x54,
  0x68,
  0x64,
  0,
  0,
  0,
  6,
  0,
  format,
  (tracks >> 8) & 0xff,
  tracks & 0xff,
  (ticksPerBeat >> 8) & 0x7f,
  ticksPerBeat & 0xff,
]

/**
Checks a MIDI file's options. Returns why they can't be used, or nothing
when they are fine.
*/
export const midiOptionsProblem = (
  options: MidiFileOptions
): string | undefined => {
  if (!(Number.isFinite(options.tempo) && options.tempo > 0)) {
    return 'The tempo must be a number above 0'
  }

  const ticks = options.ticksPerBeat ?? DEFAULT_TICKS_PER_BEAT
  if (!(Number.isSafeInteger(ticks) && ticks >= 1 && ticks <= 0x7f_ff)) {
    return 'Ticks per beat must be a whole number from 1 to 32767'
  }

  if (
    options.end !== undefined &&
    !(Number.isFinite(options.end) && options.end >= 0)
  ) {
    return 'The end must be 0 ticks or more'
  }

  return undefined
}

/**
Encode tracks as a Standard MIDI File. Throws when the options can't be used
(see midiOptionsProblem).
*/
export const encodeMidi = (
  tracks: readonly MidiTrack[],
  options: MidiFileOptions
): Uint8Array => {
  const problem = midiOptionsProblem(options)
  if (problem !== undefined) {
    throw new RangeError(problem)
  }

  const ticksPerBeat = options.ticksPerBeat ?? DEFAULT_TICKS_PER_BEAT
  const length = options.end === undefined ? undefined : Math.round(options.end)
  const format = options.format ?? (tracks.length === 1 ? 0 : 1)
  const end = length ?? 0
  const songMeta: Event[] = [
    ...(options.name === undefined
      ? []
      : [{ tick: 0, order: 0, bytes: metaText(0x03, options.name) }]),
    { tick: 0, order: 0, bytes: tempoMeta(options.tempo) },
    {
      tick: 0,
      order: 0,
      bytes: timeSignatureMeta(options.timeSignature ?? [4, 4]),
    },
  ]

  if (format === 0) {
    const events = [
      ...songMeta,
      ...tracks.flatMap((track) => noteEvents(track, length)),
    ]
    return new Uint8Array([
      ...header(0, 1, ticksPerBeat),
      ...chunk(events, end),
    ])
  }

  // A loop, not Math.max(...ticks): spreading tens of thousands of ticks as
  // arguments overflows the stack.
  const trackEvents = tracks.map((track) => noteEvents(track, length))
  let trackEnd = end
  for (const events of trackEvents) {
    for (const event of events) {
      trackEnd = Math.max(trackEnd, event.tick)
    }
  }

  const chunks = [
    chunk(songMeta, trackEnd),
    ...tracks.map((track, index) =>
      chunk(
        [
          ...(track.name === undefined
            ? []
            : [{ tick: 0, order: 0, bytes: metaText(0x03, track.name) }]),
          ...trackEvents[index]!,
        ],
        trackEnd
      )
    ),
  ]
  return new Uint8Array([
    ...header(1, chunks.length, ticksPerBeat),
    ...chunks.flat(),
  ])
}

/**
A date and time for a file name, in local time: `20261214-093005` for
9:30:05 in the morning on 14 December 2026. Names stamped this way sort by
when they were made, and have no colons or spaces for any file system to
trip on. Pair it with `writeNewFile` so two saves in the same second still
get their own files. Throws a RangeError for an invalid date.
*/
export const fileStamp = (now: Date = new Date()): string => {
  if (Number.isNaN(now.getTime())) {
    throw new RangeError('fileStamp needs a valid date.')
  }

  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  return (
    `${pad(now.getFullYear(), 4)}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

/**
Write a file that doesn't exist yet: `name.ext`, or `name-2.ext`,
`name-3.ext` and so on when it does. Returns the path it wrote.
*/
export const writeNewFile = (
  directory: string,
  name: string,
  extension: string,
  bytes: Uint8Array
): string => {
  for (let count = 1; ; count++) {
    const file = path.join(
      directory,
      `${name}${count === 1 ? '' : `-${count}`}${extension}`
    )
    try {
      fs.writeFileSync(file, bytes, { flag: 'wx' })
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }
  }
}
