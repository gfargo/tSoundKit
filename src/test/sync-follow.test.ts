import test from 'ava'
import { MessageBoard, NOTICE_MS } from '../messages.js'
import {
  appsNews,
  followSync,
  SyncFollower,
  syncMessages,
  syncPart,
  syncStatus,
  syncText,
  syncWords,
  type SyncChange,
  type SyncGrid,
  type SyncPort,
  type SyncRole,
} from '../sync.js'

class FakeLink implements SyncPort {
  grid: SyncGrid
  role: SyncRole
  apps: string[]
  now = 10
  sent: number[] = []
  closed = false
  private readonly listeners = new Set<(change: SyncChange) => void>()

  constructor(role: SyncRole, apps: string[], tempo = 120) {
    this.role = role
    this.apps = apps
    this.grid = { tempo, beatsPerBar: 4, anchor: 0 }
  }

  setTempo(tempo: number): void {
    this.sent.push(tempo)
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

  emit(change: Partial<SyncChange> & Pick<SyncChange, 'reason'>): void {
    for (const listener of this.listeners) {
      listener({ grid: this.grid, ...change })
    }
  }

  get listening(): number {
    return this.listeners.size
  }
}

const app = (link: FakeLink, tempo = 120) => {
  const log: string[] = []
  let current = tempo
  const follower = new SyncFollower(link, {
    self: 'tbass',
    name: 'tBass',
    appTempo: () => current,
    setTempo(next) {
      current = next
      log.push(`tempo ${next}`)
    },
    realign(_change, inTime) {
      log.push(`realign ${inTime}`)
    },
    say(message) {
      log.push(`say ${message}`)
    },
    problem(message) {
      log.push(`problem ${message}`)
    },
    resolve() {
      log.push('resolve')
    },
    changed() {
      log.push('changed')
    },
  })
  return { follower, log, tempo: () => current }
}

test('the sync wording is lowercase, with short forms for every state', (t) => {
  const leading = { role: 'leader' as const, apps: ['tbass', 'tpiano'] }
  t.deepEqual(syncWords(leading), [
    'sync: leading (tpiano)',
    'sync: leading',
    'sync: lead',
  ])
  t.deepEqual(
    syncWords({ role: 'leader', apps: ['tbass', 'tpiano', 'tdrums'] }),
    [
      'sync: leading (tpiano, tdrums)',
      'sync: leading (2 apps)',
      'sync: leading',
      'sync: lead',
    ]
  )
  t.deepEqual(syncWords({ role: 'leader', apps: ['tbass'] }), [
    'sync: leading, no other apps yet',
    'sync: leading',
    'sync: lead',
  ])
  t.deepEqual(syncWords({ role: 'follower', apps: ['tdrums', 'tbass'] }), [
    'sync: following tdrums',
    'sync: following',
    'sync: follow',
  ])
  t.deepEqual(syncWords({ role: 'follower', apps: [] }), [
    'sync: following',
    'sync: follow',
  ])
  t.deepEqual(syncWords(leading, { inTime: false }), [
    'sync: out of time',
    'sync: drift',
  ])
  t.deepEqual(syncWords('joining'), ['sync: joining'])
  t.deepEqual(syncWords('off'), ['sync: off'])
  t.deepEqual(syncWords(undefined), [])
})

test('with self, this app is never among the others', (t) => {
  // The leader that listed itself (tDrums did): one that isn't first still
  // drops itself by name.
  t.is(
    syncText(
      { role: 'leader', apps: ['tpiano', 'tdrums'] },
      { self: 'tdrums' }
    ),
    'sync: leading (tpiano)'
  )
  t.is(
    syncText(
      { role: 'follower', apps: ['tdrums', 'tbass'] },
      { self: 'tbass' }
    ),
    'sync: following tdrums'
  )
})

test('syncText gives the longest that fits, never less than the shortest', (t) => {
  const leading = {
    role: 'leader' as const,
    apps: ['tbass', 'tpiano', 'tdrums'],
  }
  t.is(syncText(leading), 'sync: leading (tpiano, tdrums)')
  t.is(syncText(leading, { room: 29 }), 'sync: leading (2 apps)')
  t.is(syncText(leading, { room: 21 }), 'sync: leading')
  t.is(syncText(leading, { room: 12 }), 'sync: lead')
  t.is(syncText(leading, { room: 3 }), 'sync: lead')
  t.is(syncText(leading, { room: 11, inTime: false }), 'sync: drift')
  t.is(syncText(undefined), undefined)
})

test('syncPart is a header part, a problem when out of time', (t) => {
  const following = { role: 'follower' as const, apps: ['tdrums'] }
  t.deepEqual(syncPart(following, { drop: 3 }), {
    text: 'sync: following tdrums',
    short: 'sync: follow',
    between: ['sync: following'],
    drop: 3,
  })
  t.deepEqual(
    syncPart({ role: 'leader', apps: ['tbass', 'tpiano', 'tdrums'] }),
    {
      text: 'sync: leading (tpiano, tdrums)',
      short: 'sync: lead',
      between: ['sync: leading (2 apps)', 'sync: leading'],
    }
  )
  t.deepEqual(syncPart(following, { inTime: false }), {
    text: 'sync: out of time',
    short: 'sync: drift',
    problem: true,
  })
  t.deepEqual(syncPart('off'), { text: 'sync: off' })
  t.is(syncPart(undefined), undefined)
})

test('the old syncStatus keeps its wording', (t) => {
  t.is(
    syncStatus({ role: 'leader', apps: ['tdrums', 'tpiano'] }),
    'Sync: leading (tpiano)'
  )
  t.is(
    syncStatus({ role: 'follower', apps: ['tdrums'] }, { room: 14 }),
    'Sync: follow'
  )
})

test('appsNews leaves this app out on both sides', (t) => {
  t.is(appsNews(['tbass'], ['tbass', 'tpiano']), 'tpiano joined in time')
  t.is(appsNews(['tdrums', 'tbass'], ['tbass'], 'tbass'), 'tdrums left')
  // Leading now, this app moves to the front: not news.
  t.is(appsNews(['tdrums', 'tbass'], ['tbass', 'tdrums'], 'tbass'), undefined)
  t.is(appsNews([], ['tbass'], 'tbass'), undefined)
  // A second copy of this app joining is news.
  t.is(appsNews(['tbass'], ['tbass', 'tbass'], 'tbass'), 'tbass joined in time')
  t.is(
    appsNews(['tbass'], ['tbass', 'tdrums', 'tband'], 'tbass'),
    'tdrums, tband joined in time'
  )
})

test('a follower takes the leader’s tempo as it joins', (t) => {
  const link = new FakeLink('follower', ['tdrums', 'tbass'], 96)
  const { follower, log, tempo } = app(link, 120)
  t.is(tempo(), 96)
  t.deepEqual(log, ['tempo 96'])
  t.true(follower.inTime)
  t.is(follower.status(), 'sync: following tdrums')
})

test('another app’s tempo change is taken and said once', (t) => {
  const link = new FakeLink('follower', ['tdrums', 'tbass'])
  const { log, tempo } = app(link)
  link.grid = { ...link.grid, tempo: 100 }
  link.emit({ reason: 'tempo', app: 'tdrums' })
  t.is(tempo(), 100)
  t.deepEqual(log, [
    'tempo 100',
    'realign true',
    'say tdrums set the tempo to 100 BPM',
    'changed',
  ])
  // This app's own change, back from the leader: nothing said.
  log.length = 0
  link.grid = { ...link.grid, tempo: 101.25 }
  link.emit({ reason: 'tempo', app: 'tbass' })
  t.false(log.some((line) => line.startsWith('say')))
})

test('a tempo is said whole, as the header shows it', (t) => {
  t.is(syncMessages.tempo('tpiano', 124.6), 'tpiano set the tempo to 125 BPM')
  t.is(syncMessages.tempo('tpiano', 120), 'tpiano set the tempo to 120 BPM')
  // Out of time keeps its tenth, so 240.4 isn't said as the top of the range.
  t.is(
    syncMessages.outOfTime('tBass', 240.4, { min: 40, max: 240 }),
    "The others play at 240.4 BPM; tBass goes from 40 to 240, so it can't keep in time"
  )
})

test('the app’s own tempo change goes to the link', (t) => {
  const link = new FakeLink('leader', ['tbass'])
  const { follower } = app(link)
  follower.tempoChanged(133)
  t.deepEqual(link.sent, [133])
})

test('a tempo out of range is a problem until it comes back', (t) => {
  const link = new FakeLink('follower', ['tdrums', 'tbass'])
  const { follower, log, tempo } = app(link)
  link.grid = { ...link.grid, tempo: 300 }
  link.emit({ reason: 'tempo', app: 'tdrums' })
  t.false(follower.inTime)
  t.is(tempo(), 240)
  t.deepEqual(log, [
    'tempo 240',
    "problem The others play at 300 BPM; tBass goes from 40 to 240, so it can't keep in time",
    'realign false',
    'changed',
  ])
  t.deepEqual(follower.words(), ['sync: out of time', 'sync: drift'])
  t.true(follower.part().problem)
  log.length = 0
  link.grid = { ...link.grid, tempo: 200 }
  link.emit({ reason: 'tempo', app: 'tdrums' })
  t.true(follower.inTime)
  t.deepEqual(log.slice(0, 2), ['tempo 200', 'resolve'])
})

test('taking the lead and apps coming and going are said', (t) => {
  const link = new FakeLink('follower', ['tdrums', 'tbass'])
  const { log } = app(link)
  link.apps = ['tdrums', 'tbass', 'tpiano']
  link.emit({ reason: 'apps' })
  link.role = 'leader'
  link.apps = ['tbass', 'tpiano']
  link.emit({ reason: 'leader' })
  link.apps = ['tbass']
  link.emit({ reason: 'apps' })
  t.deepEqual(
    log.filter((line) => line.startsWith('say')),
    [
      'say tpiano joined in time',
      'say The leader quit, so tBass leads now',
      'say tpiano left',
    ]
  )
})

test('news can go its own way, to wait while another message shows', (t) => {
  const link = new FakeLink('follower', ['tdrums', 'tbass'])
  const said: string[] = []
  const held: string[] = []
  const follower = new SyncFollower(link, {
    self: 'tbass',
    name: 'tBass',
    appTempo: () => 120,
    setTempo() {
      // The tempo stays.
    },
    say(message) {
      said.push(message)
    },
    news(message) {
      held.push(message)
    },
  })
  link.apps = ['tdrums', 'tbass', 'tpiano']
  link.emit({ reason: 'apps' })
  link.grid = { ...link.grid, tempo: 100 }
  link.emit({ reason: 'tempo', app: 'tdrums' })
  link.role = 'leader'
  link.apps = ['tbass', 'tpiano']
  link.emit({ reason: 'leader' })
  t.deepEqual(said, ['tdrums set the tempo to 100 BPM'])
  t.deepEqual(held, [
    'tpiano joined in time',
    'The leader quit, so tBass leads now',
  ])
  follower.dispose()
})

test('with a MessageBoard, news waits its turn there and the rest is said there', (t) => {
  const link = new FakeLink('follower', ['tdrums', 'tbass'])
  let now = 0
  const messages = new MessageBoard({ now: () => now })
  const follower = new SyncFollower(link, {
    self: 'tbass',
    name: 'tBass',
    appTempo: () => 120,
    setTempo() {
      // The tempo stays.
    },
    messages,
  })
  messages.notice('Press \\ again to clear')
  link.apps = ['tdrums', 'tbass', 'tpiano']
  link.emit({ reason: 'apps' })
  // The player is still reading the notice: the news waits.
  t.like(messages.current(), { text: 'Press \\ again to clear' })
  now += NOTICE_MS
  t.like(messages.current(), { text: 'tpiano joined in time' })
  // A tempo change is said at once.
  link.grid = { ...link.grid, tempo: 100 }
  link.emit({ reason: 'tempo', app: 'tdrums' })
  t.like(messages.current(), { text: 'tdrums set the tempo to 100 BPM' })
  link.grid = { ...link.grid, tempo: 300 }
  link.emit({ reason: 'tempo', app: 'tdrums' })
  t.like(messages.problems, [{ id: 'sync', kind: 'problem' }])
  link.grid = { ...link.grid, tempo: 120 }
  link.emit({ reason: 'tempo', app: 'tdrums' })
  t.deepEqual(messages.problems, [])
  follower.dispose()
})

test('with autoStart false, nothing happens until start', (t) => {
  const link = new FakeLink('follower', ['tdrums', 'tbass'], 96)
  const log: string[] = []
  const follower = new SyncFollower(link, {
    self: 'tbass',
    name: 'tBass',
    appTempo: () => 120,
    setTempo(tempo) {
      log.push(`tempo ${tempo}`)
    },
    autoStart: false,
  })
  t.deepEqual(log, [])
  t.is(link.listening, 0)
  // An app that joined before start isn't news: start takes the list as it is.
  link.apps = ['tdrums', 'tbass', 'tpiano']
  follower.start()
  t.deepEqual(log, ['tempo 96'])
  t.is(link.listening, 1)
  follower.start()
  t.is(link.listening, 1)
  follower.dispose()
  follower.start()
  t.is(link.listening, 0)
})

test('nextBar and nearestLine give the grid’s times', (t) => {
  const link = new FakeLink('leader', ['tbass'], 120)
  const { follower } = app(link)
  // A bar at 120 BPM in 4/4 is 2 s; now is 10 s.
  t.is(follower.nextBar(), 10)
  t.is(follower.nextBar(0.5), 12)
  t.is(follower.nearestLine(11.2), 12)
  // Bars of another length: the nearest beat.
  t.is(follower.nearestLine(11.2, 3), 11)
})

test('dispose stops following; close leaves the link too', (t) => {
  const link = new FakeLink('leader', ['tbass'])
  const { follower } = app(link)
  t.is(link.listening, 1)
  follower.dispose()
  t.is(link.listening, 0)
  t.false(link.closed)
  follower.close()
  t.true(link.closed)
})

test('followSync joins and follows, or says it plays on its own', async (t) => {
  const link = new FakeLink('leader', ['tbass'])
  const asked: unknown[] = []
  const options = {
    self: 'tbass',
    name: 'tBass',
    tempo: 120,
    appTempo: () => 120,
    setTempo() {
      // Nothing to change in this test.
    },
  }
  const joined = await followSync({
    ...options,
    beatsPerBar: 4,
    async join(joining) {
      asked.push(joining)
      return link
    },
  })
  t.deepEqual(asked, [{ app: 'tbass', tempo: 120, beatsPerBar: 4 }])
  t.is(joined.follower?.status(), 'sync: leading, no other apps yet')
  const alone = await followSync({
    ...options,
    async join() {
      throw new Error('no socket')
    },
  })
  t.is(alone.follower, undefined)
  t.is(
    alone.notice,
    "Couldn't reach the other apps to sync, so tBass plays on its own"
  )
  t.is(alone.notice, syncMessages.unreachable('tBass'))
})

test('unreachable words a subject that is not an app name', (t) => {
  t.is(
    syncMessages.unreachable({ subject: 'the demo band' }),
    "Couldn't reach the other apps to sync, so the demo band plays on its own"
  )
  t.is(
    syncMessages.unreachable({ subject: 'the demo drums', plural: true }),
    "Couldn't reach the other apps to sync, so the demo drums play on their own"
  )
  t.is(
    syncMessages.unreachable({ subject: 'tBass' }),
    syncMessages.unreachable('tBass')
  )
})
