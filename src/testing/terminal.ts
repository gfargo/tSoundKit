import { EventEmitter } from 'node:events'
import { stripVTControlCharacters } from 'node:util'

/**
`text` without its colours, styles and other escape codes.
*/
export const plain = (text = ''): string => stripVTControlCharacters(text)

/**
A terminal screen of a set size, for Ink's `stdout`: it keeps every frame
drawn, and `resize` changes its size as a terminal window would.
*/
// eslint-disable-next-line unicorn/prefer-event-target -- Ink listens as on Node's streams
export class FakeScreen extends EventEmitter {
  // eslint-disable-next-line @typescript-eslint/naming-convention, @typescript-eslint/class-literal-property-style -- Node's name, read as a field
  readonly isTTY = true
  readonly frames: string[] = []

  constructor(
    public columns = 80,
    public rows = 24
  ) {
    super()
  }

  /**
  The last frame drawn, with its escape codes; empty before the first.
  */
  get last(): string {
    return this.frames.at(-1) ?? ''
  }

  /**
  How many frames were drawn.
  */
  get written(): number {
    return this.frames.length
  }

  write = (frame: string): boolean => {
    this.frames.push(frame)
    return true
  }

  resize(columns: number, rows: number): void {
    this.columns = columns
    this.rows = rows
    this.emit('resize')
  }
}

/**
A keyboard for Ink's `stdin`, in raw mode as a terminal would be: `write`
sends what a key would, such as `'a'`, `'\r'` or `kittyKey('a', 'release')`.
*/
// eslint-disable-next-line unicorn/prefer-event-target -- Ink listens as on Node's streams
export class FakeKeys extends EventEmitter {
  // eslint-disable-next-line @typescript-eslint/naming-convention, @typescript-eslint/class-literal-property-style -- Node's name, read as a field
  readonly isTTY = true
  private readonly pending: string[] = []

  setEncoding(): void {
    // Always text.
  }

  setRawMode(): void {
    // Always raw.
  }

  resume(): void {
    // Always flowing.
  }

  pause(): void {
    // Never paused.
  }

  ref(): void {
    // Nothing to hold.
  }

  unref(): void {
    // Nothing to let go.
  }

  // Ink reads until the stream gives null, as Node's streams do.
  // eslint-disable-next-line @typescript-eslint/no-restricted-types
  read = (): string | null => this.pending.shift() ?? null

  write = (data: string): void => {
    this.pending.push(data)
    this.emit('readable')
    this.emit('data', data)
  }

  /**
  The same as `write`.
  */
  press(data: string): void {
    this.write(data)
  }
}

/**
Make a test terminal's `stdout` this size and tell Ink, as a window being
resized would: for `render` from ink-testing-library, whose screen has no
size of its own. Without `rows`, the height stays as it is (24 if unset).

```ts
const app = render(<App />)
resize(app.stdout, 60, 20)
```
*/
export const resize = (
  stdout: NodeJS.EventEmitter,
  columns: number,
  rows: number = (stdout as { rows?: number }).rows ?? 24
): void => {
  Object.defineProperties(stdout, {
    columns: { value: columns, configurable: true, writable: true },
    rows: { value: rows, configurable: true, writable: true },
  })
  stdout.emit('resize')
}
