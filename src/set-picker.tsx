import React from 'react'
import { Box, Text, wrapText } from './ink.js'
import {
  noSetsText,
  setText,
  setWindow,
  type SampleSetInfo,
  type SetPickerState,
} from './sample-sets.js'

/**
The widest a set's name is shown before it's cut short with `…`.
*/
const NAME_WIDTH = 24

const IN_USE = '♪ in use'

/**
A name fitted to `width` columns, cut short with `…`.
*/
const fitted = (name: string, width: number): string =>
  name.length > width ? `${name.slice(0, Math.max(0, width - 1))}…` : name

/**
One set's row after its mark, fitted to `width` columns: the name in a
column as wide as the longest (up to 24), then what it is, or why it can't
be played. Exported for tests.
*/
export const setRow = (
  set: SampleSetInfo,
  {
    width,
    nameWidth,
    problem,
    inUse = false,
  }: {
    readonly width: number
    readonly nameWidth: number
    readonly problem?: string
    readonly inUse?: boolean
  }
): { name: string; text: string; problem: boolean } => {
  const name = fitted(set.name, nameWidth).padEnd(nameWidth)
  const about =
    problem === undefined ? setText(set) : `can't play it: ${problem}`
  const text = `  ${about}${inUse ? `  ${IN_USE}` : ''}`
  // The mark and its space take two columns.
  const room = Math.max(0, width - 2 - name.length)
  return {
    name,
    text: text.length > room ? fitted(text, room) : text,
    problem: problem !== undefined,
  }
}

/**
How wide the names' column is: as wide as the longest name, up to 24, and
narrower in a small window so what each set is still shows.
*/
export const nameColumn = (
  sets: readonly SampleSetInfo[],
  width: number
): number => {
  const longest = Math.max(0, ...sets.map((set) => set.name.length))
  return Math.max(4, Math.min(NAME_WIDTH, longest, width - 2 - 18))
}

export type SetPickerProps = {
  readonly state: SetPickerState
  /**
  What picking a set does, as the title: "Load a sample set onto the pads".
  */
  readonly title: string
  /**
  The set the app plays now, marked in the list.
  */
  readonly inUse?: string
  /**
  A line under the title, such as how the marked set will be played.
  */
  readonly modeLine?: React.ReactNode
  /**
  A dim line under the list, such as what loading a set does.
  */
  readonly note?: string
  /**
  Columns and lines the picker may use.
  */
  readonly width: number
  readonly height: number
  /**
  The brand color for the title and the mark.
  */
  readonly color?: string
}

/**
The saved sample sets to pick from, as every app shows them: the title,
where the marked set is in a long list, one row for each set that fits
around the marked one, and why a set can't be played once that's known.
With no sets it says where it looked and how to make one.
*/
export function SetPicker({
  state,
  title,
  inUse,
  modeLine,
  note,
  width,
  height,
  color = 'cyan',
}: SetPickerProps) {
  const { sets, index, directory, problems } = state
  if (sets.length === 0) {
    return (
      <Box flexDirection="column">
        <Text bold wrap="truncate-end" color={color}>
          {title}
        </Text>
        {noSetsText(directory, {
          // The words around the folder take 29 cells.
          width: Math.max(10, width - 29),
        })
          .flatMap((line) => wrapText(line, Math.max(10, width)))
          .map((line, at) => (
            // eslint-disable-next-line @eslint-react/no-array-index-key
            <Text key={`${at}-${line}`} dimColor={at > 0}>
              {line}
            </Text>
          ))}
      </Box>
    )
  }

  // The title, the mode line and the note take a line each.
  const rows =
    height - 1 - (modeLine === undefined ? 0 : 1) - (note === undefined ? 0 : 1)
  const { start, end } = setWindow(sets.length, index, rows)
  const place =
    end - start < sets.length ? `  ${index + 1} of ${sets.length}` : ''
  const nameWidth = nameColumn(sets, width)
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold color={color}>
          {title}
        </Text>
        <Text dimColor>{place}</Text>
      </Text>
      {modeLine === undefined ? null : (
        <Text wrap="truncate-end">{modeLine}</Text>
      )}
      {sets.slice(start, end).map((set, offset) => {
        const marked = start + offset === index
        const row = setRow(set, {
          width,
          nameWidth,
          problem: problems[set.name],
          inUse: set.name === inUse,
        })
        return (
          <Text key={set.folder} wrap="truncate-end">
            <Text bold color={color}>
              {marked ? '› ' : '  '}
            </Text>
            <Text inverse={marked} bold={marked || set.name === inUse}>
              {row.name}
            </Text>
            <Text
              dimColor={!marked && !row.problem}
              color={row.problem ? 'red' : undefined}
            >
              {row.text}
            </Text>
          </Text>
        )
      })}
      {note === undefined ? null : (
        <Text dimColor wrap="truncate-end">
          {note}
        </Text>
      )}
    </Box>
  )
}
