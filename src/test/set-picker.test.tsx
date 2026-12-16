import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { SampleSetInfo, SetPickerState } from '../sample-sets.js'
import { nameColumn, SetPicker, setRow } from '../set-picker.js'

const set = (name: string, change: Partial<SampleSetInfo> = {}) => ({
  name,
  folder: `/sets/${name}`,
  slices: 4,
  kind: 'hits' as const,
  modified: new Date(0),
  roots: [],
  ...change,
})

const state = (
  sets: SampleSetInfo[],
  change: Partial<SetPickerState> = {}
): SetPickerState => ({
  sets,
  index: 0,
  directory: '/sets',
  problems: {},
  ...change,
})

test('a row is the name, then what the set is or why it cannot play', (t) => {
  const voice = set('voice', { kind: 'instrument', slices: 2, roots: [48, 60] })
  t.deepEqual(setRow(voice, { width: 60, nameWidth: 8 }), {
    name: 'voice   ',
    text: '  instrument, 2 slices, C3–C4',
    problem: false,
  })
  t.like(setRow(voice, { width: 60, nameWidth: 8, inUse: true }), {
    text: '  instrument, 2 slices, C3–C4  ♪ in use',
  })
  t.like(setRow(voice, { width: 60, nameWidth: 8, problem: 'it is silent' }), {
    text: "  can't play it: it is silent",
    problem: true,
  })
  t.like(setRow(set('a-very-long-set-name'), { width: 24, nameWidth: 6 }), {
    name: 'a-ver…',
    text: '  hits, 4 slices',
  })
  t.like(setRow(set('drums'), { width: 16, nameWidth: 5 }), {
    text: '  hits, …',
  })
  t.is(nameColumn([set('ab'), set('drum-loop')], 80), 9)
  const long = set('x'.repeat(40))
  t.is(nameColumn([long], 80), 24)
  t.is(nameColumn([long], 30), 10)
})

test('the picker lists the sets around the marked one', (t) => {
  const sets = Array.from({ length: 12 }, (_, at) => set(`set-${at}`))
  const app = render(
    <SetPicker
      state={state(sets, { index: 6, problems: { 'set-7': 'not found' } })}
      title="Load a sample set onto the pads"
      inUse="set-5"
      note="Slice 1 goes on the kick; U undoes it."
      width={60}
      height={7}
    />
  )
  const lines = app.lastFrame()!.split('\n')
  t.is(lines[0], 'Load a sample set onto the pads  7 of 12')
  t.deepEqual(
    lines.slice(1, 6).map((line) => line.trimEnd()),
    [
      '  set-4   hits, 4 slices',
      '  set-5   hits, 4 slices  ♪ in use',
      '› set-6   hits, 4 slices',
      "  set-7   can't play it: not found",
      '  set-8   hits, 4 slices',
    ]
  )
  t.is(lines[6], 'Slice 1 goes on the kick; U undoes it.')
})

test('the picker shows how the set will play, and fits a short list', (t) => {
  const app = render(
    <SetPicker
      state={state([set('one'), set('two')], { index: 1 })}
      title="Play a sample set"
      modeLine="pitched: one sound on every key"
      width={50}
      height={20}
    />
  )
  t.is(
    app.lastFrame(),
    [
      'Play a sample set',
      'pitched: one sound on every key',
      '  one   hits, 4 slices',
      '› two   hits, 4 slices',
    ].join('\n')
  )
})

test('with no sets the picker says where it looked and how to make one', (t) => {
  const app = render(
    <SetPicker state={state([])} title="Sample sets" width={40} height={10} />
  )
  const frame = app.lastFrame()!
  t.true(frame.startsWith('Sample sets\nNo sample sets saved in /sets yet.'))
  t.true(frame.replaceAll('\n', ' ').includes('Record and cut one with'))
  t.true(frame.split('\n').every((line) => line.length <= 40))
})
