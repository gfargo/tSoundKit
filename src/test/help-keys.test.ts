import test from 'ava'
import { layoutHelp, type HelpLine, type HelpSection } from '../ink.js'
import { helpRows, keyMap } from '../keymap.js'

// Groups like tBass's and tSampler's, whose long keys were cut mid-word
// ("Backspac" / "e", "Shift+1–" / "4") when the key column was drawn as
// wide as nine keys in ten.
const filler = (count: number, prefix: string): Array<[string, string]> =>
  Array.from({ length: count }, (_, index) => [
    `${prefix}${index + 1}`,
    `does thing ${index + 1} of the ${prefix} group`,
  ])

const SECTIONS: HelpSection[] = [
  [
    'Play',
    [
      ['Z S X D C', 'play a note (Shift: accent)'],
      ['[ ]', 'octave down / up'],
      ['Shift+1–4', 'copy the pattern to another slot'],
      ['1–4', 'pick a pattern'],
      ...filler(8, 'Q'),
    ],
  ],
  [
    'Edit',
    [
      ['Backspace', 'take back the last change'],
      ['Delete, Shift+Backspace, Alt+Backspace', 'take back the last layer'],
      ['← →', 'move'],
      ['↑ ↓', 'pitch'],
      ...filler(10, 'E'),
    ],
  ],
  { title: 'Loop', rows: helpRows(keyMap()) },
  ['More', filler(12, 'M')],
]

const wordsOf = (keys: string) => keys.split(' ').filter((word) => word !== '')

test('a key is never split mid-word: its column is as wide as its longest word', (t) => {
  const words = new Set(
    SECTIONS.flatMap((section) =>
      ('rows' in section ? section.rows : section[1]).flatMap((entry) =>
        wordsOf('label' in entry ? entry.keys : entry[0])
      )
    )
  )
  const longest = Math.max(...[...words].map((word) => [...word].length))
  for (const [width, height] of [
    [80, 24],
    [100, 24],
    [100, 30],
  ] as const) {
    const layout = layoutHelp(SECTIONS, { width, height })
    const size = `${width}x${height}`
    t.true(layout.keyWidth >= longest, `key column at ${size}`)
    const drawn = layout.pages
      .flat()
      .flat()
      .flatMap((line: HelpLine) =>
        line.kind === 'key' || (line.kind === 'more' && line.keys !== undefined)
          ? wordsOf(line.keys ?? '')
          : []
      )
    for (const word of drawn) {
      t.true(words.has(word), `"${word}" is a whole key at ${size}`)
    }

    for (const key of ['Backspace', 'Shift+1–4', 'Shift+Backspace,']) {
      t.true(drawn.includes(key), `${key} at ${size}`)
    }
  }
})
