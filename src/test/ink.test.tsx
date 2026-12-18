import { setTimeout as delay } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import test from 'ava'
import type { Key } from 'ink'
import { render } from 'ink-testing-library'
import React from 'react'
import {
  HelpScreen,
  HELP_FOOTER,
  helpFooterText,
  helpOwnsKey,
  helpPageStep,
  helpPageText,
  KEY_RELEASE_TEXT,
  layoutHelp,
  turnHelpPage,
  wrapText,
  type HelpSection,
} from '../ink.js'
import { helpRows, keyMap } from '../keymap.js'
import { normalizeKey } from '../keys.js'

// Groups like tBand's, which lost keys at 60x20 before.
const SECTIONS: HelpSection[] = [
  [
    'Play',
    [
      ['Z–M A–J Q–U', 'play (Shift: accent)'],
      ['1–4  Tab', 'pick a track (⇧Tab back)'],
      [', .  [ ]', 'kit, octave down / up'],
      ['← →', 'tone (⇧ bigger steps)'],
      ['↑ ↓', 'echo, reverb (⇧ bigger)'],
      ['6  7', 'mute / solo'],
      ['/', 'next scene, at a bar line'],
    ],
  ],
  { title: 'Loop', rows: helpRows(keyMap()).slice(0, 8) },
  [
    'Screens',
    [
      ['o', 'Sound: shape the sound'],
      ['k', 'Song: name, open, export'],
      ['i', 'Convert: audio, MIDI'],
      [';', 'Layers: mute, delete'],
      ["'", 'Scenes: add, copy, switch'],
      ['p  { }  l', 'Sound: pad, section, reset'],
      ['Ctrl+C', 'Quit (it saves as you go)'],
    ],
  ],
  [
    'Drum pads',
    [
      ['Z X A Q', 'kick, snare, clap, rim'],
      ['C V', 'hat, open hat'],
    ],
  ],
]

const SIZES = [
  [100, 30],
  [80, 24],
  [60, 20],
  [44, 12],
] as const

const plain = (text: string) => stripVTControlCharacters(text)
const width = (line: string) => [...plain(line)].length

const DOWN = '\u{1B}[B'
const UP = '\u{1B}[A'

const key = (changes: Partial<Key> = {}): Key => ({
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
  ...changes,
})

/**
Every page of the help as the player sees it, turned with ↓.
*/
const pagesOf = async (
  columns: number,
  rows: number,
  notes: string[] = []
): Promise<string[]> => {
  const app = render(
    <HelpScreen
      sections={SECTIONS}
      width={columns}
      height={rows}
      notes={notes}
      keyRelease="estimated"
    />
  )
  const count = layoutHelp(SECTIONS, {
    width: columns,
    height: rows,
    notes: [...notes, KEY_RELEASE_TEXT.estimated],
  }).pages.length
  const frames = [plain(app.lastFrame() ?? '')]
  for (let page = 1; page < count; page++) {
    app.stdin.write(DOWN)
    // eslint-disable-next-line no-await-in-loop
    await delay(20)
    frames.push(plain(app.lastFrame() ?? ''))
  }

  app.unmount()
  return frames
}

test('wrapText breaks at spaces, and splits a word too long for a line', (t) => {
  t.deepEqual(wrapText('take back the last note', 10), [
    'take back',
    'the last',
    'note',
  ])
  t.deepEqual(wrapText('abcdefghij', 4), ['abcd', 'efgh', 'ij'])
  t.deepEqual(wrapText('play notes louder', 10, 5), ['play', 'notes', 'louder'])
  t.deepEqual(wrapText('', 10), [''])
})

for (const [columns, rows] of SIZES) {
  test(`every key shows on some page at ${columns}x${rows}, in the window`, async (t) => {
    const frames = await pagesOf(columns, rows, [
      'Synced: play starts on the next bar.',
    ])
    const seen = frames.join('\n')
    for (const section of SECTIONS) {
      const [title, entries] =
        'title' in section ? [section.title, section.rows] : section
      t.true(seen.includes(title), `the ${title} title`)
      for (const entry of entries) {
        const keys = 'label' in entry ? entry.keys : entry[0]
        // Keys too long for their column wrap at spaces.
        for (const part of keys.split(' ')) {
          t.true(seen.includes(part), `${part} at ${columns}x${rows}`)
        }
      }
    }

    for (const frame of frames) {
      const lines = frame.split('\n')
      t.true(lines.length <= rows, `${lines.length} lines in ${rows}`)
      for (const line of lines) {
        t.true(width(line) <= columns, line)
      }
    }

    t.true(seen.includes('Synced: play starts'))
  })
}

test('the columns keep a gutter between them', (t) => {
  const layout = layoutHelp(SECTIONS, { width: 100, height: 24 })
  t.true(layout.columns > 1)
  t.true(layout.columns * layout.columnWidth + (layout.columns - 1) * 2 <= 100)
  for (const column of layout.pages.flat()) {
    for (const line of column) {
      const text =
        line.kind === 'key' || (line.kind === 'more' && line.keys !== undefined)
          ? `${line.keys}  ${line.label}`
          : line.kind === 'more'
            ? `${' '.repeat(layout.keyWidth + 2)}${line.label}`
            : line.kind === 'title'
              ? line.text
              : ''
      t.true(width(text.trimEnd()) <= layout.columnWidth, `too wide: ${text}`)
    }
  }
})

test('a long label wraps under its own label, not under the keys', (t) => {
  const layout = layoutHelp(
    [['Loop', [['Tab', 'play / stop (stopping the first take keeps it)']]]],
    { width: 30, height: 10 }
  )
  t.deepEqual(layout.pages, [
    [
      [
        { kind: 'title', text: 'Loop' },
        { kind: 'key', keys: 'Tab', label: 'play / stop (stopping the' },
        { kind: 'more', label: 'first take keeps it)' },
      ],
    ],
  ])
})

test('a group too long for a column goes on under its title', (t) => {
  const rows: Array<[string, string]> = Array.from(
    { length: 8 },
    (_, index) => [String(index + 1), `key ${index + 1}`]
  )
  const layout = layoutHelp([['Pattern', rows]], { width: 30, height: 6 })
  const titles = layout.pages
    .flat()
    .flat()
    .filter((line) => line.kind === 'title')
    .map((line) => (line.kind === 'title' ? line.text : ''))
  t.deepEqual(titles, ['Pattern', 'Pattern (cont.)'])
})

test('a group that fits a fresh column starts there instead of splitting', (t) => {
  const layout = layoutHelp(
    [
      [
        'One',
        [
          ['1', 'one'],
          ['2', 'two'],
        ],
      ],
      [
        'Two',
        [
          ['3', 'three'],
          ['4', 'four'],
          ['5', 'five'],
        ],
      ],
    ],
    { width: 60, height: 5 }
  )
  t.is(layout.columns, 2)
  t.deepEqual(
    layout.pages[0]!.map((column) => column[0]),
    [
      { kind: 'title', text: 'One' },
      { kind: 'title', text: 'Two' },
    ]
  )
})

test('one page needs no page line', (t) => {
  const app = render(<HelpScreen sections={SECTIONS} width={100} height={30} />)
  t.notRegex(plain(app.lastFrame() ?? ''), /^\d+\/\d+$/mv)
  app.unmount()
})

test('↓ and ↑ turn the pages, and stop at the ends', async (t) => {
  const app = render(<HelpScreen sections={SECTIONS} width={44} height={12} />)
  const frame = () => plain(app.lastFrame() ?? '')
  t.regex(frame(), /^1\/\d$/mv)
  t.true(frame().startsWith('Play'))
  app.stdin.write(UP)
  await delay(20)
  t.regex(frame(), /^1\/\d$/mv)
  app.stdin.write(DOWN)
  await delay(20)
  t.regex(frame(), /^2\/\d$/mv)
  for (let press = 0; press < 10; press++) {
    app.stdin.write(DOWN)
    // eslint-disable-next-line no-await-in-loop
    await delay(5)
  }

  await delay(20)
  t.regex(frame(), /^(?<page>\d)\/\k<page>$/mv)
  app.unmount()
})

test('an app can turn the pages itself', async (t) => {
  const app = render(
    <HelpScreen sections={SECTIONS} width={44} height={12} page={1} />
  )
  t.regex(plain(app.lastFrame() ?? ''), /^2\/\d$/mv)
  app.stdin.write(DOWN)
  await delay(20)
  t.regex(plain(app.lastFrame() ?? ''), /^2\/\d$/mv, 'the help leaves ↓ alone')
  app.rerender(
    <HelpScreen sections={SECTIONS} width={44} height={12} page={99} />
  )
  t.regex(
    plain(app.lastFrame() ?? ''),
    /^(?<page>\d)\/\k<page>$/mv,
    'past the end shows the last'
  )
  app.unmount()
})

test('helpPageStep, helpOwnsKey, turnHelpPage and helpPageText', (t) => {
  t.is(helpPageStep(key({ downArrow: true })), 1)
  t.is(helpPageStep(key({ pageDown: true })), 1)
  t.is(helpPageStep(key({ upArrow: true })), -1)
  t.is(helpPageStep(key({ pageUp: true })), -1)
  t.is(helpPageStep(key({ leftArrow: true })), 0)
  t.is(helpPageStep(key({ downArrow: true, eventType: 'release' })), 0)
  t.is(helpPageStep(key({ downArrow: true, ctrl: true })), 0)
  t.true(helpOwnsKey(key({ downArrow: true }), 3))
  t.true(helpOwnsKey(key({ upArrow: true, eventType: 'release' }), 3))
  t.true(helpOwnsKey(key({ pageUp: true }), 2))
  t.false(helpOwnsKey(key({ downArrow: true }), 1), 'one page: ↓ is the app’s')
  t.false(helpOwnsKey(key({ leftArrow: true }), 3))
  t.is(turnHelpPage(0, -1, 3), 0)
  t.is(turnHelpPage(1, 1, 3), 2)
  t.is(turnHelpPage(2, 1, 3), 2)
  t.is(turnHelpPage(5, -1, 3), 1, 'from past the end after the window grew')
  t.is(helpPageText(0, 1), '')
  t.is(helpPageText(0, 3), '1/3')
  t.is(helpPageText(2, 3), '3/3')
})

test('one help footer, naming the page keys only with more than one page', (t) => {
  t.is(helpFooterText(1), '? or Esc closes help')
  t.is(helpFooterText(3), '↑↓ PgUp PgDn turn pages  ? or Esc closes help')
  t.is(helpFooterText(2), HELP_FOOTER)
  t.is(helpFooterText(2, 45), HELP_FOOTER)
  t.is(helpFooterText(2, 44), '↑↓ turn pages  ? or Esc closes help')
  t.is(helpFooterText(1, 20), '? or Esc closes help')
  // Apps' tests that look for the old wording inside the footer still
  // find it.
  t.true(HELP_FOOTER.includes('PgUp PgDn turn pages  ? or Esc closes help'))
})

test('helpPageStep and helpOwnsKey take a normalized press too', (t) => {
  const press = (input: string, changes: Partial<Key> = {}) =>
    normalizeKey(input, key(changes), { pageKeys: true })
  t.is(
    normalizeKey('', key({ pageUp: true })).name,
    undefined,
    'without pageKeys, as before'
  )
  t.is(press('', { pageUp: true }).name, 'pageUp')
  t.is(press('', { pageDown: true }).name, 'pageDown')
  t.is(helpPageStep(press('', { pageDown: true })), 1)
  t.is(helpPageStep(press('', { pageUp: true })), -1)
  t.is(helpPageStep(press('', { downArrow: true })), 1)
  t.is(helpPageStep(press('', { upArrow: true })), -1)
  t.is(helpPageStep(press('', { leftArrow: true })), 0)
  t.is(helpPageStep(press('j')), 0)
  t.is(helpPageStep(press('', { downArrow: true, eventType: 'release' })), 0)
  t.is(helpPageStep(press('', { pageDown: true, ctrl: true })), 0)
  t.true(helpOwnsKey(press('', { pageDown: true }), 2))
  t.true(helpOwnsKey(press('', { upArrow: true, eventType: 'release' }), 2))
  t.false(helpOwnsKey(press('', { pageDown: true }), 1))
  t.false(helpOwnsKey(press('', { rightArrow: true }), 2))
  t.false(helpOwnsKey(press('j'), 2))
})

test('no page holds only the last key or two of a group', (t) => {
  const label = 'does something worth a long label'
  const rows = (count: number, letter: string) =>
    Array.from({ length: count }, (_, index): [string, string] => [
      `${letter}${index + 1}`,
      label,
    ])
  const sections: HelpSection[] = [
    ['Play', rows(5, 'p')],
    ['Loop', rows(4, 'l')],
  ]
  // One column of five lines a page. Laid out plainly, the fifth Play key
  // would sit alone on page 2, and Loop would start on page 3.
  const { columns, pages } = layoutHelp(sections, { width: 40, height: 6 })
  t.is(columns, 1)
  t.is(pages.length, 3)
  for (const page of pages) {
    const lines = page.flat()
    const keyLines = lines.filter(({ kind }) => kind === 'key')
    const starts = lines.some(
      (line) => line.kind === 'title' && !line.text.endsWith('(cont.)')
    )
    t.true(starts || keyLines.length > 2)
  }

  // Every key is still there, once.
  const shown = pages
    .flat()
    .flat()
    .filter((line) => line.kind === 'key')
    .map((line) => line.keys.trim())
  t.deepEqual(
    shown,
    [...rows(5, 'p'), ...rows(4, 'l')].map(([keys]) => keys)
  )
})

test('a help with no nearly empty page is laid out as before', (t) => {
  // From 0.7.0, at 44x12: each group on a page of its own. Now that the
  // key column is never narrower than "Shift+Backspace,", Loop takes a line
  // more there, and its last key goes on over the page.
  const titles = (columns: number, rows: number) =>
    layoutHelp(SECTIONS, { width: columns, height: rows }).pages.map((page) =>
      page
        .flat()
        .filter((line) => line.kind === 'title')
        .map((line) => line.text)
    )
  t.deepEqual(titles(44, 12), [
    ['Play'],
    ['Loop'],
    ['Loop (cont.)', 'Screens'],
    ['Drum pads'],
  ])
  t.deepEqual(titles(44, 13), [['Play'], ['Loop'], ['Screens', 'Drum pads']])
})

test('one key-release line for every app', (t) => {
  for (const mode of ['unknown', 'native', 'estimated'] as const) {
    const app = render(
      <HelpScreen
        sections={SECTIONS}
        width={100}
        height={30}
        keyRelease={mode}
      />
    )
    t.true(plain(app.lastFrame() ?? '').includes(KEY_RELEASE_TEXT[mode]))
    app.unmount()
  }
})

test('notes wrap, and are never cut, even when the page is short', (t) => {
  const note =
    'Synced: play starts on the next bar, and tempo changes reach every app.'
  const wrapped = [
    'Synced: play starts on the next bar, and',
    'tempo changes reach every app.',
  ]
  t.deepEqual(
    layoutHelp(SECTIONS, { width: 44, height: 12, notes: [note] }).notes,
    wrapped
  )
  t.deepEqual(
    layoutHelp(SECTIONS, { width: 44, height: 5, notes: [note] }).notes,
    wrapped
  )
  // Too short for the note under the keys: it gets a page, still whole.
  const short = layoutHelp(SECTIONS, { width: 44, height: 3, notes: [note] })
  t.deepEqual(short.notes, wrapped)
  t.deepEqual(short.pageNotes?.at(-1), wrapped)
  t.deepEqual(short.pages.at(-1), [[]])
  t.deepEqual(
    layoutHelp(SECTIONS, {
      width: 44,
      height: 11,
      notes: [note, KEY_RELEASE_TEXT.estimated],
    }).notes,
    [
      ...wrapped,
      'Key releases: estimated in this terminal, so',
      'a held key may sound twice',
    ]
  )
})

test('notes show on the last page only, with room made for them', async (t) => {
  for (const [columns, rows] of SIZES) {
    const notes = ['Synced: play starts on the next bar.']
    const layout = layoutHelp(SECTIONS, {
      width: columns,
      height: rows,
      notes: [...notes, KEY_RELEASE_TEXT.estimated],
    })
    const last = layout.pages.at(-1)!
    const tallest = Math.max(...last.map((column) => column.length))
    const pageLine = layout.pages.length > 1 ? 1 : 0
    t.true(
      tallest + layout.notes.length + pageLine <= rows,
      `${columns}x${rows}`
    )
    // eslint-disable-next-line no-await-in-loop
    const frames = await pagesOf(columns, rows, notes)
    for (const [index, frame] of frames.entries()) {
      t.is(
        frame.includes('Synced: play starts'),
        index === frames.length - 1,
        `page ${index + 1} of ${frames.length} at ${columns}x${rows}`
      )
    }
  }
})

test('notes that need a page of their own get one', (t) => {
  const rows: Array<[string, string]> = Array.from(
    { length: 4 },
    (_, index) => [String(index + 1), `key ${index + 1}`]
  )
  // Too narrow for two columns.
  const layout = layoutHelp([['Keys', rows]], {
    width: 12,
    height: 6,
    notes: ['one', 'two', 'three'],
  })
  t.is(layout.pages.length, 2)
  t.deepEqual(layout.pages[1], [[]])
  t.deepEqual(layout.notes, ['one', 'two', 'three'])
})

test('a note that does not fit moves to another page instead of being cut', async (t) => {
  const rows: Array<[string, string]> = Array.from(
    { length: 4 },
    (_, index) => [String(index + 1), `key ${index + 1}`]
  )
  const notes = [
    'Synced: play starts on the next bar.',
    '! No sound player: install SoX, or pick one with --output.',
    KEY_RELEASE_TEXT.estimated,
  ]
  const sections: HelpSection[] = [['Keys', rows]]
  const layout = layoutHelp(sections, { width: 30, height: 5, notes })
  const pageNotes = layout.pageNotes!
  t.is(pageNotes.length, layout.pages.length)
  t.deepEqual(pageNotes.flat(), layout.notes)
  t.deepEqual(
    layout.notes,
    notes.flatMap((note) => wrapText(note, 30)),
    'every note whole'
  )
  for (const [index, lines] of pageNotes.entries()) {
    const keyRows = Math.max(
      0,
      ...layout.pages[index]!.map((column) => column.length)
    )
    t.true(keyRows + lines.length + 1 <= 5, `page ${index + 1} fits`)
  }

  // Each note sits on one page, whole: none starts on one page and ends on
  // the next, as none is taller than a page.
  for (const note of notes) {
    const lines = wrapText(note, 30)
    t.true(
      pageNotes.some((page) => lines.every((line) => page.includes(line))),
      note
    )
  }

  const app = render(
    <HelpScreen sections={sections} width={30} height={5} notes={notes} />
  )
  const frames = [plain(app.lastFrame() ?? '')]
  for (let page = 1; page < layout.pages.length; page++) {
    app.stdin.write(DOWN)
    // eslint-disable-next-line no-await-in-loop
    await delay(20)
    frames.push(plain(app.lastFrame() ?? ''))
  }

  app.unmount()
  const all = frames.join('\n')
  t.false(all.includes('…'), 'nothing cut')
  for (const line of layout.notes) {
    t.true(all.includes(line), line)
  }
})

test('long keys wrap in their column, or span it, and every label lines up', (t) => {
  const layout = layoutHelp(
    [
      [
        'Keys',
        [
          ["A S D F G H J K L ; '", 'play notes'],
          ['Delete, Shift+Backspace, Alt+Backspace', 'clear the loop'],
          ['W E T', 'sharps'],
          ['Z X', 'octave'],
          ['M', 'mute'],
          ['R', 'roll'],
          ['?', 'help'],
          ['Ctrl+C', 'quit'],
        ],
      ],
    ],
    { width: 44, height: 20 }
  )
  t.is(layout.keyWidth, 17)
  const lines = layout.pages[0]![0]!
  t.deepEqual(lines.slice(1, 6), [
    { kind: 'key', keys: 'A S D F G H J K L', label: 'play notes' },
    { kind: 'more', keys: "; '".padEnd(17), label: '' },
    // Wrapped in the key column it would take three lines, so it spans.
    {
      kind: 'key',
      keys: 'Delete, Shift+Backspace, Alt+Backspace',
      label: '',
    },
    { kind: 'more', label: 'clear the loop' },
    { kind: 'key', keys: 'W E T'.padEnd(17), label: 'sharps' },
  ])
  const beside = lines.filter(
    (line) => line.kind === 'key' && line.label !== ''
  )
  t.deepEqual(
    beside.map((line) => (line.kind === 'key' ? width(line.keys) : 0)),
    beside.map(() => 17)
  )
})

test('↑ goes back a page after the window grows', async (t) => {
  const small = layoutHelp(SECTIONS, { width: 44, height: 12 }).pages.length
  const larger = layoutHelp(SECTIONS, { width: 60, height: 16 }).pages.length
  t.true(small > larger && larger > 1, `${small} and ${larger} pages`)
  const app = render(<HelpScreen sections={SECTIONS} width={44} height={12} />)
  for (let press = 0; press < small; press++) {
    app.stdin.write(DOWN)
    // eslint-disable-next-line no-await-in-loop
    await delay(5)
  }

  await delay(20)
  app.rerender(<HelpScreen sections={SECTIONS} width={60} height={16} />)
  t.regex(plain(app.lastFrame() ?? ''), new RegExp(`^${larger}/`, 'mv'))
  app.stdin.write(UP)
  await delay(20)
  t.regex(plain(app.lastFrame() ?? ''), new RegExp(`^${larger - 1}/`, 'mv'))
  app.unmount()
})

test('the help lays its keys out again only when they or the size change', (t) => {
  let reads = 0
  // Counts each time the layout reads the sections.
  const sections = new Proxy(SECTIONS, {
    get(target, property, receiver) {
      if (property === 'length') {
        reads++
      }

      return Reflect.get(target, property, receiver) as unknown
    },
  })
  const app = render(<HelpScreen sections={sections} width={44} height={12} />)
  const first = app.lastFrame()
  const laidOut = reads
  t.true(laidOut > 0)
  app.rerender(<HelpScreen sections={sections} width={44} height={12} />)
  t.is(app.lastFrame(), first)
  t.is(reads, laidOut, 'the same props reuse the layout')
  app.rerender(<HelpScreen sections={sections} width={60} height={16} />)
  t.true(reads > laidOut, 'a new size lays it out again')
  app.unmount()
})
