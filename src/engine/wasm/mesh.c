// ---- Normals and tangents of meshes ----
// Included by pack.c. Unity works them out when a model is imported: a normal from the areas and angles of the polygons
// around the vertex, a tangent from the texture coordinates as in MikkTSpace, and both once more for every blend shape. So
// they are worked out again here and only what is left is written. The polygons were triangles and quads; which triangles
// were a quad, and which vertices of one position share a normal, is found by the packer and written first. All of it is
// plain double arithmetic with an arc cosine of its own: the same everywhere.
typedef struct { f64 x, y, z; } V3;
static inline V3 v3(f64 x, f64 y, f64 z) { return (V3){ x, y, z }; }
static inline V3 minus(V3 a, V3 b) { return v3(a.x - b.x, a.y - b.y, a.z - b.z); }
static inline V3 plus(V3 a, V3 b) { return v3(a.x + b.x, a.y + b.y, a.z + b.z); }
static inline V3 times(V3 a, f64 s) { return v3(a.x * s, a.y * s, a.z * s); }
static inline f64 dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V3 cross(V3 a, V3 b) { return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
static inline V3 unit(V3 a) { const f64 l = __builtin_sqrt(dot(a, a)); return l > 0 ? times(a, 1 / l) : v3(0, 0, 0); }
static inline f64 axis(V3 a, int k) { return k == 0 ? a.x : k == 1 ? a.y : a.z; }
static inline f64 size1(f64 x) { return x < 0 ? -x : x; }
// The rational approximation of fdlibm (Sun Microsystems, 1993).
static f64 arcCosine(f64 x) {
  const f64 a = size1(x);
  if (a >= 1) return x > 0 ? 0 : 3.14159265358979311600;
  const f64 z = a < .5 ? x * x : (1 - a) * .5;
  const f64 p = z * (1.66666666666666657415e-01 + z * (-3.25565818622400915405e-01 + z * (2.01212532134862925881e-01 + z * (-4.00555345006794114027e-02 + z * (7.91534994289814532176e-04 + z * 3.47933107596021167570e-05)))));
  const f64 q = 1 + z * (-2.40339491173441421878e+00 + z * (2.02094576023350569471e+00 + z * (-6.88283971605453293030e-01 + z * 7.70381505559019352791e-02)));
  if (a < .5) return 1.57079632679489655800 - (x + x * (p / q));
  const f64 s = __builtin_sqrt(z), h = 2 * (s + s * (p / q));
  return x > 0 ? h : 3.14159265358979311600 - h;
}
static inline f64 angleOf(V3 a, V3 b) { const f64 l = __builtin_sqrt(dot(a, a) * dot(b, b)); return l > 0 ? arcCosine(dot(a, b) / l) : 0; }

// Offsets into the data in bytes; those of the fields into a vertex. uv: of the first vertex. tangent, records, next: 0 for none.
// skin: for each vertex as many weights and then as many bones as `bones` says, 2 or 4; 0 for none. next: the second stream of vertices. kinds: two bits for each word of a vertex: 0 none (or one of the first three fields),
// 1 a float, 2 any other, 3 a float that is a pair with the one behind it.
typedef struct { u32 vertices, count, stride, normal, tangent, uv, uvStride, indices, indexCount, indexSize, records, recordCount, shapes, shapeCount, next, nextStride, kinds, nextKinds, skin, bones; } Place;
typedef struct {
  const Place* at; u8* data; u32 n, nt;
  u32 *index, *weld, *mate; // weld: the first vertex of this position; mate: the vertex of it before this one, plus one
  int *across, *partner;    // for each edge of a triangle the edge of its neighbour; the other half of the quad
  V3 *rest, *pose, *sum, *face; f32 *uv;
  u32 *corner, *family; u8 *turn; u32 corners; // the triangles as MikkTSpace sees them, which corners share a tangent
} Mesh;

static inline f32* normalAt(const Mesh* m, u32 v) { return (f32*)(m->data + m->at->vertices + v * m->at->stride + m->at->normal); }
static inline f32* tangentAt(const Mesh* m, u32 v) { return (f32*)(m->data + m->at->vertices + v * m->at->stride + m->at->tangent); }
static inline V3 vectorAt(const f32* p) { return v3(p[0], p[1], p[2]); }
static inline u32 hashWords(const u32* w, int n) { u32 h = 0; for (int i = 0; i < n; i++) { h = (h ^ w[i]) * 0x9e3779b1u; h ^= h >> 15; } return h; }

// For each item the first one that is the same in `words` words.
static u32* sameAs(const u32* items, u32 n, int words) {
  u32 bits = 4; while (1u << bits < 2 * n) bits++;
  u32 *first = take(4 * n + 4); u8* mark = top; u32* table = take(4u << bits); __builtin_memset(table, 0, 4u << bits);
  for (u32 i = 0; i < n; i++) {
    const u32* a = items + i * words; u32 h = hashWords(a, words) >> (32 - bits);
    for (;; h = (h + 1) & ((1u << bits) - 1)) {
      if (!table[h]) { table[h] = i + 1; first[i] = i; break; }
      const u32* b = items + (table[h] - 1) * words; int k = 0; while (k < words && a[k] == b[k]) k++;
      if (k == words) { first[i] = table[h] - 1; break; }
    }
  }
  top = mark;
  return first;
}
static inline u32 noMinus(f32 x) { return bitsOf(x + 0.f); }

static int openMesh(Mesh* m, u8* data, const Place* p) {
  const u32 n = p->count, nt = p->indexCount / 3; m->at = p; m->data = data; m->n = n; m->nt = nt;
  m->index = take(12 * nt); m->rest = take(sizeof(V3) * n); m->pose = take(sizeof(V3) * n); m->sum = take(sizeof(V3) * n); m->face = take(sizeof(V3) * nt); m->uv = take(8 * n);
  u32* key = take(12 * n); m->mate = take(4 * n); m->across = take(12 * nt); m->partner = take(4 * nt);
  for (u32 i = 0; i < 3 * nt; i++) { const u32 v = p->indexSize == 2 ? ((const u16*)(data + p->indices))[i] : ((const u32*)(data + p->indices))[i]; if (v >= n) return 0; m->index[i] = v; }
  for (u32 i = 0; i < n; i++) {
    const f32* a = (const f32*)(data + p->vertices + i * p->stride); m->rest[i] = m->pose[i] = vectorAt(a);
    for (int k = 0; k < 3; k++) key[3 * i + k] = noMinus(a[k]);
    const f32* t = (const f32*)(data + p->uv + i * p->uvStride); m->uv[2 * i] = p->tangent ? t[0] : 0; m->uv[2 * i + 1] = p->tangent ? t[1] : 0;
  }
  m->weld = sameAs(key, n, 3);
  u32* last = key; for (u32 i = 0; i < n; i++) last[i] = 0;
  for (u32 i = 0; i < n; i++) { m->mate[i] = last[m->weld[i]]; last[m->weld[i]] = i + 1; }
  // Neighbours: of the triangles with this edge the other way round the first.
  u8* mark = top; u32 bits = 4; while (1u << bits < 6 * nt) bits++;
  u32* table = take(4u << bits); __builtin_memset(table, 0, 4u << bits);
#define EDGE(e, a, b) const u32 a = m->weld[m->index[e]], b = m->weld[m->index[(e) % 3 == 2 ? (e) - 2 : (e) + 1]]
#define EACH(h, a, b) const u32 h##w[2] = { a, b }; u32 h = hashWords(h##w, 2) >> (32 - bits)
  for (u32 e = 0; e < 3 * nt; e++) { EDGE(e, a, b); EACH(h, a, b); for (; table[h]; h = (h + 1) & ((1u << bits) - 1)) { EDGE(table[h] - 1, c, d); if (c == a && d == b) break; } if (!table[h]) table[h] = e + 1; }
  for (u32 e = 0; e < 3 * nt; e++) { EDGE(e, a, b); EACH(h, b, a); m->across[e] = -1; for (; table[h]; h = (h + 1) & ((1u << bits) - 1)) { EDGE(table[h] - 1, c, d); if (c == b && d == a) { if ((table[h] - 1) / 3 != e / 3) m->across[e] = (int)table[h] - 1; break; } } }
  // Both ways, or not at all.
  for (u32 e = 0; e < 3 * nt; e++) if (m->across[e] >= 0 && m->across[m->across[e]] != (int)e) m->across[e] = -1;
  for (u32 t = 0; t < nt; t++) m->partner[t] = -1;
  top = mark;
  return 1;
}
static inline u32 cornerOf(const Mesh* m, u32 t, int c) { return m->index[3 * t + (c > 2 ? c - 3 : c)]; }
static inline void facesOf(Mesh* m) { for (u32 t = 0; t < m->nt; t++) { const V3 a = m->pose[cornerOf(m, t, 0)]; m->face[t] = cross(minus(m->pose[cornerOf(m, t, 1)], a), minus(m->pose[cornerOf(m, t, 2)], a)); } }
// What a triangle, or the quad it is in, gives to the normal at one of its corners. how: the edge to the other half of the
// quad (counted from the corner: 0 and 2 meet it, 1 is opposite) or -1. half: a corner on the diagonal is met by both.
static inline V3 share(const Mesh* m, u32 t, int c, int how, int half) {
  const V3 v = m->pose[cornerOf(m, t, c)]; V3 a = minus(m->pose[cornerOf(m, t, c + 1)], v), b = minus(m->pose[cornerOf(m, t, c + 2)], v);
  if (how < 0) return times(m->face[t], angleOf(a, b));
  const u32 e = (u32)m->across[3 * t + (c + how) % 3], u = e / 3; const int k = (int)(e % 3); const V3 f = plus(m->face[t], m->face[u]);
  if (how == 1) return times(f, angleOf(a, b));
  // The corner of the other half that lies off the diagonal.
  const V3 far = minus(m->pose[cornerOf(m, u, k + 2)], v);
  if (how == 0) a = far; else b = far;
  return times(f, half ? angleOf(a, b) * .5 : angleOf(a, b));
}
// Sums for the groups; group: a vertex of the same group that comes first.
typedef struct { u32 *from, *item; } Lists; // the items of each key, one after the other
static Lists listsOf(const u32* key, u32 n, u32 keys) {
  Lists l = { take(4 * keys + 8), 0 }; __builtin_memset(l.from, 0, 4 * keys + 8);
  for (u32 i = 0; i < n; i++) if (key[i] != ~0u) l.from[key[i] + 2]++;
  for (u32 i = 2; i < keys + 2; i++) l.from[i] += l.from[i - 1];
  l.item = take(4 * l.from[keys + 1] + 4); for (u32 i = 0; i < n; i++) if (key[i] != ~0u) l.item[l.from[key[i] + 1]++] = i;
  return l;
}
// The edge to the other half of the quad as share() wants it; -2 for a corner that the other half gives.
static inline int halfAt(const Mesh* m, u32 t, int c) {
  if (m->partner[t] < 0) return -1;
  int how = m->partner[t] - c; if (how < 0) how += 3;
  return how != 1 && m->across[3 * t + (u32)m->partner[t]] / 3 < (int)t ? -2 : how;
}
static void sumNormals(Mesh* m, const u32* group) {
  facesOf(m);
  for (u32 i = 0; i < m->n; i++) m->sum[i] = v3(0, 0, 0);
  for (u32 t = 0; t < m->nt; t++) for (int c = 0; c < 3; c++) {
    const int how = halfAt(m, t, c); if (how == -2) continue;
    const u32 g = group[cornerOf(m, t, c)]; m->sum[g] = plus(m->sum[g], share(m, t, c, how, 0));
  }
}

// ---- Tangents ----
static f64 uvLength(const Mesh* m, u32 a, u32 b) { const f64 x = (f64)m->uv[2 * a] - m->uv[2 * b], y = (f64)m->uv[2 * a + 1] - m->uv[2 * b + 1]; return x * x + y * y; }
static u32 root(u32* up, u32 i) { while (up[i] != i) i = up[i] = up[up[i]]; return i; }
// A quad is cut along the shorter diagonal of the texture; corners share a tangent when their triangles share an edge.
static void planTangents(Mesh* m) {
  m->corner = take(12 * m->nt); u32 n = 0;
  for (u32 t = 0; t < m->nt; t++) {
    const int p = m->partner[t];
    if (p < 0) { for (int c = 0; c < 3; c++) m->corner[n++] = cornerOf(m, t, c); continue; }
    const u32 e = (u32)m->across[3 * t + p]; if (e / 3 < t) continue;
    const u32 a = cornerOf(m, t, p + 2), b = cornerOf(m, t, p), c = cornerOf(m, e / 3, (int)(e % 3) + 2), d = cornerOf(m, t, p + 1);
    const int other = uvLength(m, a, c) < uvLength(m, b, d); const u32 q[6] = { a, b, other ? c : d, other ? a : b, c, d };
    for (int k = 0; k < 6; k++) m->corner[n++] = q[k];
  }
  m->corners = n; m->turn = take(n / 3 + 1); m->family = take(4 * n + 4);
  for (u32 t = 0; t < n / 3; t++) {
    const f32 *a = m->uv + 2 * m->corner[3 * t], *b = m->uv + 2 * m->corner[3 * t + 1], *c = m->uv + 2 * m->corner[3 * t + 2];
    const f64 area = ((f64)b[0] - a[0]) * ((f64)c[1] - a[1]) - ((f64)b[1] - a[1]) * ((f64)c[0] - a[0]); m->turn[t] = area > 0 ? 1 : area < 0 ? 0 : 2;
  }
  u8* mark = top; u32* key = take(32 * m->n);
  for (u32 i = 0; i < m->n; i++) { u32* k = key + 8 * i; const f32* q = normalAt(m, i); k[0] = m->weld[i]; for (int c = 0; c < 3; c++) k[1 + c] = noMinus(q[c]); k[4] = noMinus(m->uv[2 * i]); k[5] = noMinus(m->uv[2 * i + 1]); k[6] = k[7] = 0; }
  const u32* same = sameAs(key, m->n, 8);
  u32 bits = 4; while (1u << bits < 4 * n) bits++;
  // Edges by their two ends and the turn of the triangle; the first of a kind stands for the others.
  u32* table = take(4u << bits); __builtin_memset(table, 0, 4u << bits);
  for (u32 i = 0; i < n; i++) m->family[i] = i;
#define SIDE(e, a, b) const u32 a = same[m->corner[e]] * 4 + m->turn[(e) / 3], b = same[m->corner[(e) % 3 == 2 ? (e) - 2 : (e) + 1]]
  for (u32 e = 0; e < n; e++) {
    if (m->turn[e / 3] == 2) continue;
    SIDE(e, a, b); EACH(h, a, b);
    for (; table[h]; h = (h + 1) & ((1u << bits) - 1)) { SIDE(table[h] - 1, c, d); if (c == a && d == b) break; }
    if (!table[h]) table[h] = e + 1;
  }
  for (u32 e = 0; e < n; e++) {
    if (m->turn[e / 3] == 2) continue;
    const u32 a = same[m->corner[e]], b = same[m->corner[e % 3 == 2 ? e - 2 : e + 1]]; EACH(h, b * 4 + m->turn[e / 3], a);
    for (; table[h]; h = (h + 1) & ((1u << bits) - 1)) { SIDE(table[h] - 1, c, d); if (c == b * 4 + m->turn[e / 3] && d == a) break; }
    if (!table[h]) continue;
    const u32 f = table[h] - 1, e2 = e % 3 == 2 ? e - 2 : e + 1, f2 = f % 3 == 2 ? f - 2 : f + 1;
    m->family[root(m->family, e)] = root(m->family, f2); m->family[root(m->family, e2)] = root(m->family, f);
  }
  for (u32 i = 0; i < n; i++) m->family[i] = root(m->family, i);
  top = mark;
}
// Along the first texture coordinate of a triangle; what a corner of it gives to the tangent.
static V3 alongUv(const Mesh* m, u32 t) {
  const u32* q = m->corner + 3 * t; const f32 *a = m->uv + 2 * q[0], *b = m->uv + 2 * q[1], *c = m->uv + 2 * q[2];
  const V3 s = unit(minus(times(minus(m->pose[q[1]], m->pose[q[0]]), (f64)c[1] - a[1]), times(minus(m->pose[q[2]], m->pose[q[0]]), (f64)b[1] - a[1])));
  return m->turn[t] ? s : times(s, -1);
}
static V3 tangentShare(const Mesh* m, const V3* normal, V3 s, u32 e) {
  const u32 *q = m->corner + e / 3 * 3, k = e % 3, v = q[k]; const V3 n = normal[v], o = unit(minus(s, times(n, dot(n, s)))); V3 x = minus(m->pose[q[k == 2 ? 0 : k + 1]], m->pose[v]), y = minus(m->pose[q[k ? k - 1 : 2]], m->pose[v]);
  x = minus(x, times(n, dot(n, x))); y = minus(y, times(n, dot(n, y)));
  return times(o, angleOf(x, y));
}
// to: the tangent of each vertex, before it is brought to length one.
static void sumTangents(const Mesh* m, const V3* normal, V3* by, V3* to) {
  for (u32 i = 0; i < m->corners; i++) by[i] = v3(0, 0, 0);
  for (u32 i = 0; i < m->n; i++) to[i] = v3(0, 0, 0);
  for (u32 t = 0; t < m->corners / 3; t++) {
    if (m->turn[t] == 2) continue;
    const V3 s = alongUv(m, t);
    for (u32 e = 3 * t; e < 3 * t + 3; e++) { V3* g = &by[m->family[e]]; *g = plus(*g, tangentShare(m, normal, s, e)); }
  }
  for (u32 i = 0; i < m->corners; i++) to[m->corner[i]] = by[m->family[i]];
}

// ---- Coding ----
OWN Row nearby; // of codeClose
enum { ACROSS = 0, THIRD, ALONG, OTHERS, OFFSET, BIT = 24, QUAD, GROUP, SAME, SIDE, NUDGE };
static inline u32 bitOf(int kind, u32 v, u32 a, u32 b, u32 c, int choice) { return field(kind, 1, v, a, b, c, 0, choice); }
typedef struct { Series a[3], b[3], third, along, others; Near near[4]; u32 past[3], nudges; } Vectors;
// A number that follows from others but for rounding: how many steps it is off, or that it is the second guess.
static f32 codeClose(int kind, Series* s, u32* past, const f32* guess, Near* near, f32 value) {
  static const i8 STEPS[8] = { 0, 1, -1, 2, -2, 0, 0, 0 }; const i64 one_ = orderOf(guess[0]); u32 v = 6;
#ifdef ENCODE
  const i64 d = orderOf(value) - one_; v = d == 0 ? 0 : d == 1 ? 1 : d == -1 ? 2 : d == 2 ? 3 : d == -2 ? 4 : orderOf(value) == orderOf(guess[1]) ? 5 : 6;
#endif
  const u32 c = (*past & 63) + 64 * (u32)(kind - THIRD); v = two(&coder, &nearby[c], &nearby[64 * 4 + (*past & 511)], 8, v); *past = *past * 8 + v;
  if (v < 5) return asFloat(fromOrder(one_ + STEPS[v]));
  return v == 5 ? guess[1] : asFloat(codeFloat(kind, s, guess, 2, near, bitsOf(value)));
}
// A vector of length one: its two smaller parts, then the largest, which follows from them but for rounding.
static void codeUnit(Vectors* s, const V3* guess, int guesses, f32* value) {
  const f64 x = size1(guess[0].x), y = size1(guess[0].y), z = size1(guess[0].z); const int most = x >= y && x >= z ? 0 : y >= z ? 1 : 2; f64 left = 1;
  for (int k = 0, i = 0; k < 3; k++) {
    if (k == most) continue;
    f32 g[3]; for (int j = 0; j < guesses; j++) g[j] = usable(axis(guess[j], k));
    value[k] = asFloat(codeFloat(ACROSS, &s->a[k], g, guesses, &s->near[i++], bitsOf(value[k]))); const f64 v = usable(value[k]); left -= v * v;
  }
  const f64 l = left > 0 ? __builtin_sqrt(left) : 0; const f32 g[2] = { usable(axis(guess[0], most) < 0 ? -l : l), usable(axis(guess[0], most) < 0 ? l : -l) };
  value[most] = codeClose(THIRD, &s->third, &s->past[0], g, &s->near[2], value[most]);
}
// A vector of length one across the normal: one part, then the two that follow from it.
static void codeAcross(Vectors* s, V3 n, const V3* guess, int guesses, f32* value) {
  V3 e = unit(minus(guess[0], times(n, dot(n, guess[0]))));
  if (!(dot(e, e) > .5)) e = unit(cross(n, size1(n.x) < .7 ? v3(1, 0, 0) : v3(0, 1, 0)));
  const V3 f = cross(n, e); const f64 x = size1(f.x), y = size1(f.y), z = size1(f.z); const int k = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
  f32 g[3]; for (int j = 0; j < guesses; j++) g[j] = usable(axis(j ? guess[j] : e, k));
  value[k] = asFloat(codeFloat(ALONG, &s->along, g, guesses, &s->near[3], bitsOf(value[k])));
  // e cos + f sin, where the part k is known.
  const f64 v = usable(value[k]), p = axis(e, k), q = axis(f, k), l = p * p + q * q, d = l - v * v, r = d > 0 ? __builtin_sqrt(d) : 0;
  const f64 s1 = l > 0 ? (v * q + p * r) / l : 0, c1 = l > 0 ? (v * p - q * r) / l : 1, s2 = l > 0 ? (v * q - p * r) / l : 0, c2 = l > 0 ? (v * p + q * r) / l : 1;
  const V3 one = plus(times(e, c1), times(f, s1)), two = plus(times(e, c2), times(f, s2)); const int first = c1 >= c2;
  for (int i = 0; i < 3; i++) if (i != k) {
    const f32 h[2] = { usable(axis(first ? one : two, i)), usable(axis(first ? two : one, i)) };
    value[i] = codeClose(OTHERS, &s->others, &s->past[1], h, &s->near[i == (k + 1) % 3 ? 0 : 1], value[i]);
  }
}
// The difference as it is stored, from both ends.
static void codeOffset(Vectors* s, const f32* from, const f32* to, u32* stored) {
  u32 like[3], all = 0; for (int k = 0; k < 3; k++) { like[k] = bitsOf(to[k] - from[k]); all |= (u32)(stored[k] == like[k]) << k; }
  all = s->nudges = one(&coder, &nearby[64 * 4 + 512 + s->nudges], 8, all);
  for (int k = 0; k < 3; k++) if (all >> k & 1) stored[k] = like[k]; else { const f32 g[1] = { usable(asFloat(like[k])) }; stored[k] = codeFloat(OFFSET, &s->b[k], g, 1, &s->near[2], stored[k]); }
}

#ifdef ENCODE
// ---- What the packer finds out ----
static u32 (*votes)[4]; // for each triangle and edge: how often it is the diagonal of a quad; 3: a triangle
// Tries all ways in which the triangles around a vertex can be halves of quads. shapes: of which poses, `aim` the normal.
typedef struct { u32 t; int c; } Fan;
static void tryQuads(Mesh* m, const Fan* fan, int k, V3 (*parts)[8][4], int poses, const V3* aim, f64 good) {
  int way[8] = { 0 }, best[8] = { 0 }; f64 least = 9; int mirror[8][4];
  // Edge c + 2 of a corner is met by the neighbour as its edge 0, and the other way round.
  for (int i = 0; i < k; i++) for (int h = 0; h < 4; h++) {
    mirror[i][h] = -1; // 0: none, 1: edge at the corner, 2: opposite, 3: the edge that ends at the corner
    if (!h) { mirror[i][h] = 9; continue; }
    const int e = m->across[3 * fan[i].t + (u32)(fan[i].c + h - 1) % 3];
    if (e < 0) continue;
    if (h == 2) { mirror[i][h] = 9; continue; }
    for (int j = 0; j < k; j++) if (fan[j].t == (u32)e / 3) mirror[i][h] = j;
  }
  for (;;) {
    int ok = 1;
    for (int i = 0; i < k && ok; i++) { const int o = mirror[i][way[i]]; ok = o == 9 || (o >= 0 && way[o] == 4 - way[i] && mirror[o][way[o]] == i); }
    if (ok) {
      f64 worst = 0;
      for (int q = 0; q < poses && worst < least; q++) { V3 s = v3(0, 0, 0); for (int i = 0; i < k; i++) s = plus(s, parts[q][i][way[i]]); const V3 d = minus(unit(s), aim[q]); const f64 l = dot(d, d); if (l > worst) worst = l; }
      if (worst < least) { least = worst; for (int i = 0; i < k; i++) best[i] = way[i]; }
    }
    int i = 0; while (i < k && ++way[i] == 4) way[i++] = 0;
    if (i == k) break;
  }
  if (least < good) for (int i = 0; i < k; i++) votes[fan[i].t][best[i] ? (fan[i].c + best[i] - 1) % 3 : 3] += least < good / 10 ? 8 : 3;
}
// Which triangles meet the vertices of each group.
static u32* fansOf(const Mesh* m, const u32* group, Fan** all) {
  u32* from = take(4 * m->n + 8); __builtin_memset(from, 0, 4 * m->n + 8); Fan* fan = take(sizeof(Fan) * 3 * m->nt + 8);
  for (u32 i = 0; i < 3 * m->nt; i++) from[group[m->index[i]] + 2]++;
  for (u32 i = 2; i < m->n + 2; i++) from[i] += from[i - 1];
  for (u32 i = 0; i < 3 * m->nt; i++) { Fan* f = &fan[from[group[m->index[i]] + 1]++]; f->t = i / 3; f->c = (int)(i % 3); }
  *all = fan; return from;
}
static void sharesAt(const Mesh* m, const Fan* fan, int k, V3 (*parts)[4]) {
  for (int i = 0; i < k; i++) for (int h = 0; h < 4; h++) parts[i][h] = h && m->across[3 * fan[i].t + (u32)(fan[i].c + h - 1) % 3] < 0 ? v3(0, 0, 0) : share(m, fan[i].t, fan[i].c, h - 1, 1);
}
static void findQuads(Mesh* m) {
  // The most votes first.
  u32 high = 0;
  for (u32 t = 0; t < m->nt; t++) for (int c = 0; c < 3; c++) if (votes[t][c] > high) high = votes[t][c];
  for (u32 level = 2 * high; level; level--) for (u32 t = 0; t < m->nt; t++) if (m->partner[t] < 0) for (int c = 0; c < 3; c++) {
    const int e = m->across[3 * t + (u32)c]; if (e < 0 || (u32)e / 3 < t || m->partner[e / 3] >= 0) continue;
    const u32 w = votes[t][c] + votes[e / 3][e % 3];
    if (w == level && w > votes[t][3] + votes[e / 3][3]) { m->partner[t] = c; m->partner[e / 3] = e % 3; break; }
  }
}
#endif

// Which vertices of a position share a normal: for each vertex the first of its group.
static void codeGroups(const Mesh* m, u32* group, int kind) {
  u32 last = 1;
  for (u32 i = 0; i < m->n; i++) {
    const u32 want = group[i]; u32 got = i, tried = 0;
    for (u32 j = m->mate[i]; j; j = m->mate[j - 1]) {
      if (group[j - 1] != j - 1) continue;
      const int uv = m->uv[2 * i] == m->uv[2 * (j - 1)] && m->uv[2 * i + 1] == m->uv[2 * (j - 1) + 1];
      last = bitOf(GROUP, want == j - 1, last, (u32)uv, tried++ * 2 + (u32)kind, kind);
      if (last) { got = j - 1; break; }
    }
    group[i] = got;
  }
}

typedef struct { u32 start, count, flags; } Shape;
static inline u32 vertexOf(const u8* record) { return *(const u32*)(record + 36); }
#include "geometry.c"

static int codeMesh(u8* data, const Place* p) {
  { u8* mark = top; if (!codeGeometry(data, p)) return 0; top = mark; }
  Mesh mesh, *m = &mesh;
  if (!openMesh(m, data, p)) return 0;
  const u32 n = m->n, nt = m->nt; u32 *group = take(4 * n), *inShapes = take(4 * n); const u8* records = data + p->records; const Shape* shapes = (const Shape*)(data + p->shapes);
  for (u32 s = 0; s < p->shapeCount; s++) if (shapes[s].start > p->recordCount || shapes[s].count > p->recordCount - shapes[s].start) return 0;
  for (u32 r = 0; r < p->recordCount; r++) if (vertexOf(records + 40 * r) >= n) return 0;
#ifdef ENCODE
  if (p->tangent) for (u32 i = 0; i < n; i++) if (size1(tangentAt(m, i)[3]) != 1) return 0;
  {
    u8* mark = top; votes = take(16 * nt); __builtin_memset(votes, 0, 16 * nt);
    V3 (*parts)[8][4] = take(sizeof(V3) * 32 * 3); Fan* fans; V3 aim[3];
    // Vertices of one position with the same normal.
    for (u32 i = 0; i < n; i++) { group[i] = i; const V3 a = vectorAt(normalAt(m, i)); for (u32 j = m->mate[i]; j; j = m->mate[j - 1]) { const V3 d = minus(a, vectorAt(normalAt(m, j - 1))); if (group[j - 1] == j - 1 && dot(d, d) < 1e-9) { group[i] = j - 1; break; } } }
    facesOf(m); const u32* from = fansOf(m, group, &fans);
    for (u32 g = 0; g < n; g++) { const int k = (int)(from[g + 1] - from[g]); if (group[g] != g || k < 2 || k > 8) continue; sharesAt(m, fans + from[g], k, parts[0]); aim[0] = vectorAt(normalAt(m, g)); tryQuads(m, fans + from[g], k, parts, 1, aim, 1e-10); }
    // The same in the shapes: where the records of each vertex are.
    for (u32 i = 0; i < n; i++) inShapes[i] = i;
    if (p->recordCount) {
      u32 *first = take(4 * n + 4), *next = take(4 * p->recordCount); u16* shapeOf = take(2 * p->recordCount); __builtin_memset(first, 0, 4 * n);
      for (u32 s = p->shapeCount; s--;) for (u32 r = shapes[s].start + shapes[s].count; r-- > shapes[s].start;) { const u32 v = vertexOf(records + 40 * r); next[r] = first[v]; first[v] = r + 1; shapeOf[r] = (u16)s; }
#define SHAPED(r, v) plus(vectorAt(normalAt(m, v)), vectorAt((const f32*)(records + 40 * (r) + 12)))
      for (u32 i = 0; i < n; i++) for (u32 j = m->mate[i]; j; j = m->mate[j - 1]) {
        if (inShapes[j - 1] != j - 1) continue;
        u32 a = first[i], b = first[j - 1], both = 0, bad = 0;
        while (a && b) {
          const u32 s = shapeOf[a - 1], t = shapeOf[b - 1];
          if (s < t) a = next[a - 1]; else if (t < s) b = next[b - 1];
          else { const V3 d = minus(SHAPED(a - 1, i), SHAPED(b - 1, j - 1)); both++; bad += dot(d, d) > 1e-12; a = next[a - 1]; b = next[b - 1]; }
        }
        if (both ? bad * 4 < both : 1) { inShapes[i] = j - 1; break; }
      }
      from = fansOf(m, inShapes, &fans);
      // Up to three shapes for each group: the first, the one that differs most from it, one in the middle.
      u32 (*use)[3] = take(12 * n); __builtin_memset(use, 0, 12 * n);
      for (u32 g = 0; g < n; g++) if (inShapes[g] == g && first[g]) { u32 count = 0; f64 most = 0; const V3 a = SHAPED(first[g] - 1, g); for (u32 r = first[g]; r; r = next[r - 1]) count++; use[g][0] = first[g]; u32 i = 0; for (u32 r = first[g]; r; r = next[r - 1], i++) { const V3 d = minus(SHAPED(r - 1, g), a); if (dot(d, d) > most) { most = dot(d, d); use[g][1] = r; } if (i == count / 2 && i) use[g][2] = r; } }
      for (u32 g = 0; g < n; g++) {
        const int k = (int)(from[g + 1] - from[g]); if (inShapes[g] != g || k < 2 || k > 8 || !use[g][0]) continue;
        int poses = 0;
        for (int q = 0; q < 3; q++) if (use[g][q]) {
          const u32 r = use[g][q] - 1, s = shapeOf[r];
          // Only the triangles around it and their neighbours are looked at.
          for (int i = 0; i < k; i++) for (int e = 0; e < 4; e++) { const int o = e == 3 ? (int)(3 * fans[from[g] + (u32)i].t) : m->across[3 * fans[from[g] + (u32)i].t + (u32)e]; if (o < 0) continue; for (int c = 0; c < 3; c++) { const u32 v = cornerOf(m, (u32)o / 3, c); m->pose[v] = m->rest[v]; for (u32 x = first[v]; x; x = next[x - 1]) if (shapeOf[x - 1] == s) m->pose[v] = plus(m->rest[v], vectorAt((const f32*)(records + 40 * (x - 1)))); } }
          for (int i = 0; i < k; i++) for (int e = 0; e < 4; e++) { const int o = e == 3 ? (int)(3 * fans[from[g] + (u32)i].t) : m->across[3 * fans[from[g] + (u32)i].t + (u32)e]; if (o < 0) continue; const u32 t = (u32)o / 3; const V3 a = m->pose[cornerOf(m, t, 0)]; m->face[t] = cross(minus(m->pose[cornerOf(m, t, 1)], a), minus(m->pose[cornerOf(m, t, 2)], a)); }
          sharesAt(m, fans + from[g], k, parts[poses]); aim[poses++] = SHAPED(r, g);
        }
        tryQuads(m, fans + from[g], k, parts, poses, aim, 1e-9);
      }
      for (u32 i = 0; i < n; i++) m->pose[i] = m->rest[i];
    }
    findQuads(m); top = mark;
  }
#endif
  // Quads.
  facesOf(m); u32 last = 0; int* got = take(4 * nt); for (u32 t = 0; t < nt; t++) got[t] = -1;
  for (u32 t = 0; t < nt; t++) for (int c = 0; c < 3 && got[t] < 0; c++) {
    const int e = m->across[3 * t + (u32)c]; const u32 u = (u32)e / 3;
    if (e < 0 || u < t || got[u] >= 0) continue;
    const f64 bend = dot(unit(m->face[t]), unit(m->face[u])); const V3 a = m->pose[cornerOf(m, t, c)], b = m->pose[cornerOf(m, t, c + 1)], x = m->pose[cornerOf(m, t, c + 2)], y = m->pose[cornerOf(m, u, e % 3 + 2)];
    const f64 l = dot(minus(a, b), minus(a, b)), o = dot(minus(x, y), minus(x, y)); const V3 ends[4] = { minus(a, x), minus(b, x), minus(a, y), minus(b, y) }; u32 longest = 0;
    for (int k = 0; k < 4; k++) longest += dot(ends[k], ends[k]) < l;
    const u32 flat = bend > .9999 ? 0 : bend > .999 ? 1 : bend > .99 ? 2 : bend > .95 ? 3 : bend > .8 ? 4 : 5, ratio = l < o * .5 ? 0 : l < o * .8 ? 1 : l < o * 1.25 ? 2 : l < o * 2 ? 3 : 4, near = u - t < 4 ? u - t : 4;
    last = bitOf(QUAD, m->partner[t] == c, longest * 8 + flat, ratio * 8 + near, last * 4 + (u32)c, (int)longest);
    if (last) { got[t] = c; got[u] = e % 3; }
  }
  m->partner = got;
  if (failed) return 0;
  codeGroups(m, group, 0);
  // Normals.
  Vectors* s = take(sizeof(Vectors)); __builtin_memset(s, 0, sizeof(Vectors)); V3 *normal = take(sizeof(V3) * n), *tangent = take(sizeof(V3) * n), *by = take(sizeof(V3) * (3 * nt + 1));
  sumNormals(m, group); u32 same = 0;
  for (u32 i = 0; i < n; i++) {
    f32* v = normalAt(m, i); const u32 g = group[i]; int equal = 0;
    if (g != i) { const f32* w = normalAt(m, g); equal = (int)(same = bitOf(SAME, bitsOf(v[0]) == bitsOf(w[0]) && bitsOf(v[1]) == bitsOf(w[1]) && bitsOf(v[2]) == bitsOf(w[2]), same, 0, 0, 0)); if (equal) for (int k = 0; k < 3; k++) v[k] = w[k]; }
    if (!equal) { const V3 guess[2] = { unit(m->sum[g]), i ? normal[i - 1] : v3(0, 0, 1) }; codeUnit(s, guess, 2, v); }
    normal[i] = v3(usable(v[0]), usable(v[1]), usable(v[2]));
    if (failed) return 0;
  }
  // Tangents.
  if (p->tangent) {
    planTangents(m); sumTangents(m, normal, by, tangent);
    u32* turn = take(4 * n); __builtin_memset(turn, 0, 4 * n); for (u32 i = 0; i < m->corners; i++) turn[m->corner[i]] = m->turn[i / 3] + 1u;
    __builtin_memset(s, 0, sizeof(Vectors)); same = 0; last = 0; V3 before = v3(1, 0, 0);
    for (u32 i = 0; i < n; i++) {
      f32* v = tangentAt(m, i); const u32 j = m->mate[i]; int equal = 0;
      if (j) { const f32* w = tangentAt(m, j - 1); const V3 d = minus(tangent[i], tangent[j - 1]); equal = (int)(same = bitOf(SAME, bitsOf(v[0]) == bitsOf(w[0]) && bitsOf(v[1]) == bitsOf(w[1]) && bitsOf(v[2]) == bitsOf(w[2]), same, dot(d, d) == 0, 0, 1)); if (equal) for (int k = 0; k < 3; k++) v[k] = w[k]; }
      if (!equal) { const V3 guess[3] = { unit(tangent[i]), before, j ? vectorAt(tangentAt(m, j - 1)) : v3(0, 0, 0) }; codeAcross(s, normal[i], guess, j ? 3 : 2, v); }
      before = v3(usable(v[0]), usable(v[1]), usable(v[2])); last = bitOf(SIDE, v[3] < 0, turn[i], last, 0, 0); v[3] = last ? -1.f : 1.f;
      if (failed) return 0;
    }
  }
  if (!p->recordCount) return 1;
  // Shapes: the normal and tangent that a vertex has in a shape. What the last shape was off is taken to be so again.
  codeGroups(m, inShapes, 1);
  V3 *offNormal = take(sizeof(V3) * n), *offTangent = take(sizeof(V3) * n), *wasNormal = take(sizeof(V3) * n), *wasTangent = take(sizeof(V3) * n), *now = take(sizeof(V3) * n), *across = take(sizeof(V3) * n);
  u32 *lastRecord = take(4 * n), *done = take(4 * n); __builtin_memset(lastRecord, 0, 4 * n); __builtin_memset(done, 0, 4 * n); __builtin_memset(s, 0, sizeof(Vectors));
  sumNormals(m, inShapes); for (u32 i = 0; i < n; i++) { wasNormal[i] = unit(m->sum[inShapes[i]]); offNormal[i] = offTangent[i] = v3(0, 0, 0); wasTangent[i] = p->tangent ? unit(tangent[i]) : v3(0, 0, 0); }
  Vectors* w = take(sizeof(Vectors)); __builtin_memset(w, 0, sizeof(Vectors)); u32 like[2] = { 0, 0 }; V3 *actual = take(sizeof(V3) * n);
  // Of a shape only what lies around its vertices is worked out: the corners of each group, and those that share a tangent.
  // Whatever has the number of the shape is of this shape.
  Lists around, ways; u32 *known = take(4 * n), *faced = take(4 * nt), *given = 0, *cut = 0, *last_ = 0; __builtin_memset(known, 0, 4 * n); __builtin_memset(faced, 0, 4 * nt);
  { u32* key = take(12 * nt); for (u32 t = 0; t < nt; t++) for (int c = 0; c < 3; c++) key[3 * t + (u32)c] = halfAt(m, t, c) == -2 ? ~0u : inShapes[cornerOf(m, t, c)]; around = listsOf(key, 3 * nt, n); }
  if (p->tangent) {
    u32* key = take(4 * m->corners + 4); given = take(4 * m->corners + 4); cut = take(4 * m->corners + 4); last_ = take(4 * n);
    __builtin_memset(given, 0, 4 * m->corners); __builtin_memset(cut, 0, 4 * m->corners); for (u32 i = 0; i < n; i++) last_[i] = ~0u;
    for (u32 i = 0; i < m->corners; i++) { key[i] = m->turn[i / 3] == 2 ? ~0u : m->family[i]; last_[m->corner[i]] = m->family[i]; }
    ways = listsOf(key, m->corners, m->corners);
  }
  for (u32 i = 0; i < n; i++) actual[i] = normal[i];
  V3* along = p->tangent ? take(sizeof(V3) * (m->corners / 3 + 1)) : 0;
#define FACED(t) if (faced[t] != q + 1) { faced[t] = q + 1; const V3 a = m->pose[cornerOf(m, t, 0)]; m->face[t] = cross(minus(m->pose[cornerOf(m, t, 1)], a), minus(m->pose[cornerOf(m, t, 2)], a)); }
  for (u32 q = 0; q < p->shapeCount; q++) {
    const u32 start = shapes[q].start, end = start + shapes[q].count;
    for (u32 r = start; r < end; r++) { u8* at = data + p->records + 40 * r; const u32 v = vertexOf(at); m->pose[v] = plus(m->rest[v], vectorAt((const f32*)at)); }
    for (int part = 0; part < (p->tangent ? 2 : 1); part++) {
      V3 *off = part ? offTangent : offNormal, *was = part ? wasTangent : wasNormal; Vectors* z = part ? w : s;
      for (u32 r = start; r < end; r++) {
        u8* at = data + p->records + 40 * r; const u32 v = vertexOf(at), g = inShapes[v]; u32* stored = (u32*)(at + (part ? 24 : 12)); const f32* from = part ? tangentAt(m, v) : normalAt(m, v);
        if (!part && known[g] != q + 1) {
          V3 sum = v3(0, 0, 0); known[g] = q + 1;
          for (u32 k = around.from[g]; k < around.from[g + 1]; k++) { const u32 t = around.item[k] / 3; const int c = (int)(around.item[k] % 3), how = halfAt(m, t, c); FACED(t) if (how >= 0) { const u32 u = (u32)m->across[3 * t + (u32)m->partner[t]] / 3; FACED(u) } sum = plus(sum, share(m, t, c, how, 0)); }
          m->sum[g] = unit(sum);
        }
        const u32 way = part ? last_[v] : ~0u;
        if (way != ~0u && given[way] != q + 1) {
          V3 sum = v3(0, 0, 0); given[way] = q + 1;
          for (u32 k = ways.from[way]; k < ways.from[way + 1]; k++) { const u32 e = ways.item[k], t = e / 3; if (cut[t] != q + 1) { cut[t] = q + 1; along[t] = alongUv(m, t); } sum = plus(sum, tangentShare(m, actual, along[t], e)); }
          by[way] = unit(sum);
        }
        const V3 guess = !part ? m->sum[g] : way != ~0u ? by[way] : v3(0, 0, 0), moved = minus(guess, was[v]); const f64 far = dot(moved, moved); const u32 still = far == 0 ? 0 : far < 1e-12 ? 1 : 2;
        const u32* old = lastRecord[v] ? (const u32*)(data + p->records + 40 * (lastRecord[v] - 1) + (part ? 24 : 12)) : 0;
        const u32 again = bitOf(SAME, old ? stored[0] == old[0] && stored[1] == old[1] && stored[2] == old[2] : !(stored[0] | stored[1] | stored[2]), still * 2 + !old, like[part], (u32)part, 2 + part);
        like[part] = (like[part] * 2 + again) & 7; f32 to[3];
        for (int k = 0; k < 3; k++) to[k] = asFloat(stored[k]) + from[k];
        if (again) { for (int k = 0; k < 3; k++) { stored[k] = old ? old[k] : 0; to[k] = asFloat(stored[k]) + from[k]; } }
        else {
          // A vertex of the same group that this shape has had already.
          u32 j = m->mate[v]; int equal = 0;
          while (j && (done[j - 1] != q * 2 + 1 + (u32)part || inShapes[j - 1] != g)) j = m->mate[j - 1];
          const V3 other = j ? (part ? across : now)[j - 1] : v3(0, 0, 0);
          if (j) equal = (int)bitOf(SAME, to[0] == other.x && to[1] == other.y && to[2] == other.z, still, (u32)part, 0, 4 + part);
          if (equal) { to[0] = (f32)other.x; to[1] = (f32)other.y; to[2] = (f32)other.z; }
          else { const V3 all[3] = { plus(guess, off[v]), guess, old ? plus(vectorAt((const f32*)old), vectorAt(from)) : vectorAt(from) }; if (part) codeAcross(z, actual[v], all, 3, to); else codeUnit(z, all, 3, to); }
          codeOffset(z, from, to, stored);
        }
        const V3 have = v3(usable(to[0]), usable(to[1]), usable(to[2])); off[v] = minus(have, guess); was[v] = guess; (part ? across : now)[v] = have; done[v] = q * 2 + 1 + (u32)part;
        if (!part) actual[v] = have;
        if (failed) return 0;
      }
    }
    for (u32 r = start; r < end; r++) { const u32 v = vertexOf(data + p->records + 40 * r); lastRecord[v] = r + 1; m->pose[v] = m->rest[v]; actual[v] = normal[v]; }
  }
  return 1;
}
