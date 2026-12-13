# Changelog

## [0.8.0](https://github.com/gfargo/tSoundKit/compare/v0.7.0...v0.8.0) (2026-12-13)


### 🌟 New Features

* let HelpScreen name the keys that turn its pages ([d52529f](https://github.com/gfargo/tSoundKit/commit/d52529fccd130c589a02bec19c2e689074ddafcb))
* let HelpScreen name the keys that turn its pages ([cae5ff3](https://github.com/gfargo/tSoundKit/commit/cae5ff34ce6b2ac88ff420729a327157aefc6315))


### 🐞 Bug Fixes

* keep help pages from holding just a key or two in small windows ([b5afed3](https://github.com/gfargo/tSoundKit/commit/b5afed355be940928442847d2e9bc641aae5e767))
* refuse a one-shot in an unplayable encoding from its header ([15f23e6](https://github.com/gfargo/tSoundKit/commit/15f23e6be9cc1f45d78608db16828fe64ab60685))
* refuse a one-shot in an unplayable encoding from its header ([84a39d4](https://github.com/gfargo/tSoundKit/commit/84a39d4432769261647594141a06cef2e86f9800))

## [0.7.0](https://github.com/gfargo/tSoundKit/compare/v0.6.0...v0.7.0) (2026-12-13)


### 🌟 New Features

* add a help screen that fits small terminals ([0faf22e](https://github.com/gfargo/tSoundKit/commit/0faf22e9503b6c1555c30a83e36fc5503b96e453))


### 🐞 Bug Fixes

* copy a trimmed sound so it doesn't keep the whole buffer ([9f28fb9](https://github.com/gfargo/tSoundKit/commit/9f28fb94b69aed1f59ad80cb573d05c5f673f7d1))
* find players on a Windows PATH when the command has an extension ([74e8316](https://github.com/gfargo/tSoundKit/commit/74e83164849025e1bf11d923b2ba42665d4aba4c))
* find players with an extension on a Windows PATH, and copy trimmed sounds ([ad9b6ad](https://github.com/gfargo/tSoundKit/commit/ad9b6addb850c53919b21677cb7fccaad6b0cf50))
* keep a paused sync leader's group, check the socket, and start before-anchor bars on time ([0ca088f](https://github.com/gfargo/tSoundKit/commit/0ca088f01df5a050870d499b24fae7df3f228203))

## [0.6.0](https://github.com/gfargo/tSoundKit/compare/v0.5.1...v0.6.0) (2026-12-13)


### 🌟 New Features

* split keys that arrive in one read ([2269525](https://github.com/gfargo/tSoundKit/commit/22695257a1eb6a7d25d6e4c1562b52860c62fc42))


### 🐞 Bug Fixes

* find the command after yes/no and --no- flags ([c0363be](https://github.com/gfargo/tSoundKit/commit/c0363be9e29dc8ea6563c1455718dbaa0feaf60c))
* refuse WAV headers with no usable rate, and check one-shots first ([82ac6f1](https://github.com/gfargo/tSoundKit/commit/82ac6f120c80dbf87a827613092724b759c4f282))

## [0.5.1](https://github.com/gfargo/tSoundKit/compare/v0.5.0...v0.5.1) (2026-12-13)


### 🐞 Bug Fixes

* encode long multi-track MIDI files without a stack overflow ([c0c6420](https://github.com/gfargo/tSoundKit/commit/c0c64208614675df481572532dc5df1ff17e5dbf))
* keep a broken settings file as a backup instead of wiping it ([3567877](https://github.com/gfargo/tSoundKit/commit/35678777a342fe69bed108f0d3025b149ac96424))
* let go of keys pressed before the kitty protocol turned on ([e4af90d](https://github.com/gfargo/tSoundKit/commit/e4af90d564f4414a6f95a67444afcd2bde494e44))

## [0.5.0](https://github.com/gfargo/tSoundKit/compare/v0.4.0...v0.5.0) (2026-12-13)


### 🌟 New Features

* a shared click, autosave and snap to grid ([b898fb9](https://github.com/gfargo/tSoundKit/commit/b898fb90965aba28f008cc9b186575b845430ea8))
* add a debounced, crash-safe autosaver ([d255fb8](https://github.com/gfargo/tSoundKit/commit/d255fb8cbd12ebfaf7812a24eddcc8a29c3e08b6))
* add snap to grid for recorded notes ([412c75c](https://github.com/gfargo/tSoundKit/commit/412c75c62fc4c28239413af96eee3d2a16aa9f05))
* add the shared metronome click and its beat scheduler ([2738eba](https://github.com/gfargo/tSoundKit/commit/2738eba2f84251f28b2b8a0ccf1735fea16f37c2))


### 📝 Documentation

* the click and autosave modules ([44e05d7](https://github.com/gfargo/tSoundKit/commit/44e05d7de4ebe38b4cf685afb54047790bc6422a))
* the quantize module ([94d37c0](https://github.com/gfargo/tSoundKit/commit/94d37c05d39b42f6f9db211e8b49554cdb959271))

## [0.4.0](https://github.com/gfargo/tSoundKit/compare/v0.3.2...v0.4.0) (2026-12-12)


### 🌟 New Features

* play the apps together on one beat grid ([345c0b9](https://github.com/gfargo/tSoundKit/commit/345c0b9a316cdd86516b820c0c4d338157ad2431))
* shared MIDI writer, settings file, latency check, key map and tap tempo ([6709d57](https://github.com/gfargo/tSoundKit/commit/6709d579937ca077a3860c11cdb43805449c3377))


### 🐞 Bug Fixes

* fade in on a new player and support ffplay before 5.1 ([08367aa](https://github.com/gfargo/tSoundKit/commit/08367aafb64bd3cfbe253ab72ce619b252e4098b))

## [0.3.2](https://github.com/gfargo/tSoundKit/compare/v0.3.1...v0.3.2) (2026-12-12)


### 🐞 Bug Fixes

* **dsp:** true-peak limiting, alias-free drive and resampling, quieter filter tails ([d681abf](https://github.com/gfargo/tSoundKit/commit/d681abfe4284d735a7756ced181d8847fd3c560b))

## [0.3.1](https://github.com/gfargo/tSoundKit/compare/v0.3.0...v0.3.1) (2026-12-12)


### 🐞 Bug Fixes

* stop a finishing player when the app quits, and name the player in every start failure ([3255987](https://github.com/gfargo/tSoundKit/commit/3255987976d96496827622bd2069cb46d51ee2d9))
* stop a finishing player when the app quits, and name the player in every start failure ([ec47dbb](https://github.com/gfargo/tSoundKit/commit/ec47dbb487bbbeb929448cec10289e790ca5e6fd))

## [0.3.0](https://github.com/gfargo/tSoundKit/compare/v0.2.1...v0.3.0) (2026-12-12)


### 🌟 New Features

* a bounded undo history for taking back recorded notes and hits ([ea986b3](https://github.com/gfargo/tSoundKit/commit/ea986b3ea26b523712a7ea3c11a5373f9dfd9502))
* a bounded undo history for taking back recorded notes and hits ([2475182](https://github.com/gfargo/tSoundKit/commit/24751822cb4298afc235590391f59a4f06c77976))

## [0.2.1](https://github.com/gfargo/tSoundKit/compare/v0.2.0...v0.2.1) (2026-12-12)


### 📝 Documentation

* say the apps share the stream module and keep their own mixers ([#9](https://github.com/gfargo/tSoundKit/issues/9)) ([d8261f7](https://github.com/gfargo/tSoundKit/commit/d8261f70c2855e4e2e3f376fdf13e626d8e65dd2))

## [0.2.0](https://github.com/gfargo/tSoundKit/compare/v0.1.1...v0.2.0) (2026-12-12)


### 🌟 New Features

* shared player-name messages, a latency override and clearer start failures ([973f0b0](https://github.com/gfargo/tSoundKit/commit/973f0b065d6d9c85bb1fbdb2e316d91732fc2e05))
* stream a renderer to a player and keep it playing when the player stops ([ac4790e](https://github.com/gfargo/tSoundKit/commit/ac4790e985f6a9d1ea684fcd2298c1687a119eb1))

## [0.1.1](https://github.com/gfargo/tSoundKit/compare/v0.1.0...v0.1.1) (2026-12-12)


### 📝 Documentation

* rework the readme with badges, features and examples ([f7cfffc](https://github.com/gfargo/tSoundKit/commit/f7cfffc76ad05bb721d28309d1f13766ca168c17))
* rework the readme with badges, features and examples ([be40b5f](https://github.com/gfargo/tSoundKit/commit/be40b5f829ce6198e38a4a3292fede2f0f5b6cff))

## 0.1.0 (2026-12-12)


### 🌟 New Features

* add a look-ahead limiter, dithered PCM output and alias-free resampling ([#2](https://github.com/gfargo/tSoundKit/issues/2)) ([6904b1c](https://github.com/gfargo/tSoundKit/commit/6904b1cc111b30effe78a970317a494376403f96))
* shared players, WAV, DSP, keys and terminal code for tPiano, tDrums and tBand ([633da43](https://github.com/gfargo/tSoundKit/commit/633da431dfc1f51fe6555d8560ec0f3b798db27a))


### 🐞 Bug Fixes

* give SoX more room on macOS ([00352f6](https://github.com/gfargo/tSoundKit/commit/00352f64567b03da206ca8007bdb353c4bfe1f92))
* keep a held key sustaining instead of restarting it ([8272d5f](https://github.com/gfargo/tSoundKit/commit/8272d5fe56ac45c99d86fac08a7d9dcc33abdc76))
* stop held keys replaying, limiter buzz on bass notes and spikes at resampled edges ([#3](https://github.com/gfargo/tSoundKit/issues/3)) ([b59d6fe](https://github.com/gfargo/tSoundKit/commit/b59d6fecef0bedc93938deae1c148b2ce9d93d0b))
