import { execFile } from 'node:child_process'
import process from 'node:process'
import type { JamPort } from './jam-link.js'
import type { MidiInput, MidiInputEvent } from './midi-input.js'

export type { JamChange, JamPort } from './jam-link.js'

/**
Play several apps from one controller: its keys and buttons go to the active
app, and its track buttons pick which one that is. On its own, an app gets
the same buttons for its loop.
*/

/**
What a controller's button is for, whichever device it is on.
*/
export type MidiButton =
  | 'play'
  | 'stop'
  | 'record'
  | 'loop'
  | 'click'
  | 'quantize'
  | 'undo'
  /**
  Play from the top, playing or not.
  */
  | 'restart'
  /**
  Turn the app's sound off and on.
  */
  | 'mute'
  /**
  The sound, or the pattern, before this one and after it.
  */
  | 'previous'
  | 'next'
  /**
  The app before this one and after it.
  */
  | 'previousApp'
  | 'nextApp'

/**
The buttons by their names in the profiles.
*/
const BUTTONS: Readonly<Record<string, MidiButton>> = {
  play: 'play',
  stop: 'stop',
  record: 'record',
  loop: 'loop',
  metronome: 'click',
  quantise: 'quantize',
  undo: 'undo',
  'scene launch': 'restart',
  'stop solo mute': 'mute',
  up: 'previous',
  down: 'next',
  'track left': 'previousApp',
  'track right': 'nextApp',
}

/**
The button an event presses. Undefined for one that lets go of a button, for
a button with no use here, and for anything else.
*/
export const midiButton = (event: MidiInputEvent): MidiButton | undefined => {
  if (event.type !== 'control' || event.value === 0) {
    return undefined
  }

  const { control } = event
  return control?.kind === 'button' &&
    control.name !== undefined &&
    Object.hasOwn(BUTTONS, control.name)
    ? BUTTONS[control.name]
    : undefined
}

/**
Two presses of Stop closer than this stop every app.
*/
const DOUBLE_MS = 500

/**
The variable that names the app to be active at first, such as `tbass`, for
whoever starts the apps together.
*/
export const FIRST_APP = 'TSOUNDKIT_ACTIVE'

export type JamButton = Exclude<MidiButton, 'previousApp' | 'nextApp'>

/**
What it needs of the MIDI devices. One that can't follow the active app is
always heard.
*/
export type JamInput = Pick<MidiInput, 'listen'> &
  Partial<Pick<MidiInput, 'followsActive' | 'setActive'>>

export type FollowJamOptions = {
  /**
  This app's name, as it joins the others: `tbass`.
  */
  readonly app: string
  /**
  The MIDI devices, from `openMidiInput`. Without them there are no buttons.
  */
  readonly input?: JamInput | undefined
  /**
  `jam` on the link to the other apps. Without one the app is on its own.
  */
  readonly link?: JamPort | undefined
  /**
  A button for this app was pressed.
  */
  readonly button: (button: JamButton) => void
  /**
  Stop playing: Stop was pressed twice, here or in another app.
  */
  readonly stop: () => void
  /**
  This app became the active one, or stopped being it. `app` is the one that
  is. Only when the `midi` setting goes by it.
  */
  readonly changed?: (change: {
    readonly active: boolean
    readonly app: string
  }) => void
  /**
  Brings the app's terminal pane to the front as it becomes active. The
  default does so in tmux.
  */
  readonly show?: () => void
  readonly now?: () => number
  readonly environment?: NodeJS.ProcessEnv
}

/**
Moves tmux to the pane this app is in, so that the computer's keys play the
active app too. A window zoomed on one pane stays zoomed, on this one. A tmux
from before 3.1 can't do that and refuses, so it is asked without.
*/
const showTmuxPane = (environment: NodeJS.ProcessEnv): void => {
  const pane = environment['TMUX_PANE']
  if (pane !== undefined && environment['TMUX'] !== undefined) {
    execFile('tmux', ['select-pane', '-Z', '-t', pane], (error) => {
      if (error) {
        execFile('tmux', ['select-pane', '-t', pane], () => undefined).unref()
      }
    }).unref()
  }
}

/**
Wire an app to the buttons of a controller and to the jam it is in. Returns
a function that stops it.

```ts
const stop = followJam({
  app: 'tbass',
  input: midi,
  link: follower?.link.jam,
  button(button) {
    if (button === 'record') machine.toggleRecord()
  },
  stop: () => machine.stop(),
  changed: ({ active }) => machine.setActive(active),
})
```
*/
export const followJam = ({
  app,
  input,
  link,
  button: press,
  stop,
  changed,
  now = () => performance.now(),
  environment = process.env,
  show = () => {
    showTmuxPane(environment)
  },
}: FollowJamOptions): (() => void) => {
  const jam = input?.followsActive ? link : undefined
  let stoppedAt = -Infinity
  const stops = [
    input?.listen({
      event(event) {
        const button = midiButton(event)
        if (button === undefined) {
          return
        }

        if (button === 'previousApp' || button === 'nextApp') {
          jam?.switchApp(button === 'nextApp' ? 1 : -1)
          return
        }

        if (button === 'stop') {
          const time = now()
          const isSecond = time - stoppedAt < DOUBLE_MS
          stoppedAt = isSecond ? -Infinity : time
          if (isSecond && link !== undefined) {
            link.stopAll()
            return
          }
        }

        press(button)
      },
    }),
    link?.onChange((change) => {
      if (change.type === 'stop') {
        stop()
        return
      }

      if (jam === undefined) {
        return
      }

      input?.setActive?.(change.active)
      if (change.active) {
        show()
      }

      changed?.({ active: change.active, app: change.app })
    }),
  ]
  jam?.offer({ first: environment[FIRST_APP] === app })
  return () => {
    for (const each of stops) {
      each?.()
    }
  }
}
