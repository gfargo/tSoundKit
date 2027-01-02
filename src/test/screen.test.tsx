import { setTimeout as delay } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { FxSend } from '../fx-link.js'
import { fxPart, headerParts, soundPart } from '../header.js'
import { HeaderLine, MessageLine, useFxState, useMessages } from '../ink.js'
import { MessageBoard } from '../messages.js'

const plain = (text = '') => stripVTControlCharacters(text)

/**
Waits until `done`, as frames and effects land when the machine gets to
them, or gives up after two seconds.
*/
const until = async (done: () => boolean): Promise<void> => {
  const stop = Date.now() + 2000
  while (!done() && Date.now() < stop) {
    // eslint-disable-next-line no-await-in-loop
    await delay(5)
  }
}

test('HeaderLine shows the parts that fit, each whole', (t) => {
  const parts = headerParts([
    { text: 'tBass', bold: true, color: 'magentaBright' },
    { text: '■ stopped' },
    { text: '120 BPM', strong: '120' },
    { text: 'kit 808', drop: 5 },
    soundPart({ off: true }),
  ])
  const wide = render(<HeaderLine parts={parts} width={80} />)
  t.is(
    plain(wide.lastFrame()),
    'tBass  ■ stopped  120 BPM  kit 808  sound: off'
  )
  wide.unmount()
  const narrow = render(<HeaderLine parts={parts} width={40} />)
  t.is(plain(narrow.lastFrame()), 'tBass  ■ stopped  120 BPM  sound: off')
  narrow.unmount()
})

test('MessageLine leaves out the folders when a path makes it too long', (t) => {
  const text = "/Users/ada/.config/tpiano/settings.json isn't valid JSON"
  const line = (width: number) =>
    render(
      <MessageLine message={{ kind: 'problem', text }} width={width} />
    ).lastFrame()!
  t.true(line(80).includes(text))
  t.true(line(40).includes("! settings.json isn't valid JSON"))
  t.false(line(40).includes('Users'))
})

test('MessageLine marks problems, and uses the short wording when narrow', (t) => {
  const problem = render(
    <MessageLine
      message={{
        kind: 'problem',
        text: 'No sound player: install SoX, or run with --output none',
        short: 'No sound player',
      }}
      width={30}
    />
  )
  t.is(plain(problem.lastFrame()), '! No sound player')
  problem.unmount()
  const notice = render(
    <MessageLine message={{ kind: 'notice', text: 'Saved' }} width={30} />
  )
  t.is(plain(notice.lastFrame()), 'Saved')
  notice.unmount()
})

function Messages({ board }: { readonly board: MessageBoard }) {
  return <MessageLine message={useMessages(board)} width={40} />
}

test('useMessages follows the board and fades the notice', async (t) => {
  // The board's clock is the test's, so a slow machine can't fade the
  // notice before it is seen; the hook's timer still runs on the real one.
  let now = 0
  const board = new MessageBoard({ noticeMs: 50, now: () => now })
  const app = render(<Messages board={board} />)
  t.teardown(() => {
    app.unmount()
  })
  t.is(plain(app.lastFrame()).trim(), '')
  board.notice('Saved')
  await until(() => plain(app.lastFrame()) === 'Saved')
  t.is(plain(app.lastFrame()), 'Saved')
  now = 50
  await until(() => plain(app.lastFrame()).trim() === '')
  t.is(plain(app.lastFrame()).trim(), '', 'faded')
  board.problem('Disk full')
  await until(() => plain(app.lastFrame()) === '! Disk full')
  t.is(plain(app.lastFrame()), '! Disk full')
})

function Link({ send }: { readonly send: Parameters<typeof useFxState>[0] }) {
  return (
    <HeaderLine
      parts={headerParts([{ text: 'tSynth' }, fxPart(useFxState(send))])}
      width={40}
    />
  )
}

test('useFxState shows "→ tFx" while linked', async (t) => {
  const send = new FxSend(
    { frame: 0, render: (frames) => new Float32Array(frames) },
    {
      app: 'tsynth',
      sampleRate: 44_100,
      channels: 1,
      sink: {
        linked: false,
        send: () => false,
        close() {
          // Nothing to close.
        },
      },
    }
  )
  const app = render(<Link send={send} />)
  t.teardown(() => {
    app.unmount()
  })
  t.is(plain(app.lastFrame()), 'tSynth')
  // The hook listens once its effects have run.
  await delay(20)
  send.setState({ type: 'state', strip: 'tsynth', look: 'Hall', delay: 0 })
  await until(() => plain(app.lastFrame()) !== 'tSynth')
  t.is(plain(app.lastFrame()), 'tSynth  → tFx Hall')
  send.setState(undefined)
  await until(() => plain(app.lastFrame()) === 'tSynth')
  t.is(plain(app.lastFrame()), 'tSynth')
})
