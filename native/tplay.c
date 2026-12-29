// Plays raw 16-bit little-endian audio from stdin on the Mac's default output.
// usage: tplay <rate> <channels> <ring frames>
// stderr: "open <ms>" once sound runs, then "p <frames played> <frames of silence filled in>"
#include <AudioToolbox/AudioToolbox.h>
#include <errno.h>
#include <fcntl.h>
#include <mach/mach_time.h>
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
static _Atomic uint64_t wr, rd, starved;
static _Atomic uint64_t calls;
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
  if (take < n && r > 0) atomic_fetch_add(&starved, n - take);
  if (fade) atomic_store(&faded, 1);
  atomic_fetch_add(&calls, 1);
  return noErr;
}

static double now(void) {
  static mach_timebase_info_data_t b;
  if (!b.denom) mach_timebase_info(&b);
  return (double)mach_absolute_time() * b.numer / b.denom / 1e6;
}
static int die(const char *what, OSStatus s) { fprintf(stderr, "error %s %d\n", what, (int)s); return 1; }

int main(int argc, char **argv) {
  double rate = argc > 1 ? atof(argv[1]) : 44100;
  channels = argc > 2 ? (uint32_t)atoi(argv[2]) : 2;
  cap = argc > 3 ? (uint32_t)atoi(argv[3]) : 4096;
  if (rate < 8000 || channels < 1 || channels > 2 || cap < 256) return die("arguments", 0);
  ring = calloc((size_t)cap * channels, 2);
  if (pipe(wake)) return die("pipe", errno);
  fcntl(wake[1], F_SETFL, O_NONBLOCK);
  signal(SIGPIPE, SIG_IGN);
  int sigs[] = {SIGTERM, SIGINT, SIGHUP, SIGQUIT};
  for (int i = 0; i < 4; i++) signal(sigs[i], onSignal);
  double t0 = now();

  AudioComponentDescription d = {kAudioUnitType_Output, kAudioUnitSubType_DefaultOutput, kAudioUnitManufacturer_Apple, 0, 0};
  AudioComponent comp = AudioComponentFindNext(NULL, &d);
  AudioUnit unit = NULL;
  OSStatus s;
  if (!comp || (s = AudioComponentInstanceNew(comp, &unit))) return die("no output", 0);
  UInt32 bytes = channels * 2;
  AudioStreamBasicDescription fmt = {rate, kAudioFormatLinearPCM, kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked, bytes, 1, bytes, channels, 16, 0};
  AURenderCallbackStruct cb = {render, NULL};
  int started = 0, code = 0;
  if ((s = AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &fmt, sizeof fmt)) ||
      (s = AudioUnitSetProperty(unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &cb, sizeof cb)) ||
      (s = AudioUnitInitialize(unit))) { code = die("open", s); goto done; }

  int eof = 0, stop = 0, said = 0;
  double lastSaid = 0;
  uint8_t part[4]; uint32_t partial = 0;
  while (!stop) {
    uint64_t w = atomic_load(&wr), r = atomic_load(&rd);
    uint32_t room = cap - (uint32_t)(w - r);
    if (!started && (w > 0 || eof)) {
      if (eof && w == 0) break;
      if ((s = AudioOutputUnitStart(unit))) { code = die("start", s); break; }
      started = 1;
    }
    double t = now();
    if (!said && atomic_load(&calls) > 0) { said = 1; fprintf(stderr, "open %.0f\n", t - t0); }
    if (said && t - lastSaid > 40) { lastSaid = t; fprintf(stderr, "p %llu %llu\n", (unsigned long long)r, (unsigned long long)atomic_load(&starved)); }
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
  fprintf(stderr, "closed %llu %llu\n", (unsigned long long)atomic_load(&rd), (unsigned long long)atomic_load(&starved));
  return code;
}
