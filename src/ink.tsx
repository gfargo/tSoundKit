import {
  Box as InkBox,
  Text as InkText,
  useInput,
  type BoxProps,
  type Key,
  type TextProps,
} from 'ink'
import React, {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useState,
  useSyncExternalStore,
} from 'react'
import type { HubState } from './fx-protocol.js'
import { fitHeader, HEADER_GAP, type HeaderPart } from './header.js'
import type { InputMode } from './key-tracker.js'
import { actionKeyLabel, type KeyMap } from './keymap.js'
import type { KeyPress } from './keys.js'
import {
  messageText,
  type MessageBoard,
  type ShownMessage,
} from './messages.js'
import { barWait, type BarWait } from './sync.js'
import { noColor } from './terminal.js'
import { cellWidth, padCells, withoutFolders } from './text.js'
import { color as themeColor, ink, PALETTES, type ThemeToken } from './theme.js'

export type { HubState } from './fx-protocol.js'
export type { HeaderPart } from './header.js'
export type { ShownMessage } from './messages.js'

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
line of its label, the rest of long keys or a long label, or a blank line
between groups. Keys are padded to the key column's width, so labels line
up.
*/
export type HelpLine =
  | { readonly kind: 'title'; readonly text: string }
  | { readonly kind: 'key'; readonly keys: string; readonly label: string }
  | {
      readonly kind: 'more'
      readonly label: string
      /**
      The rest of keys too long for their column, wrapped within it.
      */
      readonly keys?: string
    }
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
  The notes, wrapped to the width, every line of them. They show under the
  keys on the last page, or, where they don't fit there, on pages of their
  own after the keys: `pageNotes` says which go on which page.
  */
  readonly notes: readonly string[]
  /**
  The note lines on each page, one list per page, empty on pages with
  none. A note is never cut: one that doesn't fit moves to the next page.
  */
  readonly pageNotes?: ReadonlyArray<readonly string[]>
}

export type HelpLayoutOptions = {
  readonly width: number
  readonly height: number
  /**
  Lines under the keys, such as how key releases are read or how sync
  stands. They wrap to the width and show on the last page, which gets
  shorter key columns, or a page of its own, to make room.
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

const length = (text: string): number => cellWidth(text)

/**
The first `width` cells of a word too long for a line, and the rest. A
wide character that won't fit goes to the rest.
*/
const cutWord = (word: string, width: number): [string, string] => {
  let head = ''
  let used = 0
  const chars = [...word]
  for (const [index, char] of chars.entries()) {
    const size = cellWidth(char)
    if (used + size > width && index > 0) {
      return [head, chars.slice(index).join('')]
    }

    head += char
    used += size
  }

  return [head, '']
}

/**
Breaks text into lines of at most `width` cells, at spaces where it can.
The first line can have its own width.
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
      const [head, tail] = cutWord(rest, room())
      lines.push(head)
      rest = tail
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
One row of the help as lines. Keys too long for their column wrap within
it, beside the label, which wraps within its own, so every label starts in
the same place. Where that takes more lines than giving the keys the whole
column, on lines of their own with the label under them, the keys span the
column instead.
*/
const rowLines = (
  keys: string,
  label: string,
  { keyWidth, labelWidth }: { keyWidth: number; labelWidth: number }
): HelpLine[] => {
  const labelLines = wrapText(label, labelWidth)
  const keyLines = wrapText(keys, keyWidth)
  const spanned = wrapText(keys, keyWidth + KEY_GAP.length + labelWidth)
  if (
    keyLines.length > 1 &&
    spanned.length + labelLines.length < keyLines.length
  ) {
    return [
      ...spanned.map((part): HelpLine => ({
        kind: 'key',
        keys: part,
        label: '',
      })),
      ...labelLines.map((text): HelpLine => ({ kind: 'more', label: text })),
    ]
  }

  const lines: HelpLine[] = []
  for (
    let index = 0;
    index < Math.max(keyLines.length, labelLines.length);
    index++
  ) {
    const part = keyLines[index]
    const text = labelLines[index] ?? ''
    lines.push(
      index === 0
        ? { kind: 'key', keys: padCells(part ?? '', keyWidth), label: text }
        : part === undefined
          ? { kind: 'more', label: text }
          : { kind: 'more', keys: padCells(part, keyWidth), label: text }
    )
  }

  return lines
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
    const blocks = rows.map(({ keys, label }): HelpLine[] =>
      rowLines(keys, label, { keyWidth, labelWidth }).slice(0, room)
    )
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

type KeysLayout = Omit<HelpLayout, 'notes'>

/**
The keys laid out in `height` rows: fewest pages, then least wrapping, then
fewest columns, with no page left holding a line or two of keys where that
can be helped. With `paged`, a row is kept for the page line even on one
page.
*/
const layoutKeys = (
  parts: ReadonlyArray<ReturnType<typeof sectionParts>>,
  {
    width,
    height,
    gutter,
    paged,
  }: { width: number; height: number; gutter: number; paged: boolean }
): KeysLayout => {
  const rows = parts.flatMap(({ rows }) => rows)
  const widest = (texts: string[]) =>
    Math.max(0, ...texts.map((text) => length(text)))
  // Keys are drawn as wide as the longest, or, where that costs a page, as
  // wide as nine in ten, with the longest few wrapping in their column or
  // spanning it. Never narrower than the longest single key, such as
  // "Shift+Backspace,": keys wrap only at their spaces, never mid-word.
  const keyLengths = rows
    .map(({ keys }) => length(keys))
    .toSorted((a, b) => a - b)
  const ninth =
    keyLengths[Math.max(0, Math.ceil(keyLengths.length * 0.9) - 1)] ?? 0
  const longestWord = widest(rows.flatMap(({ keys }) => keys.split(' ')))
  const keyWidths = new Set([
    keyLengths.at(-1) ?? 0,
    Math.max(ninth, longestWord),
  ])
  const labelsWidth = widest(rows.map(({ label }) => label))

  type Sizes = { columns: number; keyWidth: number; labelWidth: number }
  const tried: Array<{ sizes: Sizes; columnWidth: number }> = []
  let best: KeysLayout | undefined
  for (let columns = 1; columns <= MAX_COLUMNS; columns++) {
    const columnWidth = Math.floor((width - (columns - 1) * gutter) / columns)
    for (const keysWidth of keyWidths) {
      // At most two fifths of the column, but never less than the longest
      // word, unless the column itself is narrower than that.
      const wanted = Math.min(keysWidth, Math.floor(columnWidth * 0.4))
      const keyWidth = Math.max(
        1,
        Math.min(
          Math.max(longestWord, wanted),
          columnWidth - KEY_GAP.length - 1
        )
      )
      const labelWidth = columnWidth - keyWidth - KEY_GAP.length
      if (columns > 1 && labelWidth < Math.min(labelsWidth, MIN_LABEL)) {
        continue
      }

      const sizes = { columns, keyWidth, labelWidth }
      tried.push({ sizes, columnWidth })
      let pages = flow(parts, { ...sizes, height: height - (paged ? 1 : 0) })
      if (!paged && pages.length > 1) {
        // A line under the keys says which page this is.
        pages = flow(parts, { ...sizes, height: height - 1 })
      }

      if (
        best === undefined ||
        beats(pages, best.pages, [pageCount, lineCount])
      ) {
        best = { columns, columnWidth, keyWidth, pages }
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
    const pages = fillThinPages(height - 1, (packed, room) =>
      flow(parts, { ...sizes, height: room, packed })
    )
    if (beats(pages, best.pages, [pageCount, thinPages, lineCount])) {
      best = {
        columns: sizes.columns,
        columnWidth,
        keyWidth: sizes.keyWidth,
        pages,
      }
    }
  }

  return best
}

const tallest = (page: ReadonlyArray<readonly HelpLine[]>): number =>
  Math.max(0, ...page.map((column) => column.length))

/**
Lays help sections out in columns that fit the width, and pages that fit the
height. It uses as few pages as it can, then as few columns, so labels get
room. Where that leaves a page with a line or two of keys, it packs the
groups tighter, or shortens the pages a little to share the keys out, if
that takes no more pages. Keys too long for their column wrap within it.

The notes go on the last page, wrapped. Where they don't fit under its keys,
the pages get shorter if that takes no more of them, and otherwise the notes
get pages of their own. A note is never cut: one that doesn't fit on a page
moves to the next. Exported for tests and for apps that page the help
themselves.
*/
export const layoutHelp = (
  sections: readonly HelpSection[],
  { width, height, notes = [], gutter = 2 }: HelpLayoutOptions
): HelpLayout => {
  const parts = sections.map((section) => sectionParts(section))
  const keys = (room: number, paged = false) =>
    layoutKeys(parts, { width, height: room, gutter, paged })
  const plain = keys(height)
  if (notes.length === 0) {
    return { ...plain, notes: [] }
  }

  // Notes wrap to the width, and are never cut.
  const wrapped = notes.map((note) => wrapText(note, width))
  const noteLines = wrapped.flat()
  const onLastPage = (layout: KeysLayout): HelpLayout => ({
    ...layout,
    notes: noteLines,
    pageNotes: layout.pages.map((_, index) =>
      index === layout.pages.length - 1 ? noteLines : []
    ),
  })

  const pageLine = (layout: KeysLayout) => (layout.pages.length > 1 ? 1 : 0)
  const fits = (layout: KeysLayout) =>
    tallest(layout.pages.at(-1)!) + noteLines.length + pageLine(layout) <=
    height
  if (fits(plain)) {
    return onLastPage(plain)
  }

  const shorter = keys(height - noteLines.length)
  if (shorter.pages.length === plain.pages.length && fits(shorter)) {
    return onLastPage(shorter)
  }

  // Pages of their own, after the keys, each under its page line. A note
  // that doesn't fit on one moves to the next, whole; only one taller than
  // a page goes on over it.
  const paged = keys(height, true)
  const room = Math.max(1, height - 1)
  const notePages: string[][] = [[]]
  for (const lines of wrapped) {
    if (
      notePages.at(-1)!.length > 0 &&
      notePages.at(-1)!.length + lines.length > room
    ) {
      notePages.push([])
    }

    for (const line of lines) {
      if (notePages.at(-1)!.length === room) {
        notePages.push([])
      }

      notePages.at(-1)!.push(line)
    }
  }

  return {
    ...paged,
    pages: [...paged.pages, ...notePages.map(() => [[]])],
    notes: noteLines,
    pageNotes: [...paged.pages.map(() => []), ...notePages],
  }
}

/**
A key press as `useInput` gives it, or as `normalizeKey` makes it.
*/
type HelpKey = Key | KeyPress<string>

const isPress = (key: HelpKey): key is KeyPress<string> =>
  'char' in key && 'name' in key

/**
Which way a key press turns the help's pages, back or on, read from Ink's
`Key` or from a `KeyPress`.
*/
const pageWay = (key: HelpKey): 'back' | 'on' | undefined => {
  if (isPress(key)) {
    if (key.type === 'release' || key.ctrl || key.meta) {
      return undefined
    }

    return key.name === 'up' || key.name === 'pageUp'
      ? 'back'
      : key.name === 'down' || key.name === 'pageDown'
        ? 'on'
        : undefined
  }

  if (key.eventType === 'release' || key.ctrl || key.meta) {
    return undefined
  }

  return key.upArrow || key.pageUp
    ? 'back'
    : key.downArrow || key.pageDown
      ? 'on'
      : undefined
}

/**
Which way a key press turns the help's pages: -1 back, 1 on, 0 neither. ↑
and Page Up go back, ↓ and Page Down go on; a key's release does nothing.
Takes Ink's `Key`, or a `KeyPress` from `normalizeKey`.
*/
export const helpPageStep = (key: HelpKey): -1 | 0 | 1 => {
  const way = pageWay(key)
  return way === 'back' ? -1 : way === 'on' ? 1 : 0
}

/**
Whether a key belongs to the help while it is open with `pages` pages: ↑ ↓
Page Up and Page Down turn its pages when there is more than one, so the
app should pass them to the help and not act on them behind it. Their
releases belong to it too. Takes Ink's `Key`, or a `KeyPress` from
`normalizeKey`.

```ts
if (helpOpen) {
  if (helpOwnsKey(key, pages)) {
    setPage((page) => turnHelpPage(page, helpPageStep(key), pages))
  }
  return // keys behind the help don't act
}
```
*/
export const helpOwnsKey = (key: HelpKey, pages: number): boolean => {
  if (pages <= 1 || key.ctrl || key.meta) {
    return false
  }

  return isPress(key)
    ? ['up', 'down', 'pageUp', 'pageDown'].includes(key.name ?? '')
    : key.upArrow || key.downArrow || key.pageUp || key.pageDown
}

/**
The page after turning `step` from `page`, kept on the help's `pages`. The
window may have grown since, leaving fewer pages.
*/
export const turnHelpPage = (
  page: number,
  step: number,
  pages: number
): number => Math.max(0, Math.min(pages - 1, Math.min(page, pages - 1) + step))

/**
The keys that turn the help's pages, back then on.

@deprecated The page line no longer names keys; the footer does, with
`helpFooterText`.
*/
export type HelpPageKeys = readonly [back: string, on: string]

/**
@deprecated See `HelpPageKeys`.
*/
// eslint-disable-next-line @typescript-eslint/no-deprecated -- kept for apps that still import it
export const HELP_PAGE_KEYS: HelpPageKeys = ['↑', '↓']

/**
The footer every app shows while its help is open, when it has more than
one page.
*/
export const HELP_FOOTER = '↑↓ PgUp PgDn turn pages  ? or Esc closes help'

/**
The footer for a help of more than one page in a window too narrow for
`HELP_FOOTER`.
*/
export const HELP_FOOTER_NARROW = '↑↓ turn pages  ? or Esc closes help'

/**
The footer while a help of one page is open.
*/
export const HELP_FOOTER_ONE_PAGE = '? or Esc closes help'

/**
The footer for a help of `pages` pages: the page keys only when there is
more than one. Given the footer's `width`, it names only ↑↓ when PgUp and
PgDn don't fit too. Given the app's key map, it names the keys `help` and
`silence` are on there, as the user may have moved them with the `keys`
setting; the shared map's are `?` and `Esc`.
*/
export const helpFooterText = (
  pages: number,
  width = Infinity,
  keys?: Partial<KeyMap>
): string => {
  const shared = HELP_FOOTER_ONE_PAGE
  const closing =
    keys === undefined
      ? shared
      : [
          actionKeyLabel(keys, 'help', { first: true }),
          actionKeyLabel(keys, 'silence', { first: true }),
        ]
          .filter((label) => label !== '')
          .join(' or ') + ' closes help'
  if (pages <= 1) {
    return closing
  }

  const swap = (footer: string) => footer.replace(shared, () => closing)
  const full = swap(HELP_FOOTER)
  return cellWidth(full) <= width ? full : swap(HELP_FOOTER_NARROW)
}

/**
The page line, "2/3", or an empty string on a single page. The footer names
the keys.
*/
export const helpPageText = (page: number, pages: number): string =>
  pages <= 1 ? '' : `${page + 1}/${pages}`

export type HelpScreenProps = {
  readonly sections: readonly HelpSection[]
  /**
  The room the help has, in columns and rows.
  */
  readonly width: number
  readonly height: number
  /**
  Lines under the keys on the last page, such as how sync stands or the
  problems from start-up (`MessageBoard.recall()`).
  */
  readonly notes?: readonly string[]
  /**
  How key releases are read, as `KeyTracker.mode`: adds the shared line for
  it to the notes.
  */
  readonly keyRelease?: InputMode
  /**
  The color of the keys, which are always bold.
  */
  readonly keyColor?: TextProps['color']
  readonly gutter?: number
  /**
  The page to show, for an app that turns the pages itself (see
  `helpOwnsKey` and `turnHelpPage`). Left out, the help turns its own pages
  on ↑ ↓ Page Up and Page Down.
  */
  readonly page?: number
  /**
  @deprecated Ignored: the page line reads "2/3" and the footer
  (`helpFooterText`) names the keys.
  */
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- as above
  readonly pageKeys?: HelpPageKeys
  /**
  Whether the help reads its keys itself when it turns its own pages. True
  by default.
  */
  readonly isActive?: boolean
}

const NO_NOTES: readonly string[] = []

/**
Every key, in as many columns as fit the width, on as many pages as the
height needs, with "2/3" under them when there is more than one page.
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
        setOwnPage((previous) => turnHelpPage(previous, step, count))
      }
    },
    { isActive: isActive && page === undefined && count > 1 }
  )
  const shown = Math.max(0, Math.min(count - 1, page ?? ownPage))
  const pageText = helpPageText(shown, count)
  const indent = ' '.repeat(layout.keyWidth + KEY_GAP.length)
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
                {line.kind === 'key' ||
                (line.kind === 'more' && line.keys !== undefined) ? (
                  <>
                    <Text bold color={keyColor}>
                      {line.keys}
                    </Text>
                    {line.label === '' ? '' : `${KEY_GAP}${line.label}`}
                  </>
                ) : null}
                {line.kind === 'more' && line.keys === undefined
                  ? `${indent}${line.label}`
                  : null}
                {line.kind === 'gap' ? ' ' : null}
              </InkText>
            ))}
          </InkBox>
        ))}
      </InkBox>
      {(
        layout.pageNotes?.[shown] ??
        (shown === count - 1 ? layout.notes : NO_NOTES)
      ).map((note, index) => (
        // eslint-disable-next-line @eslint-react/no-array-index-key
        <InkText key={index} dimColor wrap="truncate-end">
          {note}
        </InkText>
      ))}
      {pageText === '' ? null : (
        <InkText dimColor wrap="truncate-end">
          {pageText}
        </InkText>
      )}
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

const isToken = (name: string): name is ThemeToken =>
  Object.hasOwn(PALETTES.dark, name)

/**
A header part's colour: a theme token's colour, or an app's own terminal
colour through the theme.
*/
const partColor = (part: HeaderPart): string | undefined => {
  if (part.problem) {
    return themeColor('error')
  }

  if (part.color === undefined) {
    return undefined
  }

  return isToken(part.color) ? themeColor(part.color) : ink(part.color)
}

export type HeaderLineProps = {
  /**
  The header's parts in order, from `headerParts`, `soundPart`, `fxPart`
  and the app's own.
  */
  readonly parts: readonly HeaderPart[]
  readonly width: number
}

/**
The header line: as many of its parts as fit in `width`, each whole, two
spaces apart. Problems are drawn bold in the error colour, and never left
out.
*/
export function HeaderLine({ parts, width }: HeaderLineProps) {
  const shown = fitHeader(parts, width)
  return (
    <Text wrap="truncate-end">
      {shown.map((part, index) => {
        const rest =
          part.strong !== undefined && part.text.startsWith(part.strong)
            ? part.text.slice(part.strong.length)
            : undefined
        const tint = partColor(part)
        return (
          // eslint-disable-next-line @eslint-react/no-array-index-key
          <Text key={index}>
            {index > 0 ? HEADER_GAP : ''}
            {rest === undefined ? (
              <Text
                bold={part.bold === true || part.problem === true}
                dimColor={part.dim}
                color={tint}
              >
                {part.text}
              </Text>
            ) : (
              <Text dimColor={part.dim} color={tint}>
                <Text bold>{part.strong}</Text>
                {rest}
              </Text>
            )}
          </Text>
        )
      })}
    </Text>
  )
}

/**
What a `MessageBoard` shows now, kept up to date: it renders again when a
message comes or goes, and when a notice fades.
*/
export const useMessages = (board: MessageBoard): ShownMessage | undefined => {
  const [, redraw] = useReducer((version: number) => version + 1, 0)
  useEffect(() => {
    let timer: NodeJS.Timeout | undefined
    const update = () => {
      redraw()
      clearTimeout(timer)
      const due = board.nextChange()
      if (due !== undefined) {
        // A moment after it fades, so the board says it has.
        timer = setTimeout(update, due + 1)
      }
    }

    const stop = board.subscribe(update)
    update()
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [board])
  return board.current()
}

export type MessageLineProps = {
  /**
  The message to show, from `useMessages`, or nothing for an empty line.
  */
  readonly message: ShownMessage | undefined
  /**
  The room it has. A message longer than that uses its short wording, if
  it has one, then leaves out the folders of its paths, and is then cut at
  the end.
  */
  readonly width: number
}

/**
A message's wording for `width` cells: as it is when it fits, else its
short wording, else with its paths cut to the file's name, so that what is
wrong with the file still shows.
*/
const fitMessage = (message: ShownMessage, width: number): string => {
  const full = messageText(message)
  if (cellWidth(full) <= width) {
    return full
  }

  const text = message.short === undefined ? full : messageText(message, true)
  return cellWidth(text) <= width ? text : withoutFolders(text)
}

/**
The message line: a notice in plain text, or a problem as "! " and its
text, bold in the error colour. Empty, it keeps its row.
*/
export function MessageLine({ message, width }: MessageLineProps) {
  if (message === undefined) {
    return <InkText> </InkText>
  }

  const text = fitMessage(message, width)
  return message.kind === 'problem' ? (
    <Text bold color={themeColor('error')} wrap="truncate-end">
      {text}
    </Text>
  ) : (
    <InkText wrap="truncate-end">{text}</InkText>
  )
}

/**
What tFx says about this app's strip, kept up to date, from an `FxSend`
(or nothing when the app doesn't send): `undefined` while it isn't linked.
Give it to `fxPart` for the header.
*/
export const useFxState = (
  send:
    | {
        readonly state: HubState | undefined
        onStateChange(
          listener: (state: HubState | undefined) => void
        ): () => void
      }
    | undefined
): HubState | undefined => {
  const subscribe = useCallback(
    (listener: () => void) =>
      send?.onStateChange(listener) ??
      (() => {
        // Nothing to stop.
      }),
    [send]
  )
  return useSyncExternalStore(subscribe, () => send?.state)
}
