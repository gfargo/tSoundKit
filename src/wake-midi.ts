import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import process from 'node:process'

/**
How often to try, and how long each try has to say that it worked, in ms. The
service has been seen to take five seconds to start.
*/
const TRIES = 5
const TRY_MS = 10_000

/**
What the helper runs: opens MIDI as the app is about to, says so, and holds it
open until the app lets go or is gone, which closes its stdin either way.
*/
const HELPER = `
const { Input } = require(process.argv[1])
const input = new Input()
input.getPortCount()
process.stdin.resume().on('end', () => process.exit(0))
process.stdout.write('ready')
`

const helperCommand = (): readonly string[] => [
  process.execPath,
  '-e',
  HELPER,
  createRequire(import.meta.url).resolve('@julusian/midi'),
]

type Try = 'crashed' | 'unknown' | { readonly release: () => void }

const tryOnce = async (
  [command, ...words]: readonly string[],
  tryMs: number
): Promise<Try> =>
  new Promise((resolve) => {
    const helper = spawn(command!, words, {
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const timer = setTimeout(() => {
      helper.kill('SIGKILL')
      resolve('crashed')
    }, tryMs)
    const settle = (result: Try) => {
      clearTimeout(timer)
      resolve(result)
    }

    // It can be gone before its stdin is closed.
    helper.stdin.on('error', () => undefined)
    helper.stdout.once('data', () => {
      settle({
        release() {
          helper.stdin.end()
        },
      })
    })
    helper.once('error', () => {
      settle('unknown')
    })
    helper.once('exit', (_code, signal) => {
      // Anything but a crash, such as a module that isn't there, is for the
      // app to find out as it loads it.
      settle(signal === 'SIGABRT' ? 'crashed' : 'unknown')
    })
    helper.unref()
  })

export type WakeMidiOptions = {
  readonly platform?: NodeJS.Platform
  /**
  The helper to run. Only for tests.
  */
  readonly command?: () => readonly string[]
  readonly tryMs?: number
}

/**
Make sure macOS's MIDI service is up before the app opens MIDI. It starts when
a program first asks for it, and now and then isn't up in time. The native
module then ends the whole process, which nothing in JavaScript can catch, so
a helper asks first, and again if it is the one that ends.

Returns a function that lets the helper go, to call once the app has MIDI open,
as the service can stop again when nothing uses it. Undefined when the service
wouldn't start, and then the app is not to open MIDI.
*/
export const wakeMidi = async ({
  platform = process.platform,
  command = helperCommand,
  tryMs = TRY_MS,
}: WakeMidiOptions = {}): Promise<(() => void) | undefined> => {
  const nothing = () => undefined
  if (platform !== 'darwin') {
    return nothing
  }

  let words: readonly string[]
  try {
    words = command()
  } catch {
    return nothing
  }

  for (let tries = 0; tries < TRIES; tries++) {
    // eslint-disable-next-line no-await-in-loop -- one try after another
    const result = await tryOnce(words, tryMs)
    if (result === 'unknown') {
      return nothing
    }

    if (result !== 'crashed') {
      return result.release
    }
  }

  return undefined
}
