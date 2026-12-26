// Experimental (borrowed hair, borrowedHair.ts): the hair shadow painted on a face. A head atlas paints the skin under
// that hairstyle's hair in the skin's shadow colour (its _ShadowTex): the forehead under the bangs, fading down toward
// the brows, and the sides (temples, behind the ears) in full. A face under another hairstyle gets that hairstyle's
// shadow from the geometry: around the head's vertical axis (a cylinder), a face texel is under the hair when the
// hair at its angle and height lies farther out than it. Covered forehead texels take the shadow colour at the
// strength the face's own painted shadow has at that height; the sides (where the cap covers is hidden, what it leaves
// is bare skin) and the rest take the skin colour.

import * as THREE from "three";
import type { RgbaPixels } from "./hairRecolor";

type Rgb = readonly [number, number, number];
export type CylinderFrame = { center: THREE.Vector3; up: THREE.Vector3; across: THREE.Vector3; front: THREE.Vector3 };

// The hair map's cells: 0.5 degree around the axis, 0.5 mm along it.
const ANGLE_CELLS = 720;
const HEIGHT_CELL = 0.0005;
// The sides start this far around from the front (full shadow from SIDE_FULL on).
export const SIDE_FROM = (50 * Math.PI) / 180;
const SIDE_FULL = (75 * Math.PI) / 180;
// A bang's shadow starts this far below its edge (metres; negative: above it, under the bangs), soft over SHADOW_SOFT
// across that line. 2026-11-14: from 1 mm below to 1.5 mm above, closer in as the game's own faces paint it (the
// shadow 1 mm below spread too far down the strand gaps; Kohane's, Honami's and Mafuyu's bangs on Ichika now leave
// about as much shadow in their gaps as on their own faces).
const SHADOW_DROP = -0.0015;
const SHADOW_SOFT = 0.0015;
// Hair covers a face cell when it lies at least this far out over it (metres).
const COVER_DEPTH = 0.0005;
// A column's bang edge: the lowest covered face cell with the face's cells covered for this far above it (metres;
// gaps between strands do not end the band).
const EDGE_HOLD = 0.002;
// The edge line around the head: a median over EDGE_MEDIAN cells (strand gaps and tips), then a Gaussian of
// EDGE_SIGMA cells (0.5 degree each).
const EDGE_MEDIAN = 9;
const EDGE_SIGMA = 3;
// The strength map is smoothed over this many texels (box, within the repainted region).
const SMOOTH_TEXELS = 2;

/** The median colour of the masked texels. */
export function medianColor(image: RgbaPixels, mask: Uint8Array): Rgb {
  const channels: number[][] = [[], [], []];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    for (let c = 0; c < 3; c++) channels[c]!.push(image.data[i * 4 + c]!);
  }
  if (channels[0]!.length === 0) throw new Error("no texel to take a colour from");
  return channels.map((values) => values.sort((p, q) => p - q)[values.length >> 1]!) as unknown as Rgb;
}

/**
 * The texels a mesh's triangles cover in UV space (v = 0 at the first row as the texture stores it), each with the
 * interpolated vertex attribute (3 floats per vertex). Writes into `out` and `mask`.
 */
export function rasterizeUvAttribute(
  width: number,
  height: number,
  uv: ArrayLike<number>,
  indices: ArrayLike<number>,
  attribute: ArrayLike<number>,
  out: Float32Array,
  mask: Uint8Array
) {
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ia = indices[t]!, ib = indices[t + 1]!, ic = indices[t + 2]!;
    const ax = uv[ia * 2]! * width, ay = uv[ia * 2 + 1]! * height;
    const bx = uv[ib * 2]! * width, by = uv[ib * 2 + 1]! * height;
    const cx = uv[ic * 2]! * width, cy = uv[ic * 2 + 1]! * height;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const wa = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
        const wb = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
        const wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const i = y * width + x;
        mask[i] = 1;
        for (let k = 0; k < 3; k++) out[i * 3 + k] = wa * attribute[ia * 3 + k]! + wb * attribute[ib * 3 + k]! + wc * attribute[ic * 3 + k]!;
      }
    }
  }
}

/** A point's cylinder coordinates around the frame's vertical axis: angle (radians), height, distance from the axis. */
function cylinder(frame: CylinderFrame, x: number, y: number, z: number, v = new THREE.Vector3()) {
  v.set(x, y, z).sub(frame.center);
  const h = v.dot(frame.up);
  const a = v.dot(frame.across), f = v.dot(frame.front);
  return { angle: Math.atan2(a, f), h, r: Math.hypot(a, f) };
}

/**
 * The hair's cylinder map: per (angle, height) cell, how far out the hair reaches (0: no hair). `positions` are the
 * hair's Head-space vertices; heights from `h0` up `rows` cells.
 */
export function hairCylinderMap(frame: CylinderFrame, positions: ArrayLike<number>, indices: ArrayLike<number>, h0: number, rows: number) {
  const map = new Float32Array(ANGLE_CELLS * rows);
  const v = new THREE.Vector3();
  const cells = (k: number) => {
    const c = cylinder(frame, positions[k * 3]!, positions[k * 3 + 1]!, positions[k * 3 + 2]!, v);
    return { x: ((c.angle + Math.PI) / (2 * Math.PI)) * ANGLE_CELLS, y: (c.h - h0) / HEIGHT_CELL, r: c.r };
  };
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = cells(indices[t]!), b = cells(indices[t + 1]!), c = cells(indices[t + 2]!);
    // A triangle across the back seam (angle +-pi) is behind the head, not over the face.
    if (Math.max(a.x, b.x, c.x) - Math.min(a.x, b.x, c.x) > ANGLE_CELLS / 2) continue;
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), x1 = Math.min(ANGLE_CELLS - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), y1 = Math.min(rows - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        let r: number;
        if (Math.abs(area) < 1e-9) {
          r = Math.max(a.r, b.r, c.r);
        } else {
          const px = x + 0.5, py = y + 0.5;
          const wa = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area;
          const wb = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area;
          const wc = 1 - wa - wb;
          // Thin strands cover less than a cell: take the cells they touch (half a cell of slack).
          if (wa < -0.5 || wb < -0.5 || wc < -0.5) continue;
          r = Math.max(0, wa) * a.r + Math.max(0, wb) * b.r + Math.max(0, wc) * c.r;
        }
        const i = y * ANGLE_CELLS + x;
        if (r > map[i]!) map[i] = r;
      }
    }
  }
  return map;
}

/**
 * The face colour texture with the hair shadow of the hair map. `faceAt` holds each texel's Head-space position,
 * `region` the texels to repaint (the forehead and the sides). The shadow is a band above the bangs' edge: per 0.5
 * degree column around the head, the lowest height the hair covers the face from (EDGE_HOLD), that line smoothed
 * around the head (median, then Gaussian), the shadow from SHADOW_DROP below it, soft over SHADOW_SOFT. Its strength
 * at each height is the face's own painted shadow's there (its 90th percentile per 1 mm over the forehead), so it fades
 * as the face's own did; it fades out from SIDE_FROM to SIDE_FULL around (the sides are skin).
 */
export function paintHairShadow(options: {
  color: RgbaPixels;
  shadow: RgbaPixels;
  skin: Rgb;
  frame: CylinderFrame;
  faceAt: Float32Array;
  region: Uint8Array;
  hairMap: Float32Array;
  h0: number;
  rows: number;
}): Uint8Array {
  const { color, shadow, skin, frame, faceAt, region, hairMap, h0, rows } = options;
  const out = color.data.slice();
  const v = new THREE.Vector3();
  // The face's own painted shadow strength per texel, and its profile by height.
  const own = (i: number) => {
    let along = 0, length = 0;
    for (let c = 0; c < 3; c++) {
      const axis = shadow.data[i * 4 + c]! - skin[c]!;
      along += (color.data[i * 4 + c]! - skin[c]!) * axis;
      length += axis * axis;
    }
    return length < 1 ? 0 : Math.min(1, Math.max(0, along / length));
  };
  const texels: { i: number; angle: number; h: number; r: number }[] = [];
  for (let i = 0; i < region.length; i++) {
    if (!region[i]) continue;
    texels.push({ i, ...cylinder(frame, faceAt[i * 3]!, faceAt[i * 3 + 1]!, faceAt[i * 3 + 2]!, v) });
  }
  if (texels.length === 0) return out;
  const front = texels.filter((t) => Math.abs(t.angle) < SIDE_FROM);
  const hMin = front.length ? Math.min(...front.map((t) => t.h)) : 0, hMax = front.length ? Math.max(...front.map((t) => t.h)) : 0;
  const bins = Math.max(1, Math.ceil((hMax - hMin) / 0.001) + 1);
  const byBin: number[][] = Array.from({ length: bins }, () => []);
  for (const t of front) byBin[Math.floor((t.h - hMin) / 0.001)]!.push(own(t.i));
  const raw = byBin.map((values) => (values.length ? values.sort((p, q) => p - q)[Math.floor(values.length * 0.9)]! : Number.NaN));
  // Smoothed over the neighbouring heights that have texels.
  const profile = raw.map((_, b) => {
    const near = [raw[b - 1], raw[b], raw[b + 1]].filter((value): value is number => value !== undefined && Number.isFinite(value));
    return near.length ? near.reduce((sum, value) => sum + value, 0) / near.length : 0;
  });
  const profileAt = (h: number) => (h < hMin || h > hMax || !front.length ? 0 : profile[Math.floor((h - hMin) / 0.001)]!);
  // The face's reach per (column, row) cell of the hair map, from the region's texels.
  const column = (angle: number) => Math.min(ANGLE_CELLS - 1, Math.max(0, Math.floor(((angle + Math.PI) / (2 * Math.PI)) * ANGLE_CELLS)));
  const faceMap = new Float32Array(ANGLE_CELLS * rows);
  for (const t of texels) {
    const y = Math.floor((t.h - h0) / HEIGHT_CELL);
    if (y < 0 || y >= rows) continue;
    const k = y * ANGLE_CELLS + column(t.angle);
    if (t.r > faceMap[k]!) faceMap[k] = t.r;
  }
  // Each column's bang edge (NaN: no face there; +Infinity: no bangs over it).
  const edge = new Float64Array(ANGLE_CELLS).fill(Number.NaN);
  const hold = Math.ceil(EDGE_HOLD / HEIGHT_CELL);
  for (let x = 0; x < ANGLE_CELLS; x++) {
    let found = Number.POSITIVE_INFINITY, any = false;
    for (let y = 0; y < rows; y++) {
      const face = faceMap[y * ANGLE_CELLS + x]!;
      if (!face) continue;
      any = true;
      if (hairMap[y * ANGLE_CELLS + x]! < face + COVER_DEPTH) continue;
      let held = true;
      for (let k = 1; k <= hold && y + k < rows; k++) {
        const above = faceMap[(y + k) * ANGLE_CELLS + x]!;
        if (above && hairMap[(y + k) * ANGLE_CELLS + x]! < above + COVER_DEPTH) { held = false; break; }
      }
      if (held) { found = h0 + y * HEIGHT_CELL; break; }
    }
    if (any) edge[x] = found;
  }
  // No bangs: the band starts above the forehead.
  const ceiling = hMax + SHADOW_DROP + SHADOW_SOFT;
  const edges = Array.from(edge, (e) => (Number.isNaN(e) ? Number.NaN : Math.min(e, ceiling)));
  const median = edges.map((value, x) => {
    if (Number.isNaN(value)) return value;
    const near: number[] = [];
    for (let k = -(EDGE_MEDIAN >> 1); k <= EDGE_MEDIAN >> 1; k++) {
      const v = edges[x + k];
      if (v !== undefined && !Number.isNaN(v)) near.push(v);
    }
    near.sort((p, q) => p - q);
    return near[near.length >> 1]!;
  });
  const line = median.map((value, x) => {
    if (Number.isNaN(value)) return value;
    let sum = 0, total = 0;
    for (let k = -3 * EDGE_SIGMA; k <= 3 * EDGE_SIGMA; k++) {
      const v = median[x + k];
      if (v === undefined || Number.isNaN(v)) continue;
      const w = Math.exp(-(k * k) / (2 * EDGE_SIGMA * EDGE_SIGMA));
      sum += w * v; total += w;
    }
    return sum / total;
  });
  const strength = new Float32Array(region.length);
  for (const t of texels) {
    const side = Math.min(1, Math.max(0, (Math.abs(t.angle) - SIDE_FROM) / (SIDE_FULL - SIDE_FROM)));
    const at = line[column(t.angle)]!;
    if (Number.isNaN(at) || side >= 1) continue;
    const u = Math.min(1, Math.max(0, (t.h - (at - SHADOW_DROP)) / SHADOW_SOFT + 0.5));
    // The sides are skin: what the cap covers there is hidden, what it leaves is bare skin (the game's own faces).
    strength[t.i] = u * u * (3 - 2 * u) * profileAt(t.h) * (1 - side);
  }
  // Smoothed within the region (separable box), so the shadow edge is soft and free of speckle.
  const { width, height } = color;
  const pass = (source: Float32Array, dx: number, dy: number) => {
    const result = new Float32Array(source.length);
    for (const t of texels) {
      const x = t.i % width, y = (t.i - x) / width;
      let sum = 0, count = 0;
      for (let k = -SMOOTH_TEXELS; k <= SMOOTH_TEXELS; k++) {
        const xx = x + k * dx, yy = y + k * dy;
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const j = yy * width + xx;
        if (!region[j]) continue;
        sum += source[j]!; count++;
      }
      result[t.i] = count ? sum / count : source[t.i]!;
    }
    return result;
  };
  const smoothed = pass(pass(strength, 1, 0), 0, 1);
  for (const t of texels) {
    const k = smoothed[t.i]!;
    for (let c = 0; c < 3; c++) out[t.i * 4 + c] = Math.round(skin[c]! + k * (shadow.data[t.i * 4 + c]! - skin[c]!));
  }
  return out;
}

/** The hair map's rows covering heights [h0, h1]. */
export const hairMapRows = (h0: number, h1: number) => Math.max(1, Math.ceil((h1 - h0) / HEIGHT_CELL));
