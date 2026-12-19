import {
  retempo,
  type SyncChange,
  type SyncGrid,
  type SyncPort,
  type SyncRole,
} from '../sync.js'

export type FakeSyncLinkOptions = {
  /**
  Default `follower`.
  */
  role?: SyncRole
  /**
  The grid to start on. Default 120 BPM in 4, with a bar at 0.
  */
  grid?: Partial<SyncGrid>
  /**
  The apps on the link, this one among them. Default none.
  */
  apps?: string[]
  /**
  This app's name on the link, such as `tbass`: a tempo it sets as the
  leader comes back as a change from it. Default `app`.
  */
  self?: string
  /**
  The link's clock, in seconds: a number that `now` keeps until it is set,
  or a function read each time, such as `() => time.time` from a
  `FakeTime`. Default 0.
  */
  now?: number | (() => number)
  /**
  Seconds added to the clock, as another machine's clock would be off from
  this one's. Tests can change `offset` later to make the clocks drift.
  Default 0.
  */
  offset?: number
  /**
  Whether a tempo set as the leader moves the grid and comes back as a
  change, as tSoundKit's link does. Default true.
  */
  echo?: boolean
}

/**
A sync link (`SyncPort`) that keeps what it is told, for the tests of an
app playing in time. As the leader, a tempo set here moves the grid at
`now` and comes back as a change from `self`, as tSoundKit's own does.
`emit`, `changeTempo` and `announce` play the other apps.

```ts
const link = new FakeSyncLink({ role: 'follower', apps: ['tdrums', 'tbass'] })
const follower = new SyncFollower(link, options)
link.changeTempo(90, 'tdrums')
t.deepEqual(link.tempos, [])
```
*/
export class FakeSyncLink implements SyncPort {
  grid: SyncGrid
  role: SyncRole
  apps: string[]
  /**
  Every tempo this app set, in order.
  */
  readonly tempos: number[] = []
  closed = false
  /**
  Seconds added to the clock (`now`); change it to make the clocks drift.
  */
  offset: number
  self: string
  echo: boolean
  private readonly clock: number | (() => number)
  private time = 0
  private readonly listeners = new Set<(change: SyncChange) => void>()

  constructor({
    role = 'follower',
    grid = {},
    apps = [],
    self = 'app',
    now = 0,
    offset = 0,
    echo = true,
  }: FakeSyncLinkOptions = {}) {
    this.offset = offset
    this.role = role
    this.grid = { tempo: 120, beatsPerBar: 4, anchor: 0, ...grid }
    this.apps = apps
    this.self = self
    this.echo = echo
    this.clock = now
    if (typeof now === 'number') {
      this.time = now
    }
  }

  /**
  The link's clock now, in seconds, `offset` included. Set it to move a
  clock given as a number.
  */
  get now(): number {
    return (
      (typeof this.clock === 'function' ? this.clock() : this.time) +
      this.offset
    )
  }

  set now(time: number) {
    this.time = time - this.offset
  }

  setTempo(tempo: number): void {
    this.tempos.push(tempo)
    if (this.echo && this.role === 'leader') {
      this.changeTempo(tempo, this.self)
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
  How many listeners are listening.
  */
  get listening(): number {
    return this.listeners.size
  }

  /**
  Something changed on the link: take its grid and tell the listeners.
  */
  emit(change: SyncChange): void {
    this.grid = change.grid
    for (const listener of this.listeners) {
      listener(change)
    }
  }

  /**
  `app` changed the tempo at `time` on the link's clock (default now).
  */
  changeTempo(tempo: number, app: string, time = this.now): void {
    this.emit({ grid: retempo(this.grid, tempo, time), reason: 'tempo', app })
  }

  /**
  Apps joined or left (`role` follower), or this one leads now (`role`
  leader, said as the reason `leader`).
  */
  announce(apps: string[], role: SyncRole = this.role): void {
    this.apps = apps
    this.role = role
    this.emit({
      grid: this.grid,
      reason: role === 'leader' ? 'leader' : 'apps',
    })
  }
}
