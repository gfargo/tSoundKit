import fs from 'node:fs'
import test from 'ava'

const root = new URL('../../', import.meta.url)
const read = (name: string) => fs.readFileSync(new URL(name, root), 'utf8')
const APPS = ['tPiano', 'tDrums', 'tBand', 'tBass']

test('the readme intro names every app', (t) => {
  const intro = read('readme.md')
    .split('\n')
    .find((line) => line.startsWith('The audio and keyboard toolkit behind'))
  t.truthy(intro)
  for (const app of APPS) {
    t.true(intro!.includes(`[${app}](https://github.com/gfargo/${app})`), app)
  }

  t.true(intro!.includes('four instruments'))
})

test('the package description names every app', (t) => {
  const { description } = JSON.parse(read('package.json')) as {
    description: string
  }
  for (const app of APPS) {
    t.true(description.includes(app), app)
  }
})
