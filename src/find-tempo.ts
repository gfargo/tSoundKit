/**
Closer together than this, in seconds, notes are one chord.
*/
const CHORD_SECONDS = 0.04
/**
Fewer strikes than this say nothing about a tempo.
*/
const FEWEST_STRIKES = 4
/**
One octave of tempos: what fits one of these fits its half and its double.
*/
const FROM_TEMPO = 80
const TO_TEMPO = 160
const TEMPO_STEP = 0.05
const SIXTEENTHS = 4
/**
How far off the grid strikes are on average, in sixteenths, at the most. Any
that have nothing to do with the grid are about a quarter off.
*/
const MOST_OFF = 0.16
/**
What an octave away from the tempo there is costs, as sixteenths off.
*/
const FAR_COST = 0.08

/**
The tempo notes were played at, in BPM, with the first on the beat: the one
whose sixteenths they are closest to, and of those that fit about as well the
one nearest `near`. `times` are in seconds, in order. `near` itself when
there are too few notes, or no tempo fits them.
*/
export const findTempo = (times: readonly number[], near: number): number => {
  const strikes: number[] = []
  for (const time of times) {
    if (time - (strikes.at(-1) ?? -Infinity) > CHORD_SECONDS) {
      strikes.push(time)
    }
  }

  if (strikes.length < FEWEST_STRIKES) {
    return near
  }

  const start = strikes[0]!
  const averageOff = (tempo: number): number => {
    const sixteenth = 60 / tempo / SIXTEENTHS
    let off = 0
    for (const time of strikes) {
      const at = (time - start) / sixteenth
      off += Math.abs(at - Math.round(at))
    }

    return off / (strikes.length - 1)
  }

  let best = near
  let bestScore = Infinity
  const steps = Math.round((TO_TEMPO - FROM_TEMPO) / TEMPO_STEP)
  for (let step = 0; step < steps; step++) {
    const tempo = FROM_TEMPO + step * TEMPO_STEP
    const off = averageOff(tempo)
    const score = off + FAR_COST * Math.abs(Math.log2(tempo / near))
    if (!(off <= MOST_OFF && score < bestScore)) {
      continue
    }

    best = tempo
    bestScore = score
  }

  return best
}
