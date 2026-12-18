import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  addMarker,
  cutSlice,
  detectOnsets,
  evenMarkers,
  isSliceSet,
  listSliceSets,
  loadSliceSet,
  loadTake,
  MAX_SLICES,
  nearestZeroCrossing,
  normalizeMarkers,
  readSliceManifest,
  removeNearestMarker,
  safeName,
  saveSliceSet,
  saveSliceSetAsync,
  sliceSetName,
  sliceFileName,
  sliceIndexAt,
  slicesDirectory,
  slicesOf,
  trimRange,
  waveformPeaks,
} from '../slices.js'
import { decodeWav, encodeWav } from '../wav.js'

const rate = 8000

/**
Silence with a decaying noise burst at each of `times` seconds, like hits
in a drum loop.
*/
const hits = (seconds: number, times: number[], level = 0.8) => {
  const data = new Float32Array(Math.round(seconds * rate))
  let seed = 7
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 1_073_741_824 - 1
  }

  for (const time of times) {
    const start = Math.round(time * rate)
    for (let index = 0; index < rate * 0.15; index++) {
      if (start + index < data.length) {
        data[start + index]! +=
          random() * level * Math.exp(-index / (rate * 0.03))
      }
    }
  }

  return data
}

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-slices-'))

test('trimming finds the sound between the silence', (t) => {
  const data = hits(2, [0.5, 1.2])
  const range = trimRange(data, { sampleRate: rate, before: 0.01, after: 0 })
  t.true(Math.abs(range.start - 0.49 * rate) <= 2)
  t.true(range.end > 1.2 * rate && range.end < 1.35 * rate)
  t.deepEqual(trimRange(new Float32Array(100)), { start: 0, end: 0 })
  // A quiet hiss under the floor counts as silence.
  const hiss = new Float32Array(100).fill(0.0005)
  t.deepEqual(trimRange(hiss), { start: 0, end: 0 })
})

test('a cut point moves to the nearest zero crossing', (t) => {
  const wave = Float32Array.from({ length: 200 }, (_, index) =>
    Math.sin((index / 50) * Math.PI)
  )
  t.is(nearestZeroCrossing(wave, 46, 10), 50)
  t.is(nearestZeroCrossing(wave, 104, 10), 100)
  // Nothing near: it stays.
  t.is(nearestZeroCrossing(wave, 25, 3), 25)
  t.is(nearestZeroCrossing(wave, 1000, 3), 200)
})

test('onsets are found where each hit starts', (t) => {
  const times = [0.1, 0.35, 0.6, 0.85, 1.3]
  const data = hits(1.6, times)
  const onsets = detectOnsets(data, { sampleRate: rate })
  t.is(onsets.length, times.length)
  for (const [index, time] of times.entries()) {
    // Each lands just before its hit, within 3 ms.
    const offset = (onsets[index]! - time * rate) / rate
    t.true(offset <= 0.001 && offset >= -0.003, `${index}: ${offset}`)
  }
})

test('onsets leave out the start of the range and quiet bumps', (t) => {
  const data = hits(1, [0, 0.5])
  const quiet = hits(1, [0.25], 0.02)
  for (const [index, value] of quiet.entries()) {
    data[index]! += value
  }

  const clear = detectOnsets(data, { sampleRate: rate, sensitivity: 0 })
  t.is(clear.length, 1)
  t.true(Math.abs(clear[0]! - 0.5 * rate) < 50)
  const every = detectOnsets(data, { sampleRate: rate, sensitivity: 1 })
  t.is(every.length, 2)
  t.deepEqual(detectOnsets(new Float32Array(10), { sampleRate: rate }), [])
  // Only inside the range asked for.
  t.deepEqual(
    detectOnsets(data, {
      sampleRate: rate,
      range: { start: 0, end: Math.round(0.2 * rate) },
    }),
    []
  )
})

test('onsets closer than the gap count once', (t) => {
  const data = hits(1, [0.2, 0.23, 0.6])
  t.is(detectOnsets(data, { sampleRate: rate, minGap: 0.1 }).length, 2)
})

test('even markers cut the range into equal slices', (t) => {
  t.deepEqual(evenMarkers({ start: 100, end: 900 }, 4), [300, 500, 700])
  t.deepEqual(evenMarkers({ start: 0, end: 100 }, 1), [])
  t.is(evenMarkers({ start: 0, end: 100_000 }, 500).length, MAX_SLICES - 1)
})

test('markers become slices in order', (t) => {
  const range = { start: 10, end: 100 }
  t.deepEqual(normalizeMarkers([50, 5, 30, 50, 100, 30.4], range), [30, 50])
  const slices = slicesOf(range, [50, 30])
  t.deepEqual(slices, [
    { start: 10, end: 30 },
    { start: 30, end: 50 },
    { start: 50, end: 100 },
  ])
  t.deepEqual(slicesOf({ start: 5, end: 5 }, [1]), [])
  t.is(sliceIndexAt(slices, 30), 1)
  t.is(sliceIndexAt(slices, 99), 2)
  t.is(sliceIndexAt(slices, 100), -1)
})

test('markers are added and taken away', (t) => {
  const range = { start: 0, end: 1000 }
  let markers = addMarker([], 500, range)
  t.deepEqual(markers, [500])
  // Too close to another, or to an edge.
  t.deepEqual(addMarker(markers, 510, range), [500])
  t.deepEqual(addMarker(markers, 10, range), [500])
  t.deepEqual(addMarker(markers, 995, range), [500])
  markers = addMarker(markers, 200, range)
  t.deepEqual(markers, [200, 500])
  t.deepEqual(removeNearestMarker(markers, 260), [500])
  t.deepEqual(removeNearestMarker([], 260), [])
  const full = Array.from(
    { length: MAX_SLICES - 1 },
    (_, index) => index * 10 + 10
  )
  t.is(addMarker(full, 5000, { start: 0, end: 10_000 }).length, MAX_SLICES - 1)
})

test('a slice is a faded copy', (t) => {
  const data = new Float32Array(1000).fill(0.5)
  const slice = cutSlice(
    data,
    { start: 100, end: 300 },
    {
      sampleRate: 10_000,
      fadeIn: 0.001,
      fadeOut: 0.002,
    }
  )
  t.is(slice.length, 200)
  t.is(slice[0], 0)
  t.is(slice[100], 0.5)
  t.true(slice[199]! < 0.05)
  t.is(data[100], 0.5)
  t.is(cutSlice(data, { start: 900, end: 2000 }).length, 100)
})

test('waveform peaks give a min and max for each column', (t) => {
  const data = Float32Array.from([0, 1, -1, 0.5, 0, -0.25, 0, 0])
  t.deepEqual(waveformPeaks(data, { start: 0, end: 8 }, 4), [
    { min: 0, max: 1 },
    { min: -1, max: 0.5 },
    { min: -0.25, max: 0 },
    { min: 0, max: 0 },
  ])
  // More columns than frames repeat the frames.
  t.is(waveformPeaks(data, { start: 0, end: 2 }, 6).length, 6)
  t.deepEqual(waveformPeaks(data, { start: 0, end: 8 }, 0), [])
})

test('names are made safe for a folder', (t) => {
  t.is(safeName('My Vocal Chop!'), 'my-vocal-chop')
  t.is(safeName('../../etc'), 'etc')
  t.is(safeName('café  loop__2'), 'café-loop-2')
  t.is(safeName('///'), 'sample')
  t.is(safeName('x'.repeat(80)).length, 40)
  t.is(safeName('///', 'song'), 'song')
})

test('names keep letters and digits in any script', (t) => {
  t.is(safeName('東京の夜 2'), '東京の夜-2')
  t.is(safeName('ドラム ガ'), 'ドラム-ガ')
  t.is(safeName('Ночной Бас'), 'ночной-бас')
  t.is(safeName('한국어 노래'), '한국어-노래')
  t.is(safeName('नमस्ते दुनिया'), 'नमस्ते-दुनिया')
  // Full-width letters and spaces become their plain forms.
  t.is(safeName('ＦＵＬＬ　ｗｉｄｔｈ'), 'full-width')
  // Forty characters as seen, never half of one.
  t.is(safeName('東'.repeat(50)), '東'.repeat(40))
  t.is(safeName('é'.repeat(50)), 'é'.repeat(40))
})

test('names lose emoji and characters unsafe in a file name', (t) => {
  t.is(safeName('🎹 piano 🎵'), 'piano')
  t.is(safeName('🎹🎵'), 'sample')
  t.is(safeName('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij')
  t.is(safeName('\u{7}bell\u{0}\n'), 'bell')
  t.is(safeName('  ..hidden.. '), 'hidden')
  t.is(safeName('take.wav'), 'takewav')
  // Names Windows keeps for devices.
  t.is(safeName('CON'), 'con_')
  t.is(safeName('com1'), 'com1_')
  t.is(safeName('console'), 'console')
})

test('the name a set will be saved under can be shown first', (t) => {
  const directory = temporary()
  t.is(sliceSetName('東京 Loop', { directory }), '東京-loop')
  fs.mkdirSync(path.join(directory, '東京-loop'))
  fs.mkdirSync(path.join(directory, '東京-loop-2'))
  t.is(sliceSetName('東京 Loop', { directory }), '東京-loop-3')
  t.is(sliceSetName('東京 Loop', { directory, replace: true }), '東京-loop')
  const data = hits(1, [0.1])
  const saved = saveSliceSet(
    '東京 Loop',
    {
      data,
      sampleRate: rate,
      trim: { start: 0, end: data.length },
      markers: [],
    },
    { directory }
  )
  t.is(saved.name, '東京-loop-3')
  t.is(sliceFileName(0), '01.wav')
  t.is(sliceFileName(11), '12.wav')
})

test('the slices folder is shared and can be moved', (t) => {
  t.is(
    slicesDirectory({ environment: {}, platform: 'linux', home: '/home/me' }),
    '/home/me/.config/tsoundkit/slices'
  )
  t.is(
    slicesDirectory({
      environment: Object.fromEntries([
        ['TSOUNDKIT_SLICES_DIR', '/data/slices'],
      ]),
      platform: 'linux',
      home: '/home/me',
    }),
    '/data/slices'
  )
  // A relative path is ignored.
  t.is(
    slicesDirectory({
      environment: Object.fromEntries([
        ['TSOUNDKIT_SLICES_DIR', 'slices'],
        ['TSOUNDKIT_CONFIG_DIR', '/cfg'],
      ]),
      platform: 'linux',
      home: '/home/me',
    }),
    '/cfg/tsoundkit/slices'
  )
})

test('a slice set is saved, listed and loaded', (t) => {
  const directory = temporary()
  const data = hits(1, [0.1, 0.4, 0.7])
  const trim = trimRange(data, { sampleRate: rate })
  const markers = detectOnsets(data, { sampleRate: rate, range: trim })
  const saved = saveSliceSet(
    'Drum Loop',
    { data, sampleRate: rate, trim, markers },
    { directory }
  )
  t.is(saved.name, 'drum-loop')
  t.true(isSliceSet(saved.folder))
  t.deepEqual(fs.readdirSync(saved.folder).toSorted(), [
    '01.wav',
    '02.wav',
    '03.wav',
    'slices.json',
    'take.wav',
  ])
  const manifest = readSliceManifest(saved.folder)
  t.is(manifest.slices.length, 3)
  t.deepEqual(manifest.trim, trim)
  // The take is kept whole, so it can be cut again.
  const whole = fs.readFileSync(path.join(saved.folder, 'take.wav'))
  t.is(decodeWav(whole).data.length, data.length)
  const first = decodeWav(fs.readFileSync(path.join(saved.folder, '01.wav')))
  t.is(first.data.length, manifest.slices[0]!.end - manifest.slices[0]!.start)

  // The same name again goes in a new folder.
  const again = saveSliceSet(
    'drum loop',
    { data, sampleRate: rate, trim, markers: [] },
    { directory }
  )
  t.is(again.name, 'drum-loop-2')
  t.deepEqual(
    listSliceSets(directory)
      .map((set) => `${set.name}: ${set.slices}`)
      .toSorted((a, b) => a.localeCompare(b)),
    ['drum-loop-2: 1', 'drum-loop: 3']
  )

  // Replacing keeps the name and drops the old slices.
  const replaced = saveSliceSet(
    'drum-loop',
    { data, sampleRate: rate, trim, markers: markers.slice(0, 1) },
    { directory, replace: true }
  )
  t.is(replaced.folder, saved.folder)
  t.false(fs.existsSync(path.join(saved.folder, '03.wav')))

  const loaded = loadSliceSet(saved.folder, 16_000)
  t.is(loaded.slices.length, 2)
  t.deepEqual(loaded.problems, [])
  t.is(loaded.slices[0]!.name, '1')
  // Resampled to the rate asked for.
  t.true(
    Math.abs(
      loaded.slices[0]!.sound.length -
        (manifest.slices[0]!.end - manifest.slices[0]!.start) * 2
    ) <= 2
  )
})

test('saveSliceSetAsync saves the same set without holding up the sound', async (t) => {
  const directory = temporary()
  const data = hits(1, [0.1, 0.4, 0.7])
  const trim = trimRange(data, { sampleRate: rate })
  const markers = detectOnsets(data, { sampleRate: rate, range: trim })
  const take = { data, sampleRate: rate, trim, markers }
  const options = {
    directory,
    kind: 'instrument' as const,
    notes: [60, undefined, 64],
    loops: [{ start: 10, end: 200 }],
  }
  const sync = saveSliceSet('Drum Loop', take, options)

  // The main thread gets turns while it works.
  let turns = 0
  const ticker = setInterval(() => {
    turns++
  }, 0)
  const saving = saveSliceSetAsync('Drum Loop', take, options)
  t.true(saving instanceof Promise)
  const saved = await saving
  clearInterval(ticker)
  t.true(turns > 0)

  t.is(saved.name, 'drum-loop-2', 'a free name, as saveSliceSet picks')
  t.deepEqual(
    { ...saved.manifest, name: sync.name },
    sync.manifest,
    'the same slices.json'
  )
  for (const file of fs.readdirSync(sync.folder)) {
    if (file === 'slices.json') {
      continue
    }

    t.deepEqual(
      fs.readFileSync(path.join(saved.folder, file)),
      fs.readFileSync(path.join(sync.folder, file)),
      file
    )
  }

  t.false(
    fs.readdirSync(saved.folder).some((file) => file.endsWith('.tmp')),
    'no temporary files left'
  )

  const replaced = await saveSliceSetAsync(
    'drum-loop',
    { ...take, markers: markers.slice(0, 1) },
    { directory, replace: true }
  )
  t.is(replaced.folder, sync.folder)
  t.false(fs.existsSync(path.join(sync.folder, '03.wav')))
  t.is(readSliceManifest(sync.folder).slices.length, 2)

  await t.throwsAsync(
    saveSliceSetAsync(
      'empty',
      { ...take, trim: { start: 5, end: 5 } },
      {
        directory,
      }
    ),
    { message: /nothing to save/v }
  )
})

test('a slice longer than a one-shot still loads', (t) => {
  const directory = temporary()
  const data = new Float32Array(30 * rate).fill(0.25)
  const saved = saveSliceSet(
    'long-pad',
    {
      data,
      sampleRate: rate,
      trim: { start: 0, end: data.length },
      markers: [],
    },
    { directory }
  )
  t.is(saved.manifest.slices.length, 1)
  const loaded = loadSliceSet(saved.folder, rate)
  t.deepEqual(loaded.problems, [])
  t.is(loaded.slices.length, 1)
  t.true(Math.abs(loaded.slices[0]!.sound.length - data.length) <= 2)
})

test('a set keeps how it is played and the note of each slice', (t) => {
  const directory = temporary()
  const data = hits(1, [0.1, 0.4, 0.7])
  const trim = trimRange(data, { sampleRate: rate })
  const markers = detectOnsets(data, { sampleRate: rate, range: trim })
  const saved = saveSliceSet(
    'voice',
    { data, sampleRate: rate, trim, markers },
    { directory, kind: 'instrument', notes: [60, undefined, 200] }
  )
  t.is(saved.manifest.kind, 'instrument')
  const manifest = readSliceManifest(saved.folder)
  t.is(manifest.kind, 'instrument')
  t.deepEqual(
    manifest.slices.map((slice) => slice.note),
    [60, undefined, undefined]
  )
  t.false('note' in manifest.slices[1]!)
  const loaded = loadSliceSet(saved.folder, rate)
  t.is(loaded.kind, 'instrument')
  t.is(loaded.slices[0]!.note, 60)
  t.false('note' in loaded.slices[1]!)
  t.is(listSliceSets(directory)[0]!.kind, 'instrument')

  // A set saved without either is played as hits, as before.
  const plain = saveSliceSet(
    'loop',
    { data, sampleRate: rate, trim, markers },
    { directory }
  )
  t.false('kind' in readSliceManifest(plain.folder))
  t.is(loadSliceSet(plain.folder, rate).kind, 'hits')
  t.is(
    listSliceSets(directory).find((set) => set.name === 'loop')!.kind,
    'hits'
  )
})

test('a kind or note a set has that is not known is left out', (t) => {
  const directory = temporary()
  const data = hits(1, [0.1, 0.4])
  const trim = trimRange(data, { sampleRate: rate })
  const saved = saveSliceSet(
    'odd',
    { data, sampleRate: rate, trim, markers: [] },
    { directory }
  )
  const file = path.join(saved.folder, 'slices.json')
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<
    string,
    unknown
  > & { slices: Array<Record<string, unknown>> }
  manifest['kind'] = 'loop'
  manifest.slices[0]!['note'] = 60.5
  fs.writeFileSync(file, JSON.stringify(manifest))
  const read = readSliceManifest(saved.folder)
  t.false('kind' in read)
  t.false('note' in read.slices[0]!)
  t.is(loadSliceSet(saved.folder, rate).kind, 'hits')
})

test('a slice keeps its loop, in frames of its own file', (t) => {
  const directory = temporary()
  const data = hits(1, [0.1, 0.5])
  const trim = { start: 0, end: data.length }
  const markers = [Math.round(rate * 0.4)]
  const saved = saveSliceSet(
    'held',
    { data, sampleRate: rate, trim, markers },
    {
      directory,
      kind: 'instrument',
      // The second loop ends past its slice, so it is left out.
      loops: [
        { start: 100, end: 2000 },
        { start: 10, end: data.length },
      ],
    }
  )
  const manifest = readSliceManifest(saved.folder)
  t.like(manifest.slices[0], { loopStart: 100, loopEnd: 2000 })
  t.false('loopStart' in manifest.slices[1]!)
  t.false('loopEnd' in manifest.slices[1]!)
  t.deepEqual(loadSliceSet(saved.folder, rate).slices[0]!.loop, {
    start: 100,
    end: 2000,
  })
  t.false('loop' in loadSliceSet(saved.folder, rate).slices[1]!)
  // Loaded at twice the rate, the loop is at twice the frames.
  t.deepEqual(loadSliceSet(saved.folder, rate * 2).slices[0]!.loop, {
    start: 200,
    end: 4000,
  })
})

test('a loop that is broken or only half there is left out', (t) => {
  const directory = temporary()
  const data = hits(1, [0.1])
  const saved = saveSliceSet(
    'odd-loop',
    {
      data,
      sampleRate: rate,
      trim: { start: 0, end: data.length },
      markers: [],
    },
    { directory }
  )
  const file = path.join(saved.folder, 'slices.json')
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    slices: Array<Record<string, unknown>>
  }
  for (const loop of [
    { loopStart: 100 },
    { loopStart: 100, loopEnd: 50 },
    { loopStart: 1.5, loopEnd: 400 },
    { loopStart: '0', loopEnd: 400 },
    { loopStart: 0, loopEnd: data.length + 1 },
  ]) {
    const { loopStart: _start, loopEnd: _end, ...rest } = manifest.slices[0]!
    manifest.slices[0] = { ...rest, ...loop }
    fs.writeFileSync(file, JSON.stringify(manifest))
    const read = readSliceManifest(saved.folder)
    t.false('loopStart' in read.slices[0]!)
    t.false('loop' in loadSliceSet(saved.folder, rate).slices[0]!)
  }
})

test('an empty take is not saved', (t) => {
  t.throws(
    () =>
      saveSliceSet(
        'nothing',
        {
          data: new Float32Array(10),
          sampleRate: rate,
          trim: { start: 5, end: 5 },
          markers: [],
        },
        { directory: temporary() }
      ),
    { message: 'nothing to save: the take is empty' }
  )
})

test('a broken set is refused with a reason, and a missing slice is named', (t) => {
  const directory = temporary()
  t.throws(() => readSliceManifest(directory), { message: 'not a slice set' })
  fs.writeFileSync(path.join(directory, 'slices.json'), '{oops')
  t.throws(() => readSliceManifest(directory), {
    message: 'slices.json is broken',
  })
  fs.writeFileSync(
    path.join(directory, 'slices.json'),
    JSON.stringify({ format: 'tsoundkit-slices', version: 2 })
  )
  t.throws(() => readSliceManifest(directory), {
    message: 'made by a newer version (2)',
  })
  const manifest = {
    format: 'tsoundkit-slices',
    version: 1,
    name: 'x',
    sampleRate: rate,
    take: 'take.wav',
    trim: { start: 0, end: 10 },
    slices: [{ file: '../../secret.wav', start: 0, end: 10 }],
  }
  fs.writeFileSync(
    path.join(directory, 'slices.json'),
    JSON.stringify(manifest)
  )
  t.throws(() => readSliceManifest(directory), {
    message: 'slices.json is broken',
  })
  manifest.slices = [
    { file: '01.wav', start: 0, end: 10 },
    { file: '02.wav', start: 10, end: 20 },
  ]
  fs.writeFileSync(
    path.join(directory, 'slices.json'),
    JSON.stringify(manifest)
  )
  fs.writeFileSync(
    path.join(directory, '01.wav'),
    encodeWav(new Float32Array(10), rate)
  )
  const loaded = loadSliceSet(directory, rate)
  t.is(loaded.slices.length, 1)
  t.deepEqual(loaded.problems, ['02.wav: not found'])
  t.deepEqual(listSliceSets(path.join(directory, 'nope')), [])
})

test('a long WAV file loads as a take to cut up', (t) => {
  const directory = temporary()
  const file = path.join(directory, 'long.wav')
  fs.writeFileSync(file, encodeWav(new Float32Array(rate * 30).fill(0.1), rate))
  const take = loadTake(file)
  t.is(take.sampleRate, rate)
  t.is(take.data.length, rate * 30)
  t.throws(() => loadTake(file, { maxSeconds: 10 }), {
    message: 'longer than 10 seconds',
  })
  t.throws(() => loadTake(file, { maxBytes: 100 }), { message: 'too big' })
  t.throws(() => loadTake(path.join(directory, 'nope.wav')), {
    message: 'not found',
  })
  t.throws(() => loadTake(directory), { message: 'not a file' })
})
