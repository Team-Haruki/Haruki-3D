import * as THREE from "three";
import { counter,TRS,kernel,kindOfNode,slot,trs } from "./gl/nodeStore.js";
import { sceneGraphVersion } from "./gl/sceneGraphVersion.js";
import { Job,nextJob,runJob } from "./kernelJobs";
import { doubles,hold,ints,letGo,viewQuaternion,viewVector,type Held } from "./kernelMemory";
import { isUnityMutableNode,unityMutableVersion } from "./unityCoordinateConversion";

// The spring passes of unityPrefabSpringRuntimeAdapter.ts in WebAssembly (src/engine/wasm/springs.c). The state of the
// bones lives in the kernel's memory; their vectors in TypeScript are views of it, so both sides always see the same
// state and either can run the next step.

type Limit = { min: number; max: number };
type SpringCollider = {
  node: THREE.Object3D;
  source: { shape?: {
    sphere?: { offset?: unknown; radius?: number } | null;
    capsule?: { offset?: unknown; tail?: unknown; radius?: number } | null;
    panel?: { width?: number; height?: number } | null;
  } | null };
};
type SpringBone = {
  node: THREE.Object3D;
  pivotNode: THREE.Object3D | null;
  enabled: boolean;
  enableLengthLimits: boolean;
  enableAngleLimits: boolean;
  enableCollision: boolean;
  collideWithGround: boolean;
  groundHeight: number;
  state: { currTipPos: THREE.Vector3; prevTipPos: THREE.Vector3; hitNormal: THREE.Vector3; cachedPosition: THREE.Vector3; cachedMovement: THREE.Vector3 };
  initialLocalRotation: THREE.Quaternion;
  skinAnimationLocalRotation: THREE.Quaternion;
  boneAxis: THREE.Vector3;
  springLength: number;
  stiffnessForce: number;
  dragForce: number;
  windInfluence: number;
  springForce: THREE.Vector3;
  radius: number;
  springConstant: number;
  angularStiffness: number;
  bounce: number;
  friction: number;
  lengthLimitTargets: { node: THREE.Object3D; initialLength: number }[];
  yAngleLimit: Limit | null;
  zAngleLimit: Limit | null;
  colliders: SpringCollider[];
};
type SpringBatch<Bone> = { bones: Bone[]; gravity: THREE.Vector3 };
type Wind = { origin: THREE.Object3D; params: { weight: number; rootBoneInfluence: number; strength: number; period: number;
  spinPeriod: number; amplitude: number; peakDistance: number; additionalWindStrength: number; additionalWindAngle: number } };

// The structs of springs.c.
const NODE = 200, COLLIDER = 192, TARGET = 16, BONE = 416, BATCH = 48, WIND = 96, SPRINGS = 32, COMMAND = 32;
const COMMANDS = 64;
const enum Pass { Open, Close, Hold, Step, Wind }

const colliderKind = ({ source: { shape } }: SpringCollider) => shape?.sphere ? 1 : shape?.capsule ? 0 : 2;

export class SpringKernel<Bone extends SpringBone> {
  private readonly springs: number;
  private readonly boneAt: number;
  private readonly colliderAt: number;
  private readonly windsAt: number;
  private readonly commandsAt: number;
  private readonly forceAt: number;
  private readonly batchAt = new Map<readonly Bone[], number>();
  private readonly boneIndex = new Map<Bone, number>();
  private readonly colliders: Bone["colliders"][number][];
  // The node table: every node the springs read and its ancestors, parents first.
  private nodesHeld: Held = { at: 0, bytes: 0 };
  private nodes: THREE.Object3D[] = [];
  private nodeIndex = new Map<THREE.Object3D, number>();
  // Nodes whose transforms are not in the node memory (their places in the table), and those whose world matrices the
  // colliders build on.
  private loose: number[] = [];
  private bases: THREE.Object3D[] = [];
  private graphVersion = -1;
  private mutableVersion = -1;
  private origin: THREE.Object3D | null = null;
  private usable = false;

  constructor(
    private readonly bones: Bone[],
    batches: readonly SpringBatch<Bone>[],
    ratioOf: (batch: number, bone: Bone) => number,
    vectorOf: (value: unknown) => THREE.Vector3,
  ) {
    bones.forEach((bone, i) => this.boneIndex.set(bone, i));
    this.colliders = [...new Set(bones.flatMap(bone => bone.colliders))].filter(({ source: { shape } }) =>
      shape && (shape.sphere || shape.capsule || shape.panel));
    const colliderIndex = new Map(this.colliders.map((collider, i) => [collider, i]));
    // UTJ checks capsules, then spheres, then panels.
    const checked = bones.map(bone => bone.colliders.filter(collider => colliderIndex.has(collider))
      .sort((a, b) => colliderKind(a) - colliderKind(b)).map(collider => colliderIndex.get(collider)!));
    const placed = batches.map(batch => [...new Set(batch.bones.flatMap(bone => checked[this.boneIndex.get(bone)!]))]);

    const even = (count: number) => (count + 1 & ~1) * 4;
    let bytes = SPRINGS + WIND * batches.length + COMMAND * COMMANDS + 48 + bones.length * BONE + this.colliders.length * COLLIDER;
    bones.forEach((bone, i) => { bytes += bone.lengthLimitTargets.length * TARGET + even(checked[i].length); });
    batches.forEach((batch, i) => { bytes += BATCH + batch.bones.length * 8 + 2 * even(batch.bones.length) + even(placed[i].length); });
    let at = hold(this, bytes).at;
    const take = (size: number) => { const start = at; at += size; return start; };
    const list = (values: number[]) => { const start = take(even(values.length)); ints.set(values, start >> 2); return start; };

    this.springs = take(SPRINGS);
    this.windsAt = take(WIND * batches.length);
    this.commandsAt = take(COMMAND * COMMANDS);
    this.forceAt = take(48);
    this.boneAt = take(bones.length * BONE);
    this.colliderAt = take(this.colliders.length * COLLIDER);
    ints[this.springs + 4 >> 2] = this.boneAt;
    ints[this.springs + 8 >> 2] = this.colliderAt;

    this.colliders.forEach((collider, i) => {
      const o = this.colliderAt + i * COLLIDER, d = o + 16 >> 3, shape = collider.source.shape!;
      ints[o + 4 >> 2] = colliderKind(collider);
      if (shape.sphere) {
        vectorOf(shape.sphere.offset).toArray(doubles, d);
        doubles[d + 6] = Math.max(0, shape.sphere.radius ?? 0.01);
      } else if (shape.capsule) {
        vectorOf(shape.capsule.offset).toArray(doubles, d);
        vectorOf(shape.capsule.tail).toArray(doubles, d + 3);
        doubles[d + 6] = Math.max(0, shape.capsule.radius ?? 0.01);
      } else {
        doubles[d] = Math.max(0, shape.panel!.width ?? 0);
        doubles[d + 1] = Math.max(0, shape.panel!.height ?? 0);
      }
    });

    bones.forEach((bone, i) => {
      const o = this.boneAt + i * BONE, { yAngleLimit: y, zAngleLimit: z, state } = bone;
      const flags = [bone.enableLengthLimits, bone.enableAngleLimits, bone.enableCollision, bone.collideWithGround];
      ints.set(flags.map(Number), o + 16 >> 2);
      ints.set([bone.lengthLimitTargets.length, checked[i].length, take(bone.lengthLimitTargets.length * TARGET), list(checked[i]),
        Number(y !== null), Number(z !== null), 0, -1], o + 32 >> 2);
      doubles.set([y?.min ?? 0, y?.max ?? 0, z?.min ?? 0, z?.max ?? 0], o + 72 >> 3);
      bone.initialLocalRotation.toArray(doubles as unknown as number[], o + 104 >> 3);
      bone.boneAxis.toArray(doubles, o + 136 >> 3);
      bone.springForce.toArray(doubles, o + 184 >> 3);
      doubles.set([bone.radius, bone.springConstant, bone.angularStiffness, bone.bounce, bone.friction, bone.groundHeight], o + 208 >> 3);
      state.currTipPos = viewVector(this, o + 264, state.currTipPos);
      state.prevTipPos = viewVector(this, o + 288, state.prevTipPos);
      state.hitNormal = viewVector(this, o + 312, state.hitNormal);
      state.cachedPosition = viewVector(this, o + 336, state.cachedPosition);
      state.cachedMovement = viewVector(this, o + 360, state.cachedMovement);
      bone.skinAnimationLocalRotation = viewQuaternion(this, o + 384, bone.skinAnimationLocalRotation);
    });

    batches.forEach((batch, i) => {
      const o = take(BATCH), count = batch.bones.length;
      this.batchAt.set(batch.bones, o);
      const own = list(batch.bones.map(bone => this.boneIndex.get(bone)!));
      const ratios = take(count * 8);
      doubles.set(batch.bones.map(bone => ratioOf(i, bone)), ratios >> 3);
      ints.set([count, placed[i].length, own, ratios, list(batch.bones.map(bone => Number(bone.node.name.endsWith("_01")))), list(placed[i])], o >> 2);
      batch.gravity.toArray(doubles, o + 24 >> 3);
    });
  }

  // Brings the kernel up to date with what TypeScript changed since the last pass. False when it cannot run: a node that
  // the springs move does not live in the node memory.
  begin(origin: THREE.Object3D | null, colliderEnabled: (collider: Bone["colliders"][number]) => boolean): boolean {
    if (origin && !this.nodeIndex.has(origin)) this.graphVersion = -1;
    if (origin) this.origin = origin;
    if (this.graphVersion !== sceneGraphVersion() || this.mutableVersion !== unityMutableVersion()) this.link();
    if (!this.usable) return false;

    let at = this.nodesHeld.at + this.nodes.length * NODE >> 3;
    for (const i of this.loose) {
      const { quaternion, position, scale } = this.nodes[i];
      doubles[at] = quaternion.x; doubles[at + 1] = quaternion.y; doubles[at + 2] = quaternion.z; doubles[at + 3] = quaternion.w;
      doubles[at + 4] = position.x; doubles[at + 5] = position.y; doubles[at + 6] = position.z;
      doubles[at + 7] = scale.x; doubles[at + 8] = scale.y; doubles[at + 9] = scale.z;
      at += 10;
    }
    for (const node of this.bases) node.updateWorldMatrix(true, false);

    let o = this.boneAt;
    for (const bone of this.bones) {
      ints[o + 12 >> 2] = bone.enabled ? 1 : 0;
      doubles[o + 160 >> 3] = bone.springLength;
      doubles[o + 168 >> 3] = bone.stiffnessForce;
      doubles[o + 176 >> 3] = bone.dragForce;
      doubles[o + 256 >> 3] = bone.windInfluence;
      const targets = ints[o + 40 >> 2] >> 3;
      for (let i = 0; i < bone.lengthLimitTargets.length; i++) doubles[targets + 2 * i + 1] = bone.lengthLimitTargets[i].initialLength;
      o += BONE;
    }
    for (let i = 0; i < this.colliders.length; i++) {
      ints[this.colliderAt + i * COLLIDER + 8 >> 2] = colliderEnabled(this.colliders[i]) ? 1 : 0;
    }
    return true;
  }

  private link() {
    this.graphVersion = sceneGraphVersion();
    const { nodes, nodeIndex } = this;
    if (this.mutableVersion === unityMutableVersion() && nodes.length > 0 && (!this.origin || nodeIndex.has(this.origin))) {
      // The graph changed somewhere: here?
      let same = true;
      for (let i = 0; same && i < nodes.length; i++) {
        const parent = nodes[i].parent;
        same = ints[this.nodesHeld.at + i * NODE + 4 >> 2] === (parent ? nodeIndex.get(parent) ?? -2 : -1);
      }
      if (same) return;
    }
    this.mutableVersion = unityMutableVersion();
    nodes.length = 0;
    nodeIndex.clear();
    const add = (node: THREE.Object3D | null): number => {
      if (!node) return -1;
      const known = nodeIndex.get(node);
      if (known !== undefined) return known;
      add(node.parent);
      nodeIndex.set(node, nodes.length);
      return nodes.push(node) - 1;
    };
    this.bones.forEach((bone, i) => {
      const o = this.boneAt + i * BONE, targets = ints[o + 40 >> 2];
      ints[o >> 2] = add(bone.node);
      ints[o + 4 >> 2] = add(bone.node.parent);
      ints[o + 8 >> 2] = add(bone.pivotNode);
      bone.lengthLimitTargets.forEach((target, k) => { ints[targets + k * TARGET >> 2] = add(target.node); });
    });
    this.colliders.forEach((collider, i) => { ints[this.colliderAt + i * COLLIDER >> 2] = add(collider.node); });
    add(this.origin);

    const kinds = nodes.map(kindOfNode);
    this.loose = [...kinds.keys()].filter(i => kinds[i] !== 1);
    const bytes = nodes.length * NODE + this.loose.length * 80;
    if (this.nodesHeld.bytes < bytes) {
      letGo(this.nodesHeld);
      this.nodesHeld = hold(this, bytes);
    } else doubles.fill(0, this.nodesHeld.at >> 3, this.nodesHeld.at + bytes >> 3);
    const { at } = this.nodesHeld;
    let copies = at + nodes.length * NODE;
    const bases = new Set<THREE.Object3D>();
    this.usable = true;
    nodes.forEach((node, i) => {
      const o = at + i * NODE >> 2, stored = kinds[i] === 1, moves = isUnityMutableNode(node);
      const parent = node.parent ? nodeIndex.get(node.parent)! : -1;
      ints[o + 1] = parent;
      ints[o + 2] = slot(node);
      ints[o + 3] = stored ? 1 : 0;
      ints[o + 4] = moves ? 1 : 0;
      ints[o + 5] = !moves ? i : parent < 0 ? -1 : ints[(at + parent * NODE >> 2) + 5];
      if (stored) {
        ints[o] = trs.byteOffset + slot(node) * TRS * 8;
        if (parent >= 0 && kinds[parent] !== 1) bases.add(nodes[parent]);
      } else {
        ints[o] = copies;
        copies += 80;
        if (moves) this.usable = false;
      }
    });
    for (const { node } of this.colliders) if (kinds[nodeIndex.get(node)!] !== 1) bases.add(node);
    this.bases = [...bases];
    ints[this.springs >> 2] = at;
    ints[this.springs + 12 >> 2] = nodes.length;
  }

  // The passes are written down first: they run when TypeScript needs what they do (run), or as a job (submit).
  private written = 0;
  private readonly blown: { wave: number; spin: number }[] = [];

  private write(what: number, batch = 0, sums = 0, wind = 0, timeStep = 0, phaseStep = 0) {
    if (this.written === COMMANDS) this.run();
    const at = this.commandsAt + this.written++ * COMMAND, i = at >> 2;
    ints[i] = what; ints[i + 1] = sums; ints[i + 2] = batch; ints[i + 3] = wind;
    doubles[at + 16 >> 3] = timeStep; doubles[at + 24 >> 3] = phaseStep;
  }

  // The kernel numbers the world matrices that it brings up to date; no one else uses these numbers.
  private number() {
    doubles[this.springs + 24 >> 3] = counter[0];
    counter[0] += 1e5;
  }

  private readonly ended = () => {
    this.written = 0;
    for (let i = 0; i < this.blown.length; i++) {
      const o = this.windsAt + i * WIND + 72 >> 3, phases = this.blown[i];
      phases.wave = doubles[o];
      phases.spin = doubles[o + 1];
    }
    this.blown.length = 0;
  };

  run() {
    if (this.written === 0) return;
    this.number();
    kernel.spring_run(this.springs, this.commandsAt, this.commandsAt + this.written * COMMAND);
    this.ended();
  }

  submit() {
    if (this.written === 0) return;
    this.number();
    const at = nextJob() >> 2;
    ints[at] = this.springs; ints[at + 1] = this.commandsAt; ints[at + 2] = this.commandsAt + this.written * COMMAND;
    runJob(Job.Springs, this.ended);
  }

  open() { this.write(Pass.Open); }
  close() { this.write(Pass.Close); }

  // preUpdateColliders
  place(bones: readonly Bone[]) {
    this.run();
    this.number();
    kernel.spring_place(this.springs, this.batchAt.get(bones)!);
  }

  // stepManager without force providers
  step(bones: readonly Bone[], timeStep: number, sumsForces: boolean) {
    this.write(Pass.Step, this.batchAt.get(bones)!, sumsForces ? 1 : 0, 0, timeStep);
  }

  // stepManager while paused
  hold(bones: readonly Bone[]) { this.write(Pass.Hold, this.batchAt.get(bones)!); }

  // updateBoneSpringAndRotation
  stepBone(bone: Bone, deltaTime: number, force: THREE.Vector3, ratio: number, head?: THREE.Vector3) {
    this.run();
    this.number();
    force.toArray(doubles, this.forceAt >> 3);
    head?.toArray(doubles, this.forceAt + 24 >> 3);
    kernel.spring_bone(this.springs, this.boneIndex.get(bone)!, deltaTime, this.forceAt, ratio, head ? this.forceAt + 24 : 0);
  }

  // stepTimelineWind after its phase speed. False when the wind's origin moves with a spring bone.
  wind(bones: readonly Bone[], { origin, params }: Wind, phases: { wave: number; spin: number }, timeStep: number, phaseStep: number): boolean {
    if (isUnityMutableNode(origin) || this.blown.length === this.batchAt.size) this.run();
    if (isUnityMutableNode(origin)) return false;
    const at = this.windsAt + this.blown.length * WIND, o = at >> 3;
    doubles[o] = params.weight; doubles[o + 1] = params.strength; doubles[o + 2] = params.period; doubles[o + 3] = params.spinPeriod;
    doubles[o + 4] = params.peakDistance; doubles[o + 5] = params.amplitude; doubles[o + 6] = params.additionalWindAngle;
    doubles[o + 7] = params.additionalWindStrength; doubles[o + 8] = params.rootBoneInfluence;
    doubles[o + 9] = phases.wave; doubles[o + 10] = phases.spin;
    ints[at + 88 >> 2] = this.nodeIndex.get(origin)!;
    this.write(Pass.Wind, this.batchAt.get(bones)!, 0, at, timeStep, phaseStep);
    this.blown.push(phases);
    return true;
  }

}
