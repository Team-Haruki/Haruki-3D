// Shared by the kernels in this folder.
#pragma once
typedef double f64;
typedef float f32;
typedef int i32;
typedef unsigned char u8;
typedef f64 v2 __attribute__((vector_size(16)));
typedef f64 v2u __attribute__((vector_size(16), aligned(8)));
#define EXPORT __attribute__((visibility("default")))
static inline v2 load2(const f64 *p) { return *(const v2u *)p; }
static inline void store2(f64 *p, v2 v) { *(v2u *)p = v; }
static inline v2 splat2(f64 x) { return (v2){ x, x }; }
