/**
A bounded undo history for things recorded one at a time, like loop notes or
drum hits, so each app can take them back newest first with the same budget
and the same flag.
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
  Take back only an item this accepts, such as one on the selected track.
  Items it turns down stay in the history.
  */
  matches?: (item: T) => boolean
  /**
  Items that no longer exist, dropped from the history on the way.
  */
  isGone?: (item: T) => boolean
}

/**
Keeps the newest `budget` items, oldest first. A budget of 0 keeps nothing,
which turns one-at-a-time undo off.
*/
export class UndoHistory<T> {
  readonly budget: number
  private items: T[] = []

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
  Remember a newly recorded item, dropping the oldest past the budget.
  */
  add(item: T): void {
    if (this.budget === 0) {
      return
    }

    this.items.push(item)
    if (this.items.length > this.budget) {
      this.items.splice(0, this.items.length - this.budget)
    }
  }

  /**
  Remove and return the newest item, or the newest one `matches` accepts.
  Returns nothing when there is none left to take back.
  */
  takeBack({ matches, isGone }: TakeBackOptions<T> = {}): T | undefined {
    for (let index = this.items.length - 1; index >= 0; index--) {
      const item = this.items[index]!
      if (isGone?.(item)) {
        this.items.splice(index, 1)
        continue
      }

      if (!matches || matches(item)) {
        this.items.splice(index, 1)
        return item
      }
    }

    return undefined
  }

  /**
  Drop items that went some other way, such as with a whole layer.
  */
  forget(isGone: (item: T) => boolean): void {
    this.items = this.items.filter((item) => !isGone(item))
  }

  clear(): void {
    this.items = []
  }
}
