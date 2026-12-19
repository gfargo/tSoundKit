import { useMemo, useState } from 'react'
import {
  helpFooterText,
  helpOwnsKey,
  helpPageStep,
  KEY_RELEASE_TEXT,
  layoutHelp,
  turnHelpPage,
  type HelpLayout,
  type HelpScreenProps,
  type HelpSection,
} from './ink.js'
import type { InputMode } from './key-tracker.js'
import type { KeyMap } from './keymap.js'

/**
A key press as the help's page keys read it: Ink's `Key`, or a `KeyPress`
from `normalizeKey`.
*/
export type HelpPress = Parameters<typeof helpOwnsKey>[0]

export type AppHelpOptions = {
  /**
  The app's keys, grouped, as `HelpScreen` takes them.
  */
  readonly sections: readonly HelpSection[]
  /**
  The room the help has, in columns and rows.
  */
  readonly width: number
  readonly height: number
  /**
  The problems still standing, from `MessageBoard.recall()`, so one that was
  put away with Esc or faded can be read again. They go first.
  */
  readonly problems?: readonly string[]
  /**
  The app's own notes, after the problems.
  */
  readonly notes?: readonly string[]
  /**
  How the link to the other apps stands, with `--sync`, after the app's
  notes (see `syncNote`). Nothing leaves it out.
  */
  readonly sync?: string | undefined
  /**
  How key releases are read, as `KeyTracker.mode`: the shared line for it
  goes last.
  */
  readonly keyRelease?: InputMode | undefined
  /**
  The color of the keys, which are always bold.
  */
  readonly keyColor?: HelpScreenProps['keyColor']
  readonly gutter?: number
  /**
  The app's key map, so the footer names the keys `help` and `silence` are
  on now. Left out, it names the shared ones, `?` and `Esc`.
  */
  readonly keys?: Partial<KeyMap>
}

/**
The help as it stands in this much room.
*/
export type AppHelp = {
  /**
  How it is laid out: columns and pages, from `layoutHelp`.
  */
  readonly layout: HelpLayout
  /**
  How many pages it takes, at least 1.
  */
  readonly pages: number
  /**
  The notes as `HelpScreen` gets them: problems, the app's notes, then how
  sync stands. The key-release line is added by `HelpScreen` itself.
  */
  readonly notes: readonly string[]
  /**
  The props for `HelpScreen` on a page, kept to the pages there are. The app
  turns the pages, so the screen doesn't read keys itself.
  */
  readonly screen: (page: number) => HelpScreenProps
  /**
  The footer while the help is open, for a footer `width` wide: the page
  keys when there is more than one page, and the keys that close it.
  */
  readonly footer: (width: number) => string
}

/**
The help's notes, in the order every app shows them: the problems still
standing, the app's own notes, then how sync stands.
*/
export const helpNotes = ({
  problems = [],
  notes = [],
  sync,
}: Pick<AppHelpOptions, 'problems' | 'notes' | 'sync'>): string[] => [
  ...problems,
  ...notes,
  ...(sync === undefined ? [] : [sync]),
]

/**
The help note for how sync stands, from `syncText` or the app's sync
status: "sync: leading; tempo changes reach every app".
*/
export const syncNote = (status: string): string =>
  `${status}; tempo changes reach every app`

/**
The help for an app that keeps the help's page itself, such as in a class
that reads the keys: how many pages it takes, what to give `HelpScreen`,
and the footer, all from the same layout, so the page count, the screen and
the footer can't disagree.

```ts
const help = appHelp({ sections, width, height, problems: board.recall() })
controls.setHelpPages(help.pages)
<HelpScreen {...help.screen(page)} />
<Text>{help.footer(width)}</Text>
```
*/
export const appHelp = (options: AppHelpOptions): AppHelp => {
  const {
    sections,
    width,
    height,
    keyRelease,
    keyColor,
    gutter = 2,
    keys,
  } = options
  const notes = helpNotes(options)
  const layout = layoutHelp(sections, {
    width,
    height,
    gutter,
    notes:
      keyRelease === undefined
        ? notes
        : [...notes, KEY_RELEASE_TEXT[keyRelease]],
  })
  const pages = Math.max(1, layout.pages.length)
  return {
    layout,
    pages,
    notes,
    screen: (page) => ({
      sections,
      width,
      height,
      notes,
      gutter,
      page: turnHelpPage(page, 0, pages),
      isActive: false,
      ...(keyRelease !== undefined && { keyRelease }),
      ...(keyColor !== undefined && { keyColor }),
    }),
    footer: (footerWidth) => helpFooterText(pages, footerWidth, keys),
  }
}

export type UseHelpOptions = AppHelpOptions & {
  /**
  Whether the help is open. It opens on its first page each time.
  */
  readonly open: boolean
}

export type HelpState = AppHelp & {
  /**
  The page shown now, kept to the pages there are.
  */
  readonly page: number
  /**
  The props for `HelpScreen` on the page shown now.
  */
  readonly props: HelpScreenProps
  /**
  Give it every key press while the help may be open. True when the key
  belongs to the help (↑ ↓ Page Up and Page Down with more than one page,
  and their releases), which it has turned the page for: the app should
  then do nothing else with it.
  */
  readonly onKey: (key: HelpPress) => boolean
}

/**
The help for an app that keeps its state in React: its page, turned by ↑ ↓
Page Up and Page Down, back to the first page whenever it closes; the props
for `HelpScreen`; and the footer. The layout is worked out again only when
what it depends on changes.

```tsx
const help = useHelp({
  open: showHelp,
  sections,
  width,
  height,
  problems: board.recall(),
  sync: syncText === undefined ? undefined : syncNote(syncText),
  keyRelease: tracker.mode,
  keys: KEYS,
})
useInput((input, key) => {
  if (help.onKey(key)) return
  // …the app's keys
})
return showHelp ? <HelpScreen {...help.props} /> : <Main />
```
*/
export const useHelp = ({ open, ...options }: UseHelpOptions): HelpState => {
  const { sections, width, height, keyRelease, keyColor, gutter, keys } =
    options
  const notes = helpNotes(options)
  const notesKey = notes.join('\n')
  const help = useMemo(
    () =>
      appHelp({
        sections,
        width,
        height,
        notes,
        keyRelease,
        keyColor,
        ...(gutter !== undefined && { gutter }),
        ...(keys !== undefined && { keys }),
      }),
    // The notes are new on each render; their text is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, width, height, notesKey, keyRelease, keyColor, gutter, keys]
  )
  const [page, setPage] = useState(0)
  // Closing puts the help back on its first page for next time.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (!open) {
      setPage(0)
    }
  }

  const shown = open ? turnHelpPage(page, 0, help.pages) : 0
  return {
    ...help,
    page: shown,
    props: help.screen(shown),
    onKey(key) {
      if (!open || !helpOwnsKey(key, help.pages)) {
        return false
      }

      const step = helpPageStep(key)
      if (step !== 0) {
        setPage((previous) => turnHelpPage(previous, step, help.pages))
      }

      return true
    },
  }
}
