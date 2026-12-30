import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import type { HeaderPart } from './header.js'
import {
  Jam,
  readJamMessage,
  type JamMessage,
  type JamPort,
} from './jam-link.js'
import { playKey, type PlayKey } from './scales.js'
import type { MessageBoard } from './messages.js'
import { cellWidth } from './text.js'

/**
Play tPiano, tDrums, tBand and tBass together in separate terminals. The first app
to join leads: it keeps a shared beat grid (a tempo and the time a bar
started) and hands it to every app that joins after it over a local socket.
Each app starts on the grid's next bar, and a tempo change in any app goes
to all of them. When the leader quits, one of the others takes over with the
same grid, so the music doesn't stop.

Times are seconds on each app's own clock: the link measures how far the
leader's clock is from its own and converts, so an app never sees the
leader's clock.
*/

export type { JamChange, JamNotes, JamPlay, JamPort } from './jam-link.js'

export const SYNC_VERSION = 1

export const MIN_SYNC_TEMPO = 20
export const MAX_SYNC_TEMPO = 300

export type SyncGrid = {
  /**
  Beats per minute.
  */
  tempo: number
  beatsPerBar: number
  /**
  When a bar started, in seconds on this app's clock. Every bar starts a
  whole number of bars from it.
  */
  anchor: number
}

/**
Seconds in one bar of the grid.
*/
export const barSeconds = (grid: SyncGrid): number =>
  (grid.beatsPerBar * 60) / grid.tempo

/**
Beats since the grid's anchor at `time`, with the fraction.
*/
export const beatAt = (grid: SyncGrid, time: number): number =>
  ((time - grid.anchor) * grid.tempo) / 60

/**
The time of a beat counted from the grid's anchor.
*/
export const timeOfBeat = (grid: SyncGrid, beat: number): number =>
  grid.anchor + (beat * 60) / grid.tempo

/**
When the first bar at or after `time + lead` starts. Give a lead long
enough to get ready, such as the count-in or the output latency.
*/
export const nextBarAt = (grid: SyncGrid, time: number, lead = 0): number => {
  const bars = (time + lead - grid.anchor) / barSeconds(grid)
  // A time a rounding error past a bar is on that bar, before the anchor as
  // much as after it.
  return (
    grid.anchor +
    Math.ceil(bars - (Math.abs(bars) + 1) * 1e-12) * barSeconds(grid)
  )
}

const clampTempo = (tempo: number): number =>
  Math.min(MAX_SYNC_TEMPO, Math.max(MIN_SYNC_TEMPO, tempo))

/**
The grid at a new tempo, keeping the beat where it is at `time`: the beat
playing then carries on at the new speed, so nobody jumps.
*/
export const retempo = (
  grid: SyncGrid,
  tempo: number,
  time: number
): SyncGrid => {
  const next = clampTempo(tempo)
  const beat = beatAt(grid, time)
  return { ...grid, tempo: next, anchor: time - (beat * 60) / next }
}

/**
Checks a grid that came over the socket.
*/
export const isGrid = (value: unknown): value is SyncGrid => {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const { tempo, beatsPerBar, anchor } = value as Record<string, unknown>
  return (
    typeof tempo === 'number' &&
    tempo >= MIN_SYNC_TEMPO &&
    tempo <= MAX_SYNC_TEMPO &&
    typeof beatsPerBar === 'number' &&
    Number.isSafeInteger(beatsPerBar) &&
    beatsPerBar >= 1 &&
    beatsPerBar <= 32 &&
    typeof anchor === 'number' &&
    Number.isFinite(anchor)
  )
}

const privateFolder = (folder: string | undefined): string | undefined => {
  if (folder === undefined || !path.isAbsolute(folder)) {
    return undefined
  }

  try {
    return fs.statSync(folder).isDirectory() ? folder : undefined
  } catch {
    return undefined
  }
}

/**
Where the apps meet: a socket in the user's own runtime folder
(`XDG_RUNTIME_DIR`) when there is one, else in the temp folder named for the
user, and a named pipe on Windows.
*/
export const syncAddress = (
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env
): string => {
  const user = os.userInfo()
  if (platform === 'win32') {
    return String.raw`\\.\pipe\tsoundkit-sync-${user.username}`
  }

  const folder = privateFolder(environment['XDG_RUNTIME_DIR'])
  return folder === undefined
    ? path.join(os.tmpdir(), `tsoundkit-sync-${user.uid}.sock`)
    : path.join(folder, 'tsoundkit-sync.sock')
}

/**
What is at a socket address on macOS and Linux: nothing, a socket this user
owns, or something else (a file, or another user's socket) that the link
must not talk to or remove.
*/
const addressState = (address: string): 'none' | 'ours' | 'foreign' => {
  if (process.platform === 'win32') {
    return 'ours'
  }

  let stats: fs.Stats
  try {
    stats = fs.lstatSync(address)
  } catch {
    return 'none'
  }

  const uid = process.getuid?.()
  return stats.isSocket() && (uid === undefined || stats.uid === uid)
    ? 'ours'
    : 'foreign'
}

/**
Which file is at a path, to tell one socket file from another put in its
place. The change time tells a new file apart from an old one whose inode
number it was given again.
*/
type FileIdentity = { dev: bigint; ino: bigint; ctime: bigint }

const fileAt = (address: string): FileIdentity | undefined => {
  try {
    const stats = fs.lstatSync(address, { bigint: true })
    return { dev: stats.dev, ino: stats.ino, ctime: stats.ctimeNs }
  } catch {
    return undefined
  }
}

const sameFile = (
  a: FileIdentity | undefined,
  b: FileIdentity | undefined
): boolean =>
  a !== undefined && a.dev === b?.dev && a.ino === b.ino && a.ctime === b.ctime

type Message =
  | { t: 'hello'; app: string; version: number }
  | { t: 'welcome'; grid: SyncGrid; apps: string[] }
  | { t: 'ping'; id: number }
  | { t: 'pong'; id: number; time: number }
  | { t: 'tempo'; tempo: number; app: string }
  | { t: 'grid'; grid: SyncGrid; app: string }
  | { t: 'apps'; apps: string[] }

export type SyncRole = 'leader' | 'follower'

export type SyncChange = {
  grid: SyncGrid
  /**
  Why it changed: `tempo` when an app changed it (`app` says which), `apps`
  when an app joined or left, `leader` when this app took over.
  */
  reason: 'tempo' | 'apps' | 'leader'
  app?: string
}

export type SyncOptions = {
  /**
  This app's name, shown to the others: `tpiano`, `tdrums`, `tband`, `tbass`.
  */
  app: string
  /**
  The tempo and bar length to lead with if no app is leading yet.
  */
  tempo: number
  beatsPerBar?: number
  /**
  Seconds on a steady clock. The default is `performance.now() / 1000`,
  the clock tSoundKit's stream runs on.
  */
  clock?: () => number
  address?: string
  /**
  The key the app plays in, to share. Only for tests: it is `playKey`.
  */
  key?: PlayKey
}

const defaultClock = (): number => performance.now() / 1000

const PING_COUNT = 5
const PING_EVERY_MS = 10_000
const JOIN_TIMEOUT_MS = 2000
const REJOIN_MS = 2000
const WATCH_MS = 1000

/**
How a try to follow went: `joined`; `gone` when nobody is listening;
`busy` when a leader is there but didn't let this app in (it may be stopped
or busy); `foreign` when the address isn't this user's socket.
*/
type FollowResult = 'joined' | 'gone' | 'busy' | 'foreign'

const send = (socket: net.Socket, message: Message | JamMessage): void => {
  if (!socket.destroyed) {
    socket.write(`${JSON.stringify(message)}\n`)
  }
}

const onLines = (
  socket: net.Socket,
  handle: (message: Record<string, unknown>) => void
): void => {
  let partial = ''
  socket.setEncoding('utf8')
  socket.on('data', (data: string) => {
    partial += data
    if (partial.length > 65_536) {
      socket.destroy()
      return
    }

    const lines = partial.split('\n')
    partial = lines.pop() ?? ''
    for (const line of lines) {
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }

      if (typeof message === 'object' && message !== null) {
        handle(message as Record<string, unknown>)
      }
    }
  })
}

const ignore = (): void => undefined

const appName = (value: unknown): string =>
  typeof value === 'string' ? value.slice(0, 32) : 'app'

/**
One app's link to the others. Make one with `joinSync`.
*/
export class SyncLink {
  /**
  The grid in this app's clock.
  */
  grid: SyncGrid
  role: SyncRole = 'follower'
  /**
  Every app linked, this one included.
  */
  apps: string[] = []
  /**
  Which app is the active one, that a controller's keys and buttons play.
  */
  readonly jam: JamPort
  private readonly seat: Jam<net.Socket>
  private server: net.Server | undefined
  private socket: net.Socket | undefined
  private readonly followers = new Map<net.Socket, string>()
  private readonly listeners = new Set<(change: SyncChange) => void>()
  /**
  The leader's clock minus this one's.
  */
  private offset = 0
  private bestRoundTrip = Infinity
  private pingTimer: NodeJS.Timeout | undefined
  private rejoinTimer: NodeJS.Timeout | undefined
  private watchTimer: NodeJS.Timeout | undefined
  /**
  The file that was at the address when the last try to follow found
  nobody listening.
  */
  private silent: FileIdentity | undefined
  private pingId = 0
  private readonly pings = new Map<number, number>()
  private closed = false
  private readonly clock: () => number
  private readonly app: string
  private readonly address: string

  constructor(
    options: Required<Omit<SyncOptions, 'tempo' | 'beatsPerBar'>> & {
      grid: SyncGrid
    }
  ) {
    this.app = options.app
    this.clock = options.clock
    this.address = options.address
    this.grid = options.grid
    this.seat = new Jam(
      options.app,
      {
        toLeader: (message) => {
          if (this.socket) {
            send(this.socket, message)
          }
        },
        toAll: (message) => {
          for (const follower of this.followers.keys()) {
            send(follower, message)
          }
        },
      },
      options.key
    )
    this.jam = this.seat
  }

  get now(): number {
    return this.clock()
  }

  /**
  Hear about tempo changes and apps that join, leave or take over. Returns
  a function that stops listening.
  */
  onChange(listener: (change: SyncChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
  Change the tempo for every app, keeping the beat where it is now.
  */
  setTempo(tempo: number): void {
    if (this.closed || !Number.isFinite(tempo)) {
      return
    }

    if (this.role === 'leader') {
      this.applyTempo(tempo, this.app)
    } else if (this.socket) {
      send(this.socket, { t: 'tempo', tempo, app: this.app })
    }
  }

  /**
  Leave the link. A leader hands over to the next app that notices.
  */
  close(): void {
    this.closed = true
    clearInterval(this.pingTimer)
    clearTimeout(this.rejoinTimer)
    clearInterval(this.watchTimer)
    for (const follower of this.followers.keys()) {
      follower.destroy()
    }

    this.followers.clear()
    this.server?.close()
    this.socket?.destroy()
    this.seat.close()
    this.listeners.clear()
  }

  /**
  Become the leader, or follow the one already there. When a leader is there
  but doesn't answer (stopped with Ctrl+Z, say), play alone on this app's
  own grid and try again every few seconds.
  */
  async start(): Promise<void> {
    if (!(await this.join())) {
      this.runAlone()
    }
  }

  /**
  Lead or follow. False when a leader is there but didn't let this app in.
  */
  private async join(): Promise<boolean> {
    if (await this.tryLead()) {
      return true
    }

    let result = await this.tryFollow()
    if (result === 'gone') {
      // Nobody is listening: a leader that crashed left its socket behind.
      // Another app may have found the same and already put its own socket
      // there, so the file goes only if it's still the one that didn't
      // answer. If it isn't, leading fails and this app follows that one.
      if (
        process.platform !== 'win32' &&
        addressState(this.address) === 'ours' &&
        sameFile(this.silent, fileAt(this.address))
      ) {
        try {
          fs.unlinkSync(this.address)
        } catch {}
      }

      if (await this.tryLead()) {
        return true
      }

      result = await this.tryFollow()
    }

    if (result === 'joined') {
      return true
    }

    if (result === 'busy') {
      return false
    }

    throw new Error(
      result === 'foreign'
        ? `Couldn't join the other apps: ${this.address} isn't this user's socket`
        : "Couldn't join the other apps"
    )
  }

  private runAlone(): void {
    this.role = 'leader'
    this.offset = 0
    this.apps = [this.app]
    this.seat.lead()
    clearTimeout(this.rejoinTimer)
    this.rejoinTimer = setTimeout(() => {
      void this.rejoin()
    }, REJOIN_MS)
    this.rejoinTimer.unref()
  }

  private async rejoin(): Promise<void> {
    if (this.closed) {
      return
    }

    let joined = false
    try {
      joined = await this.join()
    } catch {}

    if (this.closed) {
      // Closed while joining: let go of what the join opened.
      this.close()
      return
    }

    if (!joined) {
      this.runAlone()
      return
    }

    this.emit({
      grid: this.grid,
      reason: this.role === 'leader' ? 'leader' : 'apps',
    })
  }

  private emit(change: SyncChange): void {
    for (const listener of this.listeners) {
      listener(change)
    }
  }

  private applyTempo(tempo: number, app: string): void {
    this.grid = retempo(this.grid, tempo, this.clock())
    for (const follower of this.followers.keys()) {
      send(follower, { t: 'grid', grid: this.grid, app })
    }

    this.emit({ grid: this.grid, reason: 'tempo', app })
  }

  private shareApps(): void {
    this.apps = [this.app, ...this.followers.values()]
    for (const follower of this.followers.keys()) {
      send(follower, { t: 'apps', apps: this.apps })
    }

    this.emit({ grid: this.grid, reason: 'apps' })
  }

  private async tryLead(): Promise<boolean> {
    const server = net.createServer((socket) => {
      this.welcome(socket)
    })
    const listening = await new Promise<boolean>((resolve) => {
      server.once('error', () => {
        resolve(false)
      })
      server.listen(this.address, () => {
        resolve(true)
      })
    })
    if (!listening) {
      server.close()
      return false
    }

    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(this.address, 0o600)
      } catch {}
    }

    server.unref()
    this.server = server
    this.role = 'leader'
    this.offset = 0
    this.apps = [this.app]
    this.seat.lead()
    this.watch(server)
    return true
  }

  /**
  Check now and then that the socket file is still this leader's. Two apps
  that clear a crashed leader's socket at the same moment can both end up
  leading, one of them on a file the other removed; the one whose file is
  gone hands its followers over and joins again.
  */
  private watch(server: net.Server): void {
    clearInterval(this.watchTimer)
    if (process.platform === 'win32') {
      return
    }

    const own = fileAt(this.address)
    this.watchTimer = setInterval(() => {
      const now = fileAt(this.address)
      if (
        this.closed ||
        this.server !== server ||
        (now?.dev === own?.dev && now?.ino === own?.ino)
      ) {
        return
      }

      clearInterval(this.watchTimer)
      // Closing the server would remove whatever file is at the address
      // now, which may be the other leader's. Nobody can reach this one any
      // more, so it's left open and let go of.
      this.server = undefined
      for (const follower of this.followers.keys()) {
        follower.destroy()
      }

      this.followers.clear()
      void this.takeOver()
    }, WATCH_MS)
    this.watchTimer.unref()
  }

  private welcome(socket: net.Socket): void {
    socket.unref()
    socket.on('error', ignore)
    socket.on('close', () => {
      if (!this.followers.delete(socket) || this.closed) {
        return
      }

      this.shareApps()
      this.seat.left(socket)
    })
    onLines(socket, (message) => {
      if (this.closed) {
        return
      }

      switch (message['t']) {
        case 'hello': {
          if (message['version'] !== SYNC_VERSION) {
            socket.destroy()
            return
          }

          this.followers.set(socket, appName(message['app']))
          send(socket, { t: 'welcome', grid: this.grid, apps: [] })
          this.shareApps()
          this.seat.shareKey()
          this.seat.greet()
          break
        }

        case 'ping': {
          if (typeof message['id'] === 'number') {
            send(socket, { t: 'pong', id: message['id'], time: this.clock() })
          }

          break
        }

        case 'tempo': {
          if (
            this.followers.has(socket) &&
            typeof message['tempo'] === 'number' &&
            Number.isFinite(message['tempo'])
          ) {
            this.applyTempo(message['tempo'], appName(message['app']))
          }

          break
        }

        default: {
          const jam = readJamMessage(message)
          const app = this.followers.get(socket)
          if (jam?.t === 'key') {
            // From an app, or from `changeJamKey`, which isn't one.
            this.jam.setKey?.(jam.key)
            send(socket, { t: 'key', key: this.seat.keyName })
          } else if (jam !== undefined && app !== undefined) {
            this.seat.heardFrom(socket, app, jam)
          }
        }
      }
    })
  }

  private async tryFollow(): Promise<FollowResult> {
    this.silent = fileAt(this.address)
    const state = addressState(this.address)
    if (state !== 'ours') {
      return state === 'none' ? 'gone' : 'foreign'
    }

    this.bestRoundTrip = Infinity
    this.pings.clear()
    const socket = net.connect(this.address)
    socket.on('error', ignore)
    let leaderGrid: SyncGrid | undefined
    let answered = 0
    let following = false
    let settle: (result: FollowResult) => void = ignore
    const result = new Promise<FollowResult>((resolve) => {
      settle = resolve
      setTimeout(() => {
        resolve('busy')
      }, JOIN_TIMEOUT_MS).unref()
    })
    socket.once('connect', () => {
      send(socket, { t: 'hello', app: this.app, version: SYNC_VERSION })
      this.ping(socket)
    })
    socket.once('error', (error: NodeJS.ErrnoException) => {
      settle(
        error.code === 'ECONNREFUSED' || error.code === 'ENOENT'
          ? 'gone'
          : 'busy'
      )
    })

    const pong = (id: unknown, time: unknown): void => {
      const sent = typeof id === 'number' ? this.pings.get(id) : undefined
      if (sent === undefined || typeof time !== 'number') {
        return
      }

      this.pings.delete(id as number)
      answered++
      const now = this.clock()
      const roundTrip = now - sent
      // The leader read its clock about halfway there and back. Keep the
      // tightest reading; the timer lets it age so a change gets through.
      if (roundTrip > this.bestRoundTrip) {
        return
      }

      this.bestRoundTrip = roundTrip
      const offset = time - (sent + now) / 2
      const moved = Math.abs(offset - this.offset) > 0.002
      this.offset = offset
      if (!following || !moved || leaderGrid === undefined) {
        return
      }

      this.grid = this.local(leaderGrid)
      this.emit({ grid: this.grid, reason: 'tempo' })
    }

    onLines(socket, (message) => {
      if (this.closed) {
        return
      }

      switch (message['t']) {
        case 'welcome':
        case 'grid': {
          if (!isGrid(message['grid'])) {
            break
          }

          leaderGrid = message['grid']
          if (following) {
            this.grid = this.local(leaderGrid)
            this.emit({
              grid: this.grid,
              reason: 'tempo',
              app: appName(message['app']),
            })
          }

          break
        }

        case 'pong': {
          pong(message['id'], message['time'])
          break
        }

        case 'apps': {
          if (Array.isArray(message['apps'])) {
            this.apps = message['apps'].map((app) => appName(app))
            if (following) {
              this.emit({ grid: this.grid, reason: 'apps' })
            }
          }

          break
        }

        default: {
          const jam = readJamMessage(message)
          if (jam !== undefined) {
            this.seat.heardFromLeader(jam)
          }
        }
      }

      if (following || leaderGrid === undefined || answered < PING_COUNT) {
        return
      }

      following = true
      this.role = 'follower'
      this.socket = socket
      this.grid = this.local(leaderGrid)
      this.seat.follow()
      settle('joined')
    })
    socket.on('close', () => {
      settle('busy')
      if (this.socket !== socket || this.closed) {
        return
      }

      this.socket = undefined
      clearInterval(this.pingTimer)
      void this.takeOver()
    })

    const outcome = await result
    if (outcome !== 'joined') {
      socket.destroy()
      this.pings.clear()
      return outcome
    }

    socket.unref()
    this.pingTimer = setInterval(() => {
      this.bestRoundTrip *= 2
      this.ping(socket, 1)
    }, PING_EVERY_MS)
    this.pingTimer.unref()
    return 'joined'
  }

  private ping(socket: net.Socket, count = PING_COUNT): void {
    for (let index = 0; index < count; index++) {
      const id = ++this.pingId
      this.pings.set(id, this.clock())
      send(socket, { t: 'ping', id })
    }
  }

  private local(grid: SyncGrid): SyncGrid {
    return { ...grid, anchor: grid.anchor - this.offset }
  }

  /**
  The leader left: lead with the grid as it was, or follow whoever got
  there first.
  */
  private async takeOver(): Promise<void> {
    this.seat.startOver()
    // A short, different wait for each app, so one wins without a race.
    await new Promise((resolve) => {
      setTimeout(resolve, 20 + Math.random() * 80).unref()
    })
    if (this.closed) {
      return
    }

    try {
      await this.start()
    } catch {
      return
    }

    this.emit({
      grid: this.grid,
      reason: this.role === 'leader' ? 'leader' : 'apps',
    })
  }
}

/**
Join the other apps, leading if none is running. Resolves once this app
knows the grid.
*/
export const joinSync = async ({
  app,
  tempo,
  beatsPerBar = 4,
  clock = defaultClock,
  address = syncAddress(),
  key = playKey,
}: SyncOptions): Promise<SyncLink> => {
  const link = new SyncLink({
    app,
    key,
    clock,
    address,
    grid: { tempo: clampTempo(tempo), beatsPerBar, anchor: clock() },
  })
  await link.start()
  return link
}

/**
Change the key of the jam that is running, from outside it: to one
`parseScale` reads, or to none with an empty string. Resolves with the key it
is in then, or undefined when no jam answers, as one led by an app from before
this doesn't.
*/
export const changeJamKey = async (
  key: string,
  { address = syncAddress(), waitMs = 1500 } = {}
): Promise<string | undefined> => {
  if (addressState(address) !== 'ours') {
    return undefined
  }

  return new Promise((resolve) => {
    const socket = net.connect(address)
    const done = (answer?: string) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(answer)
    }

    const timer = setTimeout(done, waitMs)
    socket.once('error', () => {
      done()
    })
    socket.once('close', () => {
      done()
    })
    onLines(socket, (message) => {
      const answer = readJamMessage(message)
      if (answer?.t === 'key') {
        done(answer.key)
      }
    })
    socket.once('connect', () => {
      send(socket, { t: 'key', key })
    })
  })
}

/**
What linking needs of an app's sound output: its clock, and how long after
its time a scheduled sound is heard. An `AudioStream` is one.
*/
export type HeardClock = {
  /**
  Seconds on the output's clock.
  */
  now(): number
  /**
  Seconds from the time a sound is scheduled for to hearing it.
  */
  readonly heardDelay: number
}

/**
Seconds to add to a time on the output's clock, the time a sound is
scheduled for, to get when it is heard on the link's clock. Work it out
each time: a stream's clock moves to follow its player.
*/
export const heardShift = (
  link: Pick<SyncLink, 'now'>,
  output: HeardClock
): number => link.now - output.now() + output.heardDelay

/**
When a sound scheduled for `time` on the output's clock is heard, on the
link's clock, where the grid is.
*/
export const heardOnLink = (
  link: Pick<SyncLink, 'now'>,
  output: HeardClock,
  time: number
): number => time + heardShift(link, output)

/**
The time on the output's clock to schedule a sound for, so that it is heard
at `time` on the link's clock: on a grid line, say.
*/
export const dueForLink = (
  link: Pick<SyncLink, 'now'>,
  output: HeardClock,
  time: number
): number => time - heardShift(link, output)

/**
What the link is doing, longest first, for a screen to pick what fits:
"Sync: leading (tpiano, tband)", "Sync: following tdrums", and shorter.
`inTime` false says the app can't play at the grid's tempo.
*/
export const syncStatusChoices = (
  link: Pick<SyncLink, 'role' | 'apps'>,
  { inTime = true }: { inTime?: boolean } = {}
): string[] => {
  if (!inTime) {
    return ['Sync: out of time', 'Sync: off']
  }

  if (link.role === 'leader') {
    // The leader comes first in the list.
    const others = link.apps.slice(1)
    const leading =
      others.length === 0
        ? 'Sync: leading, no other apps yet'
        : `Sync: leading (${others.join(', ')})`
    return [leading, 'Sync: leading', 'Sync: lead']
  }

  const leader = link.apps[0]
  return leader === undefined
    ? ['Sync: following', 'Sync: follow']
    : [`Sync: following ${leader}`, 'Sync: following', 'Sync: follow']
}

/**
What the link is doing, in a few words for the screen: the longest wording
that fits in `room` characters, and never shorter than the shortest.
*/
export const syncStatus = (
  link: Pick<SyncLink, 'role' | 'apps'>,
  { inTime = true, room = Infinity }: { inTime?: boolean; room?: number } = {}
): string => {
  const choices = syncStatusChoices(link, { inTime })
  return choices.find((text) => text.length <= room) ?? choices.at(-1)!
}

/**
Whole beats from `now` until play starts at `startsAt`, rounded up, at
`tempo` beats per minute: 1 in the last beat before it, 0 once it has
started. Both times on the same clock, in seconds.
*/
export const beatsUntil = (
  startsAt: number,
  now: number,
  tempo: number
): number => {
  const beats = ((startsAt - now) * tempo) / 60
  // A time a rounding error before the start is on it.
  return Math.max(0, Math.ceil(beats - 1e-9))
}

export type BarWait = {
  /**
  When play starts, such as the bar `nextBarAt` gave, in seconds.
  */
  startsAt: number
  /**
  The time now, on the same clock as `startsAt`.
  */
  now: number
  /**
  Beats per minute, for the countdown.
  */
  tempo: number
}

/**
What to show while play waits for the next bar, longest first, for a screen
to pick what fits: "starts on the next bar, in 3 beats" down to "in 3".
Every wording keeps the beat count, since the count is what changes and
tells the player when to come in. Nothing once play has started.
Lowercase, to follow a glyph or a label.
*/
export const barWaitChoices = ({ startsAt, now, tempo }: BarWait): string[] => {
  const beats = beatsUntil(startsAt, now, tempo)
  if (beats === 0) {
    return []
  }

  const count = `in ${beats} beat${beats === 1 ? '' : 's'}`
  return [
    `starts on the next bar, ${count}`,
    `starts ${count}`,
    count,
    `in ${beats}`,
  ]
}

/**
What to show while play waits for the next bar, the same way in every app:
the longest wording that fits in `room` characters, and never shorter than
the shortest. Nothing once play has started, so the app shows "playing".
*/
export const barWait = ({
  room = Infinity,
  ...wait
}: BarWait & { room?: number }): string | undefined => {
  const choices = barWaitChoices(wait)
  return choices.find((text) => text.length <= room) ?? choices.at(-1)
}

/**
What an app shows about linking, for `syncWords`: the link, or `joining`
while `joinSync` hasn't answered yet, or `off` when it couldn't link.
Undefined when the app wasn't asked to link, which shows nothing.
*/
export type SyncShown =
  | 'joining'
  | 'off'
  | undefined
  | { readonly role: SyncRole; readonly apps: readonly string[] }

export type SyncWordsOptions = {
  /**
  False when the app can't play at the grid's tempo: "sync: out of time".
  */
  inTime?: boolean
  /**
  This app's name on the link, such as `tdrums`, so it is never listed
  among the others. Without it, a leader leaves out the first app listed,
  which is itself.
  */
  self?: string
}

/**
The apps listed, with this one, `self`, taken out once: two copies of an
app can be linked.
*/
const withoutSelf = (
  apps: readonly string[],
  self: string | undefined
): string[] => {
  const rest = [...apps]
  const index = self === undefined ? -1 : rest.indexOf(self)
  if (index !== -1) {
    rest.splice(index, 1)
  }

  return rest
}

/**
Every app linked but this one, in the order the link lists them.
*/
const othersOf = (
  role: SyncRole,
  apps: readonly string[],
  self: string | undefined
): string[] => {
  if (self === undefined) {
    return role === 'leader' ? apps.slice(1) : [...apps]
  }

  return withoutSelf(apps, self)
}

/**
What the link is doing, longest first, in the family's header wording:
lowercase, like "sound: off", so it reads as one of the header's parts.
A screen shows the longest that fits (`syncText` picks it).

- leading: "sync: leading (tpiano, tband)", "sync: leading (2 apps)",
  "sync: leading", "sync: lead"; alone, "sync: leading, no other apps yet"
- following: "sync: following tdrums", "sync: following", "sync: follow"
- out of time (`inTime` false): "sync: out of time", "sync: drift"
- `joining`: "sync: joining"; `off`: "sync: off"

None for undefined.
*/
export const syncWords = (
  shown: SyncShown,
  { inTime = true, self }: SyncWordsOptions = {}
): string[] => {
  if (shown === undefined) {
    return []
  }

  if (shown === 'joining') {
    return ['sync: joining']
  }

  if (shown === 'off') {
    return ['sync: off']
  }

  if (!inTime) {
    return ['sync: out of time', 'sync: drift']
  }

  const others = othersOf(shown.role, shown.apps, self)
  if (shown.role === 'leader') {
    if (others.length === 0) {
      return ['sync: leading, no other apps yet', 'sync: leading', 'sync: lead']
    }

    const counted =
      others.length > 1 ? [`sync: leading (${others.length} apps)`] : []
    return [
      `sync: leading (${others.join(', ')})`,
      ...counted,
      'sync: leading',
      'sync: lead',
    ]
  }

  // The leader comes first in the list it shares.
  const leader = others[0]
  return leader === undefined
    ? ['sync: following', 'sync: follow']
    : [`sync: following ${leader}`, 'sync: following', 'sync: follow']
}

/**
What the link is doing, the same way in every app: the longest of
`syncWords` that fits in `room` cells, and never shorter than the
shortest. Undefined when there is nothing to show.
*/
export const syncText = (
  shown: SyncShown,
  { room = Infinity, ...options }: SyncWordsOptions & { room?: number } = {}
): string | undefined => {
  const words = syncWords(shown, options)
  return words.find((text) => cellWidth(text) <= room) ?? words.at(-1)
}

/**
The sync part of the header: the longest wording, with the shortest as
its short text and the ones in between as its `between`, so `fitHeader`
offers "sync: following" before "sync: follow". Out of time is a problem,
drawn in the error colour and never dropped. `drop` and `shorten` place it
among the app's parts.
*/
export const syncPart = (
  shown: SyncShown,
  {
    drop,
    shorten,
    ...options
  }: SyncWordsOptions & { drop?: number; shorten?: number } = {}
): HeaderPart | undefined => {
  const words = syncWords(shown, options)
  const text = words[0]
  if (text === undefined) {
    return undefined
  }

  const short = words.at(-1)
  const between = words.slice(1, -1)
  return {
    text,
    ...(short !== text && { short }),
    ...(between.length > 0 && { between }),
    ...(drop !== undefined && { drop }),
    ...(shorten !== undefined && { shorten }),
    ...(options.inTime === false && { problem: true }),
  }
}

/**
A tempo for a message: whole, or to a tenth when it has one. Used where a
whole number could hide the problem, as with 240.4 BPM for an app that goes
up to 240.
*/
const tempoText = (tempo: number): string => String(Math.round(tempo * 10) / 10)

/**
The lines an app says about linking, the same in every app. `name` is how
the app writes its own name, such as `tBass`; the others are named as the
link lists them.
*/
export const syncMessages = {
  /**
  "tdrums set the tempo to 120 BPM": whole, as the header shows a tempo, so
  124.6 BPM is said as 125.
  */
  tempo: (app: string, tempo: number): string =>
    `${app} set the tempo to ${Math.round(tempo)} BPM`,
  /**
  "The leader quit, so tBass leads now"
  */
  leading: (name: string): string => `The leader quit, so ${name} leads now`,
  /**
  "The others play at 300 BPM; tBass goes from 40 to 240, so it can't keep
  in time"
  */
  outOfTime: (
    name: string,
    tempo: number,
    { min, max }: { min: number; max: number }
  ): string =>
    `The others play at ${tempoText(tempo)} BPM; ${name} goes from ${min} to ${max}, so it can't keep in time`,
  /**
  "Couldn't reach the other apps to sync, so tBass plays on its own". For
  something that isn't an app, give a `subject` written as it should read
  in the sentence: `{ subject: 'the demo band' }` gives "…so the demo band
  plays on its own", and `{ subject: 'the demo drums', plural: true }`
  "…so the demo drums play on their own".
  */
  unreachable(who: string | UnreachableSubject): string {
    const { subject, plural = false } =
      typeof who === 'string' ? { subject: who } : who
    return `Couldn't reach the other apps to sync, so ${subject} ${plural ? 'play on their own' : 'plays on its own'}`
  },
}

/**
Who plays alone in `syncMessages.unreachable`, when it isn't an app's name.
*/
export type UnreachableSubject = {
  /**
  As it reads mid-sentence, such as "the demo band".
  */
  subject: string
  /**
  Whether the subject is plural ("the demo drums play on their own").
  Default false.
  */
  plural?: boolean
}

/**
Who joined or left, from the lists of apps linked before and after:
"tdrums, tbass joined in time" or "tpiano left". This app, `self`, is
left out of both (once: a second tBand joining is news to the first).
Undefined when nothing changed.
*/
export const appsNews = (
  before: readonly string[],
  after: readonly string[],
  self?: string
): string | undefined => {
  const left = withoutSelf(before, self)
  const joined: string[] = []
  for (const app of withoutSelf(after, self)) {
    const index = left.indexOf(app)
    if (index === -1) {
      joined.push(app)
    } else {
      left.splice(index, 1)
    }
  }

  if (joined.length > 0) {
    return `${joined.join(', ')} joined in time`
  }

  if (left.length > 0) {
    return `${left.join(', ')} left`
  }

  return undefined
}

/**
What following needs of a link: tSoundKit's `SyncLink`, or a stand-in in
an app's tests. Import it rather than write an app's own: `SyncFollower`,
`followSync` and the looper's `LoopSync` all take it (it is a `BeatLink`
too), so one fake link serves every test.
*/
export type SyncPort = {
  readonly grid: SyncGrid
  readonly role: SyncRole
  readonly apps: readonly string[]
  readonly now: number
  setTempo(tempo: number): void
  onChange(listener: (change: SyncChange) => void): () => void
  close(): void
  /**
  Which app a controller's keys and buttons play. See `followJam`.
  */
  readonly jam?: JamPort
}

/**
The tempos most apps play, in BPM.
*/
const APP_TEMPOS = { min: 40, max: 240 }

export type SyncFollowOptions = {
  /**
  This app's name on the link, such as `tbass`.
  */
  self: string
  /**
  How the app writes its own name in a message, such as `tBass`.
  */
  name: string
  /**
  The app's tempo now.
  */
  appTempo: () => number
  /**
  Take the grid's tempo without sending it back to the link (most apps
  have a `remote` flag for this). Only called with a tempo in `range`.
  */
  setTempo: (tempo: number) => void
  /**
  The tempos the app plays, in BPM: 40 to 240 by default. Outside them
  the app can't keep in time.
  */
  range?: { min: number; max: number }
  /**
  Line the bars up with the grid's after any change: a new tempo, a new
  leader, or the clocks measured again. `inTime` says whether to.
  */
  realign?: (change: SyncChange, inTime: boolean) => void
  /**
  A line worth showing: a tempo change, and, unless `news` is given, an app
  joining or leaving and this app taking the lead.
  */
  say?: (message: string) => void
  /**
  News that can wait its turn: an app joining or leaving ("tpiano joined
  in time", "tpiano left") and this app taking the lead. With `messages`,
  it waits on the board (`notice(message, {wait: true})`) until the notice
  showing has been read or has faded; else `say`. Give it to hold such news
  some other way.
  */
  news?: (message: string) => void
  /**
  The app's `MessageBoard`, or anything with its `notice`, `problem` and
  `resolve`. With it, the follower says everything there, so the app
  writes no wait logic of its own: `say` is a notice, `news` a notice that
  waits its turn, and being out of time a problem with the id `sync`,
  resolved when the tempo comes back in range. A `say` or `news` given as
  well is used instead of the board for that one, and so are `problem` and
  `resolve`, which go together.
  */
  messages?: Pick<MessageBoard, 'notice' | 'problem' | 'resolve'>
  /**
  Start following in the constructor: take the grid's tempo and listen to
  the link. True by default. False to wire the app up first (its tempo,
  its header, its messages) and then call `start()`, so no callback runs
  before the app is ready for it.
  */
  autoStart?: boolean
  /**
  The grid's tempo is out of `range`: shown until `resolve`. `say` when
  not given.
  */
  problem?: (message: string) => void
  resolve?: () => void
  /**
  Anything changed: redraw the status.
  */
  changed?: () => void
}

/**
The follower's ways of saying things, filled in from `messages` where the
app gave none of its own.
*/
const onBoard = (options: SyncFollowOptions): SyncFollowOptions => {
  const { messages } = options
  if (messages === undefined) {
    return options
  }

  return {
    ...options,
    say:
      options.say ??
      ((message) => {
        messages.notice(message)
      }),
    news:
      options.news ??
      ((message) => {
        messages.notice(message, { wait: true })
      }),
    ...(options.problem === undefined &&
      options.resolve === undefined && {
        problem(message: string) {
          messages.problem(message, { id: 'sync' })
        },
        resolve() {
          messages.resolve('sync')
        },
      }),
  }
}

/**
Keeps an app in time with the others (`--sync`), the same way in every
app: it takes the grid's tempo when another app changes it, passes its
own changes on, says who changed the tempo, who joined or left and when
it takes the lead, says when it can't keep in time, and words its status.
Where play starts and how the bars line up stay with the app: `nextBar`
and `nearestLine` give the grid's times, and `realign` is called after
each change.
*/
export class SyncFollower {
  /**
  Whether the app can play at the grid's tempo.
  */
  inTime = true
  readonly link: SyncPort
  private readonly options: SyncFollowOptions
  private readonly range: { min: number; max: number }
  private stopListening: (() => void) | undefined
  private state: 'waiting' | 'following' | 'done' = 'waiting'
  private apps: string[]
  private gridTempo: number

  constructor(link: SyncPort, options: SyncFollowOptions) {
    this.link = link
    this.options = onBoard(options)
    this.range = options.range ?? APP_TEMPOS
    this.apps = [...link.apps]
    this.gridTempo = link.grid.tempo
    if (options.autoStart ?? true) {
      this.start()
    }
  }

  /**
  Start following: take the grid's tempo now and listen to the link. Done
  in the constructor unless `autoStart` is false; later calls, and calls
  after `dispose`, do nothing.
  */
  start(): void {
    if (this.state !== 'waiting') {
      return
    }

    this.state = 'following'
    const { link } = this
    this.apps = [...link.apps]
    this.gridTempo = link.grid.tempo
    // Leading, the grid has this app's own tempo; following, the leader's,
    // which this app takes.
    this.follow(link.grid.tempo)
    this.stopListening = link.onChange((change) => {
      this.heard(change)
    })
  }

  /**
  The app changed its own tempo: pass it on to the others.
  */
  tempoChanged(tempo: number): void {
    this.link.setTempo(tempo)
  }

  /**
  When play should start, on the link's clock: the grid's first bar at
  least `lead` seconds away (the output's latency and a little to get the
  first notes rendered).
  */
  nextBar(lead = 0): number {
    return nextBarAt(this.link.grid, this.link.now, lead)
  }

  /**
  The grid line nearest `time` on the link's clock: a bar line, or a beat
  when the grid's bars aren't `beatsPerBar` long.
  */
  nearestLine(time: number, beatsPerBar = this.link.grid.beatsPerBar): number {
    const { grid } = this.link
    const spacing =
      grid.beatsPerBar === beatsPerBar ? barSeconds(grid) : 60 / grid.tempo
    return grid.anchor + Math.round((time - grid.anchor) / spacing) * spacing
  }

  /**
  The status, longest first, for a header that picks what fits.
  */
  words(): string[] {
    return syncWords(this.link, {
      inTime: this.inTime,
      self: this.options.self,
    })
  }

  /**
  The status in the most words that fit in `room` cells.
  */
  status(room = Infinity): string {
    return syncText(this.link, {
      inTime: this.inTime,
      self: this.options.self,
      room,
    })!
  }

  /**
  The status as a header part.
  */
  part(place: { drop?: number; shorten?: number } = {}): HeaderPart {
    return syncPart(this.link, {
      inTime: this.inTime,
      self: this.options.self,
      ...place,
    })!
  }

  /**
  Stop following. The link stays open for whoever owns it.
  */
  dispose(): void {
    this.state = 'done'
    this.stopListening?.()
    this.stopListening = undefined
  }

  /**
  Stop following and leave the link.
  */
  close(): void {
    this.dispose()
    this.link.close()
  }

  private follow(tempo: number): void {
    const { min, max } = this.range
    const taken = Math.min(max, Math.max(min, tempo))
    if (Math.abs(taken - this.options.appTempo()) > 1e-6) {
      this.options.setTempo(taken)
    }

    const wasInTime = this.inTime
    this.inTime = tempo >= min - 1e-9 && tempo <= max + 1e-9
    if (wasInTime && !this.inTime) {
      const message = syncMessages.outOfTime(this.options.name, tempo, {
        min,
        max,
      })
      ;(this.options.problem ?? this.options.say)?.(message)
    } else if (!wasInTime && this.inTime) {
      this.options.resolve?.()
    }
  }

  private heard(change: SyncChange): void {
    const { grid, reason, app } = change
    const { self, name, say } = this.options
    const news = this.options.news ?? say
    const moved = Math.abs(grid.tempo - this.gridTempo) > 1e-6
    this.gridTempo = grid.tempo
    this.follow(grid.tempo)
    this.options.realign?.(change, this.inTime)
    if (reason === 'tempo') {
      // A change this app made comes back from the leader: say nothing.
      if (moved && app !== undefined && app !== self && this.inTime) {
        say?.(syncMessages.tempo(app, grid.tempo))
      }
    } else if (reason === 'leader' && this.link.role === 'leader') {
      news?.(syncMessages.leading(name))
    } else if (reason === 'apps') {
      const joined = appsNews(this.apps, this.link.apps, self)
      if (joined !== undefined) {
        news?.(joined)
      }
    }

    this.apps = [...this.link.apps]
    this.options.changed?.()
  }
}

export type FollowSyncOptions = SyncFollowOptions &
  Omit<SyncOptions, 'app'> & {
    /**
    Joins the link: `joinSync` by default, a stand-in in tests.
    */
    join?: (options: SyncOptions) => Promise<SyncPort>
  }

/**
Join the other apps and follow them (`--sync`): `joinSync`, then a
`SyncFollower` on the link. When the link can't be made, `notice` says
so in the shared wording and the app plays on its own.
*/
export const followSync = async ({
  tempo,
  beatsPerBar,
  clock,
  address,
  join = joinSync,
  ...options
}: FollowSyncOptions): Promise<
  | { follower: SyncFollower; notice?: undefined }
  | { follower?: undefined; notice: string }
> => {
  let link: SyncPort
  try {
    link = await join({
      app: options.self,
      tempo,
      ...(beatsPerBar !== undefined && { beatsPerBar }),
      ...(clock !== undefined && { clock }),
      ...(address !== undefined && { address }),
    })
  } catch {
    return { notice: syncMessages.unreachable(options.name) }
  }

  return { follower: new SyncFollower(link, options) }
}
