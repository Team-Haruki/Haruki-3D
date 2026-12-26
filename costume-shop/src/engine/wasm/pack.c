// Content files of a show (*.pack): what is left of an asset bundle after tools/content/trim-bundles.ts. The bytes go
// through LZMA, except for three kinds of data that go to the mixed models of mix.c: the curves of animation clips, curve
// by curve, each value as its distance from a prediction; ASTC textures, field by field (texture.c); the normals and
// tangents of meshes, which are worked out again (mesh.c). Everything comes back bit for bit. Built twice: the decoder
// for the player, and with -DENCODE for the script that makes the files. Both run the same models: code() and its callers take
// the value to write and return the value that is there.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef int i32;
typedef unsigned long long u64; typedef long long i64; typedef float f32; typedef double f64;
#ifdef NATIVE
#define API static
#else
#define API __attribute__((visibility("default")))
#endif

#ifdef NATIVE // unpackNative.c: every thread has its own
#define OWN static _Thread_local
#else
#define OWN static
#endif
OWN u8* top;
OWN u32 failed;
#ifdef NATIVE
static void* take(u32 bytes);
#else
extern u8 __heap_base;
// Memory is taken in a row and given back all at once.
API void* take(u32 bytes) {
  u8* at = top; top += (bytes + 15) & ~15u;
  const u32 pages = ((u32)top + 65535) >> 16, have = __builtin_wasm_memory_size(0);
  if (pages > have && __builtin_wasm_memory_grow(0, pages - have) == (unsigned long)-1) { failed = 1; __builtin_trap(); }
  return at;
}
API void clear(void) { top = (u8*)(((u32)&__heap_base + 15) & ~15u); failed = 0; }
#endif

static u32 bitsOf(f32 x) { u32 v; __builtin_memcpy(&v, &x, 4); return v; }
static f32 asFloat(u32 v) { f32 x; __builtin_memcpy(&x, &v, 4); return x; }

// ---- Range coder (LZMA) ----
#define HALF 1024
static void evenOdds(void* p, u32 bytes) { for (u32 i = 0; i < bytes / 2; i++) ((u16*)p)[i] = HALF; }
#ifdef ENCODE
OWN u8 *out, *outEnd;
#else
OWN const u8 *in, *inEnd; OWN u32 word, range;
static u8 next(void) { if (in < inEnd) return *in++; if (in++ > inEnd + 8) failed = 1; return 0; }
static void startDecoder(const u8* from, const u8* end) {
  in = from; inEnd = end; range = 0xffffffff; word = 0;
  for (int i = 0; i < 5; i++) word = word << 8 | next();
}
static inline u32 readBit(u16* p) {
  const u32 bound = (range >> 11) * *p; u32 bit;
  if (word < bound) { range = bound; *p += (2048 - *p) >> 5; bit = 0; }
  else { range -= bound; word -= bound; *p -= *p >> 5; bit = 1; }
  if (range < 1u << 24) { range <<= 8; word = word << 8 | next(); }
  return bit;
}
static inline u32 readDirect(int bits) {
  u32 v = 0;
  while (bits--) {
    range >>= 1; const u32 t = (word - range) >> 31; word -= range & (t - 1); v = v << 1 | (1 - t);
    if (range < 1u << 24) { range <<= 8; word = word << 8 | next(); }
  }
  return v;
}
#endif
#include "mix.c"
static inline u32 codeBit(u16* p, u32 bit) {
  bit = mixedBit(65536 - (*p << 5), bit);
  *p += bit ? -(*p >> 5) : (2048 - *p) >> 5;
  return bit;
}
static u32 codeDirect(int bits, u32 v) {
  if (bits > 16) { const u32 h = codeDirect(bits - 16, v >> 16); return h << 16 | codeDirect(16, v & 0xffff); }
  return bits ? mixedDirect(bits, v) : 0;
}
static inline u32 codeTree(u16* p, int bits, u32 v) {
  u32 at = 1;
  for (int i = bits - 1; i >= 0; i--) at = at << 1 | codeBit(p + at, v >> i & 1);
  return at - (1u << bits);
}

// ---- Values ----
static inline int lengthOf(u64 v) { return v ? 64 - __builtin_clzll(v) : 0; }
// The length of a value in bits, then the value: its two highest bits with a model, the others as they are.
typedef struct { u16 length[36][64], high[36][4], sign[36]; } Model;
static u64 codeNumber(Model* m, int context, u64 v) {
  const int bits = (int)codeTree(m->length[context], 6, (u32)lengthOf(v));
  if (bits < 2) return (u64)bits;
  const int rest = bits - 1, modelled = rest < 2 ? rest : 2, plain = rest - modelled;
  u64 r = 1ull << modelled | codeTree(m->high[bits], modelled, (u32)(v >> plain) & ((1u << modelled) - 1));
  if (plain > 16) { r = r << (plain - 16) | codeDirect(plain - 16, (u32)(v >> 16) & ((1u << (plain - 16)) - 1)); return r << 16 | codeDirect(16, (u32)v & 0xffff); }
  return r << plain | codeDirect(plain, (u32)v & ((1u << plain) - 1));
}
// Floats in the order of their size, as integers.
static inline i64 orderOf(f32 x) { const u32 v = bitsOf(x); return v >> 31 ? -(i64)(v & 0x7fffffff) - 1 : (i64)v; }
static inline u32 fromOrder(i64 o) { return o < 0 ? (u32)(-o - 1) | 0x80000000u : (u32)o; }
static inline f32 usable(f64 x) { const f32 v = (f32)x; return v - v == 0 ? v : 0; }

// A series of floats. Of several predictions it follows the one that has been the closest lately. How far off that is,
// and to which side, is told by how far off it was before, by the other predictions and by the curves before this one.
#define GUESSES 7
typedef struct { int cost[GUESSES], last, before, side; } Series;
typedef struct { u8 size, side, some; } Near; // at the same frame: of the curve before, and the average of several
// The rows of one kind of number: for its size in bits, by the sizes before, by how good the predictions are, by the curves
// beside; for its side; for its highest bits.
enum { F_LAST = 0, F_USUAL = 35 * 18 * 6, F_NEAR = F_USUAL + 64 * 18 * 6, F_SIDE = F_NEAR + 35 * 18 * 6, F_SIDES = F_SIDE + 35 * 35 * 4, F_HIGH = F_SIDES + 81 * 35, F_HIGHER = F_HIGH + 35 * 9, FLOAT_ROWS = F_HIGHER + 35 * 9 * 2 * 9 };
#define FLOAT_KINDS 9
typedef struct { Row rows[FLOAT_KINDS]; u8 begun[FLOAT_KINDS]; f64 weigh[512]; } Floats;
OWN Floats* floats;
static void startFloats(void) {
  floats = take(sizeof(Floats)); __builtin_memset(floats->begun, 0, sizeof floats->begun);
  for (int i = 0; i < FLOAT_KINDS; i++) floats->rows[i] = take(FLOAT_ROWS * (u32)sizeof(Eight));
  for (int n = 0; n < 512; n++) floats->weigh[n] = (f64)(32 - (n & 15)) / (f64)(1u << (n >> 4));
}
static inline int costOf(i64 a, i64 b) { return lengthOf((u64)(a > b ? a - b : b - a)); }
static u32 codeFloat(int kind, Series* s, const f32* given, int guesses, Near* near, u32 value) {
  Coder* z = &coder; Row t = floats->rows[kind]; if (!floats->begun[kind]) { floats->begun[kind] = 1; fillRows(t, F_SIDE, 8); fillRows(t + F_SIDE, F_HIGH - F_SIDE, 2); fillRows(t + F_HIGH, FLOAT_ROWS - F_HIGH, 8); }
  // The last one is their mean, each weighted by how close it has been.
  i64 order[GUESSES]; int least = s->cost[0], best = 0, second = -1, next = 1 << 30;
  for (int i = 1; i < guesses; i++) if (s->cost[i] < least) least = s->cost[i];
  f64 sum = 0, all = 0; for (int i = 0; i < guesses; i++) { const int n = (s->cost[i] - least) >> 4; const f64 w = n > 511 ? 0 : floats->weigh[n]; sum += w * given[i]; all += w; order[i] = orderOf(given[i]); }
  if (guesses > 1) order[guesses++] = orderOf(usable(sum / all));
  least = s->cost[0]; for (int i = 1; i < guesses; i++) { const int c = s->cost[i]; if (c < least) { second = best; next = least; best = i; least = c; } else if (c < next) { second = i; next = c; } }
  const i64 expected = order[best], other = second < 0 ? expected : order[second];
  i64 middle_ = 0; for (int i = 0; i < guesses; i++) middle_ += order[i] - expected;
  const u32 spread = (u32)costOf(other, expected), up = (other > expected) | (u32)(middle_ > 0) << 1, usual = (u32)least >> 7 & 127;
  const u32 last = (u32)s->last, before = (u32)s->before, one_ = near->size, some = near->some >> 3;
  u32 bits = 0, minus = 0; u64 size = 0;
#ifdef ENCODE
  const i64 d = orderOf(asFloat(value)) - expected; size = (u64)(d < 0 ? -d : d); bits = (u32)lengthOf(size); if (bits > 33) bits = 33; minus = d < 0;
#endif
  const Row a = &t[F_LAST + (last * 18 + (before >> 1)) * 6], b = &t[F_USUAL + ((usual >> 1) * 18 + (spread >> 1)) * 6], c = &t[F_NEAR + (one_ * 18 + some) * 6];
  const u32 high = three(z, a, b, c, 8, bits >> 3); if (high > 4) { failed = 1; return 0; }
  bits = high << 3 | three(z, a + 1 + high, b + 1 + high, c + 1 + high, 8, bits & 7); if (bits > 33) { failed = 1; return 0; }
  if (bits) {
    minus = two(z, &t[F_SIDE + (bits * 35 + spread) * 4 + up], &t[F_SIDES + (u32)s->side * 35 + bits], 2, minus);
    if (bits > 1) {
      const int rest = (int)bits - 1, modelled = rest < 3 ? rest : 3, plain = rest - modelled; const u32 same = minus ? !(up & 1) : up & 1, v = (u32)(size >> plain) & ((1u << modelled) - 1);
      const u32 m = two(z, &t[F_HIGH + bits * 9], &t[F_HIGHER + ((bits * 9 + (spread >> 2)) * 2 + same) * 9], 8, v); if (m >> modelled) { failed = 1; return 0; }
      u64 low = 0; if (plain > 16) { low = (u64)direct(z, plain - 16, (u32)(size >> 16) & ((1u << (plain - 16)) - 1)) << 16; low |= direct(z, 16, (u32)size & 0xffff); } else low = direct(z, plain, (u32)size & ((1u << plain) - 1));
      size = 1ull << rest | (u64)m << plain | low;
    } else size = 1;
  } else size = 0;
  const i64 got = expected + (minus ? -(i64)size : (i64)size);
  s->before = s->last; s->last = (int)bits; s->side = (s->side * 3 + (bits ? 1 + (int)minus : 0)) % 81;
  near->size = (u8)bits; near->side = 0; near->some = (u8)((near->some * 3 + bits * 4 + 2) >> 2);
  for (int i = 0; i < guesses; i++) s->cost[i] += (costOf(got, order[i]) * 256 - s->cost[i]) >> 4;
  return fromOrder(got);
}
enum { TIME, VALUE, SLOPE_IN, SLOPE_OUT, COEFFICIENT, SAMPLE };
typedef struct { Model count, gap; u16 same[2], mode[3][4], flat[2]; } Models;
OWN Models* models;
static void startModels(void) { models = take(sizeof(Models)); evenOdds(models, sizeof(Models)); }

// ---- Streamed curves ----
// words: for each frame its time and number of keys, for each key the curve and four coefficients: the cubic up to the
// next key of the curve. Those follow from the values and slopes at both keys (this is the arithmetic of Unity).
static inline void cubic(f32 dx, f32 v0, f32 v1, f32 m0, f32 m1, f32* c3, f32* c2) {
  const f32 dy = v1 - v0, i = 1 / dx, i2 = i * i, d0 = m0 * dx, d1 = m1 * dx;
  *c3 = (d0 + d1 - dy - dy) * i2 * i;
  *c2 = (dy + dy + dy - d0 - d0 - d1) * i2;
}
#ifdef ENCODE
static int sameBits(f32 a, f32 b) { return bitsOf(a) == bitsOf(b); }
// The slope before the second key that gives these coefficients.
static int findSlope(f32 dx, f32 v0, f32 v1, f32 m0, f32 c3, f32 c2, f32* slope) {
  const f64 X = (f64)dx, dy = (f64)v1 - v0;
  const f64 from[3] = { (3 * (f64)c3 * X + 2 * (f64)c2) * X + m0, (c3 * X * X * X - m0 * X + 2 * dy) / X, (3 * dy - 2 * (f64)m0 * X - c2 * X * X) / X };
  f64 size = __builtin_fabs(dy / X); if (__builtin_fabs((f64)m0) > size) size = __builtin_fabs((f64)m0); if (__builtin_fabs(from[0]) > size) size = __builtin_fabs(from[0]);
  const f64 step = size * (1.0 / (1 << 26));
  for (int u = 0; u < 97; u++) for (int k = 0; k < 3; k++) {
    const f32 m = (f32)(from[k] + (u & 1 ? -(u + 1) / 2 : u / 2) * step); f32 a, b;
    cubic(dx, v0, v1, m0, m, &a, &b);
    if (sameBits(a, c3) && sameBits(b, c2)) { *slope = m; return 1; }
  }
  return 0;
}
#endif

static f64 lastOfFour(f64 x, f64 y, f64 z, f64 like) {
  const f64 s = 1 - x * x - y * y - z * z, w = s > 0 ? __builtin_sqrt(s) : 0;
  return like < 0 ? -w : w;
}

// size: words. Returns 0 when the words are not of this form (encoder).
static int codeStream(u32* words, u32 size) {
  u32 frames = 0, curves = 0;
#ifdef ENCODE
  for (u32 at = 0; at < size; frames++) {
    if (at + 2 > size || words[at + 1] > (size - at - 2) / 5) return 0;
    const u32 n = words[at + 1];
    for (u32 i = 0; i < n; i++) {
      const u32 id = words[at + 2 + 5 * i];
      if (i && id <= words[at + 2 + 5 * (i - 1)]) return 0;
      if (id >= curves) curves = id + 1;
    }
    at += 2 + 5 * n;
  }
  if (curves > 1 << 20) return 0;
#endif
  Models* m = models;
  frames = (u32)codeNumber(&m->count, 0, frames); curves = (u32)codeNumber(&m->count, 1, curves);
  if (failed || (u64)frames * 2 > size || curves > 1 << 20) { failed = 1; return 0; }
  u32 *start = take(4 * (frames + 1)), *used = take(4 * (frames + 1)), *firstKey = take(4 * (curves + 1)), *times = take(4 * (frames + 1));
  const u32 keys = (size - 2 * frames) / 5; u32* frameOf = take(4 * (keys + 1));
#ifdef ENCODE
  for (u32 f = 0, at = 0; f < frames; f++) { start[f] = at; times[f] = words[at]; at += 2 + 5 * words[at + 1]; }
  for (u32 c = 0; c <= curves; c++) firstKey[c] = 0;
  for (u32 f = 0; f < frames; f++) for (u32 i = 0; i < words[start[f] + 1]; i++) firstKey[words[start[f] + 2 + 5 * i] + 1]++;
  for (u32 c = 0; c < curves; c++) firstKey[c + 1] += firstKey[c];
  { u32* at = take(4 * (curves + 1)); for (u32 c = 0; c < curves; c++) at[c] = firstKey[c];
    for (u32 f = 0; f < frames; f++) for (u32 i = 0; i < words[start[f] + 1]; i++) frameOf[at[words[start[f] + 2 + 5 * i]]++] = f; }
#endif
  Series time = {0}; Near once = {0};
  for (u32 f = 0; f < frames; f++) {
    // Most frames are whole steps of 1/60 s apart.
    const f32 a = f > 0 ? asFloat(times[f - 1]) : 0, step = f > 1 ? a - asFloat(times[f - 2]) : 0;
    const f32 guess[3] = { usable((f32)(__builtin_floor((f64)a * 60 + 1.5) / 60)), usable(a + step), usable(a) };
    times[f] = codeFloat(TIME, &time, guess, 3, &once, times[f]);
  }
  // Which frames have a key of the curve.
  int same = 0;
  firstKey[0] = 0;
  for (u32 c = 0; c < curves; c++) {
    const u32 from = firstKey[c], before = c ? firstKey[c - 1] : 0, had = from - before; u32 n = 0;
#ifdef ENCODE
    n = firstKey[c + 1] - from; int equal = c && n == had;
    for (u32 i = 0; equal && i < n; i++) equal = frameOf[from + i] == frameOf[before + i];
    same = (int)codeBit(&m->same[same], (u32)equal);
#else
    same = (int)codeBit(&m->same[same], 0);
#endif
    if (same) { n = had; if (from + n > keys) { failed = 1; return 0; } for (u32 i = 0; i < n; i++) frameOf[from + i] = frameOf[before + i]; }
    else {
      n = (u32)codeNumber(&m->count, 2, n); int last = 0;
      if (n > keys - from) { failed = 1; return 0; }
      for (u32 i = 0, f = 0; i < n; i++) {
        const u32 gap = (u32)codeNumber(&m->gap, last, frameOf[from + i] - f); f += gap; last = lengthOf(gap);
        if (f >= frames) { failed = 1; return 0; }
        frameOf[from + i] = f++;
      }
    }
    firstKey[c + 1] = from + n;
  }
  if (firstKey[curves] != keys) { failed = 1; return 0; }
  for (u32 f = 0; f <= frames; f++) used[f] = 0;
  for (u32 i = 0; i < keys; i++) used[frameOf[i]]++;
  for (u32 f = 0, at = 0; f < frames; f++) { start[f] = at; words[at] = times[f]; words[at + 1] = used[f]; at += 2 + 5 * used[f]; used[f] = 0; }
  u32 most = 0;
  for (u32 c = 0; c < curves; c++) if (firstKey[c + 1] - firstKey[c] > most) most = firstKey[c + 1] - firstKey[c];
  // The slopes before the keys of this curve and the three before it.
  f32* slopes[4]; for (int i = 0; i < 4; i++) slopes[i] = take(4 * (most + 1));
  u32* place = take(4 * (most + 1)); u32 run = 0;
  Near* near[3]; for (int i = 0; i < 3; i++) { near[i] = take(sizeof(Near) * (frames + 1)); __builtin_memset(near[i], 0, sizeof(Near) * (frames + 1)); }
  for (u32 c = 0; c < curves; c++) {
    const u32 from = firstKey[c], n = firstKey[c + 1] - from; f32* in_ = slopes[c & 3];
    int equal = c > 0 && n == from - firstKey[c - 1];
    for (u32 i = 0; i < n; i++) {
      const u32 f = frameOf[from + i];
      if (equal && f != frameOf[firstKey[c - 1] + i]) equal = 0;
      place[i] = start[f] + 2 + 5 * used[f]++;
    }
    run = equal ? run + 1 : 0;
    const int four = run >= 3; Series value = {0}, before = {0}, after = {0}, raw = {0}; int mode = 1;
    for (u32 i = 0; i <= n; i++) {
      u32* k = i < n ? words + place[i] : 0; const u32* p = i ? words + place[i - 1] : 0;
      const f32 v0 = p ? asFloat(p[4]) : 0, m0 = p ? asFloat(p[3]) : 0;
      const f32 dx = p && k ? asFloat(times[frameOf[from + i]]) - asFloat(times[frameOf[from + i - 1]]) : 0;
      f64 x = 0, y = 0, z = 0;
      if (k) {
        k[0] = c;
        if (four) { x = asFloat(k[4 - 15]); y = asFloat(k[4 - 10]); z = asFloat(k[4 - 5]); }
        const f32 line = usable((f64)v0 + (f64)m0 * dx), guess[3] = { line, v0, usable(lastOfFour(x, y, z, line)) };
        k[4] = codeFloat(VALUE, &value, guess, four ? 3 : 2, &near[0][frameOf[from + i]], k[4]);
      }
      f32 slope = 0;
      if (p) {
        // How the coefficients of the cubic up to here are given: 0 by the slope at its end, 1 they are zero, 2 as they are.
        u32* q = words + place[i - 1]; u32 how = 0;
#ifdef ENCODE
        how = !q[1] && !q[2] ? 1 : k && findSlope(dx, v0, asFloat(k[4]), m0, asFloat(q[1]), asFloat(q[2]), &slope) ? 0 : 2;
#endif
        how = codeTree(m->mode[mode], 2, how); mode = how > 2 ? 2 : (int)how;
        if (how == 1) q[1] = q[2] = 0;
        else if (how == 0 && k) {
          const f64 v1 = asFloat(k[4]), dy = v1 - v0;
          const f64 w = v1 ? -(x * slopes[(c + 1) & 3][i] + y * slopes[(c + 2) & 3][i] + z * slopes[(c + 3) & 3][i]) / v1 : 0;
          const f32 guess[3] = { usable(2 * dy / dx - m0), usable(dy / dx), usable(w) };
          slope = asFloat(codeFloat(SLOPE_IN, &before, guess, four ? 3 : 2, &near[1][frameOf[from + i]], bitsOf(slope)));
          f32 c3, c2; cubic(dx, v0, asFloat(k[4]), m0, slope, &c3, &c2); q[1] = bitsOf(c3); q[2] = bitsOf(c2);
        } else {
          const f32 guess[1] = { 0 };
          q[1] = codeFloat(COEFFICIENT, &raw, guess, 1, &once, q[1]); q[2] = codeFloat(COEFFICIENT, &raw, guess, 1, &once, q[2]);
        }
      }
      if (k) {
        in_[i] = slope;
        const f64 v1 = asFloat(k[4]), w = v1 ? -(x * asFloat(four ? k[3 - 15] : 0) + y * asFloat(four ? k[3 - 10] : 0) + z * asFloat(four ? k[3 - 5] : 0)) / v1 : 0;
        const f32 guess[3] = { slope, m0, usable(w) };
        k[3] = codeFloat(SLOPE_OUT, &after, guess, four ? 3 : 2, &near[2][frameOf[from + i]], k[3]);
      }
    }
  }
  return !failed;
}

// ---- Sampled curves: frames x curves floats ----
static int codeSamples(u32* data, u32 frames, u32 curves) {
  Models* m = models; int flat = 0;
  Near* near = take(sizeof(Near) * (frames + 1)); __builtin_memset(near, 0, sizeof(Near) * (frames + 1));
  for (u32 c = 0; c < curves; c++) {
    u32* at = data + c; Series s = {0}; u32 constant = 0;
#ifdef ENCODE
    constant = 1; for (u32 f = 1; constant && f < frames; f++) constant = at[f * curves] == at[0];
#endif
    flat = (int)(constant = codeBit(&m->flat[flat], constant));
    f64 a = 0, b = 0, d = 0, e = 0;
    for (u32 f = 0; f < frames; f++, at += curves) {
      if (constant && f) { *at = data[c]; continue; }
      f32 guess[GUESSES] = { usable(a), usable(2 * a - b), usable(3 * a - 3 * b + d), usable(4 * a - 6 * b + 4 * d - e), usable(2.5 * a - 2 * b + .5 * d), 0 };
      if (c >= 3) guess[5] = usable(lastOfFour(asFloat(at[-3]), asFloat(at[-2]), asFloat(at[-1]), a));
      *at = codeFloat(SAMPLE, &s, guess, c >= 3 ? 6 : 5, &near[f], *at);
      e = d; d = b; b = a; a = usable(asFloat(*at));
    }
  }
  return !failed;
}

#ifndef ENCODE
// ---- LZMA (the raw stream of an .lzma file) ----
typedef struct { u16 choice[2], low[16][8], mid[16][8], high[256]; } Lengths;
typedef struct {
  u16 match[12][16], rep[12], rep0[12], rep1[12], rep2[12], long0[12][16], slot[4][64], special[128], align[16];
  Lengths length, repLength; u16 literal[];
} Lzma;
static u32 readTree(u16* p, int bits) { u32 at = 1; for (int i = 0; i < bits; i++) at = at << 1 | readBit(p + at); return at - (1u << bits); }
static u32 readReverse(u16* p, int bits) { u32 at = 1, v = 0; for (int i = 0; i < bits; i++) { const u32 b = readBit(p + at); at = at << 1 | b; v |= b << i; } return v; }
static u32 readLength(Lengths* l, u32 position) {
  if (!readBit(&l->choice[0])) return 2 + readTree(l->low[position], 3);
  if (!readBit(&l->choice[1])) return 10 + readTree(l->mid[position], 3);
  return 18 + readTree(l->high, 8);
}
// `before` bytes stand in front of `to` that the stream may repeat, a multiple of 16.
static int unlzma(const u8* from, const u8* end, u8* to, u32 before, u32 size) {
  if (end - from < 1) return 0;
  const int d = from[0], lc = d % 9, lp = d / 9 % 5, pb = d / 45;
  const u32 bytes = sizeof(Lzma) + (sizeof(u16) * 0x300u << (lc + lp)); Lzma* m = take(bytes);
  evenOdds(m, bytes);
  startDecoder(from + 1, end); to -= before; size += before;
  u32 at = before, state = 0, r0 = 0, r1 = 0, r2 = 0, r3 = 0;
  while (at < size && !failed) {
    const u32 position = at & ((1u << pb) - 1);
    if (!readBit(&m->match[state][position])) {
      u16* p = m->literal + 0x300 * (((at & ((1u << lp) - 1)) << lc) + (at ? to[at - 1] >> (8 - lc) : 0)); u32 symbol = 1;
      if (state >= 7) {
        u32 like = to[at - r0 - 1];
        do { const u32 bit = like >> 7 & 1; like <<= 1; const u32 b = readBit(p + (((1 + bit) << 8) + symbol)); symbol = symbol << 1 | b; if (b != bit) break; } while (symbol < 0x100);
      }
      while (symbol < 0x100) symbol = symbol << 1 | readBit(p + symbol);
      to[at++] = (u8)symbol; state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    u32 length;
    if (!readBit(&m->rep[state])) {
      r3 = r2; r2 = r1; r1 = r0; length = readLength(&m->length, position); state = state < 7 ? 7 : 10;
      const u32 slot = readTree(m->slot[length - 2 < 3 ? length - 2 : 3], 6);
      if (slot < 4) r0 = slot;
      else {
        const int extra = (int)(slot >> 1) - 1; r0 = (2 | (slot & 1)) << extra;
        if (slot < 14) r0 += readReverse(m->special + r0 - slot, extra);
        else { r0 += readDirect(extra - 4) << 4; r0 += readReverse(m->align, 4); }
      }
      if (r0 == 0xffffffff) break;
    } else {
      if (!readBit(&m->rep0[state])) {
        if (!readBit(&m->long0[state][position])) { if (r0 >= at) return 0; to[at] = to[at - r0 - 1]; at++; state = state < 7 ? 9 : 11; continue; }
      } else {
        u32 r;
        if (!readBit(&m->rep1[state])) r = r1;
        else { if (!readBit(&m->rep2[state])) r = r2; else { r = r3; r3 = r2; } r2 = r1; }
        r1 = r0; r0 = r;
      }
      length = readLength(&m->repLength, position); state = state < 7 ? 8 : 11;
    }
    if (r0 >= at || length > size - at) return 0;
    const u32 distance = r0 + 1; u8* q = to + at; at += length;
    if (distance >= length) __builtin_memcpy(q, q - distance, length); else while (length--) { *q = q[-(i32)distance]; q++; }
  }
  return at == size && !failed;
}

#endif

#include "texture.c"
#include "mesh.c"

// ---- The file ----
// The header; the parts; the LZMA stream (its first byte: lc, lp and pb): all bytes outside the parts, then a Place for each mesh; the triangles and vertices
// of the meshes; the groups, each with its size in front. A part is
//   {offset, words, 0, group} or {offset, frames, curves, group}: curves,
//   {offset, words, TEXTURE | block size << 27 | blocks in a row, group}: a texture,
//   {offset, count, HOLES | stride << 16 | bytes, 0}: what the meshes fill in, `bytes` at every `stride`.
// The groups do not need each other or the rest: unpack leaves their places empty, unpack_group reads one.
#define TEXTURE 0x80000000u
#define HOLES 0x40000000u
typedef struct { u32 magic, size, parts, plain, meshes, meshBytes; } Header;
typedef struct { u32 offset, a, b, group; } Part;
// The parts of a group; their offsets are into data.
static int codeGroup(u8* data, const Part* parts, u32 count) {
  startSteps();
  if (count && parts[0].b & TEXTURE) { startAstc(); startFields(); } else { startModels(); startFloats(); }
#ifdef ENCODE
  earlier = take(4u << EARLIER_BITS); __builtin_memset(earlier, 0, 4u << EARLIER_BITS);
#endif
  u8* kept = top;
  for (u32 i = 0; i < count && !failed; i++) {
    const Part* p = &parts[i]; top = kept;
    if ((p->b ^ parts[0].b) & TEXTURE) { failed = 1; break; }
    if (p->b & TEXTURE) {
      u32 twin = 0;
#ifdef ENCODE
      twin = findTwin(data, (const u32*)parts, i);
#endif
      if (mixedDirect(1, twin > 0)) { const u32 high = mixedDirect(12, twin >> 12); twin = high << 12 | mixedDirect(12, twin & 4095); } else twin = 0;
      codeTexture(data, p->offset, p->a / 4, p->b & 0xffff, (int)(p->b >> 27 & 15), twin);
    }
    else if (!(p->b ? codeSamples((u32*)(data + p->offset), p->a, p->b) : codeStream((u32*)(data + p->offset), p->a))) return 0;
  }
  return !failed;
}
static int codeMeshes(u8* data, const Place* places, u32 count) {
  u32 bytes = 0; for (u32 i = 0; i < count; i++) bytes += places[i].count * (places[i].stride + places[i].nextStride + (places[i].skin ? 8 * places[i].bones : 0)) + places[i].recordCount * 36 + places[i].indexCount * places[i].indexSize;
  startSteps(); startFloats(); startMixer(bytes); nearby = rowsOf(64 * 4 + 512 + 8, 8); stays = rowsOf(STAYS, 8); u8* kept = top;
  for (u32 i = 0; i < count; i++) { top = kept; if (!codeMesh(data, &places[i])) return 0; }
  return !failed;
}

#ifndef ENCODE
static u64 partBytes(const Part* p) { return p->b & HOLES && !(p->b & TEXTURE) ? (u64)p->a * (p->b & 0xffff) : (u64)4 * p->a * (p->b && !(p->b & TEXTURE) ? p->b : 1); }
API u32 unpacked_size(const u8* file, u32 bytes) { const Header* h = (const Header*)file; return bytes >= sizeof(Header) && h->magic == 0x34564d48 ? h->size : 0; }
static int inside(u64 at, u64 bytes, u32 size) { return !(at & 3) && at + bytes <= size; }
static int placed(const Place* p, u32 size) {
  const u64 n = p->count;
  return p->stride >= 24 && p->stride <= 64 && !(p->stride & 3) && !(p->normal & 3) && p->normal + 12 <= p->stride && !(p->tangent & 3) && p->tangent + 16 <= p->stride + (p->tangent ? 0 : 16) && inside(p->vertices, n * p->stride, size) &&
    (!p->tangent || (p->uvStride < 256 && inside(p->uv, n * p->uvStride + 8, size + p->uvStride))) && (p->indexSize == 2 || p->indexSize == 4) && inside(p->indices, (u64)p->indexCount * p->indexSize, size) &&
    inside(p->records, (u64)p->recordCount * 40, size) && inside(p->shapes, (u64)p->shapeCount * sizeof(Shape), size) && p->shapeCount < 65536 &&
    (!p->next || (p->nextStride && p->nextStride <= 64 && !(p->nextStride & 3) && inside(p->next, n * p->nextStride, size))) && (!p->skin || ((p->bones == 2 || p->bones == 4) && inside(p->skin, n * 8 * p->bones, size)));
}
// Returns the data, 0 for a damaged file.
// start: bytes that all files may repeat (typeTrees.ts), a multiple of 16.
API u8* unpack(const u8* file, u32 bytes, const u8* start, u32 startBytes) {
  const Header* h = (const Header*)file; const Part* parts = (const Part*)(h + 1);
  if (!unpacked_size(file, bytes) || h->parts > (bytes - sizeof(Header)) / sizeof(Part) || h->meshes > h->size / sizeof(Place)) return 0;
  const u8 *plain = (const u8*)(parts + h->parts), *end = file + bytes; u64 packed = 0; const u32 places = h->meshes * (u32)sizeof(Place);
  for (u32 i = 0; i < h->parts; i++) packed += partBytes(&parts[i]);
  if (packed > h->size || h->plain > (u32)(end - plain) || h->meshBytes > (u32)(end - plain) - h->plain) return 0;
  const u32 rest = h->size - (u32)packed + places; u8 *data = (u8*)take(startBytes + h->size + places + 16) + startBytes, *behind = data + packed, *mark = top;
  __builtin_memcpy(behind - startBytes, start, startBytes);
  if (rest && !unlzma(plain, plain + h->plain, behind, startBytes, rest)) return 0;
  // The bytes between the parts move to their places, which are never behind them.
  u32 at = 0; const u8* last = data + h->size;
  for (u32 i = 0; i < h->parts; i++) {
    const Part* p = &parts[i]; const int holes = p->b & HOLES && !(p->b & TEXTURE); const u32 count = holes ? p->a : 1, stride = holes ? p->b >> 16 & 0x3fff : 0, gap = holes ? p->b & 0xffff : (u32)partBytes(p);
    if ((p->offset & 3) || (u64)p->offset + (count ? (u64)(count - 1) * stride : 0) + gap > h->size) return 0;
    for (u32 k = 0; k < count; k++) {
      const u32 to = p->offset + k * stride;
      if (to < at || to - at > (u32)(last - behind)) return 0;
      if (behind != data + at) __builtin_memmove(data + at, behind, to - at);
      behind += to - at; at = to + gap;
    }
  }
  if (h->size - at != (u32)(last - behind)) return 0;
  if (h->meshes) {
    top = mark; const Place* place = (const Place*)(data + ((h->size + 3) & ~3u));
    __builtin_memmove((u8*)place, data + h->size, places);
    for (u32 i = 0; i < h->meshes; i++) if (!placed(&place[i], h->size)) return 0;
    startMixed(plain + h->plain, plain + h->plain + h->meshBytes);
    if (!codeMeshes(data, place, h->meshes)) return 0;
  }
  return data;
}
// One group: `parts` of `size` bytes in all, one after the other; their offsets are into the result.
API u8* unpack_group(const u8* from, u32 bytes, const Part* parts, u32 count, u32 size) {
  u64 at = 0;
  for (u32 i = 0; i < count; i++) { const u32 b = parts[i].b; if (parts[i].offset != at || (b & TEXTURE && ((b >> 27 & 15) < 4 || !(b & 0xffff) || (parts[i].a & 3))) || (b & HOLES && !(b & TEXTURE))) return 0; at += partBytes(&parts[i]); }
  if (at != size || size > 1u << 30) return 0;
  u8* data = take(size + 16);
  startMixed(from, from + bytes);
  return codeGroup(data, parts, count) ? data : 0;
}
#else
// Each returns the size of what it has written, 0 when something is not of the expected form.
API u32 pack_group(u8* data, const Part* parts, u32 count, u8* to, u32 room) {
  startMixed(to, to + room); if (!codeGroup(data, parts, count)) return 0; endMixed();
  return failed ? 0 : (u32)(out - to);
}
API u32 pack_meshes(u8* data, const Place* places, u32 count, u8* to, u32 room) {
  startMixed(to, to + room); if (!codeMeshes(data, places, count)) return 0; endMixed();
  return failed ? 0 : (u32)(out - to);
}
#endif
