import { randomUUID } from 'node:crypto'
import { readCopyName } from './copies.js'
import { playKey, type PlayKey } from './scales.js'

/**
Which of the linked apps is the active one: the one a controller's keys and
buttons play. The leader of the link decides, and tells the others. It goes
over the link's socket as messages an older version leaves alone.
*/

/**
What changed: whether this app is the active one, or that every app is to
stop playing.
*/
export type JamChange =
  | {
      readonly type: 'active'
      /**
      Whether this app is the active one now.
      */
      readonly active: boolean
      /**
      The active app's name, as it joined: `tbass`.
      */
      readonly app: string
    }
  | { readonly type: 'stop' }

/**
An app's part in a jam, as `jam` on its link.
*/
export type JamPort = {
  /**
  Whether this app is the active one. So is an app that is on its own.
  */
  readonly active: boolean
  /**
  Take part: this app can be the active one from now on. `first` puts it
  ahead of the others until someone picks one.
  */
  offer(options?: { readonly first?: boolean }): void
  /**
  Ask for a fader of a controller for this app's volume, taking turns or not:
  the number it was told to use, which it keeps, or `any` for the first that is
  free.
  */
  askFader?(fader: number | 'any'): void
  /**
  The fader this app has, from 1, as the leader shares them out among those
  that asked, or 0 when there was none left. Undefined until the leader says,
  and with one from before this.
  */
  readonly fader?: number | undefined
  /**
  Hear the fader this app has whenever it is another. Returns a function that
  stops listening.
  */
  onFader?(listener: (fader: number | undefined) => void): () => void
  /**
  Make the next app the active one, or the one before with -1, going round.
  Only the active app's word counts, so that one button heard by every app
  moves on by one.
  */
  switchApp(step: 1 | -1): void
  /**
  Make this app the active one, as the player came to its window. A leader
  from before this could be asked leaves things as they are.
  */
  pick?(): void
  /**
  Stop every app.
  */
  stopAll(): void
  /**
  Change the key every app plays in, to one `parseScale` reads, or to none with
  an empty string. Returns whether it could be read. A leader from before this
  leaves the others as they are.
  */
  setKey?(text: string): boolean
  onChange(listener: (change: JamChange) => void): () => void
  /**
  Tell the others which MIDI notes this app sounds now. `followJam` does,
  with `sounding`.
  */
  shareNotes?(notes: readonly number[]): void
  /**
  Hear which notes each of the other apps sounds, as they change. Returns a
  function that stops listening.
  */
  onNotes?(listener: (heard: JamNotes) => void): () => void
  /**
  Play a chord on the active app, as if on its keys, until the next call. No
  notes let go of it.
  */
  playNotes?(notes: readonly number[], velocity?: number): void
  /**
  Hear a chord another app plays here. For `followJam`.
  */
  onPlay?(listener: (played: JamPlay) => void): () => void
  /**
  The active app's name, as it joined. Undefined without one.
  */
  readonly activeApp?: string | undefined
}

/**
The notes one app sounds now, none when it is silent or has left.
*/
export type JamNotes = {
  readonly id: string
  readonly app: string
  readonly notes: readonly number[]
}

/**
What an app plays on the active one: these notes in place of those before.
*/
export type JamPlay = {
  readonly id: string
  readonly notes: readonly number[]
  readonly velocity: number
}

/**
The order the apps are gone through, which is how `tmusic band` lays them
out. An app that isn't here comes after them.
*/
const ORDER: readonly string[] = [
  'tdrums',
  'tbass',
  'tsynth',
  'tpiano',
  'tband',
  'tsampler',
]

/**
Which app is active before anyone picks one: the first of these there is.
Those that play notes come before those that play hits.
*/
const FIRST: readonly string[] = [
  'tpiano',
  'tsynth',
  'tbass',
  'tband',
  'tsampler',
  'tdrums',
]

/**
How hard a chord from another app is struck when it doesn't say.
*/
const DEFAULT_VELOCITY = 84

/**
How long a new leader waits for the active app to join it before it makes
another one active.
*/
const HANDOVER_MS = 2000

/**
A button press reaches every app, and the one it makes active can come to it
after it was told so, and take it for a press of its own. Another so soon
isn't the player's.
*/
const SAME_PRESS_MS = 50

const rank = (order: readonly string[], app: string): number => {
  const index = order.indexOf(readCopyName(app).app)
  return index === -1 ? order.length : index
}

/**
Stands for every app that plays chords here.
*/
export const ANYONE = '*'

export type JamPlayer = {
  readonly id: string
  readonly app: string
  readonly first: boolean
}

/**
The fader an app asks for. A `fixed` one is its own whatever the others have,
and any other makes way for that. 0 is any.
*/
type FaderWish = { readonly number: number; readonly fixed: boolean }

/**
A controller has a fader for this many apps: the ninth is everyone's.
*/
const FADERS = 8

const FADER_NUMBERS: readonly number[] = Array.from(
  { length: FADERS },
  (_, index) => index + 1
)

const isFader = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= FADERS

const readWish = (value: unknown): FaderWish | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }

  const { number, fixed } = value as Record<string, unknown>
  return number === 0 || isFader(number)
    ? { number, fixed: fixed === true && number !== 0 }
    : undefined
}

/**
Two of one app go by their numbers, then their ids, so that every look at them
gives one order.
*/
const byRank = (
  order: readonly string[],
  a: JamPlayer,
  b: JamPlayer
): number => {
  const apart = rank(order, a.app) - rank(order, b.app)
  if (apart !== 0) {
    return apart
  }

  const copies = readCopyName(a.app).number - readCopyName(b.app).number
  return copies === 0 ? (a.id < b.id ? -1 : 1) : copies
}

/**
What goes over the socket.
*/
export type JamMessage =
  | { t: 'offer'; id: string; first: boolean }
  | { t: 'askFader'; id: string; fader: FaderWish }
  | { t: 'faders'; faders: ReadonlyArray<readonly [string, number]> }
  | { t: 'switch'; id: string; step: 1 | -1 }
  | { t: 'pick'; id: string }
  | { t: 'active'; id: string; app: string; picked: boolean }
  | { t: 'stopAll' }
  | { t: 'key'; key: string }
  | ({ t: 'notes' } & JamNotes)
  | ({ t: 'play' } & JamPlay)

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value.slice(0, 64) : undefined

/**
The most notes an app is taken to sound at once.
*/
const MOST_NOTES = 32

const noteList = (value: unknown): number[] | undefined =>
  Array.isArray(value) &&
  value.every(
    (note) =>
      Number.isSafeInteger(note) && Number(note) >= 0 && Number(note) <= 127
  )
    ? (value.slice(0, MOST_NOTES) as number[])
    : undefined

/**
Checks a message that came over the socket. Undefined for one that isn't
about the jam.
*/
export const readJamMessage = (
  message: Readonly<Record<string, unknown>>
): JamMessage | undefined => {
  const id = text(message['id'])
  switch (message['t']) {
    case 'offer': {
      return id === undefined
        ? undefined
        : { t: 'offer', id, first: message['first'] === true }
    }

    case 'askFader': {
      const fader = readWish(message['fader'])
      return id === undefined || fader === undefined
        ? undefined
        : { t: 'askFader', id, fader }
    }

    case 'faders': {
      const { faders } = message
      return Array.isArray(faders)
        ? {
            t: 'faders',
            faders: faders.flatMap((each: unknown) => {
              const [of, number] = Array.isArray(each)
                ? (each as unknown[])
                : []
              const name = text(of)
              return name !== undefined && isFader(number)
                ? [[name, number] as const]
                : []
            }),
          }
        : undefined
    }

    case 'switch': {
      const { step } = message
      return id !== undefined && (step === 1 || step === -1)
        ? { t: 'switch', id, step }
        : undefined
    }

    case 'pick': {
      return id === undefined ? undefined : { t: 'pick', id }
    }

    case 'active': {
      const app = text(message['app'])
      return id === undefined || app === undefined
        ? undefined
        : { t: 'active', id, app, picked: message['picked'] === true }
    }

    case 'stopAll': {
      return { t: 'stopAll' }
    }

    case 'key': {
      const { key } = message
      return typeof key === 'string'
        ? { t: 'key', key: key.slice(0, 64) }
        : undefined
    }

    case 'notes': {
      const app = text(message['app'])
      const notes = noteList(message['notes'])
      return id === undefined || app === undefined || notes === undefined
        ? undefined
        : { t: 'notes', id, app, notes }
    }

    case 'play': {
      const notes = noteList(message['notes'])
      const { velocity } = message
      return id === undefined || notes === undefined
        ? undefined
        : {
            t: 'play',
            id,
            notes,
            velocity:
              typeof velocity === 'number' && velocity >= 1 && velocity <= 127
                ? Math.round(velocity)
                : DEFAULT_VELOCITY,
          }
    }

    default: {
      return undefined
    }
  }
}

/**
One app's part in the jam. `SyncLink` has one and carries its messages: to
the leader with `toLeader`, or from the leader to everyone with `toAll`.
*/
export class Jam<Peer> implements JamPort {
  private readonly id = randomUUID()
  private own: JamPlayer | undefined
  private readonly players = new Map<Peer, JamPlayer>()
  /**
  The fader of each app that has one, by id.
  */
  private faders: ReadonlyMap<string, number> = new Map()
  private ownWish: FaderWish | undefined
  /**
  The fader this app last had, to ask a new leader for.
  */
  private hadFader: number | undefined
  /**
  Whether a leader that knows of faders has answered.
  */
  private hasAnswer = false
  /**
  What each follower asked for.
  */
  private readonly wishes = new Map<Peer, { id: string; fader: FaderWish }>()
  private current: { id: string; app: string } | undefined
  /**
  Whether someone picked the active app, rather than it being the first.
  */
  private picked = false
  private leads = false
  private handover: NodeJS.Timeout | undefined
  private movedAt = -Infinity
  private readonly listeners = new Set<(change: JamChange) => void>()

  private readonly faderListeners = new Set<
    (fader: number | undefined) => void
  >()

  private readonly noteListeners = new Set<(heard: JamNotes) => void>()
  private readonly playListeners = new Set<(played: JamPlay) => void>()
  /**
  What this app sounds, and what each of the others does, by id.
  */
  private ownNotes: readonly number[] = []
  private readonly sounding = new Map<string, JamNotes>()
  /**
  Which app each follower is, from the notes it shares or plays: one that
  isn't a player, such as a guide, never offers itself.
  */
  private readonly ids = new Map<Peer, Set<string>>()
  private playing = false

  constructor(
    private readonly app: string,
    private readonly wire: {
      readonly toLeader: (message: JamMessage) => void
      readonly toAll: (message: JamMessage) => void
    },
    private readonly key: PlayKey = playKey
  ) {}

  get active(): boolean {
    return this.current === undefined || this.current.id === this.id
  }

  get fader(): number | undefined {
    const given = this.faders.get(this.id)
    if (given !== undefined) {
      return given
    }

    // A new leader may not have heard this app ask yet: with faders left, it is
    // about to give back the one this app had.
    const isFull = new Set(this.faders.values()).size >= FADERS
    return isFull ? 0 : (this.hadFader ?? (this.hasAnswer ? 0 : undefined))
  }

  askFader(fader: number | 'any'): void {
    this.ownWish = isFader(fader)
      ? { number: fader, fixed: true }
      : { number: 0, fixed: false }
    if (this.leads) {
      this.shareFaders()
    } else {
      this.tellWish()
    }
  }

  offer({ first = false }: { readonly first?: boolean } = {}): void {
    this.own = { id: this.id, app: this.app, first }
    if (this.current !== undefined && !this.active) {
      // Heard before this app took part: it wasn't news to anyone then.
      this.emit({ type: 'active', active: false, app: this.current.app })
    }

    if (this.leads) {
      this.settle()
    } else {
      this.wire.toLeader({ t: 'offer', id: this.id, first })
    }
  }

  switchApp(step: 1 | -1): void {
    if (this.leads) {
      this.move(this.id, step)
    } else {
      this.wire.toLeader({ t: 'switch', id: this.id, step })
    }
  }

  pick(): void {
    if (this.leads) {
      this.choose(this.id)
    } else {
      this.wire.toLeader({ t: 'pick', id: this.id })
    }
  }

  stopAll(): void {
    if (this.leads) {
      this.stopEveryone()
    } else {
      this.wire.toLeader({ t: 'stopAll' })
    }
  }

  setKey(name: string): boolean {
    if (!this.key.set(name)) {
      return false
    }

    if (this.leads) {
      this.wire.toAll({ t: 'key', key: this.key.text })
    } else {
      this.wire.toLeader({ t: 'key', key: this.key.text })
    }

    return true
  }

  get activeApp(): string | undefined {
    return this.current?.app
  }

  shareNotes(notes: readonly number[]): void {
    const { ownNotes } = this
    if (
      notes.length === ownNotes.length &&
      notes.every((note, index) => note === ownNotes[index])
    ) {
      return
    }

    this.ownNotes = notes.slice(0, MOST_NOTES)
    this.tellNotes()
  }

  onNotes(listener: (heard: JamNotes) => void): () => void {
    this.noteListeners.add(listener)
    for (const heard of this.sounding.values()) {
      listener(heard)
    }

    return () => {
      this.noteListeners.delete(listener)
    }
  }

  playNotes(notes: readonly number[], velocity = DEFAULT_VELOCITY): void {
    this.playing = notes.length > 0
    const message = {
      t: 'play',
      id: this.id,
      notes: notes.slice(0, MOST_NOTES),
      velocity,
    } as const
    if (this.leads) {
      this.wire.toAll(message)
    } else {
      this.wire.toLeader(message)
    }
  }

  onPlay(listener: (played: JamPlay) => void): () => void {
    this.playListeners.add(listener)
    return () => {
      this.playListeners.delete(listener)
    }
  }

  get keyName(): string {
    return this.key.text
  }

  /**
  Tell an app that just joined which key the jam is in, if it is in one.
  */
  shareKey(): void {
    if (this.key.scale !== undefined) {
      this.wire.toAll({ t: 'key', key: this.key.text })
    }
  }

  /**
  Tell an app that just joined which one is active and what they all sound.
  */
  greet(): void {
    if (this.current !== undefined) {
      this.wire.toAll({ t: 'active', ...this.current, picked: this.picked })
    }

    for (const heard of this.sounding.values()) {
      this.wire.toAll({ t: 'notes', ...heard })
    }

    if (this.ownNotes.length > 0) {
      this.tellNotes()
    }
  }

  onFader(listener: (fader: number | undefined) => void): () => void {
    this.faderListeners.add(listener)
    return () => {
      this.faderListeners.delete(listener)
    }
  }

  onChange(listener: (change: JamChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
  This app leads the link now. With an active app from before, the others
  get a moment to join again before another takes its place.
  */
  lead(): void {
    this.leads = true
    this.players.clear()
    this.wishes.clear()
    this.shareFaders()
    clearTimeout(this.handover)
    this.handover = undefined
    if (this.current !== undefined && this.current.id !== this.id) {
      this.handover = setTimeout(() => {
        this.handover = undefined
        this.settle()
      }, HANDOVER_MS)
      this.handover.unref()
    }

    this.settle()
  }

  /**
  This app follows a leader now.
  */
  follow(): void {
    this.leads = false
    this.players.clear()
    this.wishes.clear()
    clearTimeout(this.handover)
    this.handover = undefined
    if (this.own !== undefined) {
      this.wire.toLeader({ t: 'offer', id: this.id, first: this.own.first })
    }

    this.tellWish()
    if (this.ownNotes.length > 0) {
      this.tellNotes()
    }
  }

  /**
  The leader heard this from a follower.
  */
  heardFrom(peer: Peer, app: string, message: JamMessage): void {
    switch (message.t) {
      case 'offer': {
        this.players.set(peer, { id: message.id, app, first: message.first })
        this.settle()
        break
      }

      case 'askFader': {
        this.wishes.set(peer, { id: message.id, fader: message.fader })
        this.shareFaders()
        break
      }

      case 'switch': {
        this.move(message.id, message.step)
        break
      }

      case 'pick': {
        this.choose(message.id)
        break
      }

      case 'stopAll': {
        this.stopEveryone()
        break
      }

      case 'key': {
        this.setKey(message.key)
        break
      }

      case 'notes': {
        this.know(peer, message.id)
        const heard = { id: message.id, app, notes: message.notes }
        this.hearNotes(heard)
        this.wire.toAll({ t: 'notes', ...heard })
        break
      }

      case 'play': {
        this.know(peer, message.id)
        this.wire.toAll(message)
        this.hearPlay(message)
        break
      }

      // Only a leader says so.
      case 'active':
      case 'faders': {
        break
      }
    }
  }

  /**
  A follower heard this from the leader.
  */
  heardFromLeader(message: JamMessage): void {
    switch (message.t) {
      case 'active': {
        this.become(message, message.picked)
        break
      }

      case 'faders': {
        this.takeFaders(new Map(message.faders))
        break
      }

      case 'stopAll': {
        this.emit({ type: 'stop' })
        break
      }

      case 'key': {
        this.key.set(message.key)
        break
      }

      case 'notes': {
        // The leader tells everyone, the one it is about too.
        if (message.id !== this.id) {
          this.hearNotes(message)
        }

        break
      }

      case 'play': {
        if (message.id !== this.id) {
          this.hearPlay(message)
        }

        break
      }

      // Only for a leader.
      case 'askFader':
      case 'offer':
      case 'pick':
      case 'switch': {
        break
      }
    }
  }

  /**
  A follower left the leader.
  */
  left(peer: Peer): void {
    for (const id of this.ids.get(peer) ?? []) {
      const heard = this.sounding.get(id)
      if (heard !== undefined) {
        this.hearNotes({ ...heard, notes: [] })
        this.wire.toAll({ t: 'notes', ...heard, notes: [] })
      }

      const letGo = { t: 'play', id, notes: [], velocity: 1 } as const
      this.wire.toAll(letGo)
      this.hearPlay(letGo)
    }

    this.ids.delete(peer)
    if (this.wishes.delete(peer)) {
      this.shareFaders()
    }

    if (this.players.delete(peer)) {
      this.settle()
    }
  }

  close(): void {
    if (this.playing) {
      this.playNotes([])
    }

    clearTimeout(this.handover)
    this.handover = undefined
    this.players.clear()
    this.listeners.clear()
    this.faderListeners.clear()
    this.noteListeners.clear()
    this.playListeners.clear()
  }

  /**
  Ask the leader for a fader: the one this app had, so that it keeps it when
  another leads.
  */
  private tellWish(): void {
    const { ownWish, hadFader } = this
    if (ownWish === undefined) {
      return
    }

    this.wire.toLeader({
      t: 'askFader',
      id: this.id,
      fader:
        hadFader === undefined || ownWish.fixed
          ? ownWish
          : { number: hadFader, fixed: false },
    })
  }

  private takeFaders(faders: ReadonlyMap<string, number>): void {
    const before = this.fader
    this.faders = faders
    this.hasAnswer = true
    this.hadFader = faders.get(this.id) ?? this.hadFader
    if (this.fader === before) {
      return
    }

    for (const listener of this.faderListeners) {
      listener(this.fader)
    }
  }

  /**
  Give each app that asks a fader of its own, and tell everyone. One that has
  one keeps it, unless an app that was told to use it comes.
  */
  private shareFaders(): void {
    const { ownWish, hadFader } = this
    const wishes = [
      ...(ownWish ? [{ id: this.id, fader: ownWish }] : []),
      ...this.wishes.values(),
    ]
    const faders = new Map<string, number>()
    const taken = new Set<number>()
    const give = (id: string, fader: number) => {
      taken.add(fader)
      faders.set(id, fader)
    }

    // Two that were told the same share it.
    const told = wishes.filter(({ fader }) => fader.fixed)
    for (const { id, fader } of told) {
      give(id, fader.number)
    }

    const others = wishes.filter(({ fader }) => !fader.fixed)
    for (const { id, fader } of others) {
      const had =
        this.faders.get(id) ??
        (id === this.id ? hadFader : undefined) ??
        fader.number
      if (had > 0 && !taken.has(had)) {
        give(id, had)
      }
    }

    const without = others.filter(({ id }) => !faders.has(id))
    const free = FADER_NUMBERS.filter((number) => !taken.has(number))
    for (const [index, number] of free.slice(0, without.length).entries()) {
      give(without[index]!.id, number)
    }

    this.takeFaders(faders)
    if (wishes.length > 0) {
      this.wire.toAll({ t: 'faders', faders: [...faders] })
    }
  }

  private tellNotes(): void {
    const message = {
      t: 'notes',
      id: this.id,
      app: this.app,
      notes: this.ownNotes,
    } as const
    if (this.leads) {
      this.wire.toAll(message)
    } else {
      this.wire.toLeader(message)
    }
  }

  private know(peer: Peer, id: string): void {
    const known = this.ids.get(peer)
    if (known === undefined) {
      this.ids.set(peer, new Set([id]))
    } else {
      known.add(id)
    }
  }

  private hearNotes({ id, app, notes }: JamNotes): void {
    const heard = { id, app, notes }
    if (notes.length === 0) {
      this.sounding.delete(id)
    } else {
      this.sounding.set(id, heard)
    }

    for (const listener of this.noteListeners) {
      listener(heard)
    }
  }

  private hearPlay({ id, notes, velocity }: JamPlay): void {
    for (const listener of this.playListeners) {
      listener({ id, notes, velocity })
    }
  }

  /**
  The leader is gone, or this app doesn't lead any more. What the others sound
  comes again through the next one, and nothing they were playing here stays
  down.
  */
  startOver(): void {
    this.ids.clear()
    for (const heard of this.sounding.values()) {
      this.hearNotes({ ...heard, notes: [] })
    }

    this.hearPlay({ id: ANYONE, notes: [], velocity: 1 })
  }

  /**
  Everyone who can be active, in the order they are gone through.
  */
  private line(): JamPlayer[] {
    return [...(this.own ? [this.own] : []), ...this.players.values()].toSorted(
      (a, b) => byRank(ORDER, a, b)
    )
  }

  private move(from: string, step: 1 | -1): void {
    const line = this.line()
    const index = line.findIndex(({ id }) => id === this.current?.id)
    const now = performance.now()
    if (
      index === -1 ||
      from !== this.current?.id ||
      line.length < 2 ||
      now - this.movedAt < SAME_PRESS_MS
    ) {
      return
    }

    this.movedAt = now

    this.tell(line[(index + step + line.length) % line.length]!, true)
  }

  private choose(id: string): void {
    const player = this.line().find((each) => each.id === id)
    if (player !== undefined && id !== this.current?.id) {
      this.tell(player, true)
    }
  }

  /**
  Make sure the active app is one that is there, and tell everyone, those
  who just joined too.
  */
  private settle(): void {
    if (!this.leads) {
      return
    }

    const line = this.line()
    const { current } = this
    const isThere = line.some(({ id }) => id === current?.id)
    if (current !== undefined && !isThere && this.handover !== undefined) {
      this.tell(current, this.picked)
      return
    }

    if (current !== undefined && isThere && this.picked) {
      this.tell(current, true)
      return
    }

    // The active app left: the one after it takes over.
    const next =
      current !== undefined && this.picked
        ? (line.find(
            ({ app }) => rank(ORDER, app) >= rank(ORDER, current.app)
          ) ?? line[0])
        : line.toSorted((a, b) =>
            a.first === b.first ? byRank(FIRST, a, b) : a.first ? -1 : 1
          )[0]
    if (next === undefined) {
      this.current = undefined
      this.picked = false
      return
    }

    this.tell(next, this.picked)
  }

  private tell(
    { id, app }: { readonly id: string; readonly app: string },
    picked: boolean
  ): void {
    this.wire.toAll({ t: 'active', id, app, picked })
    this.become({ id, app }, picked)
  }

  private become(
    { id, app }: { readonly id: string; readonly app: string },
    picked: boolean
  ): void {
    const isNew = this.current?.id !== id
    this.current = { id, app }
    this.picked = picked
    if (isNew) {
      this.emit({ type: 'active', active: id === this.id, app })
    }
  }

  private stopEveryone(): void {
    this.wire.toAll({ t: 'stopAll' })
    this.emit({ type: 'stop' })
  }

  private emit(change: JamChange): void {
    for (const listener of this.listeners) {
      listener(change)
    }
  }
}
