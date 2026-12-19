/*
The tests tPiano had for its own copy of the looper, run on the kit's looper
as tPiano binds it (see ./tpiano.ts), so the two stay one.
*/
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { describeLoop, loopPath, noteCount } from '../../loop-file.js'
import { BAR_TICKS, PPQ } from '../../looper.js'
import { parseLoop, readLoop, serializeLoop, type KeptLoop } from './tpiano.js'

const LOOP: KeptLoop = {
  tempo: 110,
  quantize: '1/8',
  click: false,
  beatsPerBar: 4,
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
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-loop-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return path.join(folder, 'loop.json')
}

test('a kept loop reads back as it was written', (t) => {
  const text = serializeLoop(LOOP)
  t.deepEqual(parseLoop(text), LOOP)
  const data = JSON.parse(text) as Record<string, unknown>
  t.is(data['version'], 3)
  t.is(data['bars'], 2)
  t.is(data['beatsPerBar'], 4)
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
  t.throws(() => parseLoop(broken({ version: 4 })), {
    message: 'it was saved by a newer tPiano',
  })
  // A file with no version, or a version that's no number, is not from a
  // newer tPiano.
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
  for (const beatsPerBar of [1, 8, 3.5, '3']) {
    t.throws(() => parseLoop(broken({ beatsPerBar })), {
      message: "its beats to a bar aren't a whole number from 2 to 7",
    })
  }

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
    `Couldn't open the last loop (${file}): it isn't JSON. It's kept aside as a loop.broken-… copy before a new loop is kept`
  )
  t.true(read.broken)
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

const SOUNDED: KeptLoop = {
  ...LOOP,
  layers: [
    [
      { midi: 60, tick: 0, length: 96, velocity: 80, sound: { name: 'pad' } },
      { midi: 64, tick: 192, length: 48, velocity: 120 },
    ],
    [
      {
        midi: 67,
        tick: 400,
        length: 300,
        velocity: 80,
        sound: { name: 'sampled', set: 'hum', mode: 'keys' },
      },
    ],
  ],
}

test('each note keeps the sound it was played on, and its sample set', (t) => {
  const text = serializeLoop(SOUNDED)
  const kept = JSON.parse(text) as {
    layers: Array<Array<Record<string, unknown>>>
  }
  t.is(kept.layers[0]![0]!['sound'], 'pad')
  t.false('sound' in kept.layers[0]![1]!)
  t.like(kept.layers[1]![0]!, { sound: 'sampled', set: 'hum', mode: 'keys' })
  t.deepEqual(parseLoop(text), SOUNDED)
})

test('a loop in 3/4 reads back in 3/4, its bars of 3 beats', (t) => {
  const waltz: KeptLoop = {
    ...LOOP,
    beatsPerBar: 3,
    loopTicks: 2 * 3 * PPQ,
  }
  const text = serializeLoop(waltz)
  const data = JSON.parse(text) as Record<string, unknown>
  t.is(data['bars'], 2)
  t.is(data['beatsPerBar'], 3)
  t.deepEqual(parseLoop(text), waltz)
  t.is(describeLoop(waltz), '2 bars of 3/4, 3 notes at 110 bpm')
})

test('a loop kept before the beats to a bar were is in 4/4', (t) => {
  const { beatsPerBar, ...kept } = JSON.parse(serializeLoop(LOOP)) as Record<
    string,
    unknown
  >
  t.is(beatsPerBar, 4)
  const opened = parseLoop(JSON.stringify({ ...kept, version: 2 }))
  t.deepEqual(opened, LOOP)
  t.is(opened.loopTicks, 2 * BAR_TICKS)
})

test('a loop kept before notes kept their sounds opens with none', (t) => {
  const kept = JSON.parse(serializeLoop(LOOP)) as Record<string, unknown>
  const opened = parseLoop(
    JSON.stringify({ ...kept, version: 1, beatsPerBar: undefined })
  )
  t.deepEqual(opened, LOOP)
  t.false(opened.layers.flat().some((note) => 'sound' in note))
})

test('a note on a sound tPiano does not play is a broken loop', (t) => {
  const withNote = (note: Record<string, unknown>) => {
    const kept = JSON.parse(serializeLoop(LOOP)) as {
      layers: Array<Array<Record<string, unknown>>>
    }
    kept.layers[0]![0] = { ...kept.layers[0]![0], ...note }
    return JSON.stringify(kept)
  }

  t.throws(() => parseLoop(withNote({ sound: 'kazoo' })), {
    message: "a note's sound isn't one tPiano plays",
  })
  t.throws(() => parseLoop(withNote({ sound: 'sampled' })), {
    message: "a sampled note doesn't say which set it plays",
  })
  t.throws(
    () => parseLoop(withNote({ sound: 'sampled', set: '../x', mode: 'keys' })),
    { message: "a sampled note doesn't say which set it plays" }
  )
})

test('a file tPiano 0.28 kept opens and is kept again byte for byte', (t) => {
  // What tPiano 0.28's own serializeLoop wrote for a waltz with sounds.
  const kept =
    '{\n  "version": 3,\n  "ticksPerQuarter": 96,\n  "tempo": 110,\n  "quantize": "1/8",\n  "click": false,\n  "beatsPerBar": 3,\n  "bars": 2,\n  "layers": [\n    [\n      {\n        "midi": 60,\n        "tick": 0,\n        "length": 96,\n        "velocity": 80,\n        "sound": "pad"\n      },\n      {\n        "midi": 64,\n        "tick": 192,\n        "length": 48,\n        "velocity": 120\n      }\n    ],\n    [\n      {\n        "midi": 67,\n        "tick": 400,\n        "length": 150,\n        "velocity": 80,\n        "sound": "sampled",\n        "set": "hum",\n        "mode": "keys"\n      }\n    ]\n  ]\n}\n'
  const loop = parseLoop(kept)
  t.is(loop.beatsPerBar, 3)
  t.deepEqual(loop.layers[1]![0]!.sound, {
    name: 'sampled',
    set: 'hum',
    mode: 'keys',
  })
  t.is(serializeLoop(loop), kept)
})
