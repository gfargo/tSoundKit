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

/**
The largest file decodeMidi reads unless told otherwise: 16 MB.
*/
export const MAX_MIDI_BYTES = 16 * 1024 * 1024

/**
The most notes decodeMidi reads unless told otherwise.
*/
export const MAX_MIDI_NOTES = 1_000_000

export type DecodeMidiOptions = {
  /**
  Refuse files bigger than this many bytes. The default is MAX_MIDI_BYTES.
  */
  maxBytes?: number
  /**
  Refuse files with more notes than this. The default is MAX_MIDI_NOTES.
  */
  maxNotes?: number
}

export type DecodedMidiTrack = MidiTrack & {
  /**
  The track chunk the notes came from, counted from 0.
  */
  chunk: number
  notes: MidiNote[]
}

export type DecodedMidi = {
  /**
  0 is one track chunk, 1 is tracks played together, 2 is separate patterns.
  */
  format: 0 | 1 | 2
  ticksPerBeat: number
  /**
  The first track chunk's name: the song's name in files encodeMidi writes.
  */
  name: string | undefined
  /**
  The first tempo the file sets, in beats per minute to two decimals, or
  nothing when it sets none (players then take 120).
  */
  tempo: number | undefined
  /**
  Every tempo the file sets, in tick order.
  */
  tempos: Array<{ tick: number; tempo: number }>
  /**
  The first time signature the file sets: beats per bar and the beat's
  note value.
  */
  timeSignature: [number, number] | undefined
  /**
  Every time signature the file sets, in tick order.
  */
  timeSignatures: Array<{ tick: number; timeSignature: [number, number] }>
  /**
  The tick the file ends on: its last end of track or note end.
  */
  end: number
  /**
  Each track chunk's name and the tick it ends on, in file order.
  */
  chunks: Array<{ name: string | undefined; end: number }>
  /**
  The notes of each track chunk, one track per channel it plays on, in file
  order. Chunks with no notes and no program change, like a tempo track,
  have none.
  */
  tracks: DecodedMidiTrack[]
}

/**
Why decodeMidi refused a file. The message says why in plain words.
*/
export class MidiDecodeError extends Error {
  override name = 'MidiDecodeError'
}

const tooShort = 'The file ends in the middle of a track'

const textDecoder = new TextDecoder()

const decodeText = (bytes: Uint8Array): string | undefined => {
  let { length } = bytes
  // Some programs pad names with zero bytes.
  while (length > 0 && bytes[length - 1] === 0) {
    length--
  }

  const text = textDecoder.decode(bytes.subarray(0, length))
  return text === '' ? undefined : text
}

const size = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`
    : bytes >= 1024
      ? `${Math.round((bytes / 1024) * 10) / 10} kB`
      : `${bytes} bytes`

const readUint32 = (bytes: Uint8Array, at: number): number =>
  bytes[at]! * 0x1_00_00_00 +
  (bytes[at + 1]! << 16) +
  (bytes[at + 2]! << 8) +
  bytes[at + 3]!

const readUint16 = (bytes: Uint8Array, at: number): number =>
  (bytes[at]! << 8) + bytes[at + 1]!

const chunkType = (bytes: Uint8Array, at: number): string =>
  String.fromCodePoint(
    bytes[at]!,
    bytes[at + 1]!,
    bytes[at + 2]!,
    bytes[at + 3]!
  )

const stray = (at: number) =>
  new MidiDecodeError(`The file's events don't make sense (byte ${at})`)

/**
Reads one track chunk's bytes, from start up to limit.
*/
class ChunkReader {
  constructor(
    readonly bytes: Uint8Array,
    public at: number,
    readonly limit: number
  ) {}

  get done(): boolean {
    return this.at >= this.limit
  }

  byte(): number {
    if (this.at >= this.limit) {
      throw new MidiDecodeError(tooShort)
    }

    return this.bytes[this.at++]!
  }

  /**
  A data byte, 0 to 127.
  */
  data(): number {
    const value = this.byte()
    if (value > 0x7f) {
      throw stray(this.at - 1)
    }

    return value
  }

  /**
  A variable-length quantity: seven bits a byte, at most four bytes.
  */
  variable(): number {
    const start = this.at
    let value = 0
    for (let count = 0; count < 4; count++) {
      const next = this.byte()
      value = value * 128 + (next & 0x7f)
      if (next < 0x80) {
        return value
      }
    }

    throw new MidiDecodeError(
      `A length in the file is too long (byte ${start})`
    )
  }

  take(length: number): Uint8Array {
    if (this.at + length > this.limit) {
      throw new MidiDecodeError(tooShort)
    }

    this.at += length
    return this.bytes.subarray(this.at - length, this.at)
  }
}

type FileState = {
  notes: number
  maxNotes: number
  tempos: DecodedMidi['tempos']
  timeSignatures: DecodedMidi['timeSignatures']
}

type Held = { tick: number; velocity: number }

/**
The notes held on one channel and key, oldest first. Note offs take from
the front by moving head along rather than shifting the list, which would
make a file with thousands of notes stacked on one key slow to read.
*/
type HeldQueue = { list: Held[]; head: number }

/**
One track chunk as it's read: its name, a track for each channel it plays
on, and the notes still held on each channel and key, oldest first.
*/
class ChunkState {
  name: string | undefined
  tick = 0
  readonly tracks = new Map<number, DecodedMidiTrack>()
  readonly held = new Map<number, HeldQueue>()

  constructor(
    readonly index: number,
    readonly file: FileState
  ) {}

  track(channel: number): DecodedMidiTrack {
    let track = this.tracks.get(channel)
    if (track === undefined) {
      track = { chunk: this.index, channel, notes: [] }
      this.tracks.set(channel, track)
    }

    return track
  }

  meta(type: number, data: Uint8Array): void {
    const { tick, file } = this
    if (type === 0x03) {
      this.name ??= decodeText(data)
    } else if (type === 0x51 && data.length >= 3) {
      const micros = (data[0]! << 16) + (data[1]! << 8) + data[2]!
      // Microseconds a beat don't divide evenly: 110 BPM is 545,455.
      if (micros > 0) {
        file.tempos.push({ tick, tempo: Math.round(6e9 / micros) / 100 })
      }
    } else if (type === 0x58 && data.length >= 2) {
      file.timeSignatures.push({
        tick,
        timeSignature: [data[0]!, 2 ** Math.min(data[1]!, 6)],
      })
    }
  }

  noteOn(channel: number, note: number, velocity: number): void {
    if (++this.file.notes > this.file.maxNotes) {
      throw new MidiDecodeError(
        `The file has more than ${this.file.maxNotes.toLocaleString('en-US')} notes`
      )
    }

    const key = channel * 128 + note
    const started = { tick: this.tick, velocity }
    const queue = this.held.get(key)
    if (queue === undefined) {
      this.held.set(key, { list: [started], head: 0 })
    } else {
      queue.list.push(started)
    }
  }

  noteOff(channel: number, note: number): void {
    const queue = this.held.get(channel * 128 + note)
    if (queue === undefined || queue.head >= queue.list.length) {
      return
    }

    const started = queue.list[queue.head++]!
    // Drop the notes already let go of once they're half the list, so it
    // doesn't keep growing while the key is played.
    if (queue.head * 2 >= queue.list.length) {
      queue.list.splice(0, queue.head)
      queue.head = 0
    }

    this.addNote(channel, note, started)
  }

  /**
  Notes never let go of end with the chunk.
  */
  finish(): void {
    for (const [key, { list, head }] of this.held) {
      for (let index = head; index < list.length; index++) {
        this.addNote(Math.floor(key / 128), key % 128, list[index]!)
      }
    }

    this.held.clear()
  }

  private addNote(channel: number, note: number, started: Held): void {
    this.track(channel).notes.push({
      tick: started.tick,
      note,
      velocity: started.velocity,
      duration: Math.max(1, this.tick - started.tick),
    })
  }
}

/**
A channel event: notes on and off and program changes count, the rest are
read past.
*/
const channelEvent = (
  reader: ChunkReader,
  state: ChunkState,
  status: number
): void => {
  const kind = status & 0xf0
  const channel = status & 0x0f
  const first = reader.data()
  // Program change and channel pressure carry one data byte.
  const second = kind === 0xc0 || kind === 0xd0 ? 0 : reader.data()
  if (kind === 0x90 && second > 0) {
    state.noteOn(channel, first, second)
  } else if (kind === 0x80 || kind === 0x90) {
    state.noteOff(channel, first)
  } else if (kind === 0xc0) {
    state.track(channel).program ??= first
  }
}

/**
One track chunk's events. Leaves the tick it ends on in state.tick.
*/
const decodeChunk = (reader: ChunkReader, state: ChunkState): void => {
  let status = 0
  while (!reader.done) {
    state.tick += reader.variable()
    const byte = reader.byte()
    if (byte === 0xff) {
      const type = reader.data()
      if (type === 0x2f) {
        break
      }

      state.meta(type, reader.take(reader.variable()))
    } else if (byte === 0xf0 || byte === 0xf7) {
      reader.take(reader.variable())
    } else if (byte >= 0x80 && byte < 0xf0) {
      status = byte
      channelEvent(reader, state, status)
    } else if (status !== 0 && byte < 0x80) {
      // Running status: the byte is the event's first data byte.
      reader.at--
      channelEvent(reader, state, status)
    } else {
      throw stray(reader.at - 1)
    }
  }

  state.finish()
}

type Header = { format: 0 | 1 | 2; count: number; division: number; at: number }

const readHeader = (bytes: Uint8Array): Header => {
  if (bytes.length < 8 || chunkType(bytes, 0) !== 'MThd') {
    throw new MidiDecodeError("This isn't a MIDI file")
  }

  const length = readUint32(bytes, 4)
  if (length < 6 || 8 + length > bytes.length) {
    throw new MidiDecodeError("The file's header is cut short")
  }

  const format = readUint16(bytes, 8)
  if (format > 2) {
    throw new MidiDecodeError(
      `The file is MIDI format ${format}; only formats 0, 1 and 2 can be read`
    )
  }

  const division = readUint16(bytes, 12)
  if ((division & 0x80_00) !== 0) {
    throw new MidiDecodeError('The file counts time in SMPTE frames, not beats')
  }

  if (division === 0) {
    throw new MidiDecodeError('The file has no beat length')
  }

  const count = readUint16(bytes, 10)
  if (count === 0) {
    throw new MidiDecodeError('The file has no tracks')
  }

  return { format: format as 0 | 1 | 2, count, division, at: 8 + length }
}

/**
Read a Standard MIDI File of type 0, 1 or 2: what encodeMidi writes and what
other programs do. Throws a MidiDecodeError that says why a file can't be
read.
*/
export const decodeMidi = (
  bytes: Uint8Array,
  options: DecodeMidiOptions = {}
): DecodedMidi => {
  const maxBytes = options.maxBytes ?? MAX_MIDI_BYTES
  if (bytes.length > maxBytes) {
    throw new MidiDecodeError(
      `The file is over ${size(maxBytes)}, too big to read as MIDI`
    )
  }

  const { format, count, division, at: first } = readHeader(bytes)
  const file: FileState = {
    notes: 0,
    maxNotes: options.maxNotes ?? MAX_MIDI_NOTES,
    tempos: [],
    timeSignatures: [],
  }
  const chunks: DecodedMidi['chunks'] = []
  const tracks: DecodedMidiTrack[] = []
  let end = 0
  let at = first
  while (chunks.length < count) {
    if (at + 8 > bytes.length) {
      throw new MidiDecodeError(
        `The file ends after ${chunks.length} of its ${count} tracks`
      )
    }

    const start = at + 8
    at = start + readUint32(bytes, at + 4)
    // Chunks of other types are for other programs.
    if (chunkType(bytes, start - 8) !== 'MTrk') {
      continue
    }

    if (at > bytes.length) {
      throw new MidiDecodeError(tooShort)
    }

    const state = new ChunkState(chunks.length, file)
    decodeChunk(new ChunkReader(bytes, start, at), state)
    chunks.push({ name: state.name, end: state.tick })
    end = Math.max(end, state.tick)
    for (let channel = 0; channel < 16; channel++) {
      const track = state.tracks.get(channel)
      if (track === undefined) {
        continue
      }

      if (format !== 0 && state.name !== undefined) {
        track.name = state.name
      }

      track.notes.sort((a, b) =>
        a.tick === b.tick ? a.note - b.note : a.tick - b.tick
      )
      for (const note of track.notes) {
        end = Math.max(end, note.tick + note.duration)
      }

      tracks.push(track)
    }
  }

  // Stable, so changes on one tick keep their file order.
  const tempos = file.tempos.toSorted((a, b) => a.tick - b.tick)
  const timeSignatures = file.timeSignatures.toSorted((a, b) => a.tick - b.tick)
  return {
    format,
    ticksPerBeat: division,
    name: chunks[0]!.name,
    tempo: tempos[0]?.tempo,
    tempos,
    timeSignature: timeSignatures[0]?.timeSignature,
    timeSignatures,
    end,
    chunks,
    tracks,
  }
}
