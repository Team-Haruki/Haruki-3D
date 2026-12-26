import * as THREE from "three";
import { kernel,kindOfNode,limits,memory,slot } from "../gl/nodeStore.js";
import { firstBone,syncWorld } from "../gl/sceneOrder.js";
import { sceneGraphVersion } from "../gl/sceneGraphVersion.js";
import { doubles,floats,hold,ints,letGo,viewVector,type Held } from "../kernelMemory";

// The per-draw values of the official programs in the memory of src/engine/wasm/draw.c: per renderer (a mesh with its
// bones) the matrices in Unity space, per render call the camera's values, and per draw the list of copies from both
// into the program's packed uniforms.

export { floats };

const SPACE = 440, MATRICES = 120, MISC = SPACE, INFLUENCES = SPACE + 16;
if (kernel.draw_space_bytes() !== SPACE) throw new Error("draw.c: Space");

// Where a built-in or engine uniform comes from: the renderer (true) or the camera, the byte offset, the count.
type Place = readonly [ofObject: boolean, at: number, count: number];

export const PLACES: Readonly<Record<string, Place>> = {
  hlslcc_mtx4x4unity_ObjectToWorld: [true, MATRICES, 16],
  hlslcc_mtx4x4unity_WorldToObject: [true, MATRICES + 64, 16],
  harukiUnityObjectFromMesh: [true, MATRICES + 128, 16],
  bindMatrix: [true, MATRICES + 192, 16],
  bindMatrixInverse: [true, MATRICES + 256, 16],
  harukiHasVertexColor: [true, MISC, 1],
  morphTargetBaseInfluence: [true, MISC + 4, 1],
  harukiFirstBone: [true, MISC + 8, 1],
  harukiMorphInfluences: [true, INFLUENCES, Infinity],
  hlslcc_mtx4x4unity_MatrixV: [false, 0, 16],
  hlslcc_mtx4x4unity_MatrixVP: [false, 64, 16],
  hlslcc_mtx4x4glstate_matrix_projection: [false, 128, 16],
  _WorldSpaceCameraPos: [false, 192, 3],
  _ProjectionParams: [false, 208, 4],
  _ScreenParams: [false, 224, 4],
  _ZBufferParams: [false, 240, 4],
  unity_OrthoParams: [false, 272, 4],
  _GlobalMipBias: [false, 288, 2],
  harukiReverse: [false, 296, 2],
};
const DEPTH_COPY = 16;

// A renderer's values, refreshed at its first draw in a render call.
export class ObjectSpace {
  readonly held: Held;
  private frame = -1;
  private renderer: THREE.WebGLRenderer | null = null;
  // Nodes whose matrices are not kept in the node memory.
  private readonly loose: THREE.Object3D[];
  private readonly influences: number;

  constructor(private readonly mesh: THREE.Mesh, rootBone: THREE.Object3D | null) {
    this.influences = mesh.geometry.morphAttributes.position?.length ?? 0;
    this.held = hold(this, INFLUENCES + 16 * Math.ceil(this.influences / 4));
    const { at } = this.held;
    doubles.fill(-1, at >> 3, (at >> 3) + 3);
    ints[(at + 96) >> 2] = slot(mesh);
    ints[(at + 100) >> 2] = rootBone ? slot(rootBone) : 0;
    this.loose = [mesh, ...rootBone ? [rootBone] : []].filter(node => kindOfNode(node) === 0);
  }

  get at() { return this.held.at; }
  get mirrored() { return ints[(this.held.at + 112) >> 2] !== 0; }

  // The center its draws are sorted by: of the mesh's bounds, or a point in the root bone's space; else setCenter's.
  centerBox({ min, max }: THREE.Box3) { this.center(1, [min.x, min.y, min.z, max.x, max.y, max.z]); }
  centerPoint(x: number, y: number, z: number) { this.center(2, [x, y, z]); }

  private center(kind: number, numbers: number[]) {
    doubles.set(numbers, (this.at + 24) >> 3);
    doubles[(this.at + 16) >> 3] = -1;
    ints[(this.at + 116) >> 2] = kind;
  }

  setCenter({ x, y, z }: THREE.Vector3) {
    const at = (this.at + 72) >> 3;
    doubles[at] = x;
    doubles[at + 1] = y;
    doubles[at + 2] = z;
  }

  getCenter(into: THREE.Vector3) { return into.fromArray(doubles, (this.at + 72) >> 3); }

  syncNodes() { for (const node of this.loose) syncWorld(node); }

  // `object`: a mesh that draws, with the bind matrices.
  refresh(renderer: THREE.WebGLRenderer, object: THREE.Mesh) {
    const frame = renderer.info.render.frame;
    if (this.frame === frame && this.renderer === renderer) return;
    this.frame = frame;
    this.renderer = renderer;
    const { at } = this.held, { geometry } = this.mesh;
    this.syncNodes();
    const skinned = object as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      floats[(at + MISC + 8) >> 2] = firstBone(skinned.skeleton);
      ints[(at + 104) >> 2] = this.address(skinned.bindMatrix);
      ints[(at + 108) >> 2] = this.address(skinned.bindMatrixInverse);
    } else {
      const { harukiRecords: records } = geometry as { harukiRecords?: { first: number } };
      if (records) floats[(at + MISC + 8) >> 2] = records.first;
    }
    kernel.draw_space(at);
    floats[(at + MISC) >> 2] = geometry.attributes.color ? 1 : 0;
    if (this.influences) {
      const weights = this.mesh.morphTargetInfluences!, from = (at + INFLUENCES) >> 2;
      for (let i = 0; i < this.influences; i++) floats[from + i] = weights[i];
      let sum = 0;
      if (!geometry.morphTargetsRelative) for (let i = 0; i < weights.length; i++) sum += weights[i];
      floats[(at + MISC + 4) >> 2] = 1 - sum;
    }
  }

  // The slots of the nodes from the root to the mesh.
  chain() {
    const slots: number[] = [];
    for (let node: THREE.Object3D | null = this.mesh; node; node = node.parent) slots.push(slot(node));
    return slots.reverse();
  }

  // Where the kernel reads a bind matrix; it does when a world matrix changed, and they change with those alone.
  private address(matrix: THREE.Matrix4) {
    if ((matrix.elements as unknown as Float64Array).buffer !== memory.buffer) {
      const held = hold(matrix, 128), elements = new Float64Array(memory.buffer, held.at, 16);
      elements.set(matrix.elements);
      matrix.elements = elements as unknown as THREE.Matrix4Tuple;
    }
    return (matrix.elements as unknown as Float64Array).byteOffset;
  }
}

const BOX = 56;

// The room that a renderer's vertices take up. A render call leaves a draw out (limitDraw) when all of it is beyond one side of
// the picture. A box without numbers is nowhere outside.
export class DrawBounds {
  // draw.c Bound
  readonly at = hold(this, 40).at;
  private boxes: Held = { at: 0, bytes: 0 };
  private image: DrawBounds | null = null;
  // Whose boxes a mirror image reads.
  of: DrawBounds | null = null;

  // A box in the space of each node. margin: metres around them.
  private constructor(boxes: readonly (readonly [THREE.Object3D, THREE.Box3])[], margin: number) {
    if (boxes.length) this.boxes = hold(this, BOX * boxes.length);
    ints[this.at >> 2] = this.boxes.at;
    ints[(this.at >> 2) + 1] = this.boxes.at + this.boxes.bytes;
    const d = this.at >> 3;
    doubles[d + 1] = margin;
    doubles[d + 2] = 1;
    boxes.forEach(([node, box], i) => {
      ints[(this.boxes.at + BOX * i + 48) >> 2] = slot(node);
      this.setBox(box, i);
    });
    doubles[d + 3] = -1;
  }

  // `box` changes from frame to frame, in the world. Its corners move to the kernel's memory.
  static live(box: THREE.Box3) {
    const bounds = new DrawBounds([], 0), { at } = hold(bounds, 48);
    box.min = viewVector(bounds, at, box.min);
    box.max = viewVector(bounds, at + 24, box.max);
    ints[(bounds.at >> 2) + 8] = at;
    return bounds;
  }

  // Null: a mesh whose vertices are not known to stay in a box.
  static of(mesh: THREE.Mesh): DrawBounds | null {
    const { geometry } = mesh;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) return DrawBounds.ofBones(mesh as THREE.SkinnedMesh);
    if (geometry.morphAttributes.position) return null;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    return new DrawBounds([[mesh, geometry.boundingBox!]], 0);
  }

  private static ofBones(mesh: THREE.SkinnedMesh) {
    const { geometry, skeleton, bindMatrix } = mesh, { position, skinIndex, skinWeight } = geometry.attributes;
    if (mesh.bindMode !== "attached" || skeleton.bones.some(bone => !bone || kindOfNode(bone) === 0)) return null;
    const boxes = new Map<number, THREE.Box3>(), at = new THREE.Vector3(), point = new THREE.Vector3();
    const toBones = skeleton.boneInverses.map(inverse => new THREE.Matrix4().multiplyMatrices(inverse, bindMatrix));
    for (let v = 0; v < position.count; v++) {
      at.fromBufferAttribute(position, v);
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const weight = skinWeight.getComponent(v, k), bone = skinIndex.getComponent(v, k);
        if (weight === 0) continue;
        if (weight < 0 || !toBones[bone]) return null;
        sum += weight;
        let box = boxes.get(bone);
        if (!box) boxes.set(bone, box = new THREE.Box3());
        box.expandByPoint(point.copy(at).applyMatrix4(toBones[bone]));
      }
      if (Math.abs(sum - 1) > 1e-3) return null;
    }
    const reach = morphReach(geometry);
    if (!boxes.size || reach === null) return null;
    return new DrawBounds([...boxes].map(([bone, box]) => [skeleton.bones[bone], box] as const), SKINNED_MARGIN + reach);
  }

  // The bounds of its mirror image at the ground.
  get mirrored(): DrawBounds {
    if (!this.image) {
      const image = this.image = new DrawBounds([], 0);
      doubles.copyWithin(image.at >> 3, this.at >> 3, (this.at >> 3) + 5);
      doubles[(image.at >> 3) + 2] = -1;
      doubles[(image.at >> 3) + 3] = -1;
      image.of = this;
    }
    return this.image;
  }

  setBox({ min, max }: THREE.Box3, index = 0) {
    const o = (this.boxes.at + BOX * index) >> 3;
    doubles[o] = (min.x + max.x) / 2; doubles[o + 1] = (min.y + max.y) / 2; doubles[o + 2] = (min.z + max.z) / 2;
    doubles[o + 3] = (max.x - min.x) / 2; doubles[o + 4] = (max.y - min.y) / 2; doubles[o + 5] = (max.z - min.z) / 2;
    doubles[(this.at >> 3) + 3] = -1;
    if (this.image) doubles[(this.image.at >> 3) + 3] = -1;
  }
}

// When the render calls leave a mesh out: where its bounds are not in the picture, always ("empty": a source, which only
// animates), or never.
export function limitDraw(mesh: THREE.Mesh, bounds: DrawBounds | "empty" | null) {
  limits[slot(mesh)] = bounds === "empty" ? 1 : bounds ? bounds.at : 0;
  // It keeps their memory.
  (mesh as { harukiBounds?: unknown }).harukiBounds = bounds;
}

// Metres around skinned vertices: their outline is drawn a little outside.
const SKINNED_MARGIN = 0.3;
const reaches = new WeakMap<THREE.BufferGeometry, number | null>();

// How far the blend shapes can move a vertex together.
function morphReach(geometry: THREE.BufferGeometry) {
  let reach = reaches.get(geometry);
  if (reach !== undefined) return reach;
  const { position } = geometry.morphAttributes;
  if (!position) reach = 0;
  else if (!geometry.morphTargetsRelative) reach = null;
  else {
    const sums = new Float64Array(geometry.attributes.position.count);
    for (const target of position) for (let v = 0; v < sums.length; v++) sums[v] += Math.hypot(target.getX(v), target.getY(v), target.getZ(v));
    reach = 1.5 * sums.reduce((most, sum) => Math.max(most, sum), 0);
  }
  reaches.set(geometry, reach);
  return reach;
}

const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);

// The camera's values, for the render call, camera and viewport that last computed them.
export class ViewSpace {
  readonly at = hold(this, 304).at;
  private readonly values = floats.subarray(this.at >> 2, (this.at >> 2) + 76);
  private renderer: THREE.WebGLRenderer | null = null;
  private camera: THREE.Camera | null = null;
  private frame = -1;
  private target: THREE.WebGLRenderTarget | null = null;
  private reversed = false;
  private readonly viewport = new THREE.Vector4();
  private readonly current = new THREE.Vector4();
  private readonly view = new THREE.Matrix4();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();

  // `target`: what is drawn to. A camera draws to a target with one viewport per render call.
  refresh(renderer: THREE.WebGLRenderer, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null) {
    const frame = renderer.info.render.frame, { viewport, current } = this;
    if (this.frame === frame && this.camera === camera && this.renderer === renderer && this.target === target) return viewport;
    this.target = target;
    renderer.getCurrentViewport(current);
    const perspective = camera as THREE.PerspectiveCamera;
    const reversed = renderer.state.buffers.depth.getReversed() && perspective.isPerspectiveCamera === true;
    if (this.frame === frame && this.camera === camera && this.renderer === renderer && this.reversed === reversed &&
      viewport.equals(current)) return viewport;
    this.reversed = reversed;
    this.frame = frame;
    this.camera = camera;
    this.renderer = renderer;
    viewport.copy(current);
    const { values, view, viewProjection, eye } = this;
    view.multiplyMatrices(camera.matrixWorldInverse, MIRROR);
    viewProjection.multiplyMatrices(camera.projectionMatrix, view);
    camera.getWorldPosition(eye);
    const near = perspective.near ?? 0.1, far = perspective.far ?? 1000;
    const width = viewport.z, height = viewport.w;
    values.set(view.elements, 0);
    values.set(viewProjection.elements, 16);
    values.set(camera.projectionMatrix.elements, 32);
    values.set([-eye.x, eye.y, eye.z, 0,
      // GL convention, render target not flipped: x = 1.
      1, near, far, 1 / far,
      width, height, 1 + 1 / width, 1 + 1 / height,
      // Non-reversed-Z (GLES): x = 1 - far/near, y = far/near, z = x/far, w = y/far.
      1 - far / near, far / near, (1 - far / near) / far, 1 / near,
      // For programs that read the scene depth copy, which holds the raster depth.
      1 - far / near, far / near, reversed ? 1 / near - 1 / far : (1 - far / near) / far, reversed ? 1 / far : 1 / near,
      0, 0, 0, (camera as THREE.OrthographicCamera).isOrthographicCamera ? 1 : 0,
      // URP: (mip bias, 2^mip bias), bias 0 for this camera.
      0, 1,
      // Only the raster depth uses the reversed projection (OfficialCharacterRenderer.buildPassMaterial).
      reversed ? near : 0, far], 48);
    return viewport;
  }
}

// The copies of one draw. `owner` keeps the memory.
export class DrawFeed {
  private readonly held: Held;
  private readonly end: number;

  // `uniforms` hold views of the packed array under their names.
  constructor(uniforms: Record<string, THREE.IUniform>, space: ObjectSpace, view: ViewSpace) {
    const copies: number[] = [];
    for (const name in uniforms) {
      const place = PLACES[name], value = uniforms[name].value as Float32Array;
      if (!place || value.buffer !== memory.buffer) continue;
      const [ofObject, at, count] = place;
      const from = (ofObject ? space.at : view.at) + at +
        (name === "_ZBufferParams" && uniforms._CameraDepthTexture !== undefined ? DEPTH_COPY : 0);
      const n = Math.min(count, value.length);
      const last = copies.length - 3;
      // Neighbours on both sides go in one copy.
      if (last >= 0 && copies[last] + 4 * copies[last + 2] === from && copies[last + 1] + 4 * copies[last + 2] === value.byteOffset) {
        copies[last + 2] += n;
      } else copies.push(from, value.byteOffset, n);
    }
    this.held = hold(this, 4 * copies.length);
    ints.set(copies, this.held.at >> 2);
    this.end = this.held.at + 4 * copies.length;
  }

  run() { kernel.draw_feed(this.held.at, this.end); }
}

const KEY = 24;

// The sort keys of a list of draws, and which of them are visible.
export class SortKeys {
  private readonly held: Held;
  private readonly inverse = hold(this, 128).at;
  private chains: Held = { at: 0, bytes: 0 };
  private graph = -1;

  constructor(private readonly draws: readonly { space: ObjectSpace; fudge: number }[]) {
    this.held = hold(this, KEY * draws.length);
    draws.forEach(({ space, fudge }, index) => {
      const at = this.held.at + KEY * index;
      ints[at >> 2] = space.at;
      doubles[(at + 8) >> 3] = fudge;
    });
  }

  get count() { return this.draws.length; }

  private followGraph() {
    if (this.graph === sceneGraphVersion()) return;
    this.graph = sceneGraphVersion();
    const from = new Map<ObjectSpace, number>(), slots: number[] = [];
    for (const { space } of this.draws) if (!from.has(space)) {
      from.set(space, slots.length);
      slots.push(...space.chain(), 0);
    }
    if (4 * slots.length > this.chains.bytes) {
      letGo(this.chains);
      this.chains = hold(this, 4 * slots.length);
    }
    ints.set(slots, this.chains.at >> 2);
    this.draws.forEach(({ space }, index) => { ints[(this.held.at + KEY * index + 4) >> 2] = this.chains.at + 4 * from.get(space)!; });
  }

  compute(camera: THREE.Camera, { x, y, z }: THREE.Vector3) {
    this.followGraph();
    const flat = "isOrthographicCamera" in camera;
    if (flat) doubles.set(camera.matrixWorldInverse.elements, this.inverse >> 3);
    kernel.draw_keys(this.held.at, this.held.at + KEY * this.count, x, y, z, flat ? this.inverse : 0);
  }

  // Where floats holds the first key and, behind it, ints whether the draw is visible; the next ones follow at STRIDE.
  get first() { return (this.held.at + 16) >> 2; }
  static readonly STRIDE = KEY >> 2;
}
