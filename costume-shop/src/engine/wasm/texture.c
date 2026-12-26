// ---- ASTC textures ----
// Included by pack.c. A block is taken apart into its fields (Khronos Data Format Specification, "ASTC Compressed Texture
// Image Format"); each is coded with what the blocks to the left and above, and a similar texture, say about it. Blocks
// that this does not give back exactly are written as they are.
typedef struct { u64 lo, hi; } Bits;
static inline u32 getBits(const Bits* b, int at, int n) {
  if (!n) return 0;
  const u64 v = at >= 64 ? b->hi >> (at - 64) : at ? b->lo >> at | b->hi << (64 - at) : b->lo;
  return (u32)v & ((1u << n) - 1);
}
static inline void setBits(Bits* b, int at, int n, u32 v) {
  if (!n) return;
  if (at >= 64) b->hi |= (u64)v << (at - 64); else { b->lo |= (u64)v << at; if (at + n > 64) b->hi |= (u64)v >> (64 - at); }
}
static const u16 LEVELS[21] = { 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128, 160, 192, 256 };
typedef struct {
  u8 bits[21], base[21], symbolBits[21]; // a level is base * 2^bits
  u8 colour[21][256], rank[21][256], symbol[21][256], weight[12][32];
  u8 trits[256][5], quints[128][3], ofTrits[243], ofQuints[125];
  u8 closest[21][256]; // the rank whose value is next to this one
  u8 noise[520], grid[13][13][12];
} Astc;
OWN Astc* astc;
static inline int sizeOf(int v) { return v < 0 ? -v : v; }
static void startAstc(void) {
  Astc* a = astc = take(sizeof(Astc));
  for (int T = 0; T < 256; T++) { // of equal spellings the encoders take the highest
    u8* t = a->trits[T]; int C;
    if ((T >> 2 & 7) == 7) { C = (T >> 5 & 7) << 2 | (T & 3); t[4] = t[3] = 2; }
    else { C = T & 31; if ((T >> 5 & 3) == 3) { t[4] = 2; t[3] = T >> 7 & 1; } else { t[4] = T >> 7 & 1; t[3] = T >> 5 & 3; } }
    if ((C & 3) == 3) { t[2] = 2; t[1] = C >> 4 & 1; t[0] = (C >> 3 & 1) << 1 | ((C >> 2 & 1) & ~(C >> 3 & 1)); }
    else if ((C >> 2 & 3) == 3) { t[2] = t[1] = 2; t[0] = C & 3; }
    else { t[2] = C >> 4 & 1; t[1] = C >> 2 & 3; t[0] = (C >> 1 & 1) << 1 | ((C & 1) & ~(C >> 1 & 1)); }
    a->ofTrits[t[0] + 3 * t[1] + 9 * t[2] + 27 * t[3] + 81 * t[4]] = (u8)T;
  }
  for (int Q = 0; Q < 128; Q++) {
    u8* q = a->quints[Q]; int C;
    if ((Q >> 1 & 3) == 3 && !(Q >> 5 & 3)) { const int z = ~Q & 1; q[2] = (Q & 1) << 2 | (Q >> 4 & z) << 1 | (Q >> 3 & z); q[1] = q[0] = 4; }
    else {
      if ((Q >> 1 & 3) == 3) { q[2] = 4; C = (Q >> 3 & 3) << 3 | (~(Q >> 5) & 3) << 1 | (Q & 1); } else { q[2] = Q >> 5 & 3; C = Q & 31; }
      if ((C & 7) == 5) { q[1] = 4; q[0] = C >> 3 & 3; } else { q[1] = C >> 3 & 3; q[0] = C & 7; }
    }
    a->ofQuints[q[0] + 5 * q[1] + 25 * q[2]] = (u8)Q;
  }
  for (int r = 0; r < 21; r++) {
    const int l = LEVELS[r]; int b = 0, k = l;
    while (!(k & 1) && k > 1) { k >>= 1; b++; }
    a->bits[r] = b; a->base[r] = k; a->symbolBits[r] = 32 - __builtin_clz(l - 1);
    for (int s = 0; s < l; s++) {
      int v = 0;
      if (k == 1) { int have = 0; while (have < 8) { v = v << b | s; have += b; } v >>= have - 8; }
      else {
        static const u8 C3[7] = { 0, 204, 93, 44, 22, 11, 5 }, C5[6] = { 0, 113, 54, 26, 13, 6 };
        const int low = s & ((1 << b) - 1), D = s >> b, A = low & 1 ? 511 : 0, x = low >> 1; int B = 0;
        if (!b) v = D * (k == 3 ? 127 : 63);
        else {
          if (k == 3) B = b == 2 ? x * 0x116 : b == 3 ? x << 7 | x << 2 | x : b == 4 ? x << 6 | x : b == 5 ? x << 5 | x >> 2 : b == 6 ? x << 4 | x >> 4 : 0;
          else B = b == 2 ? x * 0x10c : b == 3 ? x << 7 | x << 1 | x >> 1 : b == 4 ? x << 6 | x >> 1 : b == 5 ? x << 5 | x >> 3 : 0;
          v = (D * (k == 3 ? C3[b] : C5[b]) + B) ^ A; v = (A & 0x80) | v >> 2;
        }
      }
      a->colour[r][s] = (u8)v;
    }
    // Symbols in the order of the values they stand for.
    for (int s = 0; s < l; s++) {
      int rank = 0;
      for (int t = 0; t < l; t++) rank += a->colour[r][t] < a->colour[r][s] || (a->colour[r][t] == a->colour[r][s] && t < s);
      a->rank[r][s] = (u8)rank; a->symbol[r][rank] = (u8)s;
    }
    for (int v = 0; v < 256; v++) { int best = 0; for (int k_ = 1; k_ < l; k_++) if (sizeOf(a->colour[r][a->symbol[r][k_]] - v) < sizeOf(a->colour[r][a->symbol[r][best]] - v)) best = k_; a->closest[r][v] = (u8)best; }
    if (r < 12) for (int q = 0; q < l; q++) a->weight[r][q] = (u8)((q * 64 + (l - 1) / 2) / (l - 1));
  }
  for (int from = 2; from < 13; from++) for (int to = 2; to < 13; to++) for (int i = 0; i < from; i++) a->grid[from][to][i] = (u8)((i * (to - 1) + (from - 1) / 2) / (from - 1));
  for (int i = 0; i < 520; i++) a->noise[i] = (u8)(i > 160 ? 7 : i > 100 ? 6 : i > 64 ? 5 : i > 40 ? 4 : i > 24 ? 3 : i > 12 ? 2 : i > 4);
}
static inline int sequenceBits(int n, int r) { return n * astc->bits[r] + (astc->base[r] == 3 ? (8 * n + 4) / 5 : astc->base[r] == 5 ? (7 * n + 2) / 3 : 0); }
// Five trits or three quints share 8 or 7 bits, spread between the lower bits of their symbols.
static const u8 TRITS_AT[6] = { 0, 2, 4, 5, 7, 8 }, QUINTS_AT[4] = { 0, 3, 5, 7 };
// Symbols are given by rank.
static void writeSequence(Bits* to, int at, int n, int r, const u8* ranks) {
  const int b = astc->bits[r], k = astc->base[r], end = at + sequenceBits(n, r); const u8* symbol = astc->symbol[r]; const u32 mask = (1u << b) - 1;
  if (k == 1) { for (int i = 0; i < n; i++, at += b) { const u64 s = symbol[ranks[i]]; if (at < 64) { to->lo |= s << at; if (at + b > 64) to->hi |= s >> (64 - at); } else to->hi |= s << (at - 64); } return; }
  const int per = k == 3 ? 5 : 3; const u8* parts = k == 3 ? TRITS_AT : QUINTS_AT;
  for (int i = 0; i < n; i += per) {
    u32 s[5] = { 0 }; const int have = n - i < per ? n - i : per; for (int j = 0; j < have; j++) s[j] = symbol[ranks[i + j]];
    const u32 t = k == 3 ? astc->ofTrits[(s[0] >> b) + 3 * (s[1] >> b) + 9 * (s[2] >> b) + 27 * (s[3] >> b) + 81 * (s[4] >> b)] : astc->ofQuints[(s[0] >> b) + 5 * (s[1] >> b) + 25 * (s[2] >> b)];
    u64 all = 0; int used = 0;
    for (int j = 0; j < per; j++) { const int w = parts[j + 1] - parts[j]; all |= (u64)(s[j] & mask) << used; used += b; all |= (u64)(t >> parts[j] & ((1u << w) - 1)) << used; used += w; }
    if (used > end - at) { used = end - at; all &= (1ull << used) - 1; }
    if (at < 64) { to->lo |= all << at; if (at + used > 64) to->hi |= all >> (64 - at); } else to->hi |= all << (at - 64);
    at += used;
  }
}
static inline u64 reversed(u64 v) {
  v = (v >> 1 & 0x5555555555555555ull) | (v & 0x5555555555555555ull) << 1; v = (v >> 2 & 0x3333333333333333ull) | (v & 0x3333333333333333ull) << 2;
  v = (v >> 4 & 0x0f0f0f0f0f0f0f0full) | (v & 0x0f0f0f0f0f0f0f0full) << 4; return __builtin_bswap64(v);
}
static void readSequence(const Bits* from, int at, int n, int r, u8* ranks) {
  const int b = astc->bits[r], k = astc->base[r], end = at + sequenceBits(n, r); const u8* rank = astc->rank[r]; const u32 mask = (1u << b) - 1;
#define FROM(at) ((at) >= 64 ? from->hi >> ((at) - 64) : (at) ? from->lo >> (at) | from->hi << (64 - (at)) : from->lo)
  if (k == 1) { for (int i = 0; i < n; i++, at += b) ranks[i] = rank[(u32)FROM(at) & mask]; return; }
  const int per = k == 3 ? 5 : 3; const u8* parts = k == 3 ? TRITS_AT : QUINTS_AT;
  for (int i = 0; i < n; i += per) {
    const int have = n - i < per ? n - i : per, whole = per * b + parts[per], used = whole < end - at ? whole : end - at; u64 all = FROM(at) & ((1ull << used) - 1); u32 s[5], t = 0; at += used;
    for (int j = 0; j < per; j++) { const int w = parts[j + 1] - parts[j]; s[j] = (u32)all & mask; all >>= b; t |= ((u32)all & ((1u << w) - 1)) << parts[j]; all >>= w; }
    for (int j = 0; j < have; j++) ranks[i + j] = rank[(u32)(k == 3 ? astc->trits[t][j] : astc->quints[t][j]) << b | s[j]];
  }
}
typedef struct {
  int known, mode, parts, seed, ends[4], colours, colourLevels, weightLevels, width, height, dual, plane, weights;
  int rough;                             // how far the weights were from what the ones before say, on average
  u8 colour[24], value[24], weight[64];  // colours: rank and value
  u8 hit[24]; i8 miss[24];               // how each colour was given
#ifdef ENCODE
  int kept;
#endif
} Block;
typedef struct { int end[2][4]; } Line;

static int readMode(Block* o, int m) {
  const int A = m >> 5 & 3, B = m >> 7 & 3; int R, W, H, dual = m >> 10 & 1, high = m >> 9 & 1;
  o->mode = m;
  if ((m & 0x1ff) == 0x1fc || !(m & 15)) return 0;
  if (m & 3) {
    R = (m & 3) << 1 | (m >> 4 & 1);
    switch (m >> 2 & 3) {
      case 0: W = B + 4; H = A + 2; break;
      case 1: W = B + 8; H = A + 2; break;
      case 2: W = A + 2; H = B + 8; break;
      default: if (m >> 8 & 1) { W = (B & 1) + 2; H = A + 2; } else { W = A + 2; H = (B & 1) + 6; }
    }
  } else {
    R = (m >> 2 & 3) << 1 | (m >> 4 & 1);
    if (B == 0) { W = 12; H = A + 2; } else if (B == 1) { W = A + 2; H = 12; }
    else if (B == 2) { W = A + 6; H = (m >> 9 & 3) + 6; dual = high = 0; }
    else if (A == 0) { W = 6; H = 10; } else if (A == 1) { W = 10; H = 6; } else return 0;
  }
  if (R < 2) return 0;
  o->weightLevels = (high ? 6 : 0) + R - 2; o->width = W; o->height = H; o->dual = dual; o->weights = W * H << dual;
  if (o->weights > 64) return 0;
  const int bits = sequenceBits(o->weights, o->weightLevels);
  return bits >= 24 && bits <= 96;
}
// Where the fields lie, once mode, parts and the kinds of ends are known.
static int layOut(Block* o) {
  int same = 1, least = 3; o->colours = 0;
  for (int i = 0; i < o->parts; i++) { o->colours += ((o->ends[i] >> 2) + 1) * 2; if (o->ends[i] != o->ends[0]) same = 0; if (o->ends[i] >> 2 < least) least = o->ends[i] >> 2; }
  if (o->colours > 18 || (o->parts == 4 && o->dual)) return -1;
  const int extra = same ? 0 : 3 * o->parts - 4, room = 128 - (o->parts > 1 ? 29 : 17) - sequenceBits(o->weights, o->weightLevels) - extra - (o->dual ? 2 : 0);
  o->colourLevels = -1;
  for (int r = 20; r >= 4; r--) if (sequenceBits(o->colours, r) <= room) { o->colourLevels = r; break; }
  return o->colourLevels < 0 ? -1 : extra << 2 | least;
}
static Bits joinBlock(const Block* o, int form) {
  Bits b = { 0, 0 }, w = { 0, 0 }; const int extra = form >> 2, least = form & 3, top = 128 - sequenceBits(o->weights, o->weightLevels);
  setBits(&b, 0, 11, (u32)o->mode); setBits(&b, 11, 2, (u32)o->parts - 1);
  if (o->parts == 1) setBits(&b, 13, 4, (u32)o->ends[0]);
  else {
    setBits(&b, 13, 10, (u32)o->seed);
    if (!extra) setBits(&b, 23, 6, (u32)o->ends[0] << 2);
    else {
      u32 z = 0;
      for (int i = 0; i < o->parts; i++) z |= (u32)((o->ends[i] >> 2) - least) << i | (u32)(o->ends[i] & 3) << (o->parts + 2 * i);
      setBits(&b, 23, 6, (z & 15) << 2 | (u32)(least + 1)); setBits(&b, top - extra, extra, z >> 4);
    }
  }
  if (o->dual) setBits(&b, top - extra - 2, 2, (u32)o->plane);
  writeSequence(&b, o->parts > 1 ? 29 : 17, o->colours, o->colourLevels, o->colour);
  writeSequence(&w, 0, o->weights, o->weightLevels, o->weight);
  b.lo |= reversed(w.hi); b.hi |= reversed(w.lo);
  return b;
}
// The fields of a block; 0: it is of another kind.
static int splitBlock(const Bits* b, Block* o) {
  if (!readMode(o, (int)getBits(b, 0, 11))) return 0;
  const int top = 128 - sequenceBits(o->weights, o->weightLevels); int extra = 0;
  o->parts = (int)getBits(b, 11, 2) + 1; o->seed = 0; o->plane = 0;
  if (o->parts == 1) o->ends[0] = (int)getBits(b, 13, 4);
  else {
    const u32 f = getBits(b, 23, 6); o->seed = (int)getBits(b, 13, 10);
    if (!(f & 3)) for (int i = 0; i < o->parts; i++) o->ends[i] = (int)f >> 2;
    else {
      extra = 3 * o->parts - 4; const u32 z = f >> 2 | getBits(b, top - extra, extra) << 4;
      for (int i = 0; i < o->parts; i++) o->ends[i] = (int)(((f & 3) - 1 + (z >> i & 1)) << 2 | (z >> (o->parts + 2 * i) & 3));
    }
  }
  if (o->dual) o->plane = (int)getBits(b, top - extra - 2, 2);
  const int form = layOut(o);
  if (form < 0) return 0;
  readSequence(b, o->parts > 1 ? 29 : 17, o->colours, o->colourLevels, o->colour);
  const Bits w = { reversed(b->hi), reversed(b->lo) };
  readSequence(&w, 0, o->weights, o->weightLevels, o->weight);
  for (int j = 0; j < o->colours; j++) o->value[j] = astc->colour[o->colourLevels][astc->symbol[o->colourLevels][o->colour[j]]];
  return 1;
}
#ifdef ENCODE
// Whether the fields give the same bits again.
static int exactBlock(const Bits* b, Block* o) {
  if (!splitBlock(b, o)) return 0;
  const Bits again = joinBlock(o, layOut(o));
  return again.lo == b->lo && again.hi == b->hi;
}
#endif
static inline int byteOf(int v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
static inline void setLine(Line* l, int a, int b, int c, int d, int e, int f, int g, int h) {
  const int v[8] = { a, b, c, d, e, f, g, h }; for (int i = 0; i < 8; i++) l->end[i >> 2][i & 3] = byteOf(v[i]);
}
static inline void takeBit(int* a, int* b) { *b = *b >> 1 | (*a & 0x80); *a = *a >> 1 & 0x3f; if (*a & 0x20) *a -= 0x40; }
static void linesOf(const Block* o, Line* l) {
  const u8* from = o->value;
  for (int p = 0; p < o->parts; p++, l++) {
    const int c = o->ends[p], n = ((c >> 2) + 1) * 2; int v[8] = { 0 };
    for (int i = 0; i < n; i++) v[i] = *from++;
    switch (c) {
      case 0: setLine(l, v[0], v[0], v[0], 255, v[1], v[1], v[1], 255); break;
      case 1: { const int a = v[0] >> 2 | (v[1] & 0xc0), b = a + (v[1] & 63); setLine(l, a, a, a, 255, b, b, b, 255); break; }
      case 4: setLine(l, v[0], v[0], v[0], v[2], v[1], v[1], v[1], v[3]); break;
      case 5: { takeBit(&v[1], &v[0]); takeBit(&v[3], &v[2]); const int b = v[0] + v[1]; setLine(l, v[0], v[0], v[0], v[2], b, b, b, v[2] + v[3]); break; }
      case 6: case 10: setLine(l, v[0] * v[3] >> 8, v[1] * v[3] >> 8, v[2] * v[3] >> 8, c == 10 ? v[4] : 255, v[0], v[1], v[2], c == 10 ? v[5] : 255); break;
      case 8: case 12: {
        const int x = c == 12 ? v[6] : 255, y = c == 12 ? v[7] : 255;
        if (v[1] + v[3] + v[5] >= v[0] + v[2] + v[4]) setLine(l, v[0], v[2], v[4], x, v[1], v[3], v[5], y);
        else setLine(l, (v[1] + v[5]) >> 1, (v[3] + v[5]) >> 1, v[5], y, (v[0] + v[4]) >> 1, (v[2] + v[4]) >> 1, v[4], x);
        break;
      }
      case 9: case 13: {
        int x = 255, y = 255;
        takeBit(&v[1], &v[0]); takeBit(&v[3], &v[2]); takeBit(&v[5], &v[4]);
        if (c == 13) { takeBit(&v[7], &v[6]); x = v[6]; y = v[6] + v[7]; }
        const int r = v[0] + v[1], g = v[2] + v[3], b = v[4] + v[5];
        if (v[1] + v[3] + v[5] >= 0) setLine(l, v[0], v[2], v[4], x, r, g, b, y);
        else setLine(l, (r + b) >> 1, (g + b) >> 1, b, y, (v[0] + v[4]) >> 1, (v[2] + v[4]) >> 1, v[4], x);
        break;
      }
      default: setLine(l, 0, 0, 0, 255, 255, 255, 255, 255); // high dynamic range: only a guess
    }
  }
}

// ---- The models ----
// The rows for the weights with a number of levels, one kind after the other.
enum { W_FLAT = 0, W_ACROSS = 512, W_DOWN = 1024, W_BOTH = 1536, W_SAME_LEVEL = 2048, W_SIDE_BY = 3072, W_CLOSE = 5120, W_SLOPE = 7168, W_FINE = 9216, W_SAME_FINE = 13312, WEIGHT_ROWS = 13568 };
typedef struct {
  Row weights[12];
  Row how, mode, recent, parts, seed, ends, plane, far, raw, hits, bits, sign, top;
  int lately[64], begun[12];
} Fields;
OWN Fields* fields;
static void startFields(void) {
  Fields* f = fields = take(sizeof(Fields)); __builtin_memset(f, 0, sizeof(Fields));
  f->how = rowsOf(1024, 6); f->mode = rowsOf(16 * 4, 5); f->recent = rowsOf(9, 8); f->parts = rowsOf(125 + 64, 4); f->seed = rowsOf(4, 4); f->ends = rowsOf(17 * 17 * 5 + 2 * 17 * 4 * 5, 4); f->plane = rowsOf(5, 4);
  f->far = rowsOf(9, 8); f->raw = rowsOf(16 * 2 + 16 * 1, 8); f->hits = rowsOf(800 + 1024 + 1600, 4); f->bits = rowsOf(2048 + 2048 + 256, 8); f->sign = rowsOf(144 + 216, 2); f->top = rowsOf(8, 4);
  for (int r = 0; r < 12; r++) f->weights[r] = take(WEIGHT_ROWS * (u32)sizeof(Eight));
}
// They begin with the first block that has this number of levels.
static Row weightsOf(int r) {
  Row w = fields->weights[r]; if (fields->begun[r]) return w;
  const int l = LEVELS[r], shift = l <= 8 ? 0 : l <= 16 ? 1 : 2, n = l >> shift; fields->begun[r] = 1;
  fillRows(w, W_SAME_LEVEL, n); fillRows(w + W_SAME_LEVEL, 32 * (u32)l, n); fillRows(w + W_SIDE_BY, 64 * (u32)l, n); fillRows(w + W_CLOSE, 64 * (u32)l, n); fillRows(w + W_SLOPE, 64 * (u32)l, n);
  if (shift) { fillRows(w + W_FINE, W_SAME_FINE - W_FINE, 1 << shift); fillRows(w + W_SAME_FINE, WEIGHT_ROWS - W_SAME_FINE, 1 << shift); }
  return w;
}
// ---- Colours ----
static inline int lengthIn(int v) { return v ? 32 - __builtin_clz((u32)v) : 0; } // in bits
static inline int alike(const Block* a, const Block* b) { return a->known && b->known && a->parts == b->parts && a->ends[0] == b->ends[0] && a->colours == b->colours; }
// Mostly a colour keeps its distance to the block beside or above, or to a similar texture; or how far it is from there.
static void codeColours(Block* o, const Block* left, const Block* up, const Block* twin, const Block* twinLeft, const Block* twinUp) {
  Coder now = coder, *z = &now;
  static const u8 GAPS[64] = { 1, 1, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6 };
  const int r = o->colourLevels, levels = LEVELS[r], single = o->parts == 1, hasT = twin && alike(o, twin) , coarse = r > 16 ? 3 : r > 12 ? 2 : r > 8 ? 1 : 0;
  const int hasL = single && left->known && left->parts == 1 && left->ends[0] == o->ends[0], hasU = single && up->known && up->parts == 1 && up->ends[0] == o->ends[0];
  const int leftT = hasT && hasL && twinLeft->known && twinLeft->parts == 1 && twinLeft->ends[0] == o->ends[0], upT = hasT && hasU && twinUp->known && twinUp->parts == 1 && twinUp->ends[0] == o->ends[0];
  const u8 *closest = astc->closest[r]; int part = 0, first = 0, next = ((o->ends[0] >> 2) + 1) * 2, last = 0, before = 0;
  for (int j = 0; j < o->colours; j++) {
    if (j == next) { first = next; part++; next += ((o->ends[part] >> 2) + 1) * 2; }
    // The channel before this one, of the same end: in the kinds 6 and 10 there is a colour and by how much the other end is darker.
    const int q = j - first, kind = o->ends[part], back = kind == 6 || kind == 10 ? (q == 1 || q == 2) : q >= 2 ? 2 : 0, base = back ? o->value[j - back] : 0;
    int likely[3], n = 0, mean;
#define LIKELY(v) { const int k = closest[byteOf(v)]; if (n < 1 || likely[0] != k) if (n < 2 || likely[1] != k) if (n < 3) likely[n++] = k; }
    if (hasT) {
      const int g = twin->value[j], byLeft = leftT ? g + left->value[j] - twinLeft->value[j] : 0, byUp = upT ? g + up->value[j] - twinUp->value[j] : 0, inside = back ? g + base - twin->value[j - back] : g;
      if (leftT) LIKELY(byLeft) if (upT) LIKELY(byUp) LIKELY(inside) LIKELY(g)
      mean = leftT && upT ? (byLeft + byUp) / 2 : leftT ? byLeft : upT ? byUp : inside;
    } else {
      const int byLeft = hasL ? left->value[j] + (back ? base - left->value[j - back] : 0) : 0, byUp = hasU ? up->value[j] + (back ? base - up->value[j - back] : 0) : 0;
      const int inside = !j ? 128 : back ? base : o->value[j - 1];
      if (hasL) LIKELY(byLeft) if (hasU) LIKELY(byUp) if (hasL && back) LIKELY(left->value[j]) if (hasU) LIKELY(up->value[j]) if (!n) LIKELY(inside)
      mean = hasL && hasU ? (byLeft + byUp) / 2 : hasL ? byLeft : hasU ? byUp : inside;
    }
    const int m = closest[byteOf(mean)], gap = n > 1 ? sizeOf(likely[0] - likely[1]) : 0, apart = n < 2 ? 0 : gap > 63 ? 7 : GAPS[gap], place = q > 3 ? 3 : q;
    const int a = hasL ? left->hit[j] : 4, b = hasU ? up->hit[j] : 4; int v = o->colour[j];
    u32 hit = 3; for (int i = n; i-- > 0;) if (likely[i] == v) hit = (u32)i;
    hit = three(z, &fields->hits[(((a * 5 + b) * 4 + last) * 4 + before) * 2 + hasT], &fields->hits[800 + (((apart * 4 + place) * 4 + coarse) * 4 + last) * 2 + hasT],
      &fields->hits[1824 + (((apart * 5 + a) * 5 + b) * 4 + place) * 2 + hasT], 4, hit);
    int d = 0;
    if (hit < 3) { if (hit >= (u32)n) { failed = 1; return; } v = likely[hit]; d = v - m; }
    else {
      const int l = hasL ? sizeOf(left->miss[j]) : 0, u = hasU ? sizeOf(up->miss[j]) : 0, p = j ? sizeOf(o->miss[j - 1]) : 0, pp = q >= 2 ? sizeOf(o->miss[j - 2]) : 0, much = 2 * p + pp;
#define BITS(have, v) ((have) ? lengthIn(v) > 6 ? 6 : lengthIn(v) : 7)
      const int bl = BITS(hasL, l), bu = BITS(hasU, u), bp = BITS(j, p), bb = BITS(q >= 2, pp), active = much < 3 ? much > 0 : lengthIn(much / 3) + 1;
      d = v - m; if (d < 0) d += levels; if (d >= levels - (levels >> 1)) d -= levels; // around the circle
      int size = sizeOf(d), bits = lengthIn(size); if (bits > 7) bits = 7;
      bits = (int)three(z, &fields->bits[((bl * 8 + bu) * 8 + bp) * 4 + place], &fields->bits[2048 + ((bp * 8 + bb) * 8 + apart) * 4 + place], &fields->bits[4096 + ((active > 7 ? 7 : active) * 8 + apart) * 4 + coarse], 8, (u32)bits);
      if (bits) {
#define LEANS(have, v) ((have) && (v) ? 1 + ((v) < 0) : 0)
        const int sl = LEANS(hasL, left->miss[j]), su = LEANS(hasU, up->miss[j]), sp = LEANS(j, o->miss[j - 1]), sb = LEANS(q >= 2, o->miss[j - 2]);
        const u32 minus = two(z, &fields->sign[((sb * 3 + sp) * 8 + bits) * 2 + (likely[0] < m)], &fields->sign[144 + ((sl * 3 + su) * 3 + sb) * 8 + bits], 2, d < 0);
        // The highest bit is known, but for the largest: 64 and more.
        const int plain = bits == 7 ? 7 : bits - 1, over = 1 << (bits - 1);
        if (plain == 1) size = over + (int)one(z, &fields->top[0], 2, (u32)(size - over));
        else if (plain) { const u32 rest = (u32)(size - over), high = one(z, &fields->top[bits], 4, rest >> (plain - 2)); size = over + (int)(high << (plain - 2) | direct(z, plain - 2, rest & ((1u << (plain - 2)) - 1))); }
        else size = 1;
        d = minus ? -size : size;
      } else d = 0;
      v = m + d; if (v < 0) v += levels; if (v >= levels) v -= levels;
      if (v < 0 || v >= levels) { failed = 1; return; }
    }
    o->colour[j] = (u8)v; o->value[j] = astc->colour[r][astc->symbol[r][v]]; o->hit[j] = (u8)hit; o->miss[j] = (i8)(d < -127 ? -127 : d > 127 ? 127 : d);
    before = last; last = (int)hit;
  }
  coder = now;
}

// ---- Weights ----
#define gridAt(i, from, to) astc->grid[from][to][i] // the point of the other grid that is there
#define VALUES(n) (n == 2 ? 2 : n == 3 ? 3 : n == 4 ? 4 : n == 5 ? 5 : n == 6 ? 6 : 8)
static inline __attribute__((always_inline)) void planeOf(Block* o, Row m, const int n, const int sh, int p, u8 (*g)[16], const u8 (*like)[12], int seen, int* roughAt, int* offAt) {
  Coder now = coder, *z = &now;
  const int W = o->width, H = o->height, planes = 1 + o->dual, top = LEVELS[o->weightLevels] - 1, unit = 512 / (top + 1); int rough = *roughAt, off = *offAt, noise = astc->noise[rough]; const u8* noises = astc->noise; // known one weight early, so that nothing waits for it
  for (int y = 0; y < H; y++) {
    u8 *w = &g[y + 2][2], *to = &o->weight[y * W * planes + p]; const u8 *u = &g[y + 1][2], *uu = &g[y][2]; int a = w[-1], aa = w[-2], c = u[-1], b = u[0];
    for (int x = 0; x < W; x++, to += planes) {
      const int d = u[x + 1]; int plane = a + b - c, v = *to; plane = plane < 0 ? 0 : plane > top ? top : plane; const int nextNoise = noises[rough];
#define NEARER(z) ((z) - base < -1 ? 0 : (z) - base > 4 ? 6 : (z) - base + 1)
      if (like) {
        const int s = like[y][x], da = x ? a - like[y][x - 1] : 0, db = y ? b - like[y - 1][x] : 0, sum = da + db, by = s + (x && y ? sum >> 1 : sum), near = by < 0 ? 0 : by > top ? top : by;
        const int much = off > 40 ? 7 : off > 24 ? 6 : off > 14 ? 5 : off > 8 ? 4 : off > 4 ? 3 : off > 2 ? 2 : off > 0, j = y * W + x, start = j < 2 ? j : j < 6 ? 2 : 3, side = sum < -3 ? 0 : sum > 3 ? 7 : sum + 4;
        v = (int)four(z, &m[W_SAME_LEVEL + (s * 8 + much) * 4 + start], &m[W_CLOSE + (near * 8 + (plane >> sh)) * 8 + much], &m[W_BOTH + ((s >> sh) * 8 + (a >> sh)) * 8 + (b >> sh)], &m[W_SIDE_BY + (s * 8 + side) * 8 + much], n, (u32)v >> sh) << sh | (v & ((1 << sh) - 1));
        if (sh) { const int base = v >> sh << sh; v = base | (int)two(z, &m[W_SAME_FINE + (NEARER(s) * 8 + NEARER(near)) * 4 + (much >> 1)], &m[W_FINE + ((NEARER(a) * 8 + NEARER(b)) * 8 + NEARER(plane)) * 8 + (v >> sh)], 1 << sh, (u32)(v - base)); }
        off = (off * 3 >> 2) + sizeOf(v - s) * 48 / (top + 1);
      } else {
        const int at = (!x) | (!y) << 1;
        v = (int)four(z, &m[W_FLAT + ((a >> sh) * 8 + (b >> sh)) * 8 + noise], &m[W_SLOPE + (plane * 8 + noise) * 8 + (at ? at + seen : 0)], &m[W_ACROSS + ((a >> sh) * 8 + (aa >> sh)) * 8 + (d >> sh)], &m[W_DOWN + ((b >> sh) * 8 + (uu[x] >> sh)) * 8 + (c >> sh)], n, (u32)v >> sh) << sh | (v & ((1 << sh) - 1));
        if (sh) { const int base = v >> sh << sh; v = base | (int)one(z, &m[W_FINE + ((NEARER(a) * 8 + NEARER(b)) * 8 + NEARER(plane)) * 8 + (v >> sh)], 1 << sh, (u32)(v - base)); }
      }
      rough = (rough * 7 + sizeOf(v - plane) * unit) >> 3; noise = nextNoise; w[x] = (u8)v; *to = (u8)v; aa = a; a = v; c = b; b = d;
    }
    w[W] = w[W - 1];
  }
  *roughAt = rough; *offAt = off; coder = now;
}
static void codeWeights(Block* o, const Block* left, const Block* up, const Block* twin) {
  const int r = o->weightLevels, top = LEVELS[r] - 1, W = o->width, H = o->height, planes = 1 + o->dual, hasL = left->known && left->parts == 1 && o->parts == 1, hasU = up->known && up->parts == 1 && o->parts == 1;
  Row m = weightsOf(r); const u8 *lv = astc->weight[hasL ? left->weightLevels : 0], *uv = astc->weight[hasU ? up->weightLevels : 0]; int rough = ((left->known ? left->rough : 32) + (up->known ? up->rough : 32)) >> 1, off = 0;
#define LEVEL(of, value, w) (of->weightLevels == r ? (w) : (u8)((value[w] * top + 32) >> 6))
  int against = 0; const int hasT = twin && twin->known;
  if (hasT) { Line A[4], B[4]; int dot = 0; linesOf(o, A); linesOf(twin, B); for (int c = 0; c < 4; c++) dot += (A[0].end[1][c] - A[0].end[0][c]) * (B[0].end[1][c] - B[0].end[0][c]); against = dot < 0; }
  for (int p = 0; p < planes; p++) {
    u8 g[14][16], like[12][12];
    if (hasL) for (int y = 0; y < H; y++) { const u8 w = left->weight[((gridAt(y, H, left->height) + 1) * left->width - 1) * (1 + left->dual) + (p & left->dual)], v = LEVEL(left, lv, w); g[y + 2][0] = g[y + 2][1] = v; }
    if (hasU) for (int x = 0; x < W; x++) { const u8 w = up->weight[((up->height - 1) * up->width + gridAt(x, W, up->width)) * (1 + up->dual) + (p & up->dual)], v = LEVEL(up, uv, w); g[0][x + 2] = g[1][x + 2] = v; }
    // Without a neighbour: as the other one begins, or the middle.
    if (!hasL) { const u8 v = hasU ? g[1][2] : (u8)(top >> 1); for (int y = 0; y < H; y++) g[y + 2][0] = g[y + 2][1] = v; }
    if (!hasU) { const u8 v = hasL ? g[2][1] : (u8)(top >> 1); for (int x = 0; x < W; x++) g[0][x + 2] = g[1][x + 2] = v; }
    g[1][W + 2] = g[1][W + 1]; g[1][1] = (u8)((g[2][1] + g[1][2]) >> 1);
    if (hasT) {
      const u8* tv = astc->weight[twin->weightLevels];
      for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { const u8 w = twin->weight[(gridAt(y, H, twin->height) * twin->width + gridAt(x, W, twin->width)) * (1 + twin->dual) + (p & twin->dual)], v = LEVEL(twin, tv, w); like[y][x] = (u8)(against ? top - v : v); }
    }
    const int seen = hasL && hasU ? 0 : 4; const u8 (*l)[12] = hasT ? (const u8 (*)[12])like : 0;
    // What has a number of values of its own gets a loop of its own.
#define LOOP(n, sh) if (l) planeOf(o, m, n, sh, p, g, (const u8 (*)[12])like, seen, &rough, &off); else planeOf(o, m, n, sh, p, g, 0, seen, &rough, &off)
    switch (r) {
      case 0: LOOP(2, 0); break; case 1: LOOP(3, 0); break; case 2: LOOP(4, 0); break; case 3: LOOP(5, 0); break; case 4: LOOP(6, 0); break; case 5: LOOP(8, 0); break;
      case 6: LOOP(5, 1); break; case 7: LOOP(6, 1); break; case 8: LOOP(8, 1); break; case 9: LOOP(5, 2); break; case 10: LOOP(6, 2); break; default: LOOP(8, 2);
    }
  }
  o->rough = rough;
}
// How a block is given: anew, as it is, or the same as another one.
enum { NEW, PLAIN, LEFT, UP, AS_TWIN, EARLIER, NOTHING };
#ifdef ENCODE
OWN u32* earlier; // the last place of a block with this hash, plus one
#define EARLIER_BITS 18
static inline u32 hashOf(Bits b) { u64 h = (b.lo ^ b.hi * 0x9e3779b97f4a7c15ull) * 0xff51afd7ed558ccdull; return (u32)(h >> (64 - EARLIER_BITS)); }
#endif
static inline int equal(const Bits* a, const Bits* b) { return a->lo == b->lo && a->hi == b->hi; }
static void codeMode(Block* o, const Block* left, const Block* up, const Block* corner, const Block* twin, const Block* twinLeft) {
  Coder* z = &coder; int likely[4], n = 0; const int l = left->known ? left->mode : -1, u = up->known ? up->mode : -1, c = corner->known ? corner->mode : -1, t = twin && twin->known ? twin->mode : -1;
#define MODE(v) if (v >= 0) { int is = 0; for (int i = 0; i < n; i++) is |= likely[i] == v; if (!is) likely[n++] = v; }
  MODE(t) MODE(l) MODE(u) MODE(c)
  u32 hit = 4; for (int i = n; i-- > 0;) if (likely[i] == o->mode) hit = (u32)i;
  hit = one(z, &fields->mode[((t >= 0) | (l == u) << 1 | (u == c) << 2 | (l >= 0 && u >= 0) << 3) * 4 + (t >= 0 && twinLeft->known && left->known ? 1 + (twinLeft->mode == l) : 0)], 5, hit);
  if (hit < 4) { if (hit >= (u32)n) { failed = 1; return; } o->mode = likely[hit]; return; }
  int k = 0; int* lately = fields->lately;
#ifdef ENCODE
  while (k < 63 && lately[k] != o->mode) k++;
#endif
  k = (int)one(z, &fields->recent[0], 8, (u32)k >> 3) << 3 | (k & 7); k = (k & ~7) | (int)one(z, &fields->recent[1 + (k >> 3)], 8, (u32)k & 7);
  if (k == 63) o->mode = (int)direct(z, 11, (u32)o->mode); else o->mode = lately[k];
  for (; k > 0; k--) lately[k] = lately[k - 1];
  lately[0] = o->mode;
}
static void codeFields(Block* o, const Block* left, const Block* up, const Block* twin) {
  Coder* z = &coder; const int l = left->known, u = up->known, t = twin && twin->known;
  o->parts = 1 + (int)two(z, &fields->parts[((t ? twin->parts : 0) * 5 + (l ? left->parts : 0)) * 5 + (u ? up->parts : 0)], &fields->parts[125 + o->weightLevels * 4 + (o->weights > 24)], 4, (u32)o->parts - 1);
  o->seed = 0;
  if (o->parts > 1) {
    const int s[3] = { t && twin->parts > 1 ? twin->seed : -1, l && left->parts > 1 ? left->seed : -1, u && up->parts > 1 ? up->seed : -1 }; int seed = o->seed;
#ifdef ENCODE
    seed = o->kept;
#endif
    u32 k = 3; for (int i = 3; i-- > 0;) if (s[i] == seed) k = (u32)i;
    k = one(z, &fields->seed[t ? (twin->parts == o->parts) + 1 : 0], 4, k);
    if (k < 3) { if (s[k] < 0) { failed = 1; return; } seed = s[k]; } else seed = (int)direct(z, 10, (u32)seed);
    o->seed = seed;
  }
  for (int j = 0; j < o->parts; j++) {
    const int a = l ? left->ends[j < left->parts ? j : 0] : 16, b = u ? up->ends[j < up->parts ? j : 0] : 16, c = t ? twin->ends[j < twin->parts ? j : 0] : j ? o->ends[j - 1] : 16;
    Row x = &fields->ends[(a * 17 + b) * 5], y = &fields->ends[17 * 17 * 5 + ((t * 17 + c) * 4 + j) * 5];
    const u32 high = two(z, x, y, 4, (u32)o->ends[j] >> 2); o->ends[j] = (int)(high << 2 | two(z, x + 1 + high, y + 1 + high, 4, (u32)o->ends[j] & 3));
  }
  o->plane = o->dual ? (int)one(z, &fields->plane[t && twin->dual ? twin->plane : l && left->dual ? left->plane : 4], 4, (u32)o->plane) : 0;
}
// The blocks of a texture, `wide` in a row. twin: how far before each block that of a similar texture stands, 0 without.
static void codeTexture(u8* data, u32 at, u32 blocks, u32 wide, int size, u32 twin) {
  Coder* z = &coder; (void)size; Bits *to = (Bits*)(data + at), *all = (Bits*)data; const u32 here = at / 16, room = 2 * wide + 2; static const Block none;
  Block* rows = take((u32)sizeof(Block) * room * (twin ? 2 : 1)); u8* ways = take(room); __builtin_memset(ways, NOTHING, room);
  for (u32 i = 0; i < room * (twin ? 2 : 1); i++) rows[i].known = 0;
  for (u32 i = 0, x = 0, odd = 0; i < blocks; i++) {
    const u32 cur = odd + x, above = (odd ? 0 : wide) + x; const int first = i < wide;
    Block* o = &rows[cur]; const Block *left = x ? o - 1 : &none, *up = first ? &none : &rows[above], *corner = x && !first ? up - 1 : &none;
    Block* t = 0; const Block *twinLeft = &none, *twinUp = &none; const Bits* like = 0;
    if (twin) {
      t = &rows[room + cur]; twinLeft = x ? t - 1 : &none; twinUp = first ? &none : &rows[room + above];
      if (here + i >= twin) { like = &all[here + i - twin]; if (x && here + i > twin && equal(like, like - 1)) *t = *twinLeft; else t->known = splitBlock(like, t); } else t->known = 0;
    }
    const u32 l = x ? ways[cur - 1] : NOTHING, u = first ? NOTHING : ways[above], c = x && !first ? ways[above - 1] : NOTHING, alikeBoth = x && !first && equal(&to[i - 1], &to[i - wide]), base = ((l * 8 + u) * 8) * 2;
    u32 how = NEW;
#ifdef ENCODE
    const Bits b = to[i]; const u32 h = hashOf(b), e = earlier[h];
    how = x && equal(&to[i - 1], &b) ? LEFT : !first && equal(&to[i - wide], &b) ? UP : like && equal(like, &b) ? AS_TWIN : e && equal(&all[e - 1], &b) ? EARLIER : exactBlock(&b, o) ? NEW : PLAIN;
    earlier[h] = here + i + 1; o->kept = o->seed;
#endif
    how = two(z, &fields->how[(base + c * 2 + alikeBoth) + (like ? 0 : 0)], &fields->how[(base + 7 * 2) + (like != 0)], 6, how); ways[cur] = (u8)how;
    if (how == NEW) {
      codeMode(o, left, up, corner, t, twinLeft); if (failed || !readMode(o, o->mode)) { failed = 1; return; }
      codeFields(o, left, up, t); if (failed) return;
      const int form = layOut(o); if (form < 0) { failed = 1; return; }
      codeColours(o, left, up, t, twinLeft, twinUp); if (failed) return;
      codeWeights(o, left, up, t); o->known = 1;
#ifndef ENCODE
      to[i] = joinBlock(o, form);
#endif
    } else if (how == PLAIN) {
      // Mostly blocks of one colour: eight bytes that say so, then the colour in 16 bits for each channel.
      u8* bytes = (u8*)&to[i];
      for (int k = 0; k < 16; k++) {
        const int like_[3] = { x ? bytes[k - 16] : 0, k ? bytes[k - 1] : 0, k > 1 ? bytes[k - 2] : 0 }; u32 v = bytes[k], s = v == like_[0] ? 0 : v == like_[1] ? 1 : v == like_[2] ? 2 : 3;
        s = one(z, &fields->raw[k * 2 + (like_[0] == like_[1])], 4, s);
        if (s < 3) v = (u32)like_[s]; else { const u32 high = one(z, &fields->raw[32 + k], 8, v >> 5); v = high << 5 | direct(z, 5, v & 31); }
        bytes[k] = (u8)v;
      }
      o->known = 0;
    } else if (how == LEFT) { if (!x) { failed = 1; return; } to[i] = to[i - 1]; *o = *left; }
    else if (how == UP) { if (first) { failed = 1; return; } to[i] = to[i - wide]; *o = *up; }
    else if (how == AS_TWIN) { if (!like) { failed = 1; return; } to[i] = *like; const int known = t->known; *o = *t; o->known = known; __builtin_memset(o->hit, 0, sizeof o->hit + sizeof o->miss); o->rough = 32; }
    else {
      u32 back = 0;
#ifdef ENCODE
      back = here + i + 1 - e;
#endif
      const u32 bits = (u32)lengthIn((int)back), high = one(z, &fields->far[0], 8, bits >> 2), n = high << 2 | one(z, &fields->far[1 + high], 4, bits & 3);
      if (!n || n > 28) { failed = 1; return; }
      const int rest = (int)n - 1; u32 low = back & ((1u << rest) - 1);
      if (rest > 16) { const u32 up_ = direct(z, rest - 16, low >> 16); low = up_ << 16 | direct(z, 16, low & 0xffff); } else low = direct(z, rest, low);
      back = 1u << rest | low; if (back > here + i) { failed = 1; return; }
      to[i] = all[here + i - back]; o->known = splitBlock(&to[i], o); __builtin_memset(o->hit, 0, sizeof o->hit + sizeof o->miss); o->rough = 32;
    }
    if (++x == wide) { x = 0; odd = odd ? 0 : wide; if (readTooFar()) { failed = 1; return; } }
  }
}

#ifdef ENCODE
// The displacement of the texture before this one that looks most like it: of their blocks that are neither of one colour nor
// like the block to the left, how many have the same way of coding and the same first weights?
static u32 findTwin(const u8* data, const u32* parts, u32 index) {
  const u32 *p = parts + 4 * index, base = p[0] / 16, blocks = p[1] / 4, wide = p[2] & 0xffff; const Bits* all = (const Bits*)data; u32 some[512], n = 0, best = 0, most = 0;
  const u32 step = blocks / 2048 + 1;
  for (u32 i = 1; i < blocks && n < 512; i += step) { const Bits b = all[base + i]; if ((b.lo & 0x1ff) != 0x1fc && !(all[base + i - 1].lo == b.lo && all[base + i - 1].hi == b.hi)) some[n++] = i; }
  if (n < 16) return 0;
  for (u32 k = index; k-- > 0;) {
    const u32 *q = parts + 4 * k, from = q[0] / 16, count = q[1] / 4; if (q[2] != p[2]) continue;
    const i32 rows = (i32)(count / wide), own = (i32)(blocks / wide), first = count == blocks ? 0 : 1 - own, last = count == blocks ? 0 : rows - 1;
    for (i32 r = first; r <= last; r++) {
      u32 score = 0;
      for (u32 i = 0; i < n; i++) { const i32 at = (i32)some[i] + r * (i32)wide; if (at < 0 || at >= (i32)count) continue; const Bits a = all[from + (u32)at], b = all[base + some[i]]; score += ((a.lo ^ b.lo) & 0x7ff) == 0 && !((a.hi ^ b.hi) >> 56); }
      const i32 back = (i32)base - (i32)from - r * (i32)wide;
      if (score > most && back > 0) { most = score; best = (u32)back; }
    }
  }
  return most * 8 > n ? best : 0;
}
#endif
