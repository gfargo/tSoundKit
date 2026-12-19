import fs from 'node:fs'
import test from 'ava'
import type { HubState as FromLink } from '../fx-link.js'
import { fxPart, type HubState, type ThemeToken } from '../header.js'
import type { HeaderPart, HubState as FromInk, ShownMessage } from '../ink.js'
import {
  LoopSync,
  type BeatLink,
  type LoopGrid,
  type SyncedLooper,
  type SyncPort as LooperSyncPort,
} from '../looper.js'
import type { SyncPort } from '../sync.js'

// The types the declarations use can be named from the modules apps
// import, so an app never has to reach into ./fx-protocol.
test('HubState and the types beside it can be named from where apps import', (t) => {
  const state: HubState = {
    type: 'state',
    strip: 'tsynth',
    look: 'Dub',
    delay: 0,
  }
  const linked: FromLink = state
  const drawn: FromInk = linked
  const part: HeaderPart | undefined = fxPart(drawn)
  const token: ThemeToken = 'link'
  const message: ShownMessage = { kind: 'notice', text: 'Saved' }
  t.is(part?.color, token)
  t.is(message.kind, 'notice')
})

test('one fake link is a SyncPort and a BeatLink, named from either module', (t) => {
  const port: SyncPort = {
    grid: { tempo: 120, beatsPerBar: 4, anchor: 0 },
    role: 'leader',
    apps: ['tsynth'],
    now: 1,
    setTempo() {
      // Not used here.
    },
    onChange: () => () => undefined,
    close() {
      // Not used here.
    },
  }
  const beat: BeatLink = port
  const same: LooperSyncPort = port
  t.is(beat.now, same.now)
})

test('a looper of an app’s own, not the Looper class, can be kept on the grid', (t) => {
  // A forked looper: only the members LoopSync uses, nothing of the class.
  class ForkedLooper {
    grid: LoopGrid | undefined
    onTempo: ((tempo: number) => void) | undefined
    tempo = 96
    followTempo(tempo: number): void {
      this.tempo = tempo
    }
  }

  const looper = new ForkedLooper()
  const typed: SyncedLooper = looper
  const sync = new LoopSync({
    link: {
      grid: { tempo: 120, beatsPerBar: 4, anchor: 0 },
      role: 'follower',
      apps: ['tpiano', 'tdrums'],
      setTempo() {
        // Not used here.
      },
      onChange: () => () => undefined,
      close() {
        // Not used here.
      },
    },
    clock: { heardAt: (frame) => frame, frameHeardAt: (time) => time },
    looper: typed,
  })
  t.is(looper.grid, sync)
  t.is(looper.tempo, 120)
  sync.dispose()
  t.is(looper.grid, undefined)
})

test('every module the exported declarations name the protocol from is exported', (t) => {
  const { exports } = JSON.parse(
    fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
  ) as { exports: Record<string, string> }
  t.is(exports['./fx-protocol'], './dist/fx-protocol.js')
  for (const entry of ['./header', './ink', './fx-link']) {
    const declarations = fs.readFileSync(
      new URL(
        `../../${exports[entry]!.replace(/\.js$/v, '.d.ts')}`,
        import.meta.url
      ),
      'utf8'
    )
    for (const { groups } of declarations.matchAll(
      /from '\.\/(?<module>fx-protocol)\.js'/gv
    )) {
      t.truthy(exports[`./${groups!['module']!}`], `${entry} names it`)
    }
  }
})
