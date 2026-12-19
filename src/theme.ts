import { Buffer } from 'node:buffer'
import process from 'node:process'
import { noColor } from './terminal.js'

/**
The two palettes: `dark`, the terminal colours the apps have always used,
for a dark background, and `light`, for a white or pale one.
*/
export const THEMES = ['dark', 'light'] as const

export type Theme = (typeof THEMES)[number]

/**
The `theme` setting: a palette, or `auto` to pick one from the terminal's
background as the app starts.
*/
export const THEME_SETTINGS = ['auto', 'dark', 'light'] as const

export type ThemeSetting = (typeof THEME_SETTINGS)[number]

/**
What each colour means, so every app draws the same thing the same way.
*/
export type ThemeToken =
  /**
  Plain text that should stand out, such as a name or a value.
  */
  | 'text'
  /**
  Secondary text: hints, metadata, values at their defaults.
  */
  | 'dim'
  /**
  A sounding or lit note.
  */
  | 'note'
  /**
  An accent, a highlighted value or the selected item's mark.
  */
  | 'accent'
  /**
  Recording: REC, overdub, a take being made.
  */
  | 'record'
  /**
  Playing and the playhead.
  */
  | 'playing'
  /**
  Waiting, such as for the next bar or a count-in.
  */
  | 'wait'
  /**
  A muted track or send.
  */
  | 'muted'
  /**
  A problem: no sound, a failed save. Always paired with "!" or words, so
  it reads the same without colour.
  */
  | 'error'
  /**
  The link to tFx.
  */
  | 'link'

export type Palette = Readonly<Record<ThemeToken, string>>

const DARK: Palette = {
  text: 'whiteBright',
  dim: 'gray',
  note: 'whiteBright',
  accent: 'yellowBright',
  record: 'red',
  playing: 'green',
  wait: 'yellow',
  muted: 'gray',
  error: 'redBright',
  link: 'cyan',
}

/**
The light palette: dark enough to read on white (4.5:1 or more).
*/
const LIGHT: Palette = {
  text: 'black',
  dim: '#57606a',
  note: 'black',
  accent: '#7d4e00',
  record: '#a40e26',
  playing: '#116329',
  wait: '#7d4e00',
  muted: '#57606a',
  error: '#a40e26',
  link: '#0a6b7c',
}

/**
The palettes, by theme.
*/
export const PALETTES: Readonly<Record<Theme, Palette>> = {
  dark: DARK,
  light: LIGHT,
}

/**
The light theme's colour for each terminal colour, for text. The plain
colours are dark enough to read on white; the bright ones, used for lit keys
and highlights, are mid-tones that read on white and under black text alike.
These are the ones tDrums, tPiano and tBand used.
*/
const LIGHT_INK: Readonly<Record<string, string>> = {
  red: '#a40e26',
  green: '#116329',
  yellow: '#7d4e00',
  blue: '#0349b4',
  magenta: '#8250df',
  cyan: '#0a6b7c',
  gray: '#57606a',
  grey: '#57606a',
  redBright: '#e03127',
  greenBright: '#28863a',
  yellowBright: '#a16c00',
  blueBright: '#3973dd',
  magentaBright: '#a14dda',
  cyanBright: '#168293',
  // White text, used to stand out on a dark screen, is black on a pale one.
  white: 'black',
  whiteBright: 'black',
}

/**
The light theme's backgrounds, where a colour behind text differs from the
same colour as text: black text goes on the mid-tones, and grey turns pale.
*/
const LIGHT_PAPER: Readonly<Record<string, string>> = {
  red: '#e03127',
  green: '#28863a',
  yellow: '#a16c00',
  blue: '#3973dd',
  magenta: '#a14dda',
  cyan: '#168293',
  whiteBright: '#d0d7de',
  gray: '#d0d7de',
  grey: '#d0d7de',
}

let current: Theme = 'dark'

/**
Draw with this theme from now on. Call it once as the app starts, with the
`theme` setting or what `detectTheme` found.
*/
export const setTheme = (theme: Theme): void => {
  current = theme
}

export const currentTheme = (): Theme => current

/**
A token's colour in the current theme, or `undefined` under `NO_COLOR`, so
it can go straight into any Ink `color` prop.
*/
export const color = (token: ThemeToken): string | undefined =>
  noColor ? undefined : PALETTES[current][token]

/**
A terminal colour (`red`, `cyanBright`…) for text, in the current theme:
the same in the dark theme, a darker one that reads on white in the light.
For an app's own colours, such as a track's, that have no token.
*/
export const ink = <C extends string | undefined>(name: C): C | string =>
  current === 'light' && name !== undefined ? (LIGHT_INK[name] ?? name) : name

/**
A terminal colour for a background, in the current theme.
*/
export const paper = <C extends string | undefined>(name: C): C | string =>
  current === 'light' && name !== undefined
    ? (LIGHT_PAPER[name] ?? LIGHT_INK[name] ?? name)
    : name

/**
The theme `COLORFGBG` says the terminal has, as rxvt, Konsole and some
others set it: `fg;bg` or `fg;default;bg`, in the 16 terminal colours.
Colour 7 (white) and 9-15 are pale backgrounds. `undefined` when it isn't
set or can't be read.
*/
export const themeFromColorFgBg = (
  value: string | undefined
): Theme | undefined => {
  const last = value?.split(';').at(-1)
  if (last === undefined || !/^\d+$/v.test(last)) {
    return undefined
  }

  const background = Number(last)
  return background === 7 || (background >= 9 && background <= 15)
    ? 'light'
    : 'dark'
}

/**
How light an `rgb:rrrr/gggg/bbbb` colour is, 0 to 1, as the terminal
reports its background in reply to OSC 11. Each part has 1 to 4 hex
digits. `undefined` when it can't be read.
*/
export const backgroundLightness = (reply: string): number | undefined => {
  const match =
    /rgba?:(?<r>[\da-f]{1,4})\/(?<g>[\da-f]{1,4})\/(?<b>[\da-f]{1,4})/iv.exec(
      reply
    )
  if (!match?.groups) {
    return undefined
  }

  const part = (hex: string) =>
    Number.parseInt(hex, 16) / (16 ** hex.length - 1)
  const { r, g, b } = match.groups
  // Relative luminance, from sRGB.
  const linear = (value: number) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  return (
    0.2126 * linear(part(r!)) +
    0.7152 * linear(part(g!)) +
    0.0722 * linear(part(b!))
  )
}

/**
The background reply, OSC 11, and the reply to the device-attributes
query (DA1) that every terminal answers, sent after it: when DA1's comes
first, no background reply is on its way.
*/
// eslint-disable-next-line no-control-regex, regexp/no-control-character -- the replies are escape sequences
const OSC_11_REPLY = /\u{1B}\]11;(?<color>[^\u{7}\u{1B}]*)(?:\u{7}|\u{1B}\\)/v
// eslint-disable-next-line no-control-regex, regexp/no-control-character -- as above
const DA1_REPLY = /\u{1B}\[\?[\d;]*c/v

/**
What the terminal has said so far, in reply to the background and device
attributes queries: the background's lightness once it has come, `false`
once the device attributes came first (no background is coming), or
`undefined` while waiting. Exported for tests.
*/
export const readBackgroundReply = (
  received: string
): false | { readonly lightness: number | undefined } | undefined => {
  const osc = OSC_11_REPLY.exec(received)
  const da1 = DA1_REPLY.exec(received)
  if (osc && (!da1 || osc.index < da1.index)) {
    return { lightness: backgroundLightness(osc.groups!['color'] ?? '') }
  }

  return da1 ? false : undefined
}

/**
The parts of stdin the query uses.
*/
export type ThemeInput = {
  on(event: 'data', listener: (chunk: Uint8Array | string) => void): unknown
  off(event: 'data', listener: (chunk: Uint8Array | string) => void): unknown
  pause(): unknown
  resume(): unknown
  readonly isTTY?: boolean
  readonly isRaw?: boolean
  setRawMode?: (mode: boolean) => unknown
}

/**
The parts of stdout the query uses.
*/
export type ThemeOutput = {
  write(text: string): unknown
  readonly isTTY?: boolean
}

export type DetectThemeOptions = {
  /**
  The `theme` setting. `dark` or `light` wins outright; `auto`, the
  default, asks the terminal.
  */
  readonly setting?: ThemeSetting
  /**
  How long to wait for the terminal's answer, in milliseconds. 200 by
  default, enough for most SSH links; a terminal that doesn't answer the
  background query still answers the device query, so the wait is usually
  much shorter.
  */
  readonly timeout?: number
  readonly stdin?: ThemeInput
  readonly stdout?: ThemeOutput
  readonly env?: NodeJS.ProcessEnv
}

/**
Asks the terminal for its background colour (OSC 11), then for its device
attributes, which every terminal answers, and reads the replies itself so
they never reach the screen or the app's keys. Resolves the lightness,
or `undefined` if no background came. Puts stdin back as it found it.
*/
const queryBackground = async (
  stdin: ThemeInput,
  stdout: ThemeOutput,
  timeout: number
): Promise<number | undefined> =>
  new Promise((resolve) => {
    const wasRaw = stdin.isRaw === true
    let received = ''
    let done = false
    const finish = (lightness: number | undefined) => {
      if (done) {
        return
      }

      done = true
      clearTimeout(timer)
      stdin.off('data', onData)
      if (!wasRaw) {
        stdin.setRawMode?.(false)
      }

      stdin.pause()
      resolve(lightness)
    }

    const onData = (chunk: Uint8Array | string) => {
      received +=
        typeof chunk === 'string'
          ? chunk
          : Buffer.from(chunk).toString('latin1')
      const reply = readBackgroundReply(received)
      if (reply === false) {
        finish(undefined)
      } else if (reply !== undefined) {
        // The device attributes reply is still on its way: take it too, so
        // it doesn't arrive as keys, but not for long.
        if (DA1_REPLY.test(received)) {
          finish(reply.lightness)
        } else {
          clearTimeout(timer)
          timer = setTimeout(
            () => {
              finish(reply.lightness)
            },
            Math.min(timeout, 50)
          )
        }
      }
    }

    let timer = setTimeout(() => {
      finish(undefined)
    }, timeout)
    stdin.setRawMode?.(true)
    stdin.on('data', onData)
    stdin.resume()
    stdout.write('\u{1B}]11;?\u{1B}\\\u{1B}[c')
  })

/**
Backgrounds lighter than this (a little lighter than mid grey, #808080 is
0.22) take the light palette.
*/
const LIGHT_ABOVE = 0.2

/**
Which palette to draw with. The `theme` setting wins when it names one.
Otherwise the terminal is asked for its background (OSC 11) where stdin and
stdout are a terminal, with a short wait, then `COLORFGBG` is read, and
dark is the default. Call it before Ink renders: it takes stdin in raw mode
for the moment it waits, and reads the reply itself so nothing leaks onto
the screen or into the keys.

```ts
setTheme(await detectTheme({ setting: settings.theme }))
render(<App />)
```
*/
export const detectTheme = async ({
  setting = 'auto',
  timeout = 200,
  stdin = process.stdin,
  stdout = process.stdout,
  env: environment = process.env,
}: DetectThemeOptions = {}): Promise<Theme> => {
  if (setting !== 'auto') {
    return setting
  }

  const canAsk =
    stdin.isTTY === true &&
    stdout.isTTY === true &&
    stdin.setRawMode !== undefined &&
    environment['TERM'] !== 'dumb'
  if (canAsk) {
    const lightness = await queryBackground(stdin, stdout, timeout)
    if (lightness !== undefined) {
      return lightness > LIGHT_ABOVE ? 'light' : 'dark'
    }
  }

  return themeFromColorFgBg(environment['COLORFGBG']) ?? 'dark'
}

/**
Whether a value is one of the `theme` setting's words.
*/
export const isThemeSetting = (value: unknown): value is ThemeSetting =>
  THEME_SETTINGS.includes(value as ThemeSetting)

/**
Picks the theme as an app starts and draws with it: the `theme` setting, or
on `auto`, on anything else (a setting the app's checks already turned
down) and when it is unset, the terminal's background. Call it before Ink
takes the terminal, so the terminal's answer doesn't land in the keys.
Resolves the theme it picked.

```ts
await applyTheme(settings.theme)
```
*/
export const applyTheme = async (
  setting?: unknown,
  options: Omit<DetectThemeOptions, 'setting'> = {}
): Promise<Theme> => {
  const theme = await detectTheme({
    ...options,
    setting: isThemeSetting(setting) ? setting : 'auto',
  })
  setTheme(theme)
  return theme
}
