import {
  Box as InkBox,
  Text as InkText,
  useInput,
  type BoxProps,
  type Key,
  type TextProps,
} from 'ink'
import React, { useMemo, useState } from 'react'
import type { InputMode } from './key-tracker.js'
import { barWait, type BarWait } from './sync.js'
import { noColor } from './terminal.js'

const BOX_COLORS = [
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
] as const

/**
Ink's `Text`, without colors when `NO_COLOR` is set. Ink sends colors either
way, so colored text goes through this instead. Bold, dim and inverse stay.
*/
export function Text(props: TextProps) {
  if (!noColor) {
    return <InkText {...props} />
  }

  const { color, backgroundColor, ...rest } = props
  return <InkText {...rest} />
}

/**
Ink's `Box`, without border or background colors when `NO_COLOR` is set.
*/
export function Box(props: BoxProps & { readonly children?: React.ReactNode }) {
  if (!noColor) {
    return <InkBox {...props} />
  }

  const rest: Record<string, unknown> = { ...props }
  for (const name of BOX_COLORS) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete rest[name]
  }

  return <InkBox {...rest} />
}

/**
One key on a help screen: the keys as the player presses them, and what they
do. `helpRows` from `@gfargo/tsoundkit/keymap` gives rows in this shape.
*/
export type HelpEntry =
  | readonly [keys: string, label: string]
  | { readonly keys: string; readonly label: string }

/**
A group of keys under a title, as an object or as `[title, entries]`.
*/
export type HelpSection =
  | readonly [title: string, rows: readonly HelpEntry[]]
  | { readonly title: string; readonly rows: readonly HelpEntry[] }

/**
One line of a laid-out help column: a group's title, a key with the first
line of its label, the rest of a long label, or a blank line between groups.
*/
export type HelpLine =
  | { readonly kind: 'title'; readonly text: string }
  | { readonly kind: 'key'; readonly keys: string; readonly label: string }
  | { readonly kind: 'more'; readonly label: string }
  | { readonly kind: 'gap' }

export type HelpLayout = {
  /**
  Columns on each page, and how wide each is, gutter not counted.
  */
  readonly columns: number
  readonly columnWidth: number
  /**
  How wide the keys are drawn, so the labels line up.
  */
  readonly keyWidth: number
  /**
  Each page, as its columns, as their lines.
  */
  readonly pages: ReadonlyArray<ReadonlyArray<readonly HelpLine[]>>
  /**
  The notes, wrapped to the width.
  */
  readonly notes: readonly string[]
}

export type HelpLayoutOptions = {
  readonly width: number
  readonly height: number
  /**
  Lines under the keys, such as how key releases are read or how sync
  stands. They wrap to the width and are always shown.
  */
  readonly notes?: readonly string[]
  /**
  Spaces between columns. 2 by default.
  */
  readonly gutter?: number
}

/**
The shared words for how key releases are read, for the help screen.
*/
export const KEY_RELEASE_TEXT: Readonly<Record<InputMode, string>> = {
  unknown: 'Key releases: waiting for the first key',
  native: 'Key releases: reported by this terminal',
  estimated:
    'Key releases: estimated in this terminal, so a held key may sound twice',
}

const MAX_COLUMNS = 4
/**
The least room a label gets beside its keys before the help uses fewer
columns. Labels longer than that wrap.
*/
const MIN_LABEL = 20
const CONTINUED = ' (cont.)'
/**
Between a row's keys and its label.
*/
const KEY_GAP = '  '

const length = (text: string): number => [...text].length

/**
Breaks text into lines of at most `width` characters, at spaces where it
can. The first line can have its own width.
*/
export const wrapText = (
  text: string,
  width: number,
  firstWidth = width
): string[] => {
  const lines: string[] = []
  const room = () => Math.max(1, lines.length === 0 ? firstWidth : width)
  let line = ''
  for (const word of text.split(' ')) {
    let rest = word
    const joined = line === '' ? rest : `${line} ${rest}`
    if (length(joined) <= room()) {
      line = joined
      continue
    }

    if (line !== '') {
      lines.push(line)
      line = ''
    }

    while (length(rest) > room()) {
      const chars = [...rest]
      const cut = room()
      lines.push(chars.slice(0, cut).join(''))
      rest = chars.slice(cut).join('')
    }

    line = rest
  }

  lines.push(line)
  return lines
}

const sectionParts = (
  section: HelpSection
): { title: string; rows: Array<{ keys: string; label: string }> } => {
  const [title, rows] =
    'title' in section ? [section.title, section.rows] : section
  return {
    title,
    rows: rows.map((entry) =>
      'label' in entry
        ? { keys: entry.keys, label: entry.label }
        : { keys: entry[0], label: entry[1] }
    ),
  }
}

/**
Flows the groups down the columns and onto pages: a group moves to the next
column rather than start where it won't fit, and one longer than a column
goes on under its title with "(cont.)". Packed, a group starts wherever its
title and first key fit.
*/
const flow = (
  sections: ReadonlyArray<ReturnType<typeof sectionParts>>,
  {
    columns,
    height,
    keyWidth,
    labelWidth,
    packed = false,
  }: {
    columns: number
    height: number
    keyWidth: number
    labelWidth: number
    packed?: boolean
  }
): HelpLine[][][] => {
  const room = Math.max(1, height)
  const pages: HelpLine[][][] = [[[]]]
  const column = () => pages.at(-1)!.at(-1)!
  const nextColumn = () => {
    if (pages.at(-1)!.length < columns) {
      pages.at(-1)!.push([])
    } else {
      pages.push([[]])
    }
  }

  const left = () => room - column().length

  for (const { title, rows } of sections) {
    const blocks = rows.map(({ keys, label }): HelpLine[] => {
      // Keys too long for the column wrap onto lines of their own.
      const keyLines = wrapText(keys, keyWidth + KEY_GAP.length + labelWidth)
      const lastKeys = keyLines.at(-1)!
      // Keys longer than the others push their label along on its first
      // line rather than widen every row, or under them when they leave
      // too little room. A label too long for a whole column is cut short.
      const first = labelWidth + keyWidth - Math.max(keyWidth, length(lastKeys))
      const lines = (
        first < Math.min(MIN_LABEL / 2, labelWidth)
          ? ['', ...wrapText(label, labelWidth)]
          : wrapText(label, labelWidth, first)
      ).slice(0, room)
      return [
        ...keyLines
          .slice(0, -1)
          .map((part): HelpLine => ({ kind: 'key', keys: part, label: '' })),
        {
          kind: 'key',
          keys: lastKeys.padEnd(keyWidth),
          label: lines[0]!,
        } satisfies HelpLine,
        ...lines
          .slice(1)
          .map((line): HelpLine => ({ kind: 'more', label: line })),
      ].slice(0, room)
    })
    const size = 1 + blocks.reduce((sum, block) => sum + block.length, 0)
    if (column().length > 0) {
      // A group that fits in a fresh column starts there, unless that means
      // a new page: then it starts here and goes on over the page, as one
      // too long for any column does. None starts with fewer than two keys.
      const fitsHere = 1 + size <= left()
      const head = blocks
        .slice(0, packed ? 1 : 2)
        .reduce((sum, block) => sum + block.length, 2)
      const lastColumn = pages.at(-1)!.length === columns
      if (
        fitsHere ||
        (head <= left() && (packed || lastColumn || size > room))
      ) {
        column().push({ kind: 'gap' })
      } else {
        nextColumn()
      }
    }

    column().push({ kind: 'title', text: title })
    for (const block of blocks) {
      if (block.length > left() && column().length > 1) {
        nextColumn()
        column().push({ kind: 'title', text: `${title}${CONTINUED}` })
      }

      column().push(...block)
    }
  }

  return pages
}

type Pages = ReadonlyArray<ReadonlyArray<readonly HelpLine[]>>

const lineCount = (pages: Pages) =>
  pages.flat().reduce((sum, column) => sum + column.length, 0)

/**
How many pages hold only the last line or two of a group that started on an
earlier page. A short group on a page of its own is whole, so it doesn't
count.
*/
const thinPages = (pages: Pages): number =>
  pages.filter((page) => {
    const lines = page.flat()
    return (
      lines.every(
        (line) => line.kind !== 'title' || line.text.endsWith(CONTINUED)
      ) &&
      lines.filter(({ kind }) => kind === 'key' || kind === 'more').length <= 2
    )
  }).length

const pageCount = (pages: Pages) => pages.length

/**
Whether `pages` does better than `than` on the first measure that tells
them apart, less being better. A tie keeps `than`.
*/
const beats = (
  pages: Pages,
  than: Pages,
  measures: ReadonlyArray<(pages: Pages) => number>
): boolean => {
  for (const measure of measures) {
    const [mine, theirs] = [measure(pages), measure(than)]
    if (mine !== theirs) {
      return mine < theirs
    }
  }

  return false
}

/**
How many rows shorter a page may be made to share the keys out.
*/
const SHORTER_PAGES = 4

/**
The layout with the fewest pages, then the fewest nearly empty ones, of the
groups flowed onto pages `room` lines high, packed or not, or a few lines
shorter to share the keys out. The plain flow wins a tie.
*/
const fillThinPages = (
  room: number,
  flowWith: (packed: boolean, room: number) => HelpLine[][][]
): HelpLine[][][] => {
  let best = flowWith(false, room)
  for (const packed of [false, true]) {
    for (
      let shorter = packed ? 0 : 1;
      shorter <= SHORTER_PAGES && room - shorter >= 3;
      shorter++
    ) {
      const pages = flowWith(packed, room - shorter)
      if (beats(pages, best, [pageCount, thinPages])) {
        best = pages
      }
    }
  }

  return best
}

/**
Lays help sections out in columns that fit the width, and pages that fit the
height. It uses as few pages as it can, then as few columns, so labels get
room. Where that leaves a page with a line or two of keys, it packs the
groups tighter, or shortens the pages a little to share the keys out, if
that takes no more pages. Exported for tests and for apps that page the help
themselves.
*/
export const layoutHelp = (
  sections: readonly HelpSection[],
  { width, height, notes = [], gutter = 2 }: HelpLayoutOptions
): HelpLayout => {
  const parts = sections.map((section) => sectionParts(section))
  const rows = parts.flatMap(({ rows }) => rows)
  const widest = (texts: string[]) =>
    Math.max(0, ...texts.map((text) => length(text)))
  // Keys are drawn as wide as the longest, or, where that costs a page,
  // as wide as nine in ten, with the longest few pushing their labels.
  const keyLengths = rows
    .map(({ keys }) => length(keys))
    .toSorted((a, b) => a - b)
  const keyWidths = new Set([
    keyLengths.at(-1) ?? 0,
    keyLengths[Math.max(0, Math.ceil(keyLengths.length * 0.9) - 1)] ?? 0,
  ])
  const labelsWidth = widest(rows.map(({ label }) => label))

  // Notes wrap, but never take more than a third of the height from the
  // keys; past that a note is cut to a line.
  const noteRoom = Math.max(notes.length, Math.floor(height / 3))
  const noteLines: string[] = []
  for (const [index, note] of notes.entries()) {
    const wrapped = wrapText(note, width)
    const left = noteRoom - noteLines.length - (notes.length - index - 1)
    noteLines.push(...(wrapped.length <= left ? wrapped : [note]))
  }

  const keysHeight = height - noteLines.length
  type Sizes = { columns: number; keyWidth: number; labelWidth: number }
  const tried: Array<{ sizes: Sizes; columnWidth: number }> = []
  let best: HelpLayout | undefined
  for (let columns = 1; columns <= MAX_COLUMNS; columns++) {
    const columnWidth = Math.floor((width - (columns - 1) * gutter) / columns)
    for (const keysWidth of keyWidths) {
      const keyWidth = Math.min(keysWidth, Math.floor(columnWidth * 0.4))
      const labelWidth = columnWidth - keyWidth - KEY_GAP.length
      if (columns > 1 && labelWidth < Math.min(labelsWidth, MIN_LABEL)) {
        continue
      }

      const sizes = { columns, keyWidth, labelWidth }
      tried.push({ sizes, columnWidth })
      let pages = flow(parts, { ...sizes, height: keysHeight })
      if (pages.length > 1) {
        // A line under the keys says which page this is.
        pages = flow(parts, { ...sizes, height: keysHeight - 1 })
      }

      // Fewest pages, then least wrapping, then fewest columns.
      if (
        best === undefined ||
        beats(pages, best.pages, [pageCount, lineCount])
      ) {
        best = { columns, columnWidth, keyWidth, pages, notes: noteLines }
      }
    }
  }

  // Columns are never too narrow when there is just one.
  best = best!
  if (thinPages(best.pages) === 0) {
    return best
  }

  // A page holds only a line or two of keys. Pack the groups tighter, or
  // make the pages a little shorter to share the keys out, where that takes
  // no more pages. Then fewest pages, fewest nearly empty ones, least
  // wrapping and fewest columns.
  for (const { sizes, columnWidth } of tried) {
    const pages = fillThinPages(keysHeight - 1, (packed, room) =>
      flow(parts, { ...sizes, height: room, packed })
    )
    if (beats(pages, best.pages, [pageCount, thinPages, lineCount])) {
      best = {
        columns: sizes.columns,
        columnWidth,
        keyWidth: sizes.keyWidth,
        pages,
        notes: noteLines,
      }
    }
  }

  return best
}

/**
Which way a key press turns the help's pages: -1 back, 1 on, 0 neither. ↑
and Page Up go back, ↓ and Page Down go on; a key's release does nothing.
*/
export const helpPageStep = (key: Key): -1 | 0 | 1 =>
  key.eventType === 'release'
    ? 0
    : key.upArrow || key.pageUp
      ? -1
      : key.downArrow || key.pageDown
        ? 1
        : 0

/**
The keys that turn the help's pages, as its page line names them: back, then
on.
*/
export type HelpPageKeys = readonly [back: string, on: string]

/**
The keys the help turns its own pages on, as the page line names them.
*/
export const HELP_PAGE_KEYS: HelpPageKeys = ['↑', '↓']

/**
The line that says there is more help, or an empty string on a single page.
It names `keys`, ↑ ↓ unless an app turns the pages on others. Given a
`width` the line doesn't fit, it says just the keys and the page, like
"PgUp PgDn · 2/3", so the page count is never cut.
*/
export const helpPageText = (
  page: number,
  pages: number,
  [back, on]: HelpPageKeys = HELP_PAGE_KEYS,
  width = Infinity
): string => {
  if (pages <= 1) {
    return ''
  }

  const [keys, more] =
    page === 0
      ? [on, 'more below']
      : page === pages - 1
        ? [back, 'more above']
        : [`${back} ${on}`, 'more above and below']
  const full = `${keys} ${more} (page ${page + 1} of ${pages})`
  return length(full) <= width ? full : `${keys} · ${page + 1}/${pages}`
}

export type HelpScreenProps = {
  readonly sections: readonly HelpSection[]
  /**
  The room the help has, in columns and rows.
  */
  readonly width: number
  readonly height: number
  /**
  Lines under the keys, such as how sync stands.
  */
  readonly notes?: readonly string[]
  /**
  How key releases are read, as `KeyTracker.mode`: adds the shared line for
  it under the keys.
  */
  readonly keyRelease?: InputMode
  /**
  The color of the keys, which are always bold.
  */
  readonly keyColor?: TextProps['color']
  readonly gutter?: number
  /**
  The page to show, for an app that turns the pages itself (see
  `helpPageStep`). Left out, the help turns its own pages on ↑ ↓ Page Up
  and Page Down.
  */
  readonly page?: number
  /**
  The keys the page line names, back then on: ↑ ↓ by default. An app that
  turns the pages itself on other keys names those, like `['PgUp', 'PgDn']`
  for "PgDn more below (page 1 of 3)".
  */
  readonly pageKeys?: HelpPageKeys
  /**
  Whether the help reads ↑ ↓ itself when it turns its own pages. True by
  default.
  */
  readonly isActive?: boolean
}

const NO_NOTES: readonly string[] = []

/**
Every key, in as many columns as fit the width, on as many pages as the
height needs, with a line that says when there is more.
*/
export function HelpScreen({
  sections,
  width,
  height,
  notes = NO_NOTES,
  keyRelease,
  keyColor,
  gutter = 2,
  page,
  pageKeys = HELP_PAGE_KEYS,
  isActive = true,
}: HelpScreenProps) {
  // Laying out every key takes a millisecond or two: do it again only when
  // what it depends on changes, not on every render of the app.
  const layout = useMemo(
    () =>
      layoutHelp(sections, {
        width,
        height,
        gutter,
        notes:
          keyRelease === undefined
            ? notes
            : [...notes, KEY_RELEASE_TEXT[keyRelease]],
      }),
    [sections, width, height, gutter, notes, keyRelease]
  )
  const count = layout.pages.length
  const [ownPage, setOwnPage] = useState(0)
  useInput(
    (_input, key) => {
      const step = helpPageStep(key)
      if (step !== 0) {
        // The window may have grown since, leaving fewer pages.
        setOwnPage((previous) =>
          Math.max(0, Math.min(count - 1, Math.min(previous, count - 1) + step))
        )
      }
    },
    { isActive: isActive && page === undefined && count > 1 }
  )
  const shown = Math.max(0, Math.min(count - 1, page ?? ownPage))
  const pageText = helpPageText(shown, count, pageKeys, width)
  return (
    <InkBox flexDirection="column" width={width} flexShrink={0}>
      <InkBox>
        {layout.pages[shown]!.map((lines, index) => (
          <InkBox
            // eslint-disable-next-line @eslint-react/no-array-index-key
            key={index}
            flexDirection="column"
            flexShrink={0}
            width={layout.columnWidth}
            marginRight={index < layout.columns - 1 ? gutter : 0}
          >
            {lines.map((line, number) => (
              // eslint-disable-next-line @eslint-react/no-array-index-key
              <InkText key={number} wrap="truncate-end">
                {line.kind === 'title' ? (
                  <InkText bold>{line.text}</InkText>
                ) : null}
                {line.kind === 'key' ? (
                  <>
                    <Text bold color={keyColor}>
                      {line.keys}
                    </Text>
                    {line.label === '' ? '' : `${KEY_GAP}${line.label}`}
                  </>
                ) : null}
                {line.kind === 'more'
                  ? `${' '.repeat(layout.keyWidth + KEY_GAP.length)}${line.label}`
                  : null}
                {line.kind === 'gap' ? ' ' : null}
              </InkText>
            ))}
          </InkBox>
        ))}
      </InkBox>
      {pageText === '' ? null : (
        <InkText dimColor wrap="truncate-end">
          {pageText}
        </InkText>
      )}
      {layout.notes.map((note, index) => (
        // eslint-disable-next-line @eslint-react/no-array-index-key
        <InkText key={index} dimColor wrap="truncate-end">
          {note}
        </InkText>
      ))}
    </InkBox>
  )
}

export type BarWaitTextProps = Omit<BarWait, 'startsAt'> & {
  /**
  When play starts, or nothing when it isn't waiting.
  */
  readonly startsAt: number | undefined
  /**
  Characters it can take. The wording shortens to fit, down to "in 3".
  */
  readonly room?: number
  /**
  What to show once play has started, such as "▶ playing".
  */
  readonly children?: React.ReactNode
}

/**
"starts on the next bar, in 3 beats" in yellow while play waits for the
bar, counting down the beats, then `children` from the first downbeat on.
Wrap an app's playing label with it.
*/
export function BarWaitText({
  startsAt,
  now,
  tempo,
  room,
  children,
}: BarWaitTextProps) {
  const text =
    startsAt === undefined ? undefined : barWait({ startsAt, now, tempo, room })
  if (text === undefined) {
    return <>{children}</>
  }

  return (
    <Text color="yellow" wrap="truncate-end">
      {text}
    </Text>
  )
}
