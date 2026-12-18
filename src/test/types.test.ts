import test from 'ava'
import type { HubState as FromLink } from '../fx-link.js'
import { fxPart, type HubState, type ThemeToken } from '../header.js'
import type { HeaderPart, HubState as FromInk, ShownMessage } from '../ink.js'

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
