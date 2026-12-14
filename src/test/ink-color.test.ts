import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import test from 'ava'

const here = path.dirname(fileURLToPath(import.meta.url))
const ink = path.join(here, '..', 'ink.js')

/**
Render colored text and a colored border in a fresh process, where
`NO_COLOR` is read when the module loads, and return the frame with its
escape codes.
*/
const frame = (noColor: string | undefined): string => {
  const script = `
    import React from 'react'
    import { render } from 'ink-testing-library'
    import { Box, Text } from ${JSON.stringify(ink)}
    const app = render(
      React.createElement(
        Box,
        { borderStyle: 'single', borderColor: 'red', backgroundColor: 'blue' },
        React.createElement(Text, { color: 'green', backgroundColor: 'yellow', bold: true }, 'hi')
      )
    )
    process.stdout.write(app.lastFrame() ?? '')
    app.unmount()
  `
  const environment: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'NO_COLOR')
  )
  environment['FORCE_COLOR'] = '1'
  if (noColor !== undefined) {
    environment['NO_COLOR'] = noColor
  }

  return execFileSync(
    process.execPath,
    ['--input-type=module', '--eval', script],
    {
      cwd: here,
      env: environment,
      encoding: 'utf8',
      // Node warns that FORCE_COLOR wins over NO_COLOR; here it must, so
      // that only the components can drop the colors.
      stdio: ['ignore', 'pipe', 'ignore'],
    }
  )
}

/**
The codes for the colors used: green and yellow text, a red border, a blue
background.
*/
const colors = ['\u{1B}[32m', '\u{1B}[43m', '\u{1B}[31m', '\u{1B}[44m']

const colored = (shown: string): string[] =>
  colors.filter((code) => shown.includes(code))

test('Text and Box keep their colors normally', (t) => {
  const shown = frame(undefined)
  t.true(shown.includes('hi'))
  t.deepEqual(colored(shown), colors)
})

test('with NO_COLOR, Text and Box drop colors but keep bold', (t) => {
  const shown = frame('1')
  t.true(shown.includes('hi'))
  t.true(shown.includes('┌'))
  t.deepEqual(colored(shown), [])
  t.true(shown.includes('\u{1B}[1m'))
})

test('an empty NO_COLOR keeps the colors', (t) => {
  t.deepEqual(colored(frame('')), colors)
})
