import test from 'ava'
import { findTempo } from '../find-tempo.js'

/**
Times of strikes at `beats`, played at `tempo` and each a little off.
*/
const played = (tempo: number, beats: readonly number[]): number[] =>
  beats.map(
    (beat, index) =>
      5 + (beat * 60) / tempo + [0, 0.012, -0.01, 0.006][index % 4]!
  )

const QUARTERS = [0, 1, 2, 3, 4, 5, 6, 7]
const EIGHTHS = QUARTERS.map((beat) => beat / 2)
const TUNE = [0, 1, 1.5, 2, 3.25, 4, 5, 5.5, 6, 7.5]

test('finds the tempo notes were played at', (t) => {
  for (const tempo of [88, 100, 118, 132]) {
    for (const beats of [EIGHTHS, TUNE]) {
      const times = played(tempo, beats)
      const found = findTempo(times, tempo + 6)
      const off = Math.abs(found - tempo)
      t.true(off < 1.5, `${tempo}: ${found}`)
    }
  }

  const slow = findTempo(played(104, QUARTERS), 100)
  t.true(Math.abs(slow - 104) < 1.5)
})

test('keeps the tempo there is when the notes say nothing', (t) => {
  t.is(findTempo([], 96), 96)
  t.is(findTempo([1, 1.5, 2], 96), 96, 'too few')
  t.is(findTempo([1, 1.01, 1.02, 1.03, 1.035], 96), 96, 'one chord')
})
