import { createHash } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { configDirectory, type ConfigPlaceOptions } from './config-folder.js'
import { addressState, fileAt, privateFolder, sameFile } from './socket-file.js'

/**
Two of one app at once, such as a piano for the chords and one for the tune.
Each takes a number as it starts, the first one free. The second is `tpiano-2`
to the other apps and tFx, `tPiano 2` on its screen, and keeps its work in
files of its own, so that neither writes over the other's.
*/

/**
The most of one app that get a number.
*/
const MOST_COPIES = 9

/**
The environment variable that asks for a number, for what starts several at
once (tmusic): without it, which of them is the first is up to chance.
*/
export const COPY_VARIABLE = 'TSOUNDKIT_COPY'

/**
How long to wait, in ms, after clearing away what an app that crashed left:
another that found the same at that moment has done so too by then.
*/
const SETTLE_MS = 50

type Copy = { readonly app: string; readonly number: number }

/**
The one this process is. A process plays one app.
*/
let claimed: Copy | undefined

/**
Which copy of `app` this process is: 1 when it is the only one, or hasn't
asked.
*/
export const copyNumber = (app: string): number =>
  claimed?.app === app.toLowerCase() ? claimed.number : 1

/**
The app's name among the others: `tpiano`, or `tpiano-2` for the second.
*/
export const copyName = (app: string): string => {
  const number = copyNumber(app)
  return number === 1 ? app : `${app}-${number}`
}

/**
The app's name for its own screen: `tPiano`, or `tPiano 2` for the second.
*/
export const copyTitle = (title: string): string => {
  const number = copyNumber(title)
  return number === 1 ? title : `${title} ${number}`
}

/**
Where this copy of `app` keeps what the first keeps in `file`: that file, or
`loop-2.json` beside `loop.json` for the second.
*/
export const copyFile = (app: string, file: string): string => {
  const number = copyNumber(app)
  if (number === 1) {
    return file
  }

  const { dir, name, ext } = path.parse(file)
  return path.join(dir, `${name}-${number}${ext}`)
}

/**
Which app a name is of, and which one of it: `tpiano-2` is the second tpiano.
*/
export const readCopyName = (name: string): Copy => {
  const { app, number } =
    /^(?<app>.+)-(?<number>[2-9])$/v.exec(name)?.groups ?? {}
  return app === undefined
    ? { app: name, number: 1 }
    : { app, number: Number(number) }
}

/**
How an app joined as `name` writes its own name: `tPiano` for `tpiano`, and
`tPiano 2` for `tpiano-2`.
*/
export const appTitle = (name: string): string => {
  const { app, number } = readCopyName(name)
  const title = /^t[a-z]/v.test(app)
    ? `t${app[1]!.toUpperCase()}${app.slice(2)}`
    : app
  return number === 1 ? title : `${title} ${number}`
}

export type ClaimOptions = ConfigPlaceOptions & {
  /**
  Where each number is held. Only for tests.
  */
  readonly addressOf?: (number: number) => string
}

/**
Where a number is held: a socket, which is let go of however the app ends. Apps
with their files in another folder count by themselves.
*/
const copyAddress = (
  app: string,
  number: number,
  options: ConfigPlaceOptions
): string => {
  const { platform = process.platform, environment = process.env } = options
  const user = os.userInfo()
  const place = createHash('sha256')
    .update(configDirectory(app, options))
    .digest('hex')
    .slice(0, 8)
  if (platform === 'win32') {
    return String.raw`\\.\pipe\tsoundkit-${app}-${user.username}-${place}-${number}`
  }

  const folder = privateFolder(environment['XDG_RUNTIME_DIR'])
  return folder === undefined
    ? path.join(
        os.tmpdir(),
        `tsoundkit-${app}-${user.uid}-${place}-${number}.sock`
      )
    : path.join(folder, `tsoundkit-${app}-${place}-${number}.sock`)
}

/**
Listen at an address: the server, `taken` when something is there already, or
`refused` when it can't be used at all.
*/
const listen = async (
  address: string
): Promise<net.Server | 'taken' | 'refused'> => {
  const server = net.createServer((socket) => {
    socket.destroy()
  })
  return new Promise((resolve) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      resolve(error.code === 'EADDRINUSE' ? 'taken' : 'refused')
    })
    server.listen(address, () => {
      server.unref()
      resolve(server)
    })
  })
}

/**
Whether an app that runs holds an address. The system answers for it, so a
busy or suspended one does too.
*/
const isHeld = async (address: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.createConnection(address)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', (error: NodeJS.ErrnoException) => {
      resolve(error.code !== 'ECONNREFUSED' && error.code !== 'ENOENT')
    })
  })

const hold = async (
  address: string
): Promise<net.Server | 'taken' | 'refused'> => {
  const first = await listen(address)
  if (first !== 'taken' || process.platform === 'win32') {
    return first
  }

  const found = fileAt(address)
  if (addressState(address) === 'foreign' || (await isHeld(address))) {
    return 'taken'
  }

  // Left by one that crashed. It goes only if it is still the one that didn't
  // answer, as another app may have put its own there since.
  if (sameFile(found, fileAt(address))) {
    fs.rmSync(address, { force: true })
  }

  const second = await listen(address)
  if (typeof second === 'string') {
    return second
  }

  const own = fileAt(address)
  await delay(SETTLE_MS)
  // Another cleared it away after all, and holds it now. This one's server is
  // left open: closing it would remove the other's file.
  return sameFile(own, fileAt(address)) ? second : 'taken'
}

const wantedNumber = (
  environment: NodeJS.ProcessEnv = process.env
): number | undefined => {
  const wanted = Number(environment[COPY_VARIABLE])
  return Number.isSafeInteger(wanted) && wanted >= 1 && wanted <= MOST_COPIES
    ? wanted
    : undefined
}

/**
Take a number for this process, as the app starts to play: before it reads the
work it saved, joins the others or opens its sound. Not for a command that
only reads or writes files. Returns the number, and lets go of it when the
process ends. Where none can be held, the app is the first, as before this.
*/
export const claimCopy = async (
  app: string,
  {
    addressOf = (number) => copyAddress(app, number, options),
    ...options
  }: ClaimOptions = {}
): Promise<number> => {
  const wanted = wantedNumber(options.environment)
  const numbers = Array.from({ length: MOST_COPIES }, (_, index) => index + 1)
  for (const number of wanted === undefined
    ? numbers
    : [wanted, ...numbers.filter((each) => each !== wanted)]) {
    // eslint-disable-next-line no-await-in-loop -- the first one free
    const server = await hold(addressOf(number))
    if (server === 'refused') {
      break
    }

    if (server === 'taken') {
      continue
    }

    claimed = { app, number }
    process.once('exit', () => {
      server.close()
    })
    return number
  }

  return 1
}

/**
Be the first again. Only for tests.
*/
export const forgetCopy = (): void => {
  claimed = undefined
}
