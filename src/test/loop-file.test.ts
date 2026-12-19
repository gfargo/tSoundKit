import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  backupPath,
  describeLoop,
  loopPath,
  noteCount,
  parseLoop,
  readLoop,
  serializeLoop,
  type KeptLoop,
} from '../loop-file.js'
import { BAR_TICKS } from '../looper.js'

const LOOP: KeptLoop = {
  tempo: 110,
  quantize: '1/8',
  click: false,
  loopTicks: BAR_TICKS * 2,
  layers: [
    [
      { midi: 60, tick: 0, length: 96, velocity: 80 },
      { midi: 64, tick: 192, length: 48, velocity: 120 },
    ],
    [{ midi: 67, tick: 400, length: 300, velocity: 80 }],
  ],
}

const temporaryFile = (t: { teardown: (function_: () => void) => void }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tsoundkit-loop-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return path.join(folder, 'loop.json')
}

test('a kept loop reads back as it was written', (t) => {
  const text = serializeLoop(LOOP)
  t.deepEqual(parseLoop(text), LOOP)
  const data = JSON.parse(text) as Record<string, unknown>
  t.is(data['version'], 1)
  t.is(data['bars'], 2)
  t.is(data['ticksPerQuarter'], 96)
})

test('a loop kept on the 1/32 grid reads back on it', (t) => {
  const loop: KeptLoop = { ...LOOP, quantize: '1/32' }
  t.deepEqual(parseLoop(serializeLoop(loop)), loop)
})

test('the loop is kept in the config folder, beside the settings', (t) => {
  t.is(
    // eslint-disable-next-line @typescript-eslint/naming-convention
    loopPath('tpiano', { environment: { XDG_CONFIG_HOME: '/x' } }),
    path.join('/x', 'tpiano', 'loop.json')
  )
})

test('says what is wrong with a broken loop', (t) => {
  const broken = (change: Record<string, unknown>) =>
    JSON.stringify({ ...JSON.parse(serializeLoop(LOOP)), ...change })
  t.throws(() => parseLoop('{'), { message: "it isn't JSON" })
  t.throws(() => parseLoop('[]'), { message: "it isn't a loop" })
  t.throws(() => parseLoop(broken({ version: 2 })), {
    message: 'it was saved by a newer version',
  })
  // A file with no version, or a version that's no number, is not from a
  // newer version.
  t.throws(() => parseLoop(broken({ version: undefined })), {
    message: 'it has no version',
  })
  t.throws(() => parseLoop(broken({ version: '1' })), {
    message: "its version isn't a whole number from 1 up",
  })
  t.throws(() => parseLoop(broken({ version: 0 })), {
    message: "its version isn't a whole number from 1 up",
  })
  t.throws(() => parseLoop(broken({ tempo: 500 })), { message: /tempo/v })
  t.throws(() => parseLoop(broken({ quantize: '1/3' })), { message: /grid/v })
  t.throws(() => parseLoop(broken({ click: 'yes' })), { message: /click/v })
  t.throws(() => parseLoop(broken({ bars: 0 })), { message: /bars/v })
  t.throws(() => parseLoop(broken({ layers: 3 })), { message: /layers/v })
  t.throws(
    () =>
      parseLoop(
        broken({ layers: [[{ midi: 60, tick: 768, length: 1, velocity: 80 }]] })
      ),
    { message: 'a note is out of range' }
  )
  t.throws(
    () =>
      parseLoop(
        broken({ layers: [[{ midi: 200, tick: 0, length: 1, velocity: 80 }]] })
      ),
    { message: 'a note is out of range' }
  )
})

test('reading: no file is no loop and no problem', (t) => {
  t.deepEqual(readLoop(temporaryFile(t)), {})
})

test('reading: a kept loop comes back with its text', (t) => {
  const file = temporaryFile(t)
  fs.writeFileSync(file, serializeLoop(LOOP))
  const read = readLoop(file)
  t.deepEqual(read.loop, LOOP)
  t.is(read.text, serializeLoop(LOOP))
  t.is(read.problem, undefined)
})

test('reading: a broken file names itself and what is wrong', (t) => {
  const file = temporaryFile(t)
  fs.writeFileSync(file, 'not json')
  const read = readLoop(file)
  t.is(read.loop, undefined)
  t.is(
    read.problem,
    `Couldn't open the last loop (${file}): it isn't JSON. It's copied to loop.json.bak before a new loop is kept`
  )
  t.is(
    read.short,
    "Couldn't open the last loop; it's copied aside before a new one is kept"
  )
  t.true(read.short!.length < 80)
  t.true(read.broken)
  t.is(backupPath(file), `${file}.bak`)
})

test('reading: a kept loop, or none, is not broken', (t) => {
  const file = temporaryFile(t)
  t.is(readLoop(file).broken, undefined)
  fs.writeFileSync(file, serializeLoop(LOOP))
  t.is(readLoop(file).broken, undefined)
})

test('reading: a loop with no notes is no loop', (t) => {
  const file = temporaryFile(t)
  fs.writeFileSync(file, serializeLoop({ ...LOOP, layers: [[], []] }))
  t.is(readLoop(file).loop, undefined)
})

test('describes a loop in a few words', (t) => {
  t.is(noteCount(LOOP), 3)
  t.is(describeLoop(LOOP), '2 bars, 3 notes at 110 bpm')
  t.is(
    describeLoop({
      ...LOOP,
      loopTicks: BAR_TICKS,
      layers: [[LOOP.layers[0]![0]!]],
    }),
    '1 bar, 1 note at 110 bpm'
  )
})

test('a loop in 4/4 with no sounds is kept as before, version 1', (t) => {
  // What tSoundKit 0.26 wrote for this loop, byte for byte.
  const before =
    '{\n  "version": 1,\n  "ticksPerQuarter": 96,\n  "tempo": 110,\n  "quantize": "1/8",\n  "click": false,\n  "bars": 2,\n  "layers": [\n    [\n      {\n        "midi": 60,\n        "tick": 0,\n        "length": 96,\n        "velocity": 80\n      }\n    ],\n    [\n      {\n        "midi": 67,\n        "tick": 400,\n        "length": 300,\n        "velocity": 100\n      }\n    ]\n  ]\n}\n'
  const loop: KeptLoop = {
    tempo: 110,
    quantize: '1/8',
    click: false,
    loopTicks: BAR_TICKS * 2,
    layers: [
      [{ midi: 60, tick: 0, length: 96, velocity: 80 }],
      [{ midi: 67, tick: 400, length: 300, velocity: 100 }],
    ],
  }
  t.is(serializeLoop(loop), before)
  // A looper's loop says it is in 4/4, and is kept the same.
  t.is(serializeLoop({ ...loop, beatsPerBar: 4 }), before)
  t.deepEqual(parseLoop(before), loop)
})

test('a loop in another time signature keeps its beats to a bar', (t) => {
  const waltz: KeptLoop = { ...LOOP, beatsPerBar: 3, loopTicks: 2 * 3 * 96 }
  const text = serializeLoop(waltz, { meter: true })
  const data = JSON.parse(text) as Record<string, unknown>
  t.is(data['version'], 3)
  t.is(data['beatsPerBar'], 3)
  t.is(data['bars'], 2)
  t.deepEqual(parseLoop(text, { meter: true }), waltz)
  t.is(describeLoop(waltz), '2 bars of 3/4, 3 notes at 110 bpm')
  // With `meter`, a 4/4 loop says so too, and an older file reads as 4/4.
  t.is(
    (JSON.parse(serializeLoop(LOOP, { meter: true })) as { version: number })
      .version,
    3
  )
  t.deepEqual(parseLoop(serializeLoop(LOOP), { meter: true }), {
    ...LOOP,
    beatsPerBar: 4,
  })
  // An app that reads only version 1 says a version 3 file is newer.
  t.throws(() => parseLoop(text), {
    message: 'it was saved by a newer version',
  })
  t.throws(() => parseLoop(text, { app: 'tSynth' }), {
    message: 'it was saved by a newer tSynth',
  })
})

type Voice = 'saw' | 'square'

const VOICES = {
  write: (voice: Voice) => ({ voice }),
  read({ voice }: Readonly<Record<string, unknown>>): Voice | undefined {
    if (voice === undefined) {
      return undefined
    }

    if (voice !== 'saw' && voice !== 'square') {
      throw new Error("a note's voice isn't one this app plays")
    }

    return voice
  },
}

test('each note can keep a sound of the app’s own', (t) => {
  const loop: KeptLoop<Voice> = {
    ...LOOP,
    layers: [
      [
        { midi: 60, tick: 0, length: 96, velocity: 80, sound: 'saw' },
        { midi: 64, tick: 192, length: 48, velocity: 120 },
      ],
    ],
  }
  const text = serializeLoop(loop, { sound: VOICES })
  const data = JSON.parse(text) as {
    version: number
    layers: Array<Array<Record<string, unknown>>>
  }
  t.is(data.version, 2)
  t.is(data.layers[0]![0]!['voice'], 'saw')
  t.false('voice' in data.layers[0]![1]!)
  t.deepEqual(parseLoop(text, { sound: VOICES }), loop)
  // Without a way to keep sounds, notes keep none.
  t.false(serializeLoop(loop).includes('saw'))
  const broken = text.replace('"saw"', '"kazoo"')
  t.throws(() => parseLoop(broken, { sound: VOICES }), {
    message: "a note's voice isn't one this app plays",
  })
})

test('an app can keep notes to its own range', (t) => {
  const text = serializeLoop(LOOP)
  t.notThrows(() => parseLoop(text, { midi: { lowest: 60, highest: 67 } }))
  t.throws(() => parseLoop(text, { midi: { lowest: 61, highest: 108 } }), {
    message: 'a note is out of range',
  })
})

test('reading: with broken copies, a broken file is kept aside so', (t) => {
  const file = temporaryFile(t)
  fs.writeFileSync(file, 'not json')
  t.is(
    readLoop(file, { brokenCopies: true }).problem,
    `Couldn't open the last loop (${file}): it isn't JSON. It's kept aside as a loop.broken-… copy before a new loop is kept`
  )
})
