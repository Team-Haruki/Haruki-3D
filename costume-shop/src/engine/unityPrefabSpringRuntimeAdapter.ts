import * as THREE from "three";
import { sceneGraphVersion } from "./gl/sceneGraphVersion.js";
import { sortSpringBones } from "./utjSpringOrder";
import { SpringKernel } from "./springKernel";
import {
applyUtjLengthLimits,
cacheUtjSpringBonePosition,
checkUtjCollisions,
checkUtjGroundCollision,
computeAnimatedTipPosition,
computeUtjLocalRotation,
constrainUtjAngleLimit,
createUtjSpringBoneState,
updateUtjSpring,
type UtjAngleLimit,
type UtjCollider,
type UtjColliderCheckTrace,
type UtjLengthLimitTarget,
type UtjSpringBoneState,
} from "./utjSpringBoneRuntime";
import {
addSpringVector,normalizeSpringVector,rotateSpringVector,scaleSpringVector,springVectorDot,springVectorLength,subtractSpringVector,
} from "./utjSpringMath";
import type {
UtjSpringBoneRuntimeSnapshot,
UtjSpringBoneTraceSnapshot
} from "./springRuntimeTypes";
import {
convertUnityAxisToThree,
getUnityWorldQuaternion,
lerpUnityQuaternionFloat32,
normalizeUnityLocalQuaternion,
getUnityWorldPosition,
unityTransformChain,
inverseUnityTransformPoint,
registerUnityMutableNodes,
openUnityTransformPass,
closeUnityTransformPass,
passUnityWorldMatrix,
transformUnityDirectionToWorld,
rotateUnityVectorFloat32,
convertUnityDirectionToThree,
readUnityVector3,
type UnityVectorLike,
} from "./unityCoordinateConversion";

type UnknownRecord = Record<string, unknown>;
type VectorLike = UnityVectorLike;
type RuntimeColliderBindingDiagnostic = UtjSpringBoneRuntimeSnapshot["bindingDiagnostics"][number];
type RuntimeTraceEvent = UtjSpringBoneTraceSnapshot["events"][number];
type RuntimeColliderTraceSnapshot = RuntimeTraceEvent["collisionChecks"][number];

type RuntimeUnitySetup0414 = {
  version?: string | number;
  prefabGraphs?: RuntimePrefabGraph[];
  rootSelectionProfile?: {
    defaultBodyRoot?: string;
  } | null;
  activeRootProfile?: {
    defaultBodyRoot?: string;
    activeRoots?: string[];
  } | null;
  managers?: RuntimeManagerSource[];
  bones?: RuntimeBoneSource[];
  colliders?: RuntimeColliderSource[];
  colliderBindings?: RuntimeColliderBindingSource[];
  bindingDecisions?: RuntimeBindingDecisionSource[];
  managerColliderCaches?: RuntimeManagerColliderCacheSource[];
};

type RuntimePrefabGraph = {
  transforms?: RuntimePrefabTransform[];
  monoBehaviours?: RuntimePrefabMonoBehaviour[];
};

type RuntimePrefabTransform = {
  pathId?: number;
  name?: string | null;
  transformPath?: string | null;
  parentPathId?: number | null;
  childPathIds?: number[];
  localPosition?: VectorLike | null;
  runtimePartIndex?: number;
};

type RuntimePrefabMonoBehaviour = {
  pathId?: number;
  scriptName?: string;
  name?: string | null;
  transformPath?: string | null;
  enabled?: boolean;
  runtimePartIndex?: number;
};

type RuntimeManagerSource = {
  partKind?: string;
  runtimePartIndex?: number;
  runtimePartType?: string;
  pathId?: number;
  nodeName?: string | null;
  nodePath?: string | null;
  poseRoot?: string | null;
  activeSelf?: boolean;
  activeInHierarchy?: boolean;
  enabled?: boolean;
  automaticUpdates?: boolean;
  enableLengthLimits?: boolean;
  enableAngleLimits?: boolean;
  enableCollision?: boolean;
  collideWithGround?: boolean;
  groundHeight?: number;
  isSumOfForcesOnBone?: boolean;
  isPaused?: boolean;
  dynamicRatio?: number;
  simulationFrameRate?: number;
  slowMotionScale?: number;
  bounce?: number;
  friction?: number;
  animatedBoneNames?: string[];
  rawGravity?: VectorLike | null;
  forceProviders?: RuntimeForceProviderSource[];
  bonePathIds?: number[];
};

type RuntimeForceProviderSource = {
  sourcePathId?: number;
  scriptName?: string;
  nodeName?: string | null;
  nodePath?: string | null;
  activeSelf?: boolean | null;
  activeInHierarchy?: boolean | null;
  springManagerPathId?: number | null;
  runtimePartIndex?: number;
  raw?: UnknownRecord | null;
};

type RuntimeBoneSource = {
  partKind?: string;
  runtimePartIndex?: number;
  runtimePartType?: string;
  pathId?: number;
  nodeName?: string | null;
  nodePath?: string | null;
  poseRoot?: string | null;
  activeSelf?: boolean;
  activeInHierarchy?: boolean;
  enabled?: boolean;
  pivotNodeName?: string | null;
  pivotNodePath?: string | null;
  pivotSourcePathId?: number | null;
  hitRadius?: number;
  dragForce?: number;
  rawStiffnessForce?: number | null;
  rawDragForce?: number | null;
  rawSpringForce?: VectorLike | null;
  rawWindInfluence?: number | null;
  rawAngularStiffness?: number | null;
  rawSpringConstant?: number | null;
  colliderFlag?: number;
  directColliderPathIds?: number[];
  rawBoneAxis?: VectorLike | number[] | null;
  boneAxis?: VectorLike | number[] | null;
  lengthLimitTargets?: RuntimeLengthLimitTargetSource[];
  rawAngleLimits?: {
    y?: RuntimeAngleLimitSource | null;
    z?: RuntimeAngleLimitSource | null;
  } | null;
};

type RuntimeLengthLimitTargetSource = {
  nodeName?: string | null;
  nodePath?: string | null;
  sourcePathId?: number;
  runtimePartIndex?: number;
  // The original part builder (original/partSpring.ts) writes the transform reference as name / path / pathId.
  name?: string | null;
  path?: string | null;
  pathId?: number;
};

type RuntimeAngleLimitSource = {
  active?: boolean;
  min?: number | null;
  max?: number | null;
};

type RuntimeColliderSource = {
  index?: number;
  partKind?: string;
  runtimePartIndex?: number;
  runtimePartType?: string;
  pathId?: number;
  scriptName?: string;
  nodeName?: string | null;
  nodePath?: string | null;
  poseRoot?: string | null;
  enabled?: boolean;
  linkedRendererEnabled?: boolean | null;
  linkedRenderer?: { pathId?: number | null; path?: string | null };
  shape?: RuntimeColliderShape | null;
};

type RuntimeColliderShape = {
  sphere?: {
    offset?: number[];
    radius?: number;
  } | null;
  capsule?: {
    offset?: number[];
    radius?: number;
    tail?: number[];
  } | null;
  panel?: {
    width?: number;
    height?: number;
  } | null;
};

type RuntimeColliderBindingSource = {
  sourceKind?: string | null;
  partKind?: string;
  sourceSpringBonePathId?: number;
  colliderFlag?: number | null;
  collidersByRoot?: Record<string, number[]> | null;
  defaultRoot?: string | null;
  sourceColliderPathIds?: number[];
  colliders?: number[];
};

type RuntimeBindingDecisionSource = {
  sourceKind?: string | null;
  sourceSpringBonePathId?: number;
  colliderFlag?: number | null;
  candidateRoots?: Record<string, number[]> | null;
  defaultRoot?: string | null;
  selectedColliderIndexes?: number[];
};

type RuntimeManagerColliderCacheSource = {
  managerPathId?: number;
  managerNodeName?: string | null;
  managerNodePath?: string | null;
  sourcePoseRoot?: string | null;
  runtimeRoot?: string | null;
  sphereColliderIndexes?: number[];
  capsuleColliderIndexes?: number[];
  panelColliderIndexes?: number[];
};

type NodeResolution = {
  nodeByPath: Map<string, THREE.Object3D>;
  nodeByPartPath: Map<string, THREE.Object3D>;
  canonicalNodeByPath: Map<string, THREE.Object3D>;
};

type PrefabGraphIndex = {
  transformByPathId: Map<number, RuntimePrefabTransform>;
  transformByPath: Map<string, RuntimePrefabTransform>;
  transformByPartPath: Map<string, RuntimePrefabTransform>;
  pivotTransformPathIds: Set<number>;
  pivotTransformPaths: Set<string>;
};

type RuntimeManagerColliderCacheBinding = {
  source: RuntimeManagerColliderCacheSource;
  colliderIndexes: Set<number>;
};

type RuntimeCollider = {
  source: RuntimeColliderSource;
  node: THREE.Object3D;
  componentEnabled: boolean;
  linkedRenderer: THREE.Object3D | null;
};

type RuntimeColliderBinding = {
  colliders: RuntimeCollider[];
  diagnostics: RuntimeColliderBindingDiagnostic[];
};

type RuntimeSpringComponentIndex = {
  hasComponentMetadata: boolean;
  pathIds: ReadonlySet<number>;
  partPaths: ReadonlySet<string>;
};

type RuntimeTailBindingDiagnostic = {
  mode: "fallback" | "singleChild" | "averageChildren";
  childCount: number;
  childNames: string[];
  childPaths: string[];
  childSources: RuntimePrefabTransform[];
  tailPosition: THREE.Vector3;
};

type RuntimeLengthLimitTarget = {
  node: THREE.Object3D;
  initialLength: number;
};

type LastCollisionInfo = {
  kind: string;
  name: string | null;
  path: string | null;
  sourcePathId: number | null;
  hitNormal: THREE.Vector3;
};

type RuntimeBone = {
  managerPathId: number | null;
  runtimePartIndex: number | null;
  runtimePartType: string | null;
  springName: string;
  sourceBoneName: string | null;
  sourceBonePath: string | null;
  sourceBonePathId: number | null;
  pivotSourceName: string | null;
  pivotSourcePath: string | null;
  pivotResolvedPath: string | null;
  tailBinding: RuntimeTailBindingDiagnostic;
  automaticUpdates: boolean;
  enabled: boolean;
  enableLengthLimits: boolean;
  enableAngleLimits: boolean;
  enableCollision: boolean;
  collideWithGround: boolean;
  groundHeight: number;
  isSumOfForcesOnBone: boolean;
  isPaused: boolean;
  gravity: THREE.Vector3;
  forceProviders: RuntimeForceProvider[];
  node: THREE.Object3D;
  state: UtjSpringBoneState;
  // Where Initialize put the tip: the prefab's own pose, before the first placement.
  spawnTip: THREE.Vector3;
  initialLocalRotation: THREE.Quaternion;
  initialLocalScale: THREE.Vector3;
  skinAnimationLocalRotation: THREE.Quaternion;
  boneAxis: THREE.Vector3;
  boneAxisSource: RuntimeBoneAxisSource;
  springLength: number;
  dynamicRatio: number;
  isAnimated: boolean;
  simulationFrameRate: number;
  slowMotionScale: number;
  bounce: number;
  friction: number;
  radius: number;
  stiffnessForce: number;
  dragForce: number;
  windInfluence: number;
  originalStiffnessForce: number;
  originalDragForce: number;
  originalWindInfluence: number;
  springForce: THREE.Vector3;
  springConstant: number;
  lengthLimitTargets: RuntimeLengthLimitTarget[];
  angularStiffness: number;
  pivotNode: THREE.Object3D | null;
  yAngleLimit: UtjAngleLimit | null;
  zAngleLimit: UtjAngleLimit | null;
  colliders: RuntimeCollider[];
  colliderBindingDiagnostics: RuntimeColliderBindingDiagnostic[];
  lastCollisionStatus: number;
  lastCollisionInfo: LastCollisionInfo | null;
  lastAngleLimitApplied: boolean;
  // The last step ran in the spring kernel, which has these three (reportKernelSteps).
  steppedByKernel: boolean;
};

type RuntimeForceProvider = RuntimeForceVolume | RuntimeWindVolume | RuntimeWindVolumeOneSelf;

type RuntimeForceProviderBase = {
  sourcePathId: number | null;
  node: THREE.Object3D;
  springManagerPathId: number | null;
};

type RuntimeForceVolume = RuntimeForceProviderBase & {
  kind: "ForceVolume";
  strength: number;
};

type RuntimeWindVolume = RuntimeForceProviderBase & {
  kind: "WindVolume";
  weight: number;
  strength: number;
  period: number;
  positionalMultiplier: number;
  timeFactor: number;
  offsetVector: THREE.Vector3;
};

type RuntimeWindVolumeOneSelf = RuntimeForceProviderBase & {
  kind: "WindVolumeOneSelf";
  isActive: boolean;
  dynamicRatio: number;
  simulationFrameRate: number;
  weight: number;
  strength: number;
  period: number;
  currentTime: number;
  spinPeriod: number;
  spinTime: number;
  amplitude: number;
  peakDistance: number;
  additionalWindAngle: number;
  additionalWindStrength: number;
};

type SpringTimelineForces = {
  stiffnessForce?: number | null;
  dragForce?: number | null;
  windInfluence?: number | null;
};

export type SpringTimelineWind = {
  weight: number;
  rootBoneInfluence: number;
  strength: number;
  period: number;
  spinPeriod: number;
  periodRandomness: number;
  amplitude: number;
  peakDistance: number;
  additionalWindStrength: number;
  additionalWindAngle: number;
};

export type SpringTimelineControl = SpringTimelineForces & {
  managerEnabled?: Record<number, boolean>;
  slowMotionScale?: number | null;
  hipSlowMotionScale?: number | null;
  paused?: boolean | null;
  active?: boolean | null;
  parts?: Record<"hip" | "neck", SpringTimelineForces> | null;
  wind?: { origin: THREE.Object3D; params: SpringTimelineWind } | null;
};

type RuntimeManagerBatch = {
  node?: THREE.Object3D | null;
  source: RuntimeManagerSource;
  bones: RuntimeBone[];
  animatedBones: Set<RuntimeBone>;
  gravity: THREE.Vector3;
  forceProviders: RuntimeForceProvider[];
  slowMotionScale: number;
  isPaused: boolean;
  enabled: boolean;
  warmStart: boolean;
  part: "hip" | "neck" | null;
  windPhases: { noise1: number; noise2: number; noise3: number; wave: number; spin: number };
  timelineWindOwnsUpdate: boolean;
};

type RuntimeBoneAxisSource =
  | "computed-local-tip"
  | "fallback-local-tip";

const f = Math.fround;
const WIND_TAU = f(2 * Math.PI);
const UNITY_MATHF_EPSILON = 1.401298464324817e-45;
const UNITY_RIGHT_LOCAL = convertUnityAxisToThree("right");

const NO_WIND_PROVIDERS: readonly RuntimeWindVolumeOneSelf[] = [];
const NO_WIND_MANAGERS: ReadonlyMap<number | null, boolean> = new Map();

export class UnityPrefabSpringRuntime {
  private readonly externalForce = new THREE.Vector3(0, 0, 0);
  private readonly parentRotation = new THREE.Quaternion();
  private readonly boneRotation = new THREE.Quaternion();
  private readonly radiusVector = new THREE.Vector3();
  private readonly headPosition = new THREE.Vector3();
  private readonly localRotation = new THREE.Quaternion();
  private readonly colliderLocalToWorld = new THREE.Matrix4();
  private readonly colliderWorldToLocal = new THREE.Matrix4();
  private readonly frameColliderCache = new Map<RuntimeCollider, UtjCollider>();
  private readonly angleVector = new THREE.Vector3();
  private readonly debugAnimatedTip = new THREE.Vector3();
  private readonly providerForce = new THREE.Vector3();
  private readonly providerRotation = new THREE.Quaternion();
  private readonly providerWorldToLocal = new THREE.Matrix4();
  private readonly waveAxis = new THREE.Vector3();
  private readonly providerRight = new THREE.Vector3();
  private readonly providerUp = new THREE.Vector3();
  private readonly mainWindDirection = new THREE.Vector3();
  private readonly localBonePosition = new THREE.Vector3();
  private readonly windBonePosition = new THREE.Vector3();
  private readonly additionalDirection = new THREE.Vector3();
  private traceFilters: string[] = [];
  private traceMaxEvents = 240;
  private traceSequence = 0;
  private updateManagerPathId: number | null = null;
  private timelineWind: SpringTimelineControl["wind"] = null;
  private characterMeshesVisible = true;
  private readonly traceEvents: RuntimeTraceEvent[] = [];
  // Runs the steps in WebAssembly, except while bones are traced; null outside update and settleCurrentPose.
  private readonly springKernel: SpringKernel<RuntimeBone>;
  private kernel: SpringKernel<RuntimeBone> | null = null;

  private readonly automaticOrder: readonly RuntimeManagerBatch[];

  private constructor(
    private readonly bones: RuntimeBone[],
    private readonly managerBatches: RuntimeManagerBatch[],
  ) {
    // ModelUtility.CreateCharacterModelPartsGroup (0x505aa08) loads face
    // before body. Neck registers before Hip, even though combining the
    // hierarchy puts Hip first in GetComponentsInChildren. Both managers
    // integrate the same hair tips. Preserve hierarchy order for binding,
    // Initialize and CalmDownSpringBone, and registration order for LateUpdate.
    this.automaticOrder = managerBatches;
    // Only the spring bones and what hangs below them move during an update (unityCoordinateConversion passes).
    registerUnityMutableNodes(bones.map(bone => bone.node));
    const placed = new Set<THREE.Object3D>();
    for (const bone of bones) {
      for (const start of [bone.node, bone.pivotNode, ...bone.lengthLimitTargets.map(t => t.node), ...bone.colliders.map(c => c.node)]) {
        for (let node: THREE.Object3D | null = start; node && !placed.has(node); node = node.parent) placed.add(node);
      }
    }
    this.springKernel = new SpringKernel(bones, managerBatches, (batch, bone) => this.getDynamicRatio(managerBatches[batch], bone),
      value => vectorFromUnity(value as VectorLike));
  }

  static fromPjskRuntimeExtension(
    extension: unknown,
    root: THREE.Object3D,
  ): UnityPrefabSpringRuntime | null {
    const setup = readRuntimeUnitySetup0414(extension);
    if (!setup) {
      return null;
    }

    root.updateMatrixWorld(true);
    const resolution = buildNodeResolution(root);
    const graphIndex = buildPrefabGraphIndex(setup);
    const missingNodes: string[] = [];
    const activeRoots = buildActiveRootSet(setup);
    const colliderByIndex = buildRuntimeColliders(setup, resolution, missingNodes, activeRoots);
    const bindingByBonePathId = buildColliderBindingMap(setup);
    const decisionByBonePathId = buildBindingDecisionMap(setup);
    const managerCacheByPathId = buildManagerColliderCacheMap(setup, colliderByIndex);
    const boneByPathId = buildBoneMap(setup);
    const springComponents = buildRuntimeSpringComponentIndex(setup);
    const boneByNode = new Map<THREE.Object3D, RuntimeBone>();
    const sourceByNode = new Map<THREE.Object3D, RuntimeBoneSource>();
    const forceProviderCache = new Map<string, RuntimeForceProvider>();
    const nodeOrder = new Map<THREE.Object3D, number>();
    root.traverse(node => nodeOrder.set(node, nodeOrder.size));
    const sourceNodes = new Map<RuntimeBoneSource, THREE.Object3D | null>();
    for (const sourceBone of boneByPathId.values()) {
      sourceNodes.set(sourceBone, resolveNodeForPart(resolution, sourceBone.nodePath, sourceBone.runtimePartIndex));
    }
    const managerEntries = (setup.managers ?? [])
      .filter(manager => isRuntimePathActive(manager.nodePath ?? manager.poseRoot, activeRoots))
      .map(source => ({ source, node: resolveNodeForPart(resolution, source.nodePath, source.runtimePartIndex), nodes: [] as THREE.Object3D[] }))
      .sort((a, b) => (nodeOrder.get(a.node!) ?? 0) - (nodeOrder.get(b.node!) ?? 0));

    for (const entry of managerEntries) {
      const manager = entry.source;
      const forceProviders = resolveForceProviders(resolution, manager, forceProviderCache);
      // FindSpringBones runs after ModelCombineSetup. A parent manager includes
      // nested managers' bones; per-part exported lists alone lose those calls.
      // Legacy inputs without a resolvable manager transform retain their list.
      const sources = entry.node
        ? [...sourceNodes].filter(([source, node]) => node
          ? isNodeWithin(node, entry.node!)
          : source.pathId !== undefined && manager.bonePathIds?.includes(source.pathId))
          .sort((a, b) => (nodeOrder.get(a[1]!) ?? Infinity) - (nodeOrder.get(b[1]!) ?? Infinity))
          .map(([source]) => source)
        : (manager.bonePathIds ?? []).map(id => boneByPathId.get(id));
      for (const sourceBone of sources) {
        if (!sourceBone || !isRuntimePathActive(sourceBone.nodePath, activeRoots)) {
          continue;
        }
        const bonePathId = sourceBone.pathId;
        if (!isVerifiedRuntimeSpringBone(sourceBone, springComponents)) {
          continue;
        }
        const node = sourceNodes.get(sourceBone);
        if (!node) {
          missingNodes.push(sourceBone.nodePath ?? sourceBone.nodeName ?? `bone:${bonePathId}`);
          continue;
        }
        entry.nodes.push(node);
        sourceByNode.set(node, sourceBone);
        const tailBinding = computeUnityPrefabChildPosition(sourceBone, node, graphIndex, resolution);
        const pivotNode = resolveNodeForPart(resolution, sourceBone.pivotNodePath, sourceBone.runtimePartIndex);
        const colliderBinding = resolveColliderBinding(
          setup,
          manager,
          sourceBone,
          bonePathId !== undefined ? bindingByBonePathId.get(bonePathId) : undefined,
          bonePathId !== undefined ? decisionByBonePathId.get(bonePathId) : undefined,
          manager.pathId !== undefined ? managerCacheByPathId.get(manager.pathId) : undefined,
          colliderByIndex
        );
        const runtimeBone = createRuntimeBone(
          manager, sourceBone, node, tailBinding, pivotNode,
          resolveLengthLimitTargets(resolution, sourceBone), forceProviders, colliderBinding
        );
        // The last native Initialize(manager) owns constraint settings, while
        // every manager's update list references this same physical bone state.
        if (runtimeBone) boneByNode.set(node, runtimeBone);
      }
    }
    const bones = [...boneByNode.values()];
    bones.sort((a, b) => getObjectDepth(a.node) - getObjectDepth(b.node));
    const managerBatches = managerEntries.map((entry): RuntimeManagerBatch => {
      const members = sortSpringBones([...new Set(entry.nodes)].map(node => boneByNode.get(node)!),
        bone => getObjectDepth(bone.node));
      const name = entry.source.nodeName ?? "";
      const part = name === "Neck" ? "neck" : name === "Hip" ? "hip" : null;
      return {
        source: entry.source, node: entry.node, bones: members,
        animatedBones: new Set(members.filter(bone => isBoneAnimated(sourceByNode.get(bone.node)!, bone.node, entry.source))),
        gravity: vectorFromUnity(entry.source.rawGravity),
        forceProviders: resolveForceProviders(resolution, entry.source, forceProviderCache),
        slowMotionScale: readFiniteNumber(entry.source.slowMotionScale) ?? 1,
        isPaused: entry.source.isPaused === true,
        enabled: entry.source.enabled !== false,
        warmStart: false,
        part, windPhases: { noise1: 0, noise2: 0, noise3: 0, wave: 0, spin: 0 }, timelineWindOwnsUpdate: false,
      };
    });
    return bones.length > 0
      ? new UnityPrefabSpringRuntime(bones, managerBatches)
      : null;
  }

  getControlledTrackNodeNames(): Set<string> {
    return new Set(this.bones.map((bone) => bone.node.name).filter(Boolean));
  }

  // The timeline can override all bones, or the hip and neck manager groups independently.
  // passing: another call follows before the bones move; the wind phases need the groups only.
  setTimelineControl(control: SpringTimelineControl, passing = false): void {
    this.timelineWind = control.wind;
    for (const [index, batch] of this.managerBatches.entries()) {
      const enabled = control.active ?? control.managerEnabled?.[index] ?? batch.source.enabled !== false;
      batch.warmStart = enabled && (batch.warmStart || (control.active === true && !batch.enabled));
      batch.enabled = enabled;
      const scale = batch.part === "hip" ? control.hipSlowMotionScale ?? control.slowMotionScale : control.slowMotionScale;
      batch.slowMotionScale = finiteOverride(scale, readFiniteNumber(batch.source.slowMotionScale) ?? 1);
      batch.isPaused = control.paused ?? batch.source.isPaused === true;
      if (!batch.part || passing) continue;
      const forces = control.parts?.[batch.part] ?? control;
      for (const bone of batch.bones) {
        this.overrideTimelineForces(bone, forces);
        bone.slowMotionScale = batch.slowMotionScale;
        bone.isPaused = batch.isPaused;
      }
    }
  }

  private overrideTimelineForces(bone: RuntimeBone, force: SpringTimelineForces) {
    bone.stiffnessForce = finiteOverride(force.stiffnessForce, bone.originalStiffnessForce);
    bone.dragForce = finiteOverride(force.dragForce, bone.originalDragForce);
    bone.windInfluence = finiteOverride(force.windInfluence, bone.originalWindInfluence);
  }

  // UTJ managers run first. A timeline wind provider can take over a manager's
  // integration in its own LateUpdate, using the colliders cached by the managers.
  // deferred: finishJobs ends the update.
  update(deltaTime: number, paused = false, characterMeshesVisible = true, deferred = false): void {
    this.characterMeshesVisible = characterMeshesVisible;
    this.beginKernel();
    openUnityTransformPass();
    this.kernel?.open();
    try { this.updatePass(deltaTime, paused); }
    finally {
      closeUnityTransformPass();
      this.kernel?.close();
      if (deferred) this.kernel?.submit();
      else this.kernel?.run();
      this.kernel = null;
    }
  }

  private beginKernel() {
    const usable = this.traceFilters.length === 0 &&
      this.springKernel.begin(this.timelineWind?.origin ?? null, collider => this.isColliderEnabled(collider));
    this.kernel = usable ? this.springKernel : null;
    for (const bone of this.bones) bone.steppedByKernel = usable;
  }

  private updatePass(deltaTime: number, paused: boolean): void {
    const windProviders = this.collectWindVolumeOneSelfProviders();
    const legacyWindManagers = windProviders.length
      ? new Map(windProviders.map(provider => [provider.springManagerPathId, provider.isActive])) : NO_WIND_MANAGERS;
    for (const batch of this.automaticOrder) {
      const id = readFiniteNumber(batch.source.pathId);
      const active = batch.enabled && batch.source.automaticUpdates !== false;
      const sumsForces = !batch.timelineWindOwnsUpdate &&
        (legacyWindManagers.get(id) === false || batch.source.isSumOfForcesOnBone !== false);
      if (batch.warmStart) {
        batch.warmStart = false;
        const rate = readFiniteNumber(batch.source.simulationFrameRate) ?? 60;
        for (let i = 0; i < rate; i++) this.stepManager(batch, deltaTime, paused, sumsForces);
      }
      if (active) this.stepManager(batch, deltaTime, paused, sumsForces && legacyWindManagers.get(id) !== true);
    }

    for (const batch of this.managerBatches) {
      if (!batch.part) continue;
      if (!this.timelineWind) batch.timelineWindOwnsUpdate = false;
      else if (!paused && !batch.isPaused) {
        batch.timelineWindOwnsUpdate = true;
        this.stepTimelineWind(batch, deltaTime, this.timelineWind);
      }
    }

    if (paused) return;
    for (const provider of windProviders) {
      if (provider.isActive && !(this.timelineWind && this.managerBatches.some(batch =>
        batch.part && batch.source.pathId === provider.springManagerPathId))) {
        this.updateWindVolumeOneSelfLateUpdate(provider, deltaTime);
      }
    }
  }

  private stepManager(batch: RuntimeManagerBatch, deltaTime: number, paused: boolean, sumsForces: boolean) {
    this.updateManagerPathId = readFiniteNumber(batch.source.pathId);
    const { kernel } = this;
    if (paused || batch.isPaused) {
      if (kernel) return kernel.hold(batch.bones);
      for (const bone of batch.bones) {
        if (!bone.enabled) continue;
        getUnityWorldQuaternion(bone.node.parent, this.parentRotation);
        getUnityWorldPosition(bone.node, this.headPosition);
        this.applyBoneRotation(bone, this.getDynamicRatio(batch, bone));
      }
      return;
    }

    const timeStep = calcUtjManagerTimeStep(deltaTime, readFiniteNumber(batch.source.simulationFrameRate) ?? 60, batch.slowMotionScale);
    if (kernel && batch.forceProviders.length === 0) return kernel.step(batch.bones, timeStep, sumsForces);
    this.preUpdateColliders(batch.bones);
    if (!sumsForces) return;
    for (const bone of batch.bones) {
      if (!bone.enabled) continue;
      this.computeExternalForce(bone, deltaTime, batch);
      this.updateBoneSpringAndRotation(bone, timeStep, this.externalForce, this.getDynamicRatio(batch, bone));
    }
  }

  private getDynamicRatio(batch: RuntimeManagerBatch, bone: RuntimeBone) {
    return batch.animatedBones.has(bone) ? readFiniteNumber(batch.source.dynamicRatio) ?? 0.5 : 1;
  }

  private stepTimelineWind(batch: RuntimeManagerBatch, deltaTime: number, wind: NonNullable<SpringTimelineControl["wind"]>) {
    const timeStep = f(f(deltaTime) * f(batch.slowMotionScale));
    const phaseStep = f(timeStep * updateWindPhaseSpeed(batch.windPhases, wind.params.periodRandomness, timeStep));
    this.updateManagerPathId = readFiniteNumber(batch.source.pathId);
    if (this.kernel?.wind(batch.bones, wind, batch.windPhases, timeStep, phaseStep)) return;

    getUnityWorldQuaternion(wind.origin, this.providerRotation);
    for (const bone of batch.bones) {
      // The bone's position serves the wind and the spring update: no transform moves in between.
      getUnityWorldPosition(bone.node, this.windBonePosition);
      // The provider iterates its cached spring list, including disabled bones.
      const force = this.computeTimelineWind(wind, batch.windPhases, bone, phaseStep, this.windBonePosition);
      if (bone.node.name.endsWith("_01")) scaleSpringVector(force, wind.params.rootBoneInfluence);
      addSpringVector(this.externalForce.copy(batch.gravity), force);
      this.updateBoneSpringAndRotation(bone, timeStep, this.externalForce, this.getDynamicRatio(batch, bone),
        this.windBonePosition);
    }
  }

  private computeTimelineWind(wind: NonNullable<SpringTimelineControl["wind"]>,
    phase: RuntimeManagerBatch["windPhases"], bone: RuntimeBone, step: number, bonePosition: THREE.Vector3) {
    const { params, origin } = wind;
    const strength = f(params.weight * params.strength);
    if (!(strength > f(0.0001)) || !(params.period > f(0.001))) return this.providerForce.set(0, 0, 0);
    phase.wave = advanceWindPhase(phase.wave, step, params.period);
    rotateSpringVector(this.waveAxis.set(0, 1, 0), this.providerRotation);
    if (Math.abs(params.spinPeriod) > f(0.001)) {
      phase.spin = advanceWindPhase(phase.spin, step, params.spinPeriod);
      const angle = f(f(phase.spin * WIND_TAU) / params.spinPeriod);
      rotateSpringVector(this.providerRight.set(-1, 0, 0), this.providerRotation);
      scaleSpringVector(this.waveAxis, f(Math.sin(angle)));
      addSpringVector(this.waveAxis, scaleSpringVector(this.providerRight, f(Math.cos(angle))));
    }

    // getUnityWorldPosition(bone.node), formed by the caller.
    inverseUnityTransformPoint(origin, this.localBonePosition.copy(bonePosition));
    const positionalMultiplier = f(WIND_TAU / Math.max(params.peakDistance, f(0.0001)));
    const localX = f(-this.localBonePosition.x * positionalMultiplier);
    const localZ = f(this.localBonePosition.z * positionalMultiplier);
    const positionalFactor = f(f(Math.sin(localX)) + f(Math.cos(localZ)));
    const wave = f(Math.sin(f(f(f(phase.wave * WIND_TAU) / params.period) + positionalFactor)));
    scaleSpringVector(scaleSpringVector(this.waveAxis, params.amplitude), wave);
    rotateSpringVector(this.providerForce.set(0, 0, 1), this.providerRotation);
    normalizeSpringVector(addSpringVector(this.providerForce, this.waveAxis));
    scaleSpringVector(this.providerForce, strength);

    const halfAngle = f(f(params.additionalWindAngle * f(Math.PI / 180)) * 0.5);
    const rotation = new THREE.Quaternion(0, -f(Math.sin(halfAngle)), 0, f(Math.cos(halfAngle)));
    normalizeSpringVector(rotateSpringVector(this.additionalDirection.set(0, 0, 1), rotation));
    scaleSpringVector(this.additionalDirection, f(params.weight * params.additionalWindStrength));
    return scaleSpringVector(addSpringVector(this.providerForce, this.additionalDirection), bone.windInfluence);
  }

  private collectWindVolumeOneSelfProviders(): readonly RuntimeWindVolumeOneSelf[] {
    if (this.managerBatches.every(batch => !batch.forceProviders.length)) return NO_WIND_PROVIDERS;
    const providers = new Set<RuntimeWindVolumeOneSelf>();
    for (const batch of this.managerBatches) {
      for (const provider of batch.forceProviders) {
        if (provider.kind === "WindVolumeOneSelf") {
          providers.add(provider);
        }
      }
    }
    return [...providers];
  }

  private updateWindVolumeOneSelfLateUpdate(
    provider: RuntimeWindVolumeOneSelf,
    deltaTime: number
  ): void {
    if (provider.springManagerPathId === null) {
      return;
    }
    const dt = provider.simulationFrameRate > 0 ? 1 / provider.simulationFrameRate : deltaTime;
    const batch = this.managerBatches.find(batch => batch.source.pathId === provider.springManagerPathId);
    if (!batch || !batch.enabled || batch.source.automaticUpdates === false || batch.isPaused) return;
    this.updateManagerPathId = provider.springManagerPathId;
    this.preUpdateColliders(batch.bones);
    for (const bone of batch.bones) {
      if (!bone.enabled) {
        continue;
      }
      this.computeWindVolumeOneSelfForce(provider, bone, deltaTime);
      this.externalForce.copy(batch.gravity).add(this.providerForce);
      this.updateBoneSpringAndRotation(
        bone,
        dt,
        this.externalForce,
        batch.animatedBones.has(bone) ? provider.dynamicRatio : 1
      );
    }
  }

  private computeExternalForce(bone: RuntimeBone, deltaTime: number, batch: RuntimeManagerBatch): THREE.Vector3 {
    this.externalForce.copy(batch.gravity);
    for (const provider of batch.forceProviders) {
      addSpringVector(this.externalForce, this.computeForceProvider(provider, bone, deltaTime));
    }
    return this.externalForce;
  }

  private computeForceProvider(
    provider: RuntimeForceProvider,
    bone: RuntimeBone,
    deltaTime: number
  ): THREE.Vector3 {
    if (provider.kind === "ForceVolume") {
      provider.node.updateWorldMatrix(true, false);
      getUnityWorldQuaternion(provider.node, this.providerRotation);
      return this.providerForce
        .set(0, 0, 1)
        .applyQuaternion(this.providerRotation)
        .multiplyScalar(provider.strength);
    }
    if (provider.kind === "WindVolume") {
      return this.computeWindVolume(provider, bone);
    }
    return this.computeWindVolumeOneSelfForce(provider, bone, deltaTime);
  }

  private computeWindVolume(provider: RuntimeWindVolume, bone: RuntimeBone): THREE.Vector3 {
    const baseStrength = provider.weight * provider.strength;
    if (baseStrength <= UNITY_MATHF_EPSILON || provider.period <= 0.001) {
      return this.providerForce.set(0, 0, 0);
    }
    provider.node.updateWorldMatrix(true, false);
    getUnityWorldQuaternion(provider.node, this.providerRotation);
    bone.node.getWorldPosition(this.localBonePosition).applyMatrix4(
      this.providerWorldToLocal.copy(provider.node.matrixWorld).invert()
    );
    const unityLocalBoneX = -this.localBonePosition.x;
    const wave = Math.sin(
      provider.timeFactor +
      Math.sin(unityLocalBoneX * provider.positionalMultiplier) +
      Math.cos(this.localBonePosition.z * provider.positionalMultiplier)
    );
    return this.providerForce
      .set(0, 0, 1)
      .applyQuaternion(this.providerRotation)
      .addScaledVector(provider.offsetVector, wave)
      .normalize()
      .multiplyScalar(baseStrength * bone.windInfluence);
  }

  private computeWindVolumeOneSelfForce(
    provider: RuntimeWindVolumeOneSelf,
    bone: RuntimeBone,
    deltaTime: number
  ): THREE.Vector3 {
    const baseStrength = provider.weight * provider.strength;
    if (baseStrength <= UNITY_MATHF_EPSILON || provider.period <= UNITY_MATHF_EPSILON) {
      return this.providerForce.set(0, 0, 0);
    }
    provider.currentTime = addPeriodically(provider.currentTime, deltaTime, provider.period);
    const phase = provider.currentTime * Math.PI * 2 / provider.period;
    provider.node.updateWorldMatrix(true, false);
    getUnityWorldQuaternion(provider.node, this.providerRotation);
    this.waveAxis.set(0, 1, 0).applyQuaternion(this.providerRotation);
    if (Math.abs(provider.spinPeriod) > 0.001) {
      provider.spinTime = addPeriodically(provider.spinTime, deltaTime, provider.spinPeriod);
      const spinPhase = provider.spinTime * Math.PI * 2 / provider.spinPeriod;
      this.providerRight.copy(UNITY_RIGHT_LOCAL).applyQuaternion(this.providerRotation);
      this.providerUp.set(0, 1, 0).applyQuaternion(this.providerRotation);
      this.waveAxis.copy(this.providerRight).multiplyScalar(Math.cos(spinPhase)).addScaledVector(
        this.providerUp,
        Math.sin(spinPhase)
      );
    }
    const peakDistance = Math.max(provider.peakDistance, UNITY_MATHF_EPSILON);
    bone.node.getWorldPosition(this.localBonePosition).applyMatrix4(
      this.providerWorldToLocal.copy(provider.node.matrixWorld).invert()
    );
    const waveScale = Math.PI * 2 / peakDistance;
    const unityLocalBoneX = -this.localBonePosition.x;
    const wave = Math.sin(
      phase +
      Math.sin(waveScale * unityLocalBoneX) +
      Math.cos(waveScale * this.localBonePosition.z)
    );
    this.mainWindDirection.set(0, 0, 1)
      .applyQuaternion(this.providerRotation)
      .addScaledVector(this.waveAxis, provider.amplitude * wave)
      .normalize();
    // Official: Quaternion.Euler(0, angle, 0) * Vector3.right. Mirror Unity's
    // X axis when expressing that world-space direction in Three coordinates.
    this.additionalDirection
      .set(
        -Math.cos(THREE.MathUtils.degToRad(provider.additionalWindAngle)),
        0,
        -Math.sin(THREE.MathUtils.degToRad(provider.additionalWindAngle))
      )
      .normalize();
    return this.providerForce
      .copy(this.mainWindDirection)
      .multiplyScalar(baseStrength)
      .addScaledVector(this.additionalDirection, provider.additionalWindStrength)
      .multiplyScalar(bone.windInfluence);
  }

  settleCurrentPose(frameCount = 60, deltaTime = 1 / 60): void {
    // CalmDownSpringBone refreshes and settles one manager at a time. A
    // nested manager then sees the state left by its parent's full settle.
    const count = Math.max(0, Math.floor(frameCount));
    this.beginKernel();
    try {
      for (const batch of this.managerBatches) {
        for (let frame = 0; frame < count; frame++) {
          this.stepManager(batch, deltaTime, false, batch.source.isSumOfForcesOnBone !== false);
        }
      }
    } finally {
      this.kernel?.run();
      this.kernel = null;
    }
  }

  resetTimelineWind(): void {
    for (const batch of this.managerBatches) {
      batch.windPhases = { noise1: 0, noise2: 0, noise3: 0, wave: 0, spin: 0 };
      batch.timelineWindOwnsUpdate = false;
    }
  }

  resetPose(): void {
    for (const bone of this.bones) {
      bone.node.quaternion.copy(bone.initialLocalRotation);
      bone.skinAnimationLocalRotation.copy(bone.initialLocalRotation);
      bone.node.scale.copy(bone.initialLocalScale);
      bone.node.updateMatrix();
      bone.node.updateMatrixWorld(true);
    }
  }

  resetStateToCurrentPose(): void {
    this.resetTimelineWind();
    for (const bone of this.bones) {
      getUnityWorldQuaternion(bone.node.parent, this.parentRotation);
      getUnityWorldPosition(bone.node, this.headPosition);
      bone.skinAnimationLocalRotation.copy(bone.node.quaternion);
      this.debugAnimatedTip.copy(computeAnimatedTipPosition({
        headPosition: this.headPosition,
        parentRotation: this.parentRotation,
        initialLocalRotation: bone.initialLocalRotation,
        boneAxis: bone.boneAxis,
        springLength: bone.springLength,
      }));
      bone.state.currTipPos.copy(this.debugAnimatedTip);
      bone.state.prevTipPos.copy(this.debugAnimatedTip);
      bone.state.cachedPosition.copy(this.headPosition);
      bone.state.cachedMovement.set(0, 0, 0);
      bone.state.hitNormal.set(0, 0, 0);
    }
  }

  // UTJ.SpringBone.SatisfyConstraintsAndComputeRotation RVA 0x0a59de74
  private updateBoneSpringAndRotation(
    bone: RuntimeBone,
    deltaTime: number,
    externalForce: THREE.Vector3,
    dynamicRatio: number,
    // getUnityWorldPosition(bone.node) when the caller has it.
    headPosition?: THREE.Vector3
  ): void {
    if (this.kernel) return this.kernel.stepBone(bone, deltaTime, externalForce, dynamicRatio, headPosition);
    getUnityWorldQuaternion(bone.node.parent, this.parentRotation);
    if (headPosition) this.headPosition.copy(headPosition);
    else getUnityWorldPosition(bone.node, this.headPosition);
    const traceEvent = this.shouldTraceBone(bone)
      ? this.createTraceEvent(bone, deltaTime, externalForce, dynamicRatio)
      : null;
    bone.skinAnimationLocalRotation.copy(bone.node.quaternion);
    if (traceEvent) {
      traceEvent.skinAnimationLocalRotation = quaternionSnapshot(bone.skinAnimationLocalRotation);
    }
    cacheUtjSpringBonePosition(bone.state, this.headPosition);
    if (traceEvent) {
      traceEvent.stateAfterCache = stateSnapshot(bone.state);
    }
    // The bone's world rotation (Transform.TransformDirection) serves both directions below: no transform moves
    // in between.
    const boneRotation = getUnityWorldQuaternion(bone.node, this.boneRotation);
    updateUtjSpring(bone.state, {
      headPosition: this.headPosition,
      parentRotation: this.parentRotation,
      initialLocalRotation: bone.initialLocalRotation,
      boneAxis: bone.boneAxis,
      lengthFallbackDirection: rotateUnityVectorFloat32(bone.boneAxis, boneRotation),
      springLength: bone.springLength,
      stiffnessForce: bone.stiffnessForce,
      dragForce: bone.dragForce,
      springForce: bone.springForce,
      externalForce,
      deltaTime,
    });
    if (traceEvent) {
      traceEvent.stateAfterUpdateSpring = stateSnapshot(bone.state);
    }
    this.applyLengthLimits(bone, deltaTime);
    if (traceEvent) {
      traceEvent.stateAfterLengthLimits = stateSnapshot(bone.state);
    }

    // SpringBone.CheckForCollision 0xa961eac / CheckForGroundCollision 0xa961ccc pass
    // Transform.TransformDirection(radius, 0, 0).magnitude: TransformDirection ignores scale, so this is the
    // serialized radius whatever the character-height scale (checked on Unity's own run at scale 1.59).
    const tailRadius = springVectorLength(rotateUnityVectorFloat32(this.radiusVector.set(f(bone.radius), 0, 0), boneRotation));
    if (traceEvent) {
      traceEvent.tailRadius = tailRadius;
    }
    const groundHit = bone.collideWithGround
      ? checkUtjGroundCollision(bone.state, {
        headPosition: this.headPosition,
        springLength: bone.springLength,
        tailRadius,
        groundHeight: bone.groundHeight,
        lengthFallbackDirection: transformUnityDirectionToWorld(bone.node, bone.boneAxis.clone()),
        bounce: bone.bounce,
        friction: bone.friction,
      })
      : false;
    if (traceEvent) {
      traceEvent.groundHit = groundHit;
      traceEvent.stateAfterGround = stateSnapshot(bone.state);
    }

    bone.lastCollisionInfo = null;
    const collisionChecks: RuntimeColliderTraceSnapshot[] = [];
    const worldColliders = bone.enableCollision ? this.buildWorldColliders(bone.colliders) : [];
    bone.lastCollisionStatus = !groundHit && bone.enableCollision
      ? checkUtjCollisions(bone.state, {
        headPosition: this.headPosition,
        springLength: bone.springLength,
        tailRadius,
        colliders: worldColliders,
        bounce: bone.bounce,
        friction: bone.friction,
        onColliderCheck: traceEvent
          ? (collider, trace) => {
            collisionChecks.push(colliderTraceSnapshot(collider, trace));
          }
          : undefined,
        onCollision: (collider, result) => {
          bone.lastCollisionInfo = {
            kind: collider.kind,
            name: collider.debugName ?? null,
            path: collider.debugPath ?? null,
            sourcePathId: collider.debugSourcePathId ?? null,
            hitNormal: result.hitNormal.clone(),
          };
        },
      })
      : 0;
    if (traceEvent) {
      traceEvent.collisionChecks = collisionChecks;
      traceEvent.collisionStatus = bone.lastCollisionStatus;
      traceEvent.stateAfterCollisions = stateSnapshot(bone.state);
    }

    const angleLimitTrace = traceEvent ? createEmptyAngleLimitTrace(bone) : undefined;
    bone.lastAngleLimitApplied = bone.enableAngleLimits
      ? this.applyAngleLimits(bone, deltaTime, angleLimitTrace)
      : false;
    if (traceEvent && angleLimitTrace) {
      traceEvent.angleLimit = angleLimitTrace;
      traceEvent.stateAfterAngleLimits = stateSnapshot(bone.state);
    }
    this.resetInvalidTipPosition(bone);
    this.applyBoneRotation(bone, dynamicRatio);
    if (traceEvent) {
      traceEvent.finalLocalRotation = quaternionSnapshot(bone.node.quaternion);
      this.pushTraceEvent(traceEvent);
    }
  }

  private applyLengthLimits(bone: RuntimeBone, deltaTime: number): void {
    if (!bone.enableLengthLimits || bone.lengthLimitTargets.length === 0) {
      return;
    }
    const targets: UtjLengthLimitTarget[] = bone.lengthLimitTargets.map((target) => ({
      position: getUnityWorldPosition(target.node, new THREE.Vector3()),
      initialLength: target.initialLength,
    }));
    applyUtjLengthLimits({
      currTipPos: bone.state.currTipPos,
      springConstant: bone.springConstant,
      deltaTime,
      targets,
    });
  }

  private applyAngleLimits(
    bone: RuntimeBone,
    deltaTime: number,
    trace?: RuntimeTraceEvent["angleLimit"]
  ): boolean {
    const pivot = bone.pivotNode;
    if (!pivot || (!bone.yAngleLimit && !bone.zAngleLimit)) return false;

    this.angleVector.copy(bone.state.currTipPos);
    subtractSpringVector(this.angleVector, bone.state.cachedPosition);
    const rotation = pivot === bone.node.parent ? this.parentRotation : getUnityWorldQuaternion(pivot, new THREE.Quaternion());
    const { x, y, z, w } = rotation;
    // CP.QuaternionUtility Left, Back and Down in the mirrored basis.
    const basis = (a: number, b: number, c: number, d: number) => new THREE.Vector3(
      f(f(y * c) + f(f(f(w * a) - f(x * d)) - f(z * b))),
      f(f(z * a) + f(f(f(w * b) - f(y * d)) - f(x * c))),
      f(f(x * b) + f(f(f(w * c) - f(z * d)) - f(y * a))),
    );
    const forward = basis(f(w + x), f(y + z), f(z - y), f(w - x));
    const back = basis(f(x - y), f(y + x), f(z - w), f(w + z));
    const down = basis(f(x + z), f(y - w), f(z - x), f(w + y));
    if (trace) {
      trace.enabled = true;
      trace.hasPivot = true;
      trace.pivotName = pivot.name || null;
      trace.pivotPath = getObjectPath(pivot) || null;
      trace.vectorBefore = vectorSnapshot(this.angleVector);
      trace.forward = vectorSnapshot(forward);
      trace.back = vectorSnapshot(back);
      trace.down = vectorSnapshot(down);
    }

    let constrained = false;
    if (bone.yAngleLimit) {
      const yConstrained = constrainUtjAngleLimit({
        basisSide: down,
        basisUp: back,
        basisForward: forward,
        springStrength: bone.angularStiffness,
        deltaTime,
        limit: bone.yAngleLimit,
        vector: this.angleVector,
      });
      if (trace) {
        trace.yApplied = yConstrained;
        trace.afterY = vectorSnapshot(this.angleVector);
      }
      constrained = yConstrained || constrained;
    }
    if (bone.zAngleLimit) {
      const zConstrained = constrainUtjAngleLimit({
        basisSide: back,
        basisUp: down,
        basisForward: forward,
        springStrength: bone.angularStiffness,
        deltaTime,
        limit: bone.zAngleLimit,
        vector: this.angleVector,
      });
      if (trace) {
        trace.zApplied = zConstrained;
        trace.afterZ = vectorSnapshot(this.angleVector);
      }
      constrained = zConstrained || constrained;
    }

    addSpringVector(bone.state.currTipPos.copy(bone.state.cachedPosition), this.angleVector);
    if (trace) {
      trace.vectorAfter = vectorSnapshot(this.angleVector);
    }
    return constrained;
  }

  private applyBoneRotation(bone: RuntimeBone, dynamicRatio = bone.dynamicRatio): void {
    this.resetInvalidTipPosition(bone);
    this.localRotation.copy(
      computeUtjLocalRotation(
        this.headPosition,
        bone.state.currTipPos,
        this.parentRotation,
        bone.initialLocalRotation,
        bone.boneAxis
      )
    );
    // Only the local rotation: the spring pass reads transforms through the Unity TRS chains (or brings the matrices
    // it reads up to date itself), and the graph's matrices are recomputed once after the pass.
    // The quaternion fields directly, without the Euler rotation update (nothing reads a spring bone's Euler).
    const rotation = normalizeUnityLocalQuaternion(lerpUnityQuaternionFloat32(
      bone.skinAnimationLocalRotation,
      this.localRotation,
      dynamicRatio
    ));
    const q = bone.node.quaternion as unknown as { _x: number; _y: number; _z: number; _w: number };
    q._x = rotation.x; q._y = rotation.y; q._z = rotation.z; q._w = rotation.w;
  }

  private resetInvalidTipPosition(bone: RuntimeBone): void {
    const { x, y, z } = bone.state.currTipPos;
    if (!Number.isNaN(x) && !Number.isNaN(y) && !Number.isNaN(z)) return;
    this.debugAnimatedTip.copy(computeAnimatedTipPosition({
      headPosition: this.headPosition,
      parentRotation: this.parentRotation,
      initialLocalRotation: bone.initialLocalRotation,
      boneAxis: bone.boneAxis,
      springLength: bone.springLength,
    }));
    bone.state.currTipPos.copy(this.debugAnimatedTip);
    bone.state.prevTipPos.copy(this.debugAnimatedTip);
  }

  private shouldTraceBone(bone: RuntimeBone): boolean {
    if (this.traceFilters.length === 0) {
      return false;
    }
    const name = bone.node.name.toLowerCase();
    const path = getObjectPath(bone.node).toLowerCase();
    const springName = bone.springName.toLowerCase();
    return this.traceFilters.some((filter) =>
      name.includes(filter) ||
      path.includes(filter) ||
      springName.includes(filter)
    );
  }

  private createTraceEvent(
    bone: RuntimeBone,
    deltaTime: number,
    externalForce: THREE.Vector3,
    dynamicRatio: number
  ): RuntimeTraceEvent {
    return {
      sequence: this.traceSequence,
      springName: bone.springName,
      boneName: bone.node.name,
      bonePath: getObjectPath(bone.node),
      sourceBoneName: bone.sourceBoneName,
      sourceBonePath: bone.sourceBonePath,
      sourceBonePathId: bone.sourceBonePathId,
      pivotSourceName: bone.pivotSourceName,
      pivotSourcePath: bone.pivotSourcePath,
      pivotResolvedPath: bone.pivotResolvedPath,
      tailBinding: tailBindingSnapshot(bone.tailBinding),
      managerPathId: bone.managerPathId,
      updateManagerPathId: this.updateManagerPathId,
      deltaTime,
      dynamicRatio,
      automaticUpdates: bone.automaticUpdates,
      enabled: bone.enabled,
      enableCollision: bone.enableCollision,
      enableAngleLimits: bone.enableAngleLimits,
      enableLengthLimits: bone.enableLengthLimits,
      colliderCount: bone.colliders.length,
      forceProviderCount: bone.forceProviders.length,
      headPosition: vectorSnapshot(this.headPosition),
      parentRotation: quaternionSnapshot(this.parentRotation),
      initialLocalRotation: quaternionSnapshot(bone.initialLocalRotation),
      skinAnimationLocalRotation: quaternionSnapshot(bone.skinAnimationLocalRotation),
      boneAxis: vectorSnapshot(bone.boneAxis),
      boneAxisSource: bone.boneAxisSource,
      springLength: bone.springLength,
      radius: bone.radius,
      tailRadius: 0,
      stiffnessForce: bone.stiffnessForce,
      dragForce: bone.dragForce,
      springForce: vectorSnapshot(bone.springForce),
      gravity: vectorSnapshot(bone.gravity),
      externalForce: vectorSnapshot(externalForce),
      stateBefore: stateSnapshot(bone.state),
      stateAfterCache: stateSnapshot(bone.state),
      animatedTip: vectorSnapshot(computeAnimatedTipPosition({
        headPosition: this.headPosition,
        parentRotation: this.parentRotation,
        initialLocalRotation: bone.initialLocalRotation,
        boneAxis: bone.boneAxis,
        springLength: bone.springLength,
      })),
      stateAfterUpdateSpring: stateSnapshot(bone.state),
      stateAfterLengthLimits: stateSnapshot(bone.state),
      groundHit: false,
      stateAfterGround: stateSnapshot(bone.state),
      collisionStatus: 0,
      collisionChecks: [],
      stateAfterCollisions: stateSnapshot(bone.state),
      angleLimit: createEmptyAngleLimitTrace(bone),
      stateAfterAngleLimits: stateSnapshot(bone.state),
      finalLocalRotation: quaternionSnapshot(bone.node.quaternion),
    };
  }

  private pushTraceEvent(event: RuntimeTraceEvent): void {
    this.traceSequence += 1;
    this.traceEvents.push({ ...event });
    while (this.traceEvents.length > this.traceMaxEvents) {
      this.traceEvents.shift();
    }
  }

  private buildWorldColliders(colliders: readonly RuntimeCollider[]): UtjCollider[] {
    const result: UtjCollider[] = [];
    for (const collider of colliders) {
      const worldCollider = this.frameColliderCache.get(collider) ?? this.createWorldCollider(collider);
      if (worldCollider) {
        result.push(worldCollider);
      }
    }
    return result;
  }

  // UTJ.SpringManager.PreUpdateCollider RVA 0x0a5a0010
  // The bones' collider lists are fixed after setup; their ordered union is kept per bone list.
  private readonly orderedColliderLists = new WeakMap<readonly unknown[], RuntimeCollider[]>();

  private preUpdateColliders(bones: RuntimeBone[]): void {
    if (this.kernel) return this.kernel.place(bones);
    let orderedColliders = this.orderedColliderLists.get(bones);
    if (!orderedColliders) {
      const uniqueColliders = new Set<RuntimeCollider>();
      for (const bone of bones) {
        for (const collider of bone.colliders) {
          uniqueColliders.add(collider);
        }
      }
      orderedColliders = [...uniqueColliders].sort(
        (a, b) => sourceColliderOrder(a.source) - sourceColliderOrder(b.source)
      );
      this.orderedColliderLists.set(bones, orderedColliders);
    }
    for (const collider of orderedColliders) {
      const worldCollider = this.createWorldCollider(collider);
      if (worldCollider) {
        this.frameColliderCache.set(collider, worldCollider);
      }
    }
  }

  // Per collider: the matrices its world collider carries, rewritten on every pass (nothing modifies a world
  // collider's matrices, and a pass replaces the previous world collider), and its debug labels.
  private readonly colliderRecords = new WeakMap<RuntimeCollider, ColliderRecord>();

  private colliderRecord(collider: RuntimeCollider): ColliderRecord {
    const version = sceneGraphVersion();
    let record = this.colliderRecords.get(collider);
    if (!record) {
      record = { localToWorld: new THREE.Matrix4(), worldToLocal: new THREE.Matrix4(), normal: new THREE.Matrix4(),
        rotation: new THREE.Quaternion(), graphVersion: -1, debugName: "", debugPath: "" };
      this.colliderRecords.set(collider, record);
    }
    if (record.graphVersion !== version) {
      record.graphVersion = version;
      record.debugName = collider.source.nodeName ?? collider.source.scriptName ?? collider.node.name;
      record.debugPath = collider.source.nodePath ?? getObjectPath(collider.node);
    }
    return record;
  }

  // A sphere works on its own; a capsule or a panel only while its linked renderer shows.
  private isColliderEnabled(collider: RuntimeCollider): boolean {
    if (!collider.componentEnabled || collider.source.shape?.sphere) return collider.componentEnabled;
    return collider.linkedRenderer ? this.characterMeshesVisible && collider.linkedRenderer.visible
      : collider.source.linkedRendererEnabled !== false;
  }

  private createWorldCollider(collider: RuntimeCollider): UtjCollider | null {
    const shape = collider.source.shape;
    const enabled = this.isColliderEnabled(collider);

    if (!shape) return null;
    const record = this.colliderRecord(collider);
    const world = writeSpringColliderMatrix(collider.node, this.colliderLocalToWorld);
    const inverse = invertSpringColliderMatrix(world, this.colliderWorldToLocal);
    const radiusScale = matrixXDirectionLength(inverse);
    const lossyScaleX = worldScaleX(collider.node);
    if (shape.sphere) {
      return {
        kind: "sphere",
        enabled,
        debugName: record.debugName,
        debugPath: record.debugPath,
        debugSourcePathId: collider.source.pathId,
        localOffset: vectorFromUnity(shape.sphere.offset),
        radius: Math.max(0, shape.sphere.radius ?? 0.01),
        localToWorldMatrix: record.localToWorld.copy(world),
        worldToLocalMatrix: record.worldToLocal.copy(inverse),
        worldToLocalRadiusScale: radiusScale,
        localToWorldNormalMatrix: record.normal.copy(inverse).transpose(),
        lossyScaleX,
      };
    }

    if (shape.capsule) {
      return {
        kind: "capsuleLocal",
        enabled,
        debugName: record.debugName,
        debugPath: record.debugPath,
        debugSourcePathId: collider.source.pathId,
        localStart: vectorFromUnity(shape.capsule.offset),
        localEnd: vectorFromUnity(shape.capsule.tail),
        radius: Math.max(0, shape.capsule.radius ?? 0.01),
        localToWorldMatrix: record.localToWorld.copy(world),
        worldToLocalMatrix: record.worldToLocal.copy(inverse),
        worldToLocalRadiusScale: radiusScale,
        localToWorldNormalMatrix: record.normal.copy(inverse).transpose(),
        lossyScaleX,
      };
    }

    if (shape.panel) {
      return {
        kind: "panel",
        enabled,
        debugName: record.debugName,
        debugPath: record.debugPath,
        debugSourcePathId: collider.source.pathId,
        width: Math.max(0, shape.panel.width ?? 0),
        height: Math.max(0, shape.panel.height ?? 0),
        localToWorldMatrix: record.localToWorld.copy(world),
        worldToLocalMatrix: record.worldToLocal.copy(inverse),
        worldToLocalRadiusScale: radiusScale,
        worldToLocalLengthScale: radiusScale,
        localToWorldNormalMatrix: record.normal.makeRotationFromQuaternion(getUnityWorldQuaternion(collider.node, record.rotation)),
      };
    }

    return null;
  }
}

function createRuntimeBone(
  manager: RuntimeManagerSource,
  sourceBone: RuntimeBoneSource,
  node: THREE.Object3D,
  tailBinding: RuntimeTailBindingDiagnostic,
  pivotNode: THREE.Object3D | null,
  lengthLimitTargets: RuntimeLengthLimitTarget[],
  forceProviders: RuntimeForceProvider[],
  colliderBinding: RuntimeColliderBinding
): RuntimeBone | null {
  const tailPosition = tailBinding.tailPosition;
  const headPosition = getUnityWorldPosition(node, new THREE.Vector3());
  const direction = tailPosition.clone().sub(headPosition);
  direction.set(Math.fround(direction.x), Math.fround(direction.y), Math.fround(direction.z));
  const springLength = springVectorLength(direction);
  const initialLocalRotation = node.quaternion.clone();
  const boneAxisResolution = resolveRuntimeBoneAxis(node, tailPosition);
  const dynamicRatio = THREE.MathUtils.clamp(readFiniteNumber(manager.dynamicRatio) ?? 0.5, 0, 1);
  const initializedLengthLimitTargets = lengthLimitTargets.map((target) => ({
    node: target.node,
    initialLength: springVectorLength(subtractSpringVector(getUnityWorldPosition(target.node, new THREE.Vector3()), tailPosition)),
  }));
  const stiffnessForce = f(sourceBone.rawStiffnessForce ?? 0.01);
  const dragForce = f(sourceBone.rawDragForce ?? sourceBone.dragForce ?? 0.4);
  const windInfluence = f(sourceBone.rawWindInfluence ?? 1);
  const slowMotionScale = readFiniteNumber(manager.slowMotionScale) ?? 1;
  const isPaused = manager.isPaused === true;

  return {
    managerPathId: readFiniteNumber(manager.pathId),
    runtimePartIndex: readFiniteNumber(sourceBone.runtimePartIndex) ?? readFiniteNumber(manager.runtimePartIndex),
    runtimePartType: sourceBone.runtimePartType ?? manager.runtimePartType ?? sourceBone.partKind ?? manager.partKind ?? null,
    springName: `${manager.partKind ?? sourceBone.partKind ?? "Part"}:${manager.nodeName ?? manager.pathId ?? "manager"}`,
    sourceBoneName: sourceBone.nodeName ?? null,
    sourceBonePath: sourceBone.nodePath ?? null,
    sourceBonePathId: readFiniteNumber(sourceBone.pathId),
    pivotSourceName: sourceBone.pivotNodeName ?? null,
    pivotSourcePath: sourceBone.pivotNodePath ?? null,
    pivotResolvedPath: pivotNode ? getObjectPath(pivotNode) : null,
    tailBinding,
    automaticUpdates: manager.automaticUpdates !== false,
    enabled: sourceBone.enabled !== false,
    enableLengthLimits: manager.enableLengthLimits !== false,
    enableAngleLimits: manager.enableAngleLimits !== false,
    enableCollision: manager.enableCollision !== false,
    collideWithGround: manager.collideWithGround === true,
    groundHeight: manager.groundHeight ?? 0,
    isSumOfForcesOnBone: manager.isSumOfForcesOnBone !== false,
    isPaused,
    gravity: vectorFromUnity(manager.rawGravity),
    forceProviders,
    node,
    state: createUtjSpringBoneState(headPosition, tailPosition),
    spawnTip: tailPosition.clone(),
    initialLocalRotation,
    initialLocalScale: node.scale.clone(),
    skinAnimationLocalRotation: initialLocalRotation.clone(),
    boneAxis: boneAxisResolution.axis,
    boneAxisSource: boneAxisResolution.source,
    springLength,
    dynamicRatio,
    isAnimated: isBoneAnimated(sourceBone, node, manager),
    simulationFrameRate: readFiniteNumber(manager.simulationFrameRate) ?? 60,
    slowMotionScale,
    bounce: readFiniteNumber(manager.bounce) ?? 0,
    friction: readFiniteNumber(manager.friction) ?? 1,
    radius: Math.max(0, sourceBone.hitRadius ?? 0.05),
    stiffnessForce,
    dragForce,
    windInfluence,
    originalStiffnessForce: stiffnessForce,
    originalDragForce: dragForce,
    originalWindInfluence: windInfluence,
    springForce: vectorFromUnity(sourceBone.rawSpringForce),
    springConstant: sourceBone.rawSpringConstant ?? 0.5,
    lengthLimitTargets: initializedLengthLimitTargets,
    angularStiffness: f(sourceBone.rawAngularStiffness ?? 100),
    pivotNode,
    yAngleLimit: angleLimitFromSource(sourceBone.rawAngleLimits?.y),
    zAngleLimit: angleLimitFromSource(sourceBone.rawAngleLimits?.z),
    colliders: colliderBinding.colliders,
    colliderBindingDiagnostics: colliderBinding.diagnostics,
    lastCollisionStatus: 0,
    lastCollisionInfo: null,
    lastAngleLimitApplied: false,
    steppedByKernel: false,
  };
}

function resolveForceProviders(
  resolution: NodeResolution,
  manager: RuntimeManagerSource,
  cache: Map<string, RuntimeForceProvider>
): RuntimeForceProvider[] {
  return (manager.forceProviders ?? [])
    .map((source) => {
      const key = forceProviderCacheKey(source);
      const cached = key ? cache.get(key) : undefined;
      if (cached) {
        return cached;
      }
      const provider = createForceProvider(resolution, source);
      if (provider && key) {
        cache.set(key, provider);
      }
      return provider;
    })
    .filter((provider): provider is RuntimeForceProvider => Boolean(provider));
}

function forceProviderCacheKey(source: RuntimeForceProviderSource): string | null {
  const part = typeof source.runtimePartIndex === "number" ? `${source.runtimePartIndex}:` : "";
  if (typeof source.sourcePathId === "number") {
    return `${part}path:${source.sourcePathId}`;
  }
  if (source.nodePath) {
    return `${part}nodePath:${source.nodePath}`;
  }
  return null;
}

function createForceProvider(
  resolution: NodeResolution,
  source: RuntimeForceProviderSource
): RuntimeForceProvider | null {
  const scriptName = source.scriptName ?? "";
  const isWindVolumeOneSelf = scriptName.endsWith("WindVolumeOneSelf");
  const isWindVolume = scriptName.endsWith("WindVolume") && !isWindVolumeOneSelf;
  const isForceVolume = scriptName.endsWith("ForceVolume") && !isWindVolume;
  if (!isForceVolume && !isWindVolume && !isWindVolumeOneSelf) {
    return null;
  }
  const node = resolveNodeForPart(resolution, source.nodePath, source.runtimePartIndex) ??
    resolveUniqueNodeByName(resolution, source.nodeName);
  const raw = source.raw ?? {};
  if (!node || !readRawBoolean(raw, "m_Enabled", true) || source.activeSelf === false || source.activeInHierarchy === false) {
    return null;
  }
  const common: RuntimeForceProviderBase = {
    sourcePathId: readFiniteNumber(source.sourcePathId),
    node,
    springManagerPathId: readFiniteNumber(source.springManagerPathId) ??
      readRawObjectPathId(raw, "<SpringManager>k__BackingField") ??
      readRawObjectPathId(raw, "_SpringManager_k__BackingField") ??
      readRawObjectPathId(raw, "springManager"),
  };
  if (isForceVolume) {
    return {
      kind: "ForceVolume",
      ...common,
      strength: readRawNumber(raw, "strength", 0),
    };
  }
  if (isWindVolume) {
    return {
      kind: "WindVolume",
      ...common,
      weight: readRawNumber(raw, "weight", 0),
      strength: readRawNumber(raw, "strength", 0),
      period: readRawNumber(raw, "period", 0),
      positionalMultiplier: readRawNumber(raw, "positionalMultiplier", 0),
      timeFactor: readRawNumber(raw, "timeFactor", 0),
      offsetVector: readUnityRawVector(raw, "offsetVector"),
    };
  }
  return {
    kind: "WindVolumeOneSelf",
    ...common,
    isActive: readRawBoolean(raw, "isActive", false),
    dynamicRatio: THREE.MathUtils.clamp(readRawNumber(raw, "dynamicRatio", 0.5), 0, 1),
    simulationFrameRate: Math.max(0, readRawNumber(raw, "simulationFrameRate", 60)),
    weight: readRawNumber(raw, "weight", 0),
    strength: readRawNumber(raw, "strength", 0),
    period: readRawNumber(raw, "period", 0),
    currentTime: readRawNumber(raw, "currentTime", 0),
    spinPeriod: readRawNumber(raw, "spinPeriod", 0),
    spinTime: readRawNumber(raw, "spinTime", 0),
    amplitude: readRawNumber(raw, "amplitude", 0),
    peakDistance: readRawNumber(raw, "peakDistance", 0),
    additionalWindAngle: readRawNumber(raw, "additionalWindAngle", 0),
    additionalWindStrength: readRawNumber(raw, "additionalWindStrength", 0),
  };
}

function resolveUniqueNodeByName(
  resolution: NodeResolution,
  name?: string | null
): THREE.Object3D | null {
  if (!name) {
    return null;
  }
  const matches = [...new Set(resolution.nodeByPath.values())].filter((node) => node.name === name);
  return matches.length === 1 ? matches[0] : null;
}

function buildRuntimeColliders(
  setup: RuntimeUnitySetup0414,
  resolution: NodeResolution,
  missingNodes: string[],
  activeRoots: ReadonlySet<string>
): Map<number, RuntimeCollider> {
  const result = new Map<number, RuntimeCollider>();
  const components = new Map((setup.prefabGraphs ?? []).flatMap(graph => graph.monoBehaviours ?? [])
    .map(component => [component.pathId, component]));
  for (const source of setup.colliders ?? []) {
    if (typeof source.index !== "number") {
      continue;
    }
    if (!isRuntimePathActive(source.nodePath, activeRoots)) {
      continue;
    }
    const node = resolveNodeForPart(resolution, source.nodePath, source.runtimePartIndex);
    if (!node) {
      missingNodes.push(source.nodePath ?? source.nodeName ?? `collider:${source.index}`);
      continue;
    }
    const linked = source.linkedRenderer;
    const linkedNode = linked?.path ? resolveNodeForPart(resolution, linked.path, source.runtimePartIndex) : null;
    const linkedRenderer = linkedNode?.getObjectByProperty("isMesh", true) ?? linkedNode;
    result.set(source.index, { source, node, linkedRenderer,
      componentEnabled: components.get(source.pathId)?.enabled ?? source.enabled !== false,
    });
  }
  return result;
}

function buildRuntimeSpringComponentIndex(
  setup: RuntimeUnitySetup0414
): RuntimeSpringComponentIndex {
  const pathIds = new Set<number>();
  const partPaths = new Set<string>();
  let hasComponentMetadata = false;
  for (const graph of setup.prefabGraphs ?? []) {
    if (Array.isArray(graph.monoBehaviours)) {
      hasComponentMetadata = true;
    }
    for (const component of graph.monoBehaviours ?? []) {
      if (!isOfficialRuntimeSpringComponent(component.scriptName)) {
        continue;
      }
      if (typeof component.pathId === "number") {
        pathIds.add(component.pathId);
      }
      if (component.transformPath) {
        partPaths.add(partPathKey(component.runtimePartIndex ?? -1, component.transformPath));
      }
    }
  }
  return { hasComponentMetadata, pathIds, partPaths };
}

function isOfficialRuntimeSpringComponent(scriptName?: string | null) {
  const normalized = scriptName?.trim().toLowerCase();
  return normalized === "springbone" || normalized === "sekaispringbone";
}

function isVerifiedRuntimeSpringBone(
  bone: RuntimeBoneSource,
  index: RuntimeSpringComponentIndex
) {
  // Legacy runtime packages did not carry prefab MonoBehaviour metadata. New
  // packages do, so never allow an arbitrary transform in their `bones` table
  // to become dynamic unless the prefab graph proves it owns the official
  // SpringBone component.
  if (!index.hasComponentMetadata) {
    return true;
  }
  if (typeof bone.pathId === "number" && index.pathIds.has(bone.pathId)) {
    return true;
  }
  return Boolean(
    bone.nodePath &&
    index.partPaths.has(partPathKey(bone.runtimePartIndex ?? -1, bone.nodePath))
  );
}

function resolveColliderBinding(
  setup: RuntimeUnitySetup0414,
  manager: RuntimeManagerSource,
  bone: RuntimeBoneSource,
  binding: RuntimeColliderBindingSource | undefined,
  decision: RuntimeBindingDecisionSource | undefined,
  managerCache: RuntimeManagerColliderCacheBinding | undefined,
  colliderByIndex: ReadonlyMap<number, RuntimeCollider>
): RuntimeColliderBinding {
  if (!binding && !decision) {
    return {
      colliders: [],
      diagnostics: managerCache
        ? [buildColliderBindingDiagnostic(
          manager,
          bone,
          binding,
          decision,
          null,
          null,
          null,
          `no per-bone collider binding; manager cache not used as fallback; ${managerCacheSummary(managerCache)}`,
          []
        )]
        : [],
    };
  }

  const bindingKind = decision?.sourceKind ?? binding?.sourceKind ?? "direct";
  const candidateRoots = buildCandidateRootMap(decision?.candidateRoots ?? binding?.collidersByRoot, colliderByIndex);
  if (bindingKind === "colliderFlag" && candidateRoots.size > 0) {
    const constrainedRoots = constrainColliderRootsByManagerCache(candidateRoots, managerCache);
    const selection = selectUnityColliderRoot(setup, manager, bone, decision, binding, constrainedRoots);
    const colliders = selection.root ? constrainedRoots.get(selection.root) ?? [] : [];
    return {
      colliders,
      diagnostics: [buildColliderBindingDiagnostic(
        manager,
        bone,
        binding,
        decision,
        candidateRoots,
        decision?.defaultRoot ?? binding?.defaultRoot,
        selection.root,
        `${selection.reason}; manager cache constrained; ${managerCacheSummary(managerCache)}`,
        colliders
      )],
    };
  }

  const directIndexes = decision?.selectedColliderIndexes ??
    binding?.colliders ??
    [];
  const directColliders = directIndexes
    .map((index) => colliderByIndex.get(index))
    .filter((collider): collider is RuntimeCollider => Boolean(collider));
  const colliders = preferMatchingPoseColliders(
    directColliders,
    manager,
    bone
  );
  return {
    colliders,
    diagnostics: [buildColliderBindingDiagnostic(
      manager,
      bone,
      binding,
      decision,
      null,
      decision?.defaultRoot ?? binding?.defaultRoot,
      null,
      `${decision?.selectedColliderIndexes ? "bindingDecision.selectedColliderIndexes" : binding?.colliders ? "colliderBinding.colliders" : "no direct collider indexes"} / direct serialized collider references / pose root preference; ${managerCacheSummary(managerCache)}`,
      colliders
    )],
  };
}

function computeUnityPrefabChildPosition(
  bone: RuntimeBoneSource,
  node: THREE.Object3D,
  graphIndex: PrefabGraphIndex,
  resolution: NodeResolution
): RuntimeTailBindingDiagnostic {
  node.updateMatrixWorld(true);
  const headPosition = getUnityWorldPosition(node, new THREE.Vector3());
  const right = transformUnityDirectionToWorld(node, convertUnityAxisToThree("right"));
  const f = Math.fround;
  const fallback = new THREE.Vector3(
    f(headPosition.x - f(right.x * f(0.1))), f(headPosition.y - f(right.y * f(0.1))),
    f(headPosition.z - f(right.z * f(0.1)))
  );
  const transform = bone.nodePath
    ? resolvePrefabTransformForPart(graphIndex, bone.nodePath, bone.runtimePartIndex)
    : undefined;
  const validChildren = transform
    ? collectUnityPrefabTailChildren(transform, graphIndex, resolution, bone.runtimePartIndex)
    : [];
  const childNames = validChildren.map((child) => child.source.name ?? child.node.name);
  const childPaths = validChildren.map((child) => child.source.transformPath ?? getObjectPath(child.node));

  if (validChildren.length === 0) {
    return {
      mode: "fallback",
      childCount: 0,
      childNames,
      childPaths,
      childSources: [],
      tailPosition: fallback,
    };
  }

  if (validChildren.length === 1) {
    return {
      mode: "singleChild",
      childCount: 1,
      childNames,
      childPaths,
      childSources: validChildren.map((child) => child.source),
      tailPosition: getUnityWorldPosition(validChildren[0].node, new THREE.Vector3()),
    };
  }

  const averagePosition = new THREE.Vector3();
  let averageDistance = 0;
  for (const child of validChildren) {
    const childPosition = getUnityWorldPosition(child.node, new THREE.Vector3());
    averagePosition.add(childPosition);
    averagePosition.set(f(averagePosition.x), f(averagePosition.y), f(averagePosition.z));
    const difference = childPosition.clone().sub(headPosition);
    difference.set(f(difference.x), f(difference.y), f(difference.z));
    averageDistance = f(averageDistance + f(difference.length()));
  }
  averagePosition.set(f(averagePosition.x / validChildren.length), f(averagePosition.y / validChildren.length),
    f(averagePosition.z / validChildren.length));
  averageDistance = f(averageDistance / validChildren.length);
  const tailPosition = computeUtjAverageChildTailPosition(
    headPosition,
    averagePosition,
    averageDistance
  );
  return {
    mode: "averageChildren",
    childCount: validChildren.length,
    childNames,
    childPaths,
    childSources: validChildren.map((child) => child.source),
    tailPosition,
  };
}

export function computeUtjAverageChildTailPosition(
  headPosition: THREE.Vector3,
  averageChildPosition: THREE.Vector3,
  averageDistance: number
): THREE.Vector3 {
  const f = Math.fround;
  const direction = averageChildPosition.clone().sub(headPosition);
  direction.set(f(direction.x), f(direction.y), f(direction.z));
  if (direction.lengthSq() <= 0.00001 * 0.00001) {
    // ComputeChildPosition preserves the average child distance and falls back
    // to Unity Vector3.right when symmetric children cancel each other out.
    // Returning the head here collapses springLength to zero and disables the
    // whole branch visually.
    direction.copy(UNITY_RIGHT_LOCAL);
  } else {
    const length = f(direction.length());
    direction.set(f(direction.x / length), f(direction.y / length), f(direction.z / length));
  }
  return new THREE.Vector3(f(headPosition.x + f(direction.x * f(averageDistance))),
    f(headPosition.y + f(direction.y * f(averageDistance))), f(headPosition.z + f(direction.z * f(averageDistance))));
}

function collectUnityPrefabTailChildren(
  transform: RuntimePrefabTransform,
  graphIndex: PrefabGraphIndex,
  resolution: NodeResolution,
  runtimePartIndex?: number
): { source: RuntimePrefabTransform; node: THREE.Object3D }[] {
  const result: { source: RuntimePrefabTransform; node: THREE.Object3D }[] = [];
  for (const childPathId of transform.childPathIds ?? []) {
    const child = graphIndex.transformByPathId.get(childPathId);
    if (!child) {
      continue;
    }
    if (!isValidPrefabSpringTailChild(child, graphIndex)) {
      continue;
    }

    const node = resolveNodeForPart(resolution, child.transformPath, runtimePartIndex ?? child.runtimePartIndex);
    if (node) {
      result.push({ source: child, node });
    }
  }
  return result;
}

function isValidPrefabSpringTailChild(child: RuntimePrefabTransform, graphIndex: PrefabGraphIndex): boolean {
  if (typeof child.pathId === "number" && graphIndex.pivotTransformPathIds.has(child.pathId)) {
    return false;
  }
  return !child.transformPath || !graphIndex.pivotTransformPaths.has(child.transformPath);
}

function buildPrefabGraphIndex(setup: RuntimeUnitySetup0414): PrefabGraphIndex {
  const transformByPathId = new Map<number, RuntimePrefabTransform>();
  const transformByPath = new Map<string, RuntimePrefabTransform>();
  const transformByPartPath = new Map<string, RuntimePrefabTransform>();
  const pivotTransformPathIds = new Set<number>();
  const pivotTransformPaths = new Set<string>();

  for (const graph of setup.prefabGraphs ?? []) {
    for (const transform of graph.transforms ?? []) {
      if (typeof transform.pathId === "number") {
        transformByPathId.set(transform.pathId, transform);
      }
      if (transform.transformPath) {
        transformByPath.set(transform.transformPath, transform);
        if (typeof transform.runtimePartIndex === "number") {
          transformByPartPath.set(partPathKey(transform.runtimePartIndex, transform.transformPath), transform);
        }
      }
    }
  }

  for (const graph of setup.prefabGraphs ?? []) {
    for (const monoBehaviour of graph.monoBehaviours ?? []) {
      if (monoBehaviour.scriptName?.toLowerCase() !== "springbonepivot") {
        continue;
      }
      if (monoBehaviour.transformPath) {
        pivotTransformPaths.add(monoBehaviour.transformPath);
        const transform = transformByPath.get(monoBehaviour.transformPath);
        if (typeof transform?.pathId === "number") {
          pivotTransformPathIds.add(transform.pathId);
        }
      }
    }
  }

  return {
    transformByPathId,
    transformByPath,
    transformByPartPath,
    pivotTransformPathIds,
    pivotTransformPaths,
  };
}

function buildNodeResolution(root: THREE.Object3D): NodeResolution {
  const nodeByPath = new Map<string, THREE.Object3D>();
  const nodeByPartPath = new Map<string, THREE.Object3D>();
  const canonicalNodeByPath = new Map<string, THREE.Object3D>();
  root.traverse((node) => {
    const path = getObjectPath(node, root);
    if (!path) {
      return;
    }
    nodeByPath.set(path, node);
    const canonicalPath = getCanonicalObjectPath(node, root);
    if (canonicalPath && canonicalPath !== path) {
      canonicalNodeByPath.set(canonicalPath, node);
    }
    const runtimePartIndex = readRuntimePartIndex(node);
    const transformPath = node.userData.pjskTransformPath;
    for (const sourcePath of typeof transformPath === "string" && transformPath.length > 0
      ? [transformPath]
      : []) {
      if (typeof runtimePartIndex === "number") {
        nodeByPartPath.set(partPathKey(runtimePartIndex, sourcePath), node);
      }
      if (!nodeByPath.has(sourcePath)) {
        nodeByPath.set(sourcePath, node);
      }
    }
  });
  return { nodeByPath, nodeByPartPath, canonicalNodeByPath };
}

function resolveNode(
  resolution: NodeResolution,
  sourcePath?: string | null
): THREE.Object3D | null {
  if (!sourcePath) {
    return null;
  }
  return resolution.nodeByPath.get(sourcePath) ??
    resolution.canonicalNodeByPath.get(sourcePath) ??
    null;
}

function resolveNodeForPart(
  resolution: NodeResolution,
  sourcePath?: string | null,
  runtimePartIndex?: number
): THREE.Object3D | null {
  if (!sourcePath) {
    return null;
  }
  if (typeof runtimePartIndex === "number") {
    const partNode = resolution.nodeByPartPath.get(partPathKey(runtimePartIndex, sourcePath));
    if (partNode) {
      return partNode;
    }
  }
  return resolveNode(resolution, sourcePath);
}

function resolvePrefabTransformForPart(
  graphIndex: PrefabGraphIndex,
  sourcePath: string,
  runtimePartIndex?: number
): RuntimePrefabTransform | undefined {
  if (typeof runtimePartIndex === "number") {
    return graphIndex.transformByPartPath.get(partPathKey(runtimePartIndex, sourcePath)) ??
      graphIndex.transformByPath.get(sourcePath);
  }
  return graphIndex.transformByPath.get(sourcePath);
}

function partPathKey(runtimePartIndex: number, path: string) {
  return `${runtimePartIndex}:${path}`;
}

function readRuntimePartIndex(node: THREE.Object3D): number | undefined {
  const value = node.userData.pjskRuntimePartIndex;
  return typeof value === "number" ? value : undefined;
}

function buildBoneMap(setup: RuntimeUnitySetup0414): Map<number, RuntimeBoneSource> {
  const result = new Map<number, RuntimeBoneSource>();
  for (const bone of setup.bones ?? []) {
    if (typeof bone.pathId === "number") {
      result.set(bone.pathId, bone);
    }
  }
  return result;
}

function buildColliderBindingMap(setup: RuntimeUnitySetup0414): Map<number, RuntimeColliderBindingSource> {
  const result = new Map<number, RuntimeColliderBindingSource>();
  for (const binding of setup.colliderBindings ?? []) {
    if (typeof binding.sourceSpringBonePathId === "number") {
      result.set(binding.sourceSpringBonePathId, binding);
    }
  }
  return result;
}

function buildBindingDecisionMap(setup: RuntimeUnitySetup0414): Map<number, RuntimeBindingDecisionSource> {
  const result = new Map<number, RuntimeBindingDecisionSource>();
  for (const decision of setup.bindingDecisions ?? []) {
    if (typeof decision.sourceSpringBonePathId === "number") {
      result.set(decision.sourceSpringBonePathId, decision);
    }
  }
  return result;
}

function buildManagerColliderCacheMap(
  setup: RuntimeUnitySetup0414,
  colliderByIndex: ReadonlyMap<number, RuntimeCollider>
): Map<number, RuntimeManagerColliderCacheBinding> {
  const result = new Map<number, RuntimeManagerColliderCacheBinding>();
  for (const cache of setup.managerColliderCaches ?? []) {
    if (typeof cache.managerPathId !== "number") {
      continue;
    }
    const colliderIndexes = new Set<number>();
    for (const index of [
      ...(cache.sphereColliderIndexes ?? []),
      ...(cache.capsuleColliderIndexes ?? []),
      ...(cache.panelColliderIndexes ?? []),
    ]) {
      const collider = typeof index === "number" ? colliderByIndex.get(index) : undefined;
      if (typeof index === "number" && collider && isRuntimeManagerCacheCollider(cache, collider)) {
        colliderIndexes.add(index);
      }
    }
    result.set(cache.managerPathId, { source: cache, colliderIndexes });
  }
  return result;
}

function isRuntimeManagerCacheCollider(
  cache: RuntimeManagerColliderCacheSource,
  collider: RuntimeCollider
): boolean {
  const managerPath = cache.managerNodePath ?? "";
  const colliderPath = collider.source.nodePath ?? "";
  const shape = collider.source.shape;
  if (managerPath.endsWith("/Position/PositionOffset/Hip")) {
    if (!shape?.sphere) {
      return false;
    }
    return /\/(?:Left_Thigh|Right_Thigh)\/CL_/.test(colliderPath) ||
      /\/Hip\/CL_HipSphereCollider$/.test(colliderPath);
  }
  return true;
}

function buildActiveRootSet(setup: RuntimeUnitySetup0414): Set<string> {
  return new Set(
    (setup.activeRootProfile?.activeRoots ?? [])
      .map((root) => normalizeRootName(root))
      .filter((root): root is string => Boolean(root))
  );
}

function isRuntimePathActive(path: string | null | undefined, activeRoots: ReadonlySet<string>): boolean {
  if (activeRoots.size === 0) {
    return true;
  }
  const root = normalizeRootName(rootNameFromPath(path));
  return root !== null && activeRoots.has(root);
}

function resolveLengthLimitTargets(
  resolution: NodeResolution,
  bone: RuntimeBoneSource
): RuntimeLengthLimitTarget[] {
  const targets: RuntimeLengthLimitTarget[] = [];
  for (const target of bone.lengthLimitTargets ?? []) {
    const node = resolveNodeForPart(
      resolution,
      target.nodePath ?? target.path,
      target.runtimePartIndex ?? bone.runtimePartIndex
    );
    if (!node) {
      continue;
    }
    targets.push({
      node,
      initialLength: 0,
    });
  }
  return targets;
}

function buildCandidateRootMap(
  roots: Record<string, number[]> | null | undefined,
  colliderByIndex: ReadonlyMap<number, RuntimeCollider>
): Map<string, RuntimeCollider[]> {
  const result = new Map<string, RuntimeCollider[]>();
  for (const [root, indexes] of Object.entries(roots ?? {})) {
    const colliders = indexes
      .map((index) => colliderByIndex.get(index))
      .filter((collider): collider is RuntimeCollider => Boolean(collider));
    if (colliders.length > 0) {
      result.set(root, colliders);
    }
  }
  return result;
}

function filterCollidersByManagerCache(
  colliders: RuntimeCollider[],
  managerCache: RuntimeManagerColliderCacheBinding | undefined
): RuntimeCollider[] {
  if (!managerCache || managerCache.colliderIndexes.size === 0) {
    return colliders;
  }
  return colliders.filter((collider) =>
    typeof collider.source.index === "number" &&
    managerCache.colliderIndexes.has(collider.source.index)
  );
}

function constrainColliderRootsByManagerCache(
  candidateRoots: ReadonlyMap<string, RuntimeCollider[]>,
  managerCache: RuntimeManagerColliderCacheBinding | undefined
): Map<string, RuntimeCollider[]> {
  const result = new Map<string, RuntimeCollider[]>();
  for (const [root, colliders] of candidateRoots.entries()) {
    const filtered = filterCollidersByManagerCache(colliders, managerCache);
    if (filtered.length > 0) {
      result.set(root, filtered);
    }
  }
  return result;
}

function selectUnityColliderRoot(
  setup: RuntimeUnitySetup0414,
  manager: RuntimeManagerSource,
  bone: RuntimeBoneSource,
  decision: RuntimeBindingDecisionSource | undefined,
  binding: RuntimeColliderBindingSource | undefined,
  availableRoots: ReadonlyMap<string, RuntimeCollider[]>
): { root: string | null; reason: string } {
  if (availableRoots.size === 1) {
    const root = availableRoots.keys().next().value as string;
    return { root, reason: "single manager-cache root" };
  }
  const jointRoot = normalizeRootName(rootNameFromPath(bone.nodePath));
  if (jointRoot && availableRoots.has(jointRoot)) {
    return { root: jointRoot, reason: "joint root matched candidate root" };
  }
  if (manager.partKind === "Head" || jointRoot === "face") {
    const defaultBodyRoot = normalizeRootName(
      setup.rootSelectionProfile?.defaultBodyRoot ??
      setup.activeRootProfile?.defaultBodyRoot
    );
    if (defaultBodyRoot && availableRoots.has(defaultBodyRoot)) {
      return { root: defaultBodyRoot, reason: "head/face uses runtime defaultBodyRoot" };
    }
    if (availableRoots.has("body")) {
      return { root: "body", reason: "head/face body fallback" };
    }
  }
  const decisionDefaultRoot = normalizeRootName(decision?.defaultRoot);
  if (decisionDefaultRoot && availableRoots.has(decisionDefaultRoot)) {
    return { root: decisionDefaultRoot, reason: "bindingDecision.defaultRoot" };
  }
  for (const activeRoot of setup.activeRootProfile?.activeRoots ?? []) {
    const root = normalizeRootName(activeRoot);
    if (root && availableRoots.has(root)) {
      return { root, reason: "activeRootProfile active root" };
    }
  }
  const bindingDefaultRoot = normalizeRootName(binding?.defaultRoot);
  if (bindingDefaultRoot && availableRoots.has(bindingDefaultRoot)) {
    return { root: bindingDefaultRoot, reason: "binding.defaultRoot" };
  }
  return {
    root: null,
    reason: bindingDefaultRoot
      ? `binding.defaultRoot ${bindingDefaultRoot} not available after manager cache`
      : "no matching root",
  };
}

function buildColliderBindingDiagnostic(
  manager: RuntimeManagerSource,
  bone: RuntimeBoneSource,
  binding: RuntimeColliderBindingSource | undefined,
  decision: RuntimeBindingDecisionSource | undefined,
  candidateRoots: ReadonlyMap<string, RuntimeCollider[]> | null,
  defaultRoot: string | null | undefined,
  selectedRoot: string | null,
  selectionReason: string,
  selectedColliders: readonly RuntimeCollider[]
): RuntimeColliderBindingDiagnostic {
  return {
    sourceKind: decision?.sourceKind ?? binding?.sourceKind ?? "direct",
    colliderFlag: decision?.colliderFlag ?? binding?.colliderFlag ?? null,
    colliderGroupIndex: null,
    springName: `${manager.partKind ?? bone.partKind ?? "Part"}:${manager.nodeName ?? manager.pathId ?? "manager"}`,
    boneName: bone.nodeName ?? null,
    bonePath: bone.nodePath ?? null,
    sourceSpringBonePathId: readFiniteNumber(bone.pathId),
    candidateRoots: candidateRoots
      ? [...candidateRoots.entries()].map(([root, colliders]) => ({
        root,
        colliderCount: colliders.length,
        colliderSourcePathIds: colliders
          .map((collider) => collider.source.pathId)
          .filter((pathId): pathId is number => typeof pathId === "number"),
      }))
      : [],
    defaultRoot: normalizeRootName(defaultRoot),
    selectedRoot,
    selectedColliderCount: selectedColliders.length,
    selectedColliderSourcePathIds: selectedColliders
      .map((collider) => collider.source.pathId)
      .filter((pathId): pathId is number => typeof pathId === "number"),
    selectionReason,
  };
}

function preferMatchingPoseColliders(
  colliders: RuntimeCollider[],
  manager: RuntimeManagerSource,
  bone: RuntimeBoneSource
): RuntimeCollider[] {
  const preferredRoot = preferredColliderRoot(manager, bone);
  if (!preferredRoot) {
    return colliders;
  }
  const collidersByName = new Map<string, RuntimeCollider[]>();
  for (const collider of colliders) {
    const name = collider.source.nodeName ?? collider.source.scriptName ?? "";
    const items = collidersByName.get(name);
    if (items) {
      items.push(collider);
    } else {
      collidersByName.set(name, [collider]);
    }
  }
  return colliders.filter((collider) => {
    const name = collider.source.nodeName ?? collider.source.scriptName ?? "";
    const sameNameColliders = collidersByName.get(name);
    if (!sameNameColliders || sameNameColliders.length <= 1) {
      return true;
    }
    const hasPreferredPose = sameNameColliders.some((item) =>
      item.source.nodePath?.startsWith(preferredRoot)
    );
    return !hasPreferredPose || collider.source.nodePath?.startsWith(preferredRoot);
  });
}

function preferredColliderRoot(
  manager: RuntimeManagerSource,
  bone: RuntimeBoneSource
): "body/" | "sit_body/" | null {
  if (bone.nodePath?.startsWith("sit_body/")) {
    return "sit_body/";
  }
  if (bone.nodePath?.startsWith("body/")) {
    return "body/";
  }
  return manager.partKind === "Head" || bone.nodePath?.startsWith("face/")
    ? "body/"
    : null;
}

function managerCacheSummary(managerCache: RuntimeManagerColliderCacheBinding | undefined): string {
  if (!managerCache) {
    return "no manager cache available";
  }
  const managerName = managerCache.source.managerNodeName ?? "manager";
  const sphereCount = managerCache.source.sphereColliderIndexes?.length ?? 0;
  const capsuleCount = managerCache.source.capsuleColliderIndexes?.length ?? 0;
  const panelCount = managerCache.source.panelColliderIndexes?.length ?? 0;
  return `${managerName} manager cache (${sphereCount} sphere, ${capsuleCount} capsule, ${panelCount} panel)`;
}

function angleLimitFromSource(limit?: RuntimeAngleLimitSource | null): UtjAngleLimit | null {
  if (!limit?.active) {
    return null;
  }
  return {
    active: true,
    min: limit.min ?? 0,
    max: limit.max ?? 0,
  };
}

function isBoneAnimated(
  bone: RuntimeBoneSource,
  node: THREE.Object3D,
  manager: RuntimeManagerSource
): boolean {
  const names = readStringSet(manager.animatedBoneNames);
  if (names.size === 0) {
    return false;
  }
  // Native UpdateBoneIsAnimatedStates calls ICollection<string>.Contains
  // with Object.name. A partial match incorrectly suppresses sibling dynamics.
  return names.has(node.name) ||
    (typeof bone.nodeName === "string" && names.has(bone.nodeName));
}

function readStringSet(value: unknown): ReadonlySet<string> {
  if (!Array.isArray(value)) {
    return new Set<string>();
  }
  return new Set(value.filter((item): item is string => typeof item === "string"));
}

// UTJ.SpringManager.CalcTimeStep RVA 0x0a59ffac
function calcUtjManagerTimeStep(
  unityDeltaTime: number,
  simulationFrameRate: number,
  slowMotionScale: number
): number {
  const deltaTime = f(simulationFrameRate > 0 ? 1 / simulationFrameRate : unityDeltaTime);
  return slowMotionScale === 1 ? deltaTime : f(deltaTime * f(slowMotionScale));
}

function readRuntimeUnitySetup0414(extension: unknown): RuntimeUnitySetup0414 | null {
  const payload = asRecord(extension);
  const springBone = asRecord(payload?.pjskSpringBone);
  const setup = asRecord(springBone?.runtimeUnitySetup) as
    | RuntimeUnitySetup0414
    | null;
  const version = setup?.version;
  return version === "0414" || version === 414 ? setup : null;
}

function vectorSnapshot(vector: THREE.Vector3): RuntimeTraceEvent["boneAxis"] {
  return {
    x: vector.x,
    y: vector.y,
    z: vector.z,
    length: vector.length(),
  };
}

function nullableVectorSnapshot(vector?: THREE.Vector3): RuntimeTraceEvent["boneAxis"] | null {
  return vector ? vectorSnapshot(vector) : null;
}

function quaternionSnapshot(quaternion: THREE.Quaternion): RuntimeTraceEvent["parentRotation"] {
  return {
    x: quaternion.x,
    y: quaternion.y,
    z: quaternion.z,
    w: quaternion.w,
  };
}

function stateSnapshot(state: UtjSpringBoneState): RuntimeTraceEvent["stateBefore"] {
  return {
    currTipPos: vectorSnapshot(state.currTipPos),
    prevTipPos: vectorSnapshot(state.prevTipPos),
    hitNormal: vectorSnapshot(state.hitNormal),
    cachedPosition: vectorSnapshot(state.cachedPosition),
    cachedMovement: vectorSnapshot(state.cachedMovement),
  };
}

function createEmptyAngleLimitTrace(bone: RuntimeBone): RuntimeTraceEvent["angleLimit"] {
  return {
    enabled: bone.enableAngleLimits,
    hasPivot: Boolean(bone.pivotNode),
    pivotName: bone.pivotNode?.name || null,
    pivotPath: bone.pivotNode ? getObjectPath(bone.pivotNode) || null : null,
    vectorBefore: null,
    forward: null,
    back: null,
    down: null,
    yApplied: false,
    zApplied: false,
    afterY: null,
    afterZ: null,
    vectorAfter: null,
  };
}

function colliderTraceSnapshot(
  collider: UtjCollider,
  trace: UtjColliderCheckTrace
): RuntimeColliderTraceSnapshot {
  return {
    kind: collider.kind,
    name: collider.debugName ?? null,
    path: collider.debugPath ?? null,
    sourcePathId: collider.debugSourcePathId ?? null,
    enabled: collider.enabled !== false,
    status: trace.status,
    beforeTailPosition: vectorSnapshot(trace.beforeTailPosition),
    afterTailPosition: vectorSnapshot(trace.afterTailPosition),
    hitNormal: vectorSnapshot(trace.hitNormal),
    localHeadPosition: nullableVectorSnapshot(trace.details.localHeadPosition),
    localTailPositionBefore: nullableVectorSnapshot(trace.details.localTailPositionBefore),
    localTailPositionAfter: nullableVectorSnapshot(trace.details.localTailPositionAfter),
    localTailRadius: trace.details.localTailRadius ?? null,
    localSphereOrigin: nullableVectorSnapshot(trace.details.localSphereOrigin),
    localSphereRadius: trace.details.localSphereRadius ?? null,
    localCapsuleStart: nullableVectorSnapshot(trace.details.localCapsuleStart),
    localCapsuleEnd: nullableVectorSnapshot(trace.details.localCapsuleEnd),
    capsuleRadius: trace.details.capsuleRadius ?? null,
    panelWidth: trace.details.panelWidth ?? null,
    panelHeight: trace.details.panelHeight ?? null,
  };
}

function tailBindingSnapshot(
  binding: RuntimeTailBindingDiagnostic
): UtjSpringBoneRuntimeSnapshot["topOffsets"][number]["tailBinding"] {
  return {
    mode: binding.mode,
    childCount: binding.childCount,
    childNames: [...binding.childNames],
    childPaths: [...binding.childPaths],
    tailPosition: vectorSnapshot(binding.tailPosition),
  };
}

function rootNameFromPath(path?: string | null): string | null {
  if (!path) {
    return null;
  }
  const slashIndex = path.indexOf("/");
  return slashIndex < 0 ? path : path.slice(0, slashIndex);
}

function normalizeRootName(root?: string | null): string | null {
  if (!root) {
    return null;
  }
  return root.endsWith("/") ? root.slice(0, -1) : root;
}

function vectorFromUnity(value?: VectorLike | number[] | null): THREE.Vector3 {
  if (Array.isArray(value)) {
    return convertUnityDirectionToThree(new THREE.Vector3(
      value[0] ?? 0,
      value[1] ?? 0,
      value[2] ?? 0
    ));
  }
  return convertUnityDirectionToThree(
    readUnityVector3(value, new THREE.Vector3())
  );
}

function resolveRuntimeBoneAxis(
  node: THREE.Object3D,
  tailPosition: THREE.Vector3
): { axis: THREE.Vector3; source: RuntimeBoneAxisSource } {
  node.updateMatrixWorld(true);
  const localTipPosition = inverseUnityTransformPoint(node, tailPosition.clone());
  const axis = normalizeRuntimeAxis(localTipPosition);
  if (!axis) {
    // Official Initialize falls back to Vector3.right for a degenerate tip; a
    // zero axis would collapse the stiffness target onto the bone head.
    return { axis: UNITY_RIGHT_LOCAL.clone(), source: "fallback-local-tip" };
  }
  return { axis, source: "computed-local-tip" };
}

function normalizeRuntimeAxis(axis: THREE.Vector3): THREE.Vector3 | null {
  const length = springVectorLength(axis);
  return length <= 0.00001 ? null : new THREE.Vector3(
    Math.fround(axis.x / length), Math.fround(axis.y / length), Math.fround(axis.z / length)
  );
}

function readRawNumber(raw: UnknownRecord, key: string, fallback: number): number {
  return readFiniteNumber(raw[key] ?? raw[capitalize(key)]) ?? fallback;
}

function readUnityRawVector(raw: UnknownRecord, key: string): THREE.Vector3 {
  const value = raw[key] ?? raw[capitalize(key)];
  return Array.isArray(value) || (value !== null && typeof value === "object")
    ? vectorFromUnity(value as VectorLike | number[])
    : new THREE.Vector3();
}

function readRawBoolean(raw: UnknownRecord, key: string, fallback: boolean): boolean {
  const value = raw[key] ?? raw[capitalize(key)];
  if (typeof value === "boolean") {
    return value;
  }
  return typeof value === "number" ? value !== 0 : fallback;
}

function readRawObjectPathId(raw: UnknownRecord, key: string): number | null {
  const value = asRecord(raw[key] ?? raw[capitalize(key)]);
  return readFiniteNumber(value?.m_PathID ?? value?.m_pathID ?? value?.pathId);
}

function capitalize(value: string): string {
  return value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;
}

function advanceWindPhase(current: number, delta: number, period: number): number {
  const value = f(current + delta);
  return THREE.MathUtils.clamp(f(value - f(Math.floor(f(value / period)) * period)), 0, period);
}

function updateWindPhaseSpeed(phases: RuntimeManagerBatch["windPhases"], randomness: number, timeStep: number): number {
  if (randomness <= 0) return 1;
  const baseStep = f(timeStep * f(WIND_TAU / 4));
  phases.noise1 = advanceWindPhase(phases.noise1, baseStep, WIND_TAU);
  phases.noise2 = advanceWindPhase(phases.noise2, f(baseStep * f(2.3)), WIND_TAU);
  phases.noise3 = advanceWindPhase(phases.noise3, f(baseStep * f(4.9)), WIND_TAU);
  const first = f(Math.sin(phases.noise1));
  const second = f(f(Math.sin(f(phases.noise2 + f(1.7)))) * 0.5);
  const third = f(f(Math.sin(f(phases.noise3 + f(4.2)))) * 0.25);
  const noise = f(f(f(first + second) + third) / 1.75);
  return f(1 + f(f(randomness * 0.75) * noise));
}

function addPeriodically(currentValue: number, deltaValue: number, period: number): number {
  return period > 0
    ? THREE.MathUtils.euclideanModulo(currentValue + deltaValue, period)
    : currentValue + deltaValue;
}

function finiteOverride(value: number | null | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" ? (value as UnknownRecord) : null;
}

function getObjectPath(node: THREE.Object3D, stopAt?: THREE.Object3D): string {
  const names: string[] = [];
  let current: THREE.Object3D | null = node;
  while (current && current !== stopAt) {
    if (current.name && !current.name.startsWith("Loaded:")) {
      names.unshift(current.name);
    }
    current = current.parent;
  }
  return names.join("/");
}

function getCanonicalObjectPath(node: THREE.Object3D, stopAt?: THREE.Object3D): string {
  const names: string[] = [];
  let current: THREE.Object3D | null = node;
  while (current && current !== stopAt) {
    if (current.name && !current.name.startsWith("Loaded:")) {
      names.unshift(stripThreeUniqueNameSuffix(current.name));
    }
    current = current.parent;
  }
  return names.join("/");
}

function stripThreeUniqueNameSuffix(name: string): string {
  return name.replace(/_([1-9]\d*)$/, "");
}

function sourceColliderOrder(collider: RuntimeColliderSource): number {
  if (collider.shape?.sphere) {
    return 0;
  }
  if (collider.shape?.capsule) {
    return 1;
  }
  return 2;
}

const colliderPosition = new THREE.Vector3();

type ColliderRecord = { localToWorld: THREE.Matrix4; worldToLocal: THREE.Matrix4; normal: THREE.Matrix4;
  rotation: THREE.Quaternion; graphVersion: number; debugName: string; debugPath: string };

// Each column is scaled, then rotated with rotateSpringVector's float32 rotation, once per ancestor. The rotation
// terms depend only on the ancestor, so they are formed once for the three columns; every rounding step is kept.
function writeSpringColliderMatrix(node: THREE.Object3D, target: THREE.Matrix4): THREE.Matrix4 {
  const fixed = passUnityWorldMatrix(node);
  if (fixed) return target.set(fixed[0], fixed[1], fixed[2], fixed[3], fixed[4], fixed[5], fixed[6], fixed[7],
    fixed[8], fixed[9], fixed[10], fixed[11], 0, 0, 0, 1);
  let xx = 1, xy = 0, xz = 0;
  let yx = 0, yy = 1, yz = 0;
  let zx = 0, zy = 0, zz = 1;
  const { scales, quaternions } = unityTransformChain(node);
  for (let i = 0; i < scales.length; i++) {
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
  const position = getUnityWorldPosition(node, colliderPosition);
  return target.set(
    xx, yx, zx, position.x,
    xy, yy, zy, position.y,
    xz, yz, zz, position.z,
    0, 0, 0, 1,
  );
}

function invertSpringColliderMatrix(matrix: THREE.Matrix4, inverse: THREE.Matrix4): THREE.Matrix4 {
  const e = matrix.elements;
  const a = e[0], b = e[4], c = e[8];
  const d = e[1], g = e[5], h = e[9];
  const i = e[2], j = e[6], k = e[10];
  const productDifference = (left: number, right: number, otherLeft: number, otherRight: number) =>
    f(f(left * right) - f(otherLeft * otherRight));
  const x = new THREE.Vector3(productDifference(g, k, h, j), productDifference(c, j, b, k), productDifference(b, h, c, g));
  const y = new THREE.Vector3(productDifference(h, i, d, k), productDifference(a, k, c, i), productDifference(c, d, a, h));
  const z = new THREE.Vector3(productDifference(d, j, g, i), productDifference(b, i, a, j), productDifference(a, g, b, d));
  const determinant = f(f(f(a * x.x) + f(b * y.x)) + f(c * z.x));
  if (determinant === 0) return inverse.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const position = new THREE.Vector3(e[12], e[13], e[14]);
  const reciprocal = f(1 / determinant);
  scaleSpringVector(x, reciprocal);
  scaleSpringVector(y, reciprocal);
  scaleSpringVector(z, reciprocal);
  return inverse.set(
    x.x, x.y, x.z, -springVectorDot(x, position),
    y.x, y.y, y.z, -springVectorDot(y, position),
    z.x, z.y, z.z, -springVectorDot(z, position),
    0, 0, 0, 1,
  );
}

// Object3D.getWorldScale(...).x without the rest of Matrix4.decompose: the length of the first world column,
// negated when the world matrix mirrors.
function worldScaleX(node: THREE.Object3D): number {
  node.updateWorldMatrix(true, false);
  const e = node.matrixWorld.elements;
  let scale = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
  if (node.matrixWorld.determinant() < 0) scale = -scale;
  return f(scale);
}

function matrixXDirectionLength(matrix: THREE.Matrix4): number {
  const elements = matrix.elements;
  return Math.sqrt(
    elements[0] * elements[0] +
    elements[1] * elements[1] +
    elements[2] * elements[2]
  );
}

function getObjectDepth(node: THREE.Object3D): number {
  let depth = 0;
  let current: THREE.Object3D | null = node;
  while (current) {
    depth += 1;
    current = current.parent;
  }
  return depth;
}

function isNodeWithin(node: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  for (let current: THREE.Object3D | null = node; current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}
