/**
Helpers for the apps' own tests, and tSoundKit's, for use as a dev
dependency. Nothing here runs on import, nothing imports a test runner, and
nothing loads Ink: `renderSized`, which draws with Ink, is in
`@gfargo/tsoundkit/testing/ink`.
*/
export { runCli, type CliRun, type RunCliOptions } from './testing/run-cli.js'
export {
  delay,
  eventually,
  nextTurn,
  shows,
  type EventuallyOptions,
} from './testing/wait.js'
export {
  inkKey,
  keyPress,
  kittyKey,
  namedKey,
  type KittyEvent,
  type KittyKeyOptions,
} from './testing/keys.js'
export { FakeSyncLink, type FakeSyncLinkOptions } from './testing/link.js'
export { FakeTime } from './testing/time.js'
export { RecordingSink, pcm16, peakOf, rms, sine } from './testing/sound.js'
export { temporaryFolder, type Teardown } from './testing/folders.js'
export { FakeKeys, FakeScreen, plain, resize } from './testing/terminal.js'
