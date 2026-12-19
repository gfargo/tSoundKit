import test from 'ava'
import type { HubState as FromLink } from '../fx-link.js'
import { fxPart, type HubState, type ThemeToken } from '../header.js'
import type { HeaderPart, HubState as FromInk, ShownMessage } from '../ink.js'
import type { BeatLink, SyncPort as LooperSyncPort } from '../looper.js'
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
