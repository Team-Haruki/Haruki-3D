// Unity's animation constraints (src/engine/unityConstraintRuntime.ts) and PJSK's extra bones
// (src/engine/sekaiExtraBoneRuntime.ts), computed in Unity's space: position (-x, y, z), rotation (x, -y, -z, w).
//
// f64 where three.js's own vectors, quaternions and matrices are meant (their formulas term by term), f32 where the engine
// rounds. What does not change is prepared by the TypeScript side.
#include "kernel.h"

__attribute__((import_module("math"), import_name("atan2"))) f64 atan264(f64, f64);
static const f64 RADIANS = 3.141592653589793 / 180, DEGREES = 180 / 3.141592653589793;

// A node (t: its transform) and its ancestors, nearest first. From `kept` on JavaScript has refreshed the matrices.
typedef struct { const f64 *t; i32 slot, kind; } Link;
typedef struct { const Link *links; i32 count, kept; } Chain;

static const f64 *worldOf(const Chain *chain) {
  const Link *link = chain->links;
  for (i32 i = chain->kept - 1; i >= 0; i--) {
    const i32 slot = link[i].slot, above = i + 1 < chain->count ? link[i + 1].slot : 0;
    if (version[2 * slot + 1] != version[2 * above]) node_refresh(slot, above, link[i].kind);
  }
  return world + 16 * link->slot;
}
static void positionOf(const Chain *chain, f64 *out) {
  const f64 *m = worldOf(chain);
  out[0] = -m[12]; out[1] = m[13]; out[2] = m[14];
}
static void rotationOf(const Chain *chain, f64 *out) {
  Q t = { 0, 0, 0, 1 };
  for (i32 i = 0; i < chain->count; i++) t = upRotation(t, chain->links[i].t);
  out[0] = t.x; out[1] = -(f64)t.y; out[2] = -(f64)t.z; out[3] = t.w;
}
static Chain parentOf(const Chain *chain) {
  return (Chain){ chain->links + 1, chain->count - 1, chain->kept > 0 ? chain->kept - 1 : 0 };
}

// ---- three.js ----

static inline void copy4(f64 *p, const f64 *q) { p[0] = q[0]; p[1] = q[1]; p[2] = q[2]; p[3] = q[3]; }
static inline f64 dot4(const f64 *a, const f64 *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; }
static inline f64 dotV(const f64 *a, const f64 *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
// a = a * b
static void postmultiply(f64 *a, const f64 *b) {
  f64 q[4];
  copy4(q, b);
  premultiply(q, a);
  copy4(a, q);
}
static void unitQuaternion(f64 *q) {
  f64 l = __builtin_sqrt(dot4(q, q));
  if (l == 0) { q[0] = q[1] = q[2] = 0; q[3] = 1; return; }
  l = 1 / l;
  for (int c = 0; c < 4; c++) q[c] = q[c] * l;
}
static void unitVector(f64 *v) {
  const f64 l = __builtin_sqrt(dotV(v, v)), s = 1 / (l != 0 && l == l ? l : 1);
  for (int c = 0; c < 3; c++) v[c] *= s;
}
static void cross(f64 *out, const f64 *a, const f64 *b) {
  const f64 x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  out[0] = x; out[1] = y; out[2] = z;
}
static void slerp(f64 *q, const f64 *to, f64 t) {
  if (t == 0) return;
  if (t == 1) { copy4(q, to); return; }
  f64 cosine = q[3] * to[3] + q[0] * to[0] + q[1] * to[1] + q[2] * to[2], b[4];
  if (cosine < 0) { for (int c = 0; c < 4; c++) b[c] = -to[c]; cosine = -cosine; }
  else copy4(b, to);
  if (cosine >= 1) return;
  const f64 square = 1 - cosine * cosine;
  if (square <= 0x1p-52) {
    const f64 s = 1 - t;
    for (int c = 0; c < 4; c++) q[c] = s * q[c] + t * b[c];
    unitQuaternion(q);
    return;
  }
  const f64 sine = __builtin_sqrt(square), half = atan264(sine, cosine);
  const f64 x = sin64((1 - t) * half) / sine, y = sin64(t * half) / sine;
  for (int c = 0; c < 4; c++) q[c] = q[c] * x + b[c] * y;
}
static void fromUnitVectors(f64 *q, const f64 *from, const f64 *to) {
  const f64 r = dotV(from, to) + 1;
  if (r < 1e-8) {
    if (__builtin_fabs(from[0]) > __builtin_fabs(from[2])) { q[0] = -from[1]; q[1] = from[0]; q[2] = 0; }
    else { q[0] = 0; q[1] = -from[2]; q[2] = from[1]; }
    q[3] = 0;
  } else {
    cross(q, from, to);
    q[3] = r;
  }
  unitQuaternion(q);
}
// The rotation with the columns x, y, z.
static void fromBasis(f64 *q, const f64 *x, const f64 *y, const f64 *z) {
  const f64 m11 = x[0], m21 = x[1], m31 = x[2], m12 = y[0], m22 = y[1], m32 = y[2], m13 = z[0], m23 = z[1], m33 = z[2];
  const f64 trace = m11 + m22 + m33;
  if (trace > 0) {
    const f64 s = 0.5 / __builtin_sqrt(trace + 1.0);
    q[3] = 0.25 / s; q[0] = (m32 - m23) * s; q[1] = (m13 - m31) * s; q[2] = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const f64 s = 2.0 * __builtin_sqrt(1.0 + m11 - m22 - m33);
    q[3] = (m32 - m23) / s; q[0] = 0.25 * s; q[1] = (m12 + m21) / s; q[2] = (m13 + m31) / s;
  } else if (m22 > m33) {
    const f64 s = 2.0 * __builtin_sqrt(1.0 + m22 - m11 - m33);
    q[3] = (m13 - m31) / s; q[0] = (m12 + m21) / s; q[1] = 0.25 * s; q[2] = (m23 + m32) / s;
  } else {
    const f64 s = 2.0 * __builtin_sqrt(1.0 + m33 - m11 - m22);
    q[3] = (m21 - m12) / s; q[0] = (m13 + m31) / s; q[1] = (m23 + m32) / s; q[2] = 0.25 * s;
  }
}
// Euler.setFromQuaternion in the order YXZ.
static void anglesYXZ(f64 *out, const f64 *q) {
  const f64 t[10] = { q[0], q[1], q[2], q[3], 0, 0, 0, 1, 1, 1 };
  f64 m[16];
  compose(m, t);
  out[0] = asin64(-max64(-1, min64(1, m[9])));
  if (__builtin_fabs(m[9]) < 0.9999999) { out[1] = atan264(m[8], m[10]); out[2] = atan264(m[1], m[5]); }
  else { out[1] = atan264(-m[2], m[0]); out[2] = 0; }
}
enum { XYZ, XZY, YXZ, YZX, ZXY, ZYX };
static void fromAngles(f64 *q, const f64 *angles, i32 order) {
  const f64 c1 = cos64(angles[0] / 2), c2 = cos64(angles[1] / 2), c3 = cos64(angles[2] / 2);
  const f64 s1 = sin64(angles[0] / 2), s2 = sin64(angles[1] / 2), s3 = sin64(angles[2] / 2);
  const f64 x = s1 * c2 * c3, x2 = c1 * s2 * s3, y = c1 * s2 * c3, y2 = s1 * c2 * s3;
  const f64 z = c1 * c2 * s3, z2 = s1 * s2 * c3, w = c1 * c2 * c3, w2 = s1 * s2 * s3;
  q[0] = order == XYZ || order == YXZ || order == YZX ? x + x2 : x - x2;
  q[1] = order == ZXY || order == ZYX || order == YZX ? y + y2 : y - y2;
  q[2] = order == XYZ || order == ZXY || order == XZY ? z + z2 : z - z2;
  q[3] = order == YXZ || order == ZYX || order == XZY ? w + w2 : w - w2;
}
// Quaternion.Euler, in degrees.
static void fromDegrees(f64 *q, const f64 *degrees) {
  const f64 angles[3] = { degrees[0] * RADIANS, degrees[1] * RADIANS, degrees[2] * RADIANS };
  fromAngles(q, angles, YXZ);
}

// ---- Constraints ----

enum { PARENT, PLACED, TURNED, AIM };
enum { REST_ROTATION = 1, REST_POSITION = 2, ROTATION_OFFSET = 4 };
enum { UP_VECTOR, UP_TOWARDS, UP_TURNED, UP_NONE };
// share: of the position; turn: how far the blend of the earlier sources turns to this one.
typedef struct { Chain chain; i32 pad; f64 share, turn, translation[3], rotation[4]; } Source;
typedef struct {
  i32 type, count; const Source *sources; i32 flags;
  Chain owner, up;
  i32 upKind, positionAxes, rotationAxes, applied, pad;
  f64 weight;
  f64 restAngles[3], restRotation[4], restPosition[3]; // at rest
  f64 translation[3], rotation[4];                     // the offsets of the whole
  f64 aim[3], frame[4], upVector[3];                   // aim: a unit vector; frame: the inverse of its look rotation
} Constraint;
_Static_assert(sizeof(Source) == 88 && sizeof(Constraint) == 288 && __builtin_offsetof(Constraint, weight) == 64, "Constraint");

static void weightedPosition(const Constraint *c, f64 *out) {
  out[0] = out[1] = out[2] = 0;
  for (const Source *s = c->sources, *end = s + c->count; s < end; s++) {
    f64 p[3];
    positionOf(&s->chain, p);
    if (c->type == PARENT) {
      f64 turn[4], offset[3] = { s->translation[0], s->translation[1], s->translation[2] };
      rotationOf(&s->chain, turn);
      turnVector(offset, turn);
      for (int k = 0; k < 3; k++) p[k] += offset[k];
    }
    for (int k = 0; k < 3; k++) out[k] += p[k] * s->share;
  }
}

static void weightedRotation(const Constraint *c, f64 *out) {
  for (i32 i = 0; i < c->count; i++) {
    const Source *s = c->sources + i;
    f64 q[4];
    rotationOf(&s->chain, q);
    if (c->type == PARENT) postmultiply(q, s->rotation);
    if (i == 0) { copy4(out, q); continue; }
    if (dot4(out, q) < 0) for (int k = 0; k < 4; k++) q[k] = -q[k];
    slerp(out, q, s->turn);
    unitQuaternion(out);
  }
}

// constraintEulerAngles: the engine's conversion (order ZXY, float32), in degrees.
static void engineAngles(f64 *out, const f64 *q) {
  static const f32 CUTOFF = (f32)((1 - 2e-6) * (1 - 2e-6));
  const f32 x = (f32)q[0], y = (f32)q[1], z = (f32)q[2], w = (f32)q[3];
  const f32 xw = 2 * (x * w), yw = 2 * (y * w), zw = 2 * (z * w), xy = 2 * (x * y), yz = 2 * (y * z), zx = 2 * (z * x);
  const f32 xx = x * x, yy = y * y, zz = z * z, ww = w * w, sine = yz - xw;
  out[0] = -asin64(max64(-1, min64(1, sine)));
  if (sine * sine < CUTOFF) {
    out[1] = atan264(zx + yw, ((zz + ww) - xx) - yy);
    out[2] = atan264(xy + zw, ((yy + ww) - xx) - zz);
  } else {
    const f64 a = zx, b = xw, c = yw, d = yz;
    out[1] = 0;
    out[2] = atan264(2 * (a * b + c * d), c * c - a * a - d * d + b * b);
  }
  for (int k = 0; k < 3; k++) out[k] *= DEGREES;
}

static void applyRotation(const Constraint *c, const f64 *turn) {
  const Chain above = parentOf(&c->owner);
  const f64 *t = c->owner.links->t;
  const i32 slot = c->owner.links->slot;
  f64 local[4], rest[3], from[4];
  rotationOf(&above, local);
  for (int k = 0; k < 3; k++) local[k] = -local[k];
  postmultiply(local, turn);
  unitQuaternion(local);
  if (c->flags & REST_ROTATION) { copy3(rest, c->restAngles); copy4(from, c->restRotation); }
  else {
    const f64 q[4] = { t[0], -t[1], -t[2], t[3] };
    anglesYXZ(rest, q);
    for (int k = 0; k < 3; k++) rest[k] *= DEGREES;
    fromDegrees(from, rest);
  }
  // Blended the shorter way round and normalized, not by slerp.
  const f64 w = dot4(from, local) < 0 ? -c->weight : c->weight;
  for (int k = 0; k < 4; k++) from[k] = from[k] * (1 - c->weight) + local[k] * w;
  unitQuaternion(from);
  f64 angles[3], q[4];
  engineAngles(angles, from);
  for (int k = 0; k < 3; k++) if (!(c->rotationAxes & 1 << k)) angles[k] = rest[k];
  fromDegrees(q, angles);
  put(slot, 0, q[0]); put(slot, 1, -q[1]); put(slot, 2, -q[2]); put(slot, 3, q[3]);
}

static void applyPosition(const Constraint *c, const f64 *position) {
  if (c->owner.count < 2) return;
  const Chain above = parentOf(&c->owner);
  const f64 *t = c->owner.links->t;
  const i32 slot = c->owner.links->slot;
  f64 e[16];
  invert(e, worldOf(&above));
  const f64 x = -position[0], y = position[1], z = position[2], w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
  f64 local[3] = { -((e[0] * x + e[4] * y + e[8] * z + e[12]) * w), (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
    (e[2] * x + e[6] * y + e[10] * z + e[14]) * w };
  if (c->type == PLACED) for (int k = 0; k < 3; k++) local[k] += c->translation[k];
  f64 rest[3] = { -t[4], t[5], t[6] };
  if (c->flags & REST_POSITION) copy3(rest, c->restPosition);
  for (int k = 0; k < 3; k++) rest[k] += ((c->positionAxes & 1 << k ? local[k] : rest[k]) - rest[k]) * c->weight;
  put(slot, 4, -rest[0]); put(slot, 5, rest[1]); put(slot, 6, rest[2]);
}

// Quaternion.LookRotation( forward, up )
static void lookRotation(f64 *q, const f64 *forward, const f64 *up) {
  f64 f[3], r[3], u[3];
  copy3(f, forward);
  unitVector(f);
  cross(r, up, f);
  if (dotV(r, r) < 1e-12) {
    const f64 z[3] = { 0, 0, 1 };
    fromUnitVectors(q, z, f);
    return;
  }
  unitVector(r);
  cross(u, f, r);
  fromBasis(q, r, u, f);
}

static i32 aimRotation(const Constraint *c, f64 *q) {
  f64 direction[3], origin[3], up[3];
  weightedPosition(c, direction);
  positionOf(&c->owner, origin);
  for (int k = 0; k < 3; k++) direction[k] -= origin[k];
  if (dotV(direction, direction) < 1e-12) return 0;
  if (c->upKind == UP_NONE) {
    unitVector(direction);
    fromUnitVectors(q, c->aim, direction);
  } else {
    copy3(up, c->upVector);
    if (c->upKind == UP_TOWARDS) {
      positionOf(&c->up, up);
      for (int k = 0; k < 3; k++) up[k] -= origin[k];
    } else if (c->upKind == UP_TURNED) {
      f64 turn[4];
      rotationOf(&c->up, turn);
      turnVector(up, turn);
    }
    lookRotation(q, direction, up);
    postmultiply(q, c->frame);
  }
  return 1;
}

EXPORT void constraints_apply(Constraint *const *list, Constraint *const *end) {
  for (; list < end; list++) {
    Constraint *c = *list;
    f64 position[3], q[4];
    c->applied = 1;
    if (c->type == PARENT) {
      weightedPosition(c, position);
      weightedRotation(c, q);
      applyRotation(c, q);
      applyPosition(c, position);
    } else if (c->type == PLACED) {
      weightedPosition(c, position);
      applyPosition(c, position);
    } else {
      if (c->type == TURNED) weightedRotation(c, q);
      else if (!aimRotation(c, q)) { c->applied = 0; continue; }
      if (c->flags & ROTATION_OFFSET) postmultiply(q, c->rotation);
      if (c->type == AIM) unitQuaternion(q);
      applyRotation(c, q);
    }
  }
}

// ---- Extra bones ----

typedef struct { const f64 *reference; i32 slot, order, axes; f64 sign, amount, rest[4]; } Extra;
_Static_assert(sizeof(Extra) == 64, "Extra");

EXPORT void extra_bones(const Extra *extra, const Extra *end) {
  static const f64 TURN_AROUND = 3.141592653589793 * 2;
  for (; extra < end; extra++) {
    const f64 *r = extra->reference;
    f64 q[4] = { r[0], -r[1], -r[2], r[3] }, angles[3], to[4];
    unitQuaternion(q);
    anglesYXZ(angles, q);
    for (int k = 0; k < 3; k++) {
      // Positive radians, as x % 2pi + 2pi % 2pi of an angle within a turn.
      f64 a = angles[k] + TURN_AROUND;
      if (a >= TURN_AROUND) a -= TURN_AROUND;
      angles[k] = extra->axes & 1 << k ? a * extra->sign : 0;
    }
    fromAngles(to, angles, extra->order);
    // Inverted, and from Unity's space to the viewer's.
    to[0] = -to[0];
    const f64 sign = dot4(extra->rest, to) < 0 ? -1 : 1, t = extra->amount;
    for (int k = 0; k < 4; k++) q[k] = (1 - t) * extra->rest[k] + t * (to[k] * sign);
    unitQuaternion(q);
    for (int k = 0; k < 4; k++) put(extra->slot, k, q[k]);
  }
}

// The pose of the source nodes for the nodes that carry their meshes: pairs of slots.
EXPORT void nodes_follow(const i32 *pairs, const i32 *end) {
  for (; pairs < end; pairs += 2)
    for (int k = 0; k < 10; k++) put(pairs[1], k, trs[12 * pairs[0] + k]);
}
