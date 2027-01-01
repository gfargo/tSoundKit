/**
A bounded undo history for things recorded one at a time, like loop notes or
drum hits, so each app can take them back newest first with the same budget
and the same flag, and bring back what it took back.
*/

/**
How many recorded things can be taken back one at a time, unless the user
says otherwise.
*/
export const DEFAULT_UNDO_STEPS = 50

/**
Most things an undo history can keep.
*/
export const MAX_UNDO_STEPS = 1000

/**
Why an undo budget can't be used, worded to follow its name, or nothing when
it is fine. Works as a check for `loadSettings`.
*/
export const undoBudgetReason = (value: number): string | undefined =>
  Number.isSafeInteger(value) && value >= 0 && value <= MAX_UNDO_STEPS
    ? undefined
    : `must be a whole number from 0 to ${MAX_UNDO_STEPS}`

/**
Checks an undo budget flag. Returns why it can't be used, or nothing when it
is fine.
*/
export const undoBudgetProblem = (
  value: number,
  flag = 'undo'
): string | undefined => {
  const reason = undoBudgetReason(value)
  return reason === undefined ? undefined : `--${flag} ${reason}`
}

/**
Brings a budget into range: a whole number from 0 to MAX_UNDO_STEPS.
*/
export const clampUndoBudget = (value: number): number =>
  Number.isFinite(value)
    ? Math.min(MAX_UNDO_STEPS, Math.max(0, Math.floor(value)))
    : DEFAULT_UNDO_STEPS

export type TakeBackOptions<T> = {
  /**
  Take back (or bring back) only an item this accepts, such as one on the
  selected track. Items it turns down stay where they are.
  */
  matches?: (item: T) => boolean
  /**
  Items that no longer exist, or can't come back, dropped on the way.
  */
  isGone?: (item: T) => boolean
}

/**
The newest item in `items` that `matches` accepts, removed from it, dropping
gone items on the way.
*/
const takeNewest = <T>(
  items: T[],
  { matches, isGone }: TakeBackOptions<T>
): T | undefined => {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!
    if (isGone?.(item)) {
      items.splice(index, 1)
      continue
    }

    if (!matches || matches(item)) {
      items.splice(index, 1)
      return item
    }
  }

  return undefined
}

/**
Keeps the newest `budget` items, oldest first, and the items taken back
since the last one was added, so they can be brought back. A budget of 0
keeps nothing, which turns one-at-a-time undo off.
*/
export class UndoHistory<T> {
  readonly budget: number
  private items: T[] = []
  private takenBack: T[] = []

  constructor(budget = DEFAULT_UNDO_STEPS) {
    this.budget = clampUndoBudget(budget)
  }

  /**
  How many items can be taken back.
  */
  get size(): number {
    return this.items.length
  }

  /**
  How many taken-back items can be brought back.
  */
  get redoSize(): number {
    return this.takenBack.length
  }

  /**
  Remember a newly recorded item, dropping the oldest past the budget. What
  was taken back before it can no longer be brought back.
  */
  add(item: T): void {
    if (this.budget === 0) {
      return
    }

    this.takenBack = []
    this.items.push(item)
    if (this.items.length > this.budget) {
      this.items.splice(0, this.items.length - this.budget)
    }
  }

  /**
  The newest item `matches` accepts, left where it is.
  */
  newest(matches: (item: T) => boolean = () => true): T | undefined {
    return this.items.findLast((item) => matches(item))
  }

  /**
  Remove and return the newest item, or the newest one `matches` accepts.
  Returns nothing when there is none left to take back. `bringBack` returns
  it again.
  */
  takeBack(options: TakeBackOptions<T> = {}): T | undefined {
    const item = takeNewest(this.items, options)
    if (item !== undefined) {
      this.takenBack.push(item)
    }

    return item
  }

  /**
  Return the item taken back last, or the last one `matches` accepts, and
  put it back in the history, so it can be taken back again. Returns nothing
  when nothing taken back is left, or since a new item was added. `isGone`
  here is for items that can no longer come back, such as notes on a layer
  that was taken back since.
  */
  bringBack(options: TakeBackOptions<T> = {}): T | undefined {
    const item = takeNewest(this.takenBack, options)
    if (item !== undefined) {
      this.items.push(item)
    }

    return item
  }

  /**
  Drop items that went some other way, such as with a whole layer. Returns
  those that could still be taken back, oldest first, to `add` again if what
  they went with comes back.
  */
  forget(isGone: (item: T) => boolean): T[] {
    const gone = new Set(this.items.filter((item) => isGone(item)))
    this.items = this.items.filter((item) => !gone.has(item))
    this.takenBack = this.takenBack.filter((item) => !isGone(item))
    return [...gone]
  }

  clear(): void {
    this.items = []
    this.takenBack = []
  }
}

/**
The keys an app takes back and brings back with, to name in its messages.
*/
export type UndoKeys = {
  /**
  Default `Backspace`.
  */
  takeBack?: string
  /**
  Default `Ctrl+Y`.
  */
  bringBack?: string
}

/**
What to say once `what` (such as "the loop") is cleared, so every app says
that a clear can be taken back, and with which key.
*/
export const clearedMessage = (
  what: string,
  { takeBack = 'Backspace' }: UndoKeys = {}
): string => `Cleared ${what} · ${takeBack} brings it back`

/**
What to say once a clear of `what` is taken back.
*/
export const unclearedMessage = (
  what: string,
  { bringBack = 'Ctrl+Y' }: UndoKeys = {}
): string => `Brought back ${what} · ${bringBack} clears it again`
