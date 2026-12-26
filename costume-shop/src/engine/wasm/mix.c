#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#elif defined(__SSSE3__)
#include <immintrin.h>
#endif
// ---- Learning tables and the range coder ----
// Included by pack.c. A symbol has up to eight values. A row of a table says how likely each is in one context: number i is
// the chance, of 32768, that the symbol is below i, less one. Up to four
// rows are averaged, the symbol is read at once, and all of them move towards it. All arithmetic is in whole numbers.
typedef short i16; typedef signed char i8;
typedef i16 Eight __attribute__((vector_size(16)));
typedef Eight* Row;
#ifdef __wasm_simd128__
#define middle(a, b) (Eight)wasm_u16x8_avgr((v128_t)(a), (v128_t)(b))
#define BELOW(m, low) (31 - __builtin_clz(wasm_i16x8_bitmask(wasm_i16x8_gt(wasm_i16x8_splat((i16)(low)), (v128_t)(m)))))
#elif defined(__SSSE3__)
#define middle(a, b) (Eight)_mm_avg_epu16((__m128i)(a), (__m128i)(b))
#define BELOW(m, low) ((31 - __builtin_clz(_mm_movemask_epi8(_mm_cmpgt_epi16(_mm_set1_epi16((i16)(low)), (__m128i)(m))))) >> 1)
#else
static inline Eight middle(Eight a, Eight b) { Eight r; for (int i = 0; i < 8; i++) r[i] = (i16)(((u16)a[i] + (u16)b[i] + 1) >> 1); return r; }
static inline int belowOf(const Eight* m, int low) { int s = 0; for (int i = 1; i < 8; i++) s += (*m)[i] < low; return s; }
#define BELOW(m, low) belowOf(&(m), (int)(low))
#endif
#define LEAST 6     // no symbol is less likely than this
#define STEP 4      // a row moves by one part in 2^4 towards the symbol
typedef struct { Eight even[9], towards[9][8]; } Steps;
OWN Steps* steps;
static void startSteps(void) {
  steps = take(sizeof(Steps)); __builtin_memset(steps, 0, sizeof(Steps));
  for (int n = 1; n < 9; n++) {
    i16* e = (i16*)&steps->even[n]; e[0] = -1;
    for (int i = 1; i < 8; i++) e[i] = (i16)(i < n ? 32768 * i / n - 1 : 32767);
    for (int s = 0; s < n; s++) { i16* t = (i16*)&steps->towards[n][s]; t[0] = -1; for (int i = 1; i < 8; i++) t[i] = (i16)(i >= n ? 32767 : i <= s ? LEAST * i - 1 : 32767 - LEAST * (n - i)); }
  }
}
static void fillRows(Row r, u32 count, int values) { const Eight e = steps->even[values]; for (u32 i = 0; i < count; i++) r[i] = e; }
static Row rowsOf(u32 count, int values) { Row r = take(count * (u32)sizeof(Eight)); const Eight e = steps->even[values]; for (u32 i = 0; i < count; i++) r[i] = e; return r; }

// The coder (rANS): two states of 2^16 and more take turns, so that a symbol does not wait for the one before it. What is read
// first has been written last: the packer keeps everything until the end. The reader may look 16 bytes behind the end.
typedef struct { u32 now, other; const u8* in; } Coder;
OWN Coder coder;
#ifdef ENCODE
OWN u32 *keptStart, *keptAt, *keptEnd; OWN u8* outStart; // bits << 20 | value, or 1 << 31 | (size - 1) << 16 | start
static void startMixed(u8* at, u8* end) { out = outStart = at; outEnd = end; const u32 n = (u32)(end - at) * 8; keptStart = keptAt = take(4 * n); keptEnd = keptStart + n; }
static inline void keep(u32 v) { if (keptAt < keptEnd) *keptAt++ = v; else failed = 1; }
static void endMixed(void) {
  u8* p = outEnd; u32 two[2] = { 1u << 16, 1u << 16 };
#define GIVE() (p -= 2, p[0] = (u8)x, p[1] = (u8)(x >> 8), x >>= 16)
  while (keptAt > keptStart && p > outStart + 16) {
    const u32 v = *--keptAt, turn = (u32)(keptAt - keptStart) & 1; u32 x = two[turn];
    if (v >> 31) { const u32 f = (v >> 16 & 32767) + 1, start = v & 32767; if (x >> 17 >= f) GIVE(); x = ((x / f) << 15) + x % f + start; }
    else { const u32 bits = v >> 20; if (x >> (32 - bits)) GIVE(); x = x << bits | (v & 0xffff); }
    two[turn] = x;
  }
  for (int i = 2; i-- > 0;) { u32 x = two[i]; GIVE(); GIVE(); }
  if (keptAt > keptStart) { failed = 1; return; }
  const u32 size = (u32)(outEnd - p); __builtin_memmove(outStart, p, size); out = outStart + size;
}
#else
static inline u32 stateAt(const u8* p) { return (u32)(p[0] | p[1] << 8) << 16 | p[2] | (u32)p[3] << 8; }
static void startMixed(const u8* from, const u8* end) { inEnd = end; coder.now = coder.other = 1u << 16; coder.in = from + 8; if (coder.in <= end) { coder.now = stateAt(from); coder.other = stateAt(from + 4); } else failed = 1; }
typedef struct { u16 v; } __attribute__((packed, may_alias)) Pair;
static inline __attribute__((always_inline)) void turn(Coder* c, u32 x) { const u32 few = x < 1u << 16; x = few ? x << 16 | ((const Pair*)c->in)->v : x; c->in += few * 2; c->now = c->other; c->other = x; }
#endif
static inline int readTooFar(void) {
#ifdef ENCODE
  return 0;
#else
  return coder.in > inEnd;
#endif
}
// Up to 16 bits that nothing is known about.
static inline __attribute__((always_inline)) u32 direct(Coder* c, int bits, u32 v) {
  (void)c; if (!bits) return 0;
#ifdef ENCODE
  keep((u32)bits << 20 | v);
#else
  v = c->now & ((1u << bits) - 1); turn(c, c->now >> bits);
#endif
  return v;
}
// row: `rows` of them, for the same context seen in different ways; n: how many values there are.
static inline __attribute__((always_inline)) u32 fold(Coder* c, const Row* row, const int rows, const int n, u32 v) {
  Eight r[4], m; for (int i = 0; i < rows; i++) r[i] = *row[i];
  m = rows == 4 ? middle(middle(r[0], r[1]), middle(r[2], r[3])) : rows == 3 ? middle(r[0], middle(r[1], r[2])) : rows == 2 ? middle(r[0], r[1]) : r[0];
  union { Eight m; u16 at[9]; } u; u.m = m; u.at[8] = 32767; (void)c;
#ifdef ENCODE
  const u32 start = (u16)(u.at[v] + 1), size = (u16)(u.at[v + 1] + 1) - start; if (v >= (u32)n || !size || size > 32768) { failed = 1; return 0; }
  keep(1u << 31 | (size - 1) << 16 | start);
#else
  const u32 low = c->now & 32767; v = (u32)BELOW(m, low);
  const u32 start = (u16)(u.at[v] + 1); turn(c, ((u16)(u.at[v + 1] + 1) - start) * (c->now >> 15) + low - start);
#endif
  const Eight t = steps->towards[n][v];
  for (int i = 0; i < rows; i++) *row[i] = r[i] + ((t - r[i]) >> STEP);
  return v;
}
// n: a constant, so that each gets code of its own.
static inline __attribute__((always_inline)) u32 one(Coder* z, Row a, int n, u32 v) { return fold(z, &a, 1, n, v); }
static inline __attribute__((always_inline)) u32 two(Coder* z, Row a, Row b, int n, u32 v) { const Row r[2] = { a, b }; return fold(z, r, 2, n, v); }
static inline __attribute__((always_inline)) u32 three(Coder* z, Row a, Row b, Row c, int n, u32 v) { const Row r[3] = { a, b, c }; return fold(z, r, 3, n, v); }
static inline __attribute__((always_inline)) u32 four(Coder* z, Row a, Row b, Row c, Row d, int n, u32 v) { const Row r[4] = { a, b, c, d }; return fold(z, r, 4, n, v); }

// ---- For anything else: tables that find their row by a hash of the context ----
#define CONTEXTS 4
#define MIX2(a, b) ((u32)(a) * 0x2c1b3c6du + (u32)(b) * 0x297a2d39u)
#define MIX3(a, b, c) (MIX2(a, b) ^ (u32)(c) * 0x1b56c4e9u)
OWN Row tables; OWN u32 down;
static void startMixer(u32 bytes) { int b = 28 - __builtin_clz(bytes | 1 << 16); if (b > 12) b = 12; down = 32 - (u32)b; startSteps(); tables = rowsOf(4u << b, 8); }
static inline u32 mixedDirect(int bits, u32 v) { return direct(&coder, bits, v); }
// chance: of a one, in 1/65536
static inline u32 mixedBit(u32 chance, u32 bit) {
  const u32 one = chance >> 1;
#ifdef ENCODE
  keep(1u << 31 | ((bit ? one : 32768 - one) - 1) << 16 | (bit ? 0 : one));
#else
  const u32 low = coder.now & 32767; bit = low < one; turn(&coder, (bit ? one : 32768 - one) * (coder.now >> 15) + low - (bit ? 0 : one));
#endif
  return bit;
}
static __attribute__((noinline)) u32 mixed(int kind, int bits, const u32* contexts, int choice, u32 value) {
  u32 h[4], symbol = 0; (void)choice;
  for (int k = 0; k < 4; k++) { u32 x = (contexts[k] + (u32)kind * 0x9e3779b1u) * 0x9e3779b1u; x ^= x >> 15; h[k] = x * 0x85ebca6bu; }
  for (;;) {
    const int count = bits % 3 ? bits % 3 : 3; bits -= count; Row r[4]; for (u32 k = 0; k < 4; k++) r[k] = tables + ((h[k] >> down) + (k << (32 - down)));
    const u32 s = fold(&coder, r, 4, 8, value >> bits & ((1u << count) - 1)); symbol = symbol << count | s;
    if (!bits) return symbol;
    for (int k = 0; k < 4; k++) { h[k] = (h[k] ^ h[k] >> 13) * 0x2c1b3c6du + (s + 1) * 0x9e3779b1u; h[k] ^= h[k] >> 16; }
  }
}
static inline u32 field(int kind, int bits, u32 v, u32 a, u32 b, u32 c, u32 d, int choice) {
  const u32 x[4] = { MIX2(1, a), MIX3(5, a, b), MIX3(6, a, c), MIX3(MIX2(7, a), b, c) }; (void)d;
  return mixed(kind, bits, x, choice, v);
}
