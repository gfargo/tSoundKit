/**
Wait `ms` milliseconds.
*/
export const delay = async (ms = 0): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
Wait one turn of the event loop, for work queued with `setImmediate` or a
promise that has already settled.
*/
export const nextTurn = async (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

export type EventuallyOptions = {
  /**
  How long to keep trying, in ms. Default 2000.
  */
  ms?: number
  /**
  How long to wait between tries, in ms. Default 10.
  */
  every?: number
}

/**
Whether `check` comes true within `ms`, trying every `every` ms. The time
is counted as the waits asked for, not by the clock: on a busy machine
every timer comes late, the app's own timers and renders with them, so a
deadline on the clock can run out before the app has had its turn.

```ts
t.true(await eventually(() => lastFrame()?.includes('Saved') === true))
```
*/
export const eventually = async (
  check: () => boolean | undefined,
  { ms = 2000, every = 10 }: EventuallyOptions = {}
): Promise<boolean> => {
  for (let waited = 0; check() !== true && waited < ms; waited += every) {
    // eslint-disable-next-line no-await-in-loop -- one try after another
    await delay(every)
  }

  return check() === true
}

/**
Whether the frame `frame` gives comes to show `text` (or match it) within
`ms`, as `eventually` counts it.

```ts
t.true(await shows(lastFrame, 'tdrums joined in time'))
```
*/
export const shows = async (
  frame: () => string | undefined,
  text: string | RegExp,
  options: EventuallyOptions = {}
): Promise<boolean> =>
  eventually(() => {
    const now = frame() ?? ''
    return typeof text === 'string' ? now.includes(text) : text.test(now)
  }, options)
