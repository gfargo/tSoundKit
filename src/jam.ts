import { execFile } from 'node:child_process'
import process from 'node:process'
import { copyName } from './copies.js'
import { terminalFocus } from './focus.js'
import { ANYONE, type JamPort } from './jam-link.js'
import type { MidiGroup, MidiInput, MidiInputEvent } from './midi-input.js'
import { midiProfile } from './midi-profiles.js'
import { outputLevel, percent, type LevelChange } from './output-level.js'
import { keyText, playKey } from './scales.js'

export type { JamChange, JamNotes, JamPlay, JamPort } from './jam-link.js'

/**
Play several apps from one controller: its keys and buttons go to the active
app, and its device buttons, or without those its track buttons, pick which
one that is. So does going to an app's
window, tab or pane, where the terminal says so. On its own, an app gets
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
  Keep what was just played, though nothing was recording it.
  */
  | 'capture'
  /**
  Play from the top, playing or not.
  */
  | 'restart'
  /**
  Turn the app's sound off and on.
  */
  | 'mute'
  /**
  The sound before this one and after it.
  */
  | 'previous'
  | 'next'
  /**
  What the app plays, before this one and after it: a pattern, a track or a
  set. Only from a controller with buttons of its own for the apps.
  */
  | 'previousTrack'
  | 'nextTrack'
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
  // One button for both: `followJam` makes it Stop while the app plays.
  'play stop': 'play',
  stop: 'stop',
  record: 'record',
  loop: 'loop',
  metronome: 'click',
  quantise: 'quantize',
  undo: 'undo',
  capture: 'capture',
  'scene launch': 'restart',
  'stop solo mute': 'mute',
  up: 'previous',
  down: 'next',
  'track left': 'previousApp',
  'track right': 'nextApp',
  'device select': 'previousApp',
  'device lock': 'nextApp',
}

const isPlayStop = (event: MidiInputEvent): boolean =>
  event.type === 'control' && event.control?.name === 'play stop'

/**
What the track buttons do instead on a controller that has the two for a
device: those pick the app, so these pick what it plays.
*/
const TRACK_BUTTONS: Readonly<Record<string, MidiButton>> = {
  'track left': 'previousTrack',
  'track right': 'nextTrack',
}

const hasDeviceButtons = (device: string): boolean =>
  midiProfile(device)?.controls.some(
    ({ controllers }) => 'device select' in controllers
  ) ?? false

/**
The button an event presses. Undefined for one that lets go of a button, for
a button with no use here, and for anything else.
*/
export const midiButton = (event: MidiInputEvent): MidiButton | undefined =>
  event.type === 'control' && event.value > 0 ? buttonOf(event) : undefined

/**
The button an event is about, pressed or let go of.
*/
const buttonOf = (event: MidiInputEvent): MidiButton | undefined => {
  if (event.type !== 'control') {
    return undefined
  }

  const { control, device } = event
  const name = control?.kind === 'button' ? control.name : undefined
  if (name === undefined || !Object.hasOwn(BUTTONS, name)) {
    return undefined
  }

  return Object.hasOwn(TRACK_BUTTONS, name) && hasDeviceButtons(device)
    ? TRACK_BUTTONS[name]
    : BUTTONS[name]
}

/**
Two presses of Stop closer than this stop every app.
*/
const DOUBLE_MS = 500

const HOLD_MS = 800

/**
An app that became active brings its pane to the front, and the terminal says
so a little later. By then the player may have picked another app, so what is
heard this soon isn't the player coming to the pane.
*/
const OWN_MOVE_MS = 500

/**
The variable that names the app to be active at first, such as `tbass`, for
whoever starts the apps together.
*/
export const FIRST_APP = 'TSOUNDKIT_ACTIVE'

/**
The variable that says which fader is an app's volume, from 1, for whoever
starts the apps together. Without it the jam gives each app one that is free,
and an app on its own has the first.
*/
export const FADER = 'TSOUNDKIT_FADER'

/**
The last of the nine is every app's.
*/
const EVERY_FADER = 9

/**
The knobs of an app that has none of its own: the first and the last of
eight.
*/
const TONE_KNOB = 1
const VOLUME_KNOB = 8

export type JamButton = Exclude<MidiButton, 'previousApp' | 'nextApp'>

/**
What it needs of the MIDI devices. One that can't follow the active app is
always heard.
*/
export type JamInput = Pick<MidiInput, 'listen'> &
  Partial<
    Pick<
      MidiInput,
      | 'followsActive'
      | 'listensTo'
      | 'playNote'
      | 'setActive'
      | 'takeTurns'
      | 'turned'
    >
  >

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
  Whether the app plays now, for a controller with one button for play and
  stop. Without it that button only plays.
  */
  readonly playing?: () => boolean
  /**
  What holding a button does, by the button: `undo` to clear what the app
  records. A button in here is heard as it is let go of, so that holding it
  doesn't do what a short press does first. Looked up at each press: a getter
  that gives nothing has the button act at once for now, such as Loop while it
  ends a take.
  */
  readonly held?: Partial<Record<JamButton, (() => void) | undefined>>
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
  readonly show?: () => void | Promise<void>
  /**
  Hears that the player came to the app's window, tab or pane. The default
  goes by the terminal, for an app drawn with `renderApp`.
  */
  readonly focus?: (listener: () => void) => () => void
  /**
  A fader, or a knob with `levelKnobs`, moved the app's volume or tone, which
  is done by then: what to say of it, such as `Volume 64%`. Without this the
  faders do nothing.
  */
  readonly level?: (text: string) => void
  /**
  For an app with no knobs of its own: the first turns the tone and the
  eighth the volume.
  */
  readonly levelKnobs?: boolean
  /**
  For an app that pads are the way to play, such as drums: it hears them
  whichever app is active, so they play along with another app's keys.
  */
  readonly keepsPads?: boolean
  /**
  The MIDI notes the app sounds now, its loop's too, for an app that names
  the chord of the whole jam. It is asked many times a second.
  */
  readonly sounding?: () => Iterable<number>
  readonly now?: () => number
  /**
  Hear that the key what is played is kept to changed (`playKey`), with what to
  say.
  */
  readonly key?: (text: string) => void
  /**
  How long a button is held to count as held, in ms. Default 800.
  */
  readonly holdMs?: number
  readonly environment?: NodeJS.ProcessEnv
  /**
  Only for tests.
  */
  readonly platform?: NodeJS.Platform
}

/**
How often the notes an app sounds are looked at.
*/
const NOTES_MS = 50

/**
Play the chords other apps send on this one, as if on its keys, while it is
the active one. What is held stays held until it is let go of there.
*/
const playFromJam = (link: JamPort, input: JamInput): (() => void) => {
  const held = new Map<string, readonly number[]>()
  const letGo = (id: string) => {
    for (const note of held.get(id) ?? []) {
      input.playNote?.({ type: 'noteOff', ...from(id, note) })
    }

    held.delete(id)
  }

  const from = (id: string, note: number) => ({
    device: 'jam',
    channel: 0,
    key: `jam:${id}:${note}`,
    note,
    source: 'keys' as const,
  })
  const stop = link.onPlay?.(({ id, notes, velocity }) => {
    for (const each of id === ANYONE ? held.keys() : [id]) {
      letGo(each)
    }

    if (notes.length === 0 || !link.active) {
      return
    }

    held.set(id, notes)
    for (const note of notes) {
      input.playNote?.({ type: 'noteOn', velocity, ...from(id, note) })
    }
  })
  return () => {
    stop?.()
    for (const id of held.keys()) {
      letGo(id)
    }
  }
}

/**
Whether tmux did as it was told.
*/
const runTmux = async (words: readonly string[]): Promise<boolean> =>
  new Promise((resolve) => {
    execFile('tmux', words, (error) => {
      resolve(error === null)
    }).unref()
  })

/**
Moves tmux to the pane this app is in, so that the computer's keys play the
active app too. A window zoomed on one pane stays zoomed, on this one. A tmux
from before 3.1 can't do that and refuses, so it is asked without.
*/
const showTmuxPane = async (environment: NodeJS.ProcessEnv): Promise<void> => {
  const pane = environment['TMUX_PANE']
  if (
    pane !== undefined &&
    environment['TMUX'] !== undefined &&
    !(await runTmux(['select-pane', '-Z', '-t', pane]))
  ) {
    await runTmux(['select-pane', '-t', pane])
  }
}

/**
What a controller's screen calls a fader or knob of an app's level. It has room
for 16 characters.
*/
const levelTitle = (app: string, what: 'volume' | 'tone'): string => {
  const title = `${app} ${what}`
  return title.length > 16
    ? `${app} ${what === 'volume' ? 'vol' : what}`
    : title
}

/**
What to say of a volume that was changed in tFx.
*/
const fxLevelText = ({ what }: LevelChange): string => {
  if (what === 'volume') {
    return `Volume ${percent(outputLevel.volume)}, from tFx`
  }

  return outputLevel.muted
    ? 'Muted in tFx: M there brings it back'
    : 'Not muted in tFx any more'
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
  playing,
  held = {},
  stop,
  changed,
  level,
  levelKnobs = false,
  keepsPads = false,
  key,
  sounding,
  now = () => performance.now(),
  holdMs = HOLD_MS,
  environment = process.env,
  platform = process.platform,
  show = async () => showTmuxPane(environment),
  focus = (listener) => terminalFocus.listen(listener),
}: FollowJamOptions): (() => void) => {
  // On Windows one app has the device to itself, so there are no turns to take:
  // it would only fall silent when another is active.
  if (link !== undefined && platform !== 'win32') {
    const always: readonly MidiGroup[] = keepsPads
      ? ['faders', 'pads']
      : ['faders']
    input?.takeTurns?.(always)
  }

  const jam = input?.followsActive ? link : undefined
  let stoppedAt = -Infinity
  let showing = 0
  let shownAt = -Infinity
  const bringUp = async () => {
    showing++
    try {
      await show()
    } finally {
      showing--
      shownAt = now()
    }
  }

  let holding:
    { button: JamButton; timer: ReturnType<typeof setTimeout> } | undefined
  const letGo = () => {
    clearTimeout(holding?.timer)
    holding = undefined
  }

  const ownFader =
    environment[FADER] === undefined ? undefined : Number(environment[FADER])
  const setLevel = (event: MidiInputEvent) => {
    if (level === undefined || event.type !== 'control') {
      return
    }

    const { kind, number } = event.control ?? {}
    const fader = ownFader ?? link?.fader ?? 1
    const isVolume =
      (kind === 'fader' && (number === EVERY_FADER || number === fader)) ||
      (levelKnobs && kind === 'knob' && number === VOLUME_KNOB)
    const isTone = levelKnobs && kind === 'knob' && number === TONE_KNOB
    if (!isVolume && !isTone) {
      return
    }

    const what = isVolume ? 'volume' : 'tone'
    outputLevel[what] = event.value / 127
    const value = percent(outputLevel[what])
    input?.turned?.(event.device, levelTitle(copyName(app), what), value)
    level(`${isVolume ? 'Volume' : 'Tone'} ${value}`)
  }

  const stops = [
    input?.listen({
      event(event) {
        setLevel(event)
        const button = midiButton(event)
        if (button === undefined) {
          if (holding !== undefined && buttonOf(event) === holding.button) {
            const { button: short } = holding
            letGo()
            press(short)
          }

          return
        }

        // Another button while one is held means neither of its two.
        letGo()
        if (button === 'previousApp' || button === 'nextApp') {
          jam?.switchApp(button === 'nextApp' ? 1 : -1)
          return
        }

        if (isPlayStop(event) && playing?.() === true) {
          press('stop')
          return
        }

        const hold = held[button]
        if (hold !== undefined) {
          const timer = setTimeout(() => {
            holding = undefined
            hold()
          }, holdMs)
          holding = { button, timer }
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
      devices({ gone }) {
        if (gone.length > 0) {
          letGo()
        }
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

      if (!change.active) {
        letGo()
      }

      input?.setActive?.(change.active)
      if (change.active) {
        void bringUp()
      }

      changed?.({ active: change.active, app: change.app })
    }),
  ]
  if (jam?.pick !== undefined) {
    stops.push(
      focus(() => {
        if (showing === 0 && !jam.active && now() - shownAt >= OWN_MOVE_MS) {
          jam.pick?.()
        }
      })
    )
  }

  if (jam !== undefined && input?.playNote !== undefined) {
    stops.push(playFromJam(jam, input))
  }

  if (sounding !== undefined && link?.shareNotes !== undefined) {
    const timer = setInterval(() => {
      link.shareNotes?.([...new Set(sounding())].toSorted((a, b) => a - b))
    }, NOTES_MS)
    timer.unref()
    stops.push(() => {
      clearInterval(timer)
      link.shareNotes?.([])
    })
  }

  if (level !== undefined) {
    stops.push(
      outputLevel.listen((change) => {
        if (change.from === 'tfx') {
          level(fxLevelText(change))
        }
      })
    )
  }

  if (key !== undefined) {
    stops.push(
      playKey.listen(() => {
        key(keyText())
      })
    )
  }

  if (level !== undefined && input?.listensTo?.includes('faders')) {
    const showFader = (): void => {
      const shared = link?.fader
      outputLevel.fader = ownFader ?? (shared === 0 ? undefined : shared)
    }

    stops.push(link?.onFader?.(showFader), () => {
      outputLevel.fader = undefined
    })
    link?.askFader?.(ownFader ?? 'any')
    showFader()
  }

  jam?.offer({ first: environment[FIRST_APP] === copyName(app) })
  return () => {
    letGo()
    for (const each of stops) {
      each?.()
    }
  }
}
