import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

export type RunCliOptions = {
  /**
  More environment variables, on top of the run's own; `undefined` removes
  one. Giving `XDG_CONFIG_HOME` or `TSOUNDKIT_CONFIG_DIR` here leaves
  `TSOUNDKIT_CONFIG_DIR` unset otherwise, so the app's settings come from
  the folder given.
  */
  env?: Readonly<Record<string, string | undefined>>
  /**
  The folder to use as the home folder, for files the run should find or
  leave behind, which stays when the run ends. Default a new folder in the
  temp folder, removed when the run ends.
  */
  home?: string
  /**
  Where the app starts. Default the home folder.
  */
  cwd?: string
  /**
  Text to give the app on stdin. Default none: stdin is closed. Either way
  stdin and stdout aren't a terminal.
  */
  input?: string
  /**
  How long the app may run, in ms, before it is stopped. Default 30 s.
  */
  timeout?: number
}

export type CliRun = {
  /**
  The exit code, or undefined when a signal stopped the app (as when it ran
  past `timeout`).
  */
  code: number | undefined
  stdout: string
  stderr: string
}

/**
A runtime folder of the run's own (`XDG_RUNTIME_DIR`), where the apps put
their sockets. It is made under a short base, `/tmp` where there is one,
since a socket's path can't be longer than 103 bytes on macOS (107 on
Linux) and the temp folder there is already a long path. Named pipes on
Windows have no such limit, so it goes in the temp folder there.
*/
const runtimeFolder = (): string => {
  const base =
    process.platform !== 'win32' && fs.existsSync('/tmp') ? '/tmp' : os.tmpdir()
  try {
    return fs.mkdtempSync(path.join(base, 'tsk-'))
  } catch {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-'))
  }
}

/**
Whether the caller's `env` names a variable with a value.
*/
const given = (
  environment: Readonly<Record<string, string | undefined>>,
  name: string
): boolean =>
  Object.hasOwn(environment, name) && environment[name] !== undefined

/**
The environment for a run in `home`: the home folder, every XDG folder and
`TSOUNDKIT_CONFIG_DIR` in it, and `runtime` for sockets, so the app reads
no settings, sets or sockets of the user's and leaves nothing outside it.
`TSOUNDKIT_CONFIG_DIR` is left out when the caller's `env` gives it or
`XDG_CONFIG_HOME`, since it would win over the folder the test chose.
*/
const isolated = (
  home: string,
  runtime: string,
  extra: Readonly<Record<string, string | undefined>>
): NodeJS.ProcessEnv => {
  // CONFIG_DIR_VARIABLE, named here so this loads nothing else.
  const configDirectory =
    given(extra, 'TSOUNDKIT_CONFIG_DIR') || given(extra, 'XDG_CONFIG_HOME')
      ? undefined
      : path.join(home, 'config')
  /* eslint-disable @typescript-eslint/naming-convention -- environment variable names */
  return {
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_RUNTIME_DIR: runtime,
    TSOUNDKIT_CONFIG_DIR: configDirectory,
    TSOUNDKIT_UPDATES: 'off',
    // MAC_PLAYER_VARIABLE: a test's silent players on PATH play instead.
    TSOUNDKIT_MAC_PLAYER: 'off',
  }
  /* eslint-enable @typescript-eslint/naming-convention */
}

/**
Run an app's built `bin.js` with Node and these words, as a person would in
a script, and give back how it ended. The run gets a home folder of its
own: `HOME`, the XDG folders and `TSOUNDKIT_CONFIG_DIR` point inside it,
so it never reads the user's settings. `XDG_RUNTIME_DIR` is a folder of its
own under a short base (`/tmp/tsk-…`), so it never meets a running app and
its socket path fits macOS's 103 bytes. `TSOUNDKIT_CONFIG_DIR` is set only
when `env` gives neither it nor `XDG_CONFIG_HOME`, so a test that passes
`XDG_CONFIG_HOME` gets the settings it put there. For the "exit 2, one
line" flag tests:

```ts
import { runCli } from '@gfargo/tsoundkit/testing'

const bin = fileURLToPath(new URL('../bin.js', import.meta.url))

test('a flag typed twice exits 2 with one line', (t) => {
  const { code, stderr } = runCli(bin, ['-t', '1', '-t', '2'])
  t.is(code, 2)
  t.is(stderr.trim(), '--tempo can be given only once')
})
```
*/
export const runCli = (
  binPath: string,
  words: readonly string[] = [],
  {
    env: extraEnvironment = {},
    home,
    cwd,
    input,
    timeout = 30_000,
  }: RunCliOptions = {}
): CliRun => {
  const folder =
    home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-run-'))
  const runtime = runtimeFolder()
  try {
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      ...isolated(folder, runtime, extraEnvironment),
    }
    if (environment['TSOUNDKIT_CONFIG_DIR'] === undefined) {
      // One from the user's own environment would win over XDG_CONFIG_HOME.
      delete environment['TSOUNDKIT_CONFIG_DIR']
    }

    for (const [name, value] of Object.entries(extraEnvironment)) {
      if (value === undefined) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the caller names the variable
        delete environment[name]
      } else {
        environment[name] = value
      }
    }

    const result = spawnSync(process.execPath, [binPath, ...words], {
      cwd: cwd ?? folder,
      env: environment,
      encoding: 'utf8',
      input,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      timeout,
    })
    if (result.error !== undefined && result.status === null) {
      const timedOut =
        (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT'
      if (!timedOut) {
        throw result.error
      }
    }

    return {
      code: result.status ?? undefined,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
    }
  } finally {
    fs.rmSync(runtime, { recursive: true, force: true })
    if (home === undefined) {
      fs.rmSync(folder, { recursive: true, force: true })
    }
  }
}
