import { barsText, noteCount } from './loop-file.js'
import type { Capture, Looper, PickLoop } from './looper.js'

/*
What the apps with several loops say about them, so they all say it the same
way.
*/

const notesText = (count: number): string =>
  count === 1 ? '1 note' : `${count} notes`

/**
Which loop is there, or will be from the next bar: `Loop 2`.
*/
export const loopName = <Sound>(looper: Looper<Sound>): string =>
  `Loop ${(looper.nextLoop ?? looper.loopIndex) + 1}`

/**
Which loop is on, for the screen: `loop 2/4`, or `loop 2/4 → 3` while the
next one waits for its bar. Undefined while only the first is in use, so an
app looks as it always did until there is a second.
*/
export const loopPlaceText = <Sound>(
  looper: Looper<Sound>
): string | undefined => {
  const { loopCount, loopIndex, nextLoop } = looper
  if (nextLoop !== undefined) {
    return `loop ${loopIndex + 1}/${loopCount} → ${nextLoop + 1}`
  }

  const name = `loop ${loopIndex + 1}/${loopCount}`
  if (loopIndex > 0) {
    return name
  }

  // On the first: named once another has notes.
  return Array.from({ length: loopCount }, (_, at) => at)
    .slice(1)
    .every((at) => looper.isEmptyLoop(at))
    ? undefined
    : name
}

/**
How many layers the loop has, for a controller's screen: `3 layers`. Nothing
while one is being recorded, or without any.
*/
export const layersText = <Sound>(looper: Looper<Sound>): string => {
  const { layerCount } = looper
  if (layerCount === 0 || looper.recordingNow) {
    return ''
  }

  return layerCount === 1 ? '1 layer' : `${layerCount} layers`
}

/**
What to say once `looper.pickLoop` has picked a loop.
*/
export const pickedLoopText = <Sound>(
  looper: Looper<Sound>,
  picked: PickLoop
): string => {
  const name = loopName(looper)
  if (picked === 'next-bar') {
    return looper.isEmptyLoop(looper.nextLoop ?? looper.loopIndex)
      ? `${name} is empty: the loop stops at the next bar`
      : `${name} starts at the next bar`
  }

  const loop = looper.kept()
  return loop === undefined
    ? `${name} of ${looper.loopCount} is empty`
    : `${name} of ${looper.loopCount}: ${barsText(loop)}, ${notesText(noteCount(loop))}`
}

/**
Copy the loop and say what came of it: into the next empty one, or to `to`.
*/
export const copyLoopNow = <Sound>(
  looper: Looper<Sound>,
  to?: number
): string => {
  if (looper.layerCount === 0) {
    return 'There is no loop to copy'
  }

  const from = looper.loopIndex
  const copy = looper.copyLoop({ to })
  if (copy !== undefined) {
    // Making room can have moved the original back by one.
    const original = to === undefined ? copy - 1 : from
    return `Copied loop ${original + 1} to loop ${copy + 1}, and you're on the copy`
  }

  return to === undefined
    ? `All ${looper.loopCount} loops have notes: clear one to copy into`
    : to === from
      ? `This is loop ${to + 1} already`
      : `Loop ${to + 1} has notes: clear it first to copy there`
}

/**
What to say once `looper.capture` has captured what was played.
*/
export const capturedText = (captured: Capture): string => {
  switch (captured.result) {
    case 'loop': {
      const { notes, bars, tempo } = captured
      return `Captured ${notesText(notes)} as a loop: ${bars} ${bars === 1 ? 'bar' : 'bars'} at ${tempo} bpm`
    }

    case 'layer': {
      return `Captured ${notesText(captured.notes)} as a new layer`
    }

    case 'recording': {
      return "It's recording already, so what you play is kept"
    }

    case 'stopped': {
      return 'Play the loop and play over it, then capture that'
    }

    case 'nothing': {
      return 'Nothing to capture yet: play something first'
    }
  }
}
