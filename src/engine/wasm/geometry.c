// ---- Triangles, positions and the rest of a mesh ----
// Included by mesh.c. The triangles come first; every vertex then lies next to some that are known. Many vertices lie where
// another one does (the seams of texture coordinates and normals) and most of a character is there twice, left and right: both
// are found along the neighbours. What is new is written as its distance from the parallelogram with the triangle beside it.
enum { PLACE = 5, COLUMN, POSE, SHARE, FRESH = 30, RECENT, REMOTE, WELDED, WELDFAR, TWIN, TWINFAR, MIDDLE, FLAT, LIKE, BYTES, SHAPELIKE, STILL, ROUNDED, SKINLIKE, BONES, BONE, BONEFAR };
#define RECENTS 16
enum { STAYS = 27 * 9 * 8 + 64 * 9 + 27 * 12 + 8 };
OWN Row stays; // which parts of a shape do not move
typedef struct {
  u32 n, corners; u32 *index, *after, *behind, *first, *next; // of each corner its vertex, the next and the one before; of each vertex its corners in a row
  u32 *at, *member, *mirror; V3* pose;       // the first vertex of its position; the next vertex there, plus one; the position across, plus one
} Net;
static inline u32 ask(int kind, u32 v, u32 a, u32 b, u32 c, u32 d, u32 e, int choice) {
  const u32 x[CONTEXTS] = { MIX3(2, a, b), MIX3(5, a, e), MIX3(MIX2(6, a), b, c), MIX3(MIX3(8, a, b), c, MIX2(d, e)) };
  return mixed(kind, 1, x, choice, v);
}
// A number that no model knows: its length, then its bits.
static u32 askFar(int kind, u32 v, u32 most) {
  const u32 bits = field(kind, 5, (u32)lengthOf(v), (u32)lengthOf(most), 0, 0, 0, 0);
  if (bits < 2) return bits;
  return 1u << (bits - 1) | codeDirect((int)bits - 1, v & ((1u << (bits - 1)) - 1));
}
static inline u32 triNext(u32 e) { return e % 3 == 2 ? e - 2 : e + 1; }

static int codeIndices(Net* m, u8* data, const Place* p) {
  const u32 count = p->indexCount, n = p->count; u8* mark = top;
  u32 *from = take(4 * n + 4), *link = take(4 * count + 4); __builtin_memset(from, 0, 4 * n); u8* valence = take(n + 1); __builtin_memset(valence, 0, n);
  u32 recent[RECENTS + 3], have = 0, high = 0, history = 0, pattern = 0, now = 0, got[3];
  // Of each vertex: how many of its triangles have no neighbour behind them; for the corner at hand: which edges it has with those before.
  u8 *open = take(n + 1), *beside = take(n + 1); __builtin_memset(open, 0, n); __builtin_memset(beside, 0, n + 1);
#define MARK(x, out, in_) for (u32 e_ = from[x]; e_; e_ = link[e_ - 1]) { beside[m->after[e_ - 1]] out; beside[m->behind[e_ - 1]] in_; }
  for (u32 i = 0; i < count; i++) {
    const int c = (int)(i % 3); if (!c) { pattern = now; now = 0; }
    u32 want = 0;
#ifdef ENCODE
    want = p->indexSize == 2 ? ((const u16*)(data + p->indices))[i] : ((const u32*)(data + p->indices))[i]; if (want >= n) return 0;
#endif
    u8 flag[RECENTS]; u32 best = 0, bests = 0;
    if (c) MARK(got[c - 1], |= 1, |= 2)
    if (c == 2) MARK(got[0], |= 4, |= 8)
    for (u32 k = 0; k < have; k++) {
      const u32 v = recent[k]; u32 f;
      if (c && (v == got[0] || (c == 2 && v == got[1]))) f = 7;
      else if (c) { const u32 b = beside[v]; f = b & 1 ? 4 : b >> 1 & 1; if (f != 4) f = b & 8 ? 4 : f | (b >> 1 & 2); }
      else f = open[v] > 2 ? 3 : open[v];
      flag[k] = (u8)f; if (f < 4 && f > best) { best = f; bests = 0; } bests += f == best && f < 4;
    }
    if (c) MARK(got[c - 1], = 0, = 0)
    if (c == 2) MARK(got[0], = 0, = 0)
    const u32 side = (u32)c * 4 + best; u32 v = high, sign = 0;
    const u32 fresh = high < n ? ask(FRESH, want == high, side, history & 63, pattern, now + 64 * (bests > 3 ? 3 : bests), history & 1023, (int)side) : 0;
    history = history * 2 + fresh;
    if (!fresh) {
      u32 k = 0, passed = 0, tried = 0;
      for (; k < have; k++) {
        if (flag[k] == 7) continue;
        const u32 val = valence[recent[k]] < 7 ? valence[recent[k]] : 7, f = flag[k], rank = tried < 9 ? tried : 9;
        if (ask(RECENT, want == recent[k], (u32)c * 8 + f, rank, passed + 16 * val, pattern + 1024 * rank, now + 64 * rank + 1024 * (best | (bests > 3 ? 3 : bests) << 3), (int)(rank * 3) + c)) break;
        passed |= 1u << f; tried++;
      }
      if (k < have) { v = recent[k]; sign = k < 2 ? 1 : k < 5 ? 2 : 3; if (flag[k] >= 1) sign += 3; for (; k; k--) recent[k] = recent[k - 1]; recent[0] = v; }
      else { v = askFar(REMOTE, high > want ? high - want : 0, high); if (v > high) { failed = 1; return 0; } v = high - v; sign = 7; if (v == high) { v = codeDirect(lengthOf(n), want); } }
    }
    if (v >= n) { failed = 1; return 0; }
    if (fresh || sign == 7) { if (have < RECENTS) have++; for (u32 k = have - 1; k; k--) recent[k] = recent[k - 1]; recent[0] = v; if (v >= high) high = v + 1; }
    now = now * 8 + sign; got[c] = v; m->index[i] = v;
    if (p->indexSize == 2) ((u16*)(data + p->indices))[i] = (u16)v; else ((u32*)(data + p->indices))[i] = v;
    if (c == 2) for (u32 k = 0; k < 3; k++) {
      const u32 e = i - 2 + k, u = got[k], w = got[k == 2 ? 0 : k + 1]; m->after[e] = w; m->behind[e] = got[k ? k - 1 : 2];
      u32 had = 0, back = 0; for (u32 j = from[u]; j; j = link[j - 1]) had |= m->after[j - 1] == w; for (u32 j = from[w]; j; j = link[j - 1]) back += m->after[j - 1] == u;
      if (!had) open[w] = (u8)(open[w] - back); open[u] = (u8)(open[u] + !back);
      link[e] = from[u]; from[u] = e + 1; if (valence[u] < 255) valence[u]++;
    }
    if (failed) return 0;
  }
  top = mark;
  return 1;
}

#define CHOICES 12
typedef struct { u32 at[CHOICES]; f64 far[CHOICES]; int count; } Choice;
static inline f64 apart(V3 a, V3 b) { const V3 d = minus(a, b); return dot(d, d); }
static void consider(Choice* s, u32 at, f64 far) {
  for (int i = 0; i < s->count; i++) if (s->at[i] == at) return;
  int i = s->count < CHOICES ? s->count++ : far < s->far[CHOICES - 1] ? CHOICES - 1 : -1; if (i < 0) return;
  for (; i && s->far[i - 1] > far; i--) { s->at[i] = s->at[i - 1]; s->far[i] = s->far[i - 1]; }
  s->at[i] = at; s->far[i] = far;
}
// All corners at a position whose vertices are known: e, of the triangle around it.
#define AROUND(m, at_, ...) for (u32 w_ = (at_) + 1; w_; w_ = (m)->member[w_ - 1]) for (u32 q_ = (m)->first[w_ - 1]; q_ < (m)->first[w_]; q_++) { \
  const u32 e_ = (m)->next[q_], x_ = (m)->index[triNext(e_)], y_ = (m)->index[triNext(triNext(e_))]; __VA_ARGS__ }
static inline u32 farness(f64 far, f64 edge) { int k = 0; if (!(far > 0)) return 0; f64 r = edge * 4; while (k < 15 && far < r) { r *= .25; k++; } return 16u - (u32)k; }

typedef struct { Series place[3], column[16][2], pose[3], share[4]; Near near[28]; u8 turn[16]; } Geometry;

// The bones that pull at a vertex: those of a vertex at its position, of the one across (`across` tells which bone is on the
// other side of which), or of its neighbours. The last weight is what the others leave.
typedef struct { f32 weight[4]; u32 bone[4]; } Skin;
static void codeSkin(Geometry* g, Skin* all, const int bones, u32 v, const u32* near, int first, int second, int nears, u8* across, u32* past) {
  Skin* o = &all[v]; u32 like = 0, sort = 7;
  for (int j = 0; j < nears && !like; j++) {
    Skin s = all[near[j]]; const int side = j >= first && j < second;
    if (side) for (int k = 0; k < 4; k++) if (s.weight[k] != 0) s.bone[k] = across[s.bone[k] & 255];
    int same = 1; for (int k = 0; k < 4; k++) same &= bitsOf(o->weight[k]) == bitsOf(s.weight[k]) && o->bone[k] == s.bone[k];
    sort = j < first ? (u32)j : side ? 3 + (u32)(j - first) : 5 + (u32)(j - second); if (sort > 7) sort = 7;
    like = ask(SKINLIKE, (u32)same, sort, *past & 7, (u32)j, *past & 63, bitsOf(s.weight[1]) == 0, (int)sort); if (like) *o = s;
  }
  *past = *past * 8 + (like ? sort : 7);
  if (like) return;
  f64 left = 1; u32 used[4], count = 0;
  for (int i = 0; i < bones; i++) {
    const u32 end = i ? ask(BONES, !bitsOf(o->weight[i]) && !o->bone[i], (u32)i, left < 1e-6 ? 0 : left < .02 ? 1 : left < .1 ? 2 : 3, nears ? bitsOf(all[near[nears - 1]].weight[i]) == 0 : 2, nears > 1 ? bitsOf(all[near[nears - 2]].weight[i]) == 0 : 2, 0, i) : 0;
    if (end) { for (; i < 4; i++) { o->weight[i] = 0; o->bone[i] = 0; } break; }
    u32 seen[24], seens = 0, found = 0, bone = 0; f64 weight = 0; u32 weights = 0; f64 other = -1;
    for (int k = 0; k < 4 && !found; k++) for (int j = 0; j < nears && !found; j++) {
      const Skin* s = &all[near[j]]; if (s->weight[k] == 0) continue;
      const u32 b = j >= first && j < second ? across[s->bone[k] & 255] : s->bone[k]; u32 done = 0;
      for (u32 q = 0; q < seens; q++) done |= seen[q] == b; for (u32 q = 0; q < count; q++) done |= used[q] == b; if (done || seens > 23) continue;
      found = ask(BONE, o->bone[i] == b, (u32)i * 32 + seens, (u32)k, j < first ? 0 : j < second ? 1 : 2, (u32)(j - second) & 7, left < .1, (int)(seens < 7 ? seens : 7) * 4 + i); bone = b; seen[seens++] = b;
    }
    if (!found) bone = field(BONEFAR, 8, o->bone[i] & 255, count ? used[count - 1] : 256, (u32)i, 0, 0, 0);
    o->bone[i] = bone; used[count++] = bone;
    for (int j = 0; j < nears; j++) for (int k = 0; k < 4; k++) { const Skin* s = &all[near[j]]; const int side = j >= first && j < second; if (s->weight[k] != 0 && (side ? across[s->bone[k] & 255] : s->bone[k]) == bone) { if (side) other = usable(s->weight[k]); else { weight += usable(s->weight[k]); weights++; } } }
    const f64 mean = weights ? weight / weights : left; const f32 h[3] = { usable(left), usable(mean < left ? mean : left), usable(other >= 0 ? other : mean < left ? mean : left) };
    o->weight[i] = asFloat(codeFloat(SHARE, &g->share[i], h, 3, &g->near[24 + i], bitsOf(o->weight[i]))); left -= usable(o->weight[i]);
  }
  // What it has in common with the one across tells the sides of the bones.
  if (second > first) { const Skin* s = &all[near[first]]; for (int k = 0; k < 4; k++) if (o->weight[k] != 0 && s->weight[k] != 0 && __builtin_fabs(usable(o->weight[k]) - usable(s->weight[k])) < 1e-3) { across[s->bone[k] & 255] = (u8)o->bone[k]; across[o->bone[k] & 255] = (u8)s->bone[k]; } }
}

static int codeGeometry(u8* data, const Place* p) {
  const u32 n = p->count; Net net, *m = &net; m->n = n; m->corners = p->indexCount; m->index = take(4 * m->corners + 4); m->after = take(4 * m->corners + 4); m->behind = take(4 * m->corners + 4);
  if (!codeIndices(m, data, p)) return 0;
  m->first = take(4 * n + 8); m->next = take(4 * m->corners + 4); m->at = take(4 * n); m->member = take(4 * n + 4); m->mirror = take(4 * n); m->pose = take(sizeof(V3) * n);
  __builtin_memset(m->first, 0, 4 * n + 8); __builtin_memset(m->member, 0, 4 * n + 4); __builtin_memset(m->mirror, 0, 4 * n);
  for (u32 i = 0; i < m->corners; i++) m->first[m->index[i] + 1]++;
  for (u32 i = 0; i < n; i++) m->first[i + 1] += m->first[i];
  { u32* fill = take(4 * n); for (u32 i = 0; i < n; i++) fill[i] = m->first[i]; for (u32 i = 0; i < m->corners; i++) m->next[fill[m->index[i]]++] = i; }
  Geometry* g = take(sizeof(Geometry)); __builtin_memset(g, 0, sizeof(Geometry));
  u32* last = take(4 * n); // the last vertex of each position
#ifdef ENCODE
  u32* key = take(24 * n), *same; for (u32 i = 0; i < n; i++) { const u32* a = (const u32*)(data + p->vertices + i * p->stride); for (int k = 0; k < 3; k++) key[3 * i + k] = key[3 * (n + i) + k] = a[k]; key[3 * (n + i)] ^= 1u << 31; }
  same = sameAs(key, 2 * n, 3);
#endif
  u32 weldPast = 0, twinPast = 0, middlePast = 0, flatPast = 0; V3 before = v3(0, 0, 0), step = v3(0, 0, 0);
  u32 likePast[16] = {}; const u32 words = p->stride / 4, others = p->next ? p->nextStride / 4 : 0;
  // Skins of four bones, whatever the file has.
  const int bones = (int)p->bones; Skin* skins = p->skin ? take(sizeof(Skin) * n) : 0; if (skins) __builtin_memset(skins, 0, sizeof(Skin) * n);
#ifdef ENCODE
  if (skins) for (u32 i = 0; i < n; i++) for (int k = 0; k < bones; k++) { const u32* a = (const u32*)(data + p->skin + 8 * i * (u32)bones); skins[i].weight[k] = asFloat(a[k]); skins[i].bone[k] = a[bones + k]; if (a[bones + k] > 255) return 0; }
#endif
  u8 across[256]; for (int i = 0; i < 256; i++) across[i] = (u8)i; u32 skinPast = 0;
  for (u32 v = 0; v < n; v++) {
    f32* to = (f32*)(data + p->vertices + v * p->stride);
    // Guesses of where it is, and what lies around.
    V3 sum = v3(0, 0, 0), mean = v3(0, 0, 0); u32 sums = 0, means = 0, seams = 0; f64 edge = 0; Choice weld, twin; weld.count = twin.count = 0; u32 beside[8], besides = 0;
    for (u32 q = m->first[v]; q < m->first[v + 1]; q++) {
      const u32 e = m->next[q], a = m->after[e], b = m->behind[e];
      for (int s = 0; s < 2; s++) { const u32 w = s ? b : a; if (w >= v) continue; const u32 A = m->at[w]; u32 k = 0; while (k < besides && beside[k] != A) k++; if (k == besides && besides < 8) { beside[besides++] = A; mean = plus(mean, m->pose[A]); means++; seams += last[A] != A; } }
      if (a < v && b < v) {
        const u32 A = m->at[a], B = m->at[b]; edge += apart(m->pose[A], m->pose[B]);
        u32 o = ~0u; AROUND(m, A, { if (y_ < v && m->at[y_] == B && x_ < v) o = m->at[x_]; else if (x_ < v && m->at[x_] == B && y_ < v && o == ~0u) o = m->at[y_]; })
        if (o != ~0u) { sum = plus(sum, minus(plus(m->pose[A], m->pose[B]), m->pose[o])); sums++; }
      }
    }
    if (means) mean = times(mean, 1. / means); else mean = plus(before, step);
    const V3 guess = sums ? times(sum, 1. / sums) : mean; edge = sums ? edge / sums : means > 1 ? apart(m->pose[beside[0]], m->pose[beside[1]]) : dot(step, step);
    for (u32 k = 0; k < besides; k++) {
      AROUND(m, beside[k], { for (int s = 0; s < 2; s++) { const u32 w = s ? y_ : x_; if (w >= v) continue; const u32 W = m->at[w]; u32 j = 0; while (j < besides && beside[j] != W) j++; if (j == besides) consider(&weld, W, apart(m->pose[W], guess)); } })
      if (m->mirror[beside[k]]) {
        const V3 across = v3(-guess.x, guess.y, guess.z); const u32 M = m->mirror[beside[k]] - 1;
        AROUND(m, M, { for (int s = 0; s < 2; s++) { const u32 w = s ? y_ : x_; if (w >= v) continue; const u32 W = m->at[w]; if (m->mirror[W]) continue; consider(&twin, W, apart(m->pose[W], across)); } })
      }
    }
    const u32 around = besides < 5 ? besides : 5; u32 found = 0, at = v; const u32 seam = seams < 3 ? seams : 3;
#ifdef ENCODE
    const u32 real = same[v] < v ? m->at[same[v]] : v, realTwin = same[n + v] < v ? m->at[same[n + v]] : ~0u;
#else
    const u32 real = 0, realTwin = 0;
#endif
    for (int k = 0; k < weld.count && k < 6 && !found; k++) {
      const u32 f = farness(weld.far[k], edge), split = last[weld.at[k]] != weld.at[k];
      found = ask(WELDED, real == weld.at[k], (u32)k * 32 + f, weldPast & 15, seam * 8 + around, split * 2 + !!twin.count, weldPast & 255, k * 4 + (int)seam); if (found) at = weld.at[k];
    }
    if (!found && v) { found = ask(WELDFAR, real != v, around, seam, weldPast & 15, (u32)weld.count, 0, (int)around); if (found) { const u32 d = askFar(REMOTE, v - real, v); if (!d || d > v) { failed = 1; return 0; } at = m->at[v - d]; } }
    weldPast = weldPast * 2 + found;
    u32* raw = (u32*)to;
    if (found) { for (int k = 0; k < 3; k++) raw[k] = ((const u32*)(data + p->vertices + at * p->stride))[k]; m->at[v] = at; m->member[last[at]] = v + 1; last[at] = v; m->pose[v] = m->pose[at]; }
    else {
      m->at[v] = v; last[v] = v; u32 exact = 0, other = v;
      for (int k = 0; k < twin.count && k < 6 && !exact; k++) {
        const u32 f = farness(twin.far[k], edge);
        exact = ask(TWIN, realTwin == twin.at[k], (u32)k * 32 + f, twinPast & 15, around, (u32)twin.count, twinPast & 255, k); if (exact) other = twin.at[k];
      }
      if (!exact && v) { exact = ask(TWINFAR, realTwin != ~0u, around, twinPast & 15, !!twin.count, twinPast & 255, 0, (int)around); if (exact) { const u32 d = askFar(REMOTE, v - realTwin, v); if (!d || d > v) { failed = 1; return 0; } other = m->at[v - d]; } }
      twinPast = twinPast * 2 + exact;
      if (exact) { const u32* o = (const u32*)(data + p->vertices + other * p->stride); raw[0] = o[0] ^ 1u << 31; raw[1] = o[1]; raw[2] = o[2]; m->mirror[v] = other + 1; m->mirror[other] = v + 1; }
      else {
        const int close = twin.count && twin.far[0] < edge * .25; const V3 across = twin.count ? m->pose[twin.at[0]] : guess;
        const u32 middles = besides ? (u32)(m->mirror[beside[0]] == beside[0] + 1) + (besides > 1 && m->mirror[beside[1]] == beside[1] + 1) : 0;
        const u32 middle = ask(MIDDLE, raw[0] == 0, middles, farness(guess.x * guess.x, edge), middlePast & 15, around, 0, (int)middles); middlePast = middlePast * 2 + middle;
        for (int k = 0; k < 3; k++) {
          if (!k && middle) { raw[0] = 0; m->mirror[v] = v + 1; continue; }
          // The same number as a neighbour: flat and straight things.
          u32 like = 0;
          for (u32 j = 0; j < besides && j < 4 && !like; j++) {
            const u32 w = ((const u32*)(data + p->vertices + beside[j] * p->stride))[k]; u32 done = 0; for (u32 i = 0; i < j; i++) done |= w == ((const u32*)(data + p->vertices + beside[i] * p->stride))[k]; if (done) continue;
            const f64 d = axis(guess, k) - usable(asFloat(w));
            like = ask(FLAT, raw[k] == w, farness(d * d, edge), (u32)k * 4 + j, flatPast & 63, flatPast & 4095, around, (int)(k * 4) + (int)j); flatPast = flatPast * 2 + like; if (like) raw[k] = w;
          }
          if (like) continue;
          const f64 c = k ? axis(across, k) : -across.x; const f32 h[3] = { usable(axis(guess, k)), usable(axis(mean, k)), usable(close ? c : axis(guess, k)) };
          raw[k] = codeFloat(PLACE, &g->place[k], h, 3, &g->near[k], raw[k]);
        }
        m->pose[v] = v3(usable(to[0]), usable(to[1]), usable(to[2]));
        if (close && !m->mirror[v]) { const V3 a = m->pose[v]; if (apart(v3(-a.x, a.y, a.z), across) < edge * .0025) { m->mirror[v] = twin.at[0] + 1; m->mirror[twin.at[0]] = v + 1; } }
      }
      m->pose[v] = v3(usable(to[0]), usable(to[1]), usable(to[2]));
    }
    step = minus(m->pose[v], before); before = m->pose[v];
    // The other numbers: like one of the vertices it lies on or across from, or beside.
    u32 near[8]; int nears = 0, first = 0, second = 0;
    for (u32 w = m->at[v] + 1; w && nears < 3; w = m->member[w - 1]) if (w - 1 != v) near[nears++] = w - 1; first = nears;
    if (m->mirror[m->at[v]] && m->mirror[m->at[v]] != m->at[v] + 1) for (u32 w = m->mirror[m->at[v]]; w && nears < first + 2; w = m->member[w - 1]) near[nears++] = w - 1; second = nears;
    u32 beyond = ~0u, b1 = ~0u, b2 = ~0u;
    for (u32 q = m->first[v]; q < m->first[v + 1]; q++) { const u32 e = m->next[q], a = m->after[e], b = m->behind[e];
      if (a < v && b < v) { u32 o = ~0u; for (u32 r = m->first[b]; r < m->first[b + 1]; r++) { const u32 f = m->next[r]; if (m->after[f] == a) o = m->behind[f]; } if (o != ~0u && o < v) { beyond = o; b1 = a; b2 = b; break; } if (b1 == ~0u) { b1 = a; b2 = b; } }
      else if (b1 == ~0u && (a < v || b < v)) b1 = b2 = a < v ? a : b; }
    if (b1 != ~0u && nears < 8) near[nears++] = b1; if (b2 != ~0u && b2 != b1 && nears < 8) near[nears++] = b2;
    if (v && !nears) near[nears++] = v - 1;
    // How the triangles beside it lie on their edge: the share along it, and how much farther out than the next corner.
    struct { u32 a, b, o; f64 along, out, outAlone, along2; } hinge[4]; int hinges = 0;
    for (u32 q = m->first[v]; q < m->first[v + 1] && hinges < 4; q++) {
      const u32 e = m->next[q], a = m->after[e], b = m->behind[e]; if (a >= v || b >= v) continue;
      u32 o = ~0u; for (u32 r = m->first[b]; r < m->first[b + 1]; r++) { const u32 f = m->next[r]; if (m->after[f] == a && m->behind[f] < v) o = m->behind[f]; }
      const V3 A = m->pose[m->at[a]], E = minus(m->pose[m->at[b]], A), P = minus(m->pose[m->at[v]], A); const f64 l = dot(E, E); if (!(l > 0)) continue;
      const f64 t = dot(P, E) / l, h = __builtin_sqrt(dot(minus(P, times(E, t)), minus(P, times(E, t))));
      hinge[hinges].a = a; hinge[hinges].b = b; hinge[hinges].o = o; hinge[hinges].along = t; hinge[hinges].out = 0; hinge[hinges].along2 = 0; hinge[hinges].outAlone = h / __builtin_sqrt(l);
      if (o != ~0u) { const V3 O = minus(m->pose[m->at[o]], A); const f64 to = dot(O, E) / l, ho = __builtin_sqrt(dot(minus(O, times(E, to)), minus(O, times(E, to)))); hinge[hinges].along2 = to; if (ho > 0 && h < ho * 16) hinge[hinges].out = h / ho; else hinge[hinges].o = ~0u; }
      hinges++;
    }
    u32 past = 0;
    for (u32 s = 0, column = 0; s < 2; s++) for (u32 w = 0; w < (s ? others : words); w++) {
      const u32 kind = (s ? p->nextKinds : p->kinds) >> (2 * w) & 3; if (!kind) continue;
      u8* base = data + (s ? p->next : p->vertices); const u32 stride = s ? p->nextStride : p->stride; u32* here = (u32*)(base + v * stride) + w;
#define OF(x) (((const u32*)(base + (x) * stride))[w])
      const u32 C = column < 15 ? column : 15; column++;
      OWN f64 plane[2], alone[2]; OWN int planes, alones;
      if (kind == 3 && w + 1 < (s ? others : words)) {
        planes = alones = 0; plane[0] = plane[1] = alone[0] = alone[1] = 0;
#define UV(x, k) usable(asFloat((((const u32*)(base + (x) * stride))[w + (k)])))
        for (int i = 0; i < hinges; i++) {
          const u32 a = hinge[i].a, b = hinge[i].b, o = hinge[i].o; const f64 ex = UV(b, 0) - UV(a, 0), ey = UV(b, 1) - UV(a, 1), mx = UV(a, 0) + hinge[i].along * ex, my = UV(a, 1) + hinge[i].along * ey;
          if (o != ~0u) { const f64 gx = UV(o, 0) - UV(a, 0) - hinge[i].along2 * ex, gy = UV(o, 1) - UV(a, 1) - hinge[i].along2 * ey; plane[0] += mx - hinge[i].out * gx; plane[1] += my - hinge[i].out * gy; planes++;
            const f64 side = ex * gy - ey * gx > 0 ? -1 : 1; alone[0] += mx - side * hinge[i].outAlone * ey; alone[1] += my + side * hinge[i].outAlone * ex; alones++; }
          else if (!alones && i == hinges - 1) { const f64 side = g->turn[C] ? -1 : 1; alone[0] = mx - side * hinge[i].outAlone * ey; alone[1] = my + side * hinge[i].outAlone * ex; alones = 1; }
        }
        for (int k = 0; k < 2; k++) { if (planes) plane[k] /= planes; if (alones) alone[k] /= alones; }
      } u32 like = 0, which = 7;
      for (int j = 0; j < nears && !like; j++) {
        int done = 0; for (int i = 0; i < j; i++) done |= OF(near[i]) == OF(near[j]); if (done) continue;
        const u32 sort = j < first ? (u32)j : j < second ? 3 + (u32)(j - first) : 5 + (u32)(j - second);
        like = ask(LIKE, *here == OF(near[j]), C * 8 + sort, past & 7, likePast[C] & 63, past & 511, likePast[C] & 4095, (int)(sort * 8 + (C & 7))); if (like) { *here = OF(near[j]); which = sort; }
      }
      past = past * 8 + which; likePast[C] = likePast[C] * 8 + which;
      if (like) continue;
      if (kind & 1) {
#define F(x) usable(asFloat(OF(x)))
        const f64 one = b1 != ~0u ? F(b1) : v ? F(v - 1) : 0, two = b2 != ~0u ? F(b2) : one, flat = beyond != ~0u ? one + two - F(beyond) : (one + two) / 2, mate = nears > first && second > first ? F(near[first]) : flat;
        const int pair = kind == 3 ? 0 : kind == 1 && w && ((s ? p->nextKinds : p->kinds) >> (2 * w - 2) & 3) == 3 ? 1 : -1;
        const f64 c1 = pair >= 0 && alones ? alone[pair] : flat, c2 = pair >= 0 && planes ? plane[pair] : c1;
        const f32 h[6] = { usable(flat), usable((one + two) / 2), usable(mate), usable(c1), usable(first ? F(near[0]) : flat), usable(c2) };
        *here = codeFloat(COLUMN, &g->column[C][planes && pair >= 0 ? 1 : 0], h, 6, &g->near[3 + C], *here);
        if (pair == 1 && hinges) { const u32 a = hinge[0].a, b = hinge[0].b; const f64 ex = usable(asFloat(((const u32*)(base + b * stride))[w - 1])) - usable(asFloat(((const u32*)(base + a * stride))[w - 1])), ey = F(b) - F(a), px = usable(asFloat(here[-1])) - usable(asFloat(((const u32*)(base + a * stride))[w - 1])), py = usable(asFloat(*here)) - F(a); g->turn[C - 1] = ex * py - ey * px < 0; }
      } else {
        const u32 old = b1 != ~0u ? OF(b1) : v ? OF(v - 1) : 0, now = *here; u32 r = 0;
        for (int k = 0; k < 4; k++) r |= field(BYTES, 8, now >> (8 * k) & 255, old >> (8 * k) & 255, (u32)k + 4 * C, k ? r >> (8 * k - 8) & 255 : 256, r, k) << (8 * k);
        *here = r;
      }
    }
    if (skins) {
      codeSkin(g, skins, bones, v, near, first, second, nears, across, &skinPast);
      u32* a = (u32*)(data + p->skin + 8 * v * (u32)bones); for (int k = 0; k < bones; k++) { a[k] = bitsOf(skins[v].weight[k]); a[bones + k] = skins[v].bone[k]; }
    }
    if (failed) return 0;
  }
  // The shapes: where a vertex is in it, from how far its neighbours have moved.
  if (!p->recordCount) return 1;
  const Shape* shapes = (const Shape*)(data + p->shapes); u8* records = data + p->records;
  for (u32 s = 0; s < p->shapeCount; s++) if (shapes[s].start > p->recordCount || shapes[s].count > p->recordCount - shapes[s].start) return 0;
  for (u32 r = 0; r < p->recordCount; r++) if (vertexOf(records + 40 * r) >= n) return 0;
  u32 *moved = take(4 * n), *listed = take(4 * n), *old = take(4 * n); __builtin_memset(moved, 0, 4 * n); __builtin_memset(listed, 0, 4 * n); __builtin_memset(old, 0, 4 * n); u32 likeS = 0, still[2] = { 0, 0 }; V3 lastMove = v3(0, 0, 0);
  for (u32 q = 0; q < p->shapeCount; q++) {
    const u32 start = shapes[q].start, end = start + shapes[q].count;
    for (u32 r = start; r < end; r++) listed[vertexOf(records + 40 * r)] = q + 1;
    for (u32 r = start; r < end; r++) {
      u32* stored = (u32*)(records + 40 * r); const f32* delta = (const f32*)stored; const u32 v = vertexOf(records + 40 * r), A = m->at[v]; const f32* rest = (const f32*)(data + p->vertices + v * p->stride);
      // moved: the record of a position in this shape, plus one.
#define MOVED(x) (moved[x] > start && moved[x] <= end ? moved[x] : 0)
      const u32 mine = MOVED(A), M = m->mirror[A] && m->mirror[A] != A + 1 ? m->mirror[A] - 1 : ~0u, its = M != ~0u ? MOVED(M) : 0; u32 like = 0;
      if (mine) { const u32* o = (const u32*)(records + 40 * (mine - 1)); like = ask(SHAPELIKE, stored[0] == o[0] && stored[1] == o[1] && stored[2] == o[2], 0, likeS & 7, !!its, likeS & 63, 0, 0); if (like) for (int k = 0; k < 3; k++) stored[k] = o[k]; }
      else if (its) { const u32* o = (const u32*)(records + 40 * (its - 1)); const u32 x = o[0] << 1 ? o[0] ^ 1u << 31 : o[0]; like = ask(SHAPELIKE, stored[0] == x && stored[1] == o[1] && stored[2] == o[2], 1, likeS & 7, 0, likeS & 63, q, 1); if (like) { stored[0] = x; stored[1] = o[1]; stored[2] = o[2]; } }
      if (mine || its) likeS = likeS * 2 + like;
      if (!like) {
        V3 all = v3(0, 0, 0); u32 known = 0, zeros[3] = { 0, 0, 0 }, out = 0;
        AROUND(m, A, { for (int s = 0; s < 2; s++) { const u32 X = m->at[s ? y_ : x_], d = MOVED(X); if (listed[X] != q + 1) out++; if (d) { const V3 a = vectorAt((const f32*)(records + 40 * (d - 1))); all = plus(all, a); known++; zeros[0] += a.x == 0; zeros[1] += a.y == 0; zeros[2] += a.z == 0; } } })
        const V3 mean = known ? times(all, 1. / known) : lastMove; const f32* mate = its ? (const f32*)(records + 40 * (its - 1)) : 0; const f32* was = old[v] ? (const f32*)(records + 40 * (old[v] - 1)) : 0;
        // Which of the three stay, and whether the others are the difference of two rounded places.
        u32 like0 = 0, zero = 0, round = 0; f32 pose[3];
        for (int k = 0; k < 3; k++) { like0 = like0 * 3 + (!known ? 0 : !zeros[k] ? 1 : 2); pose[k] = usable(rest[k] + delta[k]); zero |= (u32)!(stored[k] << 1) << k; round |= (u32)(bitsOf(pose[k] - rest[k]) == stored[k]) << k; }
        const u32 w = was ? (was[0] == 0) | (u32)(was[1] == 0) << 1 | (u32)(was[2] == 0) << 2 : mate ? (mate[0] == 0) | (u32)(mate[1] == 0) << 1 | (u32)(mate[2] == 0) << 2 : 8;
        zero = three(&coder, &stays[(like0 * 9 + w) * 8 + still[0]], &stays[27 * 9 * 8 + (still[1] * 8 + still[0]) * 9 + w], &stays[27 * 9 * 8 + 64 * 9 + (like0 * 4 + (out < 3 ? out : 3)) * 3 + (mate ? 1 : was ? 2 : 0)], 8, zero); still[1] = still[0]; still[0] = zero;
        if (zero != 7) round = one(&coder, &stays[27 * 9 * 8 + 64 * 9 + 27 * 12 + zero], 8, round | zero);
        for (int k = 0; k < 3; k++) {
          if (zero >> k & 1) { stored[k] = ask(ROUNDED, stored[k] >> 31, 0, (u32)k, 0, 0, 0, 0) << 31; continue; }
          const f64 b = usable(rest[k]), other = mate ? (k ? 1 : -1) * (f64)usable(mate[k]) : axis(mean, k); const f32 h[4] = { usable(b + axis(mean, k)), usable(b + axis(mean, k) * known / (known + (out ? out : 1))), usable(b + other), usable(b + (was ? (f64)usable(was[k]) : axis(mean, k))) };
          if (round >> k & 1) stored[k] = bitsOf(asFloat(codeFloat(POSE, &g->pose[k], h, 4, &g->near[20 + k], bitsOf(pose[k]))) - rest[k]);
          else { const f32 d[1] = { usable(axis(mean, k)) }; stored[k] = codeFloat(COLUMN, &g->column[15][0], d, 1, &g->near[19], stored[k]); }
        }
      }
      moved[A] = r + 1; old[v] = r + 1; lastMove = v3(usable(delta[0]), usable(delta[1]), usable(delta[2]));
      if (failed) return 0;
    }
  }
  return 1;
}
