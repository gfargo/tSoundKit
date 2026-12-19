import { isSetName } from '../../sample-sets.js'
import {
  keepLoop as keepKitLoop,
  parseLoop as parseKitLoop,
  readLoop as readKitLoop,
  serializeLoop as serializeKitLoop,
  type KeepLoopOptions,
  type KeptLoop as KitKeptLoop,
  type LoopFormat,
} from '../../loop-file.js'
import { Looper as KitLooper } from '../../looper.js'
import { FakeEngine as KitFakeEngine } from '../loop-helpers.js'

/**
The looper as tPiano binds the kit's: each note keeps one of tPiano's
sounds, or a sample set, and its loop file is tPiano's (version 3, with the
beats to a bar, notes from A0 to C8, broken files kept aside as
`loop.broken-…` copies). The tests in this folder are tPiano's own looper,
loop file, keep-loop and sync tests, run on the kit, so the two stay one.
*/

const SOUNDS = ['piano', 'electric-piano', 'organ', 'pad', 'sampled'] as const
const SAMPLE_MODES = ['pitched', 'keys'] as const
type SoundName = (typeof SOUNDS)[number]
type SampleMode = (typeof SAMPLE_MODES)[number]

const isSound = (value: string): value is SoundName =>
  (SOUNDS as readonly string[]).includes(value)

const isSampleMode = (value: string): value is SampleMode =>
  (SAMPLE_MODES as readonly string[]).includes(value)

/**
The sound a tPiano loop note keeps (`NoteSound` there).
*/
export type NoteSound =
  | { readonly name: Exclude<SoundName, 'sampled'> }
  | {
      readonly name: 'sampled'
      readonly set: string
      readonly mode: SampleMode
    }

export const LOWEST_MIDI = 21
export const HIGHEST_MIDI = 108

/**
The loop file tPiano keeps.
*/
export const TPIANO_LOOPS: LoopFormat<NoteSound> = {
  app: 'tPiano',
  meter: true,
  midi: { lowest: LOWEST_MIDI, highest: HIGHEST_MIDI },
  brokenCopies: true,
  sound: {
    write: (sound) =>
      sound.name === 'sampled'
        ? { sound: sound.name, set: sound.set, mode: sound.mode }
        : { sound: sound.name },
    read({ sound, set, mode }) {
      if (sound === undefined) {
        return undefined
      }

      if (typeof sound !== 'string' || !isSound(sound)) {
        throw new Error("a note's sound isn't one tPiano plays")
      }

      if (sound !== 'sampled') {
        return { name: sound }
      }

      if (
        typeof set !== 'string' ||
        typeof mode !== 'string' ||
        !isSetName(set) ||
        !isSampleMode(mode)
      ) {
        throw new Error("a sampled note doesn't say which set it plays")
      }

      return { name: sound, set, mode }
    },
  },
}

export class Looper extends KitLooper<NoteSound> {}

export class FakeEngine extends KitFakeEngine<NoteSound> {}

export { FakeLink } from '../loop-helpers.js'

export type KeptLoop = KitKeptLoop<NoteSound>

export const serializeLoop = (loop: KeptLoop): string =>
  serializeKitLoop(loop, TPIANO_LOOPS)

export const parseLoop = (text: string) => parseKitLoop(text, TPIANO_LOOPS)

export const readLoop = (file: string) => readKitLoop(file, TPIANO_LOOPS)

export const keepLoop = (options: Omit<KeepLoopOptions<NoteSound>, 'format'>) =>
  keepKitLoop({ ...options, format: TPIANO_LOOPS })
