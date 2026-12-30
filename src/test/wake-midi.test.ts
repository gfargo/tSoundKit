import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import { wakeMidi } from '../wake-midi.js'

/**
A helper that notes each time it runs, then does what `code` says.
*/
const helper = (code: string) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-midi-'))
  const log = path.join(folder, 'log')
  fs.writeFileSync(log, '')
  const script = `const fs = require('fs'); const log = process.argv[1]
fs.appendFileSync(log, 'run '); const runs = fs.readFileSync(log, 'utf8').split('run').length - 1
const ready = () => { process.stdin.resume().on('end', () => { fs.appendFileSync(log, 'end'); process.exit(0) }); process.stdout.write('ready') }
${code}`
  return {
    log: () => fs.readFileSync(log, 'utf8').trim(),
    options: {
      platform: 'darwin',
      command: () => [process.execPath, '-e', script, log],
    } as const,
  }
}

const until = async (holds: () => boolean) => {
  for (let tries = 0; tries < 300 && !holds(); tries++) {
    // eslint-disable-next-line no-await-in-loop -- one look after another
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  }

  return holds()
}

// A process ended by a signal has none on Windows, where this never runs.
const onUnix = process.platform === 'win32' ? test.skip : test

onUnix('the helper holds MIDI open until it is let go of', async (t) => {
  const { log, options } = helper('ready()')
  const letGo = await wakeMidi(options)
  t.is(log(), 'run')
  letGo!()
  t.true(await until(() => log() === 'run end'))
})

onUnix('one that crashes is tried again', async (t) => {
  const { log, options } = helper(
    "if (runs < 3) process.kill(process.pid, 'SIGABRT'); else ready()"
  )
  const letGo = await wakeMidi(options)
  t.is(log(), 'run run run')
  letGo!()
})

onUnix('MIDI is left alone when it always crashes, or hangs', async (t) => {
  const crash = helper("process.kill(process.pid, 'SIGABRT')")
  t.is(await wakeMidi(crash.options), undefined)
  t.is(crash.log().split(' ').length, 5)
  const hang = helper('setInterval(() => {}, 1000)')
  t.is(await wakeMidi({ ...hang.options, tryMs: 50 }), undefined)
})

onUnix('any other end is for the app to find out about', async (t) => {
  const { log, options } = helper('process.exit(1)')
  t.is(typeof (await wakeMidi(options)), 'function')
  t.is(log(), 'run')
  const missing = { ...options, command: () => ['/no/such/node'] }
  t.is(typeof (await wakeMidi(missing)), 'function')
})

test('only macOS needs it', async (t) => {
  const letGo = await wakeMidi({
    platform: 'linux',
    command() {
      throw new Error('ran')
    },
  })
  t.is(typeof letGo, 'function')
})
