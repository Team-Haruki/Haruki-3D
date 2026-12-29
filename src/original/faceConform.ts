// Experimental (borrowed hair, borrowedHair.ts): a face made to join another character's hair the way the game joins a
// hair bundle's own face and hair. A hair bundle's Face mesh reaches up and around under its Hair mesh and ends there:
// the open outer edge of its skin runs all the way under the hair cap, which stands in for the scalp. Another
// character's face has its outer edge elsewhere (wider at the temples, lower in front of the ears, 2026-11-14: Ichika's
// face under Honami's hair leaves 19 of its 36 outer edge vertices outside the cap, Honami's own 8 of 50), and the head's
// inside shows through between the edge and the cap. The wearer's face therefore takes the donor face's outer edge:
// each outer edge vertex moves onto the donor's outer edge (matchEdge), and the skin within CONFORM_RADIUS of the edge
// (the ears with it) follows, fading out; the eyes, nose, mouth and cheeks stay. The neck's opening, where the body
// joins, stays exactly: it is the same ten points on every character of a gender (2026-12-29). Some faces have no skin
// at the nape, their own hair covers it (Airi, Emu, Nene, Mizuki, Luka): there the opening is part of the outer edge,
// and no moved vertex can close the nape under another character's tied-up hair. What the wearer's face does not
// reach is therefore filled with the donor face's own skin (uncoveredSkin), so that under the hair there is always the
// skin the hair was made on.

import * as THREE from "three";

// How far in from the outer edge the face follows it (metres).
const CONFORM_RADIUS = 0.02;
// The neck's opening reaches below this height over the frame's centre (metres, along up).
const NECK_TOP = -0.045;
// An edge point this close to a point of the opening is one (metres).
const SAME_POINT = 0.0005;
// Filling skin that runs under the wearer's lies this far below it; skin nearer than this to the wearer's edge is not
// missing (metres).
const UNDER = 0.0002;
const MISSING = 0.0001;
// A point of the skin this near its outer edge (metres) is on the edge's side of it.
const EDGE_NEAR = 0.002;
// The skin this near the edge then lies on the donor's skin, fading out by the second distance; points farther off it
// than LEVEL_LIMIT belong to something else, the ear (metres).
const LEVEL = [0.01, 0.025] as const;
const LEVEL_LIMIT = 0.005;
// The skin around an ear follows it this far (metres); an ear changes its size by at most this factor.
const EAR_FOLLOW = 0.015;
const EAR_SCALE = 1.25;
// An ear reaches this far from its middle; what is farther only shares its patch of the atlas (Mizuki's mark by the eye).
const EAR_SIZE = 0.025;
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
 * An outer edge loop as points, starting at its highest point (the brow's middle) and running toward +across first.
 */
export function edgeInOrder(positions: Float32Array, loop: number[], frame: ConformFrame) {
  const points = loop.map((i) => at(positions, i, new THREE.Vector3()));
  const up = (p: THREE.Vector3) => p.clone().sub(frame.center).dot(frame.up);
  let start = 0;
  for (let k = 1; k < points.length; k++) if (up(points[k]!) > up(points[start]!)) start = k;
  let ordered = [...points.slice(start), ...points.slice(0, start)];
  // Toward +across first: compare the loop's first quarter's mean across with its last quarter's.
  const quarter = Math.max(1, Math.floor(ordered.length / 4));
  const across = (list: THREE.Vector3[]) => list.reduce((sum, p) => sum + p.clone().sub(frame.center).dot(frame.across), 0) / list.length;
  if (across(ordered.slice(1, quarter + 1)) < across(ordered.slice(-quarter))) ordered = [ordered[0]!, ...ordered.slice(1).reverse()];
  return ordered;
}

/** An outer edge without the neck opening's points: `gap` is the point the nape is missing after (-1: it is all there). */
type OpenEdge = { points: THREE.Vector3[]; gap: number };

/**
 * Each of the face's edge points (in loop order from the brow's middle) matched to a point of the donor's edge (in the
 * same order, the first to the donor's brow middle) so that the face's edge lies on the donor's: dynamic programming
 * over the donor's edge sampled every SAMPLE_STEP, minimising each point's squared move plus DEVIATION_WEIGHT times
 * each chord's squared farthest deviation from the donor's edge between its two ends. The points land on the donor's
 * corners without sliding far along it. Across the face's own gap the donor's edge may run as it likes; a point that
 * falls into the donor's gap has nothing to lie on (null).
 */
export function matchEdge(own: OpenEdge, target: OpenEdge): (THREE.Vector3 | null)[] {
  const samples: { p: THREE.Vector3; missing: boolean }[] = [];
  const n = target.points.length;
  for (let k = 0; k < n; k++) {
    const a = target.points[k]!, b = target.points[(k + 1) % n]!;
    const steps = Math.max(1, Math.ceil(a.distanceTo(b) / SAMPLE_STEP));
    for (let q = 0; q < steps; q++) samples.push({ p: a.clone().lerp(b, q / steps), missing: k === target.gap && q > 0 });
  }
  const m = samples.length;
  const reach = Math.max(2, Math.ceil(REACH / SAMPLE_STEP));
  const sx = Float64Array.from(samples, ({ p }) => p.x), sy = Float64Array.from(samples, ({ p }) => p.y), sz = Float64Array.from(samples, ({ p }) => p.z);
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
  const count = own.points.length;
  // cost[i][j]: the best cost with point i on sample j (j counted from the start, below m).
  const cost: Float64Array[] = [], from: Int32Array[] = [];
  for (let i = 0; i < count; i++) { cost.push(new Float64Array(m).fill(Infinity)); from.push(new Int32Array(m).fill(-1)); }
  cost[0]![0] = own.points[0]!.distanceToSquared(samples[0]!.p);
  for (let i = 1; i < count; i++) {
    const p = own.points[i]!, moved = Float64Array.from(samples, (sample) => p.distanceToSquared(sample.p));
    const before = cost[i - 1]!, now = cost[i]!, origin = from[i]!;
    const free = i - 1 === own.gap;
    for (let j = 0; j < m; j++) {
      const previous = before[j]!;
      if (!Number.isFinite(previous)) continue;
      const row = free ? null : deviations(j);
      for (let d = 1; (free || d <= reach) && j + d < m; d++) {
        const c = previous + moved[j + d]! + (row ? DEVIATION_WEIGHT * row[d]! : 0);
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
  if (end < 0) return own.points.map(() => null);
  const picked = new Array<number>(count);
  for (let i = count - 1, j = end; i >= 0; j = from[i]![j]!, i--) picked[i] = j;
  return picked.map((j) => (samples[j]!.missing ? null : samples[j]!.p.clone()));
}

type Nearest = { point: THREE.Vector3; distance: number; normal: THREE.Vector3; corners: number[] };

/**
 * Finds the nearest point of a skin's triangles: with the triangle's normal and the corners (welded indices) it lies
 * between: three inside a triangle, two on an edge, one on a vertex.
 */
export function nearestOnSkin(skin: HeadSkin): (p: THREE.Vector3) => Nearest | null {
  const rep = weld(skin.positions);
  const triangles: { t: THREE.Triangle; ids: number[]; center: THREE.Vector3; radius: number }[] = [];
  for (let i = 0; i + 2 < skin.triangles.length; i += 3) {
    const ids = [0, 1, 2].map((k) => rep[skin.triangles[i + k]!]!);
    const t = new THREE.Triangle(...(ids.map((k) => at(skin.positions, k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]));
    if (t.getArea() < 1e-12) continue;
    const center = t.getMidpoint(new THREE.Vector3());
    triangles.push({ t, ids, center, radius: Math.max(center.distanceTo(t.a), center.distanceTo(t.b), center.distanceTo(t.c)) });
  }
  const q = new THREE.Vector3(), bary = new THREE.Vector3();
  return (p) => {
    let best: (typeof triangles)[number] | null = null, distance = Infinity;
    const point = new THREE.Vector3();
    for (const triangle of triangles) {
      if (triangle.center.distanceTo(p) - triangle.radius >= distance) continue;
      const d = triangle.t.closestPointToPoint(p, q).distanceTo(p);
      if (d < distance) { distance = d; best = triangle; point.copy(q); }
    }
    if (!best) return null;
    best.t.getBarycoord(point, bary);
    const corners = best.ids.filter((_, k) => bary.getComponent(k) > 1e-4);
    return { point, distance, normal: best.t.getNormal(new THREE.Vector3()), corners };
  };
}

// The neck's opening as points, when it is a loop of its own (null: the face has no skin at the nape). It runs around the
// head's axis; the mouth's loops reach as low, in front of it.
function neckOpening(skin: HeadSkin, edge: number[], frame: ConformFrame) {
  const own = new Set(edge);
  for (const loop of boundaryLoops(skin)) {
    if (loop.some((i) => own.has(i))) continue;
    const points = loop.map((i) => at(skin.positions, i));
    const front = points.map((p) => p.clone().sub(frame.center).dot(frame.front));
    if (Math.min(...front) > 0 || Math.max(...front) < 0) continue;
    if (points.some((p) => p.clone().sub(frame.center).dot(frame.up) < NECK_TOP)) return points;
  }
  return null;
}

/** Vertex masks of a face's skin: its own island (the face without the ears) and the ears. */
export type SkinParts = { island?: Uint8Array | null; ears?: Uint8Array | null };

// One side's ear among the vertices of `mask`: those within EAR_SIZE of their middle.
function earOnSide(positions: Float32Array, mask: Uint8Array, frame: ConformFrame, side: number) {
  const ids: number[] = [], points: THREE.Vector3[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const p = at(positions, i);
    if (p.clone().sub(frame.center).dot(frame.across) * side > 0) { ids.push(i); points.push(p); }
  }
  if (!ids.length) return { ids, points };
  const median = (c: number) => points.map((p) => p.getComponent(c)).sort((a, b) => a - b)[points.length >> 1]!;
  const middle = new THREE.Vector3(median(0), median(1), median(2));
  const near = points.map((p) => p.distanceTo(middle) < EAR_SIZE);
  return { ids: ids.filter((_, k) => near[k]), points: points.filter((_, k) => near[k]) };
}

/**
 * A skin's triangles split into those of its two ears (`mask`: the ears' patch of the atlas) and the others; `around`
 * are the others that touch an ear, `joint` the vertices they share with one.
 */
export function splitEars(skin: HeadSkin, mask: Uint8Array, frame: ConformFrame) {
  const ear = new Set([-1, 1].flatMap((side) => earOnSide(skin.positions, mask, frame, side).ids));
  const ears: number[] = [], others: number[] = [];
  for (let t = 0; t + 2 < skin.triangles.length; t += 3) {
    const ids = [skin.triangles[t]!, skin.triangles[t + 1]!, skin.triangles[t + 2]!];
    (ids.every((i) => ear.has(i)) ? ears : others).push(...ids);
  }
  const rep = weld(skin.positions), rim = new Set(ears.map((i) => rep[i]!));
  const around: number[] = [], joint = new Set<number>();
  for (let t = 0; t < others.length; t += 3) {
    const ids = others.slice(t, t + 3), shared = ids.filter((i) => rim.has(rep[i]!));
    if (shared.length) around.push(...ids);
    for (const i of shared) joint.add(i);
  }
  return { ears, others, around, joint };
}

/**
 * The face with each ear where the donor's is (its extents on the frame's axes onto the donor ear's), the skin around it
 * following. Ears are of one size but sit up to 5 mm apart (2026-12-29), and hair is cut out around the donor's. Their
 * outlines differ too, by up to 6 mm: under the borrowed hair the donor's ears themselves stand there (borrowedHair.ts).
 */
function placeEars(face: Float32Array, own: SkinParts, donorPositions: Float32Array, donor: SkinParts, frame: ConformFrame): Float32Array {
  const out = face.slice();
  if (!own.ears || !donor.ears) return out;
  const axes = [frame.across, frame.up, frame.front];
  const extent = (points: THREE.Vector3[], axis: THREE.Vector3) => {
    const values = points.map((p) => p.dot(axis));
    return [Math.min(...values), Math.max(...values)] as const;
  };
  const v = new THREE.Vector3();
  for (const side of [-1, 1]) {
    const ear = earOnSide(face, own.ears, frame, side).points, target = earOnSide(donorPositions, donor.ears, frame, side).points;
    if (!ear.length || !target.length) continue;
    const maps = axes.map((axis) => {
      const [a, b] = extent(ear, axis), [c, d] = extent(target, axis);
      const scale = b > a ? Math.min(EAR_SCALE, Math.max(1 / EAR_SCALE, (d - c) / (b - a))) : 1;
      return { axis, from: (a + b) / 2, to: (c + d) / 2, scale };
    });
    for (let i = 0; i < face.length / 3; i++) {
      at(face, i, v);
      const distance = Math.sqrt(Math.min(...ear.map((p) => p.distanceToSquared(v))));
      if (distance >= EAR_FOLLOW) continue;
      const s = 1 - distance / EAR_FOLLOW, weight = s * s * (3 - 2 * s);
      const p = v.clone();
      for (const { axis, from, to, scale } of maps) v.addScaledVector(axis, weight * (to + (p.dot(axis) - from) * scale - p.dot(axis)));
      v.toArray(out, i * 3);
    }
  }
  return out;
}

/**
 * The wearer's face positions (Head space, all of the Face mesh's vertices) with its outer skin edge on the donor's:
 * each edge vertex moves to its matched point of the donor's edge (matchEdge); every vertex within CONFORM_RADIUS of
 * the edge follows the nearest edge moves (inverse squared distance), weighted smoothly from 1 at the edge to 0 at
 * CONFORM_RADIUS. The neck's opening stays, and the skin between it and the edge fades to it; so do edge points at the
 * nape when the donor's face has no skin there. Along the edge the skin is then levelled with the donor's, whose hair
 * lies on it: a millimetre lower and the hair's underside shows behind the jaw. The ears are placed on the donor's
 * before (placeEars) and keep their shape. `parts` names the ears and the faces' own islands.
 */
export function conformFaceEdge(
  own: Float32Array,
  ownSkin: HeadSkin,
  donorSkin: HeadSkin,
  frame: ConformFrame,
  parts: { face?: SkinParts; donor?: SkinParts } = {}
): Float32Array {
  const face = placeEars(own, parts.face ?? {}, donorSkin.positions, parts.donor ?? {}, frame);
  const faceSkin: HeadSkin = { positions: face, triangles: ownSkin.triangles };
  const edge = outerEdge(faceSkin);
  const donorEdge = outerEdge(donorSkin);
  if (edge.length < 3 || donorEdge.length < 3) return own;
  const ordered = edgeInOrder(faceSkin.positions, edge, frame);
  const target = edgeInOrder(donorSkin.positions, donorEdge, frame);
  const opening = neckOpening(faceSkin, edge, frame);
  // The opening's points are the same on both faces; where it is part of both edges, they are the ones those share.
  const neck = opening ?? neckOpening(donorSkin, donorEdge, frame)
    ?? target.filter((p) => p.clone().sub(frame.center).dot(frame.up) < NECK_TOP && ordered.some((q) => q.distanceTo(p) < SAME_POINT));
  const joins = (p: THREE.Vector3) => neck.some((q) => q.distanceTo(p) < SAME_POINT);
  const withoutNeck = (points: THREE.Vector3[]): OpenEdge => {
    const kept = points.filter((p) => !joins(p));
    return { points: kept, gap: kept.length < points.length ? points.findIndex(joins) - 1 : -1 };
  };
  const free = withoutNeck(ordered);
  const matched = matchEdge(free, withoutNeck(target));
  const moves = free.points.map((p, k) => ({ p, move: matched[k]?.sub(p) ?? new THREE.Vector3() }));
  for (const p of ordered) if (joins(p)) moves.push({ p, move: new THREE.Vector3() });
  for (const p of opening ?? []) moves.push({ p, move: new THREE.Vector3() });
  const out = face.slice();
  const v = new THREE.Vector3();
  for (let i = 0; i < face.length / 3; i++) {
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
    v.addScaledVector(move, weight / total).toArray(out, i * 3);
  }
  const levelled = new Map<number, THREE.Vector3>();
  const donor = parts.donor?.island, island = parts.face?.island;
  const triangles = Array.from(donorSkin.triangles);
  const nearest = nearestOnSkin({
    positions: donorSkin.positions,
    triangles: donor ? triangles.filter((_, k) => [0, 1, 2].every((c) => donor[triangles[k - (k % 3) + c]!])) : triangles,
  });
  const edgeNow = edge.map((i) => at(out, i));
  const rep = weld(face);
  for (const i of new Set(Array.from(faceSkin.triangles))) {
    // A seam's vertices move as one.
    if (island && !island[i]) continue;
    at(out, rep[i]!, v);
    const d = Math.sqrt(Math.min(...edgeNow.map((p) => p.distanceToSquared(v))));
    const toNeck = neck.length ? Math.sqrt(Math.min(...neck.map((p) => p.distanceToSquared(v)))) : Infinity;
    if (d >= LEVEL[1] || toNeck < SAME_POINT) continue;
    const hit = nearest(v);
    if (!hit || hit.distance > LEVEL_LIMIT) continue;
    const t = Math.min(1, (LEVEL[1] - d) / (LEVEL[1] - LEVEL[0])) * Math.min(1, toNeck / CONFORM_RADIUS * 4);
    v.lerp(hit.point, t * t * (3 - 2 * t));
    levelled.set(rep[i]!, v.clone());
  }
  for (let i = 0; i < rep.length; i++) levelled.get(rep[i]!)?.toArray(out, i * 3);
  return out;
}

// Whether a point lies within EDGE_NEAR of a loop.
function nearLoop(positions: Float32Array, loop: number[]) {
  const lines = loop.map((k, i) => new THREE.Line3(at(positions, k), at(positions, loop[(i + 1) % loop.length]!)));
  const q = new THREE.Vector3();
  return (p: THREE.Vector3) => lines.some((line) => line.closestPointToPoint(p, true, q).distanceTo(p) < EDGE_NEAR);
}

/**
 * The skin's triangles that still face the way they did before the face was conformed: a sliver at the edge can turn
 * over when its corners pass each other, and shows its back and a line of outline (withDonorSkin fills its place).
 */
export function unturnedTriangles(before: Float32Array, after: Float32Array, triangles: ArrayLike<number>): number[] {
  const kept: number[] = [];
  const normal = (positions: Float32Array, ids: number[]) =>
    new THREE.Triangle(at(positions, ids[0]!), at(positions, ids[1]!), at(positions, ids[2]!)).getNormal(new THREE.Vector3());
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const ids = [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
    if (normal(before, ids).dot(normal(after, ids)) >= 0) kept.push(...ids);
  }
  return kept;
}

/**
 * The donor face's skin that the wearer's (conformed) face does not cover: the triangles reaching past the wearer's
 * outer edge (donor vertex indices), and the donor's positions, those of them under the wearer's skin sunk to UNDER
 * below it. `whole` is the face before it was conformed, with all its triangles: its edge is still one loop there (two
 * points of it can meet on the donor's), and the places of the triangles `faceSkin` lacks (unturnedTriangles) are open too.
 */
export function uncoveredSkin(faceSkin: HeadSkin, donorSkin: HeadSkin, whole: HeadSkin = faceSkin): { positions: Float32Array; triangles: number[] } {
  const rep = weld(faceSkin.positions);
  const loop = outerEdge(whole).map((k) => rep[k]!);
  const edge = new Set(loop);
  const key = (t: ArrayLike<number>, k: number) => `${t[k]},${t[k + 1]},${t[k + 2]}`;
  const present = new Set<string>();
  for (let t = 0; t + 2 < faceSkin.triangles.length; t += 3) present.add(key(faceSkin.triangles, t));
  for (let t = 0; t + 2 < whole.triangles.length; t += 3) {
    if (!present.has(key(whole.triangles, t))) for (let c = 0; c < 3; c++) edge.add(rep[whole.triangles[t + c]!]!);
  }
  const nearest = nearestOnSkin(faceSkin);
  const positions = donorSkin.positions.slice();
  const donorRep = weld(donorSkin.positions), donorEdge = new Set(outerEdge(donorSkin));
  const borders = nearLoop(faceSkin.positions, loop);
  const past = new Map<number, boolean>();
  const isPast = (i: number) => {
    if (past.has(i)) return past.get(i)!;
    const p = at(donorSkin.positions, i);
    const hit = nearest(p);
    const onEdge = !!hit && hit.corners.length < 3 && hit.corners.every((k) => edge.has(k));
    // A corner of the donor's edge that the wearer's edge passes by counts too, though it may lie over the skin.
    const missing = !!hit && hit.distance > MISSING && (onEdge || (donorEdge.has(donorRep[i]!) && borders(hit.point)));
    // On the edge itself (the neck's opening) the two meet; under the wearer's skin the filling skin sinks.
    if (hit && !missing) hit.point.addScaledVector(hit.normal, onEdge ? 0 : -UNDER).toArray(positions, i * 3);
    past.set(i, missing);
    return missing;
  };
  // Its corners on the wearer's edges, but nothing between them.
  const isOpen = (corners: number[]) => {
    const [a, b, c] = corners.map((i) => at(donorSkin.positions, i)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const hit = nearest(new THREE.Vector3().add(a).add(b).add(c).divideScalar(3));
    return !!hit && hit.distance > UNDER && hit.corners.length < 3 && hit.corners.every((k) => edge.has(k));
  };
  const triangles: number[] = [];
  for (let t = 0; t + 2 < donorSkin.triangles.length; t += 3) {
    const corners = [donorSkin.triangles[t]!, donorSkin.triangles[t + 1]!, donorSkin.triangles[t + 2]!];
    if (corners.map(isPast).some(Boolean) || isOpen(corners)) triangles.push(...corners);
  }
  return { positions, triangles };
}
