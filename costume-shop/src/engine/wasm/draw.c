// What a draw of an official program needs from its renderer: matrices in Unity space, sort keys, and the copies into
// the program's packed uniforms (src/engine/official/drawValues.ts). three.js's and the former TypeScript's arithmetic,
// term by term. Included by engine.c after nodes.c.

// One renderer (a mesh with its bones). The numbers from objectToWorld on are what draw_feed copies.
typedef struct {
  f64 seenMesh, seenRoot, seenCenter; // the versions of the world matrices below were made from
  f64 box[6], center[3];              // what the center is made from (centered), and the center in the world
  i32 mesh, root;                     // node slots; root 0: no root bone
  const f64 *bind, *bindInverse;      // the mesh's bind matrices, or 0
  i32 mirrored;                       // the mesh's world matrix turns faces round
  i32 centered;                       // GIVEN: written from outside; BOX: of box in the mesh's space; POINT: box[0..2] in the root bone's
  f32 objectToWorld[16], worldToObject[16], objectFromMesh[16], bindMatrix[16], bindMatrixInverse[16];
} Space;

enum { GIVEN = 0, BOX = 1, POINT = 2 };
_Static_assert(sizeof(Space) == 440, "drawValues.ts");
EXPORT i32 draw_space_bytes(void) { return sizeof(Space); }

static const f64 MIRROR[16] = { -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 };

static f64 determinant(const f64 *m) {
  const f64 n11 = m[0], n12 = m[4], n13 = m[8], n14 = m[12], n21 = m[1], n22 = m[5], n23 = m[9], n24 = m[13];
  const f64 n31 = m[2], n32 = m[6], n33 = m[10], n34 = m[14], n41 = m[3], n42 = m[7], n43 = m[11], n44 = m[15];
  return n41 * (n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34) +
    n42 * (n11 * n23 * n34 - n11 * n24 * n33 + n14 * n21 * n33 - n13 * n21 * n34 + n13 * n24 * n31 - n14 * n23 * n31) +
    n43 * (n11 * n24 * n32 - n11 * n22 * n34 - n14 * n21 * n32 + n12 * n21 * n34 + n14 * n22 * n31 - n12 * n24 * n31) +
    n44 * (-n13 * n22 * n31 - n11 * n23 * n32 + n11 * n22 * n33 + n13 * n21 * n32 - n12 * n21 * n33 + n12 * n23 * n31);
}

// For emitters.c.
f64 matrix_determinant(const f64 *m) { return determinant(m); }
void matrix_compose(f64 *te, const f64 *t) { compose(te, t); }
void matrix_multiply(f64 *te, const f64 *a, const f64 *b) { multiply(te, a, b); }
void matrix_invert(f64 *te, const f64 *m) { invert(te, m); }

static void narrow(f32 *out, const f64 *in, i32 n) { for (i32 k = 0; k < n; k++) out[k] = (f32)in[k]; }

// Matrix4.extractRotation and copyPosition.
static void rigid(f64 *te, const f64 *m) {
  for (int c = 0; c < 12; c += 4) {
    const f64 scale = 1 / __builtin_sqrt(m[c] * m[c] + m[c + 1] * m[c + 1] + m[c + 2] * m[c + 2]);
    te[c] = m[c] * scale; te[c + 1] = m[c + 1] * scale; te[c + 2] = m[c + 2] * scale; te[c + 3] = 0;
  }
  te[12] = m[12]; te[13] = m[13]; te[14] = m[14]; te[15] = 1;
}

// Brings the matrices up to date with the scene's.
EXPORT void draw_space(Space *s) {
  const f64 meshVersion = version[2 * s->mesh], rootVersion = s->root ? version[2 * s->root] : 0;
  if (s->seenMesh == meshVersion && s->seenRoot == rootVersion) return;
  s->seenMesh = meshVersion;
  s->seenRoot = rootVersion;
  const f64 *mesh = world + 16 * s->mesh, *bone = world + 16 * s->root;
  // Unity bakes root scale into skinned vertices. The root pose stays in the draw matrix, so object-space outline
  // extrusion stays in metres. A clip can collapse the root bone to hide one part of a skinned mesh: then the mesh's
  // own space, as that bone has no inverse.
  f64 pose[16], a[16], b[16];
  const i32 posed = s->root && determinant(bone) != 0;
  const f64 *root = mesh;
  if (posed) { rigid(pose, bone); root = pose; }
  multiply(a, MIRROR, root);
  multiply(b, a, MIRROR);
  narrow(s->objectToWorld, b, 16);
  invert(a, b);
  narrow(s->worldToObject, a, 16);
  const f64 turn = determinant(mesh);
  s->mirrored = turn < 0;
  // A flat stage mesh can have zero scale on its normal axis. In its own space only the handedness changes, even when
  // the world transform has no inverse.
  if (!posed && turn == 0) narrow(s->objectFromMesh, MIRROR, 16);
  else {
    invert(a, root);
    multiply(b, MIRROR, a);
    multiply(a, b, mesh);
    narrow(s->objectFromMesh, a, 16);
  }
  if (s->bind) {
    narrow(s->bindMatrix, s->bind, 16);
    narrow(s->bindMatrixInverse, s->bindInverse, 16);
  }
}

typedef struct { const f32 *from; f32 *to; i32 n; } Copy;

// Fills packed uniforms.
EXPORT void draw_feed(const Copy *c, const Copy *end) {
  for (; c < end; c++) for (i32 k = 0; k < c->n; k++) c->to[k] = c->from[k];
}

// A draw's sort key: its renderer, the slots of the mesh's ancestors from the root down to the mesh (0 ends them), the
// sorting fudge; the key and whether the mesh is visible.
typedef struct { Space *space; const i32 *chain; f64 fudge; f32 depth; i32 shown; } Key;
_Static_assert(sizeof(Key) == 24, "drawValues.ts");

static f64 middle(f64 a, f64 b, f64 c, f64 d, const f64 *box) {
  const f64 x0 = a * box[0], x1 = a * box[3], y0 = b * box[1], y1 = b * box[4], z0 = c * box[2], z1 = c * box[5];
  const f64 low = (x0 < x1 ? x0 : x1) + (y0 < y1 ? y0 : y1) + (z0 < z1 ? z0 : z1) + d;
  const f64 high = (x0 < x1 ? x1 : x0) + (y0 < y1 ? y1 : y0) + (z0 < z1 ? z1 : z0) + d;
  return (low + high) * 0.5;
}

// Box3.applyMatrix4 and getCenter for a world matrix without projection: rounding keeps the order of sums, so the least
// corner is the sum of the least terms.
static const f64 *place(Space *s) {
  if (s->centered == GIVEN) return s->center;
  const i32 node = s->centered == BOX ? s->mesh : s->root;
  const f64 now = version[2 * node], *e = world + 16 * node, *box = s->box;
  if (s->seenCenter == now) return s->center;
  s->seenCenter = now;
  if (s->centered == POINT) {
    // Vector3.applyMatrix4.
    const f64 x = box[0], y = box[1], z = box[2], w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    for (int k = 0; k < 3; k++) s->center[k] = (e[k] * x + e[4 + k] * y + e[8 + k] * z + e[12 + k]) * w;
    return s->center;
  }
  if (box[3] < box[0] || box[4] < box[1] || box[5] < box[2]) s->center[0] = s->center[1] = s->center[2] = 0;
  else for (int k = 0; k < 3; k++) s->center[k] = middle(e[k], e[4 + k], e[8 + k], e[12 + k], box);
  return s->center;
}

// A box in the space of a node that holds vertices: all of a mesh, or those that a bone moves.
typedef struct { f64 center[3], extent[3]; i32 node, pad; } Box;
_Static_assert(sizeof(Box) == 56, "drawValues.ts");

// Whether the boxes and `margin` around them are all beyond one side of the picture, or all behind the eye. A skinned
// vertex is a mean of points in the boxes of its bones, so it is there too. m: projection times view. up: -1 for the mirror image
// at y = 0.
static i32 outside(const Box *box, const Box *end, f64 margin, const f64 *m, f64 up) {
  // w + x, w - x, w + y, w - y and w: a primitive whose corners all have one of them below zero is not drawn.
  for (int side = 0; side < 5; side++) {
    const int row = side >> 1;
    const f64 sign = side == 4 ? 0 : side & 1 ? -1 : 1;
    f64 p[4];
    for (int k = 0; k < 4; k++) p[k] = m[4 * k + 3] + sign * m[4 * k + (side == 4 ? 0 : row)];
    p[1] *= up;
    const f64 around = margin * __builtin_sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
    const Box *b = box;
    for (; b < end; b++) {
      const f64 *e = world + 16 * b->node;
      f64 value = p[3] + around, size = __builtin_fabs(p[3]);
      for (int k = 0; k < 3; k++) {
        const f64 c = p[k] * (e[k] * b->center[0] + e[4 + k] * b->center[1] + e[8 + k] * b->center[2] + e[12 + k]);
        value += c;
        size += __builtin_fabs(c);
      }
      for (int i = 0; i < 3; i++) value += __builtin_fabs(p[0] * e[4 * i] + p[1] * e[4 * i + 1] + p[2] * e[4 * i + 2]) * b->extent[i];
      // The programs compute in single precision.
      if (!(value < -1e-4 * size)) break;
    }
    if (b == end) return 1;
  }
  return 0;
}

// The room that a renderer's vertices take up: boxes, or a `live` one in the world (its least and greatest corner). seen: the render call
// that `hidden` is of.
typedef struct { const Box *box, *end; f64 margin, up, seen; const f64 *live; i32 hidden; } Bound;
_Static_assert(sizeof(Bound) == 40, "drawValues.ts");
static i32 hidden(Bound *b, const f64 *m, f64 call) {
  if (b->seen == call) return b->hidden;
  b->seen = call;
  if (!b->live) return b->hidden = outside(b->box, b->end, b->margin, m, b->up);
  Box box = { .node = 0 };
  for (int k = 0; k < 3; k++) {
    box.center[k] = (b->live[k] + b->live[k + 3]) / 2;
    box.extent[k] = (b->live[k + 3] - b->live[k]) / 2;
  }
  return b->hidden = outside(&box, &box + 1, b->margin, m, b->up);
}

// The entries k..end of the render walk (nodes that are drawn or change the draws below them, and their ancestors) that are
// visible with all their ancestors: writes the wanted ones to out, returns their number. ends: the entry after a node's
// subtree. limits: per slot nothing, 1 for a node that draws nothing itself, or the Bound that leaves it out of the picture.
// m: projection times view of the render call `call`.
EXPORT i32 draw_project(const i32 *slots, const i32 *ends, const u8 *wanted, i32 k, i32 end, i32 *out, Bound *const *limits, const f64 *m, f64 call) {
  i32 n = 0;
  while (k < end) {
    const i32 slot = slots[k];
    if (!visible[slot]) { k = ends[k]; continue; }
    if (wanted[k]) {
      Bound *b = limits[slot];
      if (!b || (b != (Bound *)1 && !hidden(b, m, call))) out[n++] = k;
    }
    k++;
  }
  return n;
}

// The keys of the visible draws. 594784..594844: a negative offset can move the key through zero. m: the camera's inverse world matrix when it is
// orthographic, else 0.
EXPORT void draw_keys(Key *key, Key *end, f64 ex, f64 ey, f64 ez, const f64 *m) {
  for (; key < end; key++) {
    const i32 *node = key->chain;
    while (*node && visible[*node]) node++;
    key->shown = *node == 0;
    if (!key->shown) continue;
    const f64 *center = place(key->space), offset = key->fudge;
    const f32 x = center[0], y = center[1], z = center[2];
    if (m) {
      key->depth = (f32)((f64)(x * (f32)m[2] + y * (f32)m[6] + z * (f32)m[10] + (f32)m[14]) - offset);
      continue;
    }
    const f32 dx = x - (f32)ex, dy = y - (f32)ey, dz = z - (f32)ez, d2 = dx * dx + dy * dy + dz * dz;
    if (offset == 0) { key->depth = -d2; continue; }
    const f32 d = __builtin_sqrtf(d2) + (f32)offset;
    key->depth = -d * __builtin_fabsf(d);
  }
}
