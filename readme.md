# tSoundKit 🎛️

[![npm](https://img.shields.io/npm/v/@gfargo/tsoundkit)](https://www.npmjs.com/package/@gfargo/tsoundkit)
[![CI](https://github.com/gfargo/tSoundKit/actions/workflows/ci.yml/badge.svg)](https://github.com/gfargo/tSoundKit/actions/workflows/ci.yml)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The audio and keyboard toolkit behind [tDrums](https://github.com/gfargo/tDrums), [tPiano](https://github.com/gfargo/tPiano), [tBass](https://github.com/gfargo/tBass), [tBand](https://github.com/gfargo/tBand), [tSampler](https://github.com/gfargo/tSampler), [tSynth](https://github.com/gfargo/tSynth) and [tFx](https://github.com/gfargo/tFx), terminal apps that play, cut and shape live sound.

Making sound in a terminal app means streaming raw audio to whatever player the machine has, keeping it loud without clipping, and telling a held key from a tapped one when most terminals never say a key was let go. tSoundKit does those jobs once, so each app can stick to its own instrument.

- **Clean output:** a look-ahead, true-peak limiter that turns peaks down before they clip, and dithered 16-bit PCM
- **Players on every platform:** PulseAudio, ALSA, SoX, ffplay, afplay and others, tried in a sensible order or picked with `--player`
- **Sound that keeps playing:** a stream that stays in step with the player, and moves to another player without a gap if one quits or stalls
- **Held keys that work:** key down and key up from the kitty keyboard protocol where the terminal has it, and careful estimates where it doesn't, with no double strikes from auto-repeat
- **WAV in and out:** read and write WAV files, and resample sounds to the output rate without aliasing
- **Your own samples:** record from the microphone through whatever recorder the machine has, trim the silence, and cut a take into slices by hand, evenly or at each hit, saved where every app can load them
- **Sound design helpers:** filters, seeded noise, normalize, oversampled drive, bit crush, fades and silence trimming
- **A synth to play:** band-limited oscillators, envelopes, a ladder filter, an LFO and voices that share them, with patches as plain JSON, an arpeggiator and chords from one key
- **Effects to play through:** reverb, delay, filter, drive, compressor, duck, EQ and bit crush that ease between settings without clicks, follow the tempo, and save as chains of plain JSON
- **Terminal manners:** `NO_COLOR`, a working Ctrl+Z, and a one-line error instead of a crash when there's no terminal
- **Small and fast:** two small runtime dependencies (`string-width` and `cli-truncate`), one entry point per part, and the hot paths measured and tuned

## Install

tSoundKit needs Node.js 22 or newer.

```sh
npm install @gfargo/tsoundkit
```

Each part is its own entry point, so an app loads only what it imports. `ink` and `react` are optional peer dependencies, needed only for `@gfargo/tsoundkit/ink`, `@gfargo/tsoundkit/app-help`, `@gfargo/tsoundkit/start`, `@gfargo/tsoundkit/calibrate` (its screen), `@gfargo/tsoundkit/keys` and `@gfargo/tsoundkit/keymap`. `@julusian/midi` is one too, needed only to open devices with `@gfargo/tsoundkit/midi-input`.

| Import                           | What it does                                                                                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@gfargo/tsoundkit/stream`       | Stream a renderer to a player in time with it, through a limiter, and move to another player when one stops, without a gap in the music                         |
| `@gfargo/tsoundkit/players`      | The sound players to try on each platform (pacat, aplay, SoX, ffplay, afplay and others), their progress output, and `--player` command parsing                 |
| `@gfargo/tsoundkit/wav`          | Read and write WAV files, turn float audio into dithered 16-bit PCM for a player, and resample without aliasing                                                 |
| `@gfargo/tsoundkit/dsp`          | A look-ahead limiter for the master bus, filters, seeded noise, normalize, drive, bit crush, fades and silence trimming                                         |
| `@gfargo/tsoundkit/drums`        | The drum machine tDrums and tBand share: twelve synthesized voices, eight kits, the pads with their keys (QWERTY or AZERTY), and a folder of WAV files as a kit |
| `@gfargo/tsoundkit/key-tracker`  | Key down and key up from terminal key events, with real releases where the terminal sends them (kitty protocol) and estimates where it doesn't                  |
| `@gfargo/tsoundkit/keys`         | One key event shape from Ink's input, the same with or without the kitty protocol                                                                               |
| `@gfargo/tsoundkit/terminal`     | `NO_COLOR`, and Ctrl+Z that gives the terminal back instead of hanging when the shell has no job control                                                        |
| `@gfargo/tsoundkit/ink`          | Ink's `Text` and `Box` without colors when `NO_COLOR` is set, a help screen that fits any window in columns and pages, and the header and message lines         |
| `@gfargo/tsoundkit/app-help`     | The help every app wraps `HelpScreen` in: notes in one order, the page and its keys, and the footer, from one layout                                            |
| `@gfargo/tsoundkit/start`        | Draw the app the way every app draws, with raw mode switched on early, then quit cleanly                                                                        |
| `@gfargo/tsoundkit/help-text`    | The `--help` paragraphs the apps share: sound, settings, playing together, key releases and the keys                                                            |
| `@gfargo/tsoundkit/launch`       | A one-line error, not a crash, when a full-screen app is started without a terminal                                                                             |
| `@gfargo/tsoundkit/cli`          | Read the flags with meow: a flag typed twice or unknown is one line and exit code 2, then the terminal check, and the shared bin.ts                             |
| `@gfargo/tsoundkit/testing`      | For the apps' tests: the CLI runner, waits, key presses, a fake sync link, fake time, a recording sink and temp folders                                         |
| `@gfargo/tsoundkit/testing/ink`  | For the apps' tests: draw with Ink in a terminal of a set size, type keys and resize it                                                                         |
| `@gfargo/tsoundkit/keymap`       | The keys the apps share (record, play, take back, tempo, tap, click, help, quit), their help labels, a check for clashes, and where each app differs            |
| `@gfargo/tsoundkit/undo`         | A bounded history for taking back recorded notes and hits one at a time, and the `--undo` flag check                                                            |
| `@gfargo/tsoundkit/updates`      | Look for a newer version of an app on npm once a day, remind of it once, and say how to update it where it is installed                                         |
| `@gfargo/tsoundkit/midi`         | Standard MIDI files for a loop, a pattern or a whole song, read back or from other programs, a file writer that never overwrites, and local-time file stamps    |
| `@gfargo/tsoundkit/midi-input`   | Play from a MIDI controller: its keys, pads, pedal and knobs as events, told apart, from devices plugged in now or later, and no failing without MIDI           |
| `@gfargo/tsoundkit/settings`     | Each app's config folder and settings file, read and saved safely, with flags winning over the file                                                             |
| `@gfargo/tsoundkit/calibrate`    | The output latency, measured from taps along to a click, and the check screen every app shows: Enter saves, Esc skips                                           |
| `@gfargo/tsoundkit/tempo`        | Tap tempo that behaves the same in every app                                                                                                                    |
| `@gfargo/tsoundkit/sync`         | Play the apps together in separate terminals: one shared beat grid over a local socket, the first app leading and another taking over when it quits             |
| `@gfargo/tsoundkit/click`        | The metronome click every app plays, and the beats it falls on in each block, count-in included                                                                 |
| `@gfargo/tsoundkit/autosave`     | Save as you go: a moment after each change and on quit, in one step so a crash never leaves half a file                                                         |
| `@gfargo/tsoundkit/export-file`  | Where an export goes and what it is called: the export folder, a free stamped name for the WAV and MIDI, and the line that says it was saved                    |
| `@gfargo/tsoundkit/quantize`     | Snap notes to a grid of quarter, eighth, sixteenth or thirty-second notes, all the way or part of the way, and the `--quantize` flag check                      |
| `@gfargo/tsoundkit/record`       | Record from the microphone with parecord, arecord, SoX or FFmpeg, tried in order or picked by name, with a level for a meter                                    |
| `@gfargo/tsoundkit/slices`       | Trim a take, find where each hit starts, cut it into slices, and save and load slice sets in a folder every app shares                                          |
| `@gfargo/tsoundkit/instrument`   | Find the note a sound plays, and play a slice set as an instrument: one slice pitched across the keys, or a different slice on each key                         |
| `@gfargo/tsoundkit/sample-sets`  | The saved sets listed for picking, a short preview of each as loud as the loaded set, and the keys for a picker                                                 |
| `@gfargo/tsoundkit/set-picker`   | The sample-set picker every app shows: the list, why a set can't play, and what to do when there are none                                                       |
| `@gfargo/tsoundkit/synth`        | A polyphonic subtractive synth: band-limited oscillators, envelopes, ladder and state-variable filters, an LFO, and voices played by note, poly, mono or legato |
| `@gfargo/tsoundkit/patches`      | Synth sounds as plain JSON: every setting with its range, steps and how to write it, checks for a saved patch, and a set of ready-made sounds                   |
| `@gfargo/tsoundkit/arp`          | An arpeggiator: up, down, both ways, in pressed order, at random or as chords, across octaves, with hold, stepped by the app's own clock                        |
| `@gfargo/tsoundkit/chords`       | Name the chord a set of notes makes, and build a chord from one root note                                                                                       |
| `@gfargo/tsoundkit/hear`         | The notes in a recording as it comes in, the scale they are likely from, and how far off standard tuning they are                                               |
| `@gfargo/tsoundkit/harmony`      | Which chord is sounding, the chords in a scale, and which of them go well next                                                                                  |
| `@gfargo/tsoundkit/fx`           | Effects to play through: reverb, delay, filter, drive, compressor, duck, EQ and bit crush, chains of them saved as JSON, and ready-made looks                   |
| `@gfargo/tsoundkit/fx-link`      | Send your app's sound to tFx, the shared effects hub: the socket protocol, the sink and a renderer wrapper that sends a copy of every block                     |
| `@gfargo/tsoundkit/copies`       | Two of one app at once: each takes a number, which names it to the other apps and keeps its files apart                                                         |
| `@gfargo/tsoundkit/fx-protocol`  | The protocol alone, as `fx-link` also exports it: the frames apps and tFx send each other, `HubState` and the other messages, and the shared clock              |
| `@gfargo/tsoundkit/header`       | Header parts that say only what is unusual: drop order, short forms, sound problems that never drop, and "→ tFx Dub" while linked to tFx                        |
| `@gfargo/tsoundkit/messages`     | Notices that fade and problems that stay until Esc or until they clear, with "!" so they read the same without colour                                           |
| `@gfargo/tsoundkit/note-edit`    | Edit a loop's notes, one or several at once, with the same keys and words in every app                                                                          |
| `@gfargo/tsoundkit/scales`       | Scales by name, instrument or notes, and `playKey`, the one a whole jam is kept to                                                                              |
| `@gfargo/tsoundkit/output-level` | How loud and how bright the app sounds, from a controller's fader and knob                                                                                      |
| `@gfargo/tsoundkit/piano-roll`   | The loop on a piano roll, as tPiano and tBand draw it: a row a note or pad, the bars and beats, the playhead, and marks for each layer and accents              |
| `@gfargo/tsoundkit/text`         | Measure, pad and cut text by terminal cells, and shorten paths to fit with `~` and a cut in the middle                                                          |
| `@gfargo/tsoundkit/theme`        | One dark and one light palette of colours by meaning, and the terminal's background read at start-up (OSC 11, then `COLORFGBG`)                                 |
| `@gfargo/tsoundkit/worker`       | Heavy audio work on worker threads: decode WAV files and sample sets, resample, find pitches and hits, with results moved back rather than copied               |
| `@gfargo/tsoundkit/worker-pool`  | The thread pool under `worker`, for an app's own jobs: cancelling, crashes and errors as values, and running in process where there are no threads              |
| Import                           | What it does                                                                                                                                                    |
| -------------------------------  | --------------------------------------------------------------------------------------------------------------------------------------------------------------  |
| `@gfargo/tsoundkit/stream`       | Stream a renderer to a player in time with it, through a limiter, and move to another player when one stops, without a gap in the music                         |
| `@gfargo/tsoundkit/players`      | The sound players to try on each platform (pacat, aplay, SoX, ffplay, afplay and others), their progress output, and `--player` command parsing                 |
| `@gfargo/tsoundkit/wav`          | Read and write WAV files, turn float audio into dithered 16-bit PCM for a player, and resample without aliasing                                                 |
| `@gfargo/tsoundkit/dsp`          | A look-ahead limiter for the master bus, filters, seeded noise, normalize, drive, bit crush, fades and silence trimming                                         |
| `@gfargo/tsoundkit/key-tracker`  | Key down and key up from terminal key events, with real releases where the terminal sends them (kitty protocol) and estimates where it doesn't                  |
| `@gfargo/tsoundkit/keys`         | One key event shape from Ink's input, the same with or without the kitty protocol                                                                               |
| `@gfargo/tsoundkit/terminal`     | `NO_COLOR`, and Ctrl+Z that gives the terminal back instead of hanging when the shell has no job control                                                        |
| `@gfargo/tsoundkit/ink`          | Ink's `Text` and `Box` without colors when `NO_COLOR` is set, and a help screen that fits any window in columns and pages                                       |
| `@gfargo/tsoundkit/launch`       | A one-line error, not a crash, when a full-screen app is started without a terminal                                                                             |
| `@gfargo/tsoundkit/keymap`       | The keys the apps share (record, play, take back, tempo, tap, click, help, quit), their help labels, a check for clashes, and where each app differs            |
| `@gfargo/tsoundkit/undo`         | A bounded history for taking back recorded notes and hits one at a time, and the `--undo` flag check                                                            |
| `@gfargo/tsoundkit/updates`      | Look for a newer version of an app on npm once a day, remind of it once, and say how to update it where it is installed                                         |
| `@gfargo/tsoundkit/midi`         | Standard MIDI files for a loop, a pattern or a whole song, read back or from other programs, a file writer that never overwrites, and local-time file stamps    |
| `@gfargo/tsoundkit/settings`     | Each app's config folder and settings file, read and saved safely, with flags winning over the file                                                             |
| `@gfargo/tsoundkit/calibrate`    | The output latency, measured from taps along to a click, and the check screen every app shows: Enter saves, Esc skips                                           |
| `@gfargo/tsoundkit/tempo`        | Tap tempo that behaves the same in every app                                                                                                                    |
| `@gfargo/tsoundkit/sync`         | Play the apps together in separate terminals: one shared beat grid over a local socket, the first app leading and another taking over when it quits             |
| `@gfargo/tsoundkit/click`        | The metronome click every app plays, and the beats it falls on in each block, count-in included                                                                 |
| `@gfargo/tsoundkit/autosave`     | Save as you go: a moment after each change and on quit, in one step so a crash never leaves half a file                                                         |
| `@gfargo/tsoundkit/quantize`     | Snap notes to a grid of quarter, eighth, sixteenth or thirty-second notes, all the way or part of the way, and the `--quantize` flag check                      |
| `@gfargo/tsoundkit/record`       | Record from the microphone with parecord, arecord, SoX or FFmpeg, tried in order or picked by name, with a level for a meter                                    |
| `@gfargo/tsoundkit/slices`       | Trim a take, find where each hit starts, cut it into slices, and save and load slice sets in a folder every app shares                                          |
| `@gfargo/tsoundkit/instrument`   | Find the note a sound plays, and play a slice set as an instrument: one slice pitched across the keys, or a different slice on each key                         |
| `@gfargo/tsoundkit/sample-sets`  | The saved sets listed for picking, a short preview of each as loud as the loaded set, and the keys for a picker                                                 |
| `@gfargo/tsoundkit/set-picker`   | The sample-set picker every app shows: the list, why a set can't play, and what to do when there are none                                                       |
| `@gfargo/tsoundkit/looper`       | The loop recorder the keyboard apps share: count in, record, close on whole bars, overdub, take back and bring back notes and layers, and stay on the beat grid |
| `@gfargo/tsoundkit/loop-file`    | Keep the loop between sessions: its file format, saving as you go, and a lock so two copies of an app never write over each other                               |
| `@gfargo/tsoundkit/loop-text`    | What the apps with several loops say as one is picked, copied, doubled or captured                                                                              |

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

`problems` says why each player that was tried didn't start, and `failures` gives the same as `{player, reason}`. `unavailable` lists the players that aren't installed. Pass `players` to try your own list or a custom command from `parseStreamPlayer`, `playerLatency` to override every player's delay (for a `--latency` option), `settleMs` to change how long a player must keep running to count as started, and `finishMs` to change how long a player may take to play out what it holds when the stream closes. To hear about player changes after opening, set `switcher.onChange`.

For a player asked for by name, `unavailablePlayer` from `players` says why it can't be used, for example "sox isn't installed. Installed here: ffplay." or "winamp isn't a player tDrums knows. Try pacat, aplay, sox, ffplay, none."

The stream keeps 40 ms rendered ahead of its clock, and the clock follows what the player reports it has played, so sound never piles up in the pipe and drifts late. `stream.playFrame()` is the frame a key pressed now should sound at, the same distance ahead wherever it falls between renders.

`stream.latency` is how long a sound asked for now takes to be heard. A sound scheduled at least one lead ahead doesn't wait the lead, so it is heard `stream.heardDelay` after its time: the renderer's delay, the limiter and the player's own delay. `stream.heardAt(time)` gives when a sound asked for at `time` is heard, on the stream's clock, counting a sound asked for sooner than the lead from one lead from now, as `frameAt` places it. Take `heardDelay` off a key press's time to find what the player was hearing when they pressed it.

Every block goes through a look-ahead limiter and dithered 16-bit encoding on the way out. The limiter looks 1.5 ms ahead, so it turns the level down before a peak arrives rather than clipping it, holds the level for 20 ms after a peak to keep loud bass notes free of buzz, and keeps the output at or below 0.89, measured between samples as well as at them, so the wave a player or converter rebuilds doesn't clip either. The dither keeps quiet fades from turning gritty, and true silence stays exact zeros. Closing the stream fades the last few milliseconds out and lets the player finish, so quitting doesn't click.

If the player quits or stops reading, sound moves to another one: the same player again first, then the others. A player opening a slow sound device gets 8 seconds before it counts as stuck. The renderer and the clock carry on through the switch, so a loop or a held note doesn't skip.

The parts are there to use alone too: `Limiter` from `dsp`, `Pcm16Encoder` from `wav`, and `streamPlayers` with `isOnPath` from `players`. `streamPlayers(platform, appName, {bufferScale})`, or `bufferScale` passed to `openStream`, makes each player's own buffer up to 8 times bigger, so a slow machine can trade a little delay for fewer dropouts.

On Windows, SoX's installer ships `sox.exe` without `play.exe`, so where `play` isn't on PATH but `sox` is, the SoX player runs `sox … - -d`, which plays to the sound device the same way. Where `play` is there it is used, as on the other platforms. `installHint` on Windows suggests FFmpeg first (`winget install ffmpeg`), as its `ffplay.exe` needs nothing else. Pass `isInstalled` to `streamPlayers` to choose the SoX command against something other than PATH, as tests do.

### Opening an app's sound

`openOutput` from `@gfargo/tsoundkit/output` does what each app's start-up used to do around `openStream`: it reads `--output`, `--stream`, `latency` and `playerBuffer`, tries the players, falls back to a file player if the app has one, wraps the renderer in the send to tFx, and says how the sound stands in the same words in every app.

```ts
import { soundPart } from '@gfargo/tsoundkit/header'
import { openOutput } from '@gfargo/tsoundkit/output'

const { output, problems } = await openOutput(engine, {
  appName: 'tBass',
  sampleRate: 44_100,
  channels: 2,
  prefer: options.output, // a player by name, or "none"
  stream: options.stream, // a custom command
  latency: options.latency,
  playerBuffer: options.playerBuffer,
  fx: cli.flags.fx && { app: 'tbass' },
})
if (output.kind !== 'stream' && problems.length > 0) {
  notices.push(`Sound: ${problems.join('; ')}`)
}

output.onProblem = (message) => machine.problem(message, 'sound')
output.onNotice = (message) => machine.say(message)

// In the header, every time it is drawn:
soundPart(output.sound)
```

`output` is an `AppOutput`: one `AudioStream` (as `output.stream`) that plays through the player, or, with no player, writes nowhere but keeps time, so loops still play and the screen still moves. It has `name`, `latency`, `heardFrame()`, `playFrame()`, `sentTime()` (for a latency check) and `close()`, which also closes the send to tFx (`output.fxSend`). `onProblem` hears once when every player has stopped, `onNotice` when sound moves to another player, and `onChange` hears both, with the new player's name or `undefined`.

`output.sound` follows the output as it changes, and is what `soundPart` takes. The result's `sound` is the same, read when you read it (destructuring it keeps the state at that moment), and it is the only one for a file output:

| What happened                                       | `sound`                                 | The header                   |
| --------------------------------------------------- | --------------------------------------- | ---------------------------- |
| A player plays                                      | `{player: 'sox'}`                       | nothing                      |
| `--output none` or `off`                            | `{off: true}`                           | sound: off                   |
| No player installed, or the one asked for isn't     | `{noPlayer: true}`                      | sound: no player             |
| Players were tried and none started                 | `{failed: true}`                        | sound: failed                |
| The player stopped later and none would start again | `{player: 'sox', failed: true}`         | sound: sox failed            |
| A file player plays (see `files`)                   | `{player: 'afplay', looseTiming: true}` | sound: afplay (loose timing) |

Add the app's own states to it, such as `{...output.sound, muted}`. After a give-up, `player` stays in `sound` on purpose: it names the player that played and stopped, so the header says which one to look at ("sound: sox failed"), where "sound: failed" alone means several were tried and none started. Both shorten to "no sound".

`problems` says why players that were tried didn't start, as "sox didn't start: no audio device?": the player's own words when it named a failure, or, when it quit at once with nothing useful to say (SoX prints only "Done."), what that most likely means for that player (`StreamPlayer.quietExit`). When none could be tried, it says why instead: what to install (`installHint`), "Couldn't find mpv" for a `--stream` or `--player` command that isn't there, or why the player `--output` names can't be used ("sox isn't installed. Installed here: ffplay."). An empty or blank `--stream ""` is the same as none given, so it clears a `stream` setting rather than failing.

The options apps differ in:

- `fx: {app, name?, wrap?}` sends the sound to tFx through an `FxSend`, also with `--output none` or no player, so tFx still hears the app. `wrap(send)` gives what the stream plays instead of the send itself: tDrums adds its clicks after the send, so tFx never hears them, and tPiano holds the send during its latency check.
- `files: {command?, open(player)}` falls back to a file player when no stream player starts. `command` is a `--player` command; given alone, the stream players are left out. `open` makes the app's own file output, which comes back as `output` with `kind: 'file'` and the `player`. A file player never sends to tFx, and when no stream player could be tried, `problems` says that sounds start late and what to install.
- `lead` and `limiter` go to the stream: tFx keeps 30 ms ahead, and tBand passes `limiter: false` because its engine limits itself.
- `available` or `isInstalled`, `launch`, `settleMs`, `clock` and `timers` are for tests.

`outputNames({platform, files})` lists the names `--output` takes, and `outputNameReason` and `outputNameProblem` check one, for a setting check or a flag.

tFx uses `openOutput` for its own player, without `fx`: it is the hub the others send to.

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

Turn the protocol on in Ink's `render` options with `kittyKeyboard: KITTY_KEYBOARD` from `@gfargo/tsoundkit/keys`: `{ mode: 'auto', flags: ['disambiguateEscapeCodes', 'reportEventTypes', 'reportAllKeysAsEscapeCodes', 'reportAssociatedText'] }`. Letters report releases only when every key is sent as an escape code, and the last flag sends the text each key types, which `normalizeKey` uses to read other keyboard layouts (see below).

Without the protocol, keys pressed in the same instant can reach the app in one read, such as `a\r` for a key and Enter, which Ink hands over as one string that matches no key. `splitKeys` turns such a read back into one key each, with Shift for capitals and the flags for Enter, Tab, Backspace and Ctrl keys:

```tsx
import { normalizeKey, splitKeys } from '@gfargo/tsoundkit/keys'

useInput((input, key) => {
  for (const [each, eachKey] of splitKeys(input, key)) {
    handle(normalizeKey(each, eachKey))
  }
})
```

A single key, a kitty event, a Ctrl or Meta key and a read with an escape sequence in it come back as they are.

`normalizeKey` reads the Delete key as Backspace, as it always has. Pass `{ keepDelete: true }` to give Delete its own name, `delete`, for an app that gives it its own action. Backspace stays `backspace` either way.

`tracker.mode` says which way it's working: `native` with real releases, `estimated` without them. In estimated mode the tracker learns how long the operating system waits before auto-repeat starts, so a held key sounds once and a quick tap stays short. Call `releaseAll()` on exit or panic.

Until the terminal sends its first release or repeat, the tracker can't tell whether releases will come, so it estimates them, and a key held before then is let go after about half a second. When the app knows the terminal reports releases, because it turned the kitty flags on with `reportEventTypes` and the terminal confirmed them, it can say so and held keys stay down from the first press:

```ts
// Known before the first key:
const tracker = new KeyTracker({ onDown, onUp, reportsReleases: true })

// Or once the terminal has confirmed the flags:
tracker.noteReleaseReporting()
```

Ink's `mode: 'auto'` doesn't tell the app whether the terminal confirmed the flags, so leave both out unless the app knows it another way. Keys that come with no event type are still estimated.

### Other keyboard layouts and Caps Lock

`normalizeKey` reads every key as the key on a US keyboard: `?` is `/` with Shift, `!` is `1` with Shift. In a kitty terminal the protocol sends the key the user pressed, which is the unshifted key of their own layout, plus the text it typed. `normalizeKey` reads the text where there is one, so on a German keyboard Shift+ß (`?`) opens the help and Shift+7 types a plain `/`, and on a French one Shift+, is `?` and the digit row types digits. Where the terminal sends no text, Shift and the key are read as on a US keyboard, as before.

The text isn't marked as such in Ink's key, so `normalizeKey` learns whether the terminal sends it from the first letter typed with Shift: a capital means it does. Until then, Shift on a symbol key is kept, so a US Shift+7 is never misread. `reportsKeyText()` says what it has learned, and `setReportsKeyText(true | false | undefined)` sets it, or forgets it for a test. Key releases carry no text, so the release of Shift+7 on a German keyboard reads as `7` with Shift; match releases by the key that was pressed, as `KeyTracker` does with letters, not by symbol.

In a kitty terminal Shift is reported on its own, so Caps Lock no longer reads as Shift: with Caps Lock on, `a` is `a`, and Shift+A is `a` with Shift. Other terminals send only the capital letter, which can't be told apart from Shift, so there a capital still reads as Shift. Apps should keep Shift+letter for actions that are fine to trigger by accident, or say in the help that Caps Lock should be off.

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

// Ctrl+Y: the note taken back last comes back, and can be taken back again.
const again = history.bringBack({
  matches: (note) => note.track === track,
  isGone: (note) => !loop.hasLayer(note.layer),
})
```

`bringBack` returns what `takeBack` took, last first, and puts it back in the history. Recording something new ends that: once `add` is called, what was taken back before can't come back. Its `isGone` is for items that can no longer come back, such as notes on a layer that was taken back since; don't pass the take-back check there, as a note taken back is gone from the loop by design. `size` and `redoSize` say how many items each way there are.

Call `forget` when recorded things go some other way, such as with a whole layer, and `clear` when everything does. Both reach what was taken back too.

Every clear can be taken back. `clearedMessage('the loop')` says so the same way in every app ("Cleared the loop · Backspace brings it back"), and `unclearedMessage('the loop')` after it is taken back ("Brought back the loop · Ctrl+Y clears it again"); pass `{ takeBack: 'U' }` or `{ bringBack: … }` for an app whose keys differ.

## Asking before a clear

`ConfirmTwice` from `@gfargo/tsoundkit/confirm` is "press again to clear": the first press of a key asks, a second press of the same key within 3 seconds does it. Any other key cancels the question, and so does the time running out, so a question left on screen can't clear the loop minutes later. Holding the key never confirms: in kitty terminals repeats are ignored, and elsewhere a press that another press of the same key follows within 150 ms is taken as auto-repeat.

```ts
import { ConfirmTwice } from '@gfargo/tsoundkit/confirm'

const confirm = new ConfirmTwice({
  // Take down "Press \ again…" when the question lapses.
  onCancel: ({ message }) => machine.unsay(message),
})

const handle = (press: KeyPress) => {
  // Every key, before anything else, note keys and arrows included.
  confirm.key(sharedAction(press) === 'clear' ? 'clear' : undefined, press.type)
  if (sharedAction(press) === 'clear') {
    confirm.ask(
      'clear',
      'Press \\ again to clear the loop',
      () => machine.clear(),
      press.type
    )
  }
}
```

`ask` returns `asked`, `confirmed`, `waiting` (no event types, so it waits 150 ms for a repeat) or `ignored`. An action that waited runs from a timer, so the app redraws from its own change events. `windowMs` and `repeatGapMs` set the two times, `pending` says what's being asked, and `cancel()` and `dispose()` drop the question, with and without telling `onCancel`.

That 150 ms wait catches tests out. A test that presses the clear key twice through a legacy terminal (keys with no event type, as `ink-testing-library`'s `stdin.write('\\')` sends them) sees the second press taken as auto-repeat when it comes within 150 ms of the first, and otherwise the clear happen only 150 ms later, from the timer, after the test has looked. Either send the presses as kitty events, with `type: 'press'` on the `KeyPress` (or `eventType: 'press'` on Ink's `Key`, as `ask`'s `type`), which are acted on at once:

```ts
const press = {
  char: '\\',
  name: undefined,
  shift: false,
  ctrl: false,
  meta: false,
  type: 'press',
} as const
handle(press)
handle(press) // cleared, now
```

or wait past the gap: `await delay(200)` after each `stdin.write`, the second one included, before looking. In a test of the app's own logic, `new ConfirmTwice({ repeatGapMs: 0 })` never takes a press for a repeat, though the action still runs from a timer, on the next turn.

## Keys the apps share

`SHARED_KEYS` puts the actions the apps share on the same keys: `Enter` records, `Space` plays or stops, `Backspace` takes back the last note and `Delete` (or `Shift`+`Backspace`) the last layer, `Ctrl+Y` brings back what was taken back, `\` clears, `-` `=` change the tempo, `0` taps it, `5` turns the click on or off, `8` picks a grid for new notes, `*` (`Shift`+`8`) snaps the notes already recorded to it, `9` saves a MIDI file, `` ` `` picks a sample set, `?` or plain `/` shows the help, `Esc` silences everything (or closes the help), `Ctrl+Z` suspends and `Ctrl+C` quits. Bringing back is on `Ctrl+Y` because letters play notes in some apps and `Shift`+`Backspace` already takes back a layer; the terminal doesn't use `Ctrl+Y` while an app has the keyboard. An app moves an action where its own layout needs the key, or drops one it doesn't have:

```ts
import {
  actionFor,
  helpRows,
  keyClashes,
  keyMap,
} from '@gfargo/tsoundkit/keymap'
import { normalizeKey } from '@gfargo/tsoundkit/keys'

// tDrums picks patterns on 1 to 8, so its click is on B, and it has no snap.
const keys = keyMap({ click: { keys: [{ char: 'b' }] }, quantize: undefined })

useInput((input, key) => {
  switch (actionFor(keys, input, key)) {
    case 'tapTempo': {
      // ...
    }
  }
})

// Or with a press the app has already made. keepDelete lets Delete take
// back a layer; without it, Delete reads as Backspace.
actionFor(keys, normalizeKey(input, key, { keepDelete: true }))

helpRows(keys) // [{ action: 'record', keys: 'Enter', label: 'Record, close the loop, overdub' }, ...]
keyClashes({ ...keys, ...appKeys }) // [] when no app key lands on a shared one
```

Alt+key does what the key does without Alt in every app, unless the map has that Alt+key itself (`Alt+Backspace` takes back a layer). Some Mac terminals send Alt with each key while Option is set to act as Meta, and the shared keys should still work there. `actionFor` does this; `matchesBinding` matches one binding exactly, so an app that loops over its map with it should call `actionFor` instead. An app with Alt+key bindings of its own checks them before `actionFor`.

### Letting users move the shared keys

The shared `keys` setting moves shared actions to other keys, in each app's `settings.json`. It maps action names, as `SHARED_KEYS` has them, to a key or a list of keys, written the way help screens write them:

```json
{ "keys": { "record": "Ctrl+R", "playStop": ["Space", "p"], "help": "h" } }
```

A key is `Enter`, `Space`, `Esc`, `Tab`, `Backspace`, `Delete`, an arrow (`Up` or `↑`), or a letter, digit or symbol, with `Ctrl+`, `Alt+` or `Shift+` in front. Names and letters are read in any case, so `R` and `r` are both the R key and `Shift+R` needs Shift. A symbol typed with Shift on a US keyboard, such as `?` or `*`, is its key with Shift. A key without `Shift+` matches only without Shift, except on `tempoDown` and `tempoUp`, which keep stepping by 5 with Shift on any key. So a tempo key can't need Shift: `"tempoUp": "]"` steps by 1 on `]` and by 5 on `Shift`+`]`, and `"Shift+]"` or `"+"` is turned down, as it would only ever step by 5. Function keys, Home, End and Insert can't be used, as the terminal library the apps read keys through doesn't tell them apart, and PgUp and PgDn turn the help pages. `quit` and `suspend` always stay on Ctrl+C and Ctrl+Z, and no other action can have those.

`resolveKeyMap(map, keys, { own, app, source })` gives the effective map: the app's shared map (its `keyMap` with its own changes) with the user's keys on top. `own` is the app's own keys, its note or play keys among them, as for `keyClashes`. A binding is turned down, and the action keeps its keys, when the name isn't an action (with a guess, `"play-stop" (did you mean "playStop"?)`), the app doesn't have the action, a key can't be read, or a key is already another action's, shared or the app's own. Each one is a line in `problems`: the action by its name in the setting, and what the key already does by its help label, as people see it on the help screen, with the app's name for one of its own keys: `"keys" in settings.json: playStop can't be on P: P already does "paste the row" in tDrums, so playStop stays on Space`, or `record can't be on Space: Space already does "Play / stop", so record stays on Enter`. Two actions can swap keys. Where two moved actions want the same key, the later one in the map gets it.

With a keyboard layout, set the layout first and pass `own` as the app's keys in that layout (such as tBand's `appKeysFor(layout)` or tPiano's `appKeys(layout)`), so a key the layout moved is checked where it is now.

Everything that takes a map then follows the user's keys: `actionFor`, `helpRows`, `actionKeyLabel` and `helpFooterText(pages, width, map)`. `actionKeyLabel(map, action, { first, separator })` writes an action's keys for a footer or a help line, so the footer's "Enter rec" names the key the user bound:

```ts
import {
  actionFor,
  actionKeyLabel,
  applyKeysSetting,
  keyMap,
  resolveKeyMap,
} from '@gfargo/tsoundkit/keymap'

const KEYS = keyMap({ click: { keys: [{ char: 'b' }] }, quantize: undefined })

// Either a new map:
const { map, problems } = resolveKeyMap(KEYS, settings.keys, {
  own: APP_KEYS,
  app: 'tDrums',
  source: file,
})
actionFor(map, input, key)

// Or the app's own map changed in place, on start (after any layout is
// set), so its sharedAction, help and footers follow with no other change:
startupProblems.push(
  ...applyKeysSetting(KEYS, settings.keys, {
    own: APP_KEYS,
    app: 'tDrums',
    source: file,
  })
)

const footer = `${actionKeyLabel(KEYS, 'record', { first: true })} rec` // 'Ctrl+R rec'
```

An app's `--help` follows the same keys when it is built with `boundKeysHelp` (see [The `--help` text](#the---help-text)); built when the command line loads, before the settings are read, it can only list the defaults.

`parseKey(text)` reads one key on its own, giving `{ binding }` or `{ problem }`. An app that never reads `keys` works as before.

### Where the apps differ

Some differences are kept on purpose, and `KNOWN_KEY_DIFFERENCES` lists them for each app, with the reason. `unexpectedKeyDifferences` checks an app's keys against that list, so a new clash fails the app's tests:

```ts
import { unexpectedKeyDifferences } from '@gfargo/tsoundkit/keymap'

test('keys differ from the other apps only where we mean them to', (t) => {
  t.deepEqual(unexpectedKeyDifferences('tband', BAND_KEYS, APP_KEYS), [])
})
```

It returns `{ status, difference }` records: `unexpected` for a difference the list doesn't have, `gone` for a listed one the app's keys no longer show. `keyDifferences(shared, own, otherApps)` gives every difference on its own, in a fixed order, and `describeKeyDifference` says one in a sentence. A difference is one of:

| `kind`     | Fields                        | Meaning                                                             |
| ---------- | ----------------------------- | ------------------------------------------------------------------- |
| `missing`  | `action`                      | The app doesn't have a shared action                                |
| `keys`     | `action`, `keys`              | A shared action on other or extra keys (all of the app's, in order) |
| `ownKey`   | `own`, `key`, `action`        | An app key on a key `SHARED_KEYS` uses for a shared action          |
| `otherApp` | `own`, `key`, `app`, `action` | An app key on a key another app gave a shared action                |
| `clash`    | `first`, `second`, `key`      | Two of the app's actions on one key                                 |

The kept differences, in short:

- tPiano plays and stops on Space like the others, and its sustain pedal is on N.
- tDrums has no layers to take back and no snap to a grid. 1 to 8 pick patterns, so 5 and 8 are pattern keys and the click is on B. Everything else is on the shared keys: Backspace takes back the last hit, 0 taps the tempo and 9 exports.
- tBand has every shared key: 9 exports the scene as MIDI and WAV, `` ` `` picks a sample set for the selected track and `/` shows the help. Its own keys that were on them are on the same key with Shift: `(` changes the scale, `~` places the piano roll and `"` picks the next scene.
- tBass has no layers (Backspace takes back any change) and no snap to a grid, as every note is on a step.
- tSampler has no tempo, click, grid, MIDI or layers. `-` `=` zoom, and 1 to 9 and 0 play slices. `` ` `` opens a set, as L does.
- tFx has no recording, loop, layers, clear, click, grid, snap, MIDI or sample sets, and Space is unbound. It shares the tempo keys, tap, bring back (Ctrl+Y brings back a look a key replaced), help, Esc, Ctrl+Z and Ctrl+C. 1 to 7 pick looks, so 5 is a look, not the click.
- Letters play notes or do the app's own things in tPiano, tBand, tBass and tSynth, so tDrums's B does something else there; tBand and tBass list it.

The shared labels are short and fit every app. An app says more in its own label where it does more: tSynth's Backspace also takes back a clear and its Ctrl+Y a patch change, and tFx's Esc names the echo and reverb tails, with `keyMap({ takeBackNote: { label: '…' } })`.

## Help screens

`HelpScreen` lays an app's keys out in as many columns as fit the window, with a gutter between them, and on as many pages as the height needs, so no key is lost in a small terminal. Long labels wrap under themselves. Keys too long for their column wrap within it, at their spaces (so after the comma in "Delete, Shift+Backspace"), or, where that takes fewer lines, span the column with the label on the line under them, so every label starts in the same place. A key is never split mid-word: the key column is never narrower than the longest single word of any key, such as "Backspace" or "Shift+1–4". A group that won't fit goes on under its title with "(cont.)", and a dim "2/3" under the keys says which page this is. `keyRelease` adds the one line every app uses for how key releases are read, and `notes` adds the app's own lines. Notes go on the last page, wrapped; the pages get a little shorter to make room, or the notes get pages of their own when that is the only way. A note is never cut: one that doesn't fit on a page moves, whole, to the next (`layoutHelp`'s `pageNotes` says which go where). The layout is worked out again only when `sections`, `notes`, the size, the gutter or `keyRelease` change, so keep `sections` and `notes` the same arrays from one render to the next (made once, or with `useMemo`) rather than new ones each time.

```tsx
import { HelpScreen, helpFooterText } from '@gfargo/tsoundkit/ink'
import { helpRows } from '@gfargo/tsoundkit/keymap'

const help = (
  <HelpScreen
    width={columns}
    height={rows - 2}
    keyColor="cyan"
    keyRelease={tracker.mode}
    notes={[...(synced ? [SYNC_NOTE] : []), ...messages.recall()]}
    sections={[
      [
        'Play',
        [
          ['Z–M A–J Q–U', 'play (Shift: accent)'],
          ['6  7', 'mute / solo'],
        ],
      ],
      { title: 'Loop', rows: helpRows(keys) },
    ]}
  />
)
const footer = helpFooterText(pages) // the footer while the help is open
```

A section is `[title, rows]` or `{ title, rows }`, and a row is `[keys, label]` or `{ keys, label }`, so `helpRows` fits straight in.

Every app shows the same footer while its help is open: `helpFooterText(pages)` gives "↑↓ PgUp PgDn turn pages ? or Esc closes help" when there is more than one page, and "? or Esc closes help" when there is one. Pass the footer's width as well, `helpFooterText(pages, width)`, and a window too narrow for that (under 45 columns) gets "↑↓ turn pages ? or Esc closes help". ↑ ↓ turn the pages too, as Page Up and Page Down do, whenever there is more than one: Macs have no Page keys. Left to itself, `HelpScreen` reads those keys. An app whose arrows do something else should stop them acting behind the help: pass `page`, and in the app's own input handler give the help the keys `helpOwnsKey(key, pages)` says are its own. `helpOwnsKey` and `helpPageStep` take Ink's `Key`, or the `KeyPress` from `normalizeKey(input, key, { pageKeys: true })`, whose `name` is then `pageUp` or `pageDown` for the Page keys (without `pageKeys` they have no name, as before, so a `switch` over every `KeyName` still compiles). `layoutHelp` gives the page count for the same sizes.

```ts
if (helpOpen) {
  if (helpOwnsKey(key, pages)) {
    setPage((page) => turnHelpPage(page, helpPageStep(key), pages))
  }

  return // nothing else acts behind the help
}
```

In a very small window, where a page would hold only a line or two of keys, the help packs its groups tighter or makes its pages a little shorter, when that takes no more pages.

### The help an app keeps

`@gfargo/tsoundkit/app-help` holds what every app wraps `HelpScreen` in: the notes, the page, the page keys and the footer, worked out from one layout so the page count, the screen and the footer can't disagree. `useHelp` is for an app that keeps its state in React. It turns the pages on ↑ ↓ Page Up and Page Down when there is more than one, keeps those keys from acting behind the help, and opens on the first page each time.

```tsx
import { syncNote, useHelp } from '@gfargo/tsoundkit/app-help'
import { HelpScreen } from '@gfargo/tsoundkit/ink'

const help = useHelp({
  open: showHelp,
  sections, // the app's keys, the same array from render to render
  width: columns,
  height: rows - 3,
  problems: messages.recall(), // first, so one put away can be read again
  notes: HELP_NOTES, // the app's own
  sync: syncText === undefined ? undefined : syncNote(syncText), // last
  keyRelease: tracker.mode,
  keyColor: 'cyan',
  keys: KEYS, // the app's key map, so the footer names moved keys
})
useInput((input, key) => {
  if (help.onKey(key)) return // a page key, already turned
  // ...the app's keys
})
return showHelp ? <HelpScreen {...help.props} /> : <Main />
// and in the footer while it's open: help.footer(columns)
```

`appHelp(options)` is the same without React state, for an app whose keys are read in a class that keeps the page itself: it gives `pages`, `screen(page)` (the props for `HelpScreen`, the page kept to the pages there are) and `footer(width)`. `helpNotes` puts the notes in the order every app shows them, problems first, then the app's own, then sync; `syncNote(status)` is "sync: leading; tempo changes reach every app".

## Headers, messages and themes

### The header

A header says only what is unusual: settings at their usual values, a working sound player and "releases estimated" stay out of it. `@gfargo/tsoundkit/header` builds the parts and `HeaderLine` draws as many as fit. A part with a `drop` goes, whole, when the window is too narrow, highest first; one without stays. A `short` text with a `shorten` step is taken at that step, and parts that always stay take their short text only once nothing is left to drop. A part can also have `between` wordings, longest first, which it takes one at a time before its `short` ("sync: following tdrums", "sync: following", "sync: follow"); a header that doesn't know them goes straight to `short`, as before. Widths are counted in terminal cells.

```tsx
import {
  fxPart,
  headerParts,
  soundPart,
  unlessDefault,
} from '@gfargo/tsoundkit/header'
import { HeaderLine, useFxState } from '@gfargo/tsoundkit/ink'

const fx = useFxState(send) // the app's FxSend
const parts = headerParts([
  { text: 'tDrums', bold: true, color: 'redBright' },
  playing
    ? { text: '▶ playing', short: '▶', color: 'playing' }
    : { text: '■ stopped', short: '■' },
  { text: `${tempo} BPM`, strong: String(tempo) },
  unlessDefault(swing, 50, (value) => ({ text: `swing ${value}%`, drop: 2 })),
  metronome && { text: 'click', color: 'wait', drop: 3 },
  soundPart({
    player: output.name, // undefined while it starts: that's fine
    off: output.off, // --output none
    muted,
    noPlayer: output.missing,
    failed: output.gaveUp,
    looseTiming: output.loose,
  }),
  fxPart(fx),
])
return <HeaderLine parts={parts} width={columns} />
```

The parts most headers have come ready-made: `playPart({ playing, wait })` ("▶ playing" in the playing colour, or "■ stopped", with "▶" and "■" short), `tempoPart(bpm)` ("120 BPM", the number bold, one decimal place for a fraction), and `recordParts({ armed, countingIn, rolling, bar })`: nothing while recording is off, a dim "● REC" while it is armed and waits, beside "count-in 3" in the waiting colour while counting in, and "● REC bar 2" in the recording colour while notes go in. With `--sync`, give `playPart` the wait for the next bar and draw `showWait(parts, width)`: the playing part counts the beats down in its place ("starts on the next bar, in 3 beats", down to "in 3"), in the room it had and any left at the line's end, so nothing else moves.

```tsx
const parts = headerParts([
  { text: 'tBass', bold: true, color: 'magentaBright' },
  playPart({ playing, wait: state.barWait }),
  tempoPart(tempo),
  ...recordParts({ armed, countingIn, rolling: playing && !waiting, bar }),
])
return <HeaderLine parts={showWait(parts, columns)} width={columns} />
```

`soundPart` gives nothing while the player works, or while it is still starting (no `player` name yet is fine; only `noPlayer` says there is none). Sound the player chose to go without shows plainly: "sound: off" (short "no sound") for `--output none`, and "muted" for a mute. Those are never dropped, but they are not problems, so they aren't red. Real problems are: "sound: no player" ("no player"), "sound: failed" ("no sound") when no player started, "sound: sox failed" ("no sound") when the player that was playing gave up, and "sound: powershell (loose timing)" ("loose timing"). Problem parts are never dropped, are drawn bold in the error colour, and are the last to shorten. `fxPart` gives "→ tFx Dub" while the app is linked to tFx, with the look tFx plays it through, and nothing otherwise; it shortens to "→ tFx" and then drops before any other part. A part's `color` is a theme token (see below) or any Ink colour, which goes through the theme.

`FxSend.state` is what tFx last said about the app's strip, or `undefined` while it isn't linked, and `send.onStateChange(listener)` hears each change, from anywhere in the app, as `onState` does. `useFxState(send)` keeps a component up to date with it. Sending is unchanged. Its type, `HubState`, can be named from `@gfargo/tsoundkit/fx-link`, `/fx-protocol`, `/header` or `/ink`.

### Messages

An app has two kinds of message. A notice says what just happened, fades after about four seconds, and isn't wiped by playing notes. A lasting notice, `{ lasting: true }`, says what is under way ("Exporting…") and stays until another notice replaces it or `clearNotice()` takes it down. A problem says something is wrong and stays until Esc hides it or the condition clears; it is drawn as "! " and its text, bold in the error colour, so it reads the same under `NO_COLOR`.

```tsx
import { MessageLine, useMessages } from '@gfargo/tsoundkit/ink'
import { MessageBoard } from '@gfargo/tsoundkit/messages'

const messages = new MessageBoard()
messages.notice('Saved kick-2.wav')
messages.notice('Key releases are estimated in this terminal', {
  once: 'releases',
})
messages.problem('No sound player: install SoX', {
  id: 'player',
  short: 'No sound player',
})
messages.resolve('player') // once one is found
messages.notice('Exporting…', { lasting: true }) // until replaced
messages.notice('Exported song.mid') // replaces it, and fades
messages.notice('tPiano joined in time', { wait: true }) // after it fades
if (key.escape && messages.dismiss()) return // Esc hid a message

function Messages({ width }: { width: number }) {
  return <MessageLine message={useMessages(messages)} width={width} />
}
```

The line shows whichever is newer: the notice, while it lasts, or the newest problem not dismissed. So a notice given while a problem stands ("Press \\ again to clear") shows for its few seconds, and then the problem comes back. Esc (`dismiss()`) hides the problems and leaves the notice showing; with no problem to hide, it hides the notice, unless that is a lasting one. It returns whether it hid anything. `once` shows a notice only the first time. Giving the same problem again while it shows changes nothing. `messages.recall()` lists the problems still standing, dismissed or not, as "! …" lines: pass them to the help's `notes` so a problem from start-up can be found again. `MessageLine` uses a message's `short` wording when the full one doesn't fit, then cuts it at the end.

News that can wait its turn takes `{ wait: true }`: while another notice shows, it queues until that one has faded, been hidden with Esc (the player has read it) or been cleared with `clearNotice()`, then shows for its own few seconds. Waiting notices show in the order given; one the same as a notice showing or waiting isn't added again (`notice` returns false), and `waitingNotices` counts them. Behind a lasting notice it waits until that is replaced or cleared. Problems never hold it back. `SyncFollower` gives its join, leave and lead news this way when given the board as `messages`, so apps need no wait logic of their own.

### Text that fits

`@gfargo/tsoundkit/text` measures and cuts by terminal cells, not characters, so CJK names and emoji line up: `cellWidth(text)`, `padCells(text, width, 'left' | 'right' | 'center')`, `truncateCells(text, width, { position: 'end' | 'start' | 'middle' })`, and `fitCells(text, width)` for a fixed column. `homeShort(path)` writes the home folder as `~`, and `shortPath(path, width)` fits a path by cutting its middle, keeping the start and the file's name: "~/Music/tDr…/kick-2.wav". `withoutFolders(message)` cuts each full path in a message to its last part, as `MessageLine` does when one doesn't fit. `fileReason(error)` says why a file couldn't be read or written in plain words, such as "the disk is full", to end a message that names the file.

### Themes

`@gfargo/tsoundkit/theme` has one dark and one light palette, by meaning: `text`, `dim`, `note`, `accent`, `record`, `playing`, `wait`, `muted`, `error` and `link`. `color(token)` gives the token's colour in the current theme, or `undefined` under `NO_COLOR`. For an app's own colours, `ink(name)` turns a terminal colour such as `cyanBright` into one that reads on a pale background in the light theme, and `paper(name)` does the same for a background (the colours tDrums, tPiano and tBand already use).

```ts
import { detectTheme, setTheme } from '@gfargo/tsoundkit/theme'

// Before Ink renders: the setting wins, then the terminal's background.
setTheme(await detectTheme({ setting: settings.theme })) // 'auto' | 'dark' | 'light'
```

`applyTheme(settings.theme)` does both in one call, and takes whatever the settings hold: a value that isn't `auto`, `dark` or `light`, or none, asks the terminal.

With `auto`, `detectTheme` asks the terminal for its background (OSC 11), followed by the device-attributes query every terminal answers, so it knows at once when no background reply is coming, and waits at most 200 ms. It takes stdin in raw mode only for that moment and reads the replies itself, so nothing leaks onto the screen or into the keys; call it before `render`. A terminal that doesn't answer falls back to `COLORFGBG`, then dark. `THEME_SETTINGS` lists the setting's values for a settings check.

## Saving and reading MIDI files

`encodeMidi` writes one or more tracks as a Standard MIDI File: one track gives a type 0 file, more give type 1 with a tempo track. With `end`, a loop keeps its full length even when its last bar is silent, and notes that run past it are cut short. A note that ends where the next one starts stays separate.

```ts
import { DRUM_CHANNEL, encodeMidi, writeNewFile } from '@gfargo/tsoundkit/midi'

const bytes = encodeMidi(
  [
    {
      name: 'Drums',
      channel: DRUM_CHANNEL,
      notes: [{ tick: 0, note: 36, velocity: 110, duration: 12 }],
    },
  ],
  { tempo: 96, name: 'tDrums', end: 16 * 24 }
)
writeNewFile(directory, 'pattern-a', '.mid', bytes) // pattern-a.mid, then pattern-a-2.mid, ...
```

`decodeMidi` reads a type 0, 1 or 2 file back: what `encodeMidi` writes, and what sequencers and other programs do, with running status and note-offs sent as velocity 0. It gives the tempo and time signature (the first and every change), the name, where the file ends, and the notes as tracks, one for each track chunk and channel it plays on, in the shape `encodeMidi` takes. A note that is never let go of ends with its track.

```ts
import { decodeMidi, MidiDecodeError } from '@gfargo/tsoundkit/midi'

try {
  const file = decodeMidi(fs.readFileSync(path))
  // file.tempo, file.timeSignature, file.ticksPerBeat, file.end
  for (const track of file.tracks) {
    console.log(
      track.name ?? `Channel ${track.channel + 1}`,
      track.notes.length
    )
  }
} catch (error) {
  if (error instanceof MidiDecodeError) {
    showProblem(error.message) // "This isn't a MIDI file"
  }
}
```

It refuses a file it can't read with a `MidiDecodeError` that says why in plain words: not a MIDI file, cut short, timed in SMPTE frames, or broken partway (with the byte it stopped at). Files over 16 MB (`MAX_MIDI_BYTES`) or with more than a million notes (`MAX_MIDI_NOTES`) are refused too; pass `{ maxBytes, maxNotes }` to change that.

`fileStamp()` gives the local date and time for a file name, such as `20261214-093005`: names stamped this way sort by when they were made and hold no colons or spaces. Pass a `Date` to stamp another moment. With `writeNewFile`, two saves in the same second still get their own files:

```ts
import { fileStamp, writeNewFile } from '@gfargo/tsoundkit/midi'

writeNewFile(directory, `pattern-a-${fileStamp()}`, '.mid', bytes) // pattern-a-20261214-093005.mid
```

## Playing from a MIDI keyboard

`openMidiInput` listens to the MIDI devices plugged in, and connects to one plugged in later. It needs the native module `@julusian/midi`, an optional peer dependency: an app that takes MIDI lists it in its `optionalDependencies`, so an install where it can't be built or loaded still works, without MIDI. On macOS it first makes sure the system's MIDI service is up, from a helper process: the native module ends the app when the service doesn't start in time.

```ts
import { midiPart, openMidiInput } from '@gfargo/tsoundkit/midi-input'

const { input, problem } = await openMidiInput({ want: settings.midi })
if (problem) board.problem(problem)

const stop = input?.listen({
  event(event) {
    // 'noteOn' (note, velocity 1-127, key, source), 'noteOff' (note, key,
    // source), 'pedal' (down), 'control' (controller, value, control) or
    // 'pitchBend' (-1 to 1)
  },
  devices({ connected, gone }) {},
  problem(text) {},
})
midiPart(input?.devices ?? []) // a header part: 'midi: KeyStep 37'
input?.close() // on the way out: an open device keeps the process alive
```

`want` is the shared `midi` setting: `auto` (the default) for every device, `off` for none, or part of a device's name in any case, and it can [name parts of the device](#keys-pads-and-knobs). `midiReason` checks it. With `auto`, a machine without MIDI isn't a problem and nothing is said; a device asked for by name that can't play is named in `problem`.

- Every `noteOn` is followed by exactly one `noteOff` with the same `key`, even when a pad sends two in a row or the device is unplugged with keys down. `key` tells the same note on two devices or channels apart, so keep held notes by it.
- `pedal` comes only when the pedal goes down or up, not for each step of one that says how far down it is, and with several pedals it is down while any of them is.
- What is played while the app is suspended with `Ctrl+Z` is left out when it comes back, rather than played all at once. Notes and pedals let go of meanwhile are still let go of, and a pedal or wheel ends up where it was left. An app has nothing to do for this.
- "All notes off" lets go of its channel's notes. Clocks, aftertouch and program changes are left out.
- Devices are looked for four times a second (`pollMs`). One in use by another app, as Windows allows only one, is named once and tried again when it is plugged in again.
- On Linux it needs ALSA's sequencer (`/dev/snd/seq`), and `auto` leaves out the "Midi Through" loopback.

### Keys, pads and knobs

A note's `source` is `'keys'` or `'pads'`, and a control event's `control` says which one it is, where that is known: `{ kind: 'knob', number: 3 }`, or `{ kind: 'button', name: 'play' }`. The kinds are `knob`, `fader`, `button` and `wheel`; numbers count from 1 on the left.

```ts
input?.listen({
  event(event) {
    if (event.type === 'noteOn' && event.source === 'pads') hitPad(event.note)
    if (event.type === 'control' && event.control?.kind === 'knob') {
      turn(event.control.number, event.value / 127)
    }
  },
})
```

The `midi` setting can limit an app to parts of a controller, after a colon and joined by `+`: `keys`, `pads`, `knobs`, `faders` and `buttons`. So one controller can play several apps at once:

| Setting                    | Listens to                                                                        |
| -------------------------- | --------------------------------------------------------------------------------- |
| `auto`                     | Everything on every device, and [in turn](#one-controller-several-apps) in a jam  |
| `auto:all`                 | Everything on every device, in a jam too, whichever app is active                 |
| `auto:pads` (or `:pads`)   | The pads of every device                                                          |
| `launchkey:keys`           | The keys of devices with "launchkey" in the name                                  |
| `auto:knobs+faders`        | Knobs and faders                                                                  |
| `auto:active`              | Keys and buttons, while the app is [the active one](#one-controller-several-apps) |
| `auto:pads+active`         | The same, and the pads all the time                                               |
| `auto:active+active-knobs` | The knobs too, while the app is the active one                                    |
| `off`                      | Nothing                                                                           |

- `keys` takes in the sustain pedal, the pitch wheel and the modulation wheel. `knobs` takes in every control that isn't known.
- An app that only wants some of it passes `only: ['pads']` to `openMidiInput`. Parts in the setting win over it. `input.listensTo` says what came of it, and `readMidiSetting` takes a setting apart.
- An unknown part after `auto:` is refused by `midiReason`. After a name it is taken as more of the name, since names on Linux have colons.
- Versions before this one take `auto:pads` as the name of a device, and find none.
- Windows lets only one app open a device, so there one controller can't play two apps.

`auto` skips a controller's ports that aren't for playing, such as the one for a DAW, and so does a name that also matches one to play from. A name that only matches such a port, such as `daw out`, still opens it. `wantedMidiPorts(want, names)` gives the ports a setting picks. A known device is shown by its own name, so `Launchkey MK3 49 LKMK3 MIDI Out` is `Launchkey MK3 49` in `devices`, `device` and the header.

### One controller, several apps

Linked apps can take turns with one controller. `followJam` from `@gfargo/tsoundkit/jam` wires an app to the controller's buttons and to whose turn it is:

```ts
import { followJam } from '@gfargo/tsoundkit/jam'

const leave = followJam({
  app: 'tbass',
  input, // from openMidiInput
  link: follower?.link.jam, // the link from joinSync or followSync
  button(button) {
    // 'play', 'stop', 'record', 'loop', 'click', 'quantize', 'undo',
    // 'capture', 'restart', 'mute', 'previous' or 'next' (the sound),
    // 'previousTrack' or 'nextTrack' (the pattern, track or set)
  },
  held: { undo: () => machine.clearLoop() }, // Undo was held
  stop: () => machine.stop(), // Stop was pressed twice: every app stops
  changed: ({ active, app }) => machine.setActive(active),
})
```

- A button in `held` calls that when it is held for 0.8 seconds, and a short press gives the button as it is let go of. Any other button comes as it goes down. `held` is looked up at each press, so a getter that gives `undefined` has a button act at once for now, such as Loop while it ends a take.
- On a controller with Device Select and Device Lock, as a Launchkey MK3 has, those two go to the app before and after, and the track buttons pick what the app plays: `previousTrack` and `nextTrack`. On any other, the track buttons go to the app before or after.
- The order is tDrums, tBass, tSynth, tPiano, tBand, tSampler, and round again. In tmux the active app's pane comes to the front, so the computer's keys follow.
- It works the other way too: going to an app's window, tab or pane makes it the active app. That needs an app drawn with `renderApp` and a terminal that reports focus, as iTerm2, kitty, Ghostty, WezTerm and macOS Terminal do. tmux passes it on with `focus-events` on, which tmusic turns on.
- Until someone picks, the first of tPiano, tSynth, tBass, tBand, tSampler and tDrums is active, or the one that `TSOUNDKIT_ACTIVE` names (`tbass`). An app that joins later doesn't take over from one that was picked. When the active app quits, the next one takes its place.
- A chord, pedal or bend held while the active app changes stays with the old app until it is let go of. A pedal or wheel still held counts for the new one too.
- A setting that names no parts, such as `auto` or `launchkey`, takes turns as soon as the app has a link: it hears the keys, pads, knobs and buttons only while it is the active app. `keepsPads: true` leaves the pads to it all the time, for an app that pads are the way to play. A setting that names parts keeps to them: `auto:all` hears everything whichever app is active.
- Without a link the app always hears its buttons, and those that switch apps do nothing. Buttons have to be among the parts it listens to.
- `key(text)` says that the key changed. Pass every note through `playKey.fit(note)`, or a chord through `playKey.fitAll(notes)`, from `@gfargo/tsoundkit/scales`, as it is struck, and keep what it returned for when it is let go. Without a key both return the notes as they are. An app starts in the key `TSOUNDKIT_KEY` names, or `startInKey(flag)`; the leader of a jam tells the rest, and `changeJamKey` from `@gfargo/tsoundkit/sync` changes it from outside. `keyPart()` names it in the header.
- `playing()` says whether the app plays now, so that a controller with one button for play and stop can do both.
- `sounding()` gives the MIDI notes the app sounds now, its loop's too, and is asked 20 times a second. The others hear them through `link.jam.onNotes`, so one app can name the chord of the whole jam.
- `link.jam.playNotes(notes)` plays a chord on the active app, as if on its keys, until the next call. `followJam` hands it to the app through its `MidiInput`, so there is nothing to wire there.
- `level(text)` makes the faders and knobs a volume and a tone for the whole app, with nothing else to wire: every `AudioStream` goes through `outputLevel` from `@gfargo/tsoundkit/output-level`, and tFx hears it at that level too. Say `text` ("Volume 64%") on the message line, and `soundPart` keeps `vol 64%` in the header. An app on its own has the first fader. In a jam each app gets one of its own: the one `TSOUNDKIT_FADER` names, or else the first that is free. The ninth is every app's. tFx can turn the same volume and mute the app, and `level` says so then too. `levelKnobs: true` puts knob 1 on the tone and knob 8 on the volume, for an app with no knobs of its own.
- `midiPart(devices, { playing: app })` is the header part for an app that isn't the active one: `midi: on tbass`.
- `midiButton(event)` gives the button for an event on its own, for a device whose [profile](#supported-devices) names its buttons.
- `Looper.closeTake()` is what a loop button does: it closes the take and plays on without overdubbing. `Looper.capture()` is what Capture MIDI does, `pickLoop` what the track buttons do, and `copyLoop` suits holding one ([more](#several-loops-and-capture)).
- On Windows an app with a setting that names no parts keeps the device it opened, as no other app can open it too.
- Every linked app needs this version. One without it is never the active one.

### Two of one app

Call `claimCopy` as your app starts to play, before it reads its saved work, joins the others or opens its sound. It takes the lowest number no other copy holds, and lets go of it when the process ends, even after a crash:

```ts
import { claimCopy, copyFile, copyTitle } from '@gfargo/tsoundkit/copies'

await claimCopy('tpiano')
copyTitle('tPiano') // 'tPiano', or 'tPiano 2' for the second
copyFile('tpiano', loopPath('tpiano')) // …/loop.json, or …/loop-2.json
```

Sync, the jam link and `FxSend` use the number by themselves, so go on passing them `tpiano`: the others see the second as `tpiano-2`. Don't call it for a command that only prints or exports. `TSOUNDKIT_COPY=2` asks for a number, for a launcher that starts several at once; if that one is held, the app takes the lowest free one.

### A controller's screen and pads

A Launchkey MK3 lets a program write on its screen and color its pads. `input.show` does it, and does nothing on any other device:

```ts
import { drumPadColors, PADS } from '@gfargo/tsoundkit/drums'

input?.show({
  screen: ['tDrums', 'recording'], // two lines of 16 characters
  pads: drumPadColors((note) => PADS.find((pad) => pad.midi === note)),
})
```

- Call it whenever something changes. What is left out stays, and what is the same isn't sent again. A device plugged in later gets it too.
- `appScreen('tDrums', { recording, playing, idle: kitName })` makes the two lines as every app writes them.
- `picked` is what the player chooses with the buttons, such as the sound's name. When it changes, the second line shows it for a moment, even while that says something else. Give it a list for several, such as the sound and the loop, and the one that changed shows.
- `input.turned(device, 'Cutoff', '62%')` shows what a knob just did, for a moment, in place of the plain number the controller writes. The app that hears the knob calls it each time. In a jam it shows whichever app has the screen, and that app writes its own lines again after.
- `pads` takes any `Map` of a MIDI note to a `PadColor`. A pad without one is off, and a pad that is held is white. An app that plays from the pads and gives no colors gets them all in blue.
- In a jam only the active app has the screen, and only apps that listen to the pads color them.
- It uses the keyboard's DAW mode, in which the pads and buttons speak on its second port. The app listens to both and hears the same events. Every app that shares the keyboard needs this version: an older one hears no pads or buttons while another shows something.
- The keyboard goes back to normal when the last app quits or is stopped with Ctrl+Z. After an app was killed outright, the next one to quit puts it right.
- A DAW can want the same keyboard. An app that keeps losing it lets go. To leave it alone for good, put `{"midiLights": false}` in the `settings.json` of the `tsoundkit` config folder, or set `TSOUNDKIT_MIDI_LIGHTS=off`: either turns it off for every app.

### Supported devices

Yours isn't here? [Request it](https://music.griffen.codes/midi#request): the page listens to your device and fills in the issue for you.

Any MIDI device plays. These are also known by the names of their ports (`MIDI_PROFILES`, `midiProfile(name)`), so their pads and controls are told apart and their ports for a DAW are left alone. A profile describes the device with its factory settings. None needs a DAW mode, except for the KeyLab Essential mk3's buttons, and nothing is sent to the device, except to a Launchkey MK3 by an app that [shows something on it](#a-controllers-screen-and-pads).

**Only a Launchkey MK3 49 has been checked on the device**, on a Mac: its port names, keys, pads, knobs, faders, wheels and buttons. The buttons under its faders sent nothing, and capture, stop solo mute, device select and device lock weren't tried. Everything else comes from documents, the makers' own where they give it, and other programs' scripts; each profile lists its own in `sources`.

| Device                                          | Pads              | Controls named                      | Checked on the device |
| ----------------------------------------------- | ----------------- | ----------------------------------- | --------------------- |
| Novation Launchkey MK3                          | Channel 10        | Knobs, faders, buttons              | The 49, as above      |
| Novation Launchkey MK4                          | Channel 10        | Knobs, faders, buttons              | No                    |
| Novation Launchkey MK1, MK2                     | Channel 10        | Knobs, faders, buttons              | No                    |
| Novation Launchkey Mini, Mini MK3, Mini MK4     | Channel 10        | Knobs, some buttons                 | No                    |
| Novation FLkey                                  | Channel 10        | Knobs, faders                       | No                    |
| Novation Launchpad                              | All of it         |                                     | No                    |
| Novation Launch Control XL (not the 3)          | Its buttons       | Knobs, faders, arrow buttons        | No                    |
| Akai MPK mini MK3, MPK mini Plus                | Channel 10        | Knobs, the Plus's transport buttons | No                    |
| Akai MPK mini IV                                | Channel 10        | Knobs, buttons                      | No                    |
| Akai MPD218, other MPDs                         | All of it         | The MPD218's knobs                  | No                    |
| Akai LPD8 (the first)                           | All of it         | Knobs                               | No                    |
| Akai APC Key 25 mk2                             | A port of its own |                                     | No                    |
| Arturia MiniLab 3                               | Channel 10        | Knobs, faders, transport buttons    | No                    |
| Arturia KeyLab Essential mk3                    | Channel 10        | Knobs, faders, buttons              | No                    |
| Arturia KeyLab mk3                              | Channel 10        | Knobs, faders                       | No                    |
| Arturia KeyLab Essential (the first)            | Channel 10        | Mod wheel                           | No                    |
| Arturia KeyLab mkII                             | Channel 10 \*     | Mod wheel                           | No                    |
| Arturia BeatStep (not the Pro)                  | All of it         | Knobs                               | No                    |
| Arturia KeyStep, KeyStep 37, KeyStep 37 mk2     | None              | The 37s' knobs                      | No                    |
| M-Audio Oxygen Pro, Oxygen MKV                  | Channel 10 \*     | Mod wheel                           | No                    |
| M-Audio Keystation MK3                          | None              | Mod wheel                           | No                    |
| Alesis V49 MKII                                 | Channel 10 \*     | Mod wheel                           | No                    |
| Nektar Impact LX+, GX                           | Count as keys     | Mod wheel                           | No                    |
| Native Instruments Kontrol S MK3                | None              | Knobs, the 8 above the screen       | No                    |
| Native Instruments Komplete Kontrol A, M, S MK2 | None              | Knobs, the S series' buttons        | No                    |
| Roland A-49                                     | None              | Knobs                               | No                    |
| Roland SPD-SX                                   | All of it         |                                     | No                    |
| Korg nanoPAD                                    | All of it         |                                     | No                    |
| Korg nanoKEY2, microKEY                         | None              | Mod wheel                           | No                    |

\* Its documents don't give the channel, so this is the rule for any device.

- With any other device, notes on channel 10 are pads and the rest are keys, and only the modulation wheel is named. Its other knobs and faders still arrive, as controls without a name.
- Many controllers keep presets that change what they send, and a profile fits only the factory settings. Those whose documents don't say what their knobs send, or whose presets differ too much, have only their ports and pads known.
- Pads on the keys' channel can't be told from keys. The Impact LX+ comes that way, and a MPK mini MK2 is reported to. Set the pads to channel 10 on the device to tell them apart.
- A few devices need a setting first: the Kontrol S MK3 and the Komplete Kontrol their MIDI mode, the KeyStep 37 mk2 its MIDI CC button lit, and the SPD-SX its USB mode set to audio and MIDI.
- The MPK mini IV's knobs need one of its plug-in or user presets, as in its DAW preset they only say which way they turn. Its buttons are on its DAW port, so an app that listens to the buttons opens that port too and takes nothing else from it. They were read in the DAW preset, and nobody has written down what they do in the others. They only say that they were pressed, so holding Undo is the same as a short press. Its one Play/Stop button stops an app that is playing. The buttons marked - and + count as the track buttons.
- The KeyLab Essential mk3's knobs, faders and pads work in a user program and in its DAW program. Its buttons are known only in the DAW program: press Prog until the screen says so.
- Play and Stop on a Launchkey MK4 send MIDI's own start and stop messages, which count as its buttons. Its screen and pad colors aren't used: Novation's guide doesn't say whether every app that shares the keyboard hears of the mode they need.
- No document gives what these send, so they aren't named: the KeyLab mk3's buttons, and the Kontrol S MK3's transport buttons.
- The APC Key 25 mk2's pads are on a port for Live that `auto` leaves out. `--midi "apc key 25 mk2 control"` listens to it instead of the keys.
- Chords played from a Launchkey's or FLkey's pads in a chord mode count as keys.

**To report a device**, checked or missing, [open an issue](https://github.com/gfargo/tSoundKit/issues/new) with its exact model, your system, and what this prints as you play the lowest and highest key, each pad, and each knob, fader and button from left to right. Run it in a folder where `@gfargo/tsoundkit` and `@julusian/midi` are installed. It only listens, and the first line names every port. Ctrl+C ends it:

```bash
node --input-type=module -e "import midi from '@julusian/midi'; import { openMidiInput } from '@gfargo/tsoundkit/midi-input'; const ports = new midi.Input(); console.log(Array.from({ length: ports.getPortCount() }, (_, index) => ports.getPortName(index))); const { input } = await openMidiInput(); input?.listen({ event: (event) => console.log(JSON.stringify(event)) })"
```

**To add one**, add its profile to `src/midi-profiles.ts` and a fixture to `src/test/midi-profiles.test.ts` that says where each value was read or on which device it was seen. Leave out what neither settles: a control without a name still works, and one with the wrong name doesn't.

## Exporting WAV files

A WAV export from a key has to render minutes of audio while the app keeps playing and drawing. `exportWav` does it a slice at a time: it runs the app's own render, encodes the audio as a 16-bit WAV file, again a slice at a time, and writes it with `writeFileAtomicAsync`, so the sound plays on and a crash never leaves half a file. Between slices it gives the event loop a turn (`breathe`, a `setImmediate`), so the screen never freezes. One encoder carries its dither on from slice to slice, so the file is the same, byte for byte, as `encodeWav` makes in one go.

The render is a generator that yields between slices of its work and returns the whole audio, interleaved. A slice may yield how far it has got, from 0 to 1, for the progress line:

```ts
import {
  exportProgressText,
  exportWav,
  nothingSavedText,
  type SliceWork,
} from '@gfargo/tsoundkit/wav-export'

function* renderLoop(loop: Loop): SliceWork<Float32Array> {
  const audio = new Float32Array(loop.frames * 2)
  for (let at = 0; at < loop.frames; at += 44_100) {
    engine.renderInto(audio, at, Math.min(44_100, loop.frames - at))
    yield at / loop.frames
  }

  return audio
}

const cancel = new AbortController() // abort it from a key
try {
  await exportWav(file, renderLoop(loop), {
    sampleRate: 44_100,
    seconds: loop.seconds, // over 20 minutes, refused before any work
    signal: cancel.signal,
    onProgress: (fraction) => say(exportProgressText('loop.wav', fraction)), // "Writing loop.wav… 40%"
  })
  say('Saved loop.wav')
} catch (error) {
  say(nothingSavedText(error, { file })) // "Export cancelled; nothing was saved"
}
```

`seconds` is how long the audio plays, when the app knows before it renders: one longer than `MAX_WAV_SECONDS` (20 minutes, as the whole file is held in memory) is refused with `wavLengthProblem`'s wording, "Too long for a WAV file: 25 minutes, and the most is 20", before any work is done. `most` sets another limit. An aborted `signal` stops the export at the next slice and nothing is written; it rejects with `ExportCancelled`, an `AbortError`, which `isExportCancelled` tells apart. `exportWav` resolves with the file's size in bytes. Pick a free name first (`newExport`, or `exportTarget` for an `export` command); `write` takes the app's own writer instead of `writeFileAtomicAsync`.

`exportWav` writes over a file that's there, in one step, as it always has. `replace: false` refuses one instead, with `ExportExists` ("loop.wav is there already", `code` `EEXIST`): it is checked before any work is done, and again as the file is written, without a race: the audio goes to a temporary file that is then hard-linked into place, which fails if the name has been taken meanwhile (`writeFileNewAsync` from `@gfargo/tsoundkit/autosave`; a disk without hard links gets an exclusive copy). Use it for a name the app picked itself, and leave `replace` as it is for an `export` command's `--force`.

`nothingSavedText(reason, { file })` words an export that didn't happen, the same in every app: the reason, then "; nothing was saved". It takes the reason, or what the export rejected with: "Export cancelled; nothing was saved", "loop.wav is there already; nothing was saved", "Too long for a WAV file: 25 minutes, and the most is 20; nothing was saved", or "Couldn't write loop.wav: …; nothing was saved". For a file that's there, the name comes from an `ExportExists`, else `file`, else the `path` of the file system's own `EEXIST` error, so a plain `{ flag: 'wx' }` write needs no `file`.

The pieces work on their own too: `wavInSlices(render, { sampleRate, channels, sliceFrames })` is the render and encode as slice work, `runSlices(work, { pause, onProgress, signal })` runs any slice work with pauses between slices (`onProgress` hears each fraction a slice yields, then 1 once the work is done, even when the last slice said 1 already, so a progress line always ends on 100%), and `finishSlices(work)` runs it at once, for the command line and tests.

## Settings

Each app keeps a `settings.json` in its config folder: `$TSOUNDKIT_CONFIG_DIR/app` where that is set to an absolute path (handy for tests, portable installs and separate profiles), then `$XDG_CONFIG_HOME/app` where that is, otherwise `%APPDATA%\app` on Windows, `~/Library/Application Support/app` on macOS and `~/.config/app` elsewhere. `loadSettings` reads only the settings the app names, and turns a broken file or a value of the wrong kind into a one-line problem instead of a crash. A file with a byte order mark reads fine. If `updateSettings` has to replace a broken file, it keeps it aside first with `keepAside`, as `settings.broken-20261218-093005.json` in local time (`-2` and so on rather than replacing an earlier copy), and returns that path. (Earlier versions kept the copy as `settings.json.bak`, written over each time; one left from then is never read and does no harm.) Flags still win:

```ts
import {
  loadSettings,
  mergeOptions,
  rangeCheck,
  settingsPath,
  SHARED_SETTING_CHECKS,
  SHARED_SETTINGS,
  updateSettings,
} from '@gfargo/tsoundkit/settings'

const file = settingsPath('tdrums')
const { values, problems } = loadSettings(
  file,
  { ...SHARED_SETTINGS, tempo: 'number' },
  { checks: { ...SHARED_SETTING_CHECKS, tempo: rangeCheck(40, 240) } }
)
const options = mergeOptions(
  { output: 'auto', latency: 0, tempo: 100 },
  values,
  typedFlags
)

updateSettings(file, { latency: 0.062 }) // keeps everything else in the file
```

`SHARED_SETTINGS` names the ones every app has read from the start: `output`, `stream`, `player` and `latency` (in seconds). `ALL_SHARED_SETTINGS` adds the newer shared ones: `playerBuffer`, `keys` (the user's keys for the shared actions, see [Letting users move the shared keys](#letting-users-move-the-shared-keys)), `exportFolder` (where exports go, see [Saved files and exports](#saved-files-and-exports)), and `midi` (which MIDI devices, or parts of them, play the app, see [Playing from a MIDI keyboard](#playing-from-a-midi-keyboard)). They stay out of `SHARED_SETTINGS` so an app that spreads it, or checks every name in it, builds and reads its file as before; an app takes a newer one by name, as in `{ ...SHARED_SETTINGS, playerBuffer: ALL_SHARED_SETTINGS.playerBuffer }`. `keys` is the one shared setting whose value is a JSON object (kind `object` in a schema).

`playerBuffer` makes the sound player's own buffer bigger, from 1 (each player's own size, the default) to `MAX_PLAYER_BUFFER` (4) times, so a slow machine can trade a little delay for fewer dropouts. Pass it on as `bufferScale` wherever the app makes its players:

```ts
const players = streamPlayers(platform, 'tDrums', {
  bufferScale: options.playerBuffer,
})
// or openStream({ ..., bufferScale: options.playerBuffer }) without `players`
```

An app that documents its settings can say: `"playerBuffer": 2` doubles the player's buffer (and the delay it adds) for fewer dropouts on a slow or busy machine; 1 to 4, default 1. ffplay has no buffer to set, so it stays as it is.

On macOS the first choice is tSoundKit's own player, `coreaudio`, which ships with it (`native/`, built for Apple silicon and Intel with `native/build.sh`). SoX can lock up as it opens the sound device there, and a player killed with the device open leaves its stream behind in macOS's sound service. A few of those garble all sound on the Mac until the service restarts. This one doesn't wait for locks where SoX does, and closes the device when it is asked to stop or its app dies. A player marked `StreamPlayer.closesItself` is never sent SIGKILL. SoX and ffplay are still there if it won't start, or with `--output sox`. `TSOUNDKIT_MAC_PLAYER=off` leaves it out, which `runCli` and the screenshot scenes set, since silent players on PATH don't replace it.

SoX on macOS can lock up for good as it opens the sound device, more often on a busy Mac. When it has read nothing after 3 seconds (`StreamPlayer.startupSeconds`), another is started beside it, and the first to get going plays.

SoX also gets a bigger buffer by itself when the sound keeps running dry, as it does while something else uses the whole CPU. The stream sees the gaps in SoX's own progress reports. After three gaps within a minute and a half, or 80 ms of lost sound, it moves to a SoX with twice the buffer, up to four times the usual size, and the app says so and how much later notes sound. The next start goes back to the usual size. `StreamPlayer.roomier` gives the bigger one, and `AudioStream.onGaps` tells an app that runs its own players.

SoX reads its input a block at a time (`StreamPlayer.readBlock`, from `soxReadBlock`): twice `--buffer` samples when it converts the rate for the sound device, which `play` does whenever the device runs at another rate. It waits for a whole block before it plays any of it, and its sound device runs dry while it waits, so the stream keeps that block written ahead on top of `READ_HEADROOM`, and counts it in SoX's delay. On macOS that is 46 ms at 44.1 kHz and 93 ms at 22,050 Hz, twice as much with `playerBuffer` 2. A custom player that reads in blocks of its own can say so with `readBlock`.

An app that doesn't use every shared setting says which it takes, so the rest aren't passed over in silence. `sharedSettings(takes)` gives those settings and their checks, and `app` makes `loadSettings` name each other shared setting in the file as a problem, the way it names a bad value:

```ts
import { loadSettings, sharedSettings } from '@gfargo/tsoundkit/settings'

// tSynth only streams, so it has no file player.
const shared = sharedSettings([
  'output',
  'stream',
  'latency',
  'playerBuffer',
  'keys',
])
const { values, problems } = loadSettings(
  file,
  { ...shared.schema, tempo: 'number' },
  { checks: { ...shared.checks, tempo: rangeCheck(40, 240) }, app: 'tSynth' }
)
// problems: ['"player" in settings.json has no effect in tSynth, so it was skipped']
```

`sharedSettings` picks from `ALL_SHARED_SETTINGS`, the newer ones included, and `app` checks the file for all of them. Without `app`, `loadSettings` says nothing about settings the schema doesn't read, as before.

`checks` gives a setting a check of its own, run on values of the right kind. A check returns the bare reason, such as `must be a number from 40 to 240`, and `loadSettings` words it the same way in every app: `"tempo" in settings.json must be a number from 40 to 240, so it was skipped`. `SHARED_SETTING_CHECKS` checks the shared ones: `stream` and `player` must be commands with their quotes closed and not blank, `latency` must be from 0 to `MAX_LATENCY` (2) seconds, `playerBuffer` from 1 to `MAX_PLAYER_BUFFER` (4) (`playerBufferReason` on its own), and `keys` must give each action a key or a list of keys (`keysSettingReason`; which keys an app can use is `resolveKeyMap`'s to say, one action at a time). `rangeCheck(min, max, {wholeNumber})` makes a check for any number, and `oneOfCheck(choices)` one for a string that must be one of a list, worded `must be one of: a, b, c`. `quantizeReason`, `undoBudgetReason` and `clickVolumeReason` check a grid, an undo budget and a click volume the same way.

`exportFolder` is a folder setting: `loadSettings` makes it a full path before its check sees it, with `~` for the home folder and a relative path starting from the settings file's own folder, so `"exportFolder": "~/Music/exports"` means the same in every app and wherever it is started. Its shared check turns down a blank one. `folders: ['samples']` reads more of an app's own settings that way, and `settingFolder(value, file)` is the rule on its own.

For the matching flag, `latencyProblem(flags.latency)` gives `--latency must be a number of seconds from 0 to 2`, or nothing when it is fine or not set.

## Measuring the output latency

`LatencyCheck` is the whole check the apps run: one bar of clicks at 90 BPM to find the beat, then three bars to tap along to, about ten seconds. Give it a clock that reads the time the sound going to the player now was due, and sends clicks; it sends every click when it is made. A test can drive it with a fake clock.

Most apps don't draw the check themselves. `calibrateLatency` runs the whole `--calibrate` step and `CalibrateScreen` is the screen it shows; see [The latency check screen](#the-latency-check-screen). The rest of this section is `LatencyCheck` and its clock.

```ts
import { LatencyCheck } from '@gfargo/tsoundkit/calibrate'

const check = new LatencyCheck({
  // Leave out the time sound spends inside the app; the stream adds it
  // again on top of the saved latency.
  now: () => stream.now() - stream.renderDelay / stream.sampleRate,
  click(time, accent) {
    mixer.click(stream.frameAt(time), accent)
  },
})
check.tap() // on each key press; false during the lead-in or once it's done
check.phase // 'listen' for the lead-in, then 'tap', then 'done'
check.played // clicks so far, lead-in included
if (check.done) {
  const result = check.result()
}
```

Taps count from a quarter beat before the first click that counts, and the last tap has 0.6 seconds to come in. `startIn` (1 second), `tempo`, `leadIn`, `beats`, `beatsPerBar` and `tail` change the check; `LATENCY_CHECK_TEMPO`, `LATENCY_CHECK_LEAD_IN`, `LATENCY_CHECK_BEATS` and `LATENCY_CHECK_TAIL` are the defaults, for the screen.

For a check of your own, play a click, have the player tap along, and `measureLatency` gives the typical gap between each click and its tap. That gap is how late the output plays, and saved as the `latency` setting it lines recorded notes up with what was heard. Stray taps are left out, and taps too uneven to trust give a problem to show instead of a number.

```ts
import {
  calibrationClicks,
  measureLatency,
  playerDelay,
} from '@gfargo/tsoundkit/calibrate'

const { all, counted } = calibrationClicks(stream.now() + 0.5, { tempo: 90 })
// Schedule a click at each time in `all`, and record stream.now() at each tap.
const result = playerDelay(
  measureLatency(counted, taps),
  stream.renderDelay / stream.sampleRate
)
if (result.ok) {
  updateSettings(file, { latency: result.latency })
}
```

Taps timed on the stream's clock measure the time the clicks spent inside the app (the limiter, say) as well as the player's delay. The stream adds that time again on top of the `latency` setting, so `playerDelay` takes it off before the result is saved.

## The latency check screen

`calibrateLatency` is the whole `--calibrate` step: it opens the sound, shows `CalibrateScreen` the way every app draws (`renderApp`: raw mode early, the kitty keyboard, the alternate screen), and closes the sound again. The app gives it a clock to play clicks on, and its own words.

```tsx
import {
  calibrateLatency,
  calibrationNotes,
  ClickTrack,
  clickTrackClock,
} from '@gfargo/tsoundkit/calibrate'

const track = new ClickTrack(SAMPLE_RATE)
const outcome = await calibrateLatency({
  app: 'tBass',
  goOn: 'plays', // "Enter plays"; the default is "Enter starts tBass"
  file: settingsFile,
  async open() {
    // An output of its own, with no send to tFx: the clicks aren't music.
    const { output, problems } = await openOutput(track, options)
    return {
      clock:
        output.kind === 'stream' ? clickTrackClock(output, track) : undefined,
      problems,
      close: () => output.close(),
    }
  },
})
if (outcome.quit) process.exit(0)
latency = outcome.latency ?? latency
notices.push(...calibrationNotes(outcome, 'tBass'))
```

The keys are the same in every app. Space taps while the clicks play, and Esc skips the check. Once it has measured, Enter saves the latency to `file` with `updateSettings` and goes on, Esc goes on without saving it, and R measures again. Ctrl+Z stops the clicks and suspends (`suspendToShell`), and starts the check again after `fg`. Ctrl+C quits. Repeats and key releases never tap.

`outcome` is `{ quit: true }`, or `{ quit: false }` with `latency` only when the player saved one. `problem` says why it couldn't be written to the file (use it until the app quits), and `note` says where a settings file with a mistake in it was kept. `calibrationNotes(outcome, app)` words both for the app's start-up messages.

The clock is a `LatencyCheckClock` with `cancel()` to stop the clicks still to come. Its `now()` leaves out the time sound spends inside the app, since the stream adds that again on top of the saved latency. `ClickTrack` is a renderer that plays only the clicks (the shared click, or `sounds` of the app's own), and `clickTrackClock(output, track)` is its clock on an output from `openOutput`. An app that plays the clicks some other way gives `{ now, click, cancel }` of its own. For example, tPiano plays them through its mixer, holds its send to tFx in `open`, and lets it go in `close`.

The words that differ between apps are options. `app` is the title, and `goOn` is what Enter does with nothing to save. `tapKeys` and `isTap` set the keys that tap (tDrums also taps on its pad keys). `savedMeans` says what saving does, `unavailable` says there is no sound to measure, and `color` and `warning` set the colours. `check` changes the tempo and the clicks (see `LatencyCheck`), and `save` replaces `saveLatency`.

`CalibrateScreen` is the screen on its own, for an app that draws it some other way. Its `unavailable` text, when there's no sound output, comes before "There's no sound output to measure, so nothing was saved." and its `problems` under it; neither replaces the line. With no output Esc goes on like Enter: the footer reads "Enter starts tDrums Esc goes on Ctrl+C quits". `describeLatency`, `problemLines`, `resultHeadline`, `resultDetail` and `clickDots` are the screen's words and dots.

## Tapping the tempo

```ts
import { TapTempo } from '@gfargo/tsoundkit/tempo'

const taps = new TapTempo({ min: 40, max: 240 })
const bpm = taps.tap(output.now()) // undefined after the first tap, then the tempo
```

## Recording loops

`Looper` from `@gfargo/tsoundkit/looper` is the loop recorder tPiano plays with, for any app that plays notes from a keyboard. Enter arms it and a click counts in, the first note starts the loop, Enter again closes it on a whole number of bars, and every pass after that can add a layer on top. Backspace-style undo takes back the newest note or the newest layer, and `bringBack` brings back what was taken back.

It needs a `LoopEngine` from the app's sound output: the next frame to render, a hook called before each block, and a way to play a note or a click at an exact frame. Write `scheduleNote` in the object form, `scheduleNote({ midi, on, off, velocity, sound })` (a `ScheduledNote`). The positional form, `scheduleNote(midi, on, off, velocity, sound)`, still works for engines written before it: say which form it takes with `scheduleNoteForm: 'object'` (or `'positional'`) on the engine. Without it the looper counts the declared parameters, the object going to a `scheduleNote` that declares exactly one and the five values to any other; that fallback is for engines written before `scheduleNoteForm`, and a default or rest parameter throws the count off. `scheduleLoopNote(engine, note)` does the same for code outside the looper.

```ts
const engine: LoopEngine<PianoSound> = {
  sampleRate: 48_000,
  get frame() {
    return renderer.frame
  },
  onBlock: undefined,
  scheduleNote({ midi, on, off, velocity, sound }) {
    renderer.noteAt(midi, on, off, velocity, sound)
  },
  scheduleClick: (frame, accent) => renderer.clickAt(frame, accent),
  silenceLoop: () => renderer.fadeLoop(),
  silenceLoopNote: (midi, sound) => renderer.fadeLoopNote(midi, sound),
}
```

```ts
import { Looper } from '@gfargo/tsoundkit/looper'

const looper = new Looper(engine, {
  tempo: 100,
  quantize: '1/16',
  metronome: true,
  undoNotes: 50,
})

looper.record() // arm, count in; the first note starts the loop
const held = looper.noteStart(60, 96) // a key goes down
looper.noteEnd(held) // and comes up
looper.record() // close the loop on whole bars; later passes overdub
looper.undoNote()
looper.undoLayer()
looper.bringBack() // { result: 'layer' }, then { result: 'note', note }
looper.snapLoop() // { result: 'snapped', moved: 12, quantize: '1/16' }
```

`bringBack` (on Ctrl+Y in the shared key map) brings back the note or layer taken back last, where it was, one each time, newest first. It returns `{ result: 'note', note }`, `{ result: 'layer' }` or `{ result: 'nothing' }`, so an app can say "Brought back a note" or "Nothing to bring back". `canBringBack` says how many can come back. Recording a new note ends it, as do `clear`, `open` and stopping a first take. Notes come back only as far as the `undoNotes` budget took them; layers always can.

`clear` can be taken back too. With the loop cleared, `undoNote` brings it back, stopped, with its notes and what could be taken back before, and returns `{ result: 'uncleared', notes }`; `bringBack` then clears it again with `{ result: 'cleared' }`. That lasts until a new note is recorded or a loop opened; `canTakeBackClear` says whether it still can, and `clear()` returns whether the loop it cleared can come back (a first take not yet closed can't). `keepLoop` leaves the kept file as it was while the clear can still be taken back, and writes the empty loop once it can't, or on `close()`; an app keeping the loop itself should do the same.

`snapLoop` (on `*`, `Shift`+`8`, in the shared key map) snaps every note already in the loop to the current grid, as if each had been played on it: the start moves, the length stays, and a note snapped onto the loop's end wraps round to its start. Notes still held stay where they are. It returns `{ result: 'snapped', moved, quantize }`, or `{ result: 'on-grid' }`, `{ result: 'grid-off' }` or `{ result: 'no-loop' }` when there is nothing to move, so an app can say "Snapped 12 notes to 1/16" or "Pick a grid with 8 first". The snap goes in the undo history like a note: `undoNote` takes it back in turn, newest first, and returns `{ result: 'unsnapped', moved }`, and `bringBack` does it again with `{ result: 'snapped', moved }`. A note moved from behind the playhead to just ahead of it waits for the next pass, so it isn't heard twice.

`pressQuantize()` is what a controller's Quantise button does: it snaps the loop to the grid, or to 1/16 notes with the grid off, and leaves the grid as it is. With nothing to snap yet it moves on to the next grid. `holdQuantize()` suits holding the button: it moves on to the next grid, and straight after a snap it snaps again from where the notes were played. Call `undoSnap()` before `undoLayer()` on an Undo button, so that a snap goes back before a whole layer does.

`doubleLoop()` makes the loop twice as long, the second half a copy of the first, so the second time round can go another way. It plays on without a break, and a take being recorded over the loop ends first. It returns `{ result: 'doubled', bars }`, or `{ result: 'no-loop' }`, `{ result: 'recording' }` (the first take isn't closed) or `{ result: 'too-long' }` (over `MAX_DOUBLED_BARS`, 64). It is one step for `undoNote` to take back (`{ result: 'undoubled', bars }`) and for `bringBack` to do again. On an Undo button call `undoDouble()` first, as with `undoSnap()`. `doubleLoopNow` from `@gfargo/tsoundkit/loop-text` does it and says what came of it.

Three things an app can turn on, each off by default, so an app that doesn't ask for them works as before:

- **Time signatures.** `beatsPerBar` in the settings gives a new loop that many beats to a bar (`MIN_BEATS_PER_BAR` 2 to `MAX_BEATS_PER_BAR` 7; 6/8 is 6 beats at twice the tempo): the click's accent, the bars the first take closes on, `bars`, `beatAt` and `barTicks` all follow it. A kept loop opens with its own, and `clear` goes back to the start's.
- **A sound on each note.** `Looper<Sound>` keeps whatever the app calls a sound on each note: `noteStart(midi, velocity, heard, sound)` records it, and the engine gets it back as `sound` in `scheduleNote` and the second argument of `silenceLoopNote`. A note without one plays on whatever the keys play. tPiano keeps its sounds and sample sets this way, so changing the sound never changes the notes already in the loop.
- **Ringing notes.** `letRing(held)` says a recorded note's key is up but it still rings, as an estimated release does for a piano note: closing the loop or ending an overdub leaves it recording until `noteEnd`, when it has died away, so the loop plays it as long as it was heard. Stopping ends it.

`barWait()` says, in time with other apps, how long until the loop starts on the grid's next bar (`{ startsAt, now, tempo }`), for `barWait` and `BarWaitText` from `@gfargo/tsoundkit/sync` to count down. It is undefined once the loop has started, without a grid, and while counting in.

```ts
type Voice = 'saw' | 'square'
const looper = new Looper<Voice>(engine, { beatsPerBar: 3 })
const held = looper.noteStart(60, 96, looper.heard, 'saw')
looper.letRing(held) // the key is up, the note rings on
```

#### Several loops, and capture

```ts
const looper = new Looper(engine, { loops: 4 })
looper.pickLoop(1) // 'next-bar' while a loop plays, otherwise 'now'
looper.nextLoop // 1 until that bar, then undefined
looper.copyLoop() // to the place beside it, which plays on: 2
looper.copyLoop({ to: 3 }) // or into this one, if it's empty
looper.isEmptyLoop(3) // true

looper.capture() // { result: 'layer', notes: 9 }
```

- Each loop has its own layers, length and undo history. The tempo, the snap grid and the click are the same for all.
- A loop picked while another plays starts on the next bar, from its top. Picking an empty one stops there.
- `copyLoop` never writes over a loop with notes: without `to`, those after it move along to make room. The copy carries on right where the loop was, so it can be changed while the first stays as it is. It gives `undefined` with nothing to copy or no empty loop left.
- `keepLoop` saves every loop in the one file. An older version of the app opens the last one played.
- `looper.openBeside(kept)` opens the kept loops but starts on an empty one, for starting fresh without losing them. It gives `false`, and opens nothing, when none is empty.
- `capture` makes what was just played part of the loop, though nothing was recording. Over a playing loop, the last pass's worth becomes a layer. With no loop, the notes since the last long silence become one, on the shared grid's bars, or without a grid at the tempo they seem to have been played at.
- For `capture`, pass every note to `noteStart` and `noteEnd`, recording or not: `noteStart` always returns a handle.

Notes are recorded where the player heard them (`engine.heardFrame()`), so playing along to the loop never lands late by the output's delay. `LoopSync` keeps a looper on the shared beat grid from `@gfargo/tsoundkit/sync`: it starts on the grid's bars, stays on them, and shares its tempo with the other apps. Give it the app's `SyncFollower` (made first, on the same link, with a `setTempo` that calls `looper.followTempo`) and the follower is the one tempo follower: it holds the looper to the app's `range` and says what changed, and `LoopSync` only lines the bars up. Without one, `LoopSync` follows the grid's tempo itself, held to `range` (`MIN_TEMPO` to `MAX_TEMPO` by default), so the looper never plays at 300 BPM when it goes up to 240. While the grid's tempo is out of range, the looper is held at the nearest end of it, playing slower or faster than the others, until the tempo comes back. `looper` is typed by what `LoopSync` uses (`SyncedLooper`: `grid`, `onTempo`, `tempo`, `followTempo`), so an app's own looper works as well as tSoundKit's `Looper`.

```ts
const follower = new SyncFollower(link, {
  self: 'tsynth',
  name: 'tSynth',
  appTempo: () => looper.tempo,
  setTempo: (tempo) => looper.followTempo(tempo),
  range: { min: MIN_TEMPO, max: MAX_TEMPO },
  say,
})
const loopSync = new LoopSync({ link, clock, looper, follower })
```

`@gfargo/tsoundkit/note-edit` edits the loop's notes, one, several or all at once:

```ts
import {
  NOTE_EDIT_HINTS,
  NOTE_EDIT_KEY,
  NoteEditor,
} from '@gfargo/tsoundkit/note-edit'

const editor = new NoteEditor(looper, {
  lowest: 21,
  highest: 108,
  label: noteName,
  hear: (note) => preview(note), // only while the loop is stopped
})
if (press.char === NOTE_EDIT_KEY) say(editor.toggle())
const result = editor.press(press) // 'other' for a key it has no use for
if (result !== 'other' && result.say) say(result.say)
```

Give it each key before the app's own while `editor.active`, show one of `NOTE_EDIT_HINTS` as the footer, and pass the drawn notes through `editor.markPicked(notes)` on their way to the [piano roll](#the-piano-roll), so the ones being edited stand out. In a loop too long to tell 1/16 notes apart, the roll then shows the bars around them.

← and → pick a note, Shift with them picks more and Tab picks all. What follows is done to every picked note: ↑ and ↓ change the pitch, `,` and `.` move it, `[` and `]` change the length, `{` and `}` the loudness, `I` copies to just after, and Delete removes. Transposing stops for all of them when one reaches the end of the keys, so a chord keeps its shape.

Changes go through `looper.changeNotes`, `looper.removeNotes` and `looper.copyNotes`, which one `undoNote` takes back whole, and `bringBack` does again, with the results `unedited`, `unremoved`, `edited` and `removed`. `notes` says how many there were when it was more than one. An app that keeps its notes some other way can give the editor an `EditableLoop` in place of a `Looper`. Each note has to stay the same object for as long as it is in the loop. tBass does this over a step pattern, where a length is a run of slides, and tBand over chords, each of which is one note to the editor: its `name` option names all the notes of one.

`@gfargo/tsoundkit/loop-file` keeps the loop between sessions. `keepLoop` saves it a moment after each change and on quit, `readLoop` and `describeLoop` offer it again at the next start, and `lockLoop` makes sure only one copy of an app writes it.

When the kept loop can't be used, `readLoop` gives a `problem` that names the file and the reason, and a `short` without the path that fits a narrow line, as `loadSavedFile` does: `messages.problem(read.problem, { short: read.short, id: 'loop' })`.

A `LoopFormat`, passed to `readLoop`, `parseLoop`, `serializeLoop` and `keepLoop`, says what an app keeps beyond the notes. Without one the file is as it always was: version 1, in 4/4, notes of MIDI 0 to 127. `meter` keeps the beats to a bar in every file (version 3) and reads an older file as 4/4; `sound` says how a note's sound is written beside it and read back (version 2 when notes keep one), throwing for a sound the app can't play; `midi` narrows the notes a loop can have; `app` names the app in "it was saved by a newer tPiano"; and `brokenCopies` copies a file that isn't a loop aside as `loop.broken-DATE.json`, as the other saved files are, rather than to `loop.json.bak`. The version written is the oldest that holds the loop, and an app reads only the versions its format can hold, so a file with sounds is never opened without them and saved back. These are tPiano's loop files, which open and are kept again byte for byte:

```ts
const TPIANO_LOOPS: LoopFormat<NoteSound> = {
  app: 'tPiano',
  meter: true,
  midi: { lowest: 21, highest: 108 },
  brokenCopies: true,
  sound: { write: soundFields, read: readSound },
}
const { loop, text, broken } = readLoop(loopFile, TPIANO_LOOPS)
keepLoop({ looper, file: loopFile, saved: text, broken, format: TPIANO_LOOPS })
```

`barsText` and `barCount` give a kept loop's length ("2 bars of 3/4"), and `describeLoop` uses it.

## Playing the apps together

`joinSync` links an app to the others running for the same user on the same machine. The first to join leads: it keeps the beat grid (a tempo, a bar length and the time a bar started) and hands it to each app that joins. A tempo change in any app reaches all of them, keeping the beat where it is, and when the leader quits another app takes over with the same grid. Grid times are on each app's own clock, which the link measures against the leader's, so apps in separate processes line up to about a millisecond.

```ts
import {
  dueForLink,
  joinSync,
  nextBarAt,
  syncText,
} from '@gfargo/tsoundkit/sync'

const link = await joinSync({ app: 'tdrums', tempo: 100 })

// Start on the next bar, leaving time to get ready: the first beat is
// scheduled so that it is heard on the bar.
const bar = nextBarAt(link.grid, link.now, 0.1 + stream.latency)
transport.start(dueForLink(link, stream, bar))

link.onChange(({ grid, reason, app }) => {
  // reason: 'tempo' (app says which app changed it), 'apps' or 'leader'
})
link.setTempo(120) // every app follows
link.apps // ['tdrums', 'tpiano']
syncText(link, { self: 'tdrums' }) // 'sync: leading (tpiano)'
link.close()
```

Grid times are when a beat is heard, so a sound for a grid line has to be scheduled early by the output's delay. `heardOnLink(link, stream, time)` gives when a sound scheduled for `time` on the stream's clock is heard, on the link's clock, and `dueForLink(link, stream, time)` goes the other way; `heardShift(link, stream)` is the difference. They read the stream's `now()` and `heardDelay` each time, as the stream's clock moves to follow its player.

`syncText(link, { self, inTime, room })` words what the link is doing the same way in every app, lowercase like the header's other parts ("sound: off"). `self` is the app's own name on the link, so it is never listed among the others. With `room` it gives the longest wording that fits, and never less than the shortest:

| State                                         | Longest                          | Shorter                               | Shortest     |
| --------------------------------------------- | -------------------------------- | ------------------------------------- | ------------ |
| Leading, others linked                        | sync: leading (tpiano, tband)    | sync: leading (2 apps), sync: leading | sync: lead   |
| Leading alone                                 | sync: leading, no other apps yet | sync: leading                         | sync: lead   |
| Following                                     | sync: following tdrums           | sync: following                       | sync: follow |
| Out of time (`inTime: false`)                 | sync: out of time                |                                       | sync: drift  |
| `'joining'`, while `joinSync` hasn't answered | sync: joining                    |                                       |              |
| `'off'`, when it couldn't link                | sync: off                        |                                       |              |

`syncWords` lists them all, longest first, and `syncPart` gives them as a header part, with the shortest as its `short`, the ones in between as its `between` (so a narrow header shows "sync: following" before "sync: follow"), and out of time as a problem. `SyncFollower.part` is the same. `syncStatus` and `syncStatusChoices` keep the older capitalised wording ("Sync: leading (tpiano)") unchanged for apps and tests that match it; new code should use `syncText`.

### Following the others

`followSync` is the `--sync` wiring every app shares: it joins, then keeps the app in time with a `SyncFollower`. The follower takes the grid's tempo when another app changes it (only within the app's `range`), says who changed it ("tDrums set the tempo to 120 BPM", the tempo whole as the header shows it), who joined or left ("tPiano joined in time", "tPiano left") and when this app takes the lead ("The leader quit, so tBass leads now"), and raises a problem when the grid's tempo is out of range ("The others play at 300 BPM; tBass goes from 40 to 240, so it can't keep in time"), resolved once it comes back. Where play starts and how the bars line up stay with the app: `nextBar(lead)` is the grid's first bar at least `lead` seconds away, `nearestLine(time, beatsPerBar)` the nearest bar line (or beat, when the grid's bars are another length), and `realign` is called after each change.

```ts
import { followSync } from '@gfargo/tsoundkit/sync'

const { follower, notice } = await followSync({
  self: 'tbass',
  name: 'tBass',
  tempo: bank.tempo,
  beatsPerBar: 4,
  range: { min: 40, max: 240 },
  appTempo: () => machine.bank.tempo,
  setTempo: (tempo) => machine.setTempo(tempo, { remote: true }),
  realign: (_change, inTime) => inTime && machine.alignBars(),
  say: (message) => machine.say(message),
  problem: (message) => machine.problem(message, 'sync tempo'),
  resolve: () => machine.resolve('sync tempo'),
  changed: () => machine.changed(),
})
// notice: "Couldn't reach the other apps to sync, so tBass plays on its own"

machine.onTempo = (tempo) => follower?.tempoChanged(tempo) // the app's own change
machine.start(follower?.nextBar(output.latency + 0.05)) // on the grid's next bar
header.push(follower?.part({ drop: 2 })) // "sync: leading (tpiano)"
follower?.close() // on quit
```

The follower takes the grid's tempo and starts listening as it is made, so its callbacks can run before `followSync` has even returned. To wire the app up first, pass `autoStart: false` and call `follower.start()` once it is ready; `start` does nothing a second time or after `dispose`. Who joined or left and taking the lead are news that can wait: they go to `news` when it is given (`say` otherwise), so an app can hold them while another message shows rather than have them replace it. Tempo changes and problems still go to `say` and `problem` at once.

The simplest wiring is to give the follower the app's `MessageBoard` as `messages`: then `say` is a notice, `news` a notice that waits its turn (`notice(message, { wait: true })`, see above), and being out of time a problem with the id `sync`, resolved when the tempo comes back. A `say` or `news` given as well wins for that one, and so do `problem` and `resolve`, which go together.

```ts
const { follower } = await followSync({ ...sync, messages }) // no say, news, problem or resolve needed
```

`SyncPort` is the part of a link that following needs (`grid`, `role`, `apps`, `now`, `setTempo`, `onChange`, `close`, and `jam` where it has one): `SyncFollower`, `followSync` and `LoopSync` all take one, and the looper's `BeatLink` is the same with `now` optional, so a `SyncPort` is a `BeatLink` too. Import it, from `@gfargo/tsoundkit/sync` or `@gfargo/tsoundkit/looper`, rather than write an app's own, and one fake link serves every test.

`appsNews(before, after, self)` and `syncMessages` give the same lines to an app that wires the link itself. `syncMessages.unreachable` takes the app's name, or `{ subject, plural }` for something that isn't an app: `{ subject: 'the demo band' }` gives "…so the demo band plays on its own".

### Waiting for the bar

An app that joins others starts on the grid's next bar, which can be a whole bar away (4 s at 60 BPM in 4/4). Show that it is waiting, so pressing play doesn't look like it did nothing. `BarWaitText` wraps the app's playing label: until the first downbeat it shows "starts on the next bar, in 3 beats" in yellow, counting down the beats, then the label:

```tsx
import { BarWaitText } from '@gfargo/tsoundkit/ink'

;<BarWaitText startsAt={bar} now={link.now} tempo={link.grid.tempo} room={20}>
  <Text color="green">▶ playing</Text>
</BarWaitText>
```

`startsAt` is when play starts (the `nextBarAt` the app started on) and `now` the time now, on the same clock; leave `startsAt` undefined when play isn't waiting. With `room` the wording shortens to fit, always keeping the count: "starts in 3 beats", "in 3 beats", "in 3". `barWait` gives the same text for an app that draws it itself (nothing once play has started), `barWaitChoices` lists every wording, and `beatsUntil(startsAt, now, tempo)` counts the beats left, rounded up. The countdown changes once a beat, so the screen has to draw at least that often while it waits.

The link lives on a socket in the user's runtime folder (`XDG_RUNTIME_DIR`) when there is one, else in the temp folder named for the user (a named pipe on Windows). It is readable only by that user and doesn't keep the process running, and an app won't connect to or remove anything at that address that isn't a socket the same user owns. If the leader is there but doesn't answer (stopped with Ctrl+Z, say), an app plays alone on its own grid rather than taking the leader's place, tries again every few seconds, and joins the group once the leader answers.

## The metronome click

`clickSounds` renders the click every app plays, a high one for the first beat of a bar and a low one for the rest, at any sample rate. `beatsBetween` gives the beats in a block of loop ticks, and `clicksBetween` the clicks in a block of seconds, with count-in bars before the start. Blocks laid end to end click each beat once. `countInLength(bars, tempo, beatsPerBar)` is how long a count-in lasts in seconds, for starting playback that long before the bar it should land on. No app uses `clicksBetween` (they schedule their clicks by ticks or steps with `beatsBetween`), so it is marked deprecated and may go in a later release.

```ts
import {
  beatsBetween,
  clicksBetween,
  clickSounds,
} from '@gfargo/tsoundkit/click'

const clicks = clickSounds(44_100)

// A looper scheduling ticks [fromTick, toTick):
for (const { beat, accent } of beatsBetween(fromTick, toTick, {
  ticksPerBeat: 96,
})) {
  mixer.play(accent ? clicks.high : clicks.low, frameAt(beat * 96), {
    gain: 0.5,
  })
}

// Or by the clock: a bar of count-in before `start`, then the take.
for (const click of clicksBetween(from, to, {
  start,
  tempo: 120,
  countIn: 1,
})) {
  output.play(click.accent ? 'click-high' : 'click-low', click.time)
  // click.countingIn is 4, 3, 2, 1 through the count-in, then undefined.
}
```

Pass `{ level, accentLevel }` to `clickSounds` or `clickSound` to set how loud the clicks are, from 0 (silent) to 1 (full, the default). `accentLevel` is the first beat of a bar and follows `level` unless given. For an app that keeps it in its settings file, `CLICK_SETTINGS` names the setting, `clickVolume`, and `clickVolumeReason` checks it is from 0 to 1:

```ts
const { values } = loadSettings(
  file,
  { ...SHARED_SETTINGS, ...CLICK_SETTINGS },
  { checks: { ...SHARED_SETTING_CHECKS, clickVolume: clickVolumeReason } }
)
const clicks = clickSounds(44_100, { level: values.clickVolume ?? 1 })
```

## Saving as you go

`Autosaver` writes a file a moment after the work changes and once more on close. Each write goes to a temporary file in the same folder and is renamed over the old one, so a crash leaves the old file or the new one. Content that hasn't changed, or that `content` says isn't worth a file yet, isn't written, and a failed save goes to `onError` instead of throwing from the timer.

```ts
import { Autosaver } from '@gfargo/tsoundkit/autosave'

const saver = new Autosaver({
  file: () => songPath(song),
  content: () => (hasNotes(song) ? serializeSong(song) : undefined),
  delay: 1000,
  onError(error) {
    showMessage(`Couldn't save: ${error.message}`)
  },
})
band.watch(() => saver.change())
// On quit, and on SIGHUP and SIGTERM:
saver.close()
```

When the app opens a file, `saver.markSaved(content)` makes it the baseline, so opening a song and changing nothing doesn't write it again. It drops a save that was waiting for the work it replaces, so call `saver.flush()` first to keep that work:

```ts
saver.flush()
song = loadSong(file)
saver.markSaved(serializeSong(song))
```

Saves from the timer are written in the background: everything but the final rename, a quick change to the folder kept on the main thread so a save from `flush()` or `close()` can't be overwritten by an older one. `await saver.save()` saves at once the same way, for a save key that shouldn't hold up the sound, and resolves with the file written. `flush()` and `close()` finish before they return, for quitting.

`writeFileAtomic(file, data)` is the one-step write on its own, and `await writeFileAtomicAsync(file, data)` the same in the background, rename and all, keeping links and the file's permissions as it does. Let one finish before starting another to the same file.

## Saved files and exports

### Opening the file an app saves as it goes

`loadSavedFile` reads the work an app keeps between runs, such as tBass's patterns or tSynth's patches, and never loses a file it can't use. A file that is there but can't be read (no permission, a folder in its place, a disk error), or one from a newer version (`newer`), is left alone and `keep` is set, so the app starts fresh and doesn't save over it. A file `parse` turns down is copied aside first, as `bank.broken-20261218-093005.json` in local time, with `-2` and so on rather than replacing an earlier copy; if the copy fails, `keep` is set instead. A byte order mark is taken off first.

`problem` leads with what happened and what became of the file, in a few words, then gives the file's full path and the reason, so a line cut at 80 columns still says what matters; `short` is those few words alone, for a `MessageBoard` problem's `short`. A file from a newer version gets the same wording in every app, from `newerFileText(file, { what, app, other })`: "A newer tDrums saved the patterns; update tDrums to open the file, or use --bank to open another file. tDrums started fresh and won't save over …/bank.json." (`other` names the flag, and is passed to `loadSavedFile` too). An app that stops on such a file, as a command does, passes `stops: true` and says it the same way, ending "tDrums stopped and left …/bank.json as it is." instead; the short form is the same.

```ts
import {
  Autosaver,
  loadSavedFile,
  saveProblems,
} from '@gfargo/tsoundkit/autosave'

const loaded = loadSavedFile(bankFile, {
  parse: parseBank, // throws with the reason
  fresh: createBank,
  serialize: serializeBank,
  what: 'patterns',
  app: 'tBass',
})
// loaded.problem: "Couldn't read the patterns; the old file is kept aside as
// bank.broken-20261218-093005.json, and tBass started fresh. /…/bank.json: …"
// loaded.short: "Couldn't read the patterns; the old file is kept aside"
if (loaded.problem !== undefined) {
  machine.messages.problem(loaded.problem, {
    short: loaded.short,
    id: 'patterns',
  })
}
const saver = new Autosaver({
  file: bankFile,
  content: () => (loaded.keep ? undefined : serializeBank(latest)),
  saved: loaded.saved,
  ...saveProblems(() => machine.messages, {
    text: (error) => `Couldn't save patterns to ${bankFile}: ${error.message}`,
  }),
})
```

`keepAside(file)` is the copy on its own, for a file the app reads some other way.

### When a save fails

`saveProblems(board, {text, short, id})` gives an `Autosaver` its `onError` and `onSave`: a failed save shows as a problem with the id `save` until a save works, then it is resolved. The saver keeps trying on each change, so a disk that comes back is saved to again. The board can be a function, for one made after the saver; `onSave` and `onError` passed to it are told as well, such as to take "not saved" off a header.

### Exports

`@gfargo/tsoundkit/export-file` names and places the WAV and MIDI files an export writes; each app keeps its own names and makes its own bytes. The export key:

```ts
import fs from 'node:fs'
import { newExport, savedText } from '@gfargo/tsoundkit/export-file'
import { exportWav, nothingSavedText } from '@gfargo/tsoundkit/wav-export'

const target = await newExport({
  folder: settings.exportFolder, // else the folder the app started in
  name: `tbass-pattern-${bank.current + 1}`,
})
const wav = target.file('.wav')
try {
  // replace: false, so a file made since the name was picked is never written over
  await exportWav(wav, renderPattern(bank), {
    sampleRate: 44_100,
    replace: false,
  })
} catch (error) {
  return say(nothingSavedText(error, { file: wav })) // "… is there already; nothing was saved"
}

await fs.promises.writeFile(target.file('.mid'), mid, { flag: 'wx' })
say(savedText(target)) // Saved tbass-pattern-1-20261218-093005.wav and .mid in ~/Music/exports
```

`newExport` makes the folder and picks a name no file has for any of the extensions (`.wav` and `.mid` by default): the name, `fileStamp()` in local time (`stamp: false` for none), and `-2` and so on for a second export in the same second. `savedText` names the folder rather than the whole path, shortened in the middle to fit the window. `freeBase(folder, base, extensions)` is the name rule on its own, and `newExportSync` the same on the main thread.

An `export` command works the same in every app with `exportTarget`. A file named on the command line starts from the folder it was run in, and one that's there already is refused without `--force`. With no file named, the export goes in the export folder, made if it's missing, under a stamped name that is never refused, since it wasn't the user's:

```ts
import { exportTarget, writeExportFile } from '@gfargo/tsoundkit/export-file'

const target = exportTarget({
  named: cli.input[1],
  force: cli.flags.force,
  folder: settings.exportFolder,
  name: 'tsynth-loop',
})
if ('problem' in target) {
  fail(target.problem) // "/work/take.wav already exists. Add --force to replace it."
}

writeExportFile(target, bytes)
```

## Snapping to the grid

`QUANTIZE_STEPS` is the grids every app offers, in the order a key cycles through them: `off`, `1/4`, `1/8`, `1/16` and `1/32`. `gridTicks` and `gridSeconds` give the distance between grid lines, and `snapTick` moves a tick to the nearest one, rounded to a whole tick, as tPiano and tBand did on their own. A `strength` below 1 moves it only part of the way, and with a `loop` length a note snapped onto the loop's end wraps round to its start. `snapLoopNotes` does it for every note of a recorded loop: it lists each note that would move with where it was and where it goes, and moves nothing, so the app can move them and keep the list to put them back.

```ts
import {
  nextQuantize,
  parseQuantize,
  placeInLoop,
  quantizeProblem,
  snapLoopNotes,
  snapNote,
  snapTick,
} from '@gfargo/tsoundkit/quantize'

const moves = snapLoopNotes(loopNotes, '1/16', 96, { loop: loopTicks })
// [{ note, from: 130, to: 144 }, ...]; an empty list when nothing moves

const problem = quantizeProblem(flags.quantize) // '--quantize must be off, 1/4, 1/8, 1/16 or 1/32'
let quantize = parseQuantize(flags.quantize) ?? 'off' // '16th' reads as '1/16'
quantize = nextQuantize(quantize) // the key that cycles it; -1 goes back

// A note played at `raw` ticks: snap it, then find its pass of the loop.
const { position: tick, pass } = placeInLoop(
  snapTick(raw, quantize, 96, { strength: 0.75 }),
  loopTicks
)

// Or a whole note: the start moves, the length stays, never below 1 tick.
const snapped = snapNote({ start: 130, length: 40 }, '1/8', 96, {
  loop: loopTicks,
})
```

`snapTime` does the same in seconds at a tempo, and `snapToGrid` in any unit. `placeInLoop` is the pass of the loop a tick falls in and where in that pass, as the loopers in tPiano and tBand work it out for each note. No app uses `snapNote` or `snapTime` (the apps snap ticks with `snapTick`), so those two are marked deprecated and may go in a later release. `QUANTIZE_SETTINGS` is the `quantize` entry for `loadSettings`, and `quantizeSettingProblem` words a bad value in the file the way the settings module does.

## The piano roll

`@gfargo/tsoundkit/piano-roll` draws a recorded loop on a time grid, as tPiano and tBand show it: a row per note (or drum pad), the bar numbers along the top, `│` at each bar, `┊` at each beat and `·` on the snap grid. A note of the newest layer starts with ● and holds with ━, an older one with • and ─, and a louder note starts with ◆ (♦ in an older layer). The notes the loop is playing show in inverse video, the names of held notes light up, and the playhead is ▼ over the bar numbers, red while recording.

The roll fits itself to the room it's given. It spreads whole bars over the width as finely as they go, lined up with the snap grid, and never draws past the width. In the height it gives every note from a semitone below the lowest to one above the highest when they fit, then only the notes the loop uses, then lets neighbouring notes share a row (`C4+`). `rollHeight` says how many rows that is, so the app can give it no more than it needs.

```tsx
import {
  PianoRoll,
  rollHeight,
  ROLL_LEGEND,
  type RollLook,
} from '@gfargo/tsoundkit/piano-roll'

// How this app's roll looks, set once.
const LOOK: RollLook = {
  labelWidth: 5, // "C#4+ "
  gridColor: 'gray',
  playheadLine: true, // ┃ down the rows as well
  noteColor: { newest: 'yellow', older: 'cyan' },
}

const PIANO = { lowest: 21, highest: 108 }

;<PianoRoll
  {...LOOK}
  notes={notes} // [{ row: 60, tick: 0, length: 96, accent: false, newest: true }]
  label={(row) => `${noteLabel(row.low)}${row.high > row.low ? '+' : ''}`}
  labelDim={(row) => row.low === row.high && isBlackKey(row.low)}
  span={PIANO} // leave it out for drum pads: a row each for the pads used
  loopTicks={loopTicks}
  position={running ? position : undefined}
  recording={recording}
  quantize={quantize}
  held={heldNotes}
  width={width}
  height={rollHeight(notes, height, 4, PIANO)}
  beatsPerBar={3}
  hint={['Press Enter to record a loop', 'Enter records']}
/>
```

A row stands for whatever number the app puts in `row`: a MIDI note, or a pad's place in the kit, and `label` names it. The look holds what differs between the apps. tPiano draws its grid gray, the playhead down the rows, and its layers yellow and cyan. tBand draws in the track's colour with older layers dimmed (`dimOlder`), keeps the playhead on the bar numbers so the rows redraw only as notes start and stop, lights a drum hit for a whole cell as the playhead passes (`lightShortNotes`), and cuts a hint that doesn't fit (`cutHint`) where tPiano leaves it out. Colours go through the theme and drop out under `NO_COLOR`. The marks, bold and inverse stay, so the roll reads the same without colour. A wide character in a name or a hint takes two columns and leaves the grid lined up.

`layoutRoll` gives the same roll as rows of cells (`{ char, color, bold, dim, inverse }`) for tests, `rowRuns` joins a row into runs of one style, `ROLL_GLYPHS` holds the marks, and `ROLL_LEGEND` is the line a help screen shows for them.

## Loading samples

```ts
import { loadOneShot, readWavInfo } from '@gfargo/tsoundkit/wav'

// Mono, at 44.1 kHz, with soft edges. Throws with a short reason:
// 'not found', 'not a file', 'too big', 'longer than 20 seconds', ...
const kick = loadOneShot('kick.wav', 44_100, { maxSeconds: 20 })

// Just the header: rate, channels, bits, frames and seconds.
const { seconds } = readWavInfo(head, fileSize)
```

`loadOneShot` reads the header first, so a long file, or one in an encoding it can't play (like ADPCM), is refused before its audio is read, and files over `maxBytes` (64 MiB by default) aren't read at all. `decodeWav` and `readWavInfo` refuse sample rates and channel counts outside `WAV_LIMITS` (1,000 to 768,000 Hz, 1 to 64 channels), and `resample` refuses a rate of 0 or below.

## Heavy work off the main thread

Decoding a long WAV file, loading a sample set or listening to a recording can hold the main thread for a tenth of a second or more. While it does, no audio block is mixed and no key is read, so the beat stutters. `@gfargo/tsoundkit/worker` runs that work on a `worker_threads` thread, and the main thread only awaits the result:

```ts
import { createAudioWorker } from '@gfargo/tsoundkit/worker'

const worker = createAudioWorker()
worker.warm() // start the thread now, not on the first key press

// `,` and `.` step through the sets: each pick cancels the one still loading.
const sets = worker.lane()
const loaded = await sets.run('loadSliceSet', { folder, sampleRate: 48_000 })
if (loaded.ok) {
  play(loaded.value.slices)
} else if (loaded.reason !== 'cancelled') {
  say(`Couldn't load it: ${loaded.error}`)
}
```

| Job               | Input                                  | Gives back                                           |
| ----------------- | -------------------------------------- | ---------------------------------------------------- |
| `decodeWav`       | `{ bytes }`                            | `decodeWav(bytes)`                                   |
| `readWav`         | `{ file }`                             | the file decoded, mixed to mono at its own rate      |
| `loadOneShot`     | `{ file, sampleRate, options? }`       | `loadOneShot(file, sampleRate, options)`             |
| `loadDrumSample`  | `{ file }`                             | `loadSample(file)` from `drums`, ready for a pad     |
| `loadDrumSamples` | `{ files }`                            | each file's `{ file, sound }` or `{ file, error }`   |
| `loadTake`        | `{ file, options? }`                   | `loadTake(file, options)`                            |
| `loadSliceSet`    | `{ folder, sampleRate, level? }`       | `loadSliceSet(folder, sampleRate)`, levelled, `gain` |
| `resample`        | `{ data, from, to }`                   | `resample(data, from, to)`                           |
| `detectPitch`     | `{ data, sampleRate, options? }`       | `detectPitch(data, sampleRate, options)`             |
| `detectPitches`   | `{ data: [take], sampleRate, ranges }` | `detectPitch` for each range of the take             |
| `detectOnsets`    | `{ data, options? }`                   | `detectOnsets(data, options)`                        |
| `saveSliceSet`    | `{ name, take, options? }`             | `saveSliceSet(name, take, options)`, and its `files` |

Each job gives the same result as the function of the same name. `loadSliceSet` with a `level` (`{ level, maxGain }`, as `setGain` takes) turns the slices up or down together, as tPiano levels a set, and fails with `it is silent` for a set with no sound.

`saveSliceSet` encodes and writes a set on the thread, byte for byte as `saveSliceSet` does, in a folder named the same way (`sliceSetName`, then `-2`, `-3`), and never over a folder that's there unless `replace` is set. Move the take rather than copying it. Its `options` also take a `gain` for the whole take and `sliceGains` for slices levelled one by one, so neither is worked out on the main thread first, and it gives back `files` (every path written) and `clipped`. The set is written to a hidden folder beside the others and put in place at the end, `slices.json` last, so it appears whole or not at all: a save that is cancelled, fails, or is stopped by Ctrl+C leaves no set behind, and the next save clears what a process that has gone left. To finish a save before quitting, await it before `runUntilExit`'s `shutDown` returns.

```ts
messages.notice('Saving…', { lasting: true })
const copy = new Float32Array(take.data) // the take is moved to the thread
const saved = await worker.run(
  'saveSliceSet',
  {
    name: 'drum loop',
    take: { ...take, data: copy },
    options: { kind: 'hits' },
  },
  { transfer: [copy.buffer] }
)
messages.notice(
  saved.ok ? `Saved ${saved.value.name}` : `Couldn't save: ${saved.error}`
)
```

- **Results, not crashes.** `run` never rejects. It resolves `{ ok: true, value }` or `{ ok: false, reason, error }`, where `reason` is `failed` (the job threw), `cancelled`, `crashed` (the thread died, as out of memory; the next job gets a new thread) or `closed`.
- **Cancelling.** Pass `{ signal }`, or run on a `lane()`, where each job cancels the one before it. A waiting job is dropped. A running job resolves as `cancelled` at once. Its thread is stopped after `cancelGraceMs` (50 ms) and replaced, unless the job sees its signal and stops first.
- **No copies of the audio.** Audio comes back moved, not copied. Input is copied unless you pass `{ transfer: [data.buffer] }`, which leaves `data` empty here. Posting a `subarray` sends the whole buffer under it, so send a slice of a long take through `ownBuffer(slice)`, or send the take once with `detectPitches` and `ranges`.
- **Quitting.** Idle threads don't keep the process alive. `runUntilExit` closes every pool after the app's `shutDown`, so Ctrl+C never waits on a job. `closeWorkerPools()` does the same by hand, and `worker.close()` closes one pool.
- **No threads.** Where threads can't start, as in a browser, the jobs run in this thread, one per timer tick, with the same results. `worker.mode` is `'inline'` then, or you can ask for it with `{ inline: true }`. `worker-pool` imports nothing from Node, so a browser bundle can use it with its own jobs. `worker` reads files, so it is for Node only.

An app's own heavy work, such as tBand's pitch tracking, goes in a job module of its own. The pool's threads import the module from the app's built `dist`, next to the code that uses it:

```ts
// src/convert/jobs.ts, built to dist/convert/jobs.js
import { defineJobs, jobModule } from '@gfargo/tsoundkit/worker-pool'
import { analyse } from './analyse.js'

export const jobs = defineJobs({
  analyse: ({ audio, rate, what }: AnalyseInput) => analyse(audio, rate, what),
})
export const convertJobs = jobModule(new URL('jobs.js', import.meta.url), jobs)

// Anywhere: the shared jobs and the app's own, on one thread.
const worker = createAudioWorker({ modules: [convertJobs] })
const analysis = await worker.run('analyse', { audio, rate, what: 'notes' })
```

The module must export its table as `jobs`. The thread entry is `dist/worker-thread.js` in the installed package, found from `worker-pool`'s own URL, so it works from the published package and from an app's `node_modules`. `size` sets how many threads run at once (default 1). `startThread` lets a test stand in for the thread.

## Drum kits

tDrums and tBand play the same drum machine. Every sound is synthesized from oscillators, noise and envelopes, so no recordings ship. A kit is a set of voice settings, one for each of the twelve pads:

```ts
import {
  findKit,
  KITS,
  kitSounds,
  loadSampleDirectory,
  PAD_LAYOUTS,
  PADS,
  setPadKeys,
  shapeSound,
  trackForKey,
} from '@gfargo/tsoundkit/drums'

// Circuit, Studio, Dusty, Boom, Brush, Clank, Chip and Hand.
const kit = findKit(bank.kit) ?? KITS[0]!

// Every pad's sound, mono at SYNTH_RATE (44.1 kHz), made once and kept.
const { sounds } = kitSounds(kit)
const kick = sounds.kick

// A pad's tune (semitones) and decay (how much of the tail to keep).
const tuned = shapeSound(sounds.snare, { tune: -2, decay: 0.6 })

// The user's own kick.wav, snare.wav, hat.wav...; the rest from the kit.
const { set, found, problems } = loadSampleDirectory('my-drums', kit)

// Play the pads from the same places on an AZERTY keyboard.
setPadKeys(PAD_LAYOUTS.azerty)
trackForKey('w') // the kick's track
```

Banks and songs save a kit by its name, and `KITS[0]` is the fallback, so the kits keep their names and their order, and new ones go at the end. The same kit and the same seed (`kitSounds` gives pad _n_ the seed _n_ + 1) make the same samples every time. `synthesize` renders one voice from its settings, for a sound that isn't in a kit, and `TunedSounds` keeps tuned copies and makes a long one a slice at a time, so the thread feeding the player never stalls.

## Recording and cutting up your own sounds

`startRecording` records from the microphone, or whatever input the system has picked, through the first recorder that runs: parecord, arecord, SoX's `rec` or FFmpeg on Linux, SoX or FFmpeg on macOS, and SoX on Windows. Each writes raw audio to its output, so nothing is saved until the app says so:

```ts
import { recorderInstallHint, startRecording } from '@gfargo/tsoundkit/record'

const { recording, problems } = await startRecording({
  appName: 'tSampler',
  sampleRate: 44_100,
  maxSeconds: 120,
  onLevel(peak, seconds) {
    drawMeter(peak, seconds)
  },
  onEnd(end) {
    // 'full' at maxSeconds, or 'failed' with the recorder's reason.
  },
})
if (recording === undefined) {
  console.error(problems.join('\n') || recorderInstallHint('tSampler'))
}

const take = await recording.stop() // mono Float32Array at 44.1 kHz
```

A recorder must keep running for `RECORD_SETTLE_MS` (400 ms) to count as started, since one with no input device quits at once; the audio it sent in that time is kept. `stop()` asks the recorder to write out what it still holds before it ends. For a recorder asked for by name (an `--input` option), `unavailableRecorder` says why it can't be used, and `parseRecorder` takes a custom command with `{rate}` and `{channels}`, such as `"arecord -D hw:1 -t raw -f S16_LE -r {rate} -c {channels}"`. `Pcm16Reader`, `peakLevel` and `decibels` are there to use alone too.

`@gfargo/tsoundkit/slices` turns a take into slices. Ranges and markers are in frames:

```ts
import {
  detectOnsets,
  evenMarkers,
  loadSliceSet,
  saveSliceSet,
  slicesOf,
  trimRange,
} from '@gfargo/tsoundkit/slices'

const trim = trimRange(take, { sampleRate: 44_100 }) // the silence at each end cut off
const markers = detectOnsets(take, { sampleRate: 44_100, range: trim }) // where each hit starts
// or evenMarkers(trim, 8, take) for eight equal slices
slicesOf(trim, markers) // [{start, end}, ...]

const { folder } = saveSliceSet('drum-loop', {
  data: take,
  sampleRate: 44_100,
  trim,
  markers,
})

// In any app, at its own rate:
const { slices, problems } = loadSliceSet(folder, 48_000)
pads.forEach((pad, index) => pad.load(slices[index]?.sound))
```

`detectOnsets` finds the frames where the level jumps, a millisecond before each and on a zero crossing, so each slice keeps its attack and starts without a click. `sensitivity` runs from 0 (only clear hits) to 1 (every small bump), and `minGap` keeps onsets apart. `addMarker`, `removeNearestMarker`, `nearestZeroCrossing`, `cutSlice` and `waveformPeaks` are the pieces an editor needs, and `loadTake` reads a long WAV file to cut up.

A saved set is a folder with the whole take as `take.wav`, so it can be cut again, each slice as `01.wav`, `02.wav` and so on, and `slices.json` listing them. Sets live in one folder all the apps share, `slicesDirectory()`: `$TSOUNDKIT_SLICES_DIR` where that is set to an absolute path, else `slices` in tSoundKit's config folder (`~/.config/tsoundkit/slices` on Linux). `listSliceSets()` lists them newest first. A second set of the same name goes in `name-2` unless `replace` is set, every file is written in one step, and `loadSliceSet` skips a missing or broken slice and names it in `problems`.

`saveSliceSetAsync` takes the same arguments and saves the same folder without holding up the sound: the files are written in the background and each slice is cut in a turn of its own, so the keys and the audio keep going during a long save. Show a lasting notice while it works:

```ts
messages.notice('Saving…', { lasting: true })
const saved = await saveSliceSetAsync('drum-loop', take, { kind: 'hits' })
messages.notice(`Saved ${saved.name}`)
```

A set's folder name is `safeName(name)`: letters and digits in any script, with their accents (`東京の夜`, `ночной-бас`, `café-loop`), lower case, spaces turned to `-`, at most 40 characters. It drops everything unsafe in a file name on macOS, Linux or Windows (`/ \ : * ? " < > |`, dots, control characters) and emoji, adds `_` to names Windows keeps for devices (`con_`), and gives `sample`, or the fallback passed as its second argument, when nothing is left. `sliceSetName(name, { directory, replace })` is the folder name `saveSliceSet` will use, `-2` and all, without saving, so the save prompt can show it.

### Hearing the notes

`NoteEar` from `@gfargo/tsoundkit/hear` tells which notes an instrument plays while it is recorded, and `hearNotes(take, sampleRate)` does so for a whole take:

```ts
import { guessScales, heardText, NoteEar } from '@gfargo/tsoundkit/hear'

const ear = new NoteEar(44_100)
await startRecording({
  appName: 'tSampler',
  onSamples(block) {
    for (const { note, cents } of ear.add(block)) {
      show(noteName(note), cents)
    }
  },
})

// Once it has stopped:
ear.finish()
heardText(ear.notes) // 'D E F G A C, likely D celtic, 12 cents sharp'
guessScales(ear.notes.map(({ note }) => note)) // [{ scale, fit, missing }, ...]
```

A note is known about 0.2 seconds after it starts. What still rings from before is left out, so it follows a handpan or a harp, and it hears up to six notes of a strum. Drums and noise give nothing. A note struck again softly while it still rings can be missed, and so can one an octave above another that rings. `learnScale(notes)` makes a scale of exactly the notes played, for an instrument whose every note was played once. `tuningOf` gives the middle of how far off the notes are, in cents.

### Hits and instruments

A set says how it is meant to be played. `kind: 'hits'`, the default, is for drums and one-shots, one slice to a pad. `kind: 'instrument'` is for a sound to play as notes, and each slice can carry the MIDI note it sounds at:

```ts
import { detectPitch, noteName } from '@gfargo/tsoundkit/instrument'

const sound = take.subarray(trim.start, trim.end)
const pitch = detectPitch(sound, 44_100) // {frequency, note, cents, clarity} or undefined
saveSliceSet('hum', {
  data: take,
  sampleRate: 44_100,
  trim,
  markers: [],
  kind: 'instrument',
  notes: [pitch?.note],
})
if (pitch) noteName(pitch.note) // such as 'A3'
```

`detectPitch` looks just after the attack and returns `undefined` for a drum hit, noise or silence. `listSliceSets()` and `loadSliceSet` give each set's `kind`, and each loaded slice its `note`.

`SampledInstrument` plays a loaded set from MIDI notes, at the app's own rate:

```ts
import { instrumentFromSet } from '@gfargo/tsoundkit/instrument'

const set = loadSliceSet(folder, 22_050)
const piano = instrumentFromSet(set, { sampleRate: 22_050, mode: 'pitched' })
voice.play(piano.soundFor(64)) // the slice pitched to E4, or undefined out of range
```

In `pitched` mode every slice with a note is a zone, and each key plays the nearest one moved up or down to its pitch, within `range` semitones (36). A set with no notes plays its first slice from `root` (60, middle C), and `slice` picks one slice to play alone. In `keys` mode slice 1 is on `firstNote` (48), slice 2 on the key above and so on. Pitched sounds are cut to `maxSeconds` (12) and the last `cacheSize` (64) are kept, so a key plays at once the second time. `pitchSound`, `parseNoteName`, `noteFrequency` and `frequencyNote` are there to use alone too.

### Held notes

A slice can mark a loop, so a held key keeps it ringing instead of stopping when the slice runs out. In `slices.json` a slice's `loopStart` and `loopEnd` are frames from the start of its own file; `saveSliceSet` takes them as `loops`, one range per slice, and `loadSliceSet` gives each slice its `loop` at the rate it was loaded at. A loop that doesn't fit its slice is left out, and slices without one play as before.

```ts
const held = piano.noteFor(64) // {sound, loopFrom?}, or undefined out of range
const voice = mixer.play(held.sound, { loopFrom: held.loopFrom })
// ...the key comes up:
voice.fadeOut(release)
```

`noteFor` gives the sound up to the loop's end, with the end blended into what comes just before the loop's start over `crossfade` seconds (0.03), and `loopFrom`, where the player goes round again until the key is let go. The player then fades the note with its own release. A slice with no loop, or one pitched so low its loop would end past `maxSeconds`, comes back as its whole sound with no `loopFrom`, so a player that can't repeat a sound can use `soundFor`, which is always the whole slice. `loopSound` makes one sound ready to repeat, for an editor that lets you hear a loop before saving it.

### Picking a set

Every app that plays sample sets opens the same picker on `` ` ``. `SetPicker` keeps its state, plays a short preview of each set you move to, and marks a set it can't play with why:

```ts
import { SetPicker } from '@gfargo/tsoundkit/sample-sets'
import { SetPicker as SetPickerView } from '@gfargo/tsoundkit/set-picker'

const picker = new SetPicker({
  sampleRate: 22_050,
  level: 0.5, // as loud as the app plays a loaded set
  modes: ['pitched', 'keys'],
  list: { first: 'instrument' },
  onChange: (state) => setState(state),
  preview: (sound) => voice.preview(sound), // undefined stops it
})
picker.open({ current: 'hum' })
const step = picker.key(press) // move, close, choose or none
if (step.kind === 'choose') load(step.set, step.mode)
```

```tsx
<SetPickerView state={state} title="Play a sample set" width={80} height={12} />
```

Every app's footer under the picker is the same: `setPickerFooter(modes)` gives "↑↓ hear a set Tab pitched/keys Enter load Esc close" (`SET_PICKER_FOOTER`) for the modes `['pitched', 'keys']`, leaves out Tab with fewer than two modes, and gives "Esc close" with `{ empty: true }`, when there are no sets. With none, the picker says where it looked, with the home folder as `~` (`noSetsText(directory)`; give it a `width` as well to cut a long folder in the middle, for a line that can't wrap).

A preview is the first slice, cut to 2 seconds with a fade, and turned up by the gain the whole set gets when it is loaded, so it sounds as loud as the set will. Give no `level` for an app that plays sets as they were recorded. The last 8 previews are kept, and one is read again when its set is cut again. `loadSetPreview` and `loadedSetPreview` give a preview on their own, and `setText` the line that says what a set is, such as "instrument, 3 slices, C3–C5".

## Playing a synth

`PolySynth` from `@gfargo/tsoundkit/synth` is a whole synthesizer: two oscillators with a sub and noise, a filter with its own envelope, an amp envelope and an LFO, on as many voices as you give it. Play it by MIDI note and mix its sound into your renderer:

```ts
import { PATCHES } from '@gfargo/tsoundkit/patches'
import { PolySynth } from '@gfargo/tsoundkit/synth'

const synth = new PolySynth(44_100, PATCHES[1], { voices: 8 })
synth.noteOn(60, 0.8)
synth.noteOn(64, 0.8)

// In your renderer: adds `count` frames into the two channels from `offset`.
synth.render(left, right, offset, count)

synth.noteOff(60)
```

Call `noteOn` and `noteOff` at the frame where the note falls and render the block in pieces around them, and notes land exactly in time. In `poly` mode each note takes a free voice, or else the quietest one ringing out, or else the oldest held. `mono` and `legato` play the newest key held and go back to the one before when it's let go, gliding between them if the patch says to; legato only starts its envelopes again from silence. `setSustain` is a sustain pedal, `releaseAll` lets every note ring out and `silence` stops them at once. `held` lists the keys down and `notes` everything still sounding.

Set `synth.patch` to a new patch at any time. The continuous settings ease to their new values over about 12 ms, so sweeping a knob while a chord rings never clicks. Changing between `poly` and `mono` or `legato` carries the keys held across, so none is left sounding: going to one voice, the newest held note plays on in it and the rest are let go; going to `poly`, the note playing stays and stops when its key comes up.

`synth.bend` is a pitch wheel, in semitones: set it at any time and the notes ease to it. A note started with `noteOn(note, velocity, { bends: false })` stays on pitch, so a loop isn't bent by someone playing over it.

The parts work on their own too, a sample at a time: `oscillator` (saw, square with pulse width, triangle and sine, the saw and square band-limited), `Envelope`, `LadderFilter` (four-pole, with resonance up to self-oscillation), `StateVariableFilter` (low-pass, high-pass, band-pass and notch), `Lfo` (including sample and hold) and `fastTanh` for saturation.

### Patches

A patch from `@gfargo/tsoundkit/patches` is plain JSON, so an app can save it as it is. `PATCH_PARAMS` describes every setting in panel order: its section, a short label, and for a number its range, its step and Shift step, and how to write it ("1.2 kHz", "40 ms", "+7"). With it, a panel never needs to know a patch's fields:

```ts
import { nudgePatch, paramText, PATCH_PARAMS } from '@gfargo/tsoundkit/patches'

for (const param of PATCH_PARAMS) {
  console.log(param.section, param.label, paramText(patch, param.key))
}

patch = nudgePatch(patch, 'cutoff', 1) // one step up
patch = nudgePatch(patch, 'wave1', -1) // the previous wave, wrapping round
```

`parsePatch` reads a saved patch, fills anything missing from `DEFAULT_PATCH`, clamps numbers into range and lists what was wrong. `PATCHES` holds ready-made sounds: pads, strings, brass, leads, a pluck, a bell, an organ, basses and a wobble.

### Arpeggios and chords

An `Arpeggiator` from `@gfargo/tsoundkit/arp` decides which notes play on each step, and your clock decides when, so it stays on the app's beat grid or the shared sync grid. Call `press` and `release` as keys go down and up, and `next` on each step:

```ts
import { Arpeggiator, arpRateBeats } from '@gfargo/tsoundkit/arp'

const arp = new Arpeggiator({
  mode: 'up-down',
  rate: '1/16',
  octaves: 2,
  gate: 0.5,
  hold: true,
})
arp.press(60)
arp.press(64)
const stepBeats = arpRateBeats(arp.settings.rate)
// On each step: play arp.next() for stepBeats × gate.
```

With hold on, the pattern keeps playing after the keys come up, and the next key pressed with none held starts a new one. A key added mid-run joins the pattern where it's playing rather than sending it back to the start.

`chordNotes(root, shape)` from `@gfargo/tsoundkit/chords` builds a chord from one key, from the shapes in `CHORD_SHAPES`, and `chordName(notes)` names what a set of notes makes, such as "C major", "Am7", "G7/B" or "perfect 5th".

### Chords that go together

`@gfargo/tsoundkit/harmony` answers what fits. `soundingChord(amounts, scale)` names the chord from how much of each note there was, so a passing note doesn't change it. `chordsIn(scale)` lists the chords made only of a scale's notes, and `nextChords(chord, scale)` puts them in order of how well they follow, each with a reason:

```ts
import { chordsIn, nextChords, voiceChord } from '@gfargo/tsoundkit/harmony'
import { parseScale } from '@gfargo/tsoundkit/scales'

const scale = parseScale('D celtic')!
const [home] = chordsIn(scale)
const [next] = nextChords(home!.plain, scale)
next!.why // 'a strong step, a fourth up'
voiceChord(next!.chord) // the MIDI notes to play for it
```

## Adding effects

`@gfargo/tsoundkit/fx` has eight effects with one shape: `reverb`, `delay`, `filter`, `drive`, `compressor`, `duck`, `eq` and `crush`. Each one processes interleaved stereo in place, so it fits straight into a renderer, and describes its own settings, so a panel can show and step any of them without knowing its insides:

```ts
import { createEffect, EFFECT_PARAMS, stepParam } from '@gfargo/tsoundkit/fx'

const delay = createEffect('delay', { sampleRate: 44_100, tempo: 120 })
delay.set('sync', '1/8.')
delay.set('feedback', 0.5)

// In your renderer, after the instrument has filled the block:
delay.process(block)

// A panel lists every setting and moves one a step at a time.
for (const param of delay.params) {
  console.log(param.label, delay.get(param.key))
}

const mix = EFFECT_PARAMS.delay.find((param) => param.key === 'mix')!
delay.set('mix', stepParam(mix, delay.get('mix'), 1))
```

Settings changed while the sound plays ease to their new values over about 10 ms, so turning a knob never crackles. Synced settings (a delay's note length, a filter's LFO, a duck's pump) follow `setTempo`, and `setBeat` lines their movement up with the bar. `tail()` says how long an effect will still ring once its input goes quiet, so a renderer can stop processing a silent reverb, and `reset()` silences everything an effect holds, for a stop or the panic key.

A compressor or duck can listen to a sidechain instead of its own input: pass the kick's block as the third argument to `process`. A duck can also be started by hand with `trigger()`, for an app that knows when its kick plays.

### Chains and looks

A `Chain` runs effects in order, with any of them bypassed, and saves as plain JSON with only the settings that differ from the defaults. `parseChain` reads one back, leaves out unknown effects and settings, clamps numbers into range and lists what was wrong. A number saved as `null`, which is how JSON writes `NaN`, goes back to its default:

```ts
import { Chain, LOOKS, parseChain } from '@gfargo/tsoundkit/fx'

const chain = new Chain({ sampleRate: 44_100 })
chain.add('filter').effect.set('cutoff', 800)
chain.add('reverb')
const saved = JSON.stringify(chain)

const { chain: spec, problems } = parseChain(JSON.parse(saved))
const loaded = new Chain({ sampleRate: 44_100 }, spec)
```

`applyChain(audio, chain, { sampleRate })` runs a whole recording through a chain for an export, with the reverb or echo tail added at the end. `LOOKS` holds ready-made sounds for a jam (Dry, Room, Dub, Lo-fi, Wash, Radio and Stadium), each a reverb bus, an echo bus, a master chain and how much each part sends to the buses.

### Sending to tFx

[tFx](https://github.com/gfargo/tFx) plays one reverb, one echo and a master chain for every app that sends to it. `@gfargo/tsoundkit/fx-link` is the sending end. Wrap the renderer your app already passes to `openStream`, and tell it which frame is being heard once the stream is open:

```ts
import { FxSend } from '@gfargo/tsoundkit/fx-link'
import { openStream } from '@gfargo/tsoundkit/stream'

const send = new FxSend(engine, {
  app: 'mysynth',
  sampleRate: 44_100,
  channels: 2,
})
const { stream } = await openStream({
  appName: 'mySynth',
  renderer: send,
  sampleRate: 44_100,
  channels: 2,
})
send.heardFrame = () => stream!.heardFrame()

// On quit:
send.close()
```

Your app's own sound comes out of `render` untouched. While tFx is running, `FxSend` also sends it a copy of every block over a local socket, stamped with when it's heard on the machine's shared clock, so tFx plays its effects back in time with the dry sound. Mono is sent as stereo, and any rate other than 44,100 Hz is converted. While tFx isn't running, the copies are dropped and the sink tries to reach it every two seconds, so your app never waits on it.

`onState` hears from tFx when your app joins and whenever its strip changes (the name tFx shows it by, the look, and how far behind the dry sound the effects play), and gets `undefined` when tFx goes away. `FxSink`, `encodeAudio`, `FrameReader` and the rest of the protocol are exported too, for a hub of your own.

## Reading the command line

`@gfargo/tsoundkit/cli` reads an app's flags with meow and checks them in one order: the flags first, then whether there's a terminal. A mistake on the command line ends in one line and exit code 2, not a stack trace, and a mistyped flag in a script is named as such, not as a missing terminal.

```ts
// bin.ts, the whole file
#!/usr/bin/env node
import { runBin } from '@gfargo/tsoundkit/cli'

await runBin(async () => import('./cli.js'))
```

```ts
// cli.tsx
import { checkTerminal, readFlags } from '@gfargo/tsoundkit/cli'
import meow from 'meow'
import { FLAGS, LAUNCH } from './flags.js' // LAUNCH = { name, plainCommands, flags: FLAGS }

const cli = readFlags(
  () => meow(HELP, { importMeta: import.meta, flags: FLAGS }),
  LAUNCH
)
// ...the app's own checks of the values, then:
checkTerminal(LAUNCH)
// ...then open the sound, ask for the theme and render.
```

`readFlags` turns what meow 14 throws into one line: `-t 1 -t 2` prints `--tempo can be given only once`, and a value outside a flag's `choices` prints `--view must be one of: pads, steps`. Any other error is a bug and still throws. Given `LAUNCH`, it also refuses flags the app doesn't have, named as typed (`Unknown flag --tmepo. Did you mean --tempo? Run tbass --help`), so leave meow's `allowUnknownFlags` at its default. It also prints the help for `--help` anywhere on the line before `--`, where meow alone reads it only when it's the only word, and the help wins over every mistake on the line: `tbass --tmepo 1 --help` and `tbass -t 1 -t 2 --help` print the help. Where meow throws, `readFlags` calls `parse` again for `--help` alone, passing it `['--help']` and holding those words in `process.argv` for the call, so a `parse` that leaves `argv` to meow works as it is. `--version` works the same way.

Give `LAUNCH` a `help` function and the help text is built only when `--help` is asked for: `readFlags` calls it, and passes the text to `parse` as its second argument for meow (an empty one on a plain start). Building it late lets the help read the settings file first, so it lists the keys the user bound with the `keys` setting rather than the defaults; `boundKeysHelp` below does that. Nothing else runs before the help prints, so `--help` stays quick and opens no sound or terminal.

```ts
const cli = readFlags(
  (_argv, help = '') => meow(help, { importMeta: import.meta, flags: FLAGS }),
  {
    ...LAUNCH,
    help: boundKeysHelp(KEYS, { file, own: APP_KEYS, app: 'tBass' }, helpText),
  }
)
```

`checkTerminal(LAUNCH)` prints `tbass needs an interactive terminal` and exits with 1 when the words open the full-screen app without a terminal on stdin and stdout. Call it after the app's own flag checks and before anything that draws, plays or asks the terminal a question. `runBin` sets `NODE_ENV` to `production` before the app loads React. Given `LAUNCH` as a second argument, it checks the terminal before loading, the old order.

The value checks word their problems the way the settings file does: `flagProblem('countIn', value, reason)` gives `--count-in` and the reason, `wholeNumberProblem('pattern', value, 1, 8)` gives `--pattern must be a whole number from 1 to 8`, and `wholeNumberReason(value, 0, 2, 'bars')` gives `must be a whole number of bars from 0 to 2`. `flagName('sliceMode')` is `--slice-mode`. `repeatedFlagProblem`, `parseProblem`, `unknownFlagsOf` and `unknownFlagProblem` are the pieces `readFlags` is made of.

### The `--help` text

`@gfargo/tsoundkit/help-text` words the paragraphs every app's `--help` shares, so they say the same thing in every app and keep up with tSoundKit. Each gives the title indented two spaces and the text under it by four, wrapped to 76 columns, with no blank line around it:

```ts
import {
  boundKeysHelp,
  keyReleaseHelpText,
  keysHelpText,
  settingsHelpText,
  soundHelpText,
  syncHelpText,
} from '@gfargo/tsoundkit/help-text'

// A function, so the keys are read after the keys setting moved them.
const helpText = (): string => `
  Usage
    $ tbass                    Play

${soundHelpText('tBass')}

${settingsHelpText({
  file: defaultSettingsPath(),
  flags: ['output', 'stream', 'latency', 'undo', 'count-in'],
  more: '"exportFolder" sets where exports with no file named go.',
  boundKeys: true,
})}

${syncHelpText('tBass')}

${keyReleaseHelpText('Holding notes', 'A note sounds for as long as you hold its key in')}
${keysHelpText(helpSections())}
`
```

- `soundHelpText(app, { verb, more, files, install })`: how the app streams its sound, naming the players from `streamPlayers` ("pacat or aplay on Linux, SoX (play) or ffplay anywhere"), and how to install SoX. `files: { each: 'hit', after: ', with looser timing' }` adds the file players from `filePlayers`, for an app that falls back to them.
- `settingsHelpText({ file, flags, example, more, theme, playerBuffer, keys, keysExample })`: which flags the settings file gives defaults for, the app's own settings, the shared `theme`, `playerBuffer` and `keys` settings (each can be left out), and that flags typed on the command line win. The `keys` sentence reads `"keys" changes which key does a shared action, e.g. {"keys": {"record": "Ctrl+R"}}. This help lists the default keys.`, or, with `boundKeys: true` for a help built with `boundKeysHelp`, `This help lists the keys as it sets them.` Give `keysExample: { action: 'loop', key: 'Ctrl+L' }` for an example that suits the app, when it doesn't record.
- `boundKeysHelp(map, { file, own, app }, text)`: the help with the user's keys, for `readFlags`' `help`. It returns a function that reads only the `keys` setting in the settings `file`, applies it to `map` with `applyKeysSetting` (pass the `own` and `app` the app passes there on start), and then returns `text(map)`. Write the help as a function, as in the example above, so the rows of `keysHelpText(helpSections())` and any `actionKeyLabel(map, action)` in the prose are read after the keys move. When the file can't be read, isn't JSON or its `keys` setting has the wrong shape, the help lists the default keys and ends with one line saying why: `! …/settings.json isn't valid JSON, so it was skipped. This help lists the default keys.` A binding the app turns down keeps its default key, and its problem ends the help the same way, as the app shows it on start. It never throws over the settings.
- `syncHelpText(app, { starts, more })`: start the apps with `--sync`, naming the app first and then every other app that syncs (`SYNC_APPS`).
- `keyReleaseHelpText(title, lead, more)`: `lead`, then the terminals that report key releases (`KEY_RELEASE_TERMINALS`), then that they are estimated elsewhere.
- `keysHelpText(sections, { keyWidth })`: a "Keys: play" paragraph for each group of the help screen's sections, after a blank line each. Keys as wide as the column (17 by default) go on a line of their own.
- `helpParagraph(title, text)` wraps any paragraph the same way, for the app's own. Wrap a path or anything else that mustn't break in `keepWhole`; `settingsHelpText` does that for its `file`, so "Application Support" stays on one line.
- `syncPartnersText(app)` is the other apps that sync, for the app's `--sync` flag: "tPiano, tDrums, tBand or tSynth" for tBass. `syncPartnersText(app, { self: true })` adds the app itself: "tPiano, tDrums, tBand, tSynth or a second tBass".

### Testing the command line

`runCli(binPath, words, options)` from `@gfargo/tsoundkit/testing` runs an app's built `bin.js` with Node, as a script would, and gives back `{ code, stdout, stderr }`. Each run gets a home folder of its own in the temp folder: `HOME`, the XDG folders and `TSOUNDKIT_CONFIG_DIR` point inside it, so the run never reads the user's settings, and the folder is removed afterwards. `XDG_RUNTIME_DIR` is a folder of its own too, so the run never links to a running app, made under a short base (`/tmp/tsk-…`) so a socket in it fits macOS's 103-byte limit, and removed afterwards whatever `home` is. `TSOUNDKIT_CONFIG_DIR` is set only when `env` gives neither it nor `XDG_CONFIG_HOME` (and one from your own environment is taken out), since it wins over `XDG_CONFIG_HOME`: a test that passes `XDG_CONFIG_HOME` gets the settings it put there. stdin and stdout aren't a terminal. `env` adds variables (`undefined` removes one), `home` gives a folder of your own that stays, `cwd` starts somewhere else (default the home folder), `input` goes to stdin and `timeout` stops a run that hangs (default 30 s; `code` is then undefined). It is for an app's tests, as a dev dependency: it imports no test runner and runs nothing on import.

```ts
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { runCli } from '@gfargo/tsoundkit/testing'

const bin = fileURLToPath(new URL('../bin.js', import.meta.url))

test('a flag typed twice exits 2 with one line', (t) => {
  const { code, stderr } = runCli(bin, ['-t', '1', '-t', '2'])
  t.is(code, 2)
  t.is(stderr.trim(), '--tempo can be given only once')
})
```

The settings the run reads are in `config/<app>/settings.json` under its home folder, so a `home` of your own can hold some, as for a `--help` that follows the `keys` setting:

```ts
test('--help lists a key bound with the keys setting', (t) => {
  const home = temporaryFolder('tbass-help-', t)
  fs.mkdirSync(path.join(home, 'config', 'tbass'), { recursive: true })
  fs.writeFileSync(
    path.join(home, 'config', 'tbass', 'settings.json'),
    '{"keys": {"record": "Ctrl+R"}}'
  )
  t.regex(runCli(bin, ['--help'], { home }).stdout, /^ {4}Ctrl\+R +record/mv)
})
```

### Test helpers

The rest of `@gfargo/tsoundkit/testing` is what the apps' tests kept writing for themselves. It is for a dev dependency, like `runCli`: no test runner is imported, nothing runs on import, and nothing loads Ink (it uses Ink's `Key` type only). The one helper that draws with Ink, `renderSized`, is in `@gfargo/tsoundkit/testing/ink`, with Ink as a peer.

- **Waiting.** `delay(ms)`, `nextTurn()` (one `setImmediate`), `eventually(check, { ms, every })` and `shows(frame, text, options)`. `eventually` counts time as the waits it asked for, not by the clock, since on a busy machine every timer comes late and a deadline on the clock runs out before the app has had its turn. It resolves to whether `check` came true (default 2 s, polled every 10 ms). `shows(lastFrame, 'Saved')` waits for a frame to include text or match a pattern.
- **Keys.** `inkKey(flags)` is Ink's `Key` with every flag off but those given. `keyPress(char, change)` and `namedKey(name, change)` are tSoundKit's `KeyPress`, with no event type unless given. `kittyKey(key, event, { shift, alt, ctrl })` is the bytes a kitty-protocol terminal sends for a press, repeat or release of a character or a named key (`Enter`, `Up`, `PageDown`…), for writing to an app's stdin: `stdin.write(kittyKey('a', 'release'))`.
- **A sync link.** `new FakeSyncLink({ role, grid, apps, self, now, offset, echo })` is a `SyncPort` that keeps what it is told. `tempos` lists every tempo the app set. As the leader, a tempo set here moves the grid and comes back as a change from `self`, as tSoundKit's link does (`echo: false` turns that off). `changeTempo(tempo, app)`, `announce(apps, role)` and `emit(change)` play the other apps. `now` is a number you can set, or a function such as `() => time.time`, plus `offset` (settable, for clocks that drift).
- **Time.** `new FakeTime(start)` gives a `clock` and `timers` (tSoundKit's `Clock` and `Timers`) that move only on `advance(seconds)`, which runs timers in time order. `stall(seconds)` jumps ahead as a suspended process would, and `count` says how many timers wait.
- **Sound.** `new RecordingSink(channels)` is a `Sink` that keeps every chunk (`chunks`, `closed`, `finished`) and reads the 16-bit samples back as `samples`, `left`, `right`, `mono`, `channel(index)` and `frames`. `sine(frequency, seconds, sampleRate, level)`, `peakOf(samples)` and `rms(samples, from, to)` make and measure test sounds.
- **Folders.** `temporaryFolder(prefix, t)` makes an empty folder in the temp folder. Pass a test's `t` and the folder is removed when the test ends.
- **The terminal.** `plain(text)` strips escape codes. `FakeScreen(columns, rows)` and `FakeKeys` stand in for Ink's stdout and stdin, a raw-mode terminal of a set size, for an app that calls Ink's `render` itself. `resize(stdout, columns, rows)` (rows optional) resizes ink-testing-library's screen, which has no size of its own.

`renderSized(element, columns, rows, { keyMs, settleMs })` from `@gfargo/tsoundkit/testing/ink` draws `element` with Ink in a terminal of that size. A frame never depends on the terminal the tests run in:

```tsx
import { renderSized } from '@gfargo/tsoundkit/testing/ink'
import { kittyKey, shows } from '@gfargo/tsoundkit/testing'

const app = renderSized(<App machine={machine} />, 60, 20)
await app.press('?') // each key 40 ms apart, then 80 ms for the frame
t.true(app.lines().length <= 20)
app.stdin.write(kittyKey('z', 'release'))
t.true(await shows(app.frame, 'Keys'))
app.resize(100, 30)
app.unmount()
```

It gives back `frame()` and `lines()` (plain text, with blank lines at the end left off), `lastFrame()` (with escape codes, as ink-testing-library has it), `stdin`, `stdout` (every frame is in `stdout.frames`), `press(...keys)`, `resize`, `rerender` and `unmount`.

## Starting without a terminal

`readFlags`, `checkTerminal` and `runBin` above are built on `launchProblem`. Use it directly when the app checks its terminal somewhere else:

```ts
import { launchProblem } from '@gfargo/tsoundkit/launch'
import { flags } from './flags.js' // the same object the app gives meow

const problem = launchProblem({
  name: 'tdrums',
  words: process.argv.slice(2),
  stdinIsTerminal: process.stdin.isTTY === true,
  stdoutIsTerminal: process.stdout.isTTY === true,
  plainCommands: ['export'],
  flags,
})
if (problem !== undefined) {
  console.error(problem)
  process.exit(1)
}
```

`launchProblem` finds the command the way meow does, so `tdrums --song export z.wav` runs in a script. Give it the app's meow `flags` and it works out which flags are yes/no ones (short flags, aliases and `--count-in` for `countIn` included); `booleanFlagsOf(flags)` returns that list. `--no-` forms, `--flag=value` and words after `--` never hide the command. `booleanFlags` still takes a list by hand.

## A window too small

When the window is smaller than the app can draw, `TooSmallScreen` from `@gfargo/tsoundkit/too-small` says what it needs, what it has and the keys that still act (`TOO_SMALL_KEYS`: Esc, Ctrl+Z and Ctrl+C), and `tooSmallAllows` keeps the keys behind it from acting on a screen the player can't see. Only Ctrl+C, Ctrl+Z and Esc get through, and key releases, so a note held when the window shrank still ends. Give both the app's shared key map, after the `keys` setting, and the silence key is the one the user bound, wherever it is: the screen names it and `tooSmallAllows` lets it through (`tooSmallKeys(map)` is the line on its own). Without a map, Esc silences, as before:

```tsx
import {
  isTooSmall,
  TooSmallScreen,
  tooSmallAllows,
} from '@gfargo/tsoundkit/too-small'

const MINIMUM = { columns: 60, rows: 20 }
const tooSmall = isTooSmall({ columns, rows }, MINIMUM)

useInput((input, key) => {
  for (const [each, eachKey] of splitKeys(input, key)) {
    if (!tooSmall || tooSmallAllows(each, eachKey, KEYS)) {
      handle(normalizeKey(each, eachKey))
    }
  }
})

if (tooSmall) {
  return (
    <TooSmallScreen
      app="tDrums"
      columns={columns}
      rows={rows}
      minimum={MINIMUM}
      keepsGoing={playing ? 'The beat keeps playing.' : undefined}
      keys={KEYS}
    />
  )
}
```

It draws:

```
tDrums needs a bigger window
It's 44×12; make it at least 60×20.
The beat keeps playing. Esc silences, Ctrl+Z suspends, Ctrl+C quits.
```

Leave out `keepsGoing` when nothing is playing. A size of 0, which Ink gives when it doesn't know the size, counts as big enough.

## Starting the screen

`@gfargo/tsoundkit/start` draws an app the way every app draws: `APP_RENDER_OPTIONS` puts it on the alternate screen, reads keys with the kitty keyboard protocol where the terminal has it, rewrites only the lines that changed, and leaves Ctrl+C to the app (`exitOnCtrlC: false`), which quits on its `quit` key and saves on the way out. When the window changes size, the screen is cleared and the whole frame is drawn again from the top. `startApp` switches the terminal to raw mode first (Ink asks the terminal about key releases as it starts, and raw mode keeps the answer off the screen), renders, and then runs `runUntilExit` (below).

```tsx
import { startApp } from '@gfargo/tsoundkit/start'
import { applyTheme } from '@gfargo/tsoundkit/theme'

await applyTheme(settings.theme) // before Ink takes the terminal
await startApp(<App machine={machine} />, () => {
  output.close()
  saver.close()
  return saver.problem === undefined
})
```

Any of Ink's render options go after `shutDown` and win over the shared ones: `{ maxFps: 20 }`, or `{ exitOnCtrlC: true }` for an app that leaves Ctrl+C to Ink. `renderApp(element, options)` does the first half and returns Ink's handle, for an app that needs it before it waits, or that sets up its `shutDown` after drawing: pass the handle to `runUntilExit` itself; `rawModeEarly()` is the raw-mode step alone, for a screen of its own before the app, such as a latency check.

## Quitting cleanly

`runUntilExit` from `@gfargo/tsoundkit/terminal` waits for the Ink app to end, however it ends, runs the app's `shutDown` once and exits with the status a shell expects:

```tsx
import { render } from 'ink'
import { runUntilExit } from '@gfargo/tsoundkit/terminal'

const app = render(<App />, {
  exitOnCtrlC: false,
  kittyKeyboard: KITTY_KEYBOARD,
})

await runUntilExit(app, async ({ signal, error }) => {
  band?.kill('SIGTERM')
  output.close()
  saver.close()
  if (signal !== 'SIGHUP') {
    printClosingWords() // the terminal is gone after a hang-up
  }

  return saver.problem === undefined // false exits 1
})
```

| How it ends                          | What happens                                                | Status             |
| ------------------------------------ | ----------------------------------------------------------- | ------------------ |
| The app exits                        | `shutDown({})`                                              | 0                  |
| SIGINT, SIGTERM, SIGHUP, SIGQUIT     | unmount (Ink restores the terminal), `shutDown({ signal })` | 130, 143, 129, 131 |
| The terminal is gone                 | as SIGHUP, with no error from drawing on it                 | 129                |
| The tree throws                      | `shutDown({ error })`, then the error is printed            | 1                  |
| `shutDown` returns `false` or throws |                                                             | 1                  |

The process then ends with `endProcess(status)`: it sets `process.exitCode` and lets the process end on its own once nothing is left running, rather than calling `process.exit()`. On Node 24, and Node 26 before 26.15.1, `process.exit()` can hang for good: it waits for V8's background threads, and a compile job on one of them can be waiting for a garbage collection the main thread never makes ([nodejs/node#64274](https://github.com/nodejs/node/issues/64274)). Worker threads and large transfers to the main thread make that likelier. Should something still hold the process open 2 seconds later (`FORCED_EXIT_MS`), `endProcess` calls `process.exit()` with the same status. So `shutDown` should close what the app opened, its output, players and timers, or each quit takes 2 seconds. Worker pools, sync's sockets, the send to tFx and autosave's timer don't hold the process open; nor do the timers of a held key or a question left open. Call `endProcess` yourself where an app ends on its own after its threads or players have run, such as after an export; a flag error before anything has started can still call `process.exit()`.

A second signal while an async `shutDown` runs exits at once, for a save that hangs. `signals` picks which signals to handle, `onError` replaces printing the error, and `EXIT_SIGNALS` maps each signal to its status. Ink's `useInput` can keep a process alive after a signal that nothing handles, with the terminal left raw on the alternate screen, so every app should end this way.

## Saying a newer version is out

`remindOfUpdate` from `updates` looks up the app's latest version on npm in the background, at most once a day. When there is a newer one it says so in the app, and once the app has quit it prints the command that updates it, where it can be copied:

```ts
import { remindOfUpdate } from '@gfargo/tsoundkit/updates'

void remindOfUpdate({
  app: 'tBass',
  from: import.meta.url,
  say: (text) => machine.say(text),
})
```

It says so once a day at most, never throws, and nothing waits for it. It does nothing offline, in CI, or for a copy that runs from `npx`, a project or its source. The command names the folder the app is in when the first `npm` on PATH belongs to another version of Node. The lookup is a plain request to npm for the package's version. `{"updates": false}` in `settings.json` in tSoundKit's own config folder turns it off for every app, and so does `TSOUNDKIT_UPDATES=off`, which `runCli` and the screenshot scenes set.

A launcher speaks for its apps with `hushReminders(names)`, and uses `latestVersions`, `installedPackage`, `isNewer` and `updateCommand` itself.

## Readme screenshots

`tsoundkit-shots` retakes an app's readme pictures: SVG terminal windows, and GIFs filmed frame by frame. The app keeps one scenes file, `scripts/scenes.mjs`, and a script that runs it:

```json
"scripts": {
  "screenshots": "tsoundkit-shots"
}
```

```js
// scripts/scenes.mjs
export const APP = 'tfx'

export const SCENES = [
  {
    name: 'tfx-rack', // media/tfx-rack.svg
    size: [80, 22], // columns, rows
    args: ['--demo', '--look', 'dub'],
    start: 2500, // ms to settle before the first key
    keys: ['Up', 'Right', ']', ']', 1500],
  },
  {
    name: 'tfx-demo.gif', // a name ending in .gif is filmed
    size: [80, 22],
    args: ['--demo'],
    keys: ['frame:900', 'Down', 'frame', '.', 'frame:1200'],
  },
  {
    name: 'tfx-looks',
    size: [100, 9],
    args: ['looks'],
    sound: false, // no --stream, for a command that must come alone
    trim: true, // cut the blank edges
    title: 'tfx looks', // the window's caption; the app's name by default
  },
]
```

`yarn build && yarn screenshots` takes them all; `yarn screenshots tfx-rack tfx-demo.gif` takes only those. The pictures go in `media` and the app runs from `dist/bin.js`; export `OUTPUT` or `BIN` to change them. A scene can also set `wait` (ms before the capture, default 300), `kitty` (send keys as the kitty keyboard protocol does, so `'+a'` holds a key and `'-a'` lets it go) and `files` (written in the scene's home folder first: `config/<app>/...` is the app's settings folder; strings and bytes as they are, anything else as JSON).

Keys are `'a'`, `'Enter'`, `'S-a'` (`S-` Shift, `C-` Ctrl, `M-` Alt), a number of ms to wait, and `'frame'` or `'frame:N'` for a GIF frame shown N ms. Named keys are Enter, Tab, Space, Backspace, Escape, Delete, Up, Down, Left, Right, PageUp and PageDown. A scenes file with a typo or an unknown field is refused before anything runs, with a line for each problem.

Each scene runs shut off from you and from the other scenes:

- Its own home, config, data, state and cache folders, and an environment with nothing of yours but `PATH` and the locale, so your settings, `TSOUNDKIT_*` folders and players can't leak in.
- Its own runtime and temp folder, so tFx's socket and the sync socket are the scene's: it never joins the tFx or the jam you have open. The folder is kept short (under `/tmp` when the temp folder is too long), since macOS allows a socket path 104 bytes.
- Its own tmux server for each run, on a socket in the run's folder, so two runs at once (in two apps, or two terminals) don't touch each other's sessions, and none of your tmux sessions are touched.
- Players that read the sound and drop it: the scene streams to one called `sox`, and `sox`, `play`, `ffplay`, `aplay`, `afplay` and the rest on its `PATH` are silent too. Nothing is ever heard.

When the scenes are done it waits for every app to quit (stopping one that won't) before removing the run's folder, and removes it again if an app saving as it quit brought it back.

It needs tmux, and for GIFs ffmpeg. ffmpeg draws the SVG frames when it has an SVG decoder; many builds, Homebrew's among them, don't, and then `rsvg-convert` (librsvg) draws them. If neither can, it says so before taking anything. The same parts are exported from `@gfargo/tsoundkit/shots` (`takeShots`, `loadScenes`, `scenesProblems`, `renderSvg` and the isolation helpers) for a script of your own.

## What stays in each app

All the apps stream their sound through `@gfargo/tsoundkit/stream`, but each keeps its own mixer. tPiano plays held notes, tDrums plays one-shot hits with choke groups, tBand renders synth tracks, tBass plays one bass voice through a resonant filter, and tSynth plays `PolySynth`, so their engines differ by design.

## Development

```sh
yarn install
yarn test
yarn lint
```

Releases are made with release-please. Merging its release PR stages the new version on npm, and it goes live once approved under Staged Packages on npmjs.com.

## License

MIT
