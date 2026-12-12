# Changelog

## 0.1.0 (2026-12-12)


### 🌟 New Features

* add a look-ahead limiter, dithered PCM output and alias-free resampling ([#2](https://github.com/gfargo/tSoundKit/issues/2)) ([6904b1c](https://github.com/gfargo/tSoundKit/commit/6904b1cc111b30effe78a970317a494376403f96))
* shared players, WAV, DSP, keys and terminal code for tPiano, tDrums and tBand ([633da43](https://github.com/gfargo/tSoundKit/commit/633da431dfc1f51fe6555d8560ec0f3b798db27a))


### 🐞 Bug Fixes

* give SoX more room on macOS ([00352f6](https://github.com/gfargo/tSoundKit/commit/00352f64567b03da206ca8007bdb353c4bfe1f92))
* keep a held key sustaining instead of restarting it ([8272d5f](https://github.com/gfargo/tSoundKit/commit/8272d5fe56ac45c99d86fac08a7d9dcc33abdc76))
* stop held keys replaying, limiter buzz on bass notes and spikes at resampled edges ([#3](https://github.com/gfargo/tSoundKit/issues/3)) ([b59d6fe](https://github.com/gfargo/tSoundKit/commit/b59d6fecef0bedc93938deae1c148b2ce9d93d0b))
