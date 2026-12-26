// Experimental (borrowed hair, borrowedHair.ts): a face made to join another character's hair the way the game joins a
// hair bundle's own face and hair. A hair bundle's Face mesh reaches up and around under its Hair mesh and ends there:
// the open outer edge of its skin runs all the way under the hair cap, which stands in for the scalp. Another
// character's face has its outer edge elsewhere (wider at the temples, lower in front of the ears, 2026-11-14: Ichika's
// face under Honami's hair leaves 19 of its 36 outer edge vertices outside the cap, Honami's own 8 of 50), and the head's
// inside shows through between the edge and the cap. The wearer's face therefore takes the donor face's outer edge:
// each outer edge vertex moves to the donor's outer edge at the same share of the edge's length (from the brow's
// middle, the same way round), and the skin
// within CONFORM_RADIUS of the edge (the ears with it) follows, fading out; the eyes, nose, mouth and cheeks stay. The
// lowest part of the edge and the neck's opening, where the body joins, stay.

import * as THREE from "three";

// How far in from the outer edge the face follows it (metres).
const CONFORM_RADIUS = 0.02;
// The edge moves fully from this height above the frame's centre... (metres, along up; the neck below stays).
const NECK_KEEP = [-0.045, -0.03] as const;
// Boundary points the inside follows (inverse squared distance over the nearest ones).
const NEAREST = 6;
// The edge matching (matchEdge): the donor's edge sampled every SAMPLE_STEP, a vertex's next one within REACH along
// it, and the weight of the chords' deviation from the donor's edge against the vertices' moves (squared metres).
const SAMPLE_STEP = 0.0005;
const REACH = 0.04;
const DEVIATION_WEIGHT = 20;

export type ConformFrame = { center: THREE.Vector3; up: THREE.Vector3; across: THREE.Vector3; front: THREE.Vector3 };

/** Head-space positions (3 floats per vertex) and the skin's triangles (vertex indices). */
export type HeadSkin = { positions: Float32Array; triangles: ArrayLike<number> };

// Vertices welded by position (UV seams split them), as a representative index per vertex.
function weld(positions: Float32Array) {
  const key = (i: number) => `${Math.round(positions[i * 3]! / 2e-5)},${Math.round(positions[i * 3 + 1]! / 2e-5)},${Math.round(positions[i * 3 + 2]! / 2e-5)}`;
  const first = new Map<string, number>();
  const rep = new Int32Array(positions.length / 3);
  for (let i = 0; i < rep.length; i++) {
    const k = key(i);
    if (!first.has(k)) first.set(k, i);
    rep[i] = first.get(k)!;
  }
  return rep;
}

/** The skin's open boundary (edges of one triangle, after welding) split into loops, each in order (welded indices). */
function boundaryLoops(skin: HeadSkin): number[][] {
  const rep = weld(skin.positions);
  const count = new Map<string, number>();
  const t = skin.triangles;
  for (let i = 0; i + 2 < t.length; i += 3) {
    const v = [rep[t[i]!]!, rep[t[i + 1]!]!, rep[t[i + 2]!]!];
    for (const [a, b] of [[v[0]!, v[1]!], [v[1]!, v[2]!], [v[2]!, v[0]!]] as const) {
      if (a === b) continue;
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  const next = new Map<number, number[]>();
  for (const [k, c] of count) {
    if (c !== 1) continue;
    const [a, b] = k.split(",").map(Number) as [number, number];
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  const seen = new Set<number>();
  const loops: number[][] = [];
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let previous = -1, current = start;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      loop.push(current);
      const options = (next.get(current) ?? []).filter((n) => n !== previous && !seen.has(n));
      previous = current;
      current = options[0]!;
    }
    loops.push(loop);
  }
  return loops;
}

/**
 * The skin's outer edge: the boundary loop spanning the most (not the eye holes, the ear's rim or the neck's opening),
 * in order along the loop (welded vertex indices).
 */
export function outerEdge(skin: HeadSkin): number[] {
  let best: number[] = [], bestSpan = -1;
  for (const loop of boundaryLoops(skin)) {
    const box = new THREE.Box3();
    for (const i of loop) box.expandByPoint(new THREE.Vector3(skin.positions[i * 3]!, skin.positions[i * 3 + 1]!, skin.positions[i * 3 + 2]!));
    const size = box.getSize(new THREE.Vector3());
    const span = size.x + size.y + size.z;
    if (span > bestSpan) { bestSpan = span; best = loop; }
  }
  return best;
}

const at = (positions: Float32Array, i: number, out = new THREE.Vector3()) => out.set(positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!);

/**
 * An outer edge loop as points, starting at its highest point (the brow's middle) and running toward +across first,
 * with each point's share of the loop's length (0 at the start).
 */
export function edgeByLength(positions: Float32Array, loop: number[], frame: ConformFrame) {
  const points = loop.map((i) => at(positions, i, new THREE.Vector3()));
  const up = (p: THREE.Vector3) => p.clone().sub(frame.center).dot(frame.up);
  let start = 0;
  for (let k = 1; k < points.length; k++) if (up(points[k]!) > up(points[start]!)) start = k;
  let ordered = [...points.slice(start), ...points.slice(0, start)];
  // Toward +across first: compare the loop's first quarter's mean across with its last quarter's.
  const quarter = Math.max(1, Math.floor(ordered.length / 4));
  const across = (list: THREE.Vector3[]) => list.reduce((sum, p) => sum + p.clone().sub(frame.center).dot(frame.across), 0) / list.length;
  if (across(ordered.slice(1, quarter + 1)) < across(ordered.slice(-quarter))) ordered = [ordered[0]!, ...ordered.slice(1).reverse()];
  const lengths = [0];
  for (let k = 1; k <= ordered.length; k++) lengths.push(lengths[k - 1]! + ordered[k - 1]!.distanceTo(ordered[k % ordered.length]!));
  const total = lengths[ordered.length]!;
  return { points: ordered, share: lengths.slice(0, ordered.length).map((l) => l / total), total, order: [...loop.slice(start), ...loop.slice(0, start)] };
}

/**
 * Each of the face's edge points (in loop order from the brow's middle) matched to a point of the donor's edge (in the
 * same order, the first to the donor's brow middle) so that the face's edge lies on the donor's: dynamic programming
 * over the donor's edge sampled every SAMPLE_STEP, minimising each point's squared move plus DEVIATION_WEIGHT times
 * each chord's squared farthest deviation from the donor's edge between its two ends. The points land on the donor's
 * corners without sliding far along it.
 */
export function matchEdge(own: THREE.Vector3[], target: { points: THREE.Vector3[]; total: number }): THREE.Vector3[] {
  const samples: THREE.Vector3[] = [];
  const n = target.points.length;
  for (let k = 0; k < n; k++) {
    const a = target.points[k]!, b = target.points[(k + 1) % n]!;
    const steps = Math.max(1, Math.ceil(a.distanceTo(b) / SAMPLE_STEP));
    for (let q = 0; q < steps; q++) samples.push(a.clone().lerp(b, q / steps));
  }
  const m = samples.length;
  const reach = Math.max(2, Math.ceil(REACH / SAMPLE_STEP));
  const sx = Float64Array.from(samples, (p) => p.x), sy = Float64Array.from(samples, (p) => p.y), sz = Float64Array.from(samples, (p) => p.z);
  // The deviations of the chords (j, j + d), d up to `reach`, j + d taken around the loop. All edge points ask for the same ones,
  // so a sample's are worked out once, the first time.
  const rows: (Float64Array | undefined)[] = [];
  const deviations = (j: number) => {
    const known = rows[j];
    if (known) return known;
    const row = rows[j] = new Float64Array(reach + 1);
    const ax = sx[j]!, ay = sy[j]!, az = sz[j]!;
    for (let d = 1; d <= reach; d++) {
      const b = (j + d) % m;
      const x = sx[b]! - ax, y = sy[b]! - ay, z = sz[b]! - az;
      const length = x * x + y * y + z * z || 1;
      let worst = 0;
      for (let k = 1; k < d; k++) {
        const p = (j + k) % m, px = sx[p]!, py = sy[p]!, pz = sz[p]!;
        const t = Math.min(1, Math.max(0, ((px - ax) * x + (py - ay) * y + (pz - az) * z) / length));
        const dx = ax + x * t - px, dy = ay + y * t - py, dz = az + z * t - pz;
        worst = Math.max(worst, dx * dx + dy * dy + dz * dz);
      }
      row[d] = worst;
    }
    return row;
  };
  const count = own.length;
  // cost[i][j]: the best cost with point i on sample j (j counted from the start, below m).
  const cost: Float64Array[] = [], from: Int32Array[] = [];
  for (let i = 0; i < count; i++) { cost.push(new Float64Array(m).fill(Infinity)); from.push(new Int32Array(m).fill(-1)); }
  cost[0]![0] = own[0]!.distanceToSquared(samples[0]!);
  for (let i = 1; i < count; i++) {
    const p = own[i]!, moved = Float64Array.from(samples, (sample) => p.distanceToSquared(sample));
    const before = cost[i - 1]!, now = cost[i]!, origin = from[i]!;
    for (let j = 0; j < m; j++) {
      const previous = before[j]!;
      if (!Number.isFinite(previous)) continue;
      const row = deviations(j);
      for (let d = 1; d <= reach && j + d < m; d++) {
        const c = previous + moved[j + d]! + DEVIATION_WEIGHT * row[d]!;
        if (c < now[j + d]!) { now[j + d] = c; origin[j + d] = j; }
      }
    }
  }
  // Closing back to the start.
  let end = -1, best = Infinity;
  for (let j = 0; j < m; j++) {
    const c = cost[count - 1]![j]!;
    if (!Number.isFinite(c) || m - j > reach) continue;
    const total = c + DEVIATION_WEIGHT * deviations(j)[m - j]!;
    if (total < best) { best = total; end = j; }
  }
  if (end < 0) return own.map((p) => p.clone());
  const picked = new Array<number>(count);
  for (let i = count - 1, j = end; i >= 0; j = from[i]![j]!, i--) picked[i] = j;
  return picked.map((j) => samples[j]!.clone());
}

// The point at share `s` of a loop's length.
function pointAt(loop: { points: THREE.Vector3[]; share: number[] }, s: number) {
  const n = loop.points.length;
  let k = 0;
  while (k + 1 < n && loop.share[k + 1]! <= s) k++;
  const next = (k + 1) % n;
  const s1 = next === 0 ? 1 : loop.share[next]!;
  const t = s1 > loop.share[k]! ? (s - loop.share[k]!) / (s1 - loop.share[k]!) : 0;
  return loop.points[k]!.clone().lerp(loop.points[next]!, Math.min(1, Math.max(0, t)));
}

/**
 * The wearer's face positions (Head space, all of the Face mesh's vertices) with its outer skin edge on the donor's:
 * each edge vertex moves to the point of the donor's edge at the same share of the edge loop's length, the move fading
 * in over the neck (NECK_KEEP); every vertex within CONFORM_RADIUS of the edge follows the
 * nearest edge moves (inverse squared distance), weighted smoothly from 1 at the edge to 0 at CONFORM_RADIUS.
 */
export function conformFaceEdge(
  face: Float32Array,
  faceSkin: HeadSkin,
  donorSkin: HeadSkin,
  frame: ConformFrame,
  options: { match?: "length" | "nearest" | null; follow?: Uint8Array | null } = {}
): Float32Array {
  const edge = outerEdge(faceSkin);
  const donorEdge = outerEdge(donorSkin);
  if (edge.length < 3 || donorEdge.length < 3) return face;
  // Each edge vertex goes to the donor's edge at the same share of the loop's length (both loops from the brow's middle,
  // the same way round), so the whole edge lies on the donor's edge, in order.
  const own = edgeByLength(faceSkin.positions, edge, frame);
  const target = edgeByLength(donorSkin.positions, donorEdge, frame);
  const nearestOnTarget = (p: THREE.Vector3) => {
    let best = new THREE.Vector3(), bestDistance = Infinity;
    const n = target.points.length, ab = new THREE.Vector3(), q = new THREE.Vector3();
    for (let k = 0; k < n; k++) {
      const a = target.points[k]!, b = target.points[(k + 1) % n]!;
      ab.subVectors(b, a);
      const t = Math.min(1, Math.max(0, q.subVectors(p, a).dot(ab) / (ab.lengthSq() || 1)));
      q.copy(a).addScaledVector(ab, t);
      const d = q.distanceTo(p);
      if (d < bestDistance) { bestDistance = d; best = q.clone(); }
    }
    return best;
  };
  const matched = !options.match ? matchEdge(own.points, target) : [];
  const moves = own.points.map((p, k) => {
    const h = p.clone().sub(frame.center).dot(frame.up);
    const keep = Math.min(1, Math.max(0, (h - NECK_KEEP[0]) / (NECK_KEEP[1] - NECK_KEEP[0])));
    const to = options.match === "nearest" ? nearestOnTarget(p) : options.match === "length" ? pointAt(target, own.share[k]!) : matched[k]!.clone();
    return { p, move: to.sub(p).multiplyScalar(keep) };
  });
  // The neck's opening (the boundary loop reaching lowest, below NECK_KEEP; not the outer edge) is where the body's neck
  // joins: it stays exactly, and the skin between it and the outer edge's moves fades to it (2026-11-14: Ichika's opening
  // runs 4.3-5.4 cm below the centre, and the nape's edge moves had dragged it up to 2 mm back, a step at the join).
  const edgeSet = new Set(edge);
  const height = (p: THREE.Vector3) => p.clone().sub(frame.center).dot(frame.up);
  let neck: THREE.Vector3[] = [], neckLow: number = NECK_KEEP[0];
  for (const loop of boundaryLoops(faceSkin)) {
    if (loop.some((i) => edgeSet.has(i))) continue;
    const points = loop.map((i) => at(faceSkin.positions, i));
    const low = Math.min(...points.map(height));
    if (low < neckLow) { neckLow = low; neck = points; }
  }
  for (const p of neck) moves.push({ p, move: new THREE.Vector3() });
  const out = face.slice();
  const v = new THREE.Vector3();
  for (let i = 0; i < face.length / 3; i++) {
    if (options.follow && !options.follow[i]) continue;
    at(face, i, v);
    const near = moves
      .map((m) => ({ m, d2: m.p.distanceToSquared(v) }))
      .sort((x, y) => x.d2 - y.d2)
      .slice(0, NEAREST);
    const distance = Math.sqrt(near[0]!.d2);
    if (distance >= CONFORM_RADIUS || (near[0]!.d2 < 1e-12 && near[0]!.m.move.lengthSq() === 0)) continue;
    const s = 1 - distance / CONFORM_RADIUS;
    const weight = s * s * (3 - 2 * s);
    const move = new THREE.Vector3();
    let total = 0;
    for (const { m, d2 } of near) {
      const k = 1 / (d2 + 1e-8);
      move.addScaledVector(m.move, k);
      total += k;
    }
    v.addScaledVector(move, weight / total);
    out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
  }
  return out;
}
