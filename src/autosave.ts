import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'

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
  try {
    const handle = fs.openSync(temporary, 'w')
    try {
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
never throws from its timer: a failure goes to `onError`.
*/
export class Autosaver {
  private timer: unknown
  private last: string | Uint8Array | undefined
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
  Something changed: save within `delay`.
  */
  change(): void {
    if (this.closed || this.timer !== undefined) {
      return
    }

    this.timer = this.timers.set(() => {
      this.timer = undefined
      this.flush()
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
    this.last = copy(content)
    this.failure = undefined
  }

  /**
  Save now if there's something new. Returns the file written, or undefined
  when nothing was written or the save failed.
  */
  flush(): string | undefined {
    this.cancel()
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
    return file
  }

  /**
  Stop without saving.
  */
  stop(): void {
    this.cancel()
    this.closed = true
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
