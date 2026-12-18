import os from 'node:os'
import path from 'node:path'
import cliTruncate from 'cli-truncate'
import stringWidth from 'string-width'

/**
How many terminal cells `text` takes: a CJK character or most emoji take
two, a combining mark none, and escape codes nothing. Use it, not
`.length`, for any sum that lines text up on screen.
*/
export const cellWidth = (text: string): number => stringWidth(text)

export type Align = 'left' | 'right' | 'center'

/**
`text` padded with spaces to `width` cells, on the right by default. Text
already that wide or wider comes back as it is; cut it first with
`truncateCells` when it has to fit.
*/
export const padCells = (
  text: string,
  width: number,
  align: Align = 'left'
): string => {
  const room = Math.max(0, width - cellWidth(text))
  if (room === 0) {
    return text
  }

  if (align === 'right') {
    return ' '.repeat(room) + text
  }

  if (align === 'center') {
    const before = Math.floor(room / 2)
    return ' '.repeat(before) + text + ' '.repeat(room - before)
  }

  return text + ' '.repeat(room)
}

export type TruncateOptions = {
  /**
  Where the text is cut: at the end (the default), the start, or the
  middle, which keeps both ends of a path.
  */
  readonly position?: 'start' | 'middle' | 'end'
  /**
  Cut at a space when one is within a few cells of the cut.
  */
  readonly onSpace?: boolean
}

/**
`text` cut to at most `width` cells, with "…" where it was cut. A wide
character is never split. Text that fits comes back as it is.
*/
export const truncateCells = (
  text: string,
  width: number,
  { position = 'end', onSpace = false }: TruncateOptions = {}
): string => {
  if (width <= 0) {
    return ''
  }

  if (cellWidth(text) <= width) {
    return text
  }

  return cliTruncate(text, width, {
    position,
    preferTruncationOnSpace: onSpace,
  })
}

/**
`text` cut or padded to exactly `width` cells, for a fixed column.
*/
export const fitCells = (
  text: string,
  width: number,
  align: Align = 'left'
): string => padCells(truncateCells(text, width), width, align)

/**
A path with the home folder written `~`, as a shell prompt shows it.
*/
export const homeShort = (
  file: string,
  home: string = os.homedir()
): string => {
  if (home === '' || home === path.sep) {
    return file
  }

  if (file === home) {
    return '~'
  }

  return file.startsWith(home + path.sep)
    ? `~${path.sep}${file.slice(home.length + path.sep.length)}`
    : file
}

/**
A path that fits in `width` cells: the home folder as `~`, then, if it is
still too long, cut in the middle so the start of the path and the file's
name both show, as in "~/Music/tDr…/kick-2.wav". When the name alone is
too long, it is the name that is cut in the middle.
*/
export const shortPath = (
  file: string,
  width: number,
  { home = os.homedir() }: { readonly home?: string } = {}
): string => {
  const short = homeShort(file, home)
  if (cellWidth(short) <= width) {
    return short
  }

  const name = path.basename(short)
  const folder = short.slice(0, short.length - name.length)
  // Keep the whole name where the folder can give up the room, with at
  // least a cell of it and the "…" left.
  if (folder !== '' && cellWidth(name) + 2 <= width) {
    const room = width - cellWidth(name)
    return truncateCells(folder, room, { position: 'middle' }) + name
  }

  return truncateCells(short, width, { position: 'middle' })
}
