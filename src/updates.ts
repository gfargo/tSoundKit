/**
Whether a newer version of an app is on npm: looked up in the background at
most once a day, and said once a day in one line. Nothing is ever installed
from here.

*/
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { writeFileAtomic } from './autosave.js'
import { configDirectory, settingsPath } from './settings.js'

/**
Set to `off`, this environment variable stops the lookups and reminders, as
`{"updates": false}` does in the `settings.json` in tSoundKit's own config
folder. Set to `on`, it turns them on whatever the file says.
*/
export const UPDATES_VARIABLE = 'TSOUNDKIT_UPDATES'

const DAY_MS = 24 * 60 * 60 * 1000

/**
How long npm may take to answer, in ms.
*/
const ASK_MS = 8000

/**
How long an app has been open before it says a newer version is out, in ms:
long enough to read what it says as it starts.
*/
const SAY_AFTER_MS = 6000

type Environment = Readonly<Record<string, string | undefined>>

/**
Whether to look for newer versions: not when turned off, nor in CI.
*/
export const updatesAreOn = (
  environment: Environment = process.env
): boolean => {
  const word = environment[UPDATES_VARIABLE]?.trim().toLowerCase()
  if (word === 'off' || word === 'on') {
    return word === 'on'
  }

  if ((environment['CI'] ?? '') !== '') {
    return false
  }

  try {
    const settings: unknown = JSON.parse(
      fs.readFileSync(settingsPath('tsoundkit', { environment }), 'utf8')
    )
    return !(
      typeof settings === 'object' &&
      settings !== null &&
      'updates' in settings &&
      settings.updates === false
    )
  } catch {
    return true
  }
}

/**
A released version in numbers, or nothing for a prerelease or anything else.
*/
const numbersOf = (version: string): number[] | undefined =>
  /^\d+\.\d+\.\d+$/v.test(version) ? version.split('.').map(Number) : undefined

/**
Whether `live` is a later release than `have`.
*/
export const isNewer = (live: string, have: string): boolean => {
  const [a, b] = [numbersOf(live), numbersOf(have)]
  if (a === undefined || b === undefined) {
    return false
  }

  const at = a.findIndex((number, index) => number !== b[index])
  return at !== -1 && a[at]! > b[at]!
}

/**
What is remembered between runs, in `updates.json` in tSoundKit's own config
folder: the versions npm gave, when each was asked for, and when each
package's reminder was last shown. Times are in ms since 1970.
*/
type Remembered = {
  readonly live: Readonly<Record<string, string>>
  readonly askedAt: Readonly<Record<string, number>>
  readonly saidAt: Readonly<Record<string, number>>
}

export const updatesFile = (environment: Environment = process.env): string =>
  path.join(configDirectory('tsoundkit', { environment }), 'updates.json')

const recordOf = <T>(
  value: unknown,
  isValue: (each: unknown) => each is T
): Record<string, T> =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, T] =>
          isValue(entry[1])
        )
      )
    : {}

const isText = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number'

const readRemembered = (file: string): Remembered => {
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {}

  const parts = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >
  return {
    live: recordOf(parts['live'], isText),
    askedAt: recordOf(parts['askedAt'], isNumber),
    saidAt: recordOf(parts['saidAt'], isNumber),
  }
}

/**
Add to what is remembered. Two apps writing at once can lose one's part,
which only means asking or saying it again.
*/
const remember = (file: string, parts: Partial<Remembered>): void => {
  const before = readRemembered(file)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    writeFileAtomic(
      file,
      `${JSON.stringify(
        {
          live: { ...before.live, ...parts.live },
          askedAt: { ...before.askedAt, ...parts.askedAt },
          saidAt: { ...before.saidAt, ...parts.saidAt },
        },
        undefined,
        2
      )}\n`
    )
  } catch {
    // Nowhere to keep it: it is asked again next time.
  }
}

/**
Asks npm for a package's latest version. Nothing when it can't be had.
*/
export type AskNpm = (name: string) => Promise<string | undefined>

const askNpm: AskNpm = async (name) => {
  try {
    const answer = await fetch(
      `https://registry.npmjs.org/-/package/${name.replace('/', '%2F')}/dist-tags`,
      { signal: AbortSignal.timeout(ASK_MS) }
    )
    const tags: unknown = answer.ok ? await answer.json() : undefined
    return typeof tags === 'object' &&
      tags !== null &&
      'latest' in tags &&
      typeof tags.latest === 'string' &&
      numbersOf(tags.latest) !== undefined
      ? tags.latest
      : undefined
  } catch {
    return undefined
  }
}

export type LatestOptions = {
  environment?: Environment
  ask?: AskNpm
  now?: () => number
  /**
  Ask npm even when it was asked in the last day.
  */
  fresh?: boolean
}

/**
The latest version of each package on npm, by name, asking only for those
not asked for in the last day. One that can't be had is left out, and offline
that is every one not known already.
*/
export const latestVersions = async (
  names: readonly string[],
  {
    environment = process.env,
    ask = askNpm,
    now = Date.now,
    fresh = false,
  }: LatestOptions = {}
): Promise<Record<string, string>> => {
  const file = updatesFile(environment)
  const { live, askedAt } = readRemembered(file)
  const time = now()
  const due = names.filter((name) => fresh || !isWithinDay(askedAt[name], time))
  const answers = await Promise.all(
    due.map(async (name) => [name, await ask(name)] as const)
  )
  const found = Object.fromEntries(
    answers.filter((answer): answer is [string, string] => isText(answer[1]))
  )
  if (Object.keys(found).length > 0) {
    remember(file, {
      live: found,
      askedAt: Object.fromEntries(
        Object.keys(found).map((name) => [name, time])
      ),
    })
  }

  return knownOf({ ...live, ...found }, names)
}

const isWithinDay = (at: number | undefined, time: number): boolean =>
  at !== undefined && at <= time && time - at < DAY_MS

const knownOf = (
  live: Readonly<Record<string, string>>,
  names: readonly string[]
): Record<string, string> =>
  Object.fromEntries(
    names.flatMap((name) =>
      Object.hasOwn(live, name) ? [[name, live[name]!]] : []
    )
  )

/**
The latest versions already known, without asking npm.
*/
export const knownVersions = (
  names: readonly string[],
  environment: Environment = process.env
): Record<string, string> =>
  knownOf(readRemembered(updatesFile(environment)).live, names)

/**
Count these packages as reminded of now, so they say nothing for a day: for
a jam, where one line speaks for every app.
*/
export const hushReminders = (
  names: readonly string[],
  environment: Environment = process.env,
  time = Date.now()
): void => {
  remember(updatesFile(environment), {
    saidAt: Object.fromEntries(names.map((name) => [name, time])),
  })
}

export type Installed = {
  readonly name: string
  readonly version: string
  /**
  The package's own folder, with links followed.
  */
  readonly folder: string
  /**
  What installed it for the whole computer, or nothing when it runs from
  `npx`, a project or its own source: there is no update to remind of then.
  */
  readonly by?: 'npm' | 'pnpm' | 'yarn' | 'bun'
  /**
  For npm, the folder to give `npm install --global --prefix`.
  */
  readonly prefix?: string
}

/**
What installed the package in `folder` for the whole computer, by where that is.
*/
const installerOf = (
  folder: string,
  name: string
): Pick<Installed, 'by' | 'prefix'> => {
  const slashes = folder.replaceAll('\\', '/')
  if (/\/(?:_npx|\.pnpm\/_dlx|dlx)[\-\/]/v.test(slashes)) {
    return {}
  }

  if (/\/pnpm\/(?:global|store)\//v.test(slashes)) {
    return { by: 'pnpm' }
  }

  if (/\/yarn\/(?:data\/)?global\/node_modules\//iv.test(slashes)) {
    return { by: 'yarn' }
  }

  if (slashes.includes('/.bun/install/global/')) {
    return { by: 'bun' }
  }

  // <prefix>/lib/node_modules/<name>, or <prefix>\npm\node_modules on Windows.
  for (const end of [
    `/lib/node_modules/${name}`,
    `/npm/node_modules/${name}`,
  ]) {
    if (slashes.endsWith(end)) {
      return {
        by: 'npm',
        prefix: folder.slice(
          0,
          folder.length - end.length + (end.startsWith('/npm/') ? 4 : 0)
        ),
      }
    }
  }

  return {}
}

/**
The package a file belongs to: a command on PATH or a module of its own.
*/
export const installedPackage = (file: string): Installed | undefined => {
  let folder: string
  try {
    folder = path.dirname(fs.realpathSync(file))
  } catch {
    return undefined
  }

  while (true) {
    try {
      const raw: unknown = JSON.parse(
        fs.readFileSync(path.join(folder, 'package.json'), 'utf8')
      )
      if (
        typeof raw === 'object' &&
        raw !== null &&
        'name' in raw &&
        'version' in raw &&
        isText(raw.name) &&
        isText(raw.version)
      ) {
        const { name, version } = raw
        return { name, version, folder, ...installerOf(folder, name) }
      }
    } catch {}

    const above = path.dirname(folder)
    if (above === folder) {
      return undefined
    }

    folder = above
  }
}

const quoted = (word: string): string =>
  /^[\w%+,\-.\/:=@\\]+$/v.test(word) ? word : `"${word}"`

/**
Whether the `npm` a shell finds first installs into `prefix`. With a few
versions of Node, as nvm keeps them, it often belongs to another.
*/
const npmInstallsIn = (prefix: string, environment: Environment): boolean => {
  const first = (environment['PATH'] ?? environment['Path'] ?? '')
    .split(path.delimiter)
    .find((folder) =>
      ['npm', 'npm.cmd'].some((name) => fs.existsSync(path.join(folder, name)))
    )
  return (
    first !== undefined &&
    [first, path.dirname(first)].some(
      (folder) => path.resolve(folder) === path.resolve(prefix)
    )
  )
}

/**
The command that updates a package where it is installed.
*/
export const updateCommand = (
  { name, by, prefix }: Pick<Installed, 'name' | 'by' | 'prefix'>,
  environment: Environment = process.env
): string => {
  switch (by) {
    case 'pnpm': {
      return `pnpm add --global ${name}@latest`
    }

    case 'yarn': {
      return `yarn global add ${name}@latest`
    }

    case 'bun': {
      return `bun add --global ${name}@latest`
    }

    case 'npm':
    case undefined: {
      const place =
        prefix === undefined || npmInstallsIn(prefix, environment)
          ? ''
          : ` --prefix ${quoted(prefix)}`
      return `npm install --global${place} ${name}@latest`
    }
  }
}

export type RemindOptions = Omit<LatestOptions, 'fresh'> & {
  /**
  The app's name as it writes it, such as `tBass`.
  */
  app: string
  /**
  A file of the app's package: `import.meta.url`.
  */
  from: string
  /**
  Show a line in the app, for a few seconds.
  */
  say: (text: string) => void
  /**
  Print a line once the app has quit and the terminal is back, where it can
  be copied. Default: standard error.
  */
  print?: (text: string) => void
  sayAfterMs?: number
}

/**
Look in the background for a newer version of the app, and if there is one
say so in the app, and how to update once it has quit: once a day at most.
Call it as the app starts. It never throws, holds the app up or keeps it open.

```ts
void remindOfUpdate({
  app: 'tBass',
  from: import.meta.url,
  say: (text) => machine.say(text),
})
```
*/
export const remindOfUpdate = async ({
  app,
  from,
  say,
  print = (text) => {
    process.stderr.write(`${text}\n`)
  },
  sayAfterMs = SAY_AFTER_MS,
  environment = process.env,
  ask,
  now = Date.now,
}: RemindOptions): Promise<void> => {
  try {
    const own = installedPackage(
      from.startsWith('file:') ? fileURLToPath(from) : from
    )
    if (own?.by === undefined || !updatesAreOn(environment)) {
      return
    }

    const { name, version } = own
    const waited = new Promise<void>((resolve) => {
      if (sayAfterMs <= 0) {
        resolve()
        return
      }

      setTimeout(resolve, sayAfterMs).unref()
    })
    const versions = await latestVersions([name], {
      environment,
      now,
      ...(ask !== undefined && { ask }),
    })
    const live = versions[name]
    if (live === undefined || !isNewer(live, version)) {
      return
    }

    await waited
    const file = updatesFile(environment)
    if (isWithinDay(readRemembered(file).saidAt[name], now())) {
      return
    }

    hushReminders([name], environment, now())
    say(
      `${app} ${live} is out (you have ${version}): quit to see how to update`
    )
    const command = updateCommand(own, environment)
    process.once('exit', () => {
      print(
        `${app} ${live} is out (you have ${version}). To update: ${command}`
      )
    })
  } catch {
    // A reminder is never worth a problem.
  }
}
