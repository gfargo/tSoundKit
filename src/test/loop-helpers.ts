import {
  retempo,
  type SyncChange,
  type SyncGrid,
  type SyncRole,
} from '../sync.js'
import type { BeatLink, LoopEngine } from '../looper.js'

/**
A fake sound output and sync link for the looper's tests.
*/

export type Scheduled = { midi: number; on: number; off: number }

/**
The fake engine's rate: at 60 bpm a tick is exactly 100 frames.
*/
const ENGINE_RATE = 9600

/**
A loop engine whose frames move only when a test renders them.
*/
export class FakeEngine<Sound = never> implements LoopEngine<Sound> {
  readonly sampleRate = ENGINE_RATE
  frame = 0
  onBlock: ((from: number, to: number) => void) | undefined
  notes: Scheduled[] = []
  /**
  How hard each scheduled note plays, in the order of `notes`.
  */
  velocities: number[] = []
  clicks: Array<{ frame: number; accent: boolean }> = []
  /**
  The sound each scheduled note plays on, in the order of `notes`.
  */
  sounds: Array<Sound | undefined> = []
  silenced = 0
  silencedNotes: number[] = []
  /**
  The sound of each note in `silencedNotes`.
  */
  silencedSounds: Array<Sound | undefined> = []

  // As the engine interface has it.
  // eslint-disable-next-line max-params
  scheduleNote(
    midi: number,
    on: number,
    off: number,
    velocity: number,
    sound?: Sound
  ): void {
    this.notes.push({ midi, on, off })
    this.velocities.push(velocity)
    this.sounds.push(sound)
  }

  scheduleClick(frame: number, accent: boolean): void {
    this.clicks.push({ frame, accent })
  }

  silenceLoop(): void {
    this.silenced++
  }

  silenceLoopNote(midi: number, sound?: Sound): void {
    this.silencedNotes.push(midi)
    this.silencedSounds.push(sound)
  }

  /**
  Render `frames` more frames, in blocks like the real output's.
  */
  advance(frames: number, block = 110): void {
    const end = this.frame + frames
    while (this.frame < end) {
      const to = Math.min(end, this.frame + block)
      this.onBlock?.(this.frame, to)
      this.frame = to
    }
  }

  /**
  Move on to an exact frame.
  */
  advanceTo(frame: number): void {
    this.advance(frame - this.frame)
  }

  notesFor(midi: number): Scheduled[] {
    return this.notes.filter((note) => note.midi === midi)
  }
}

/**
Where a fake link's clock is at frame 0, in seconds.
*/
export const LINK_START = 1000

/**
A link that keeps what it's told. As the leader, a tempo set here comes back
as a change from this app, as tSoundKit's does.
*/
export class FakeLink implements BeatLink {
  grid: SyncGrid
  apps: string[]
  readonly tempos: number[] = []
  closed = false
  now = LINK_START
  /**
  The app whose tempo comes back from the leader.
  */
  self = 'tsynth'
  private readonly listeners = new Set<(change: SyncChange) => void>()

  constructor(
    public role: SyncRole,
    grid: Partial<SyncGrid> = {},
    apps: string[] = []
  ) {
    this.grid = {
      tempo: 60,
      beatsPerBar: 4,
      anchor: LINK_START + 0.53,
      ...grid,
    }
    this.apps = apps
  }

  setTempo(tempo: number): void {
    this.tempos.push(tempo)
    if (this.role === 'leader') {
      this.change(tempo, this.self)
    }
  }

  onChange(listener: (change: SyncChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  close(): void {
    this.closed = true
  }

  /**
  Apps joined or left, or this one took over.
  */
  announce(apps: string[], role: SyncRole = this.role): void {
    this.apps = apps
    this.role = role
    for (const listener of this.listeners) {
      listener({
        grid: this.grid,
        reason: role === 'leader' ? 'leader' : 'apps',
      })
    }
  }

  /**
  Another app changes the tempo at `time` on the link's clock.
  */
  change(tempo: number, app: string, time = LINK_START): void {
    this.grid = retempo(this.grid, tempo, time)
    for (const listener of this.listeners) {
      listener({ grid: this.grid, reason: 'tempo', app })
    }
  }
}
