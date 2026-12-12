# tSoundKit 🎛️

[![npm](https://img.shields.io/npm/v/@gfargo/tsoundkit)](https://www.npmjs.com/package/@gfargo/tsoundkit)
[![CI](https://github.com/gfargo/tSoundKit/actions/workflows/ci.yml/badge.svg)](https://github.com/gfargo/tSoundKit/actions/workflows/ci.yml)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The audio and keyboard toolkit behind [tPiano](https://github.com/gfargo/tPiano), [tDrums](https://github.com/gfargo/tDrums) and [tBand](https://github.com/gfargo/tBand), three instruments that play live sound in a terminal.

Making sound in a terminal app means streaming raw audio to whatever player the machine has, keeping it loud without clipping, and telling a held key from a tapped one when most terminals never say a key was let go. tSoundKit does those jobs once, so each app can stick to its own instrument.

- **Clean output:** a look-ahead, true-peak limiter that turns peaks down before they clip, and dithered 16-bit PCM
- **Players on every platform:** PulseAudio, ALSA, SoX, ffplay, afplay and others, tried in a sensible order or picked with `--player`
- **Sound that keeps playing:** a stream that stays in step with the player, and moves to another player without a gap if one quits or stalls
- **Held keys that work:** key down and key up from the kitty keyboard protocol where the terminal has it, and careful estimates where it doesn't, with no double strikes from auto-repeat
- **WAV in and out:** read and write WAV files, and resample sounds to the output rate without aliasing
- **Sound design helpers:** filters, seeded noise, normalize, oversampled drive, bit crush, fades and silence trimming
- **Terminal manners:** `NO_COLOR`, a working Ctrl+Z, and a one-line error instead of a crash when there's no terminal
- **Small and fast:** no runtime dependencies, one entry point per part, and the hot paths measured and tuned

## Install

tSoundKit needs Node.js 22 or newer.

```sh
npm install @gfargo/tsoundkit
```

Each part is its own entry point, so an app loads only what it imports. `ink` and `react` are optional peer dependencies, needed only for `@gfargo/tsoundkit/ink` and `@gfargo/tsoundkit/keys`.

| Import                          | What it does                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@gfargo/tsoundkit/stream`      | Stream a renderer to a player in time with it, through a limiter, and move to another player when one stops, without a gap in the music             |
| `@gfargo/tsoundkit/players`     | The sound players to try on each platform (pacat, aplay, SoX, ffplay, afplay and others), their progress output, and `--player` command parsing     |
| `@gfargo/tsoundkit/wav`         | Read and write WAV files, turn float audio into dithered 16-bit PCM for a player, and resample without aliasing                                     |
| `@gfargo/tsoundkit/dsp`         | A look-ahead limiter for the master bus, filters, seeded noise, normalize, drive, bit crush, fades and silence trimming                             |
| `@gfargo/tsoundkit/key-tracker` | Key down and key up from terminal key events, with real releases where the terminal sends them (kitty protocol) and estimates where it doesn't      |
| `@gfargo/tsoundkit/keys`        | One key event shape from Ink's input, the same with or without the kitty protocol                                                                   |
| `@gfargo/tsoundkit/terminal`    | `NO_COLOR`, and Ctrl+Z that gives the terminal back instead of hanging when the shell has no job control                                            |
| `@gfargo/tsoundkit/ink`         | Ink's `Text` and `Box` without colors when `NO_COLOR` is set                                                                                        |
| `@gfargo/tsoundkit/launch`      | A one-line error, not a crash, when a full-screen app is started without a terminal                                                                 |
| `@gfargo/tsoundkit/sync`        | Play the apps together in separate terminals: one shared beat grid over a local socket, the first app leading and another taking over when it quits |

## Streaming sound to a player

Give `openStream` anything that renders interleaved float audio, and it plays through the first sound player that starts:

```ts
import { installHint, openStream } from '@gfargo/tsoundkit/stream'

let frame = 0
const renderer = {
  get frame() {
    return frame
  },
  render(frames: number) {
    const audio = new Float32Array(frames * 2)
    // Mix your sounds into `audio` here.
    frame += frames
    return audio
  },
}

const { stream, problems } = await openStream({
  appName: 'tDrums',
  renderer,
  sampleRate: 44_100,
  onChange(player, message) {
    console.error(message)
  },
})
if (stream === undefined) {
  console.error(problems.join('\n') || installHint('tDrums'))
}
```

`problems` says why each player that was tried didn't start, and `failures` gives the same as `{player, reason}`. `unavailable` lists the players that aren't installed. Pass `players` to try your own list or a custom command from `parseStreamPlayer`, `playerLatency` to override every player's delay (for a `--latency` option), and `settleMs` to change how long a player must keep running to count as started. To hear about player changes after opening, set `switcher.onChange`.

For a player asked for by name, `unavailablePlayer` from `players` says why it can't be used, for example "sox isn't installed. Installed here: ffplay." or "winamp isn't a player tDrums knows. Try pacat, aplay, sox, ffplay, none."

The stream keeps 40 ms rendered ahead of its clock, and the clock follows what the player reports it has played, so sound never piles up in the pipe and drifts late. `stream.playFrame()` is the frame a key pressed now should sound at, the same distance ahead wherever it falls between renders.

Every block goes through a look-ahead limiter and dithered 16-bit encoding on the way out. The limiter looks 1.5 ms ahead, so it turns the level down before a peak arrives rather than clipping it, holds the level for 20 ms after a peak to keep loud bass notes free of buzz, and keeps the output at or below 0.89, measured between samples as well as at them, so the wave a player or converter rebuilds doesn't clip either. The dither keeps quiet fades from turning gritty, and true silence stays exact zeros. Closing the stream fades the last few milliseconds out and lets the player finish, so quitting doesn't click.

If the player quits or stops reading, sound moves to another one: the same player again first, then the others. A player opening a slow sound device gets 8 seconds before it counts as stuck. The renderer and the clock carry on through the switch, so a loop or a held note doesn't skip.

The parts are there to use alone too: `Limiter` from `dsp`, `Pcm16Encoder` from `wav`, and `streamPlayers` with `isOnPath` from `players`.

## Held keys in a terminal

Most terminals send a key's character when it's pressed, then a stream of repeats, and nothing when it's let go. Terminals with the kitty keyboard protocol (kitty, Ghostty, WezTerm, iTerm2, foot and others) can report the release. `KeyTracker` uses real releases when they arrive and estimates them from the auto-repeat timing when they don't:

```tsx
import { useInput } from 'ink'
import { KeyTracker } from '@gfargo/tsoundkit/key-tracker'

const tracker = new KeyTracker({
  onDown: (key) => startNote(key),
  onUp: (key) => stopNote(key),
})

useInput((input, key) => {
  // key.eventType is set only when the kitty protocol is on.
  tracker.handle(input.toLowerCase(), key.eventType)
})
```

Turn the protocol on in Ink's `render` options with `kittyKeyboard: { mode: 'auto', flags: ['disambiguateEscapeCodes', 'reportEventTypes', 'reportAllKeysAsEscapeCodes'] }`. Letters report releases only when every key is sent as an escape code.

`tracker.mode` says which way it's working: `native` with real releases, `estimated` without them. In estimated mode the tracker learns how long the operating system waits before auto-repeat starts, so a held key sounds once and a quick tap stays short. Call `releaseAll()` on exit or panic.

## Taking back what was recorded

`UndoHistory` keeps the newest recorded things, like loop notes or drum hits, so a key can take them back one at a time, newest first. Its budget caps how far back that goes (50 by default, 0 to 1000, and 0 turns it off). `undoBudgetProblem` checks the matching `--undo` flag:

```ts
import { UndoHistory, undoBudgetProblem } from '@gfargo/tsoundkit/undo'

const problem = undoBudgetProblem(flags.undo)
const history = new UndoHistory<Note>(flags.undo)

history.add(note) // as each note is recorded

// Backspace: the newest note on this track that still exists.
const last = history.takeBack({
  matches: (note) => note.track === track,
  isGone: (note) => !loop.has(note),
})
```

Call `forget` when recorded things go some other way, such as with a whole layer, and `clear` when everything does.

## Playing the apps together

`joinSync` links an app to the others running for the same user on the same machine. The first to join leads: it keeps the beat grid (a tempo, a bar length and the time a bar started) and hands it to each app that joins. A tempo change in any app reaches all of them, keeping the beat where it is, and when the leader quits another app takes over with the same grid. Grid times are on each app's own clock, which the link measures against the leader's, so apps in separate processes line up to about a millisecond.

```ts
import { joinSync, nextBarAt } from '@gfargo/tsoundkit/sync'

const link = await joinSync({ app: 'tdrums', tempo: 100 })

// Start on the next bar, leaving time to get ready. The grid is on
// performance.now() / 1000, the clock the stream runs on.
const offset = performance.now() / 1000 - output.now()
const bar = nextBarAt(link.grid, link.now, 0.1)
transport.start(bar - offset - output.latency)

link.onChange(({ grid, reason, app }) => {
  // reason: 'tempo' (app says which app changed it), 'apps' or 'leader'
})
link.setTempo(120) // every app follows
link.apps // ['tdrums', 'tpiano']
link.close()
```

The link lives on a socket in the temp folder named for the user (a named pipe on Windows), readable only by that user, and doesn't keep the process running.

## Starting without a terminal

```ts
import { launchProblem } from '@gfargo/tsoundkit/launch'

const problem = launchProblem({
  name: 'tdrums',
  words: process.argv.slice(2),
  stdinIsTerminal: process.stdin.isTTY === true,
  stdoutIsTerminal: process.stdout.isTTY === true,
  plainCommands: ['export'],
})
if (problem !== undefined) {
  console.error(problem)
  process.exit(1)
}
```

## What stays in each app

All three apps stream their sound through `@gfargo/tsoundkit/stream`, but each keeps its own mixer. tPiano plays held notes, tDrums plays one-shot hits with choke groups, and tBand renders synth tracks, so their engines differ by design.

## Development

```sh
yarn install
yarn test
yarn lint
```

Releases are made with release-please. Merging its release PR stages the new version on npm, and it goes live once approved under Staged Packages on npmjs.com.

## License

MIT
