import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { Box, Text, useApp, useInput } from 'ink'
import React, { useEffect, useState } from 'react'
import { Autosaver } from '../../autosave.js'
import { ConfirmTwice } from '../../confirm.js'
import { KeyTracker } from '../../key-tracker.js'
import { openOutput } from '../../output.js'
import { startApp } from '../../start.js'
import { createWorkerPool } from '../../worker-pool.js'
import { testJobs } from './worker-jobs.js'

/*
A plain app, built the way the apps are, for the quit-time test: it reads
keys, streams sound to `--stream`'s player (argv[2]) with a send to a tFx
that isn't running, autosaves to argv[3], has run a job on a worker pool,
and leaves a key held and a question open. Soon after it starts it quits on
its own, as its quit key would, and writes when it started shutting down to
argv[4]. With `stay` as argv[5] it doesn't quit, and draws until something
ends it, filling the window as the apps do: Ink draws such a screen once
more as it quits. Nothing it leaves running may hold the process open, or the end
waits for endProcess's fallback.
*/

const [stream, saveFile, markFile, stay] = process.argv.slice(2) as [
  string,
  string,
  string,
  string?,
]

const pool = createWorkerPool({ modules: [testJobs], size: 2 })
await pool.run('echo', { value: 1 })

const opened = await openOutput(
  {
    frame: 0,
    render: (frames) => new Float32Array(frames * 2),
  },
  {
    appName: 'quit-app',
    sampleRate: 48_000,
    stream,
    fx: { app: 'quit-app', address: path.join(path.dirname(markFile), 'fx') },
  }
)
if (opened.kind !== 'stream') {
  throw new Error(`no stream: ${opened.problems.join('; ')}`)
}

const { output } = opened
const saver = new Autosaver({
  file: saveFile,
  content: () => 'saved\n',
  delay: 60_000,
})
saver.change()
// Left as an app leaves them when it quits mid-gesture.
const tracker = new KeyTracker({
  onDown() {
    // Nothing to play.
  },
  onUp() {
    // Nor to stop.
  },
})
tracker.handle('a', undefined)
const confirm = new ConfirmTwice()
confirm.ask('clear', 'Press again to clear', () => undefined)

function App() {
  const { exit } = useApp()
  const [frame, setFrame] = useState(0)
  useInput(() => {
    // Reading keys holds stdin while the app runs.
  })
  useEffect(() => {
    if (stay !== undefined) {
      const timer = setInterval(() => {
        setFrame((last) => last + 1)
      }, 20)
      return () => {
        clearInterval(timer)
      }
    }

    const timer = setTimeout(() => {
      exit()
    }, 300)
    return () => {
      clearTimeout(timer)
    }
  }, [exit])
  return (
    <Box height={stay === undefined ? 1 : process.stdout.rows}>
      <Text>{frame > 1 ? `running ${frame}` : 'a plain app'}</Text>
    </Box>
  )
}

await startApp(<App />, () => {
  fs.writeFileSync(markFile, String(Date.now()))
  output.close()
  saver.close()
  return true
})
