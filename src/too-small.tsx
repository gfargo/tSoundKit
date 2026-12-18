import type { Key } from 'ink'
import React from 'react'
import { Box, Text } from './ink.js'

/**
The smallest window an app can draw in.
*/
export type MinimumSize = {
  columns: number
  rows: number
}

/**
True when the window is smaller than `minimum` either way. A size of 0 (no
terminal size known, as under some test harnesses) counts as big enough.
*/
export const isTooSmall = (
  { columns, rows }: { columns: number; rows: number },
  minimum: MinimumSize
): boolean =>
  (columns > 0 && columns < minimum.columns) ||
  (rows > 0 && rows < minimum.rows)

export type TooSmallScreenProps = {
  /**
  The app's name, as in "tDrums needs a bigger window".
  */
  readonly app: string
  readonly columns: number
  readonly rows: number
  readonly minimum: MinimumSize
  /**
  What carries on behind the screen, such as "The loop keeps playing.".
  Leave it out when nothing is playing, so the screen doesn't say so.
  */
  readonly keepsGoing?: string
}

/**
The keys that still act while the window is too small, as the screen says
them.
*/
export const TOO_SMALL_KEYS = 'Esc silences, Ctrl+Z suspends, Ctrl+C quits.'

/**
The screen an app shows instead of its own when the window is too small:
what it needs, what it has, and the keys that still act: Esc, Ctrl+Z and
Ctrl+C. While it shows, only the keys
`tooSmallAllows` lets through should act.

```tsx
if (isTooSmall({ columns, rows }, MINIMUM)) {
  return (
    <TooSmallScreen
      app="tDrums"
      columns={columns}
      rows={rows}
      minimum={MINIMUM}
      keepsGoing={playing ? 'The beat keeps playing.' : undefined}
    />
  )
}
```
*/
export function TooSmallScreen({
  app,
  columns,
  rows,
  minimum,
  keepsGoing,
}: TooSmallScreenProps) {
  return (
    <Box flexDirection="column">
      <Text bold>{app} needs a bigger window</Text>
      <Text>
        {`It's ${columns}×${rows}; make it at least ${minimum.columns}×${minimum.rows}.`}
      </Text>
      <Text dimColor>
        {keepsGoing === undefined ? '' : `${keepsGoing} `}
        {TOO_SMALL_KEYS}
      </Text>
    </Box>
  )
}

/**
Whether a key may act while the too-small screen shows: Ctrl+C (quit),
Ctrl+Z (suspend) and Esc (silence), and every key release, so a note held
when the window shrank still ends. Everything else would act on a screen the
player can't see. Give it each key from `splitKeys`.

```ts
useInput((input, key) => {
  for (const [each, eachKey] of splitKeys(input, key)) {
    if (tooSmall && !tooSmallAllows(each, eachKey)) {
      continue
    }

    handle(normalizeKey(each, eachKey))
  }
})
```
*/
export const tooSmallAllows = (input: string, key: Key): boolean => {
  if (key.eventType === 'release' || key.escape) {
    return true
  }

  const letter = input.toLowerCase()
  return key.ctrl && !key.meta && (letter === 'c' || letter === 'z')
}
