import test from 'ava'
import { Line } from '../fx-parts.js'
import {
  applyChain,
  Chain,
  CHAIN_VERSION,
  type ChainSpec,
  createEffect,
  type Delay,
  divisionSeconds,
  type Duck,
  EFFECT_KINDS,
  EFFECT_PARAMS,
  type Filter,
  type FxParam,
  type FxValue,
  LOOKS,
  parseChain,
  stepParam,
} from '../fx.js'

const sampleRate = 44_100
const context = { sampleRate, tempo: 120 }

const sine = (hertz: number, seconds: number, level = 0.5): Float32Array => {
  const frames = Math.round(seconds * sampleRate)
  const audio = new Float32Array(frames * 2)
  for (let frame = 0; frame < frames; frame++) {
    const value = Math.sin((2 * Math.PI * hertz * frame) / sampleRate) * level
    audio[frame * 2] = value
    audio[frame * 2 + 1] = value
  }

  return audio
}

const impulse = (seconds: number): Float32Array => {
  const audio = new Float32Array(Math.round(seconds * sampleRate) * 2)
  audio[0] = 1
  audio[1] = 1
  return audio
}

const rms = (audio: Float32Array, from = 0, to = audio.length / 2): number => {
  let sum = 0
  for (let frame = from; frame < to; frame++) {
    sum += audio[frame * 2]! ** 2
  }

  return Math.sqrt(sum / Math.max(1, to - from))
}

const peakFrame = (audio: Float32Array, from: number): number => {
  let best = from
  for (let frame = from; frame < audio.length / 2; frame++) {
    if (Math.abs(audio[frame * 2]!) > Math.abs(audio[best * 2]!)) {
      best = frame
    }
  }

  return best
}

test('every effect describes its settings', (t) => {
  for (const kind of EFFECT_KINDS) {
    const effect = createEffect(kind, context)
    t.is(effect.kind, kind)
    t.is(effect.params, EFFECT_PARAMS[kind])
    const keys = new Set<string>()
    for (const param of effect.params) {
      t.false(keys.has(param.key), `${kind} repeats ${param.key}`)
      keys.add(param.key)
      t.true(param.label.length <= 7, `${kind} ${param.label} is too long`)
      t.is(effect.get(param.key), param.default)
      if (param.kind === 'number') {
        t.true(param.min <= param.default && param.default <= param.max)
        t.is(typeof param.text(param.default), 'string')
      } else {
        t.true(param.choices.includes(param.default))
      }
    }
  }
})

test('settings are clamped and checked', (t) => {
  const delay = createEffect('delay', context)
  delay.set('feedback', 3)
  t.is(delay.get('feedback'), 0.95)
  delay.set('feedback', -1)
  t.is(delay.get('feedback'), 0)
  t.throws(() => {
    delay.set('pingpong', 'sideways')
  })
  t.throws(() => {
    delay.set('feedback', NaN)
  })
  t.throws(() => {
    delay.set('loudness', 1)
  })
  t.throws(() => delay.get('loudness'))
})

test('steps a setting along its knob', (t) => {
  const [mode, , decay] = EFFECT_PARAMS.reverb
  t.is(stepParam(mode!, 'room', 1), 'plate')
  t.is(stepParam(mode!, 'room', -1), 'plate')
  const longer = stepParam(decay!, 2, 1) as number
  t.true(longer > 2 && longer < 2.5)
  t.is(stepParam(decay!, 12, 10, true), 12)
  const mix = EFFECT_PARAMS.reverb.find((param) => param.key === 'mix')!
  t.is(stepParam(mix, 0.3, 1), 0.32)
  t.is(stepParam(mix, 0, -1), 0)
})

test('steps every setting from end to end, whatever its knob starts at', (t) => {
  const sweep = (param: FxParam, from: number, to: number, big: boolean) => {
    const direction = Math.sign(to - from)
    let value = from
    for (let presses = 0; value !== to && presses < 200; presses++) {
      const next = stepParam(param, value, direction, big) as number
      t.true((next - value) * direction > 0, `${param.key} stuck at ${value}`)
      value = next
    }

    t.is(value, to, param.key)
  }

  for (const param of Object.values(EFFECT_PARAMS).flat()) {
    if (param.kind === 'choice') {
      continue
    }

    for (const big of [false, true]) {
      sweep(param, param.min, param.max, big)
      sweep(param, param.max, param.min, big)
    }
  }
})

test('pre-delay, which starts at 0, moves by an even share of its range', (t) => {
  const predelay = EFFECT_PARAMS.reverb.find(({ key }) => key === 'predelay')!
  t.is(stepParam(predelay, 10, 1), 15)
  t.is(stepParam(predelay, 10, -1), 5)
  t.is(stepParam(predelay, 0, 1, true), 25)
  t.is(stepParam(predelay, 250, 1), 250)
})

test('a setting that is not a number steps from its default', (t) => {
  for (const kind of EFFECT_KINDS) {
    for (const param of EFFECT_PARAMS[kind]) {
      if (param.kind === 'choice') {
        continue
      }

      const expected = stepParam(param, param.default, 1)
      for (const broken of [NaN, null as unknown as FxValue]) {
        t.is(stepParam(param, broken, 1), expected, `${kind} ${param.key}`)
      }
    }
  }
})

test('silence stays silent and every output is a number', (t) => {
  for (const kind of EFFECT_KINDS) {
    const effect = createEffect(kind, context)
    const quiet = new Float32Array(4096)
    effect.process(quiet)
    t.true(
      quiet.every((value) => value === 0),
      `${kind} made sound from nothing`
    )
    const loud = sine(220, 0.2, 0.9)
    for (const param of effect.params) {
      if (param.kind === 'number') {
        effect.set(param.key, param.max)
      }
    }

    effect.process(loud)
    t.true(
      loud.every((value) => Number.isFinite(value)),
      `${kind} made something that isn't a number`
    )
    t.true(effect.tail() >= 0)
  }
})

test('a mix of zero passes the sound through', (t) => {
  for (const kind of ['reverb', 'drive', 'crush', 'filter'] as const) {
    const effect = createEffect(kind, context)
    effect.set('mix', 0)
    effect.reset()
    const audio = sine(440, 0.1)
    const dry = new Float32Array(audio)
    effect.process(audio)
    let largest = 0
    for (const [index, element] of audio.entries()) {
      largest = Math.max(largest, Math.abs(element - dry[index]!))
    }

    t.true(largest < 1e-6, `${kind} changed the sound by ${largest}`)
  }
})

test('a reverb rings after the sound stops and then dies away', (t) => {
  const reverb = createEffect('reverb', context)
  reverb.set('decay', 1)
  reverb.set('mix', 1)
  reverb.set('predelay', 0)
  reverb.reset()
  const audio = impulse(3)
  reverb.process(audio)
  const early = rms(
    audio,
    Math.round(0.05 * sampleRate),
    Math.round(0.3 * sampleRate)
  )
  const late = rms(
    audio,
    Math.round(2 * sampleRate),
    Math.round(2.5 * sampleRate)
  )
  t.true(early > 1e-4, 'it rang')
  // A 1 second decay loses 60 dB a second.
  t.true(late < early / 300, `it still rang at ${late} against ${early}`)
  t.true(reverb.tail() > 0 || late < 1e-5)
  const silence = new Float32Array(sampleRate * 2 * 2)
  reverb.process(silence)
  t.is(reverb.tail(), 0)
})

test('a delay repeats after its time', (t) => {
  const delay = createEffect('delay', context) as Delay
  delay.set('sync', 'off')
  delay.set('time', 250)
  delay.set('mix', 1)
  delay.set('tone', 20_000)
  delay.reset()
  const audio = impulse(0.6)
  delay.process(audio)
  t.true(Math.abs(peakFrame(audio, 100) - Math.round(0.25 * sampleRate)) <= 2)
})

test('a synced delay follows the tempo', (t) => {
  const delay = createEffect('delay', { sampleRate, tempo: 120 }) as Delay
  delay.set('sync', '1/8')
  t.is(delay.seconds, 0.25)
  delay.setTempo(60)
  t.is(delay.seconds, 0.5)
  delay.setCompensation(0.02)
  t.is(Math.round(delay.seconds * 1000), 480)
  t.is(divisionSeconds('1/4.', 120), 0.75)
  t.is(divisionSeconds('1 bar', 120), 2)
})

test('compensation brings every echo forward alike, not closer together', (t) => {
  for (const pingpong of ['off', 'on']) {
    const delay = createEffect('delay', context) as Delay
    delay.set('sync', 'off')
    delay.set('time', 200)
    delay.set('feedback', 0.8)
    delay.set('tone', 20_000)
    delay.set('mix', 1)
    delay.set('pingpong', pingpong)
    delay.setCompensation(0.05)
    delay.reset()
    const audio = new Float32Array(sampleRate * 2)
    audio[0] = 1
    audio[1] = 1
    delay.process(audio)
    for (const echo of [0.15, 0.35, 0.55]) {
      const at = Math.round(echo * sampleRate)
      const near = audio.subarray((at - 20) * 2, (at + 20) * 2)
      t.true(Math.max(...near) > 0.1, `an echo at ${echo} s, ${pingpong}`)
    }

    for (const gap of [0.2, 0.3, 0.45]) {
      const at = Math.round(gap * sampleRate)
      const near = audio.subarray((at - 20) * 2, (at + 20) * 2)
      t.true(Math.max(...near) < 0.01, `none at ${gap} s, ${pingpong}`)
    }
  }
})

test('a low-pass filter takes off the highs', (t) => {
  const filter = createEffect('filter', context)
  filter.set('cutoff', 500)
  filter.reset()
  const high = sine(5000, 0.2)
  filter.process(high)
  t.true(rms(high, 2000) < 0.02)
  const low = sine(100, 0.2)
  filter.reset()
  filter.process(low)
  t.true(rms(low, 2000) > 0.3)
})

test('a filter LFO moves the cutoff with the beat', (t) => {
  const filter = createEffect('filter', context) as Filter
  filter.set('cutoff', 1000)
  filter.set('lfo', '1 bar')
  filter.set('depth', 2)
  filter.reset()
  filter.setBeat(0)
  t.is(Math.round(filter.cutoff), 500)
  filter.setBeat(2)
  t.is(Math.round(filter.cutoff), 2000)
})

test('drive keeps loud sounds in bounds', (t) => {
  for (const character of ['soft', 'tape', 'fold']) {
    const drive = createEffect('drive', context)
    drive.set('character', character)
    drive.set('amount', 1)
    drive.set('tone', 20_000)
    drive.reset()
    const audio = sine(110, 0.3, 1)
    drive.process(audio)
    let peak = 0
    for (const value of audio) {
      peak = Math.max(peak, Math.abs(value))
    }

    t.true(peak < 2, `${character} peaked at ${peak}`)
    t.true(rms(audio, 4000) > 0.1, `${character} went quiet`)
  }
})

test('a compressor turns loud sound down by its ratio', (t) => {
  const compressor = createEffect('compressor', context)
  compressor.set('threshold', -20)
  compressor.set('ratio', 4)
  compressor.set('attack', 1)
  compressor.reset()
  // A steady 0 dB square, 20 dB over the threshold, comes out 15 dB down.
  const audio = new Float32Array(sampleRate * 2)
  audio.fill(1)
  compressor.process(audio)
  const level = 20 * Math.log10(Math.abs(audio.at(-2)!))
  t.true(Math.abs(level + 15) < 0.5, `came out at ${level} dB`)
})

test('a compressor can listen to a sidechain', (t) => {
  const compressor = createEffect('compressor', context)
  compressor.set('listen', 'sidechain')
  compressor.set('threshold', -30)
  compressor.set('ratio', 10)
  compressor.reset()
  const audio = sine(220, 0.3, 0.1)
  const quietSide = new Float32Array(audio.length)
  const copy = new Float32Array(audio)
  compressor.process(copy, undefined, quietSide)
  t.true(Math.abs(rms(copy, 4000) - rms(audio, 4000)) < 1e-3)
  const loudSide = new Float32Array(audio.length).fill(1)
  compressor.process(audio, undefined, loudSide)
  t.true(rms(audio, 4000) < rms(copy, 4000) / 4)
})

test('a duck dips on a hit and swells back', (t) => {
  const duck = createEffect('duck', context) as Duck
  duck.set('shape', '1/4')
  duck.set('depth', 1)
  duck.reset()
  const audio = new Float32Array(sampleRate * 2).fill(0.5)
  const side = new Float32Array(audio.length)
  side[0] = 1
  side[1] = 1
  duck.process(audio, undefined, side)
  const at = (seconds: number) => audio[Math.round(seconds * sampleRate) * 2]!
  t.true(at(0.02) < 0.15, `dipped to ${at(0.02)}`)
  t.true(at(0.55) > 0.49, `came back to ${at(0.55)}`)
  const byHand = new Float32Array(sampleRate).fill(0.5)
  duck.trigger()
  duck.process(byHand)
  t.true(byHand[Math.round(0.02 * sampleRate) * 2]! < 0.15)
})

test('an EQ boosts the low end and leaves the highs', (t) => {
  const eq = createEffect('eq', context)
  eq.set('low', 6)
  eq.set('lowFreq', 200)
  eq.reset()
  const low = sine(40, 1)
  eq.process(low)
  t.true(Math.abs(rms(low, 4000) / (0.5 / Math.SQRT2) - 2) < 0.15)
  eq.reset()
  const high = sine(5000, 0.2)
  eq.process(high)
  t.true(Math.abs(rms(high, 4000) / (0.5 / Math.SQRT2) - 1) < 0.05)
})

test('a crush keeps few levels', (t) => {
  const crush = createEffect('crush', context)
  crush.set('bits', 2)
  crush.set('rate', 44_100)
  crush.reset()
  const audio = sine(100, 0.1, 0.9)
  crush.process(audio)
  const levels = new Set(audio)
  t.true(levels.size <= 5, `found ${levels.size} levels`)
})

test('a chain saves and loads', (t) => {
  const chain = new Chain(context)
  chain.name = 'Mine'
  chain.add('filter').effect.set('cutoff', 800)
  chain.add('delay')
  const reverb = chain.add('reverb', 0)
  reverb.bypass = true
  t.deepEqual(
    chain.slots.map((slot) => slot.effect.kind),
    ['reverb', 'filter', 'delay']
  )
  chain.move(0, 2)
  const spec = chain.toJSON()
  t.deepEqual(spec, {
    version: CHAIN_VERSION,
    name: 'Mine',
    slots: [
      { effect: 'filter', params: { cutoff: 800 } },
      { effect: 'delay' },
      { effect: 'reverb', bypass: true },
    ],
  })
  const text = JSON.stringify(chain)
  const saved: unknown = JSON.parse(text)
  const loaded = new Chain(context, parseChain(saved).chain)
  t.deepEqual(loaded.toJSON(), spec)
  t.is(loaded.latency, 0)
  loaded.remove(0)
  t.is(loaded.slots.length, 2)
})

test('reading a chain says what was wrong', (t) => {
  t.deepEqual(parseChain('reverb').problems, ['A chain must be an object'])
  const { chain, problems } = parseChain({
    version: 9,
    slots: [
      { effect: 'flanger' },
      { effect: 'delay', params: { feedback: 5, sync: 'often', color: 1 } },
      { effect: 'eq', bypass: 'yes' },
    ],
  })
  t.deepEqual(chain.slots, [
    { effect: 'delay', params: { feedback: 0.95 } },
    { effect: 'eq' },
  ])
  t.is(problems.length, 5)
  t.true(problems[0]!.includes('newer version'))
  t.true(problems[1]!.startsWith('Slot 1 has an unknown effect'))
})

test('a number saved as NaN goes back to its default and the rest is kept', (t) => {
  // JSON writes NaN as null.
  for (const predelay of [NaN, null]) {
    const { chain, problems } = parseChain({
      version: CHAIN_VERSION,
      slots: [{ effect: 'reverb', params: { predelay, decay: 5 } }],
    })
    t.deepEqual(problems, [])
    t.deepEqual(chain.slots, [{ effect: 'reverb', params: { decay: 5 } }])
    const [slot] = new Chain(context, chain).slots
    t.is(slot!.effect.get('predelay'), 10)
  }
})

test('every look loads cleanly', (t) => {
  const names = new Set<string>()
  for (const look of LOOKS) {
    t.false(names.has(look.name))
    names.add(look.name)
    for (const spec of [look.space, look.echo, look.master]) {
      t.deepEqual(parseChain(spec).problems, [], look.name)
      const chain = new Chain(context, spec)
      const audio = sine(220, 0.1)
      chain.process(audio)
      t.true(audio.every((value) => Number.isFinite(value)))
    }
  }
})

test('applying a chain adds its tail', (t) => {
  const spec: ChainSpec = {
    version: CHAIN_VERSION,
    slots: [{ effect: 'delay', params: { sync: '1/4', feedback: 0.3 } }],
  }
  const audio = sine(440, 0.5)
  const result = applyChain(audio, spec, { sampleRate, tempo: 120 })
  t.true(result.length > audio.length)
  t.true(result.length <= audio.length + 10 * sampleRate * 2)
  t.is(audio[0], 0)
  const plain = applyChain(audio, spec, { sampleRate, tail: false })
  t.is(plain.length, audio.length)
})

test('a line read a hair past its oldest sample gives a number', (t) => {
  const line = new Line(100)
  line.write(1)
  line.write(0.5)
  // The place to read rounds to the end of the buffer, not into it.
  t.is(line.read(2 + 1e-15 * 2), 1)
  t.false(Number.isNaN(line.read(2.000000000000001)))
})
