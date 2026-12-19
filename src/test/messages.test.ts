import test from 'ava'
import { MessageBoard, messageText, NOTICE_MS } from '../messages.js'

const board = () => {
  let now = 1000
  const messages = new MessageBoard({
    now: () => now,
  })
  return {
    messages,
    wait(ms: number) {
      now += ms
    },
  }
}

test('a notice shows for a few seconds, then fades', (t) => {
  const { messages, wait } = board()
  messages.notice('Saved kick-2.wav')
  t.like(messages.current(), { kind: 'notice', text: 'Saved kick-2.wav' })
  t.is(messages.nextChange(), NOTICE_MS)
  wait(NOTICE_MS - 1)
  t.truthy(messages.current())
  wait(1)
  t.is(messages.current(), undefined)
})

test('a once notice shows only the first time', (t) => {
  const { messages } = board()
  t.true(messages.notice('Key releases are estimated', { once: 'releases' }))
  messages.clearNotice()
  t.false(messages.notice('Key releases are estimated', { once: 'releases' }))
  t.is(messages.current(), undefined)
})

test('a problem stays until Esc or until it clears, ahead of older notices', (t) => {
  const { messages, wait } = board()
  messages.notice('Saved')
  messages.problem('No sound player: install SoX', {
    id: 'player',
    short: 'No sound player',
  })
  t.like(messages.current(), { kind: 'problem', id: 'player' })
  wait(60_000)
  t.like(messages.current(), { kind: 'problem' }, 'problems never fade')
  t.true(messages.dismiss())
  t.is(messages.current(), undefined)
  t.false(messages.dismiss(), 'nothing left for Esc to hide')
  t.deepEqual(messages.recall(), ['! No sound player: install SoX'])
  messages.resolve('player')
  t.deepEqual(messages.recall(), [])
})

test('a newer notice shows over a standing problem, then the problem comes back', (t) => {
  const { messages, wait } = board()
  messages.problem('No sound player: install SoX', { id: 'player' })
  messages.notice('Press \\ again to clear')
  t.like(messages.current(), {
    kind: 'notice',
    text: 'Press \\ again to clear',
  })
  t.is(messages.nextChange(), NOTICE_MS)
  wait(NOTICE_MS)
  t.like(messages.current(), { kind: 'problem', id: 'player' })
  t.is(messages.nextChange(), undefined, 'nothing more is due')
  // The problem given again after the notice shows over it.
  messages.notice('Saved')
  messages.problem('Disk full', { id: 'save' })
  t.like(messages.current(), { kind: 'problem', id: 'save' })
})

test('Esc hides the problems but not a notice just given', (t) => {
  const { messages } = board()
  messages.problem('No sound player: install SoX', { id: 'player' })
  messages.notice('Press \\ again to clear')
  t.true(messages.dismiss(), 'it hid the problem')
  t.like(messages.current(), { kind: 'notice' }, 'the notice is still there')
  t.true(messages.dismiss(), 'a second Esc hides the notice')
  t.is(messages.current(), undefined)
  t.false(messages.dismiss())
})

test('a lasting notice stays until it is replaced or cleared', (t) => {
  const { messages, wait } = board()
  messages.notice('Exporting…', { lasting: true })
  t.is(messages.nextChange(), undefined)
  wait(60_000)
  t.like(messages.current(), { kind: 'notice', text: 'Exporting…' })
  t.false(messages.dismiss(), 'Esc leaves work under way on the line')
  t.like(messages.current(), { text: 'Exporting…' })

  // A problem while it works shows over it; once hidden, the work shows.
  messages.problem('Disk is slow', { id: 'disk' })
  t.like(messages.current(), { kind: 'problem' })
  t.true(messages.dismiss())
  t.like(messages.current(), { text: 'Exporting…' })

  messages.notice('Exported song.mid')
  t.like(messages.current(), { text: 'Exported song.mid' })
  wait(NOTICE_MS)
  t.is(messages.current(), undefined, 'the notice that replaced it fades')

  messages.notice('Exporting…', { lasting: true })
  messages.clearNotice()
  t.is(messages.current(), undefined)
})

test('a faded notice is due no change', (t) => {
  const { messages, wait } = board()
  messages.notice('Saved')
  wait(NOTICE_MS + 10)
  t.is(messages.nextChange(), undefined)
})

test('Esc also hides a notice, and says so', (t) => {
  const { messages } = board()
  messages.notice('Saved')
  t.true(messages.dismiss())
  t.is(messages.current(), undefined)
})

test('the same problem again changes nothing; after Esc it shows again', (t) => {
  const { messages } = board()
  let changes = 0
  messages.subscribe(() => {
    changes++
  })
  messages.problem('Disk full', { id: 'save' })
  messages.problem('Disk full', { id: 'save' })
  t.is(changes, 1)
  messages.dismiss()
  messages.problem('Disk full', { id: 'save' })
  t.like(messages.current(), { text: 'Disk full' })
  messages.problem('Disk is read-only', { id: 'save' })
  t.is(messages.problems.length, 1, 'one per id')
  t.is(messages.problems[0]!.text, 'Disk is read-only')
})

test('messageText marks problems with "!"', (t) => {
  t.is(messageText({ kind: 'problem', text: 'No sound' }), '! No sound')
  t.is(messageText({ kind: 'notice', text: 'Saved' }), 'Saved')
  t.is(
    messageText(
      { kind: 'problem', text: 'No sound player', short: 'No sound' },
      true
    ),
    '! No sound'
  )
})

test('a notice that waits shows once the one showing has faded', (t) => {
  const { messages, wait } = board()
  t.true(messages.notice('tpiano joined in time', { wait: true }))
  t.like(messages.current(), { text: 'tpiano joined in time' })
  messages.notice('Press \\ again to clear')
  t.true(messages.notice('tbass joined in time', { wait: true }))
  t.true(messages.notice('tdrums left', { wait: true, short: 'tdrums left' }))
  // The same news twice waits once.
  t.false(messages.notice('tbass joined in time', { wait: true }))
  t.is(messages.waitingNotices, 2)
  t.like(messages.current(), { text: 'Press \\ again to clear' })
  wait(NOTICE_MS)
  t.like(messages.current(), { text: 'tbass joined in time' })
  // Its own few seconds, from when it took the line.
  t.is(messages.nextChange(), NOTICE_MS)
  wait(NOTICE_MS - 1)
  t.like(messages.current(), { text: 'tbass joined in time' })
  wait(1)
  t.like(messages.current(), { text: 'tdrums left', short: 'tdrums left' })
  wait(NOTICE_MS)
  t.is(messages.current(), undefined)
  t.is(messages.waitingNotices, 0)
})

test('a notice that waits takes the line when the one showing is read or cleared', (t) => {
  const { messages } = board()
  messages.notice('Saved')
  messages.notice('tpiano left', { wait: true })
  // Esc: the player has read it.
  t.true(messages.dismiss())
  t.like(messages.current(), { text: 'tpiano left' })
  messages.notice('Exporting…', { lasting: true })
  messages.notice('tbass left', { wait: true })
  t.like(messages.current(), { text: 'Exporting…' })
  messages.clearNotice()
  t.like(messages.current(), { text: 'tbass left' })
})

test('a problem never holds back a notice that waits', (t) => {
  const { messages } = board()
  messages.problem('No sound player: install SoX', { id: 'player' })
  messages.notice('tpiano joined in time', { wait: true })
  t.like(messages.current(), { kind: 'notice', text: 'tpiano joined in time' })
})
