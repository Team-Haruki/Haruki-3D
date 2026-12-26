// UTJ spring bones (src/engine/unityPrefabSpringRuntimeAdapter.ts, utjSpringBoneRuntime.ts, utjSpringMath.ts and the
// Unity transform chains of unityCoordinateConversion.ts) in the node memory.
//
// Every value has the type it has there: f32 where the TypeScript rounds each operation with Math.fround, f64 where it
// reads or computes plain numbers. (f32)(f64 expression) is Math.fround(expression); f32 op f32 is Math.fround of the
// same operation on float32 numbers. Keep the order of the operations.

#include "kernel.h"

#define MATH(name) __attribute__((import_module("math"), import_name(#name))) f64 name##64(f64)
MATH(sin); MATH(cos); MATH(asin);
static const f64 PI = 3.141592653589793;
static const f32 TAU32 = (f32)6.283185307179586;

typedef struct { f32 x, y, z; } V;
typedef struct { f32 x, y, z, w; } Q;

// A node of a spring runtime, parents before children. t: its transform (position at 4, scale at 7).
typedef struct {
  f64 *t;
  i32 parent, slot, stored, moves; // moves: a spring bone or below one, so it changes during a pass
  i32 anchor;                      // the nearest node at or above this one that does not move, or -1
  i32 rotationPass, matrixPass, inversePass, simple;
  Q rotation;                      // world rotation, of rotationPass
  f32 m[12];                       // world matrix (row-major 3x4), of matrixPass
  f64 inverse[12];                 // of m, of inversePass
} Node;

typedef struct {
  i32 node, kind, enabled, valid;  // kind: 0 capsule, 1 sphere, 2 panel; enabled: set before every step
  f64 a[3], b[3], radius;          // sphere: offset; capsule: start and end; panel: width and height in a
  // The world collider of the last preparation (valid), or of this check.
  i32 live;
  f32 scaleX, world[12], local[12];
  f32 normal[3];                   // a panel's
} Collider;

typedef struct { i32 node, pad; f64 length; } Target;

typedef struct {
  i32 node, parent, pivot, enabled;
  i32 limitsLength, limitsAngle, collides, ground;
  i32 targetCount, colliderCount;
  Target *targets;
  i32 *colliders;                  // in checking order
  i32 yLimit, zLimit, status, hit, limited, pad;
  f64 yMin, yMax, zMin, zMax;
  f64 rest[4], axis[3], length, stiffness, drag, spring[3], radius, springConstant, angularStiffness, bounce, friction,
    groundHeight, windInfluence;
  f64 tip[3], previous[3], normal[3], position[3], movement[3], skin[4];
} Bone;

typedef struct { i32 count, colliderCount; i32 *bones; f64 *ratios; i32 *first; i32 *colliders; f64 gravity[3]; } Batch;

typedef struct {
  f64 weight, strength, period, spinPeriod, peakDistance, amplitude, additionalAngle, additionalStrength, rootInfluence;
  f64 wave, spin;
  i32 origin, pad;
} Wind;

typedef struct { Node *nodes; Bone *bones; Collider *colliders; i32 nodeCount, pass, passes; f64 version; } Springs;

// src/engine/springKernel.ts writes these by offset.
_Static_assert(sizeof(Node) == 200 && __builtin_offsetof(Node, anchor) == 20, "Node");
_Static_assert(sizeof(Collider) == 192 && __builtin_offsetof(Collider, radius) == 64, "Collider");
_Static_assert(sizeof(Target) == 16 && sizeof(Batch) == 48 && sizeof(Wind) == 96 && sizeof(Springs) == 32, "Target, Batch, Wind, Springs");
_Static_assert(sizeof(Bone) == 416 && __builtin_offsetof(Bone, yMin) == 72 && __builtin_offsetof(Bone, windInfluence) == 256 &&
  __builtin_offsetof(Bone, skin) == 384, "Bone");

static inline V sub3(V a, V b) { return (V){ a.x - b.x, a.y - b.y, a.z - b.z }; }
static inline V add3(V a, V b) { return (V){ a.x + b.x, a.y + b.y, a.z + b.z }; }
static inline V scale3(V a, f32 s) { return (V){ a.x * s, a.y * s, a.z * s }; }
static inline V over3(V a, f32 s) { return (V){ a.x / s, a.y / s, a.z / s }; }
static inline f32 dot3(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline f32 length3(V a) { return __builtin_sqrtf(dot3(a, a)); }
static inline V normal3(V a) { const f32 l = length3(a); return l > 0.00001f ? over3(a, l) : (V){ 0, 0, 0 }; }
static inline V unit3(V a) { return over3(a, length3(a)); }
static inline V v3(const f64 *p) { return (V){ (f32)p[0], (f32)p[1], (f32)p[2] }; }
static inline void put3(f64 *p, V v) { p[0] = v.x; p[1] = v.y; p[2] = v.z; }
static inline void copy3(f64 *p, const f64 *q) { p[0] = q[0]; p[1] = q[1]; p[2] = q[2]; }
// a - b and a + b with plain numbers on one side
static inline V subR(V a, const f64 *b) { return (V){ (f32)(a.x - b[0]), (f32)(a.y - b[1]), (f32)(a.z - b[2]) }; }
static inline V subL(const f64 *a, V b) { return (V){ (f32)(a[0] - b.x), (f32)(a[1] - b.y), (f32)(a[2] - b.z) }; }
static inline V addR(V a, const f64 *b) { return (V){ (f32)(a.x + b[0]), (f32)(a.y + b[1]), (f32)(a.z + b[2]) }; }
static inline f64 min64(f64 a, f64 b) { return __builtin_wasm_min_f64(a, b); }
static inline f64 max64(f64 a, f64 b) { return __builtin_wasm_max_f64(a, b); }

// multiplySpringQuaternions( a, b ) with b's plain numbers
static Q multiplyR(Q a, const f64 *b) {
  return (Q){
    ((f32)(a.w * b[0]) + (f32)(a.x * b[3]) + (f32)(a.y * b[2])) - (f32)(a.z * b[1]),
    ((f32)(a.w * b[1]) + (f32)(a.y * b[3]) + (f32)(a.z * b[0])) - (f32)(a.x * b[2]),
    ((f32)(a.w * b[2]) + (f32)(a.z * b[3]) + (f32)(a.x * b[1])) - (f32)(a.y * b[0]),
    (((f32)(a.w * b[3]) - (f32)(a.x * b[0])) - (f32)(a.y * b[1])) - (f32)(a.z * b[2]) };
}
static Q multiplyL(const f64 *a, Q b) {
  return (Q){
    ((f32)(a[3] * b.x) + (f32)(a[0] * b.w) + (f32)(a[1] * b.z)) - (f32)(a[2] * b.y),
    ((f32)(a[3] * b.y) + (f32)(a[1] * b.w) + (f32)(a[2] * b.x)) - (f32)(a[0] * b.z),
    ((f32)(a[3] * b.z) + (f32)(a[2] * b.w) + (f32)(a[0] * b.y)) - (f32)(a[1] * b.x),
    (((f32)(a[3] * b.w) - (f32)(a[0] * b.x)) - (f32)(a[1] * b.y)) - (f32)(a[2] * b.z) };
}

// rotateSpringVector
static V rotateR(const f64 *v, Q q) {
  const f32 x = q.x * 2, y = q.y * 2, z = q.z * 2;
  const f32 xx = q.x * x, yy = q.y * y, zz = q.z * z, xy = q.x * y, xz = q.x * z, yz = q.y * z;
  const f32 wx = q.w * x, wy = q.w * y, wz = q.w * z;
  const f64 a = v[0], b = v[1], c = v[2];
  return (V){
    ((f32)((1 - (yy + zz)) * a) + (f32)((xy - wz) * b)) + (f32)((xz + wy) * c),
    ((f32)((xy + wz) * a) + (f32)((1 - (xx + zz)) * b)) + (f32)((yz - wx) * c),
    ((f32)((xz - wy) * a) + (f32)((yz + wx) * b)) + (f32)((1 - (xx + yy)) * c) };
}
static inline V rotate(V v, Q q) { const f64 p[3] = { v.x, v.y, v.z }; return rotateR(p, q); }

// rotateUnityVectorFloat32: rounded products, the sums in f64
static V rotateDirection(const f64 *v, Q q) {
  const f32 x = q.x * 2, y = q.y * 2, z = q.z * 2;
  const f64 xx = q.x * x, yy = q.y * y, zz = q.z * z, xy = q.x * y, xz = q.x * z, yz = q.y * z;
  const f64 wx = q.w * x, wy = q.w * y, wz = q.w * z;
  return (V){
    (f32)((1 - (yy + zz)) * v[0] + (xy - wz) * v[1] + (xz + wy) * v[2]),
    (f32)((xy + wz) * v[0] + (1 - (xx + zz)) * v[1] + (yz - wx) * v[2]),
    (f32)((xz - wy) * v[0] + (yz + wx) * v[1] + (1 - (xx + yy)) * v[2]) };
}

// ---- Unity world transforms ----

// One step up of the world rotation walk: q before the parent's rotation.
static inline Q upRotation(Q t, const f64 *n) {
  const f32 x = (f32)n[0], y = (f32)n[1], z = (f32)n[2], w = (f32)n[3];
  const f32 sx = n[7] < 0 ? -1 : 1, sy = n[8] < 0 ? -1 : 1, sz = n[9] < 0 ? -1 : 1;
  const f32 a = t.x * sy * sz, b = t.y * sx * sz, c = t.z * sx * sy, d = t.w;
  return (Q){ ((y * c - z * b) + w * a) + x * d, ((z * a - x * c) + w * b) + y * d,
    ((w * c - y * a) + z * d) + x * b, ((w * d - x * a) - z * c) - y * b };
}

static Q walkRotation(const Node *nodes, i32 at, i32 end, i32 *simple) {
  Q t = { 0, 0, 0, 1 };
  for (; at != end; at = nodes[at].parent) {
    const f64 *n = nodes[at].t;
    if (simple && (n[7] < 0 || n[8] < 0 || n[9] < 0)) *simple = 0;
    t = upRotation(t, n);
  }
  return t;
}

// walkPosition: the position of `at` carried up through its ancestors before `end`.
static V walkPosition(const Node *nodes, i32 at, i32 end) {
  V p = v3(nodes[at].t + 4);
  for (at = nodes[at].parent; at != end; at = nodes[at].parent) {
    const f64 *n = nodes[at].t;
    const f32 x = p.x * (f32)n[7], y = p.y * (f32)n[8], z = p.z * (f32)n[9];
    const f32 a = (f32)n[0], b = (f32)n[1], c = (f32)n[2], d = (f32)n[3];
    const f32 xx = -2 * b * b - 2 * c * c, xy = -2 * c * d - -2 * a * b, xz = 2 * a * c - -2 * b * d;
    const f32 yx = 2 * b * a - -2 * c * d, yy = -2 * c * c - 2 * a * a, yz = -2 * a * d - -2 * b * c;
    const f32 zx = -2 * b * d - -2 * c * a, zy = 2 * c * b - -2 * a * d, zz = -2 * a * a - 2 * b * b;
    const f32 rx = (xx * x + x) + (xy * y + xz * z);
    const f32 ry = (yx * x + y) + (yy * y + yz * z);
    const f32 rz = (zx * x + z) + (zy * y + zz * z);
    p.x = rx + (f32)n[4]; p.y = ry + (f32)n[5]; p.z = rz + (f32)n[6];
  }
  return p;
}

// writeSpringColliderMatrix's walk, and anchorMatrix's.
static void walkMatrix(const Node *nodes, i32 at, f32 *m) {
  f32 xx = 1, xy = 0, xz = 0, yx = 0, yy = 1, yz = 0, zx = 0, zy = 0, zz = 1;
  for (i32 i = at; i >= 0; i = nodes[i].parent) {
    const f64 *n = nodes[i].t;
    const f32 sx = (f32)n[7], sy = (f32)n[8], sz = (f32)n[9];
    const f32 qx = (f32)n[0], qy = (f32)n[1], qz = (f32)n[2], qw = (f32)n[3];
    const f32 x2 = qx * 2, y2 = qy * 2, z2 = qz * 2;
    const f32 qxx = qx * x2, qyy = qy * y2, qzz = qz * z2, qxy = qx * y2, qxz = qx * z2, qyz = qy * z2;
    const f32 qwx = qw * x2, qwy = qw * y2, qwz = qw * z2;
    const f32 m00 = 1 - (qyy + qzz), m01 = qxy - qwz, m02 = qxz + qwy;
    const f32 m10 = qxy + qwz, m11 = 1 - (qxx + qzz), m12 = qyz - qwx;
    const f32 m20 = qxz - qwy, m21 = qyz + qwx, m22 = 1 - (qxx + qyy);
    f32 vx = xx * sx, vy = xy * sy, vz = xz * sz;
    xx = (m00 * vx + m01 * vy) + m02 * vz; xy = (m10 * vx + m11 * vy) + m12 * vz; xz = (m20 * vx + m21 * vy) + m22 * vz;
    vx = yx * sx; vy = yy * sy; vz = yz * sz;
    yx = (m00 * vx + m01 * vy) + m02 * vz; yy = (m10 * vx + m11 * vy) + m12 * vz; yz = (m20 * vx + m21 * vy) + m22 * vz;
    vx = zx * sx; vy = zy * sy; vz = zz * sz;
    zx = (m00 * vx + m01 * vy) + m02 * vz; zy = (m10 * vx + m11 * vy) + m12 * vz; zz = (m20 * vx + m21 * vy) + m22 * vz;
  }
  m[0] = xx; m[1] = yx; m[2] = zx; m[4] = xy; m[5] = yy; m[6] = zy; m[8] = xz; m[9] = yz; m[10] = zz;
}

static Node *anchorRotation(Springs *s, i32 at) {
  Node *n = s->nodes + at;
  if (n->rotationPass != s->pass) {
    n->simple = 1;
    n->rotation = walkRotation(s->nodes, at, -1, &n->simple);
    n->rotationPass = s->pass;
  }
  return n;
}

static const f32 *anchorMatrix(Springs *s, i32 at) {
  Node *n = s->nodes + at;
  if (n->matrixPass != s->pass) {
    walkMatrix(s->nodes, at, n->m);
    const V p = walkPosition(s->nodes, at, -1);
    n->m[3] = p.x; n->m[7] = p.y; n->m[11] = p.z;
    n->matrixPass = s->pass;
  }
  return n->m;
}

static Q worldRotation(Springs *s, i32 at) {
  if (at < 0) return (Q){ 0, 0, 0, 1 };
  const i32 split = s->nodes[at].anchor;
  if (s->pass && split >= 0) {
    const Node *anchor = anchorRotation(s, split);
    if (anchor->simple) {
      const Q t = walkRotation(s->nodes, at, split, 0), q = anchor->rotation;
      return (Q){ ((q.y * t.z - q.z * t.y) + q.w * t.x) + q.x * t.w, ((q.z * t.x - q.x * t.z) + q.w * t.y) + q.y * t.w,
        ((q.w * t.z - q.y * t.x) + q.z * t.w) + q.x * t.y, ((q.w * t.w - q.x * t.x) - q.z * t.z) - q.y * t.y };
    }
  }
  return walkRotation(s->nodes, at, -1, 0);
}

static V worldPosition(Springs *s, i32 at) {
  const i32 split = s->nodes[at].anchor;
  if (s->pass && split >= 0) {
    const f32 *m = anchorMatrix(s, split);
    if (split == at) return (V){ m[3], m[7], m[11] };
    const V p = walkPosition(s->nodes, at, split);
    return (V){ ((m[0] * p.x + m[1] * p.y) + m[2] * p.z) + m[3], ((m[4] * p.x + m[5] * p.y) + m[6] * p.z) + m[7],
      ((m[8] * p.x + m[9] * p.y) + m[10] * p.z) + m[11] };
  }
  return walkPosition(s->nodes, at, -1);
}

// inverseUnityTransformPoint for a node that does not move.
static V localPoint(Springs *s, i32 at, V point) {
  const f32 *m32 = anchorMatrix(s, at);
  Node *n = s->nodes + at;
  f64 *inv = n->inverse;
  if (n->inversePass != s->pass) {
    f64 m[12];
    for (int k = 0; k < 12; k++) m[k] = m32[k];
    const f64 a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], g = m[6], h = m[8], k = m[9], l = m[10];
    const f64 c00 = e * l - g * k, c01 = c * k - b * l, c02 = b * g - c * e;
    const f64 c10 = g * h - d * l, c11 = a * l - c * h, c12 = c * d - a * g;
    const f64 c20 = d * k - e * h, c21 = b * h - a * k, c22 = a * e - b * d;
    const f64 det = a * c00 + b * c10 + c * c20, r = det == 0 ? 0 : 1 / det;
    inv[0] = c00 * r; inv[1] = c01 * r; inv[2] = c02 * r;
    inv[4] = c10 * r; inv[5] = c11 * r; inv[6] = c12 * r;
    inv[8] = c20 * r; inv[9] = c21 * r; inv[10] = c22 * r;
    inv[3] = -(inv[0] * m[3] + inv[1] * m[7] + inv[2] * m[11]);
    inv[7] = -(inv[4] * m[3] + inv[5] * m[7] + inv[6] * m[11]);
    inv[11] = -(inv[8] * m[3] + inv[9] * m[7] + inv[10] * m[11]);
    n->inversePass = s->pass;
  }
  const f64 x = point.x, y = point.y, z = point.z;
  return (V){ (f32)(inv[0] * x + inv[1] * y + inv[2] * z + inv[3]), (f32)(inv[4] * x + inv[5] * y + inv[6] * z + inv[7]),
    (f32)(inv[8] * x + inv[9] * y + inv[10] * z + inv[11]) };
}

// worldScaleX: from three.js's world matrix, brought up to date up to the first ancestor that is not stored.
static void refreshWorld(Springs *s, i32 at) {
  const Node *nodes = s->nodes, *n = nodes + at;
  if (!n->stored || n->parent < 0) return;
  const Node *parent = nodes + n->parent;
  refreshWorld(s, n->parent);
  if (version[2 * n->slot + 1] != version[2 * parent->slot]) refresh(n->slot, parent->slot, n->stored, &s->version);
}

static f32 worldScaleX(Springs *s, i32 at) {
  refreshWorld(s, at);
  const f64 *e = world + 16 * s->nodes[at].slot;
  f64 scale = __builtin_sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
  // Matrix4.determinant
  const f64 n11 = e[0], n12 = e[4], n13 = e[8], n14 = e[12], n21 = e[1], n22 = e[5], n23 = e[9], n24 = e[13];
  const f64 n31 = e[2], n32 = e[6], n33 = e[10], n34 = e[14], n41 = e[3], n42 = e[7], n43 = e[11], n44 = e[15];
  const f64 det =
    n41 * (+n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34) +
    n42 * (+n11 * n23 * n34 - n11 * n24 * n33 + n14 * n21 * n33 - n13 * n21 * n34 + n13 * n24 * n31 - n14 * n23 * n31) +
    n43 * (+n11 * n24 * n32 - n11 * n22 * n34 - n14 * n21 * n32 + n12 * n21 * n34 + n14 * n22 * n31 - n12 * n24 * n31) +
    n44 * (-n13 * n22 * n31 - n11 * n23 * n32 + n11 * n22 * n33 + n13 * n21 * n32 - n12 * n21 * n33 + n12 * n23 * n31);
  if (det < 0) scale = -scale;
  return (f32)scale;
}

// ---- Colliders ----

static void placeCollider(Springs *s, Collider *c) {
  c->live = c->enabled;
  const Node *node = s->nodes + c->node;
  f32 *m = c->world;
  // passUnityWorldMatrix, or the walk of this moment.
  if (s->pass && node->anchor == c->node) {
    const f32 *fixed = anchorMatrix(s, c->node);
    for (int k = 0; k < 12; k++) m[k] = fixed[k];
  } else {
    walkMatrix(s->nodes, c->node, m);
    const V p = worldPosition(s, c->node);
    m[3] = p.x; m[7] = p.y; m[11] = p.z;
  }
  // invertSpringColliderMatrix; a, b, c is the first row.
  const f32 a = m[0], b = m[1], cc = m[2], d = m[4], g = m[5], h = m[6], i = m[8], j = m[9], k = m[10];
  V x = { g * k - h * j, cc * j - b * k, b * h - cc * g };
  V y = { h * i - d * k, a * k - cc * i, cc * d - a * h };
  V z = { d * j - g * i, b * i - a * j, a * g - b * d };
  const f32 determinant = (a * x.x + b * y.x) + cc * z.x;
  f32 *l = c->local;
  if (determinant == 0) for (int n = 0; n < 12; n++) l[n] = 0;
  else {
    const V position = { m[3], m[7], m[11] };
    const f32 reciprocal = 1 / determinant;
    x = scale3(x, reciprocal); y = scale3(y, reciprocal); z = scale3(z, reciprocal);
    l[0] = x.x; l[1] = x.y; l[2] = x.z; l[3] = -dot3(x, position);
    l[4] = y.x; l[5] = y.y; l[6] = y.z; l[7] = -dot3(y, position);
    l[8] = z.x; l[9] = z.y; l[10] = z.z; l[11] = -dot3(z, position);
  }
  if (c->kind == 2) {
    // Matrix4.makeRotationFromQuaternion, transformed (0, 0, 1), normalized.
    const Q q = worldRotation(s, c->node);
    const f64 qx = q.x, qy = q.y, qz = q.z, qw = q.w, x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
    const f64 xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2;
    const f64 wx = qw * x2, wy = qw * y2, wz = qw * z2;
    const V n = {
      ((f32)((1 - (yy + zz)) * 0) + (f32)((xy - wz) * 0)) + (f32)(xz + wy) + 0,
      ((f32)((xy + wz) * 0) + (f32)((1 - (xx + zz)) * 0)) + (f32)(yz - wx) + 0,
      ((f32)((xz - wy) * 0) + (f32)((yz + wx) * 0)) + (f32)(1 - (xx + yy)) + 0 };
    const V u = normal3(n);
    c->normal[0] = u.x; c->normal[1] = u.y; c->normal[2] = u.z;
  } else c->scaleX = worldScaleX(s, c->node);
}

static inline V transform(V v, const f32 *m) {
  return (V){ ((m[0] * v.x + m[1] * v.y) + m[2] * v.z) + m[3], ((m[4] * v.x + m[5] * v.y) + m[6] * v.z) + m[7],
    ((m[8] * v.x + m[9] * v.y) + m[10] * v.z) + m[11] };
}
// transformSpringVector by the transposed inverse (localToWorldNormalMatrix)
static inline V transformNormal(V v, const f32 *l) {
  return (V){ ((l[0] * v.x + l[4] * v.y) + l[8] * v.z) + 0, ((l[1] * v.x + l[5] * v.y) + l[9] * v.z) + 0,
    ((l[2] * v.x + l[6] * v.y) + l[10] * v.z) + 0 };
}

enum { NONE = 0, EMBEDDED = 1, TAIL = 2 };

// checkSphereCollisionAndReact with noIntersectionStatus TailCollision; divides: headEmbeddedFallback false.
static i32 hitSphere(V head, V tail, f32 tailRadius, const f64 *center, f64 radius, f64 embeddedRadius, i32 divides, V *out, V *normal) {
  const f32 radiusB = (f32)(tailRadius + radius);
  const V toTail = subR(tail, center);
  if (dot3(toTail, toTail) >= radiusB * radiusB) return NONE;
  const V toHead = subR(head, center);
  const f32 headDistance = dot3(toHead, toHead);
  if (headDistance <= (f32)(embeddedRadius * embeddedRadius)) {
    *normal = divides ? unit3(toTail) : normal3(toTail);
    const V n = scale3(*normal, radiusB);
    *out = addR(n, center);
    return EMBEDDED;
  }
  const f32 radiusA = length3(sub3(tail, head));
  // computeSphereIntersectionCircle
  const V between = subL(center, head);
  const f32 distanceSq = dot3(between, between), distance = __builtin_sqrtf(distanceSq);
  if (!(distance > 0)) { *out = tail; *normal = normal3(toTail); return TAIL; }
  const V up = scale3(between, 1 / distance);
  const f32 radiusASq = radiusA * radiusA;
  const f32 numerator = radiusASq + (distanceSq - radiusB * radiusB);
  const f32 half = 0.5f / distance;
  const f32 radicand = radiusASq * (distanceSq * 4) - numerator * numerator;
  const V origin = add3(head, scale3(up, numerator * half));
  const f32 circle = half * __builtin_sqrtf(radicand);
  // computeNewTailPosition
  const V projected = add3(origin, scale3(up, dot3(sub3(tail, origin), up)));
  *out = add3(origin, scale3(unit3(sub3(tail, projected)), circle));
  *normal = normal3(subR(*out, center));
  return TAIL;
}

// checkCollisionWithAlignedPlaneAndReact, up axis z (panel) or y (ground)
static i32 hitPlane(const f32 *head, f32 length, f32 *tail, f32 radius, i32 up) {
  if (tail[up] >= radius) return NONE;
  const f32 headUp = head[up], top = headUp + length;
  if (top <= radius) {
    tail[0] = head[0]; tail[1] = head[1]; tail[2] = head[2];
    tail[up] = top;
    return EMBEDDED;
  }
  const i32 p = (up + 1) % 3, q = (up + 2) % 3;
  const f32 a = tail[p] - head[p], b = tail[q] - head[q];
  const f32 side = __builtin_sqrtf(a * a + b * b);
  if ((f64)side > 0.001) {
    const f32 height = headUp - radius;
    const f32 scale = __builtin_sqrtf(length * length - height * height) / side;
    tail[p] = head[p] + a * scale;
    tail[q] = head[q] + b * scale;
    tail[up] = radius;
  } else { tail[0] = head[0]; tail[1] = head[1]; tail[2] = head[2]; }
  return TAIL;
}

static i32 hitPanel(const Collider *c, V head, V tail, f32 radius, f32 length, V *out, V *normal) {
  const V t = transform(tail, c->local);
  if (t.z >= radius) return NONE;
  const f32 halfWidth = (f32)(c->a[0] * 0.5), halfHeight = (f32)(c->a[1] * 0.5);
  if (__builtin_fabsf(t.x) >= halfWidth + radius) return NONE;
  if (__builtin_fabsf(t.y) >= halfHeight + radius) return NONE;
  const V h = transform(head, c->local);
  i32 status;
  V r = t;
  if (t.z > 0 || h.z > 0) {
    if (__builtin_fabsf(t.y) <= halfHeight && __builtin_fabsf(t.x) <= halfWidth) {
      status = hitPlane(&h.x, length, &r.x, radius, 2);
      if (status == NONE) return NONE;
    } else if (__builtin_fabsf(t.y) > halfHeight) {
      const f32 edge = t.y >= 0 ? halfHeight : -halfHeight;
      r = add3((V){ t.x, edge, 0 }, scale3(normal3((V){ 0, t.y - edge, t.z }), radius));
      status = TAIL;
    } else {
      const f32 edge = t.x >= 0 ? halfWidth : -halfWidth;
      r = add3((V){ edge, t.y, 0 }, scale3(normal3((V){ t.x - edge, 0, t.z }), radius));
      status = TAIL;
    }
  } else if (__builtin_fabsf(h.y) <= halfHeight) {
    if (__builtin_fabsf(h.x) <= halfWidth) { status = EMBEDDED; r = (V){ h.x, h.y, radius }; }
    else { status = TAIL; r = (V){ t.x < 0 ? -halfWidth : halfWidth, t.y, t.z }; }
  } else { status = TAIL; r = (V){ t.x, t.y >= 0 ? halfHeight : -halfHeight, t.z }; }
  *out = transform(r, c->world);
  *normal = (V){ c->normal[0], c->normal[1], c->normal[2] };
  return status;
}

static i32 hitCollider(const Collider *c, V head, V tail, f32 radius, f32 length, V *out, V *normal) {
  if (c->kind == 2) return hitPanel(c, head, tail, radius, length, out, normal);
  const V h = transform(head, c->local), t = transform(tail, c->local);
  V r, n;
  i32 status;
  if (c->kind == 1) {
    const f32 *m = c->world;
    const f32 localRadius = length3(scale3(unit3((V){ m[0] * radius, m[1] * radius, m[2] * radius }), radius));
    const f32 sphere = (f32)(c->scaleX * c->radius);
    status = hitSphere(h, t, localRadius, c->a, sphere, sphere, 1, &r, &n);
    if (status == NONE) return NONE;
    n = unit3(subR(r, c->a));
  } else {
    if (c->radius <= 0.0001) return NONE;
    const f64 *lower = c->a[1] <= c->b[1] ? c->a : c->b, *upper = c->a[1] <= c->b[1] ? c->b : c->a;
    if (t.y <= lower[1] || t.y >= upper[1]) {
      status = hitSphere(h, t, radius, t.y < upper[1] ? lower : upper, c->radius, __builtin_fabs((f64)c->scaleX) * c->radius, 0, &r, &n);
      if (status == NONE) return NONE;
    } else {
      const f32 radiusB = (f32)(c->radius + radius), xzSq = t.x * t.x + t.z * t.z;
      if (xzSq > radiusB * radiusB) return NONE;
      const f32 xz = __builtin_sqrtf(xzSq);
      const f32 nx = xz > 0.00001f ? t.x / xz : 0, nz = xz > 0.00001f ? t.z / xz : 0;
      r = (V){ radiusB * nx, t.y, radiusB * nz };
      n = (V){ nx, 0, nz };
      const f32 headSq = h.x * h.x + h.z * h.z;
      status = headSq <= c->scaleX * (f32)(c->radius * (f32)(c->scaleX * c->radius)) ? EMBEDDED : TAIL;
    }
  }
  *out = transform(r, c->world);
  *normal = unit3(transformNormal(n, c->local));
  return status;
}

// applyUtjCollisionVelocityResponse
static void bounceBack(Bone *b, V normal, V before) {
  const V velocity = subR(before, b->previous);
  const V reflected = add3(velocity, scale3(normal, dot3(velocity, normal) * -2));
  const V along = scale3(normal, dot3(normal, reflected));
  const V across = sub3(reflected, along);
  const V bounced = add3(scale3(along, (f32)b->bounce), scale3(across, 1 - (f32)b->friction));
  const f32 speedSq = dot3(bounced, bounced);
  if (speedSq <= 0.0001f) { copy3(b->previous, b->tip); return; }
  const V tip = v3(b->tip);
  const f32 oldSpeed = length3(subR(tip, b->previous));
  put3(b->previous, sub3(tip, bounced));
  const f32 speed = __builtin_sqrtf(speedSq);
  const f32 extra = (f32)max64(speed - oldSpeed, 0);
  if (speed > 0.00001f) put3(b->tip, add3(tip, scale3(over3(bounced, speed), extra)));
}

// ---- Bones ----

static V animatedTip(const Bone *b, V head, Q parentRotation) {
  return add3(head, scale3(rotateR(b->axis, multiplyR(parentRotation, b->rest)), (f32)b->length));
}

// checkUtjGroundCollision
static i32 hitGround(Bone *b, V head, f32 radius, V fallback) {
  const f32 ground = (f32)b->groundHeight;
  const V tip = v3(b->tip);
  const f32 h[3] = { head.x, head.y - ground, head.z };
  f32 t[3] = { tip.x, tip.y - ground, tip.z };
  if (hitPlane(h, length3(sub3(tip, head)), t, radius, 1) == NONE) return 0;
  // fixBoneLength
  V direction = sub3((V){ t[0], t[1] + ground, t[2] }, head);
  const f32 distance = length3(direction);
  const f64 shortest = (f32)(b->length * 0.5);
  if (distance <= 0.001f) direction = (V){ (f32)(fallback.x * shortest), (f32)(fallback.y * shortest), (f32)(fallback.z * shortest) };
  else direction = scale3(direction, (f32)(max64(shortest, min64(b->length, distance)) / distance));
  put3(b->tip, add3(direction, head));
  copy3(b->previous, b->tip);
  b->normal[0] = 0; b->normal[1] = 1; b->normal[2] = 0;
  return 1;
}

// constrainUtjAngleLimit
static V limitAngle(V vector, V side, V up, V forward, f32 strength, f32 dt, f64 low, f64 high, i32 *limited) {
  const V along = scale3(up, dot3(up, vector));
  const V projected = sub3(vector, along);
  const f32 length = length3(projected);
  const f32 sideDot = dot3(side, scale3(projected, 1 / length));
  const f32 angle = (f32)asin64(max64(-1, min64(1, sideDot))) * (f32)(180 / PI);
  const f32 relaxed = angle - angle * strength * dt * dt;
  const f64 clamped = max64(low, min64(high, relaxed)), bound = clamped < 0 ? low : high;
  const f32 raw = (f32)(clamped / bound);
  const f64 ratio = __builtin_fabs(bound) > 0.0001f && raw >= 0 ? min64(raw, 1) : 0;
  const f32 final = (f32)(bound * ratio), radians = final * (f32)(PI / 180);
  const V turned = add3(scale3(side, (f32)sin64(radians)), scale3(forward, (f32)cos64(radians)));
  if (final != relaxed) *limited = 1;
  return add3(along, scale3(turned, length));
}

static V basis(Q q, f32 a, f32 b, f32 c, f32 d) {
  const f32 x = q.x, y = q.y, z = q.z, w = q.w;
  return (V){ y * c + ((w * a - x * d) - z * b), z * a + ((w * b - y * d) - x * c), x * b + ((w * c - z * d) - y * a) };
}

static i32 limitAngles(Springs *s, Bone *b, f32 dt, Q parentRotation) {
  if (b->pivot < 0 || (!b->yLimit && !b->zLimit)) return 0;
  const Q q = b->pivot == b->parent ? parentRotation : worldRotation(s, b->pivot);
  const f32 x = q.x, y = q.y, z = q.z, w = q.w;
  const V forward = basis(q, w + x, y + z, z - y, w - x);
  const V back = basis(q, x - y, y + x, z - w, w + z);
  const V down = basis(q, x + z, y - w, z - x, w + y);
  V vector = { (f32)(b->tip[0] - b->position[0]), (f32)(b->tip[1] - b->position[1]), (f32)(b->tip[2] - b->position[2]) };
  i32 limited = 0;
  const f32 strength = (f32)b->angularStiffness;
  if (b->yLimit) vector = limitAngle(vector, down, back, forward, strength, dt, b->yMin, b->yMax, &limited);
  if (b->zLimit) vector = limitAngle(vector, back, down, forward, strength, dt, b->zMin, b->zMax, &limited);
  put3(b->tip, addR(vector, b->position));
  return limited;
}

static Q fromTo(const f64 *from, V to) {
  V a = { (f32)from[0], (f32)from[1], (f32)from[2] }, b = to;
  const f32 la = length3(a), lb = length3(b);
  a = la >= 0.00001f ? over3(a, la) : (V){ 0, 0, 0 };
  b = lb >= 0.00001f ? over3(b, lb) : (V){ 0, 0, 0 };
  const f32 dot = dot3(a, b);
  if ((f64)a.x * a.x + (f64)a.y * a.y + (f64)a.z * a.z == 0 || (f64)b.x * b.x + (f64)b.y * b.y + (f64)b.z * b.z == 0 ||
      (f64)dot > 1 - 0.000001) return (Q){ 0, 0, 0, 1 };
  f32 m[9];
  if ((f64)dot < -1 + 0.000001) {
    V u = { 0, a.z, -a.y };
    if ((f64)dot3(u, u) < 0.000001) u = (V){ -a.z, 0, a.x };
    u = scale3(u, 1 / __builtin_sqrtf(dot3(u, u)));
    const V w = { u.y * a.z - u.z * a.y, u.z * a.x - u.x * a.z, u.x * a.y - u.y * a.x };
    const f32 av[3] = { a.x, a.y, a.z }, uv[3] = { u.x, u.y, u.z }, wv[3] = { w.x, w.y, w.z };
    for (int c = 0; c < 3; c++) for (int r = 0; r < 3; r++) m[c * 3 + r] = (wv[r] * wv[c] - av[r] * av[c]) - uv[r] * uv[c];
  } else {
    const V v = { a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x };
    const f32 h = (1 - dot) / dot3(v, v);
    const f32 hx = v.x * h, hy = v.y * h, hz = v.z * h, xy = v.y * hx, xz = v.z * hx, yz = hy * v.z;
    m[0] = dot + v.x * hx; m[1] = v.z + xy; m[2] = xz - v.y;
    m[3] = xy - v.z; m[4] = dot + hy * v.y; m[5] = v.x + yz;
    m[6] = v.y + xz; m[7] = yz - v.x; m[8] = dot + v.z * hz;
  }
  f32 q[4];
  const f32 trace = (m[0] + m[4]) + m[8];
  if (trace > 0) {
    const f32 root = __builtin_sqrtf(trace + 1), inverse = 0.5f / root;
    q[3] = root * 0.5f;
    q[0] = (m[5] - m[7]) * inverse; q[1] = (m[6] - m[2]) * inverse; q[2] = (m[1] - m[3]) * inverse;
  } else {
    i32 i = m[4] > m[0] ? 1 : 0;
    if (m[8] > m[i * 4]) i = 2;
    const i32 j = (i + 1) % 3, k = (j + 1) % 3;
    const f32 root = __builtin_sqrtf(((m[i * 4] - m[j * 4]) - m[k * 4]) + 1), inverse = 0.5f / root;
    q[i] = root * 0.5f;
    q[3] = (m[j * 3 + k] - m[k * 3 + j]) * inverse;
    q[j] = (m[i * 3 + j] + m[j * 3 + i]) * inverse;
    q[k] = (m[i * 3 + k] + m[k * 3 + i]) * inverse;
  }
  const f32 length = __builtin_sqrtf(((q[0] * q[0] + q[1] * q[1]) + q[2] * q[2]) + q[3] * q[3]);
  return (Q){ q[0] / length, q[1] / length, q[2] / length, q[3] / length };
}

static void fixTip(Bone *b, V head, Q parentRotation) {
  if (b->tip[0] == b->tip[0] && b->tip[1] == b->tip[1] && b->tip[2] == b->tip[2]) return;
  put3(b->tip, animatedTip(b, head, parentRotation));
  copy3(b->previous, b->tip);
}

// applyBoneRotation
static void turnBone(Springs *s, Bone *b, V head, Q parentRotation, f64 ratio) {
  fixTip(b, head, parentRotation);
  // computeUtjLocalRotation
  const Q base = multiplyR(parentRotation, b->rest);
  const V direction = unit3(rotate(subL(b->tip, head), (Q){ -base.x, -base.y, -base.z, base.w }));
  const Q local = multiplyL(b->rest, fromTo(b->axis, direction));
  // lerpUnityQuaternionFloat32
  const f32 amount = (f32)max64(0, min64(1, ratio));
  const Q from = { (f32)b->skin[0], (f32)b->skin[1], (f32)b->skin[2], (f32)b->skin[3] };
  Q to = local;
  const f32 dot = ((from.x * to.x + from.y * to.y) + from.z * to.z) + from.w * to.w;
  if (dot < 0) to = (Q){ -to.x, -to.y, -to.z, -to.w };
  Q q = { from.x + (to.x - from.x) * amount, from.y + (to.y - from.y) * amount, from.z + (to.z - from.z) * amount, from.w + (to.w - from.w) * amount };
  const f32 length = __builtin_sqrtf(((q.x * q.x + q.y * q.y) + q.z * q.z) + q.w * q.w);
  q = length > 0 ? (Q){ q.x / length, q.y / length, q.z / length, q.w / length } : (Q){ 0, 0, 0, 1 };
  // normalizeUnityLocalQuaternion
  const f32 xx = q.x * q.x, yy = q.y * q.y, zz = q.z * q.z, ww = q.w * q.w;
  const f32 xzSq = (xx + yy) + (zz + ww), ywSq = (yy + zz) + (ww + xx);
  const f32 xz = __builtin_sqrtf(xzSq), yw = __builtin_sqrtf(ywSq);
  const f64 result[4] = { xzSq > 1e-30f ? q.x / xz : 0, ywSq > 1e-30f ? q.y / yw : 0, xzSq > 1e-30f ? q.z / xz : 0, ywSq > 1e-30f ? q.w / yw : 1 };
  const Node *node = s->nodes + b->node;
  f64 *t = node->t;
  if (t[0] != result[0] || t[1] != result[1] || t[2] != result[2] || t[3] != result[3]) version[2 * node->slot + 1] = -1;
  t[0] = result[0]; t[1] = result[1]; t[2] = result[2]; t[3] = result[3];
}

// updateBoneSpringAndRotation; external: plain numbers. head: the bone's world position when the caller has it.
static void stepBone(Springs *s, i32 index, f64 deltaTime, const f64 *external, f64 ratio, const V *given) {
  Bone *b = s->bones + index;
  const Q parentRotation = worldRotation(s, b->parent);
  const V head = given ? *given : worldPosition(s, b->node);
  const f64 *t = s->nodes[b->node].t;
  b->skin[0] = t[0]; b->skin[1] = t[1]; b->skin[2] = t[2]; b->skin[3] = t[3];
  // cacheUtjSpringBonePosition
  put3(b->movement, subR(head, b->position));
  put3(b->position, head);
  const Q rotation = worldRotation(s, b->node);

  // updateUtjSpring
  const f64 before[3] = { b->tip[0], b->tip[1], b->tip[2] };
  const V animated = animatedTip(b, head, parentRotation);
  const V force = addR(addR(scale3(subR(animated, before), (f32)b->stiffness), external), b->spring);
  const f32 dt = (f32)deltaTime;
  const V acceleration = scale3(force, dt * dt * 0.5f);
  const V velocity = scale3((V){ (f32)(before[0] - b->previous[0]), (f32)(before[1] - b->previous[1]), (f32)(before[2] - b->previous[2]) }, 1 - (f32)b->drag);
  V direction = sub3(addR(add3(acceleration, velocity), before), head);
  copy3(b->previous, before);
  const f32 length = length3(direction);
  if (length <= 0.001f) direction = rotateDirection(b->axis, rotation);
  else direction = scale3(direction, 1 / length);
  V tip = add3(scale3(direction, (f32)b->length), head);

  // applyUtjLengthLimits
  if (b->limitsLength && b->targetCount > 0) {
    const f32 stiffness = (f32)b->springConstant * dt * dt;
    V movement = { 0, 0, 0 };
    for (i32 i = 0; i < b->targetCount; i++) {
      const V toTip = sub3(tip, worldPosition(s, b->targets[i].node));
      const f32 distance = length3(toTip), over = (f32)(distance - b->targets[i].length);
      movement = sub3(movement, scale3(scale3(toTip, 1 / distance), stiffness * over));
    }
    tip = add3(tip, movement);
  }
  put3(b->tip, tip);

  const f64 radiusVector[3] = { (f32)b->radius, 0, 0 };
  const f32 tailRadius = length3(rotateDirection(radiusVector, rotation));
  const i32 ground = b->ground ? hitGround(b, head, tailRadius, rotateDirection(b->axis, rotation)) : 0;

  // checkUtjCollisions
  b->status = NONE;
  b->hit = -1;
  if (b->collides) for (i32 i = 0; i < b->colliderCount; i++) {
    Collider *c = s->colliders + b->colliders[i];
    if (!c->valid) placeCollider(s, c);
  }
  if (!ground && b->collides) {
    const V first = v3(b->tip);
    V normal;
    for (i32 i = 0; i < b->colliderCount; i++) {
      const Collider *c = s->colliders + b->colliders[i];
      if (!c->live) continue;
      V out, n;
      const i32 status = hitCollider(c, head, v3(b->tip), tailRadius, (f32)b->length, &out, &n);
      if (status == NONE) continue;
      put3(b->tip, out);
      put3(b->normal, n);
      normal = n;
      b->status = status;
      b->hit = b->colliders[i];
    }
    if (b->status != NONE) bounceBack(b, normal, first);
  }
  b->limited = b->limitsAngle ? limitAngles(s, b, dt, parentRotation) : 0;
  fixTip(b, head, parentRotation);
  turnBone(s, b, head, parentRotation, ratio);
}

// ---- Managers ----

// preUpdateColliders
static void placeColliders(Springs *s, const Batch *batch) {
  for (i32 i = 0; i < batch->colliderCount; i++) {
    Collider *c = s->colliders + batch->colliders[i];
    placeCollider(s, c);
    c->valid = 1;
  }
}

// stepManager: paused bones keep their tips.
static void hold(Springs *s, const Batch *batch) {
  for (i32 i = 0; i < batch->count; i++) {
    Bone *b = s->bones + batch->bones[i];
    if (!b->enabled) continue;
    const Q parentRotation = worldRotation(s, b->parent);
    turnBone(s, b, worldPosition(s, b->node), parentRotation, batch->ratios[i]);
  }
}

EXPORT void spring_place(Springs *s, const Batch *batch) { placeColliders(s, batch); }

// One bone with a force of its own; at: its world position, or 0.
EXPORT void spring_bone(Springs *s, i32 index, f64 deltaTime, const f64 *external, f64 ratio, const f64 *at) {
  const V head = at ? v3(at) : worldPosition(s, s->bones[index].node);
  stepBone(s, index, deltaTime, external, ratio, &head);
}

static void step(Springs *s, const Batch *batch, f64 timeStep, i32 sumsForces) {
  placeColliders(s, batch);
  if (!sumsForces) return;
  for (i32 i = 0; i < batch->count; i++) {
    if (s->bones[batch->bones[i]].enabled) stepBone(s, batch->bones[i], timeStep, batch->gravity, batch->ratios[i], 0);
  }
}

static f64 advancePhase(f64 current, f32 delta, f64 period) {
  const f32 value = (f32)(current + delta);
  const f32 rest = value - (f32)(__builtin_floor((f32)(value / period)) * period);
  return max64(0, min64(period, rest));
}

// stepTimelineWind after its phase speed: phaseStep.
static void wind(Springs *s, const Batch *batch, Wind *w, f64 timeStep, f64 phaseStepValue) {
  const f32 phaseStep = (f32)phaseStepValue, strength = (f32)(w->weight * w->strength);
  const i32 blows = strength > 0.0001f && w->period > 0.001f;
  const Q rotation = worldRotation(s, w->origin);
  const i32 spins = __builtin_fabs(w->spinPeriod) > 0.001f;
  const f32 positional = (f32)(6.283185307179586 / max64(w->peakDistance, 0.0001f));
  // The additional wind is the same for every bone.
  const f32 halfAngle = (f32)(w->additionalAngle * (f32)(PI / 180)) * 0.5f;
  const V ahead = { 0, 0, 1 };
  const V additional = scale3(normal3(rotate(ahead, (Q){ 0, -(f32)sin64(halfAngle), 0, (f32)cos64(halfAngle) })), (f32)(w->weight * w->additionalStrength));
  const V up = rotate((V){ 0, 1, 0 }, rotation), right = rotate((V){ -1, 0, 0 }, rotation), forward = rotate(ahead, rotation);
  for (i32 i = 0; i < batch->count; i++) {
    const i32 index = batch->bones[i];
    const V head = worldPosition(s, s->bones[index].node);
    V force = { 0, 0, 0 };
    if (blows) {
      w->wave = advancePhase(w->wave, phaseStep, w->period);
      V axis = up;
      if (spins) {
        w->spin = advancePhase(w->spin, phaseStep, w->spinPeriod);
        const f32 angle = (f32)((f32)(w->spin * TAU32) / w->spinPeriod);
        axis = add3(scale3(axis, (f32)sin64(angle)), scale3(right, (f32)cos64(angle)));
      }
      const V local = localPoint(s, w->origin, head);
      const f32 factor = (f32)sin64(-local.x * positional) + (f32)cos64(local.z * positional);
      const f32 wave = (f32)sin64((f32)((f32)(w->wave * TAU32) / w->period) + factor);
      const f64 amplitude = w->amplitude;
      axis = scale3((V){ (f32)(axis.x * amplitude), (f32)(axis.y * amplitude), (f32)(axis.z * amplitude) }, wave);
      force = scale3(normal3(add3(forward, axis)), strength);
      force = add3(force, additional);
      const f64 influence = s->bones[index].windInfluence;
      force = (V){ (f32)(force.x * influence), (f32)(force.y * influence), (f32)(force.z * influence) };
    }
    if (batch->first[i]) {
      const f64 r = w->rootInfluence;
      force = (V){ (f32)(force.x * r), (f32)(force.y * r), (f32)(force.z * r) };
    }
    // The provider iterates its cached spring list, including disabled bones.
    const V sum = addR(force, batch->gravity);
    const f64 external[3] = { sum.x, sum.y, sum.z };
    stepBone(s, index, timeStep, external, batch->ratios[i], &head);
  }
}

// The passes of a character, as SpringKernel wrote them down.
typedef struct { i32 what, sums; const Batch *batch; Wind *wind; f64 timeStep, phaseStep; } Command;
_Static_assert(sizeof(Command) == 32, "Command");
enum { OPEN, CLOSE, HOLD, STEP, WIND };
EXPORT void spring_run(Springs *s, const Command *c, const Command *end) {
  for (; c < end; c++) switch (c->what) {
    case OPEN: s->pass = ++s->passes; break;
    case CLOSE: s->pass = 0; break;
    case HOLD: hold(s, c->batch); break;
    case STEP: step(s, c->batch, c->timeStep, c->sums); break;
    case WIND: wind(s, c->batch, c->wind, c->timeStep, c->phaseStep); break;
  }
}
