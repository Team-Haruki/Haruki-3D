// Unity clips and the layers of an Animator, as src/engine/unityPlayableAnimator.ts describes them: samples the clips,
// blends their properties and writes the transforms to the nodes.
#include "kernel.h"

__attribute__((import_module("math"), import_name("sin"))) f64 js_sin(f64);
__attribute__((import_module("math"), import_name("cos"))) f64 js_cos(f64);

// A decoded clip (src/unity/unityAnimationClip.ts). out holds its curves at `time`, the constant ones from the start.
typedef struct {
  i32 streamed, dense, frames, discreteCount;
  const i32 *keyStart; const f32 *keyTimes, *coefficients; i32 *last;
  const f32 *samples; const i32 *discrete; f32 *out; f32 begin;
  f32 rate, time; i32 pad[2];
} Clip;

// sampleUnityClip. last: the key each streamed curve used last; playback mostly needs that one or the next.
static void sample(Clip *clip, f32 t) {
  if (clip->time == t) return;
  clip->time = t;
  const f32 *restrict times = clip->keyTimes, *restrict coefficients = clip->coefficients;
  f32 *restrict out = clip->out;
  for (i32 c = 0; c < clip->streamed; c++) {
    const i32 start = clip->keyStart[c], end = clip->keyStart[c + 1] - 1;
    i32 k = clip->last[c];
    if (!(k >= start && (k == start || times[k] <= t) && (k == end || times[k + 1] > t))) {
      k++;
      if (!(k > start && k <= end && times[k] <= t && (k == end || times[k + 1] > t))) {
        k = start;
        for (i32 high = end; k < high;) {
          const i32 middle = (k + high + 1) >> 1;
          if (times[middle] <= t) k = middle; else high = middle - 1;
        }
      }
      clip->last[c] = k;
    }
    const f32 *q = coefficients + 4 * k, d = t - times[k];
    out[c] = ((q[0] * d + q[1]) * d + q[2]) * d + q[3];
  }
  if (clip->dense == 0) return;
  out += clip->streamed;
  const f32 index = (t - clip->begin) * clip->rate, below = __builtin_floorf(index), u = index - below;
  const i32 last = clip->frames - 1, from = (i32)below;
  const i32 first = from < 0 ? 0 : from > last ? last : from, second = from + 1 < 0 ? 0 : from + 1 > last ? last : from + 1;
  const f32 *restrict a = clip->samples + first * clip->dense, *restrict b = clip->samples + second * clip->dense;
  for (i32 i = 0; i < clip->dense; i++) out[i] = a[i] + (b[i] - a[i]) * u;
  for (i32 i = 0; i < clip->discreteCount; i++) out[clip->discrete[i]] = a[clip->discrete[i]];
}

enum { POSITION, ROTATION, SCALE };
// A binding of a clip: its property (offset, size and kind), where its curves start, the rotation order of Euler angles
// (-1: a quaternion), whether it moves the Animator's own object.
typedef struct { i32 offset, size, kind, from, euler, root; } Step;
// A clip of a mixer, with the offsets of the Animator's own object.
enum { INVERSE_START = 1, TURN = 2, START = 4, SHIFT = 8 };
typedef struct {
  Clip *clip; const Step *steps; i32 count, offsets;
  f64 weight; f32 time; i32 pad;
  f64 inverseStart[4], turn[4], start[3], shift[3];
} Input;
// A mixer with a weight in its layer: the inputs with weights.
typedef struct { Input *const *inputs; i32 count; f64 weight; i32 normalize, pad; } Layer;
// The properties lie at their offsets in result, value and defaults; the masks use the first place of each.
typedef struct {
  i32 size, maskedCount;
  f64 *result, *value; const f64 *defaults;
  u8 *mask, *animated, *resultMask; const Step **masked;
} Animator;

static void euler(const f32 *angles, i32 order, f64 *out) {
  static const u8 orders[6][3] = { { 0, 1, 2 }, { 0, 2, 1 }, { 1, 2, 0 }, { 1, 0, 2 }, { 2, 0, 1 }, { 2, 1, 0 } };
  const f64 r = 3.141592653589793 / 360;
  f64 x = 0, y = 0, z = 0, w = 1;
  for (int i = 0; i < 3; i++) {
    const i32 axis = orders[order][i];
    f64 a[3] = { 0, 0, 0 };
    a[axis] = js_sin((f64)angles[axis] * r);
    const f64 aw = js_cos((f64)angles[axis] * r);
    const f64 nx = aw * x + a[0] * w + a[1] * z - a[2] * y;
    const f64 ny = aw * y - a[0] * z + a[1] * w + a[2] * x;
    const f64 nz = aw * z + a[0] * y - a[1] * x + a[2] * w;
    const f64 nw = aw * w - a[0] * x - a[1] * y - a[2] * z;
    x = nx; y = ny; z = nz; w = nw;
  }
  out[0] = (f32)x; out[1] = (f32)y; out[2] = (f32)z; out[3] = (f32)w;
}

// Quaternion.premultiply and Vector3.applyQuaternion of three.js.
static void premultiply(f64 *b, const f64 *a) {
  const f64 x = a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1];
  const f64 y = a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2];
  const f64 z = a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0];
  const f64 w = a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2];
  b[0] = x; b[1] = y; b[2] = z; b[3] = w;
}
static void turnVector(f64 *v, const f64 *q) {
  const f64 vx = v[0], vy = v[1], vz = v[2];
  const f64 tx = 2 * (q[1] * vz - q[2] * vy), ty = 2 * (q[2] * vx - q[0] * vz), tz = 2 * (q[0] * vy - q[1] * vx);
  v[0] = vx + q[3] * tx + q[1] * tz - q[2] * ty;
  v[1] = vy + q[3] * ty + q[2] * tx - q[0] * tz;
  v[2] = vz + q[3] * tz + q[0] * ty - q[1] * tx;
}

static void accumulate(f64 *to, const f64 *q, f64 weight) {
  const f64 dot = to[0] * q[0] + to[1] * q[1] + to[2] * q[2] + to[3] * q[3];
  const f64 s = dot < 0 ? -weight : weight;
  for (int c = 0; c < 4; c++) to[c] += s * q[c];
}
static void normalize(f64 *q) {
  // Math.hypot of V8: scaled by the largest, Kahan's sum.
  f64 largest = 0, sum = 0, compensation = 0;
  for (int c = 0; c < 4; c++) largest = __builtin_fabs(q[c]) > largest ? __builtin_fabs(q[c]) : largest;
  for (int c = 0; c < 4; c++) {
    const f64 n = __builtin_fabs(q[c]) / largest, summand = n * n - compensation, next = sum + summand;
    compensation = (next - sum) - summand;
    sum = next;
  }
  const f64 length = largest == __builtin_inf() ? largest : __builtin_sqrt(sum) * largest;
  if (!(length > 0)) { q[0] = q[1] = q[2] = 0; q[3] = 1; return; }
  for (int c = 0; c < 4; c++) q[c] /= length;
}

static void blend(f64 *to, const Step *step, const f64 *from, f64 weight) {
  if (step->kind == ROTATION) accumulate(to, from, weight);
  else for (i32 c = 0; c < step->size; c++) to[c] += weight * from[c];
}

static void add(f64 *to, const Step *step, const Input *input, f64 weight) {
  const f32 *from = input->clip->out + step->from;
  const i32 offsets = step->root ? input->offsets : 0;
  if (step->kind == ROTATION) {
    f64 q[4];
    if (step->euler >= 0) euler(from, step->euler, q);
    else for (int c = 0; c < 4; c++) q[c] = from[c];
    if (offsets & INVERSE_START) premultiply(q, input->inverseStart);
    if (offsets & TURN) premultiply(q, input->turn);
    accumulate(to, q, weight);
  } else if (step->kind == POSITION && (offsets & (START | SHIFT | TURN))) {
    f64 p[3] = { from[0], from[1], from[2] };
    if (offsets & START) {
      for (int c = 0; c < 3; c++) p[c] -= input->start[c];
      if (offsets & INVERSE_START) turnVector(p, input->inverseStart);
    }
    if (offsets & TURN) turnVector(p, input->turn);
    if (offsets & SHIFT) for (int c = 0; c < 3; c++) p[c] += input->shift[c];
    for (int c = 0; c < 3; c++) to[c] += weight * (f32)p[c];
  } else for (i32 c = 0; c < step->size; c++) to[c] += weight * from[c];
}

// UnityAnimatorEvaluator.compute.
EXPORT void animator_compute(Animator *a, const Layer *layer, const Layer *layers) {
  __builtin_memcpy(a->result, a->defaults, 8 * a->size);
  __builtin_memset(a->resultMask, 0, a->size);
  for (; layer < layers; layer++) {
    for (i32 i = 0; i < a->maskedCount; i++) a->mask[a->masked[i]->offset] = 0;
    a->maskedCount = 0;
    f64 sum = 0;
    for (i32 i = 0; i < layer->count; i++) {
      const Input *input = layer->inputs[i];
      sum += input->weight;
      for (const Step *step = input->steps, *end = step + input->count; step < end; step++) {
        if (a->mask[step->offset]) continue;
        a->mask[step->offset] = 1;
        a->masked[a->maskedCount++] = step;
        for (i32 c = 0; c < step->size; c++) a->value[step->offset + c] = 0;
      }
    }
    for (i32 i = 0; i < layer->count; i++) {
      const Input *input = layer->inputs[i];
      const f64 weight = layer->normalize ? input->weight / sum : input->weight;
      sample(input->clip, input->time);
      const Step *end = input->steps + input->count;
      for (const Step *step = input->steps; step < end; step++) add(a->value + step->offset, step, input, weight);
      if (input->count == a->maskedCount) continue;
      // A property of the layer that this input does not animate contributes its default value.
      for (i32 m = 0; m < a->maskedCount; m++) a->animated[a->masked[m]->offset] = 0;
      for (const Step *step = input->steps; step < end; step++) a->animated[step->offset] = 1;
      for (i32 m = 0; m < a->maskedCount; m++) {
        const Step *step = a->masked[m];
        if (!a->animated[step->offset]) blend(a->value + step->offset, step, a->defaults + step->offset, weight);
      }
    }
    // Override the lower layers by the layer weight.
    for (i32 m = 0; m < a->maskedCount; m++) {
      const Step *step = a->masked[m];
      f64 *value = a->value + step->offset, *result = a->result + step->offset;
      // Without normalization the remaining weight is the default value.
      if (!layer->normalize && sum < 1) blend(value, step, a->defaults + step->offset, 1 - sum);
      a->resultMask[step->offset] = 1;
      if (step->kind == ROTATION) normalize(value);
      if (layer->weight >= 1) for (i32 c = 0; c < step->size; c++) result[c] = value[c];
      else if (step->kind == ROTATION) {
        const f64 q[4] = { result[0], result[1], result[2], result[3] };
        for (int c = 0; c < 4; c++) result[c] = 0;
        accumulate(result, q, 1 - layer->weight);
        accumulate(result, value, layer->weight);
        normalize(result);
      } else for (i32 c = 0; c < step->size; c++) result[c] = result[c] + (value[c] - result[c]) * layer->weight;
    }
  }
}

static inline void put(i32 slot, i32 at, f64 value) {
  f64 *t = trs + 12 * slot + at;
  if (*t != value) version[2 * slot + 1] = -1;
  *t = value;
}

// Which single values differ from those of the call before, or are animated now and were not (or the other way round):
// their places in the list go to `out`. was: the byte of `animated`, -1 before the first call.
typedef struct { i32 offset, was; f64 value; } Seen;
EXPORT i32 animator_changed(const f64 *values, const u8 *animated, Seen *seen, i32 count, i32 *out) {
  i32 n = 0;
  for (i32 i = 0; i < count; i++) {
    Seen *s = seen + i;
    const f64 value = values[s->offset];
    const i32 is = animated ? animated[s->offset] : 1;
    // As bits: a NaN is like itself, 0 not like -0.
    if (__builtin_bit_cast(long long, value) == __builtin_bit_cast(long long, s->value) && is == s->was) continue;
    s->value = value;
    s->was = is;
    out[n++] = i;
  }
  return n;
}

// UnityAnimatorTarget.apply for the transforms, from Unity's space to the viewer's. animated: only what a layer animated, or 0.
typedef struct { i32 offset, slot, kind, pad; } Write;
EXPORT void animator_write(const f64 *values, const u8 *animated, const Write *write, const Write *end) {
  for (; write < end; write++) {
    if (animated && !animated[write->offset]) continue;
    const f64 *v = values + write->offset;
    const i32 slot = write->slot;
    if (write->kind == ROTATION) { put(slot, 0, v[0]); put(slot, 1, -v[1]); put(slot, 2, -v[2]); put(slot, 3, v[3]); }
    else if (write->kind == POSITION) { put(slot, 4, -v[0]); put(slot, 5, v[1]); put(slot, 6, v[2]); }
    else { put(slot, 7, v[0]); put(slot, 8, v[1]); put(slot, 9, v[2]); }
  }
}
