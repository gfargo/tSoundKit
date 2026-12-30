#!/bin/sh
# Builds the macOS sound player for Apple silicon and Intel. The result is
# committed, so installing tSoundKit needs no compiler.
set -e
cd "$(dirname "$0")"
clang -O2 -Wall -Wextra -Werror -mmacosx-version-min=11.0 \
  -arch arm64 -arch x86_64 mac-player.c -o tsoundkit-player \
  -framework AudioToolbox -framework CoreAudio
strip -x tsoundkit-player
codesign --force --sign - tsoundkit-player
