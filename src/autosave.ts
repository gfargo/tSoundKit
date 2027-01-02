import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import { fileStamp } from './midi.js'
import { fileReason } from './text.js'

/**
Save as you go: write a file a moment after the work changes, and once more
on quit, so a crash or a closed terminal loses a second of work at most.
*/

/**
Where a write to a path lands: the file at the end of any symbolic links,
so a settings file kept in a dotfiles folder and linked into place stays a
link and its target gets the new content. A link to a file that doesn't
exist yet lands on that file. A path that doesn't exist is used as it is.
*/
const writeTarget = (file: string): string => {
  let current = file
  // Links that point at each other are refused by realpath as a loop; this
  // only stops a chain of missing targets from going on for ever.
  for (let hops = 0; hops < 40; hops++) {
    try {
      return fs.realpathSync(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }

    let link: string
    try {
      link = fs.readlinkSync(current)
    } catch {
      // Not a link, or not there at all: write the path itself.
      return current
    }

    current = path.resolve(path.dirname(current), link)
  }

  return current
}

/**
The same as writeTarget, without holding up the main thread.
*/
const writeTargetAsync = async (file: string): Promise<string> => {
  let current = file
  for (let hops = 0; hops < 40; hops++) {
    try {
      // eslint-disable-next-line no-await-in-loop -- one link leads to the next
      return await fs.promises.realpath(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }

    let link: string
    try {
      // eslint-disable-next-line no-await-in-loop -- one link leads to the next
      link = await fs.promises.readlink(current)
    } catch {
      return current
    }

    current = path.resolve(path.dirname(current), link)
  }

  return current
}

/**
The permissions of the file a write will replace, so a private file stays
private, or undefined when there's no file yet. The last three octal
digits of the mode are the read, write and run bits.
*/
const modeOf = (stats: fs.Stats | undefined): number | undefined =>
  stats === undefined ? undefined : stats.mode % 0o1000

/**
Write a file in one step: to a temporary file in the same folder, flushed
to disk, then renamed over the old one, so a crash leaves the old file or
the new one and never half of either. Makes the folder if needed. A
symbolic link is kept, and the file it points to is the one replaced.
*/
export const writeFileAtomic = (
  file: string,
  data: string | Uint8Array
): void => {
  const target = writeTarget(file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  const mode = modeOf(fs.statSync(target, { throwIfNoEntry: false }))
  try {
    const handle = fs.openSync(temporary, 'w', mode)
    try {
      if (mode !== undefined) {
        // The umask, or a temporary file left from before, can differ.
        fs.fchmodSync(handle, mode)
      }

      fs.writeFileSync(handle, data)
      fs.fsyncSync(handle)
    } finally {
      fs.closeSync(handle)
    }

    fs.renameSync(temporary, target)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}

let temporaries = 0

/**
The same as writeFileAtomic, without holding up the main thread, for a save the app
starts itself, such as a song or a kit saved with a key, while the sound
plays on: every step, the rename too, is done in the background. Two of
these to the same file at once may land in either order; let one finish
before starting the next (`Autosaver` does this for its own saves).
*/
export const writeFileAtomicAsync = async (
  file: string,
  data: string | Uint8Array
): Promise<void> => {
  const target = await writeTargetAsync(file)
  const temporary = temporaryFor(target)
  await writeTemporary(temporary, data, target)
  try {
    await fs.promises.rename(temporary, target)
  } catch (error) {
    await fs.promises.rm(temporary, { force: true })
    throw error
  }
}

/**
Error codes of a disk that can't make hard links (FAT, exFAT, some network
shares), where `writeFileNewAsync` copies instead.
*/
const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'])

/**
Write a new file, in the background, and never write over one that's
there: the content goes to a temporary file beside it and is flushed to
disk, then hard-linked into place, which fails if the name is taken, even
by a file made a moment ago by another app. The file appears whole or not
at all, and the temporary file is removed either way. On a disk without
hard links it is copied into place instead, which still refuses a file
that's there. Rejects with an `EEXIST` error when the file is there.
*/
export const writeFileNewAsync = async (
  file: string,
  data: string | Uint8Array
): Promise<void> => {
  const temporary = temporaryFor(file)
  await writeTemporary(temporary, data, file)
  try {
    try {
      await fs.promises.link(temporary, file)
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === undefined || !NO_LINKS.has(code)) {
        throw error
      }

      await fs.promises.copyFile(temporary, file, fs.constants.COPYFILE_EXCL)
    }
  } finally {
    await fs.promises.rm(temporary, { force: true })
  }
}

/**
A temporary file of its own for a save written in the background.
*/
const temporaryFor = (file: string): string =>
  `${file}.${process.pid}.${++temporaries}.tmp`

const discard = (temporary: string | undefined): void => {
  if (temporary === undefined) {
    return
  }

  try {
    fs.rmSync(temporary, { force: true })
  } catch {
    // Only a stray temporary file is left.
  }
}

/**
The slow part of writeFileAtomic, off the main thread: the new content is
written to `temporary` in the folder of the file it will replace and
flushed to disk in the background, so a disk that's slow to answer doesn't
hold up the sound.
*/
const writeTemporary = async (
  temporary: string,
  data: string | Uint8Array,
  target: string
): Promise<void> => {
  await fs.promises.mkdir(path.dirname(temporary), { recursive: true })
  const mode = modeOf(await fs.promises.stat(target).catch(() => undefined))
  try {
    const handle = await fs.promises.open(temporary, 'w', mode)
    try {
      if (mode !== undefined) {
        await handle.chmod(mode)
      }

      await handle.writeFile(data)
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch (error) {
    await fs.promises.rm(temporary, { force: true })
    throw error
  }
}

export type SaveTimers = {
  set: (callback: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

const defaultTimers: SaveTimers = {
  set(callback, ms) {
    const timer = setTimeout(callback, ms)
    // A save waiting to happen doesn't keep the app running; close() saves.
    timer.unref()
    return timer
  },
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout)
  },
}

export type AutosaveOptions = {
  /**
  Where to save. A function is asked at each save, for work whose file can
  change, such as a song that's renamed.
  */
  file: string | (() => string)
  /**
  What to write, asked at each save. Undefined means there's nothing worth
  a file yet, such as a song with no notes, and nothing is written.
  */
  content: () => string | Uint8Array | undefined
  /**
  How long after a change to save, in milliseconds. The first change starts
  the wait and later ones ride along with it, so steady playing still saves
  this often. Default 1000.
  */
  delay?: number
  /**
  What's in the file already, so opening it and changing nothing doesn't
  write it again.
  */
  saved?: string | Uint8Array
  /**
  Told of each save, with the file and how many saves there have been.
  */
  onSave?: (file: string, saves: number) => void
  /**
  Told when a save fails, with the file when it got as far as choosing one.
  The saver keeps going: the next change tries again, and so does close().
  */
  onError?: (error: Error, file: string | undefined) => void
  timers?: SaveTimers
}

const same = (
  a: string | Uint8Array | undefined,
  b: string | Uint8Array | undefined
): boolean =>
  typeof a === 'string' || typeof b === 'string'
    ? a === b
    : a !== undefined && b !== undefined && Buffer.from(a).equals(b)

// A copy, in case the app reuses the array it handed over.
const copy = (
  content: string | Uint8Array | undefined
): string | Uint8Array | undefined =>
  typeof content === 'string' ? content : content && new Uint8Array(content)

/**
Saves a moment after each change, writes nothing that's already saved, and
never throws from its timer: a failure goes to `onError`. Saves from the
timer are written and flushed to disk in the background, one at a time, so
the app's main thread (and the sound it keeps playing) never waits on the
disk; `flush()` and `close()` save right away.
*/
export class Autosaver {
  private timer: unknown
  /**
  A save from the timer is being written in the background.
  */
  private writing: Promise<void> | undefined
  /**
  The temporary file that save is being written to.
  */
  private temporary: string | undefined
  /**
  The timer went off again while that save was being written.
  */
  private again = false
  /**
  Counts saves and resets made on the main thread. A save from the timer
  that finishes writing after one of them is out of date and is dropped.
  */
  private generation = 0
  private last: string | Uint8Array | undefined
  /**
  The file the last save from the background wrote.
  */
  private written: string | undefined
  private closed = false
  private count = 0
  private failure: Error | undefined
  private readonly options: AutosaveOptions
  private readonly delay: number
  private readonly timers: SaveTimers

  constructor(options: AutosaveOptions) {
    this.options = options
    this.delay = options.delay ?? 1000
    this.timers = options.timers ?? defaultTimers
    this.last = copy(options.saved)
  }

  /**
  How many times it has written the file.
  */
  get saves(): number {
    return this.count
  }

  /**
  A save is waiting for its moment.
  */
  get pending(): boolean {
    return this.timer !== undefined
  }

  /**
  What went wrong with the last save, or undefined once one works.
  */
  get problem(): Error | undefined {
    return this.failure
  }

  /**
  Resolves once no save from the timer is being written in the background.
  It never rejects: a failure goes to `onError`.
  */
  async settled(): Promise<void> {
    while (this.writing !== undefined) {
      // eslint-disable-next-line no-await-in-loop -- one save follows another
      await this.writing
    }
  }

  /**
  Save now if there's something new, in the background, as a save from the
  timer is: for a save key that shouldn't hold up the sound. Resolves with
  the file written, or undefined when nothing was written or the save
  failed (which goes to `onError`, as from the timer). Use `flush()` or
  `close()` on quit, which finish before they return.
  */
  async save(): Promise<string | undefined> {
    if (this.closed) {
      return undefined
    }

    this.cancel()
    const before = this.count
    this.saveInBackground()
    await this.settled()
    return this.count > before ? this.written : undefined
  }

  /**
  Something changed: save within `delay`.
  */
  change(): void {
    if (this.closed || this.timer !== undefined) {
      return
    }

    this.timer = this.timers.set(() => {
      this.timer = undefined
      this.saveInBackground()
    }, this.delay)
  }

  /**
  What's on disk is now `content`, such as a file the app just opened: the
  next save writes only once the work differs from it, so opening a file
  and changing nothing doesn't write it again. Drops a save that was
  waiting, and the problem from the last one, since both were about the
  work that's been replaced; call `flush()` first to keep that work.
  Undefined means nothing is saved yet, so the next change is written.
  */
  markSaved(content: string | Uint8Array | undefined): void {
    this.cancel()
    this.generation++
    this.last = copy(content)
    this.failure = undefined
  }

  /**
  Save now if there's something new, on the main thread. A save from the
  timer still being written is dropped, since this one is newer. Returns
  the file written, or undefined when nothing was written or the save
  failed.
  */
  flush(): string | undefined {
    this.cancel()
    this.generation++
    let file: string | undefined
    try {
      const content = this.options.content()
      if (content === undefined || same(content, this.last)) {
        return undefined
      }

      file =
        typeof this.options.file === 'string'
          ? this.options.file
          : this.options.file()
      writeFileAtomic(file, content)
      this.last = copy(content)
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error))
      const tried = file
      this.failure = failure
      this.report(() => this.options.onError?.(failure, tried))
      return undefined
    }

    const written = file
    this.failure = undefined
    this.count++
    this.report(() => this.options.onSave?.(written, this.count))
    return written
  }

  /**
  Save what's left and stop: later changes are ignored. Returns the file
  written, if any. Call it on quit, and on the signals that close the app.
  */
  close(): string | undefined {
    if (this.closed) {
      return undefined
    }

    const file = this.flush()
    this.closed = true
    // A save from the timer may be half written; the process may end now.
    discard(this.temporary)
    return file
  }

  /**
  Stop without saving.
  */
  stop(): void {
    this.cancel()
    this.generation++
    this.closed = true
    discard(this.temporary)
  }

  /**
  Start a save in the background, or have the one being written followed by
  another, so saves never overlap and the newest work is the last written.
  */
  private saveInBackground(): void {
    if (this.writing !== undefined) {
      this.again = true
      return
    }

    const run = async (): Promise<void> => {
      try {
        do {
          this.again = false
          // eslint-disable-next-line no-await-in-loop -- one save at a time
          await this.writeInBackground()
        } while (this.again && !this.closed)
      } finally {
        this.writing = undefined
      }
    }

    this.writing = run()
  }

  private async writeInBackground(): Promise<void> {
    const { generation } = this
    let file: string | undefined
    let content: string | Uint8Array | undefined
    try {
      // A copy, since the app may change its array while it's written.
      content = copy(this.options.content())
      if (content === undefined || same(content, this.last)) {
        return
      }

      file =
        typeof this.options.file === 'string'
          ? this.options.file
          : this.options.file()
      const target = await writeTargetAsync(file)
      this.temporary = temporaryFor(target)
      await writeTemporary(this.temporary, content, target)
      if (generation !== this.generation) {
        // Saved or reset on the main thread meanwhile: this is out of date.
        return
      }

      // Only this rename, a quick change to the folder, is on the main
      // thread, so a save from flush() or close() can't land between the
      // check above and the rename and then be overwritten.
      fs.renameSync(this.temporary, target)
      this.temporary = undefined
    } catch (error) {
      if (generation !== this.generation) {
        return
      }

      const failure = error instanceof Error ? error : new Error(String(error))
      const tried = file
      this.failure = failure
      this.report(() => this.options.onError?.(failure, tried))
      return
    } finally {
      discard(this.temporary)
      this.temporary = undefined
    }

    const written = file
    this.written = file
    this.last = content
    this.failure = undefined
    this.count++
    this.report(() => this.options.onSave?.(written, this.count))
  }

  private cancel(): void {
    if (this.timer === undefined) {
      return
    }

    this.timers.clear(this.timer)
    this.timer = undefined
  }

  // A listener that throws mustn't turn a save into a crash from a timer.
  private report(callback: () => void): void {
    try {
      callback()
    } catch {
      // Saving went fine or failed already; the listener's own trouble is its own.
    }
  }
}

/**
Copy a file aside before anything is saved over it, under a name that is
never used twice: `bank.json` goes to `bank.broken-20261218-093005.json`
(local time), then `bank.broken-20261218-093005-2.json` and so on, so a
second broken file never replaces the copy of the first. Returns the
copy's path. Throws when the copy can't be made, such as on a full disk or
in a folder that can't be written.
*/
export const keepAside = (file: string, now: Date = new Date()): string => {
  const extension = path.extname(file)
  const stem = file.slice(0, file.length - extension.length)
  const stamp = fileStamp(now)
  for (let count = 1; ; count++) {
    const aside = `${stem}.broken-${stamp}${count === 1 ? '' : `-${count}`}${extension}`
    try {
      fs.copyFileSync(file, aside, fs.constants.COPYFILE_EXCL)
      return aside
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }
  }
}

export type LoadSavedFileOptions<T> = {
  /**
  Read the work from the file's text, which comes without a byte order
  mark. Throws, with the reason as its message, when the text isn't work
  this app can read.
  */
  parse: (text: string) => T
  /**
  The work to start with when there's no file, or one that can't be used.
  */
  fresh: () => T
  /**
  The work as the app saves it, so `saved` can be given to `Autosaver` and
  opening a file and changing nothing doesn't write it again.
  */
  serialize?: (value: T) => string
  /**
  Whether the text was saved by a newer version of the app. Such a file is
  left as it is and never saved over, since saving would lose what this
  version doesn't know.
  */
  newer?: (text: string) => boolean
  /**
  What the file holds, for the problem's wording: `patterns` gives
  "Couldn't read the patterns in bank.json".
  */
  what: string
  /**
  The app's name, such as `tBass`, for the problem's wording.
  */
  app: string
  /**
  How to open another file, such as `--bank`, for the wording of a file
  from a newer version: "…, or use --bank to open another file".
  */
  other?: string
  /**
  The clock, for the name of the copy kept aside. `new Date()` by default.
  */
  now?: () => Date
}

export type LoadedFile<T> = {
  /**
  The work in the file, or `fresh()` when there was none that could be used.
  */
  value: T
  /**
  The work didn't come from the file: there was none, or it couldn't be used.
  */
  isNew: boolean
  /**
  What went wrong, as a line to show, when something did. It starts with
  what happened and what became of the file, in a few words, and goes on
  with the file's full path and the reason, so a narrow line cut at its
  end still says what matters: "Couldn't read the patterns; the old file
  is kept aside as bank.broken-20261218-093005.json, and tBass started
  fresh. /home/me/.config/tbass/bank.json: Unexpected token o".
  */
  problem?: string
  /**
  The problem in a few words, without paths, for a narrow window: give it
  as the `short` of a `MessageBoard` problem or notice. Always under 80
  columns for a short `what` and `app`: "Couldn't read the patterns; the
  old file is kept aside".
  */
  short?: string
  /**
  Never write over the file: it is there but couldn't be read, couldn't be
  copied aside, or is from a newer version. Have `Autosaver`'s `content`
  return undefined while this is set.
  */
  keep: boolean
  /**
  The file was saved by a newer version of the app (see `newer`).
  */
  newer?: boolean
  /**
  Where the unreadable file was copied, when it was.
  */
  backup?: string
  /**
  The work as `serialize` writes it, for `Autosaver`'s `saved`, when it came
  from the file and `serialize` was given.
  */
  saved?: string
}

/**
A reason, without the full stop it may end with, to go mid-sentence.
*/
const reasonText = (reason: string): string => reason.trim().replace(/\.$/v, '')

export type NewerFileWords = {
  /**
  What the file holds, such as `patterns`.
  */
  what: string
  /**
  The app's name, such as `tDrums`.
  */
  app: string
  /**
  How to open another file, such as `--bank`.
  */
  other?: string
  /**
  The app stops rather than starting fresh, as a command or an app that
  won't run without its file would: the long text then ends "tDrums
  stopped and left /home/me/bank.json as it is." in place of "started
  fresh and won't save over". The short text is the same either way.
  */
  stops?: boolean
}

/**
What an app says about a file saved by a newer version of it, the same in
every app, long and short: "A newer tDrums saved the patterns; update
tDrums to open the file, or use --bank to open another file. tDrums
started fresh and won't save over /home/me/bank.json." and "A newer tDrums
saved the patterns; update tDrums to open the file". `loadSavedFile` says
this when `newer` is true. An app that stops instead, as a command would,
passes `stops: true`: "… tDrums stopped and left /home/me/bank.json as it
is."
*/
export const newerFileText = (
  file: string,
  { what, app, other, stops = false }: NewerFileWords
): { text: string; short: string } => {
  const short = `A newer ${app} saved the ${what}; update ${app} to open the file`
  const another =
    other === undefined ? '' : `, or use ${other} to open another file`
  const then = stops
    ? `${app} stopped and left ${file} as it is.`
    : `${app} started fresh and won't save over ${file}.`
  return {
    text: `${short}${another}. ${then}`,
    short,
  }
}

/**
Read the work an app saves as it goes, such as tBass's patterns or tSynth's
patches, and never lose a file it can't use:

- No file: fresh work, nothing to say.
- A file that can't be read (no permission, a folder, a disk error): fresh
  work, and `keep`, so it isn't saved over.
- A file from a newer version (`newer`): fresh work, and `keep`.
- A file `parse` turns down: it is copied aside with `keepAside` first, so
  saving over it loses nothing. If the copy fails, `keep` is set instead.

A byte order mark, as Notepad and PowerShell 5 write, is taken off first.
`problem` leads with a few words that fit a narrow line and goes on with
the full path; `short` is the few words alone, for a `MessageBoard`.

```ts
const loaded = loadSavedFile(bankFile, {
  parse: parseBank,
  fresh: createBank,
  serialize: serializeBank,
  what: 'patterns',
  app: 'tBass',
})
if (loaded.problem !== undefined) {
  messages.problem(loaded.problem, { short: loaded.short, id: 'patterns' })
}

const saver = new Autosaver({
  file: bankFile,
  content: () => (loaded.keep ? undefined : serializeBank(latest)),
  saved: loaded.saved,
})
```
*/
export const loadSavedFile = <T>(
  file: string,
  {
    parse,
    fresh,
    serialize,
    newer,
    what,
    app,
    other,
    now = () => new Date(),
  }: LoadSavedFileOptions<T>
): LoadedFile<T> => {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { value: fresh(), isNew: true, keep: false }
    }

    return {
      value: fresh(),
      isNew: true,
      keep: true,
      problem: `Couldn't open the ${what}; ${app} started fresh and won't save over the file. ${file}: ${fileReason(error)}.`,
      short: `Couldn't open the ${what}; ${app} won't save over the file`,
    }
  }

  text = text.replace(/^\u{FEFF}/v, '')
  if (newer?.(text)) {
    const words = newerFileText(file, {
      what,
      app,
      ...(other !== undefined && { other }),
    })
    return {
      value: fresh(),
      isNew: true,
      keep: true,
      newer: true,
      problem: words.text,
      short: words.short,
    }
  }

  let reason: string
  try {
    const value = parse(text)
    return {
      value,
      isNew: false,
      keep: false,
      ...(serialize !== undefined && { saved: serialize(value) }),
    }
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error)
  }

  let backup: string
  try {
    backup = keepAside(file, now())
  } catch (error) {
    return {
      value: fresh(),
      isNew: true,
      keep: true,
      problem: `Couldn't read the ${what} or keep the file aside, so ${app} started fresh and won't save over it. ${file}: ${reasonText(reason)}; copying it aside: ${fileReason(error)}.`,
      short: `Couldn't read the ${what}; ${app} won't save over the file`,
    }
  }

  return {
    value: fresh(),
    isNew: true,
    keep: false,
    backup,
    problem: `Couldn't read the ${what}; the old file is kept aside as ${path.basename(backup)}, and ${app} started fresh. ${file}: ${reasonText(reason)}.`,
    short: `Couldn't read the ${what}; the old file is kept aside`,
  }
}

/**
Where a save problem is shown: a `MessageBoard`, or anything with its
`problem` and `resolve`.
*/
export type SaveProblemBoard = {
  problem: (text: string, options?: { id?: string; short?: string }) => void
  resolve: (id: string) => void
}

export type SaveProblemsOptions = {
  /**
  The problem's id on the board. `save` by default.
  */
  id?: string
  /**
  The problem's line, such as `Couldn't save patterns to bank.json: …`.
  */
  text: (error: Error, file: string | undefined) => string
  /**
  A shorter line for a narrow window.
  */
  short?: string | ((error: Error) => string)
  /**
  Told of each save as well, such as to take "not saved" off a header.
  */
  onSave?: (file: string, saves: number) => void
  /**
  Told of each failure as well.
  */
  onError?: (error: Error, file: string | undefined) => void
}

/**
The `onError` and `onSave` for an `Autosaver` that shows a failed save as a
problem until a save works, then resolves it. The saver keeps trying on
each change, so a disk that comes back is saved to again. `board` can be a
function, for a board made after the saver, such as one inside the app's
machine; a failure before it exists isn't shown.

```ts
const saver = new Autosaver({
  file: bankFile,
  content: () => serializeBank(latest),
  ...saveProblems(() => machine.messages, {
    text: (error) => `Couldn't save patterns to ${bankFile}: ${error.message}`,
    short: "Couldn't save the patterns",
  }),
})
```
*/
export const saveProblems = (
  board: SaveProblemBoard | (() => SaveProblemBoard | undefined),
  { id = 'save', text, short, onSave, onError }: SaveProblemsOptions
): Required<Pick<AutosaveOptions, 'onError' | 'onSave'>> => {
  const target = (): SaveProblemBoard | undefined =>
    typeof board === 'function' ? board() : board
  return {
    onError(error, file) {
      const shortText = typeof short === 'function' ? short(error) : short
      target()?.problem(text(error, file), {
        id,
        ...(shortText !== undefined && { short: shortText }),
      })
      onError?.(error, file)
    },
    onSave(file, saves) {
      target()?.resolve(id)
      onSave?.(file, saves)
    },
  }
}
