import { setTimeout as delay } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import test from 'ava'
import { Text, useInput } from 'ink'
import { render } from 'ink-testing-library'
import React, { useState } from 'react'
import {
  appHelp,
  helpNotes,
  syncNote,
  useHelp,
  type AppHelpOptions,
} from '../app-help.js'
import {
  HelpScreen,
  helpFooterText,
  KEY_RELEASE_TEXT,
  layoutHelp,
  type HelpSection,
} from '../ink.js'
import { keyMap } from '../keymap.js'

const plain = (text = '') => stripVTControlCharacters(text)

const DOWN = '\u{1B}[B'
const UP = '\u{1B}[A'

const SECTIONS: HelpSection[] = [
  [
    'Play',
    [
      ['Z–M', 'play notes'],
      ['Space', 'play / stop'],
      ['Enter', 'record'],
      ['- =', 'tempo'],
      ['0', 'tap the tempo'],
      ['5', 'click on / off'],
    ],
  ],
  [
    'Screens',
    [
      ['Tab', 'next screen'],
      ['?', 'show or hide the help'],
      ['Esc', 'silence, or close help'],
      ['Ctrl+Z', 'suspend'],
      ['Ctrl+C', 'quit'],
    ],
  ],
]

test('the notes go problems first, then the app’s, then sync', (t) => {
  t.deepEqual(
    helpNotes({
      problems: ['No sound player'],
      notes: ['Hold a knob key to sweep it.'],
      sync: syncNote('sync: leading'),
    }),
    [
      'No sound player',
      'Hold a knob key to sweep it.',
      'sync: leading; tempo changes reach every app',
    ]
  )
  t.deepEqual(helpNotes({}), [])
})

test('appHelp counts the pages HelpScreen draws, from the same layout', (t) => {
  const options: AppHelpOptions = {
    sections: SECTIONS,
    width: 30,
    height: 8,
    problems: ['A problem from start-up'],
    keyRelease: 'estimated',
  }
  const help = appHelp(options)
  const direct = layoutHelp(SECTIONS, {
    width: 30,
    height: 8,
    notes: ['A problem from start-up', KEY_RELEASE_TEXT.estimated],
  })
  t.is(help.pages, direct.pages.length)
  t.true(help.pages > 1)
  t.deepEqual(help.notes, ['A problem from start-up'])
  const last = help.screen(99)
  t.is(last.page, help.pages - 1, 'a page past the end shows the last')
  t.false(last.isActive, 'the app turns the pages')
  t.is(last.keyRelease, 'estimated')
  t.is(help.footer(80), helpFooterText(help.pages, 80))
})

test('the footer names the keys the app has moved help to', (t) => {
  const keys = keyMap({
    help: { keys: [{ char: 'h' }], label: 'Help' },
  })
  const help = appHelp({ sections: SECTIONS, width: 80, height: 30, keys })
  t.is(help.pages, 1)
  t.is(help.footer(80), 'H or Esc closes help')
})

for (const [columns, rows] of [
  [80, 24],
  [44, 12],
  [30, 8],
] as const) {
  test(`HelpScreen from appHelp at ${columns}x${rows}: every key on some page, nothing past the window`, (t) => {
    const help = appHelp({
      sections: SECTIONS,
      width: columns,
      height: rows,
      problems: ['! No sound player: install SoX'],
      sync: syncNote('sync: following tDrums'),
      keyRelease: 'native',
    })
    const seen: string[] = []
    for (let page = 0; page < help.pages; page++) {
      const app = render(<HelpScreen {...help.screen(page)} />)
      const frame = plain(app.lastFrame())
      app.unmount()
      const lines = frame.split('\n')
      t.true(lines.length <= rows, `page ${page + 1} fits ${rows} rows`)
      for (const line of lines) {
        t.true(line.length <= columns, line)
      }

      seen.push(frame)
      t.true(
        help.pages === 1 || frame.includes(`${page + 1}/${help.pages}`),
        'the page line'
      )
    }

    const all = seen.join('\n')
    for (const label of ['play notes', 'quit', 'suspend', 'record']) {
      t.true(all.includes(label), `${label} shows`)
    }

    t.true(all.includes('No sound player'))
    t.true(all.replaceAll('\n', ' ').includes('following tDrums'))
  })
}

/**
An app that keeps its help in React, as tBass and tSynth do.
*/
function App({
  width,
  height,
  onBehind,
}: {
  readonly width: number
  readonly height: number
  readonly onBehind: (input: string) => void
}) {
  const [open, setOpen] = useState(true)
  const help = useHelp({ open, sections: SECTIONS, width, height })
  useInput((input, key) => {
    if (help.onKey(key)) {
      return
    }

    if (input === '?') {
      setOpen((shown) => !shown)
      return
    }

    onBehind(input)
  })
  return open ? (
    <>
      <HelpScreen {...help.props} />
      <Text>{help.footer(width)}</Text>
    </>
  ) : (
    <Text>main screen</Text>
  )
}

test('useHelp turns the pages, keeps the page keys from the app, and opens on the first page', async (t) => {
  const behind: string[] = []
  const app = render(
    <App
      width={30}
      height={8}
      onBehind={(input) => {
        behind.push(input)
      }}
    />
  )
  const frame = () => plain(app.lastFrame())
  const { pages } = appHelp({ sections: SECTIONS, width: 30, height: 8 })
  t.true(pages > 1)
  t.true(frame().includes(`1/${pages}`))
  t.true(frame().includes('↑↓ turn pages'))
  app.stdin.write(DOWN)
  await delay(20)
  t.true(frame().includes(`2/${pages}`))
  app.stdin.write(UP)
  await delay(20)
  t.true(frame().includes(`1/${pages}`))
  app.stdin.write(UP)
  await delay(20)
  t.true(frame().includes(`1/${pages}`), 'stops at the first page')
  t.deepEqual(behind, [], 'no page key reached the app')
  app.stdin.write(DOWN)
  await delay(20)
  app.stdin.write('?')
  await delay(20)
  t.is(frame(), 'main screen')
  app.stdin.write(DOWN)
  await delay(20)
  t.deepEqual(behind, [''], 'closed, ↓ goes to the app')
  app.stdin.write('?')
  await delay(20)
  t.true(frame().includes(`1/${pages}`), 'opens again on the first page')
  app.unmount()
})

test('useHelp with one page leaves ↑ and ↓ to the app', async (t) => {
  const behind: string[] = []
  const app = render(
    <App
      width={80}
      height={24}
      onBehind={(input) => {
        behind.push(input)
      }}
    />
  )
  t.false(plain(app.lastFrame()).includes('1/'))
  t.true(plain(app.lastFrame()).includes('? or Esc closes help'))
  app.stdin.write(DOWN)
  await delay(20)
  t.deepEqual(behind, [''])
  app.unmount()
})
