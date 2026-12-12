# tSoundKit

The pieces that [tPiano](https://github.com/gfargo/tPiano), [tDrums](https://github.com/gfargo/tDrums) and [tBand](https://github.com/gfargo/tBand) share. Each app used to carry its own copy of these files, and the copies drifted apart. A fix here now reaches all three.

```sh
npm install @gfargo/tsoundkit
```

Every part is its own entry point, so an app loads only what it imports. `ink` and `react` are optional peer dependencies, needed only for `@gfargo/tsoundkit/ink` and `@gfargo/tsoundkit/keys`.

| Import                          | What it does                                                                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@gfargo/tsoundkit/stream`      | Stream a renderer to a player in time with it, through a limiter, and move to another player when one stops, without a gap in the music         |
| `@gfargo/tsoundkit/players`     | The sound players to try on each platform (pacat, aplay, SoX, ffplay, afplay and others), their progress output, and `--player` command parsing |
| `@gfargo/tsoundkit/wav`         | Read and write WAV files, turn float audio into dithered 16-bit PCM for a player, and resample without aliasing                                 |
| `@gfargo/tsoundkit/dsp`         | A look-ahead limiter for the master bus, filters, seeded noise, normalize, drive, bit crush, fades and silence trimming                         |
| `@gfargo/tsoundkit/key-tracker` | Key down and key up from terminal key events, with real releases where the terminal sends them (kitty protocol) and estimates where it doesn't  |
| `@gfargo/tsoundkit/keys`        | One key event shape from Ink's input, the same with or without the kitty protocol                                                               |
| `@gfargo/tsoundkit/terminal`    | `NO_COLOR`, and Ctrl+Z that gives the terminal back instead of hanging when the shell has no job control                                        |
| `@gfargo/tsoundkit/ink`         | Ink's `Text` and `Box` without colors when `NO_COLOR` is set                                                                                    |
| `@gfargo/tsoundkit/launch`      | A one-line error, not a crash, when a full-screen app is started without a terminal                                                             |

## Streaming

Give `openStream` anything that renders interleaved float audio, and it plays through the first sound player that starts:

```ts
import { openStream, installHint } from '@gfargo/tsoundkit/stream'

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
  appName: 'tdrums',
  renderer,
  sampleRate: 44_100,
  onChange(player, message) {
    console.error(message)
  },
})
if (stream === undefined) {
  console.error(problems.join('\n'), installHint('tDrums'))
}
```

The stream keeps a few milliseconds rendered ahead of its clock, and the clock follows what the player reports it has played, so sounds never pile up in the pipe and drift late. `stream.playFrame()` is the frame a key pressed now should sound at, the same distance ahead wherever it falls between renders.

Every block goes through a look-ahead limiter and dithered 16-bit encoding on the way out. Closing the stream fades the last few milliseconds to silence and lets the player finish, so quitting doesn't click.

If the player quits or stops reading, sound moves to another one: the same player again first, then the others. A player opening a slow sound device gets 8 seconds before it counts as stuck. The renderer and the clock carry on through the switch, so a loop or a held note doesn't skip.

## Example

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

The mixers and the code that streams audio to the player are still separate. tPiano plays held notes, tDrums plays one-shot hits with choke groups, and tBand renders synth tracks, so their engines differ by design.

## Development

```sh
yarn install
yarn test
yarn lint
```

Releases are made with release-please. Merging its release PR stages the new version on npm, and it goes live once approved under Staged Packages on npmjs.com.

## License

MIT
