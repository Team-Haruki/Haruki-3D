// CP.PlayableAnimator (7.0.0 TypeDefIndex 21416, nested PlayableBlender 21415) and the part of Unity's Playables /
// Animator runtime it drives, for built generic clips (src/unity/unityAnimationClip.ts) bound to a Three.js
// hierarchy in viewer space (X mirrored, see unityConstraintRuntime.ts).
//
// Unity runtime behaviour this file reproduces (native code, not in the IL2CPP dump; each point is the documented /
// observable Playables semantics):
// - The graph (DirectorUpdateMode.GameTime) advances every playing AnimationClipPlayable reachable from an output by
//   deltaTime * speed, then evaluates; a playable whose time was set (SetTime) since the last evaluation is sampled at
//   that time without the advance. So a motion started or switched in the Update phase (PlayMotionCore, the
//   OnFinishMotion -> loop change, the blender's loop wrap) shows its start time on that frame. Measured on Unity's
//   own Animator (Tests/PlayMode/CostumeShopMotionReference, 900 frames of the CostumeShop motion): with this rule
//   every animated property matches to float32 noise; advancing first left the whole motion one frame ahead, and
//   one more frame at every clip change. AnimationClipPlayable samples at its local time, wrapped for looping clips
//   (AnimationClip.isLooping = m_LoopTime) and clamped to [0, length] otherwise.
// - AnimationMixerPlayable(normalizeWeights = true): inputs with weight > 0 blend with their weights divided by the
//   sum; a property one of those inputs does not animate takes the Animator's default value for that input's share.
// - AnimationLayerMixerPlayable (override layers, no masks): a layer replaces, by its weight, the properties its
//   weighted inputs animate; other properties keep the lower layers' result.
// - Quaternions blend as a weighted sum aligned to the same hemisphere, then normalized.
// - The Animator binds every property animated by a clip connected to its outputs (transform paths relative to the
//   Animator, CRC32) and writes all bound properties each frame; unanimated ones get their default values, captured
//   from the scene when the property is first bound. Several outputs on one Animator apply in creation order.

import { finishJobs,Job,nextJob,runJob } from "./kernelJobs";
import * as THREE from "three";
import {
bindingDimension,
sampleUnityClip,
unityClipLength,
UnityBindingType,
UnityTransformAttribute,
UNITY_BLEND_SHAPE_CUSTOM_TYPE,
type UnityClipData,
type UnityClipBinding,
} from "../unity/unityAnimationClip";
import { crc32 } from "../unity/partBuilder";
import { LAYER,kernelInput,kernelSteps,type ClipStep } from "./animationKernel";
import { isStored,kernel,memory,slot } from "./gl/nodeStore.js";
import { doubles,floats,hold,ints,letGo,type Held } from "./kernelMemory";

const f = Math.fround;
const WRITE = 16;
// animation.c Seen
const SEEN = 16;
const bytes = new Uint8Array(memory.buffer);

export const enum PlayableAnimatorLoopType {
  FollowAnimationClip = 0,
  Loop = 1,
  Clamp = 2,
}

export const enum InputPlayableUseType {
  BuildUp = 0,
  Recycle = 1,
}

const enum PlayState {
  Paused = 0,
  Playing = 1,
}

// UnityEngine.Animations.AnimationClipPlayable
export class AnimationClipPlayable {
  time = 0;
  speed = 1;
  playState = PlayState.Playing;
  readonly length: number;
  readonly inverseRootStart: THREE.Quaternion | null = null;
  private rootTranslation: THREE.Vector3 | null = null;
  private rootRotation: THREE.Quaternion | null = null;
  get positionOffset() { return this.rootTranslation; }
  get rotationOffset() { return this.rootRotation; }
  readonly rootStartPosition: THREE.Vector3 | null = null;

  constructor(readonly clip: UnityClipData, readonly loop = clip.isLooping,
    readonly removeStart: "rotation" | "transform" | null = null) {
    this.length = unityClipLength(clip);
    if (!removeStart) return;
    const root = clip.bindings.filter(binding => binding.path === 0 && binding.typeID === UnityBindingType.Transform);
    const rotation = root.find(binding => binding.attribute === UnityTransformAttribute.Rotation
      || binding.attribute === UnityTransformAttribute.EulerAngles);
    const position = removeStart === "transform"
      ? root.find(binding => binding.attribute === UnityTransformAttribute.Position) : undefined;
    if (!rotation && !position) return;
    const sample = sampleUnityClip(clip, clip.startTime, new Float32Array(clip.curveCount));
    if (position) this.rootStartPosition = new THREE.Vector3().fromArray(sample, position.offset);
    if (rotation) {
      const q = new Float64Array(4);
      readSampledRotation(sample, rotation.offset,
        rotation.attribute === UnityTransformAttribute.EulerAngles ? rotation.customType : -1, q);
      this.inverseRootStart = new THREE.Quaternion().fromArray(q).normalize().invert();
    }
  }

  getTime() {
    return this.time;
  }
  setTime(time: number) {
    this.time = time;
    this.timeSet = true;
  }
  // Set by setTime: the next graph evaluation samples this time without advancing it first.
  timeSet = false;
  setSpeed(speed: number) {
    this.speed = speed;
  }
  getPlayState() {
    return this.playState;
  }
  play() {
    this.playState = PlayState.Playing;
  }
  pause() {
    this.playState = PlayState.Paused;
  }

  // Clip time sampled for the current local time.
  clipTime() {
    const length = this.length;
    let t = f(this.time);
    if (this.loop) {
      if (length > 0) t = f(t - f(Math.floor(t / length) * length));
      else t = 0;
    } else {
      t = Math.min(Math.max(t, 0), length);
    }
    return f(this.clip.startTime + t);
  }
}

// UnityEngine.Animations.AnimationMixerPlayable
export class AnimationMixerPlayable {
  readonly inputs: (AnimationClipPlayable | null)[];
  readonly weights: number[];

  constructor(inputCount: number, readonly normalizeWeights: boolean) {
    this.inputs = Array.from({ length: inputCount }, () => null);
    this.weights = Array.from({ length: inputCount }, () => 0);
  }

  getInputCount() {
    return this.inputs.length;
  }
  getInput(index: number) {
    return this.inputs[index] ?? null;
  }
  addInput(playable: AnimationClipPlayable, weight: number) {
    this.inputs.push(playable);
    this.weights.push(weight);
    return this.inputs.length - 1;
  }
  connectInput(index: number, playable: AnimationClipPlayable) {
    if (this.inputs[index]) throw new Error(`mixer input ${index} is already connected`);
    this.inputs[index] = playable;
  }
  disconnectInput(index: number) {
    this.inputs[index] = null;
  }
  getInputWeight(index: number) {
    return this.weights[index]!;
  }
  setInputWeight(index: number, weight: number) {
    this.weights[index] = weight;
  }
}

// UnityEngine.Animations.AnimationLayerMixerPlayable (override layers only)
export class AnimationLayerMixerPlayable {
  readonly inputs: AnimationMixerPlayable[] = [];
  readonly weights: number[] = [];

  addInput(mixer: AnimationMixerPlayable, weight: number) {
    this.inputs.push(mixer);
    this.weights.push(weight);
  }
  getInputCount() {
    return this.inputs.length;
  }
  getInputWeight(index: number) {
    return this.weights[index]!;
  }
  setInputWeight(index: number, weight: number) {
    this.weights[index] = weight;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Animator binding on a Three.js hierarchy.

export const enum PropertyKind {
  Position,
  Rotation,
  Scale,
  BlendShape,
  Scalar,
}

export type AnimatorScalarProperty = {
  read: () => number;
  write: (value: number) => void;
  retainWhenUnanimated?: boolean;
  // Nothing but the clips changes what write() writes, and writing the same again does nothing.
  held?: boolean;
  // Whose values write() sets, and nothing else.
  states?: readonly { readonly revision: number }[];
};

function writeScalar({ scalar, offset }: BoundProperty, values: Float64Array, animated?: Uint8Array) {
  if (animated?.[offset] !== 0 || !scalar!.retainWhenUnanimated) scalar!.write(values[offset]!);
}

export type BoundProperty = {
  kind: PropertyKind;
  node: THREE.Object3D;
  // Blend shapes: the rendered meshes of the SkinnedMeshRenderer and the channel's morph index in each.
  morphs: { mesh: THREE.Mesh; index: number }[];
  // Unity-space default value (xyz, xyzw or weight).
  defaults: Float64Array;
  offset: number; // into the evaluation buffers
  size: number;
  scalar?: AnimatorScalarProperty;
};

export function propertyKey(path: number, typeID: number, attribute: number, script?: string) {
  if (typeID === UnityBindingType.Transform) {
    const kind = attribute === UnityTransformAttribute.EulerAngles ? UnityTransformAttribute.Rotation : attribute;
    return `t:${path}:${kind}`;
  }
  return `b:${path}:${typeID}:${attribute}:${script ?? ""}`;
}

// The Animator of a CharacterModel: the root is the GameObject the Animator sits on; `renderedMeshes` returns the
// Three meshes drawn for a SkinnedMeshRenderer transform.
export class UnityAnimatorTarget {
  private readonly nodeByPathCrc = new Map<number, THREE.Object3D>();
  private readonly properties = new Map<string, BoundProperty>();
  private readonly ordered: BoundProperty[] = [];
  private bufferSize = 0;

  constructor(
    readonly root: THREE.Object3D,
    private readonly renderedMeshes: (node: THREE.Object3D) => THREE.Mesh[],
    private readonly scalarProperty?: (binding: UnityClipBinding, node: THREE.Object3D | null) => AnimatorScalarProperty | null,
    private readonly retainUnkeyedTransforms = false,
  ) {
    const visit = (node: THREE.Object3D, path: string) => {
      const crc = crc32(path);
      // Transform.Find order: the first transform with the path wins.
      if (!this.nodeByPathCrc.has(crc)) this.nodeByPathCrc.set(crc, node);
      for (const child of node.children) visit(child, path ? `${path}/${child.name}` : child.name);
    };
    visit(root, "");
  }

  // Binds the properties a clip animates (new ones capture their scene value as default).
  bindClip(clip: UnityClipData) {
    for (const b of clip.bindings) {
      const key = propertyKey(b.path, b.typeID, b.attribute, b.script);
      if (this.properties.has(key)) continue;
      const node = this.nodeByPathCrc.get(b.path);
      let property: BoundProperty | null = null;
      if (node && b.typeID === UnityBindingType.Transform && b.dimension >= 3) {
        const kind = b.attribute === UnityTransformAttribute.Position ? PropertyKind.Position
          : b.attribute === UnityTransformAttribute.Scale ? PropertyKind.Scale : PropertyKind.Rotation;
        const size = kind === PropertyKind.Rotation ? 4 : 3;
        const defaults = new Float64Array(size);
        if (kind === PropertyKind.Position) defaults.set([-node.position.x, node.position.y, node.position.z]);
        else if (kind === PropertyKind.Scale) defaults.set([node.scale.x, node.scale.y, node.scale.z]);
        else defaults.set([node.quaternion.x, -node.quaternion.y, -node.quaternion.z, node.quaternion.w]);
        property = { kind, node, morphs: [], defaults, offset: 0, size };
      } else if (node && b.typeID === UnityBindingType.SkinnedMeshRenderer && b.customType === UNITY_BLEND_SHAPE_CUSTOM_TYPE) {
        // SkinnedMeshRenderer.GetBlendShapeIndex by the channel name hash.
        const morphs: { mesh: THREE.Mesh; index: number }[] = [];
        for (const mesh of this.renderedMeshes(node)) {
          const dictionary = mesh.morphTargetDictionary;
          if (!dictionary || !mesh.morphTargetInfluences) continue;
          const name = Object.keys(dictionary).find((n) => crc32(n) === b.attribute);
          if (name !== undefined) morphs.push({ mesh, index: dictionary[name]! });
        }
        if (!morphs.length) continue;
        const defaults = new Float64Array([morphs[0]!.mesh.morphTargetInfluences![morphs[0]!.index]! * 100]);
        property = { kind: PropertyKind.BlendShape, node, morphs, defaults, offset: 0, size: 1 };
      } else if (b.dimension === 1) {
        const scalar = this.scalarProperty?.(b, node ?? null);
        if (scalar) {
          property = { kind: PropertyKind.Scalar, node: node ?? this.root, morphs: [],
            defaults: new Float64Array([scalar.read()]), offset: 0, size: 1, scalar };
        }
      }
      if (!property) continue;
      property.offset = this.bufferSize;
      this.bufferSize += property.size;
      this.properties.set(key, property);
      this.ordered.push(property);
    }
  }

  get size() {
    return this.bufferSize;
  }

  propertyFor(path: number, typeID: number, attribute: number, script?: string) {
    return this.properties.get(propertyKey(path, typeID, attribute, script)) ?? null;
  }

  writeDefaults(out: Float64Array) {
    for (const p of this.ordered) out.set(p.defaults, p.offset);
  }

  // The transforms that src/engine/wasm/animation.c writes, and the other properties.
  private writes: Held = { at: 0, bytes: 0 };
  private writeCount = 0;
  private copies: Held = { at: 0, bytes: 0 };
  // The other properties. Written at every apply:
  private always: BoundProperty[] = [];
  // Only looked at when their value has changed (animator_changed): blend shapes and scalars that are held, and those of
  // materials, whose groups share no material and are written as a whole once a clip or somebody else changed something.
  private watched: BoundProperty[] = [];
  private groupOf: Int32Array = new Int32Array(0);
  private groups: { properties: BoundProperty[]; states: { readonly revision: number }[]; seen: Float64Array; due: boolean }[] = [];
  private seen: Held = { at: 0, bytes: 0 };
  private listed = 0;

  private listWrites() {
    this.listed = this.ordered.length;
    const inKernel = (p: BoundProperty) => p.kind <= PropertyKind.Scale && isStored(p.node);
    const nodes = this.ordered.filter(inKernel);
    const others = this.ordered.filter(p => !inKernel(p));
    const isWatched = (p: BoundProperty) => p.kind === PropertyKind.BlendShape || (p.kind === PropertyKind.Scalar && !!(p.scalar!.held || p.scalar!.states));
    this.always = others.filter(p => !isWatched(p));
    this.watched = others.filter(isWatched);
    this.groupOf = new Int32Array(this.watched.length).fill(-1);
    this.groups = [];
    this.watched.forEach((p, i) => {
      if (p.kind !== PropertyKind.Scalar || p.scalar!.held) return;
      const { states = [] } = p.scalar!;
      const met = this.groups.filter(group => states.some(state => group.states.includes(state)));
      const properties = met.flatMap(group => group.properties).concat(p);
      this.groups = this.groups.filter(group => !met.includes(group));
      this.groups.push({ properties, states: [...new Set([...met.flatMap(group => group.states), ...states])], seen: new Float64Array(0), due: true });
      this.groupOf[i] = 0;
    });
    this.groups.forEach((group, k) => {
      // In the order of the bindings: the last of two that write the same counts.
      const members = new Set(group.properties);
      group.properties = this.watched.filter((p, i) => members.has(p) && (this.groupOf[i] = k) >= 0);
      group.seen = new Float64Array(group.states.length).fill(-1);
    });
    letGo(this.seen);
    this.seen = hold(this, this.watched.length * (SEEN + 4));
    this.watched.forEach((p, i) => ints.set([p.offset, -1], (this.seen.at + SEEN * i) >> 2));
    letGo(this.writes);
    this.writes = hold(this, WRITE * nodes.length);
    this.writeCount = nodes.length;
    nodes.forEach((p, index) => ints.set([p.offset, slot(p.node), p.kind], (this.writes.at + WRITE * index) >> 2));
  }

  // values and animated: places in the kernels' memory, as an evaluator has them, or copied there.
  apply(values: Float64Array, animated?: Uint8Array) {
    if (this.listed !== this.ordered.length) this.listWrites();
    let at = values.byteOffset, mask = animated ? animated.byteOffset : 0;
    if (values.buffer !== memory.buffer) {
      const size = values.length;
      if (this.copies.bytes < size * 9) {
        letGo(this.copies);
        this.copies = hold(this, size * 9);
      }
      at = this.copies.at;
      doubles.set(values, at >> 3);
      if (mask) {
        mask = at + size * 8;
        bytes.set(animated!, mask);
      }
    }
    if (this.writeCount) kernel.animator_write(at, this.retainUnkeyedTransforms ? mask : 0, this.writes.at, this.writes.at + WRITE * this.writeCount);
    const { watched, groupOf, groups } = this;
    if (watched.length) {
      const list = this.seen.at + SEEN * watched.length, count = kernel.animator_changed(at, mask, this.seen.at, watched.length, list);
      for (let k = 0; k < count; k++) {
        const i = ints[(list >> 2) + k]!, p = watched[i]!;
        if (groupOf[i]! >= 0) groups[groupOf[i]!]!.due = true;
        else if (p.kind === PropertyKind.Scalar) writeScalar(p, values, animated);
        else for (const m of p.morphs) m.mesh.morphTargetInfluences![m.index] = values[p.offset]! / 100;
      }
      for (const group of groups) {
        const { states, seen } = group;
        for (let k = 0; k < states.length && !group.due; k++) group.due = states[k]!.revision !== seen[k];
        if (!group.due) continue;
        for (const p of group.properties) writeScalar(p, values, animated);
        for (let k = 0; k < states.length; k++) seen[k] = states[k]!.revision;
        group.due = false;
      }
    }
    for (const p of this.always) {
      const o = p.offset;
      // Stage Timeline can hand off to a morph-only clip. The previous
      // transform stays on the hierarchy until another input writes it.
      if (this.retainUnkeyedTransforms && animated?.[o] === 0 &&
          (p.kind === PropertyKind.Position || p.kind === PropertyKind.Rotation || p.kind === PropertyKind.Scale)) continue;
      switch (p.kind) {
        case PropertyKind.Position:
          p.node.position.set(-values[o]!, values[o + 1]!, values[o + 2]!);
          break;
        case PropertyKind.Scale:
          p.node.scale.set(values[o]!, values[o + 1]!, values[o + 2]!);
          break;
        case PropertyKind.Rotation: {
          // The quaternion fields directly: Quaternion.set would also recompute the node's Euler rotation, which
          // nothing reads for animated transforms (it goes stale).
          const q = p.node.quaternion as unknown as { _x: number; _y: number; _z: number; _w: number };
          q._x = values[o]!; q._y = -values[o + 1]!; q._z = -values[o + 2]!; q._w = values[o + 3]!;
          break;
        }
        case PropertyKind.Scalar:
          writeScalar(p, values, animated);
          break;
      }
    }
  }

  get boundProperties(): readonly BoundProperty[] {
    return this.ordered;
  }
}

// A localEulerAnglesRaw curve group (degrees) to a quaternion in the rotation order its GenericBinding carries in
// customType (Unity math::RotationOrder: 0 XYZ, 1 XZY, 2 YZX, 3 YXZ, 4 ZXY = Quaternion.Euler, 5 ZYX; the first
// letter is applied first). The costume motions bind customType 0 (XYZ, the FBX order): Unity's own Animator
// (Tests/PlayMode/CostumeShopMotionReference) matches this to float precision and differs from Quaternion.Euler by up
// to ~0.3 deg on Head.
const EULER_ORDERS = [[0, 1, 2], [0, 2, 1], [1, 2, 0], [1, 0, 2], [2, 0, 1], [2, 1, 0]] as const;
const eulerAxis = new Float64Array(12);
function eulerToQuaternion(x: number, y: number, z: number, order: number, out: Float64Array, at: number) {
  const r = Math.PI / 360;
  const angles = [x, y, z];
  for (let axis = 0; axis < 3; axis++) {
    const o = axis * 4;
    eulerAxis[o] = eulerAxis[o + 1] = eulerAxis[o + 2] = 0;
    eulerAxis[o + axis] = Math.sin(angles[axis]! * r);
    eulerAxis[o + 3] = Math.cos(angles[axis]! * r);
  }
  // q = q[last] * q[middle] * q[first]
  let qx = 0, qy = 0, qz = 0, qw = 1;
  for (const axis of EULER_ORDERS[order]!) {
    const o = axis * 4;
    const ax = eulerAxis[o]!, ay = eulerAxis[o + 1]!, az = eulerAxis[o + 2]!, aw = eulerAxis[o + 3]!;
    const nx = aw * qx + ax * qw + ay * qz - az * qy;
    const ny = aw * qy - ax * qz + ay * qw + az * qx;
    const nz = aw * qz + ax * qy - ay * qx + az * qw;
    const nw = aw * qw - ax * qx - ay * qy - az * qz;
    qx = nx; qy = ny; qz = nz; qw = nw;
  }
  out[at] = f(qx);
  out[at + 1] = f(qy);
  out[at + 2] = f(qz);
  out[at + 3] = f(qw);
}

function readSampledRotation(sample: Float32Array, at: number, euler: number, q: Float64Array) {
  if (euler >= 0) eulerToQuaternion(sample[at]!, sample[at + 1]!, sample[at + 2]!, euler, q, 0);
  else for (let i = 0; i < 4; i++) q[i] = sample[at + i]!;
}

// What evaluation reads from a target: its properties and their defaults (UnityAnimatorTarget, or a copy of it in a
// Worker, where properties only need `node === root` to hold for the Animator root's own properties).
export interface AnimatorEvaluationTarget {
  readonly root: unknown;
  readonly size: number;
  readonly boundProperties: readonly BoundProperty[];
  writeDefaults(out: Float64Array): void;
  propertyFor(path: number, typeID: number, attribute: number, script?: string): BoundProperty | null;
}

const computed = () => {};

// The evaluated graph state of one Animator (all outputs targeting it), computed by src/engine/wasm/animation.c.
export class UnityAnimatorEvaluator {
  private readonly plans = new WeakMap<UnityClipData, { at: number; count: number }>();
  private readonly inputs = new WeakMap<AnimationClipPlayable, number>();
  private size = -1;
  private held: Held = { at: 0, bytes: 0 };
  private result = new Float64Array(0);
  private resultMask = new Uint8Array(0);
  // The weighted layers of a call, and behind them the addresses of their weighted inputs.
  private lists: Held = { at: 0, bytes: 0 };

  constructor(readonly target: AnimatorEvaluationTarget) {}

  // The last computed values and which of them the layers animated.
  get values() { return this.result; }
  get animated() { return this.resultMask; }

  private plan(clip: UnityClipData) {
    let plan = this.plans.get(clip);
    if (plan) return plan;
    const steps: (ClipStep & { property: BoundProperty })[] = [];
    for (const b of clip.bindings) {
      const property = this.target.propertyFor(b.path, b.typeID, b.attribute, b.script);
      if (!property) continue;
      if (steps.some(step => step.property === property)) {
        throw new Error(`${clip.name}: two bindings write one property (path ${b.path})`);
      }
      // euler: the binding's RotationOrder for a localEulerAnglesRaw group, -1 otherwise.
      const euler = b.typeID === UnityBindingType.Transform && b.attribute === UnityTransformAttribute.EulerAngles ? b.customType : -1;
      steps.push({ property, offset: property.offset, size: property.size, kind: property.kind, from: b.offset, euler,
        root: property.node === this.target.root });
      if (b.dimension !== bindingDimension(b.typeID, b.attribute)) throw new Error(`${clip.name}: binding dimension`);
    }
    plan = kernelSteps(this, steps);
    this.plans.set(clip, plan);
    return plan;
  }

  // Puts a clip into the kernels' memory before its first frame. Every clip of the target has to be bound by then.
  prepare(playable: AnimationClipPlayable) { this.input(playable); }

  private input(playable: AnimationClipPlayable) {
    let at = this.inputs.get(playable);
    if (at === undefined) {
      at = kernelInput(playable, playable.clip, this.plan(playable.clip), playable);
      this.inputs.set(playable, at);
    }
    return at;
  }

  private resize(size: number) {
    this.size = size;
    letGo(this.held);
    const { at } = this.held = hold(this, 44 + size * 31);
    const values = at + 40, masks = values + size * 24;
    ints.set([size, 0, values, values + size * 8, values + size * 16, masks, masks + size, masks + size * 2, masks + size * 3 + (-size * 3 & 3)], at >> 2);
    this.result = new Float64Array(memory.buffer, values, size);
    this.target.writeDefaults(new Float64Array(memory.buffer, values + size * 16, size));
    this.resultMask = new Uint8Array(memory.buffer, masks + size * 2, size);
  }

  evaluate(layers: readonly AnimationLayerMixerPlayable[]) {
    if (this.begun) finishJobs();
    else this.compute(layers);
    this.begun = false;
    (this.target as UnityAnimatorTarget).apply(this.result, this.resultMask);
  }

  private begun = false;

  // Computes the next evaluate() as a job.
  begin(layers: readonly AnimationLayerMixerPlayable[]) {
    const end = this.list(layers), { at } = this.lists;
    this.begun = true;
    const job = nextJob() >> 2;
    ints[job] = this.held.at; ints[job + 1] = at; ints[job + 2] = end;
    runJob(Job.Animator, computed);
  }

  // evaluate() without writing the target.
  compute(layers: readonly AnimationLayerMixerPlayable[]) {
    const end = this.list(layers);
    kernel.animator_compute(this.held.at, this.lists.at, end);
  }

  // Writes the layers down for the kernel and returns their end.
  private list(layers: readonly AnimationLayerMixerPlayable[]) {
    if (this.size !== this.target.size) this.resize(this.target.size);
    let layerCount = 0, inputCount = 0;
    for (const { inputs } of layers) {
      layerCount += inputs.length;
      for (const mixer of inputs) inputCount += mixer.inputs.length;
    }
    if (LAYER * layerCount + 4 * inputCount > this.lists.bytes) {
      letGo(this.lists);
      this.lists = hold(this, LAYER * layerCount + 4 * inputCount);
    }
    let at = this.lists.at, list = this.lists.at + LAYER * layerCount;
    for (const layer of layers) {
      for (let li = 0; li < layer.inputs.length; li++) {
        const layerWeight = layer.weights[li]!;
        if (!(layerWeight > 0)) continue;
        const mixer = layer.inputs[li]!, first = list;
        for (let i = 0; i < mixer.inputs.length; i++) {
          const playable = mixer.inputs[i], weight = mixer.weights[i]!;
          if (!playable || !(weight > 0)) continue;
          const input = this.input(playable);
          doubles[(input + 16) >> 3] = weight;
          floats[(input + 24) >> 2] = playable.clipTime();
          ints[list >> 2] = input;
          list += 4;
        }
        if (list === first) continue;
        ints[at >> 2] = first;
        ints[(at + 4) >> 2] = (list - first) >> 2;
        doubles[(at + 8) >> 3] = layerWeight;
        ints[(at + 16) >> 2] = Number(mixer.normalizeWeights);
        at += LAYER;
      }
    }
    return at;
  }
}

// UnityEngine.Playables.PlayableGraph with its AnimationPlayableOutputs (one Animator).
export class PlayableGraph {
  readonly outputs: AnimationLayerMixerPlayable[] = [];
  private evaluator: UnityAnimatorEvaluator | null = null;
  private boundClips = new Set<UnityClipData>();
  playing = false;

  createOutput(source: AnimationLayerMixerPlayable) {
    this.outputs.push(source);
  }

  // Animator target (re)binding: a new hierarchy (UpdateCharacterModel) binds afresh.
  bind(target: UnityAnimatorTarget) {
    this.evaluator = new UnityAnimatorEvaluator(target);
    this.boundClips = new Set();
  }

  get target() {
    return this.evaluator?.target ?? null;
  }

  private connectedClips() {
    const clips: AnimationClipPlayable[] = [];
    for (const layer of this.outputs) for (const mixer of layer.inputs) for (const input of mixer.inputs) if (input) clips.push(input);
    return clips;
  }

  // One Animator update: advance playing clip times, then evaluate and write.
  update(deltaTime: number) {
    if (!this.playing) return;
    const clips = this.connectedClips();
    for (const clip of clips) {
      if (clip.timeSet) clip.timeSet = false;
      else if (clip.playState === PlayState.Playing) clip.time += deltaTime * clip.speed;
    }
    const evaluator = this.evaluator;
    if (!evaluator) return;
    for (const clip of clips) {
      if (this.boundClips.has(clip.clip)) continue;
      this.boundClips.add(clip.clip);
      (evaluator.target as UnityAnimatorTarget).bindClip(clip.clip);
    }
    evaluator.evaluate(this.outputs);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// CP.PlayableAnimator / PlayableBlender (UpdateMode Auto, DirectorUpdateMode.GameTime: the only configuration the
// CostumeShop MotionController uses; SetUpdateMode / Manual levels are never called there).

type AnimationElement = { playable: AnimationClipPlayable; layerIndex: number; inputIndex: number };

const enum BlendStatus {
  Idle = 0,
  Blending = 1,
  OffBlending = 2,
  None = 3,
}

export class PlayableBlender {
  private currentIndex = -1;
  private currentAnimationName = "";
  private blendTargetTime = 0;
  private blendTime = 0;
  private blendFadeOutTargetTime = 0;
  private blendFadeOutTime = 0;
  private blendForwardIndex = 0;
  private blendForwardStartWeight = 0;
  private readonly blendBackIndexs: number[];
  private readonly blendBackStartWeight: number[];
  private blendBackIndexCount = 0;
  private blendWeight = 0;
  private currentStatus = BlendStatus.Idle;
  private nextUseInputIndex = 0;
  private blendTimeScale = 1;
  private animationLoopCount = 0;
  private currentAnimationClipPlayable: AnimationClipPlayable | null = null;
  speed = 1;
  loopType = PlayableAnimatorLoopType.FollowAnimationClip;
  onAnimationFinished: ((name: string, loopCount: number) => void) | null = null;

  constructor(readonly mixer: AnimationMixerPlayable, multiBlendingMax = 8) {
    this.blendBackIndexs = Array.from({ length: multiBlendingMax }, () => 0);
    this.blendBackStartWeight = Array.from({ length: multiBlendingMax }, () => 0);
  }

  private setCurrentIndex(value: number) {
    this.currentIndex = value;
    this.currentAnimationClipPlayable = value >= 0 ? this.mixer.getInput(value) : null;
  }

  get currentAnimationClip() {
    return this.currentAnimationClipPlayable?.clip ?? null;
  }
  get curentAnimationName() {
    return this.currentAnimationName;
  }
  get currentTime() {
    return this.currentIndex >= 0 ? this.currentAnimationClipPlayable!.getTime() : 0;
  }
  set currentTime(time: number) {
    if (this.currentIndex >= 0) this.currentAnimationClipPlayable!.setTime(time);
  }
  get currentNormalizeTime() {
    return this.currentIndex >= 0 ? f(this.currentAnimationClipPlayable!.getTime()) / this.currentAnimationClipPlayable!.length : 0;
  }
  set currentNormalizeTime(time: number) {
    if (this.currentIndex >= 0) this.currentAnimationClipPlayable!.setTime(this.currentAnimationClipPlayable!.length * time);
  }

  update(deltaTime: number) {
    switch (this.currentStatus) {
      case BlendStatus.Idle:
        this.updateCommonProcess();
        break;
      case BlendStatus.Blending:
        this.updateBlending(deltaTime);
        break;
      case BlendStatus.OffBlending:
        this.updateOffBlending(deltaTime);
        break;
      case BlendStatus.None:
        break;
    }
  }

  private timeUpdateDeltaTime(deltaTime: number) {
    const delta = f(deltaTime * this.blendTimeScale);
    this.blendTime = f(this.blendTime + delta);
    this.blendFadeOutTime = f(delta + this.blendFadeOutTime);
  }

  private updateCommonProcess() {
    if (this.currentIndex < 0) return;
    const playable = this.currentAnimationClipPlayable!;
    const length = playable.length;
    const time = playable.getTime();
    if (playable.getPlayState() !== PlayState.Playing) playable.play();
    if (time > length) {
      switch (this.loopType) {
        case PlayableAnimatorLoopType.FollowAnimationClip: {
          const isLooping = playable.clip.isLooping;
          this.animationLoopCount++;
          if (isLooping) {
            playable.setTime(time - length);
            this.onAnimationFinished?.(this.currentAnimationName, this.animationLoopCount);
          } else if (this.animationLoopCount === 1) {
            this.onAnimationFinished?.(this.currentAnimationName, 1);
            playable.setSpeed(0);
          }
          break;
        }
        case PlayableAnimatorLoopType.Loop:
          this.animationLoopCount++;
          playable.setTime(time - length);
          this.onAnimationFinished?.(this.currentAnimationName, this.animationLoopCount);
          break;
        case PlayableAnimatorLoopType.Clamp:
          this.animationLoopCount++;
          playable.setTime(length);
          if (this.animationLoopCount === 1) {
            this.onAnimationFinished?.(this.currentAnimationName, 1);
            playable.setSpeed(0);
          }
          break;
      }
    }
  }

  private updateBlending(deltaTime: number) {
    this.timeUpdateDeltaTime(deltaTime);
    let flags = 0;
    if (this.blendTime >= this.blendTargetTime) {
      this.fitForwardTarget();
      flags = 1;
    } else {
      this.blendWeight = lerp01(this.blendForwardStartWeight, 1, f(this.blendTime / this.blendTargetTime));
      this.mixer.setInputWeight(this.blendForwardIndex, this.blendWeight);
    }
    if (this.blendFadeOutTime >= this.blendFadeOutTargetTime) {
      this.fitBackTarget();
      flags |= 2;
    } else {
      for (let i = 0; i < this.blendBackIndexCount; i++) {
        this.mixer.setInputWeight(this.blendBackIndexs[i]!,
          lerp01(this.blendBackStartWeight[i]!, 0, f(this.blendFadeOutTime / this.blendFadeOutTargetTime)));
      }
    }
    if (flags === 3) this.currentStatus = BlendStatus.Idle;
    this.updateCommonProcess();
  }

  private updateOffBlending(deltaTime: number) {
    this.timeUpdateDeltaTime(deltaTime);
    if (this.blendTime >= this.blendTargetTime) {
      this.blendTime = this.blendTargetTime;
      for (let i = 0; i < this.blendBackIndexCount; i++) this.mixer.setInputWeight(this.blendBackIndexs[i]!, 0);
      this.blendBackIndexCount = 0;
      this.currentStatus = BlendStatus.None;
    } else {
      for (let i = 0; i < this.blendBackIndexCount; i++) {
        this.mixer.setInputWeight(this.blendBackIndexs[i]!,
          lerp01(this.blendBackStartWeight[i]!, 0, f(this.blendTime / this.blendTargetTime)));
      }
    }
  }

  private fitForwardTarget() {
    this.blendWeight = 1;
    this.mixer.setInputWeight(this.blendForwardIndex, 1);
  }

  private fitBackTarget() {
    for (let i = 0; i < this.blendBackIndexCount; i++) this.mixer.setInputWeight(this.blendBackIndexs[i]!, 0);
    this.blendBackIndexCount = 0;
  }

  setSpeed(speed: number) {
    this.speed = speed;
    if (this.currentIndex >= 0) this.currentAnimationClipPlayable!.setSpeed(speed);
  }

  startBlend(targetIndex: number, blendTime: number, blendFadeOutTime: number, animationName: string,
    loopType: PlayableAnimatorLoopType, startTime: number) {
    if (this.currentIndex === targetIndex) {
      this.animationLoopCount = 0;
      if (this.currentIndex >= 0) {
        this.currentAnimationClipPlayable!.setSpeed(this.speed);
        this.currentAnimationClipPlayable!.setTime(startTime);
        this.currentAnimationClipPlayable!.setTime(startTime);
      }
      return;
    }
    this.blendTime = 0;
    this.blendTargetTime = blendTime;
    this.blendFadeOutTargetTime = blendFadeOutTime;
    this.loopType = loopType;
    this.animationLoopCount = 0;
    this.blendFadeOutTime = 0;
    this.blendForwardIndex = targetIndex;
    this.blendForwardStartWeight = this.mixer.getInputWeight(targetIndex);
    for (let i = 0; i < this.blendBackIndexCount; i++) {
      if (this.blendBackIndexs[i] !== this.blendForwardIndex) continue;
      for (let move = i; move < this.blendBackIndexCount; move++) this.blendBackIndexs[move] = this.blendBackIndexs[move + 1]!;
      this.blendBackIndexCount--;
      break;
    }
    if (this.currentIndex >= 0) {
      if (this.blendBackIndexCount < this.blendBackIndexs.length - 1) this.blendBackIndexs[this.blendBackIndexCount++] = this.currentIndex;
      else this.blendBackIndexs[0] = this.currentIndex;
    }
    for (let i = 0; i < this.blendBackIndexCount; i++) this.blendBackStartWeight[i] = this.mixer.getInputWeight(this.blendBackIndexs[i]!);
    this.setCurrentIndex(targetIndex);
    this.currentAnimationName = animationName;
    const playable = this.currentAnimationClipPlayable!;
    const time = playable.length * startTime;
    playable.setTime(time);
    playable.setTime(time);
    playable.setSpeed(this.speed);
    this.currentStatus = BlendStatus.Blending;
  }

  startBlendRecycle(animation: AnimationClipPlayable, blendTime: number, blendFadeOutTime: number, animationName: string,
    loopType: PlayableAnimatorLoopType, startTime: number) {
    const inputCount = this.mixer.getInputCount();
    let targetIndex = 0;
    let found = false;
    for (let i = 0; i < inputCount; i++) {
      if (this.mixer.getInput(i) !== animation) continue;
      targetIndex = i;
      found = true;
      break;
    }
    if (!found) {
      for (let i = 0; i < inputCount; i++) {
        const weight = this.mixer.getInputWeight(this.nextUseInputIndex);
        const candidate = this.nextUseInputIndex;
        this.nextUseInputIndex = (candidate + 1) % inputCount;
        if (!(weight > 0)) {
          targetIndex = candidate;
          break;
        }
      }
      if (this.mixer.getInputWeight(targetIndex) > 0) {
        targetIndex = this.nextUseInputIndex;
        this.nextUseInputIndex = (targetIndex + 1) % inputCount;
        this.mixer.setInputWeight(targetIndex, 0);
      }
      this.mixer.disconnectInput(targetIndex);
      this.mixer.connectInput(targetIndex, animation);
    }
    this.startBlend(targetIndex, blendTime, blendFadeOutTime, animationName, loopType, startTime);
  }
}

// Mathf.Lerp (t clamped to [0, 1]).
function lerp01(a: number, b: number, t: number) {
  const c = Math.min(Math.max(t, 0), 1);
  return f(a + f(f(b - a) * c));
}

export class PlayableAnimator {
  readonly graph = new PlayableGraph();
  private blenders: PlayableBlender[] = [];
  private readonly animationDictonary = new Map<string, AnimationElement>();
  private inputPlayableUseType = InputPlayableUseType.BuildUp;

  initialize(useLayerSize: number, inputPlayableUseType = InputPlayableUseType.BuildUp, recycleSlot = 4) {
    this.blenders = [];
    this.inputPlayableUseType = inputPlayableUseType;
    for (let i = 0; i < useLayerSize; i++) {
      const mixer = new AnimationMixerPlayable(inputPlayableUseType === InputPlayableUseType.Recycle ? recycleSlot : 0, true);
      this.blenders.push(new PlayableBlender(mixer));
    }
  }

  registerAnimationClip(layerIndex: number, clip: UnityClipData, animationName = "", isAddMixer = false) {
    const blender = this.blenders[layerIndex]!;
    const playable = new AnimationClipPlayable(clip);
    const element: AnimationElement = { playable, layerIndex, inputIndex: blender.mixer.getInputCount() };
    if (this.inputPlayableUseType === InputPlayableUseType.BuildUp || isAddMixer) blender.mixer.addInput(playable, 0);
    this.animationDictonary.set(animationName || clip.name, element);
  }

  registerAnimationFinishCallBack(layerIndex: number, callback: (name: string, loopCount: number) => void) {
    this.blenders[layerIndex]!.onAnimationFinished = callback;
  }

  getCurrentAnimationName(layerIndex: number) {
    return this.blenders[layerIndex]!.curentAnimationName;
  }
  getCurrentAnimationClip(layerIndex: number) {
    return this.animationDictonary.get(this.blenders[layerIndex]!.curentAnimationName)?.playable.clip ?? null;
  }

  // FinalizeSetup 0x5dbde30: a new layer mixer and output every call; only the first adds the layer mixers, so a
  // re-setup output animates nothing and the first output keeps driving the Animator.
  finalizeSetup(target: UnityAnimatorTarget, reSetup = false) {
    const layer = new AnimationLayerMixerPlayable();
    if (!reSetup) for (const blender of this.blenders) layer.addInput(blender.mixer, 1);
    this.graph.bind(target);
    this.graph.createOutput(layer);
    this.graph.playing = true;
  }


  changeAnimation(layerIndex: number, animationName: string, blendTime: number,
    loopType = PlayableAnimatorLoopType.FollowAnimationClip, startTime = 0, isSameAnimationRewind = true) {
    const element = this.animationDictonary.get(animationName);
    if (!element) return null;
    if (this.blenders.length <= layerIndex) return null;
    const blender = this.blenders[layerIndex]!;
    if (!isSameAnimationRewind && animationName === blender.curentAnimationName) return blender;
    if (this.inputPlayableUseType === InputPlayableUseType.BuildUp) {
      blender.startBlend(element.inputIndex, blendTime, blendTime, animationName, loopType, startTime);
    } else {
      blender.startBlendRecycle(element.playable, blendTime, blendTime, animationName, loopType, startTime);
    }
    return blender;
  }

  existsAnimation(animationName: string) {
    return this.animationDictonary.has(animationName);
  }

  setSpeed(layerIndex: number, speed: number) {
    this.blenders[layerIndex]?.setSpeed(speed);
  }

  // MonoBehaviour.Update
  update(deltaTime: number) {
    for (const blender of this.blenders) blender.update(deltaTime);
  }

  blender(layerIndex: number) {
    return this.blenders[layerIndex]!;
  }
}
