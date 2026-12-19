import type { Sink } from '../stream.js'

/**
A sink (tSoundKit's `Sink`, what a stream writes to a player) that keeps
every chunk written to it and never fills up. It reads the 16-bit
little-endian samples back as numbers from -1 to 1.

```ts
const sink = new RecordingSink()
stream.attach(sink)
t.true(peakOf(sink.left) < 0.01)
```
*/
export class RecordingSink implements Sink {
  readonly chunks: Uint8Array[] = []
  closed = false
  finished = false
  private read: { count: number; samples: number[] } = {
    count: 0,
    samples: [],
  }

  /**
  A sink for a stream of `channels` channels, interleaved (default 2).
  */
  constructor(readonly channels = 2) {}

  write(chunk: Uint8Array): boolean {
    this.chunks.push(chunk)
    return true
  }

  onDrain(): void {
    // Never full.
  }

  close(): void {
    this.closed = true
  }

  finish(): void {
    this.finished = true
  }

  /**
  Every sample written, channels interleaved.
  */
  get samples(): readonly number[] {
    if (this.read.count !== this.chunks.length) {
      const samples = [...this.read.samples]
      for (const chunk of this.chunks.slice(this.read.count)) {
        samples.push(...pcm16(chunk))
      }

      this.read = { count: this.chunks.length, samples }
    }

    return this.read.samples
  }

  /**
  How many frames were written.
  */
  get frames(): number {
    return Math.floor(this.samples.length / this.channels)
  }

  /**
  The samples of one channel, from 0.
  */
  channel(index: number): number[] {
    const { samples, channels } = this
    const out: number[] = []
    for (let at = index; at < samples.length; at += channels) {
      out.push(samples[at]!)
    }

    return out
  }

  get left(): number[] {
    return this.channel(0)
  }

  get right(): number[] {
    return this.channel(Math.min(1, this.channels - 1))
  }

  /**
  The channels added up: one level per frame, whatever the pan.
  */
  get mono(): number[] {
    const { samples, channels } = this
    const out: number[] = []
    for (let at = 0; at + channels <= samples.length; at += channels) {
      let sum = 0
      for (let channel = 0; channel < channels; channel++) {
        sum += samples[at + channel]!
      }

      out.push(sum)
    }

    return out
  }
}

/**
16-bit little-endian samples as numbers from -1 to 1.
*/
export const pcm16 = (chunk: Uint8Array): number[] => {
  const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  return Array.from(
    { length: Math.floor(chunk.byteLength / 2) },
    (_, index) => view.getInt16(index * 2, true) / 32_768
  )
}

/**
A sine wave of `frequency` Hz, `seconds` long, at `level` (default 0.5).
*/
export const sine = (
  frequency: number,
  seconds: number,
  sampleRate: number,
  level = 0.5
): Float32Array =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) =>
      level * Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  )

/**
The loudest sample, from 0 to 1 and over. 0 for no samples.
*/
export const peakOf = (samples: Iterable<number> | undefined): number => {
  let peak = 0
  for (const value of samples ?? []) {
    peak = Math.max(peak, Math.abs(value))
  }

  return peak
}

/**
The root mean square of `samples` from `from` up to `to`: how loud they
are on average.
*/
export const rms = (
  samples: ArrayLike<number>,
  from = 0,
  to = samples.length
): number => {
  let sum = 0
  for (let index = from; index < to; index++) {
    sum += samples[index]! ** 2
  }

  return Math.sqrt(sum / Math.max(1, to - from))
}
