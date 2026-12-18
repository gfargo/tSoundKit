import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import type { KeyPress } from '../keys.js'
import {
  isSetName,
  listSampleSets,
  loadedSetPreview,
  loadSetPreview,
  noSetsText,
  SET_PICKER_FOOTER,
  setPickerFooter,
  peakOf,
  previewClip,
  PREVIEW_SECONDS,
  setGain,
  SetPicker,
  setPickerKey,
  SetPreviews,
  setText,
  setWindow,
  type SetPickerState,
} from '../sample-sets.js'
import { loadSliceSet, saveSliceSet, type SliceKind } from '../slices.js'

const rate = 8000

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-sets-'))

/**
A tone at `level` for each of `seconds`, one after another.
*/
const tones = (parts: ReadonlyArray<[seconds: number, level: number]>) => {
  const data = new Float32Array(
    Math.round(parts.reduce((sum, [seconds]) => sum + seconds, 0) * rate)
  )
  let at = 0
  for (const [seconds, level] of parts) {
    const end = at + Math.round(seconds * rate)
    for (let index = at; index < end; index++) {
      data[index] = level * Math.sin((2 * Math.PI * 220 * index) / rate)
    }

    at = end
  }

  return data
}

type SetSpec = {
  name: string
  parts: ReadonlyArray<[seconds: number, level: number]>
  kind?: SliceKind
  notes?: number[]
}

const save = (directory: string, { name, parts, kind, notes }: SetSpec) => {
  const data = tones(parts)
  const markers: number[] = []
  let at = 0
  for (const [seconds] of parts.slice(0, -1)) {
    at += Math.round(seconds * rate)
    markers.push(at)
  }

  return saveSliceSet(
    name,
    { data, sampleRate: rate, trim: { start: 0, end: data.length }, markers },
    {
      directory,
      ...(kind !== undefined && { kind }),
      ...(notes !== undefined && { notes }),
    }
  )
}

const press = (change: Partial<KeyPress<string>>): KeyPress<string> => ({
  char: '',
  name: undefined,
  shift: false,
  ctrl: false,
  meta: false,
  type: undefined,
  ...change,
})

const down = press({ name: 'down' })
const up = press({ name: 'up' })

test('isSetName takes plain folder names only', (t) => {
  t.true(isSetName('drum-loop'))
  for (const name of ['', ' ', '.', '..', 'a/b', 'a\\b', 'a\0b', 4]) {
    t.false(isSetName(name), String(name))
  }
})

test('listSampleSets puts one kind first and reads the notes', (t) => {
  const directory = temporary()
  save(directory, { name: 'loop', parts: [[0.1, 0.5]] })
  save(directory, {
    name: 'voice',
    parts: [
      [0.1, 0.5],
      [0.1, 0.5],
    ],
    kind: 'instrument',
    notes: [64, 57],
  })
  const instruments = listSampleSets(directory)
  t.deepEqual(
    instruments.map((set) => [set.name, set.kind, set.slices, set.roots]),
    [
      ['voice', 'instrument', 2, [57, 64]],
      ['loop', 'hits', 1, []],
    ]
  )
  t.deepEqual(
    listSampleSets(directory, { first: 'hits' }).map((set) => set.name),
    ['loop', 'voice']
  )
  t.deepEqual(
    listSampleSets(directory, { only: 'hits' }).map((set) => set.name),
    ['loop']
  )
  t.deepEqual(listSampleSets(path.join(directory, 'none')), [])
})

test('setText says the kind, the slices and the notes', (t) => {
  t.is(setText({ kind: 'hits', slices: 8 }), 'hits, 8 slices')
  t.is(
    setText({ kind: 'instrument', slices: 1, roots: [60] }),
    'instrument, 1 slice, at C4'
  )
  t.is(
    setText({ kind: 'instrument', slices: 3, roots: [48, 60, 72] }),
    'instrument, 3 slices, C3–C5'
  )
  t.deepEqual(noSetsText('/x'), [
    'No sample sets saved in /x yet.',
    'Record and cut one with tSampler (npx @gfargo/tsampler), then come back.',
  ])
})

test('the folder with no sets is written short, with ~ for home', (t) => {
  const home = path.join(path.sep, 'Users', 'ana')
  const folder = path.join(home, 'Library', 'Application Support', 'tsampler')
  t.is(
    noSetsText(folder, { home })[0],
    `No sample sets saved in ${path.join('~', 'Library', 'Application Support', 'tsampler')} yet.`
  )
  const [line] = noSetsText(folder, { home, width: 20 })
  t.true(line.includes('…'))
  t.true(line.endsWith('tsampler yet.'))
})

test('one footer for the set picker in every app', (t) => {
  t.is(
    SET_PICKER_FOOTER,
    '↑↓ hear a set  Tab pitched/keys  Enter load  Esc close'
  )
  t.is(setPickerFooter(['pitched', 'keys']), SET_PICKER_FOOTER)
  t.is(setPickerFooter(), '↑↓ hear a set  Enter load  Esc close')
  t.is(setPickerFooter(['pads']), '↑↓ hear a set  Enter load  Esc close')
  t.is(setPickerFooter(['pitched', 'keys'], { empty: true }), 'Esc close')
})

test('a set is levelled from its loudest slice', (t) => {
  t.is(setGain(0.25, { level: 0.5 }), 2)
  t.is(setGain(0.25, {}), 1)
  t.is(setGain(0.001, { level: 0.5 }), 16)
  t.is(setGain(0.001, { level: 0.5, maxGain: 4 }), 4)
  t.throws(() => setGain(0, { level: 0.5 }), { message: 'it is silent' })
  t.is(
    peakOf([Float32Array.of(0.1, -0.4), Float32Array.of(NaN)]),
    Math.fround(0.4)
  )
})

test('the preview plays as loud as the loaded set, not its first slice alone', async (t) => {
  const directory = temporary()
  // A quiet first slice and a loud second one.
  const { folder } = save(directory, {
    name: 'quiet-first',
    parts: [
      [0.2, 0.1],
      [0.2, 0.8],
    ],
  })
  const level = 0.5
  const preview = await loadSetPreview(folder, { sampleRate: rate, level })
  const loaded = loadSliceSet(folder, rate)
  const loudest = peakOf(loaded.slices.map(({ sound }) => sound))
  const first = peakOf([loaded.slices[0]!.sound])
  // The first slice turned up by the gain the whole set gets.
  t.true(Math.abs(peakOf([preview]) - (first * level) / loudest) < 0.01)
  t.true(peakOf([preview]) < 0.1)
  // The same from a set already loaded.
  const fromLoaded = loadedSetPreview(loaded, { sampleRate: rate, level })!
  t.true(Math.abs(peakOf([fromLoaded]) - peakOf([preview])) < 0.01)
  // With no level it plays as it was recorded.
  const raw = await loadSetPreview(folder, { sampleRate: rate })
  t.true(Math.abs(peakOf([raw]) - first) < 0.01)
})

test('a long first slice is cut short with a fade', async (t) => {
  const directory = temporary()
  const { folder } = save(directory, { name: 'long', parts: [[3, 0.5]] })
  const preview = await loadSetPreview(folder, { sampleRate: 16_000 })
  t.is(preview.length, PREVIEW_SECONDS * 16_000)
  t.true(preview.at(-1) === 0)
  t.true(Math.abs(preview[Math.round(preview.length * 0.98)]!) < 0.2)
  const short = await loadSetPreview(folder, {
    sampleRate: rate,
    seconds: 0.5,
  })
  t.is(short.length, rate / 2)
  t.is(previewClip(Float32Array.of(0.5, 0.5), rate).length, 2)
})

test('a set with nothing to hear says why', async (t) => {
  const directory = temporary()
  const { folder } = save(directory, { name: 'silent', parts: [[0.2, 0]] })
  await t.throwsAsync(loadSetPreview(folder, { sampleRate: rate, level: 1 }), {
    message: 'it is silent',
  })
  fs.rmSync(path.join(folder, '01.wav'))
  await t.throwsAsync(loadSetPreview(folder, { sampleRate: rate }))
  t.is(loadedSetPreview({ slices: [] }, { sampleRate: rate }), undefined)
})

test('previews are kept, and read again when the set is cut again', async (t) => {
  const directory = temporary()
  const { folder } = save(directory, { name: 'kept', parts: [[0.2, 0.5]] })
  const previews = new SetPreviews(2)
  const first = await previews.load(folder, { sampleRate: rate })
  // Gone from disk, still kept in memory.
  fs.renameSync(path.join(folder, '01.wav'), path.join(folder, 'away.wav'))
  t.is(await previews.load(folder, { sampleRate: rate }), first)
  // Cut again: slices.json changes, so it's read again.
  fs.renameSync(path.join(folder, 'away.wav'), path.join(folder, '01.wav'))
  const manifest = path.join(folder, 'slices.json')
  fs.writeFileSync(manifest, `${fs.readFileSync(manifest, 'utf8')}\n`)
  const again = await previews.load(folder, { sampleRate: rate })
  t.not(again, first)
  t.deepEqual(again, first)
  // Only the last few are kept.
  const others = ['a', 'b'].map(
    (name) => save(directory, { name, parts: [[0.1, 0.5]] }).folder
  )
  for (const other of others) {
    // eslint-disable-next-line no-await-in-loop
    await previews.load(other, { sampleRate: rate })
  }

  fs.rmSync(path.join(folder, '01.wav'))
  await t.throwsAsync(previews.load(folder, { sampleRate: rate }))
})

const state = (
  count: number,
  index = 0
): SetPickerState<'pitched' | 'keys'> => ({
  sets: Array.from({ length: count }, (_, at) => ({
    name: `set-${at}`,
    folder: `/sets/set-${at}`,
    slices: 1,
    kind: 'hits' as const,
    modified: new Date(0),
    roots: [],
  })),
  index,
  mode: 'pitched',
  directory: '/sets',
  problems: {},
})

test('the picker keys move, switch, choose and close', (t) => {
  const options = {
    modes: ['pitched', 'keys'] as const,
    closeKeys: ['`'],
  }
  const three = state(3, 1)
  t.like(setPickerKey(three, down, options), {
    kind: 'move',
    state: { index: 2 },
  })
  t.like(setPickerKey(three, up, options), {
    kind: 'move',
    state: { index: 0 },
  })
  // Held arrows keep moving, and stop at the ends.
  t.like(
    setPickerKey(three, press({ name: 'down', type: 'repeat' }), options),
    {
      kind: 'move',
    }
  )
  t.is(setPickerKey(state(3, 2), down, options).kind, 'none')
  t.like(setPickerKey(three, press({ name: 'tab' }), options), {
    kind: 'move',
    state: { mode: 'keys' },
  })
  t.like(
    setPickerKey(
      { ...three, mode: 'keys' },
      press({ name: 'tab', shift: true }),
      options
    ),
    { kind: 'move', state: { mode: 'pitched' } }
  )
  t.is(setPickerKey(three, press({ name: 'tab' })).kind, 'none')
  t.like(setPickerKey(three, press({ name: 'return' }), options), {
    kind: 'choose',
    set: { name: 'set-1' },
    mode: 'pitched',
  })
  t.deepEqual(setPickerKey(state(0), press({ name: 'return' })), {
    kind: 'close',
  })
  t.deepEqual(setPickerKey(three, press({ name: 'escape' })), { kind: 'close' })
  t.deepEqual(setPickerKey(three, press({ char: '`' }), options), {
    kind: 'close',
  })
  // Holding the key that opened it doesn't close it again.
  t.is(
    setPickerKey(three, press({ char: '`', type: 'repeat' }), options).kind,
    'none'
  )
  t.is(
    setPickerKey(three, press({ char: '`', ctrl: true }), options).kind,
    'none'
  )
  t.is(setPickerKey(three, press({ char: 'q' }), options).kind, 'none')
})

test('setWindow keeps the marked set in sight', (t) => {
  t.deepEqual(setWindow(3, 2, 5), { start: 0, end: 3 })
  t.deepEqual(setWindow(20, 0, 5), { start: 0, end: 5 })
  t.deepEqual(setWindow(20, 10, 5), { start: 8, end: 13 })
  t.deepEqual(setWindow(20, 19, 5), { start: 15, end: 20 })
  t.deepEqual(setWindow(20, 3, 0), { start: 3, end: 4 })
})

const settle = async (ms = 50) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

// Waits for reads that run alongside the other tests, for up to 5 s.
const until = async (done: () => boolean) => {
  for (let tries = 0; tries < 100 && !done(); tries++) {
    // eslint-disable-next-line no-await-in-loop
    await settle()
  }
}

test('the picker plays each set moved to, and marks one it cannot', async (t) => {
  const directory = temporary()
  const saved = ['first', 'broken', 'third'].map((name) =>
    save(directory, { name, parts: [[0.1, 0.5]] })
  )
  // Saved a second apart, so the newest is listed first on any machine.
  for (const [at, set] of saved.entries()) {
    const stamp = new Date(Date.UTC(2026, 0, 1, 0, 0, at))
    fs.utimesSync(path.join(set.folder, 'slices.json'), stamp, stamp)
  }

  fs.rmSync(path.join(saved[1]!.folder, '01.wav'))
  const played: Array<Float32Array | undefined> = []
  const states: Array<SetPickerState | undefined> = []
  const picker = new SetPicker({
    directory,
    sampleRate: rate,
    level: 0.5,
    closeKeys: ['`'],
    list: { first: 'hits' },
    onChange(next) {
      states.push(next)
    },
    preview(sound) {
      played.push(sound)
    },
  })
  const opened = picker.open({ current: 'broken' })
  t.true(picker.isOpen)
  t.deepEqual(
    opened.sets.map((set) => set.name),
    ['third', 'broken', 'first']
  )
  t.is(opened.index, 1)
  t.like(picker.key(up), { kind: 'move' })
  await until(() => played.at(-1) instanceof Float32Array)
  t.true(played.at(-1) instanceof Float32Array)
  // Moving on before a preview is read drops it.
  played.length = 0
  picker.key(down)
  picker.key(down)
  await until(
    () =>
      played.some((sound) => sound !== undefined) &&
      picker.state?.problems['broken'] !== undefined
  )
  await settle()
  t.is(played.filter((sound) => sound !== undefined).length, 1)
  t.like(picker.state, { index: 2 })
  t.regex(picker.state?.problems['broken'] ?? '', /\S/v)
  // A choice is handed back; one that won't load is marked.
  t.like(picker.key(press({ name: 'return' })), {
    kind: 'choose',
    set: { name: 'first' },
  })
  t.true(picker.isOpen)
  picker.failed('first', 'it is silent')
  t.is(picker.state?.problems['first'], 'it is silent')
  // Closing stops the preview, and a late one isn't played.
  picker.key(up)
  t.deepEqual(picker.key(press({ char: '`' })), { kind: 'close' })
  played.length = 0
  await settle()
  t.false(picker.isOpen)
  t.is(states.at(-1), undefined)
  t.deepEqual(played, [])
})

test('the picker opens on the first set and mode with nothing current', (t) => {
  const directory = temporary()
  save(directory, { name: 'only', parts: [[0.1, 0.5]] })
  const picker = new SetPicker<'pitched' | 'keys'>({
    directory,
    sampleRate: rate,
    modes: ['pitched', 'keys'],
    onChange() {
      // Not drawn.
    },
  })
  t.like(picker.open({ current: 'gone' }), { index: 0, mode: 'pitched' })
  t.like(picker.open({ mode: 'keys' }), { mode: 'keys' })
  t.like(picker.key(down), { kind: 'none' })
  picker.close()
  t.like(picker.key(down), { kind: 'none' })
})
