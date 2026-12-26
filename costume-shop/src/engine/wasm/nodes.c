// World matrices of the nodes in src/engine/gl/nodeStore.js, computed in place.
// The arithmetic is three.js's own (Matrix4.compose, multiplyMatrices, invert), term by term in the same order, so the
// results have the same bits. No fast-math, no fused multiply-add (build-wasm.sh).
#include "kernel.h"

static f64 *trs, *version, *local, *world, *versions;
static const u8 *visible;
// The same for particles.c.
struct NodeMemory { const f64 *trs, *version, *world; const u8 *visible; } nodeMemory;

// Per node slot: trs 12 numbers (quaternion, position, scale), version 2 (the world matrix's version, the version of
// the parent's world matrix it was made from), local and world 16 each, shown whether the node itself is visible.
// versions is the counter new versions come from.
EXPORT void node_memory(f64 *t, f64 *v, f64 *l, f64 *w, f64 *counter, const u8 *shown) {
  trs = t; version = v; local = l; world = w; versions = counter; visible = shown;
  nodeMemory = (struct NodeMemory){ t, v, w, shown };
}

static void compose(f64 *te, const f64 *t) {
  const f64 x = t[0], y = t[1], z = t[2], w = t[3], sx = t[7], sy = t[8], sz = t[9];
  const f64 x2 = x + x, y2 = y + y, z2 = z + z;
  const f64 xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
  const f64 wx = w * x2, wy = w * y2, wz = w * z2;
  te[0] = (1 - (yy + zz)) * sx; te[1] = (xy + wz) * sx; te[2] = (xz - wy) * sx; te[3] = 0;
  te[4] = (xy - wz) * sy; te[5] = (1 - (xx + zz)) * sy; te[6] = (yz + wx) * sy; te[7] = 0;
  te[8] = (xz + wy) * sz; te[9] = (yz - wx) * sz; te[10] = (1 - (xx + yy)) * sz; te[11] = 0;
  te[12] = t[4]; te[13] = t[5]; te[14] = t[6]; te[15] = 1;
}

static inline void multiply(f64 *te, const f64 *a, const f64 *b) {
  const v2 a0 = load2(a), a1 = load2(a + 4), a2 = load2(a + 8), a3 = load2(a + 12);
  const v2 b0 = load2(a + 2), b1 = load2(a + 6), b2 = load2(a + 10), b3 = load2(a + 14);
  for (int c = 0; c < 16; c += 4) {
    const v2 x = splat2(b[c]), y = splat2(b[c + 1]), z = splat2(b[c + 2]), w = splat2(b[c + 3]);
    store2(te + c, a0 * x + a1 * y + a2 * z + a3 * w);
    store2(te + c + 2, b0 * x + b1 * y + b2 * z + b3 * w);
  }
}

static void invert(f64 *te, const f64 *m) {
  const f64 n11 = m[0], n21 = m[1], n31 = m[2], n41 = m[3], n12 = m[4], n22 = m[5], n32 = m[6], n42 = m[7];
  const f64 n13 = m[8], n23 = m[9], n33 = m[10], n43 = m[11], n14 = m[12], n24 = m[13], n34 = m[14], n44 = m[15];
  const f64 t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
  const f64 t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
  const f64 t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
  const f64 t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
  const f64 det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
  if (det == 0) { for (int k = 0; k < 16; k++) te[k] = 0; return; }
  const f64 d = 1 / det;
  te[0] = t11 * d;
  te[1] = (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * d;
  te[2] = (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * d;
  te[3] = (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * d;
  te[4] = t12 * d;
  te[5] = (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * d;
  te[6] = (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * d;
  te[7] = (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * d;
  te[8] = t13 * d;
  te[9] = (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * d;
  te[10] = (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * d;
  te[11] = (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * d;
  te[12] = t14 * d;
  te[13] = (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * d;
  te[14] = (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * d;
  te[15] = (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * d;
}

// How node_walk treats a node: left to JavaScript, a kept transform, a fixed local matrix, a fixed world matrix; + SKINNED: with a bind
// matrix inverse (of its world matrix).
enum { OTHER = 0, KEPT = 1, FIXED = 2, HELD = 3, SKINNED = 4 };

// Brings one node up to date with its parent's world matrix.
static void refresh(i32 slot, i32 parent, i32 kind, f64 *counter) {
  f64 *l = local + 16 * slot;
  if ((kind & 3) == KEPT) compose(l, trs + 12 * slot);
  multiply(world + 16 * slot, world + 16 * parent, l);
  version[2 * slot + 1] = version[2 * parent];
  version[2 * slot] = ++*counter;
}
EXPORT void node_refresh(i32 slot, i32 parent, i32 kind) { refresh(slot, parent, kind, versions); }

// particleWorldRotation for nodes whose transforms lie here: slots from a node up; q its rotation in the space above the last.
EXPORT void node_rotation(const i32 *slots, i32 n, f64 *q) {
  const f64 *t = trs + 12 * slots[0];
  f64 x = t[0], y = t[1], z = t[2], w = t[3];
  for (i32 i = 1; i < n; i++) {
    t = trs + 12 * slots[i];
    const int nx = t[7] < 0, ny = t[8] < 0, nz = t[9] < 0;
    if (nx | ny | nz) { if (ny != nz) x = -x; if (nx != nz) y = -y; if (nx != ny) z = -z; }
    const f64 ax = t[0], ay = t[1], az = t[2], aw = t[3];
    const f64 rx = ax * w + aw * x + ay * z - az * y, ry = ay * w + aw * y + az * x - ax * z;
    const f64 rz = az * w + aw * z + ax * y - ay * x, rw = aw * w - ax * x - ay * y - az * z;
    x = rx; y = ry; z = rz; w = rw;
  }
  q[0] = x; q[1] = y; q[2] = z; q[3] = w;
}

// The nodes i..n of a depth-first order, until one that JavaScript handles; returns its index (n: done).
// computed[i] tells whether node i got a new world matrix. binds: per node the bind matrix inverse, or 0; bound: the
// version it was taken from. below: a refresh that leaves the bind matrices alone.
EXPORT i32 node_walk(const i32 *slots, const i32 *parents, const u8 *kinds, u8 *computed, f64 *const *binds, f64 *bound,
    i32 i, i32 n, i32 force, i32 below) {
  for (; i < n; i++) {
    const i32 kind = kinds[i];
    if (kind == OTHER) return i;
    const i32 slot = slots[i], parent = parents[i];
    if (kind == HELD) { computed[i] = 0; continue; }
    if (force || version[2 * slot + 1] != version[2 * parent]) { node_refresh(slot, parent, kind); computed[i] = 1; }
    else computed[i] = 0;
    if ((kind & SKINNED) && !below && bound[i] != version[2 * slot]) {
      invert(binds[i], world + 16 * slot);
      bound[i] = version[2 * slot];
    }
  }
  return n;
}

// Nodes (depth first) whose transforms and matrices were just copied in from a Worker: current for the version of the
// first one's parent that the Worker had.
EXPORT void node_adopt(const i32 *slots, const i32 *parents, i32 n, f64 parentVersion) {
  for (i32 i = 0; i < n; i++) {
    version[2 * slots[i] + 1] = i == 0 ? parentVersion : version[2 * parents[i]];
    version[2 * slots[i]] = ++*versions;
  }
}

// Skeleton.update: out[i] = world matrix of bone i * inverse i, as float32. seen: the counter at the last call.
// Returns 1 when a bone matrix changed.
EXPORT i32 node_skin(const i32 *slots, const f64 *inverses, f32 *out, i32 n, f64 *seen) {
  const f64 last = *seen;
  i32 i = 0;
  while (i < n && version[2 * slots[i]] <= last) i++;
  if (i == n) return 0;
  i32 changed = 0;
  for (; i < n; i++) {
    if (version[2 * slots[i]] <= last) continue;
    f64 m[16];
    multiply(m, world + 16 * slots[i], inverses + 16 * i);
    f32 *o = out + 16 * i;
    for (int k = 0; k < 16; k++) {
      union { f32 f; i32 b; } was = { o[k] }, now = { (f32)m[k] };
      changed |= was.b ^ now.b;
      o[k] = now.f;
    }
  }
  *seen = *versions;
  return changed != 0;
}
