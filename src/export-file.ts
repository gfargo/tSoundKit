import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileStamp } from './midi.js'
import { cellWidth, shortPath } from './text.js'

/**
Naming and placing exports: the WAV and MIDI files an export key or an
`export` command writes. Each app keeps its own names (`tbass-pattern-3`,
`tsynth-loop`) and its own way of making the bytes; this is where the files
go, what they are called, and what the app says once they're written.
*/

export { fileStamp } from './midi.js'

/**
An extension with its dot: `wav` and `.wav` are both `.wav`.
*/
const dotted = (extension: string): string =>
  extension.startsWith('.') ? extension : `.${extension}`

/**
The first of `base`, `base-2`, `base-3` and so on for which no file with any
of `extensions` (with or without their dots) is in `folder` yet, so the WAV
and MIDI of one export share a name and never write over another export's.
*/
export const freeBase = (
  folder: string,
  base: string,
  extensions: readonly string[],
  exists: (file: string) => boolean = fs.existsSync
): string => {
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base}-${count}`
    if (
      extensions.every(
        (extension) => !exists(path.join(folder, `${name}${dotted(extension)}`))
      )
    ) {
      return name
    }
  }
}

/**
The folder exports go in: the `exportFolder` setting (read with
`loadSettings`, which makes it a full path), else the folder the app was
started in.
*/
export const exportFolder = (
  setting: string | undefined,
  cwd: string = process.cwd()
): string => path.resolve(cwd, setting ?? '.')

export type NewExportOptions = {
  /**
  The `exportFolder` setting, if there is one. The folder the app was
  started in otherwise.
  */
  folder?: string
  /**
  The export's name before its stamp, such as `tbass-pattern-3`.
  */
  name: string
  /**
  The files the export writes, in the order the message names them.
  `.wav` and `.mid` by default.
  */
  extensions?: readonly string[]
  /**
  What goes after the name: `fileStamp()` (local time) by default, or
  false for none, as for `tpiano-loop`, `tpiano-loop-2`.
  */
  stamp?: string | false
  cwd?: string
  exists?: (file: string) => boolean
}

export type NewExport = {
  /**
  The folder, as a full path. It has been made if it wasn't there.
  */
  folder: string
  /**
  The name the files share, free for every extension: `tbass-pattern-3-
  20261218-093005`, or with `-2` on the end for a second export in the
  same second.
  */
  base: string
  extensions: readonly string[]
  /**
  Where the file with `extension` goes.
  */
  file: (extension: string) => string
}

const newExportIn = (
  folder: string,
  {
    name,
    extensions = ['.wav', '.mid'],
    stamp = fileStamp(),
    exists,
  }: NewExportOptions
): NewExport => {
  const dots = extensions.map((extension) => dotted(extension))
  const base = freeBase(
    folder,
    stamp === false ? name : `${name}-${stamp}`,
    dots,
    exists
  )
  return {
    folder,
    base,
    extensions: dots,
    file: (extension) => path.join(folder, `${base}${dotted(extension)}`),
  }
}

/**
Get an export key's files ready: the export folder, made if it isn't there,
and a name in it that no file has for any of the extensions. The name is
free when it is picked; write each file so that one made since is still
never written over: the WAV with `exportWav` and `replace: false`, the
rest with `{flag: 'wx'}`. Say it worked with `savedText`, or why not with
`nothingSavedText`.

```ts
const target = await newExport({
  folder: settings.exportFolder,
  name: `tbass-pattern-${bank.current + 1}`,
})
const wav = target.file('.wav')
try {
  await exportWav(wav, render, { sampleRate: 44_100, replace: false })
} catch (error) {
  return nothingSavedText(error, { file: wav }) // "… is there already; nothing was saved"
}

await fs.promises.writeFile(target.file('.mid'), mid, { flag: 'wx' })
return savedText(target) // "Saved tbass-pattern-1-20261218-093005.wav and .mid in ~/Music"
```
*/
export const newExport = async (
  options: NewExportOptions
): Promise<NewExport> => {
  const folder = exportFolder(options.folder, options.cwd)
  await fs.promises.mkdir(folder, { recursive: true })
  return newExportIn(folder, options)
}

/**
The same as `newExport`, on the main thread, for a command-line export.
*/
export const newExportSync = (options: NewExportOptions): NewExport => {
  const folder = exportFolder(options.folder, options.cwd)
  fs.mkdirSync(folder, { recursive: true })
  return newExportIn(folder, options)
}

export type SavedTextOptions = {
  /**
  The window's width, so the line fits: `process.stdout.columns`, else 80.
  */
  columns?: number
  /**
  The home folder, shown as `~`.
  */
  home?: string
}

/**
What an export says once its files are written: `Saved
tbass-pattern-1-20261218-093005.wav and .mid in ~/Music/tbass`. The folder
is shortened in the middle where the line is too narrow for it, so the
line keeps its start and the folder's own name.
*/
export const savedText = (
  {
    base,
    extensions,
    folder,
  }: Pick<NewExport, 'base' | 'extensions' | 'folder'>,
  { columns = process.stdout.columns ?? 80, home }: SavedTextOptions = {}
): string => {
  const [first = '', ...rest] = extensions
  const others =
    rest.length === 0
      ? ''
      : rest.length === 1
        ? ` and ${rest[0]!}`
        : `, ${rest.slice(0, -1).join(', ')} and ${rest.at(-1)!}`
  const before = `Saved ${base}${first}${others} in `
  // The message line's padding takes two cells.
  const room = Math.max(12, columns - 2 - cellWidth(before))
  return `${before}${shortPath(folder, room, home === undefined ? {} : { home })}`
}

export type ExportTargetOptions = {
  /**
  The file named on the command line, if one was. It starts from `cwd`.
  */
  named?: string
  /**
  Write over a named file that's there already.
  */
  force?: boolean
  /**
  The `exportFolder` setting, for an export with no file named.
  */
  folder?: string
  /**
  The name for an export with no file named, before its stamp.
  */
  name: string
  /**
  The extension for an export with no file named. `.wav` by default.
  */
  extension?: string
  /**
  As for `newExport`: `fileStamp()` by default, or false for none.
  */
  stamp?: string | false
  cwd?: string
  exists?: (file: string) => boolean
}

export type ExportTarget = {
  file: string
  /**
  A file was named on the command line.
  */
  named: boolean
  /**
  Write over the file: it was named, and `force` was given.
  */
  replace: boolean
}

/**
Where an `export` command writes, the same in every app:

- A file named: that path, from the folder the command was run in. One
  that's there already is refused without `force`.
- No file named: `name`, its stamp and `extension` in the export folder
  (the `exportFolder` setting, else the folder the command was run in),
  with `-2` and so on when that's taken. Nothing is refused, since the
  name wasn't the user's.

Returns the target, or the problem to stop with. Write it with
`writeExportFile`, which makes the export folder when it's needed.
*/
export const exportTarget = ({
  named,
  force = false,
  folder,
  name,
  extension = '.wav',
  stamp = fileStamp(),
  cwd = process.cwd(),
  exists = fs.existsSync,
}: ExportTargetOptions): ExportTarget | { problem: string } => {
  if (named !== undefined) {
    const file = path.resolve(cwd, named)
    return !force && exists(file)
      ? { problem: `${file} already exists. Add --force to replace it.` }
      : { file, named: true, replace: force }
  }

  const where = exportFolder(folder, cwd)
  const base = freeBase(
    where,
    stamp === false ? name : `${name}-${stamp}`,
    [extension],
    exists
  )
  return {
    file: path.join(where, `${base}${dotted(extension)}`),
    named: false,
    replace: false,
  }
}

/**
Write an export to its target: the export folder is made first when no file
was named, and a file already there is written over only when `replace` is
set.
*/
export const writeExportFile = (
  { file, named, replace }: ExportTarget,
  data: string | Uint8Array
): void => {
  if (!named) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
  }

  fs.writeFileSync(file, data, { flag: replace ? 'w' : 'wx' })
}
