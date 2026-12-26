import * as THREE from "three";
import { sceneGraphVersion } from "./gl/sceneGraphVersion.js";

/**
 * Coordinate contract for this engine.
 *
 * Unity-authored data enters the engine through a single mirror:
 *
 *   Unity / F5 / prefab local or world vector:  ( x, y, z )
 *   Engine / Three vector after import:        ( -x, y, z )
 *
 * Quaternions are mirrored by the matching basis change:
 *
 *   Unity quaternion:  ( x, y, z, w )
 *   Engine quaternion: ( x, -y, -z, w )
 *
 * Rules that keep the runtime sane:
 *
 * 1. Convert serialized Unity positions, directions, and rotations exactly once
 *    at the import boundary.
 * 2. After a Transform/Object3D exists in the engine scene, all runtime math is
 *    engine-space math. Do not convert live Three world/local positions again.
 * 3. When IDA/F5 names a Unity basis vector, such as QuaternionUtility.Left,
 *    convert that named Unity axis with convertUnityAxisToThree before using it
 *    with a Three matrix/quaternion.
 * 4. Never paste raw Unity basis literals like (-1, 0, 0) into runtime code
 *    unless the code is still explicitly operating in unconverted Unity space.
 * 5. AssetStudio ImportedModel geometry, bind matrices, morph deltas, and
 *    ImportedFrame rest transforms are already mirrored before export. Motion
 *    tracks are likewise normalized by Haruki-3D-Exporter. Do not pass either
 *    class of data through these helpers.
 *
 * The trap: Unity "Left" is local -X, but in this engine local -X is mirrored,
 * so Unity Left becomes engine +X. Hardcoding Three (-1, 0, 0) for an F5
 * "Left" silently flips SpringBone angle limits and makes whole cloth/hair
 * groups bend outward.
 */

export type UnityVectorLike = {
  x?: number;
  y?: number;
  z?: number;
  X?: number;
  Y?: number;
  Z?: number;
};

export type UnityQuaternionLike = {
  x?: number;
  y?: number;
  z?: number;
  w?: number;
  X?: number;
  Y?: number;
  Z?: number;
  W?: number;
};

export type UnityAxisName =
  | "right"
  | "left"
  | "up"
  | "down"
  | "forward"
  | "back";

const UNITY_AXIS_DIRECTIONS: Record<UnityAxisName, THREE.Vector3> = {
  right: new THREE.Vector3(1, 0, 0),
  left: new THREE.Vector3(-1, 0, 0),
  up: new THREE.Vector3(0, 1, 0),
  down: new THREE.Vector3(0, -1, 0),
  forward: new THREE.Vector3(0, 0, 1),
  back: new THREE.Vector3(0, 0, -1),
};

export function readUnityVector3(
  value: UnityVectorLike | undefined | null,
  fallback: THREE.Vector3
): THREE.Vector3 {
  if (!value) {
    return fallback.clone();
  }
  const x = readFiniteNumber(value.x ?? value.X);
  const y = readFiniteNumber(value.y ?? value.Y);
  const z = readFiniteNumber(value.z ?? value.Z);
  return x === null || y === null || z === null
    ? fallback.clone()
    : new THREE.Vector3(x, y, z);
}

export function readUnityQuaternion(
  value: UnityQuaternionLike | undefined | null
): THREE.Quaternion {
  if (!value) {
    return new THREE.Quaternion();
  }
  const x = readFiniteNumber(value.x ?? value.X);
  const y = readFiniteNumber(value.y ?? value.Y);
  const z = readFiniteNumber(value.z ?? value.Z);
  const w = readFiniteNumber(value.w ?? value.W);
  return x === null || y === null || z === null || w === null
    ? new THREE.Quaternion()
    : normalizeUnityLocalQuaternion(new THREE.Quaternion(x, y, z, w));
}

/** Match Transform.localRotation's SIMD normalization, including its two sum orders. */
export function normalizeUnityLocalQuaternion(q: THREE.Quaternion): THREE.Quaternion {
  const f = Math.fround;
  const x = f(q.x), y = f(q.y), z = f(q.z), w = f(q.w);
  const xx = f(x * x), yy = f(y * y), zz = f(z * z), ww = f(w * w);
  const xzLengthSq = f(f(xx + yy) + f(zz + ww));
  const ywLengthSq = f(f(yy + zz) + f(ww + xx));
  const xzLength = f(Math.sqrt(xzLengthSq)), ywLength = f(Math.sqrt(ywLengthSq));
  return q.set(xzLengthSq > f(1e-30) ? f(x / xzLength) : 0,
    ywLengthSq > f(1e-30) ? f(y / ywLength) : 0,
    xzLengthSq > f(1e-30) ? f(z / xzLength) : 0,
    ywLengthSq > f(1e-30) ? f(w / ywLength) : 1);
}

export function convertUnityPositionToThree(value: THREE.Vector3): THREE.Vector3 {
  return new THREE.Vector3(-value.x, value.y, value.z);
}

export function convertUnityDirectionToThree(value: THREE.Vector3): THREE.Vector3 {
  return convertUnityPositionToThree(value);
}

export function convertUnityQuaternionToThree(value: THREE.Quaternion): THREE.Quaternion {
  return new THREE.Quaternion(value.x, -value.y, -value.z, value.w);
}

export function convertUnityAxisToThree(axis: UnityAxisName): THREE.Vector3 {
  return convertUnityDirectionToThree(UNITY_AXIS_DIRECTIONS[axis]);
}

// A node and its ancestors, nearest first: their transform components, cached until the scene graph changes.
export type UnityTransformChain = {
  version: number;
  nodes: THREE.Object3D[];
  // The first chain index that is not mutable in a spring pass (nodes.length when all are), for mutableVersion.
  split: number;
  splitVersion: number;
  positions: THREE.Vector3[];
  quaternions: THREE.Quaternion[];
  scales: THREE.Vector3[];
  // unityInverseScaleFloat32 of each scale component (x, y, z per node) and the component it was formed from.
  inverseScaleInputs: Float64Array;
  inverseScales: Float64Array;
};

const transformChains = new WeakMap<THREE.Object3D, UnityTransformChain>();

export function unityTransformChain(node: THREE.Object3D): UnityTransformChain {
  const version = sceneGraphVersion();
  let chain = transformChains.get(node);
  if (chain && chain.version === version) return chain;
  chain = { version, nodes: [], split: 0, splitVersion: -1, positions: [], quaternions: [], scales: [],
    inverseScaleInputs: new Float64Array(0), inverseScales: new Float64Array(0) };
  for (let current: THREE.Object3D | null = node; current; current = current.parent) {
    chain.nodes.push(current);
    chain.positions.push(current.position);
    chain.quaternions.push(current.quaternion);
    chain.scales.push(current.scale);
  }
  chain.inverseScaleInputs = new Float64Array(chain.scales.length * 3).fill(NaN);
  chain.inverseScales = new Float64Array(chain.scales.length * 3);
  for (let i = 0; i < chain.inverseScales.length; i++) chain.inverseScales[i] = unityInverseScaleFloat32(NaN);
  transformChains.set(node, chain);
  return chain;
}

// Spring passes. Between openUnityTransformPass and closeUnityTransformPass only the nodes registered as mutable
// (spring bones and their subtrees) change. A chain walk then stops at its first ancestor that is not mutable (the
// anchor) and continues with the anchor's world rotation or world matrix, formed once per pass. This is the same
// product in another association order: float32 rounding can differ in the last bits.
const mutableNodes = new WeakSet<THREE.Object3D>();
let mutableVersion = 0;
let openPass = 0;
let passCount = 0;

export function registerUnityMutableNodes(roots: Iterable<THREE.Object3D>) {
  for (const root of roots) root.traverse(node => { mutableNodes.add(node); });
  mutableVersion++;
}

export const unityMutableVersion = () => mutableVersion;
export const isUnityMutableNode = (node: THREE.Object3D) => mutableNodes.has(node);

export function openUnityTransformPass() { openPass = ++passCount; }
export function closeUnityTransformPass() { openPass = 0; }

type Anchor = {
  pass: number;
  rotation: number; // pass of the rotation fields
  qx: number; qy: number; qz: number; qw: number;
  // No scale component of the anchor or its ancestors is negative: the rotation composes without sign flips.
  simple: boolean;
  matrix: number; // pass of m (row-major 3x4: linear part and world position)
  m: Float64Array;
  inverse: number; // pass of inv
  inv: Float64Array;
};
const anchors = new WeakMap<THREE.Object3D, Anchor>();

function splitOf(chain: UnityTransformChain) {
  if (chain.splitVersion !== mutableVersion) {
    let split = 0;
    while (split < chain.nodes.length && mutableNodes.has(chain.nodes[split])) split++;
    chain.split = split;
    chain.splitVersion = mutableVersion;
  }
  return chain.split;
}

function anchorAt(chain: UnityTransformChain, at: number): Anchor {
  const node = chain.nodes[at];
  let anchor = anchors.get(node);
  if (!anchor) {
    anchor = { pass: 0, rotation: 0, qx: 0, qy: 0, qz: 0, qw: 1, simple: true, matrix: 0, m: new Float64Array(12),
      inverse: 0, inv: new Float64Array(12) };
    anchors.set(node, anchor);
  }
  return anchor;
}

// The world rotation of chain.nodes[at] (the full walk from there).
function anchorRotation(chain: UnityTransformChain, at: number): Anchor {
  const anchor = anchorAt(chain, at);
  if (anchor.rotation === openPass) return anchor;
  const f = Math.fround;
  const { quaternions, scales } = chain;
  let tx = 0, ty = 0, tz = 0, tw = 1, simple = true;
  for (let i = at; i < quaternions.length; i++) {
    const q = quaternions[i], scale = scales[i];
    const x = f(q.x), y = f(q.y), z = f(q.z), w = f(q.w);
    const sx = scale.x < 0 ? -1 : 1, sy = scale.y < 0 ? -1 : 1, sz = scale.z < 0 ? -1 : 1;
    if (sx < 0 || sy < 0 || sz < 0) simple = false;
    const a = tx * sy * sz, b = ty * sx * sz, c = tz * sx * sy, d = tw;
    tx = f(f(f(f(y * c) - f(z * b)) + f(w * a)) + f(x * d));
    ty = f(f(f(f(z * a) - f(x * c)) + f(w * b)) + f(y * d));
    tz = f(f(f(f(w * c) - f(y * a)) + f(z * d)) + f(x * b));
    tw = f(f(f(f(w * d) - f(x * a)) - f(z * c)) - f(y * b));
  }
  anchor.qx = tx; anchor.qy = ty; anchor.qz = tz; anchor.qw = tw;
  anchor.simple = simple;
  anchor.rotation = openPass;
  return anchor;
}

// The Unity world matrix of chain.nodes[at]: each column scaled and rotated once per node up the chain (as the
// spring collider matrix), and the node's world position.
function anchorMatrix(chain: UnityTransformChain, at: number): Anchor {
  const anchor = anchorAt(chain, at);
  if (anchor.matrix === openPass) return anchor;
  const f = Math.fround;
  const { positions, quaternions, scales } = chain;
  let xx = 1, xy = 0, xz = 0, yx = 0, yy = 1, yz = 0, zx = 0, zy = 0, zz = 1;
  for (let i = at; i < scales.length; i++) {
    const scale = scales[i], quaternion = quaternions[i];
    const sx = f(scale.x), sy = f(scale.y), sz = f(scale.z);
    const qx = f(quaternion.x), qy = f(quaternion.y), qz = f(quaternion.z), qw = f(quaternion.w);
    const x2 = f(qx * 2), y2 = f(qy * 2), z2 = f(qz * 2);
    const qxx = f(qx * x2), qyy = f(qy * y2), qzz = f(qz * z2);
    const qxy = f(qx * y2), qxz = f(qx * z2), qyz = f(qy * z2);
    const qwx = f(qw * x2), qwy = f(qw * y2), qwz = f(qw * z2);
    const m00 = f(1 - f(qyy + qzz)), m01 = f(qxy - qwz), m02 = f(qxz + qwy);
    const m10 = f(qxy + qwz), m11 = f(1 - f(qxx + qzz)), m12 = f(qyz - qwx);
    const m20 = f(qxz - qwy), m21 = f(qyz + qwx), m22 = f(1 - f(qxx + qyy));
    let vx = f(xx * sx), vy = f(xy * sy), vz = f(xz * sz);
    xx = f(f(f(m00 * vx) + f(m01 * vy)) + f(m02 * vz));
    xy = f(f(f(m10 * vx) + f(m11 * vy)) + f(m12 * vz));
    xz = f(f(f(m20 * vx) + f(m21 * vy)) + f(m22 * vz));
    vx = f(yx * sx); vy = f(yy * sy); vz = f(yz * sz);
    yx = f(f(f(m00 * vx) + f(m01 * vy)) + f(m02 * vz));
    yy = f(f(f(m10 * vx) + f(m11 * vy)) + f(m12 * vz));
    yz = f(f(f(m20 * vx) + f(m21 * vy)) + f(m22 * vz));
    vx = f(zx * sx); vy = f(zy * sy); vz = f(zz * sz);
    zx = f(f(f(m00 * vx) + f(m01 * vy)) + f(m02 * vz));
    zy = f(f(f(m10 * vx) + f(m11 * vy)) + f(m12 * vz));
    zz = f(f(f(m20 * vx) + f(m21 * vy)) + f(m22 * vz));
  }
  const p = walkPosition(positions, quaternions, scales, at, positions.length);
  const m = anchor.m;
  m[0] = xx; m[1] = yx; m[2] = zx; m[3] = p[0];
  m[4] = xy; m[5] = yy; m[6] = zy; m[7] = p[1];
  m[8] = xz; m[9] = yz; m[10] = zz; m[11] = p[2];
  anchor.matrix = openPass;
  return anchor;
}

const walked = [0, 0, 0];

// getUnityWorldPosition's walk over chain indices [from, to): the local position of `from` carried up through the
// ancestors before `to`.
function walkPosition(positions: THREE.Vector3[], quaternions: THREE.Quaternion[], scales: THREE.Vector3[],
  from: number, to: number) {
  const f = Math.fround;
  let px = f(positions[from].x), py = f(positions[from].y), pz = f(positions[from].z);
  for (let i = from + 1; i < to; i++) {
    const scale = scales[i], rotation = quaternions[i], position = positions[i];
    const x = f(px * f(scale.x)), y = f(py * f(scale.y)), z = f(pz * f(scale.z));
    const a = f(rotation.x), b = f(rotation.y), c = f(rotation.z), d = f(rotation.w);
    const xx = f(f(-2 * b * b) - f(2 * c * c));
    const xy = f(f(-2 * c * d) - f(-2 * a * b));
    const xz = f(f(2 * a * c) - f(-2 * b * d));
    const yx = f(f(2 * b * a) - f(-2 * c * d));
    const yy = f(f(-2 * c * c) - f(2 * a * a));
    const yz = f(f(-2 * a * d) - f(-2 * b * c));
    const zx = f(f(-2 * b * d) - f(-2 * c * a));
    const zy = f(f(2 * c * b) - f(-2 * a * d));
    const zz = f(f(-2 * a * a) - f(2 * b * b));
    const rx = f(f(f(xx * x) + x) + f(f(xy * y) + f(xz * z)));
    const ry = f(f(f(yx * x) + y) + f(f(yy * y) + f(yz * z)));
    const rz = f(f(f(zx * x) + z) + f(f(zy * y) + f(zz * z)));
    px = f(rx + f(position.x)); py = f(ry + f(position.y)); pz = f(rz + f(position.z));
  }
  walked[0] = px; walked[1] = py; walked[2] = pz;
  return walked;
}

// In a spring pass, a node that is not mutable: its Unity world matrix (row-major 3x4) for the pass, else null.
export function passUnityWorldMatrix(node: THREE.Object3D): Float64Array | null {
  if (!openPass) return null;
  const chain = unityTransformChain(node);
  return splitOf(chain) === 0 ? anchorMatrix(chain, 0).m : null;
}

/** Native rotation composition includes ancestor scale signs, without matrix decomposition. */
export function getUnityWorldQuaternion(
  node: THREE.Object3D | null,
  target: THREE.Quaternion
): THREE.Quaternion {
  const f = Math.fround;
  if (!node) return target.identity();
  const chain = unityTransformChain(node);
  const { quaternions, scales } = chain;
  if (openPass) {
    const split = splitOf(chain);
    if (split < quaternions.length) {
      const anchor = anchorRotation(chain, split);
      if (anchor.simple) {
        let tx = 0, ty = 0, tz = 0, tw = 1;
        for (let i = 0; i < split; i++) {
          const q = quaternions[i], scale = scales[i];
          const x = f(q.x), y = f(q.y), z = f(q.z), w = f(q.w);
          const sx = scale.x < 0 ? -1 : 1, sy = scale.y < 0 ? -1 : 1, sz = scale.z < 0 ? -1 : 1;
          const a = tx * sy * sz, b = ty * sx * sz, c = tz * sx * sy, d = tw;
          tx = f(f(f(f(y * c) - f(z * b)) + f(w * a)) + f(x * d));
          ty = f(f(f(f(z * a) - f(x * c)) + f(w * b)) + f(y * d));
          tz = f(f(f(f(w * c) - f(y * a)) + f(z * d)) + f(x * b));
          tw = f(f(f(f(w * d) - f(x * a)) - f(z * c)) - f(y * b));
        }
        const x = anchor.qx, y = anchor.qy, z = anchor.qz, w = anchor.qw;
        return target.set(
          f(f(f(f(y * tz) - f(z * ty)) + f(w * tx)) + f(x * tw)),
          f(f(f(f(z * tx) - f(x * tz)) + f(w * ty)) + f(y * tw)),
          f(f(f(f(w * tz) - f(y * tx)) + f(z * tw)) + f(x * ty)),
          f(f(f(f(w * tw) - f(x * tx)) - f(z * tz)) - f(y * ty)));
      }
    }
  }
  let tx = 0, ty = 0, tz = 0, tw = 1;
  for (let i = 0; i < quaternions.length; i++) {
    const q = quaternions[i], scale = scales[i];
    const x = f(q.x), y = f(q.y);
    const z = f(q.z), w = f(q.w);
    const sx = scale.x < 0 ? -1 : 1, sy = scale.y < 0 ? -1 : 1;
    const sz = scale.z < 0 ? -1 : 1;
    const a = tx * sy * sz, b = ty * sx * sz, c = tz * sx * sy, d = tw;
    tx = f(f(f(f(y * c) - f(z * b)) + f(w * a)) + f(x * d));
    ty = f(f(f(f(z * a) - f(x * c)) + f(w * b)) + f(y * d));
    tz = f(f(f(f(w * c) - f(y * a)) + f(z * d)) + f(x * b));
    tw = f(f(f(f(w * d) - f(x * a)) - f(z * c)) - f(y * b));
  }
  return target.set(tx, ty, tz, tw);
}

const unityDirectionRotation = new THREE.Quaternion();

/** Unity Transform.position evaluates the local TRS chain in float32. */
export function getUnityWorldPosition(node: THREE.Object3D, target: THREE.Vector3): THREE.Vector3 {
  const f = Math.fround;
  const chain = unityTransformChain(node);
  const { positions, quaternions, scales } = chain;
  if (openPass) {
    const split = splitOf(chain);
    if (split < positions.length) {
      const m = anchorMatrix(chain, split).m;
      if (split === 0) return target.set(m[3], m[7], m[11]);
      const p = walkPosition(positions, quaternions, scales, 0, split);
      const x = p[0], y = p[1], z = p[2];
      return target.set(
        f(f(f(f(m[0] * x) + f(m[1] * y)) + f(m[2] * z)) + m[3]),
        f(f(f(f(m[4] * x) + f(m[5] * y)) + f(m[6] * z)) + m[7]),
        f(f(f(f(m[8] * x) + f(m[9] * y)) + f(m[10] * z)) + m[11]));
    }
  }
  let px = f(positions[0].x), py = f(positions[0].y), pz = f(positions[0].z);
  for (let i = 1; i < positions.length; i++) {
    const scale = scales[i], rotation = quaternions[i], position = positions[i];
    const x = f(px * f(scale.x)), y = f(py * f(scale.y)), z = f(pz * f(scale.z));
    // rotateUnityPositionFloat32(target, rotation)
    const a = f(rotation.x), b = f(rotation.y), c = f(rotation.z), d = f(rotation.w);
    const xx = f(f(-2 * b * b) - f(2 * c * c));
    const xy = f(f(-2 * c * d) - f(-2 * a * b));
    const xz = f(f(2 * a * c) - f(-2 * b * d));
    const yx = f(f(2 * b * a) - f(-2 * c * d));
    const yy = f(f(-2 * c * c) - f(2 * a * a));
    const yz = f(f(-2 * a * d) - f(-2 * b * c));
    const zx = f(f(-2 * b * d) - f(-2 * c * a));
    const zy = f(f(2 * c * b) - f(-2 * a * d));
    const zz = f(f(-2 * a * a) - f(2 * b * b));
    const rx = f(f(f(xx * x) + x) + f(f(xy * y) + f(xz * z)));
    const ry = f(f(f(yx * x) + y) + f(f(yy * y) + f(yz * z)));
    const rz = f(f(f(zx * x) + z) + f(f(zy * y) + f(zz * z)));
    px = f(rx + f(position.x)); py = f(ry + f(position.y)); pz = f(rz + f(position.z));
  }
  return target.set(px, py, pz);
}

export function inverseUnityTransformPoint(node: THREE.Object3D, point: THREE.Vector3): THREE.Vector3 {
  const chain = unityTransformChain(node);
  const { positions, quaternions, scales, inverseScaleInputs, inverseScales } = chain;
  const f = Math.fround;
  if (openPass && splitOf(chain) === 0) {
    // A fixed node in a spring pass: the inverse of its world matrix, formed once per pass.
    const anchor = anchorMatrix(chain, 0);
    const inv = anchor.inv;
    if (anchor.inverse !== openPass) {
      const m = anchor.m;
      const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], g = m[6], h = m[8], k = m[9], l = m[10];
      const c00 = e * l - g * k, c01 = c * k - b * l, c02 = b * g - c * e;
      const c10 = g * h - d * l, c11 = a * l - c * h, c12 = c * d - a * g;
      const c20 = d * k - e * h, c21 = b * h - a * k, c22 = a * e - b * d;
      const det = a * c00 + b * c10 + c * c20, s = det === 0 ? 0 : 1 / det;
      inv[0] = c00 * s; inv[1] = c01 * s; inv[2] = c02 * s;
      inv[4] = c10 * s; inv[5] = c11 * s; inv[6] = c12 * s;
      inv[8] = c20 * s; inv[9] = c21 * s; inv[10] = c22 * s;
      inv[3] = -(inv[0] * m[3] + inv[1] * m[7] + inv[2] * m[11]);
      inv[7] = -(inv[4] * m[3] + inv[5] * m[7] + inv[6] * m[11]);
      inv[11] = -(inv[8] * m[3] + inv[9] * m[7] + inv[10] * m[11]);
      anchor.inverse = openPass;
    }
    const x = f(point.x), y = f(point.y), z = f(point.z);
    return point.set(f(inv[0] * x + inv[1] * y + inv[2] * z + inv[3]), f(inv[4] * x + inv[5] * y + inv[6] * z + inv[7]),
      f(inv[8] * x + inv[9] * y + inv[10] * z + inv[11]));
  }
  point.set(f(point.x), f(point.y), f(point.z));
  for (let i = positions.length - 1; i >= 0; i--) {
    const position = positions[i], scale = scales[i], k = i * 3;
    point.set(f(point.x - f(position.x)), f(point.y - f(position.y)), f(point.z - f(position.z)));
    rotateUnityPositionFloat32(point, quaternions[i], true);
    // unityInverseScaleFloat32 of each component, formed again only when the component changes.
    if (!Object.is(inverseScaleInputs[k], scale.x)) inverseScales[k] = unityInverseScaleFloat32(inverseScaleInputs[k] = scale.x);
    if (!Object.is(inverseScaleInputs[k + 1], scale.y)) inverseScales[k + 1] = unityInverseScaleFloat32(inverseScaleInputs[k + 1] = scale.y);
    if (!Object.is(inverseScaleInputs[k + 2], scale.z)) inverseScales[k + 2] = unityInverseScaleFloat32(inverseScaleInputs[k + 2] = scale.z);
    point.set(f(point.x * inverseScales[k]), f(point.y * inverseScales[k + 1]), f(point.z * inverseScales[k + 2]));
  }
  return point;
}

function unityInverseScaleFloat32(value: number): number {
  const f = Math.fround, scale = f(value), absolute = Math.abs(scale);
  if (absolute < f(1e-9)) return 0;
  if (!Number.isFinite(scale)) return 1 / scale;
  // Unity's SSE inverse transform uses RCPPS plus two Newton steps. Recreate
  // its 11-bit input bins and 12-bit fractional reciprocal estimate without a
  // CPU-specific dependency/table; direct division loses the reciprocal rounding.
  const exponent = 2 ** Math.floor(Math.log2(absolute));
  const bin = Math.floor((absolute / exponent - 1) * 2048);
  const seed = f(Math.sign(scale) * Math.round(8192 / (1 + (bin + 0.5) / 2048)) / 8192 / exponent);
  let inverse = f(seed * f(2.000000476837158 - f(seed * scale)));
  inverse = f(inverse * f(2 - f(inverse * scale)));
  return Number.isNaN(inverse) ? seed : inverse;
}

function rotateUnityPositionFloat32(target: THREE.Vector3, rotation: THREE.Quaternion, inverse = false): void {
  const f = Math.fround;
  const x = target.x, y = target.y, z = target.z;
  const sign = inverse ? -1 : 1;
  const a = sign * f(rotation.x), b = sign * f(rotation.y), c = sign * f(rotation.z), d = f(rotation.w);
  // Native GetPosition factors the diagonal as v + rotationDelta(v).
  // Forming a rounded (1 + diagonalDelta) matrix first changes the result.
  const xx = f(f(-2 * b * b) - f(2 * c * c));
  const xy = f(f(-2 * c * d) - f(-2 * a * b));
  const xz = f(f(2 * a * c) - f(-2 * b * d));
  const yx = f(f(2 * b * a) - f(-2 * c * d));
  const yy = f(f(-2 * c * c) - f(2 * a * a));
  const yz = f(f(-2 * a * d) - f(-2 * b * c));
  const zx = f(f(-2 * b * d) - f(-2 * c * a));
  const zy = f(f(2 * c * b) - f(-2 * a * d));
  const zz = f(f(-2 * a * a) - f(2 * b * b));
  target.set(
    f(f(f(xx * x) + x) + f(f(xy * y) + f(xz * z))),
    f(f(f(yx * x) + y) + f(f(yy * y) + f(yz * z))),
    f(f(f(zx * x) + z) + f(f(zy * y) + f(zz * z)))
  );
}

/** Already-imported direction follows Unity world orientation without scale magnitudes. */
export function transformUnityDirectionToWorld(
  node: THREE.Object3D,
  direction: THREE.Vector3
): THREE.Vector3 {
  return direction.copy(rotateUnityVectorFloat32(direction, getUnityWorldQuaternion(node, unityDirectionRotation)));
}

// Unity's managed Quaternion * Vector3 stores these products in float locals
// before evaluating each output component. The optimized Three.js formula has
// different rounding near FromToRotation's discontinuous identity boundary.
export function rotateUnityVectorFloat32(v: THREE.Vector3, q: THREE.Quaternion): THREE.Vector3 {
  const f = Math.fround;
  const x = f(q.x * 2), y = f(q.y * 2), z = f(q.z * 2);
  const xx = f(q.x * x), yy = f(q.y * y), zz = f(q.z * z);
  const xy = f(q.x * y), xz = f(q.x * z), yz = f(q.y * z);
  const wx = f(q.w * x), wy = f(q.w * y), wz = f(q.w * z);
  return new THREE.Vector3(
    f((1 - (yy + zz)) * v.x + (xy - wz) * v.y + (xz + wy) * v.z),
    f((xy + wz) * v.x + (1 - (xx + zz)) * v.y + (yz - wx) * v.z),
    f((xz - wy) * v.x + (yz + wx) * v.y + (1 - (xx + yy)) * v.z)
  );
}


export function lerpUnityQuaternionFloat32(
  from: THREE.Quaternion,
  to: THREE.Quaternion,
  t: number
): THREE.Quaternion {
  const f = Math.fround;
  const amount = f(THREE.MathUtils.clamp(t, 0, 1));
  const fromX = f(from.x), fromY = f(from.y), fromZ = f(from.z), fromW = f(from.w);
  let toX = f(to.x);
  let toY = f(to.y);
  let toZ = f(to.z);
  let toW = f(to.w);
  const dot = f(f(f(f(fromX * toX) + f(fromY * toY)) + f(fromZ * toZ)) + f(fromW * toW));
  if (dot < 0) {
    toX = -toX;
    toY = -toY;
    toZ = -toZ;
    toW = -toW;
  }
  // Even t=1 evaluates the subtraction and addition in native Quaternion.Lerp;
  // returning/normalizing `to` directly loses the cancellation rounding.
  const x = f(fromX + f(f(toX - fromX) * amount));
  const y = f(fromY + f(f(toY - fromY) * amount));
  const z = f(fromZ + f(f(toZ - fromZ) * amount));
  const w = f(fromW + f(f(toW - fromW) * amount));
  const length = f(Math.sqrt(f(f(f(f(x * x) + f(y * y)) + f(z * z)) + f(w * w))));
  return length > 0
    ? new THREE.Quaternion(f(x / length), f(y / length), f(z / length), f(w / length))
    : new THREE.Quaternion();
}


function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
