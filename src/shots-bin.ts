#!/usr/bin/env node
import process from 'node:process'
import {
  loadScenes,
  readShotsArguments,
  ShotsError,
  takeShots,
} from './shots.js'

const HELP = `Retakes an app's readme screenshots, as SVG and GIF.

  tsoundkit-shots [scenes file] [scene ...]

The scenes file (default scripts/scenes.mjs) exports APP and SCENES, and
OUTPUT (default media) and BIN (default dist/bin.js) where they differ.
Name scenes to take only those. Needs tmux, and ffmpeg for GIFs.`

const arguments_ = process.argv.slice(2)
if (arguments_.includes('--help') || arguments_.includes('-h')) {
  console.log(HELP)
} else {
  const { file, only } = readShotsArguments(arguments_)
  try {
    const { APP, SCENES, OUTPUT, BIN, root } = await loadScenes(file)
    await takeShots({
      app: APP,
      scenes: SCENES,
      root,
      output: OUTPUT,
      bin: BIN,
      only,
    })
  } catch (error) {
    if (!(error instanceof ShotsError)) {
      throw error
    }

    console.error(error.problems.join('\n'))
    process.exitCode = 1
  }
}
