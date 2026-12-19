import type { Key } from 'ink'
import React from 'react'
import { Box, Text } from './ink.js'
import { actionFor, actionKeyLabel, type KeyMap } from './keymap.js'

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
  /**
  The app's shared key map, after the `keys` setting, so the screen names
  the key that silences where the user put it. Leave it out for Esc.
  */
  readonly keys?: Partial<KeyMap>
}

/**
The keys that still act while the window is too small, as the screen says
them, in a map: its silence keys (`Q or Esc silences`, or nothing for a map
without silence), then Ctrl+Z and Ctrl+C. With no map, Esc silences.
*/
export const tooSmallKeys = (map?: Partial<KeyMap>): string => {
  const silence =
    map === undefined
      ? 'Esc'
      : actionKeyLabel(map, 'silence', { separator: ' or ' })
  return `${silence === '' ? '' : `${silence} silences, `}Ctrl+Z suspends, Ctrl+C quits.`
}

/**
The keys that still act while the window is too small, with the shared
keys: `tooSmallKeys()`.
*/
export const TOO_SMALL_KEYS = tooSmallKeys()

/**
The screen an app shows instead of its own when the window is too small:
what it needs, what it has, and the keys that still act: Esc (or the
silence keys in `keys`), Ctrl+Z and Ctrl+C. While it shows, only the keys
`tooSmallAllows` lets through should act; give both the same map.

```tsx
if (isTooSmall({ columns, rows }, MINIMUM)) {
  return (
    <TooSmallScreen
      app="tDrums"
      columns={columns}
      rows={rows}
      minimum={MINIMUM}
      keepsGoing={playing ? 'The beat keeps playing.' : undefined}
      keys={KEYS}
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
  keys,
}: TooSmallScreenProps) {
  return (
    <Box flexDirection="column">
      <Text bold>{app} needs a bigger window</Text>
      <Text>
        {`It's ${columns}×${rows}; make it at least ${minimum.columns}×${minimum.rows}.`}
      </Text>
      <Text dimColor>
        {keepsGoing === undefined ? '' : `${keepsGoing} `}
        {tooSmallKeys(keys)}
      </Text>
    </Box>
  )
}

/**
Whether a key may act while the too-small screen shows: Ctrl+C (quit),
Ctrl+Z (suspend) and Esc (silence), and every key release, so a note held
when the window shrank still ends. Everything else would act on a screen the
player can't see. Give it each key from `splitKeys`.

Pass the app's shared key map, after the `keys` setting, and the silence
keys are the ones in it, wherever the user put them; Ctrl+C and Ctrl+Z
always get through. Without a map, Esc silences.

```ts
useInput((input, key) => {
  for (const [each, eachKey] of splitKeys(input, key)) {
    if (tooSmall && !tooSmallAllows(each, eachKey, KEYS)) {
      continue
    }

    handle(normalizeKey(each, eachKey))
  }
})
```
*/
export const tooSmallAllows = (
  input: string,
  key: Key,
  map?: Partial<KeyMap>
): boolean => {
  if (key.eventType === 'release') {
    return true
  }

  const letter = input.toLowerCase()
  if (key.ctrl && !key.meta && (letter === 'c' || letter === 'z')) {
    return true
  }

  if (map === undefined) {
    return key.escape
  }

  const action = actionFor(map, input, key)
  return action === 'silence' || action === 'quit' || action === 'suspend'
}
