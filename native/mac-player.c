// tSoundKit's sound player for macOS.
//
// Plays raw 16-bit little-endian audio from stdin on the default output, and
// follows it when the default changes.
//
//   tsoundkit-player <rate> <channels> <ring frames>
//
// SoX can lock up as it opens the sound device, and a player that is killed
// with the device open leaves its stream behind in macOS's sound service, which
// garbles all sound on the Mac until the service restarts. So here:
// - the sound callback never waits for a lock;
// - SIGTERM, SIGINT, SIGHUP, SIGQUIT and the end of stdin (the app is gone) all
//   close the device before the player exits. Never send it SIGKILL.
//
// It prints "played <seconds>" on stderr, how much of its input has gone to the
// device. Build it with native/build.sh.
#include <AudioToolbox/AudioToolbox.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int16_t *ring;
static uint32_t cap, channels;
// Frames written and read since the start. Only the main thread moves `wr`,
// only the sound callback moves `rd`, so neither ever waits for the other.
static _Atomic uint64_t wr, rd, calls;
static _Atomic int fading, faded;
static int wake[2];

static void onSignal(int s) { (void)s; char c = 1; (void)!write(wake[1], &c, 1); }

static OSStatus render(void *ctx, AudioUnitRenderActionFlags *f, const AudioTimeStamp *t,
                       UInt32 bus, UInt32 n, AudioBufferList *io) {
  (void)ctx; (void)f; (void)t; (void)bus;
  int16_t *out = io->mBuffers[0].mData;
  uint64_t r = atomic_load_explicit(&rd, memory_order_relaxed);
  uint64_t have = atomic_load_explicit(&wr, memory_order_acquire) - r;
  UInt32 take = have < n ? (UInt32)have : n;
  int fade = atomic_load(&fading);
  if (atomic_load(&faded)) take = 0;
  for (UInt32 i = 0; i < take; i++)
    for (uint32_t c = 0; c < channels; c++) {
      int32_t v = ring[((r + i) % cap) * channels + c];
      out[i * channels + c] = (int16_t)(fade ? v * (int32_t)(n - i) / (int32_t)n : v);
    }
  memset(out + take * channels, 0, (n - take) * channels * 2);
  atomic_store_explicit(&rd, r + take, memory_order_release);
  if (fade) atomic_store(&faded, 1);
  atomic_fetch_add(&calls, 1);
  return noErr;
}

static int die(const char *what, OSStatus s) {
  fprintf(stderr, "can't %s (error %d)\n", what, (int)s);
  return 1;
}

int main(int argc, char **argv) {
  double rate = argc > 1 ? atof(argv[1]) : 44100;
  channels = argc > 2 ? (uint32_t)atoi(argv[2]) : 2;
  cap = argc > 3 ? (uint32_t)atoi(argv[3]) : 4096;
  if (rate < 8000 || channels < 1 || channels > 2 || cap < 256) return die("use those arguments", 0);
  ring = calloc((size_t)cap * channels, 2);
  if (pipe(wake)) return die("start", errno);
  fcntl(wake[1], F_SETFL, O_NONBLOCK);
  signal(SIGPIPE, SIG_IGN);
  signal(SIGTSTP, SIG_IGN);  // Paused with the device open, it would hold up all sound.
  int sigs[] = {SIGTERM, SIGINT, SIGHUP, SIGQUIT};
  for (int i = 0; i < 4; i++) signal(sigs[i], onSignal);

  AudioComponentDescription d = {kAudioUnitType_Output, kAudioUnitSubType_DefaultOutput, kAudioUnitManufacturer_Apple, 0, 0};
  AudioComponent comp = AudioComponentFindNext(NULL, &d);
  AudioUnit unit = NULL;
  OSStatus s;
  if (!comp || (s = AudioComponentInstanceNew(comp, &unit))) return die("find a sound device", 0);
  UInt32 bytes = channels * 2;
  AudioStreamBasicDescription fmt = {rate, kAudioFormatLinearPCM, kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked, bytes, 1, bytes, channels, 16, 0};
  AURenderCallbackStruct cb = {render, NULL};
  int started = 0, code = 0;
  if ((s = AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &fmt, sizeof fmt)) ||
      (s = AudioUnitSetProperty(unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &cb, sizeof cb)) ||
      (s = AudioUnitInitialize(unit))) { code = die("open the sound device", s); goto done; }

  // Take no input until sound really runs, so the app can tell that the
  // device is still opening from the player having stopped.
  if ((s = AudioOutputUnitStart(unit))) { code = die("start the sound device", s); goto done; }
  started = 1;
  int eof = 0, stop = 0;
  uint64_t said = 0;
  struct pollfd first = {wake[0], POLLIN, 0};
  while (!stop && atomic_load(&calls) == 0) stop = poll(&first, 1, 5) > 0;
  uint8_t part[4]; uint32_t partial = 0;
  while (!stop) {
    uint64_t w = atomic_load(&wr), r = atomic_load(&rd);
    uint32_t room = cap - (uint32_t)(w - r);
    if (r - said >= rate / 25) {
      said = r;
      fprintf(stderr, "played %.3f\n", (double)r / rate);
    }
    if (eof && w == r) break;
    struct pollfd p[2] = {{wake[0], POLLIN, 0}, {0, POLLIN, 0}};
    int n = poll(p, !eof && room > 0 ? 2 : 1, room > 0 && !eof ? 20 : 3);
    if (n < 0) continue;
    if (p[0].revents) { stop = 1; break; }
    if (eof || room == 0 || !p[1].revents) continue;
    // Read whole frames straight into the ring, up to where it wraps.
    uint32_t at = (uint32_t)(w % cap), run = cap - at < room ? cap - at : room;
    uint8_t *to = (uint8_t *)(ring + at * channels);
    memcpy(to, part, partial);
    ssize_t got = read(0, to + partial, run * bytes - partial);
    if (got == 0) { eof = 1; continue; }
    if (got < 0) { if (errno == EINTR || errno == EAGAIN) continue; eof = 1; continue; }
    uint32_t all = partial + (uint32_t)got, frames = all / bytes;
    partial = all % bytes;
    memcpy(part, to + frames * bytes, partial);
    atomic_store_explicit(&wr, w + frames, memory_order_release);
  }
  if (started) {
    if (stop) { atomic_store(&fading, 1); for (int i = 0; i < 50 && !atomic_load(&faded); i++) usleep(1000); }
    AudioOutputUnitStop(unit);
  }
done:
  AudioUnitUninitialize(unit);
  AudioComponentInstanceDispose(unit);
  return code;
}
