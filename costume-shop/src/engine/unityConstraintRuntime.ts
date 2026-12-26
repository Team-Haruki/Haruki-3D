import * as THREE from "three";
import { TRS,isStored,kernel,kindOfNode,slot,trs } from "./gl/nodeStore.js";
import { sceneGraphVersion } from "./gl/sceneGraphVersion.js";
import { doubles,hold,ints,letGo,type Held } from "./kernelMemory";
import { convertUnityPositionToThree,readUnityVector3 } from "./unityCoordinateConversion";

export type UnityConstraintRuntimeGraph = {
  root: THREE.Object3D;
  nodeByPath: Map<string, THREE.Object3D>;
};

export type RuntimeConstraintSetupSource = {
  version?: string | number;
  sourceKind?: string;
  constraints?: RuntimeConstraintSource[];
  warnings?: string[];
};

type RuntimeConstraintSource = {
  type?: string;
  // The place of the component on its GameObject.
  componentIndex?: number | null;
  ownerPath?: string | null;
  ownerName?: string | null;
  enabled?: boolean | null;
  active?: boolean | null;
  weight?: number | null;
  // Unity documents locked as an editor offset-maintenance switch; it has no
  // effect while the constraint runs in Play Mode, so runtime evaluation does
  // not branch on this serialized value.
  locked?: boolean | null;
  translationAxis?: number | null;
  rotationAxis?: number | null;
  translationAtRest?: UnityVectorLike | null;
  rotationAtRest?: UnityVectorLike | null;
  translationOffset?: UnityVectorLike | null;
  rotationOffset?: UnityVectorLike | null;
  aimVector?: UnityVectorLike | null;
  upVector?: UnityVectorLike | null;
  worldUpVector?: UnityVectorLike | null;
  worldUpType?: number | null;
  worldUpObjectName?: string | null;
  worldUpObjectPath?: string | null;
  sources?: RuntimeConstraintBindingSource[];
  status?: string;
  reason?: string;
};

type UnityVectorLike = {
  x?: number;
  y?: number;
  z?: number;
  X?: number;
  Y?: number;
  Z?: number;
};

type RuntimeConstraintBindingSource = {
  sourceName?: string | null;
  sourcePath?: string | null;
  weight?: number;
  translationOffset?: UnityVectorLike | null;
  rotationOffset?: UnityVectorLike | null;
};

export type RuntimeConstraintDebug = {
  version: string | number | null;
  sourceKind: string | null;
  constraintCount: number;
  resolvedCount: number;
  unresolvedCount: number;
  appliedCount: number;
  warnings: string[];
  constraints: Array<{
    type: string;
    status: string;
    reason: string;
    ownerPath: string | null;
    ownerName: string | null;
    resolvedOwner: boolean;
    applied: boolean;
    sources: Array<{
      sourcePath: string | null;
      sourceName: string | null;
      weight: number;
      resolvedSource: boolean;
      translationOffset: { x: number; y: number; z: number } | null;
      rotationOffset: { x: number; y: number; z: number } | null;
    }>;
  }>;
};

type ResolvedConstraintSource = {
  node: THREE.Object3D | null;
  weight: number;
  translationOffset: THREE.Vector3 | null;
  rotationOffset: THREE.Vector3 | null;
  debug: RuntimeConstraintDebug["constraints"][number]["sources"][number];
};

type ResolvedRuntimeConstraint = {
  source: RuntimeConstraintSource;
  type: string;
  ownerPath: string | null;
  ownerName: string | null;
  owner: { node: THREE.Object3D | null; reason: string };
  worldUpObject: THREE.Object3D | null;
  sources: ResolvedConstraintSource[];
  sourceDebug: RuntimeConstraintDebug["constraints"][number]["sources"];
  // Why it never runs, or its struct in the kernels' memory.
  skipped: { status: string; reason: string } | null;
  at: number;
};
type OrderedConstraints = { all: ResolvedRuntimeConstraint[]; at: number; count: number };
const ALL_AXES = 1 | 2 | 4;

// The structs of src/engine/wasm/constraints.c.
const LINK = 12, SOURCE = 88, CONSTRAINT = 288, TRANSFORM = 80;
const KINDS = ["parent", "position", "rotation", "aim"];

export class UnityConstraintRuntime {
  private readonly instantiated: OrderedConstraints;
  private readonly reactivated: OrderedConstraints;
  private last: OrderedConstraints;
  // The places in structs that name a node with its ancestors.
  private readonly chains: { node: THREE.Object3D; at: number }[] = [];
  private links: Held = { at: 0, bytes: 0 };
  private graphVersion = -1;
  // Ancestors whose matrices JavaScript refreshes, and nodes with transforms outside the node memory.
  private kept = new Set<THREE.Object3D>();
  private loose: { node: THREE.Object3D; at: number }[] = [];

  constructor(
    private readonly graph: UnityConstraintRuntimeGraph,
    private readonly setup: RuntimeConstraintSetupSource,
    characterModelScale: number
  ) {
    graph.root.updateMatrixWorld(true);
    const constraints = Array.isArray(setup.constraints) ? setup.constraints : [];
    const resolved = constraints.map((constraint) => resolveRuntimeConstraint(graph, constraint, characterModelScale));
    for (const constraint of resolved) if (!constraint.skipped) this.write(constraint);
    this.instantiated = this.ordered(resolved);
    this.reactivated = this.ordered([...resolved].sort((a, b) =>
      (a.source.componentIndex ?? 0) - (b.source.componentIndex ?? 0)));
    this.last = this.instantiated;
  }

  private ordered(registered: ResolvedRuntimeConstraint[]): OrderedConstraints {
    const all = constraintManagerOrder(registered), run = all.filter(({ skipped }) => !skipped);
    const { at } = hold(this, 4 * run.length);
    ints.set(run.map((constraint) => constraint.at), at >> 2);
    return { all, at, count: run.length };
  }

  // What the constraint computes with that does not change.
  private write(resolved: ResolvedRuntimeConstraint) {
    const { source: constraint, type, worldUpObject } = resolved, owner = resolved.owner.node!;
    const sources = resolved.sources.filter(({ weight }) => weight > 0);
    const at = resolved.at = hold(this, CONSTRAINT + SOURCE * sources.length).at;
    const total = sources.reduce((sum, { weight }) => sum + weight, 0);
    let before = 0;
    sources.forEach((s, index) => {
      const place = at + CONSTRAINT + SOURCE * index, d = (place + 16) >> 3;
      this.chains.push({ node: s.node!, at: place });
      doubles[d] = s.weight / total;
      doubles[d + 1] = s.weight / (before + s.weight);
      if (s.translationOffset) toUnityPosition(s.translationOffset).toArray(doubles, d + 2);
      (s.rotationOffset ? unityEuler(s.rotationOffset) : new THREE.Quaternion()).toArray(doubles, d + 5);
      before += s.weight;
    });

    const upVector = asRawUnityVector(constraint.worldUpVector ?? { x: 0, y: 1, z: 0 });
    let upKind = 0;
    switch (readRuntimeNumber(constraint.worldUpType) ?? 0) {
      case 1:
        if (worldUpObject) upKind = 1;
        else upVector.set(0, 1, 0);
        break;
      case 2:
        if (worldUpObject) upKind = 2;
        break;
      case 3:
        break;
      case 4:
        upKind = 3;
        break;
      default:
        upVector.set(0, 1, 0);
    }
    const offset = asConstraintRotationOffset(constraint.rotationOffset);
    const { rotationAtRest, translationAtRest } = constraint;
    this.chains.push({ node: owner, at: at + 16 });
    if (upKind === 1 || upKind === 2) this.chains.push({ node: worldUpObject!, at: at + 28 });
    ints.set([KINDS.indexOf(type), sources.length, at + CONSTRAINT,
      (rotationAtRest ? 1 : 0) | (translationAtRest ? 2 : 0) | (offset ? 4 : 0)], at >> 2);
    ints.set([upKind, readRuntimeNumber(constraint.translationAxis) ?? ALL_AXES,
      readRuntimeNumber(constraint.rotationAxis) ?? ALL_AXES], (at + 40) >> 2);
    const d = (at + 64) >> 3;
    doubles[d] = THREE.MathUtils.clamp(readRuntimeNumber(constraint.weight) ?? 1, 0, 1);
    if (rotationAtRest) {
      const angles = asRawUnityVector(rotationAtRest);
      angles.toArray(doubles, d + 1);
      unityEuler(angles).toArray(doubles, d + 4);
    }
    if (translationAtRest) asRawUnityVector(translationAtRest).toArray(doubles, d + 8);
    if (constraint.translationOffset) asRawUnityVector(constraint.translationOffset).toArray(doubles, d + 11);
    if (offset) unityEuler(offset).toArray(doubles, d + 14);
    if (type === "aim") {
      const aim = asRawUnityVector(constraint.aimVector ?? { x: 0, y: 0, z: 1 });
      const frame = unityLookRotation(aim, asRawUnityVector(constraint.upVector ?? { x: 0, y: 1, z: 0 })).invert();
      aim.normalize().toArray(doubles, d + 18);
      frame.toArray(doubles, d + 21);
      upVector.toArray(doubles, d + 25);
    }
  }

  // Finds the nodes of the constraints and their ancestors, again after a change of the scene graph.
  private followGraph() {
    if (this.graphVersion === sceneGraphVersion()) return;
    this.graphVersion = sceneGraphVersion();
    const above = new Set<THREE.Object3D>(), loose = new Set<THREE.Object3D>();
    for (let node: THREE.Object3D | null = this.graph.root; node; node = node.parent) above.add(node);
    this.kept.clear();
    const chains = new Map<THREE.Object3D, { first: number; count: number; kept: number }>(), nodes: THREE.Object3D[] = [];
    for (const { node } of this.chains) {
      if (chains.has(node)) continue;
      const first = nodes.length;
      let kept = -1;
      for (let current: THREE.Object3D | null = node; current; current = current.parent) {
        if (!isStored(current)) loose.add(current);
        if (kept < 0 && (kindOfNode(current) === 0 || current.updateWorldMatrix !== THREE.Object3D.prototype.updateWorldMatrix)) {
          if (!above.has(current)) throw new Error(`${current.name}: a constraint's node outside the node memory`);
          kept = nodes.length - first;
          this.kept.add(current);
        }
        nodes.push(current);
      }
      const count = nodes.length - first;
      chains.set(node, { first, count, kept: kept < 0 ? count : kept });
    }

    const bytes = TRANSFORM * loose.size + LINK * nodes.length;
    if (bytes > this.links.bytes) {
      letGo(this.links);
      this.links = hold(this, bytes);
    }
    const linksAt = this.links.at + TRANSFORM * loose.size;
    this.loose = [...loose].map((node, index) => ({ node, at: this.links.at + TRANSFORM * index }));
    const transforms = new Map(this.loose.map(({ node, at }) => [node, at]));
    nodes.forEach((node, index) => ints.set([transforms.get(node) ?? trs.byteOffset + slot(node) * TRS * 8, slot(node), kindOfNode(node)],
      (linksAt + LINK * index) >> 2));
    for (const { node, at } of this.chains) {
      const { first, count, kept } = chains.get(node)!;
      ints.set([linksAt + LINK * first, count, kept], at >> 2);
    }
  }

  // Constraint reads refresh their own parent chains, so no full-graph refresh is needed here; the caller refreshes the
  // whole graph afterwards. reactivated: the character was switched off and on again since it was instantiated.
  update(reactivated = false) {
    const run = this.last = reactivated ? this.reactivated : this.instantiated;
    if (!run.count) return;
    this.followGraph();
    for (const node of this.kept) node.updateWorldMatrix(true, false);
    for (const { node, at } of this.loose) {
      node.quaternion.toArray(doubles as unknown as number[], at >> 3);
      node.position.toArray(doubles, (at >> 3) + 4);
      node.scale.toArray(doubles, (at >> 3) + 7);
    }
    kernel.constraints_apply(run.at, run.at + 4 * run.count);
  }

  // Of the last update.
  diagnostics(): RuntimeConstraintDebug {
    return makeRuntimeConstraintDebug(this.setup, this.last.all.map(({ type, ownerPath, ownerName, owner, sourceDebug, skipped, at }) => {
      const applied = !skipped && ints[(at + 52) >> 2] !== 0;
      const { status, reason } = skipped ?? (applied ? { status: "applied", reason: APPLIED[type] }
        : { status: "skipped", reason: "aim constraint target direction or source weight was invalid" });
      return { type, status, reason, ownerPath, ownerName, resolvedOwner: Boolean(owner.node), applied, sources: sourceDebug };
    }));
  }
}

const APPLIED: Record<string, string> = {
  parent: "parent constraint applied with height-scaled translation offsets",
  rotation: "rotation constraint applied with weighted source rotations",
  position: "position constraint applied in the parent space",
  aim: "aim constraint applied with exported aim/up vectors",
};

// ConstraintManager::Update (Unity 2022.3 and 6000.0): the constraints run by descending weight. A constraint weighs its
// place among those of its GameObject, counted from the last one registered, plus the constraints below it, plus that
// sum of every constraint whose sources depend on it. So on one GameObject the first registered runs first and the last
// one decides. Constraints of equal weight do not depend on each other. `registered` must keep the order of registration
// on each GameObject.
function constraintManagerOrder(registered: ResolvedRuntimeConstraint[]) {
  const live = registered.filter(({ source, owner, sources }) =>
    source.enabled !== false && source.active !== false && owner.node && sources.length > 0);
  const byNode = new Map<THREE.Object3D, ResolvedRuntimeConstraint[]>();
  for (const constraint of live) {
    const own = byNode.get(constraint.owner.node!);
    if (own) own.push(constraint);
    else byNode.set(constraint.owner.node!, [constraint]);
  }
  const base = new Map(live.map((constraint) => {
    const node = constraint.owner.node!;
    const own = byNode.get(node)!;
    let below = -own.length;
    node.traverse((child) => { below += byNode.get(child)?.length ?? 0; });
    return [constraint, own.length - own.indexOf(constraint) + below] as const;
  }));
  const collect = (constraint: ResolvedRuntimeConstraint, found: Set<ResolvedRuntimeConstraint>) => {
    for (const source of constraint.sources) {
      for (let node = source.node; node; node = node.parent) {
        for (const above of byNode.get(node) ?? []) {
          if (found.has(above)) continue;
          found.add(above);
          collect(above, found);
        }
      }
    }
    return found;
  };
  const weight = new Map(base);
  for (const constraint of live) {
    for (const above of collect(constraint, new Set())) weight.set(above, weight.get(above)! + base.get(constraint)!);
  }
  const order = [...live].sort((a, b) => weight.get(b)! - weight.get(a)!);
  return order.concat(registered.filter((constraint) => !weight.has(constraint)));
}

export function applyUnityRuntimeConstraints(
  graph: UnityConstraintRuntimeGraph,
  setup: RuntimeConstraintSetupSource | undefined,
  characterModelScale: number
): RuntimeConstraintDebug | null {
  if (!setup) {
    return null;
  }

  const runtime = new UnityConstraintRuntime(graph, setup, characterModelScale);
  runtime.update();
  graph.root.updateMatrixWorld(true);
  return runtime.diagnostics();
}

function makeRuntimeConstraintDebug(
  setup: RuntimeConstraintSetupSource,
  entries: RuntimeConstraintDebug["constraints"]
): RuntimeConstraintDebug {
  const resolvedCount = entries.filter((entry) =>
    entry.resolvedOwner && entry.sources.length > 0 && entry.sources.every((source) => source.resolvedSource)
  ).length;
  return {
    version: setup.version ?? null,
    sourceKind: setup.sourceKind ?? null,
    constraintCount: entries.length,
    resolvedCount,
    unresolvedCount: entries.length - resolvedCount,
    appliedCount: entries.filter((entry) => entry.applied).length,
    warnings: Array.isArray(setup.warnings)
      ? setup.warnings.filter((entry): entry is string => typeof entry === "string")
      : [],
    constraints: entries,
  };
}

function resolveRuntimeConstraint(
  graph: UnityConstraintRuntimeGraph,
  constraint: RuntimeConstraintSource,
  characterModelScale: number
): ResolvedRuntimeConstraint {
  const type = readRuntimeString(constraint.type) ?? "unknown";
  const ownerPath = readRuntimeString(constraint.ownerPath);
  const ownerName = readRuntimeString(constraint.ownerName);
  const owner = resolveConstraintGraphNode(graph, ownerPath, ownerName);
  const worldUpObject = resolveConstraintGraphNode(
    graph,
    readRuntimeString(constraint.worldUpObjectPath),
    readRuntimeString(constraint.worldUpObjectName)
  ).node;
  const sourceRows = Array.isArray(constraint.sources) ? constraint.sources : [];
  const sources = sourceRows.map((source) =>
    resolveConstraintSource(graph, source, characterModelScale, type !== "position")
  );
  const sourceDebug = sources.map((source) => source.debug);
  return {
    source: constraint,
    type,
    ownerPath,
    ownerName,
    owner,
    worldUpObject,
    sources,
    sourceDebug,
    skipped: skipReason(constraint, type, owner, sources),
    at: 0,
  };
}

function skipReason(constraint: RuntimeConstraintSource, type: string, owner: ResolvedRuntimeConstraint["owner"],
  sources: ResolvedConstraintSource[]) {
  if (constraint.enabled === false || constraint.active === false) {
    return { status: "skipped", reason: "constraint component is disabled" };
  }
  if (!owner.node) return { status: "unresolved", reason: owner.reason };
  if (sources.length === 0) return { status: "unresolved", reason: "constraint has no source transforms" };
  const unresolvedSource = sources.find((source) => !source.node);
  if (unresolvedSource) {
    return { status: "unresolved", reason: unresolvedSource.debug.sourceName
      ? `source transform ${unresolvedSource.debug.sourceName} was not uniquely resolved`
      : "constraint source transform was not resolved" };
  }
  if (!KINDS.includes(type)) return { status: "skipped", reason: `unsupported constraint type ${type}` };
  if (!sources.some(({ weight }) => weight > 0)) {
    return { status: "skipped", reason: type === "aim" ? "aim constraint target direction or source weight was invalid"
      : `${type} constraint has no positive source weight` };
  }
  return null;
}

function resolveConstraintSource(
  graph: UnityConstraintRuntimeGraph,
  source: RuntimeConstraintBindingSource,
  characterModelScale: number,
  reboundByName: boolean
): ResolvedConstraintSource {
  const sourcePath = readRuntimeString(source.sourcePath);
  const sourceName = readRuntimeString(source.sourceName);
  // ModelUtility.ConstraintSetup rebinds Rotation / Parent / Aim sources by name; PositionConstraint sources keep
  // their serialized prefab references.
  const resolved = reboundByName
    ? resolveReboundConstraintSourceNode(graph, sourcePath, sourceName)
    : resolveConstraintGraphNode(graph, sourcePath, null);
  const weight = readRuntimeNumber(source.weight) ?? 1;
  const translationOffset = asConstraintTranslationOffset(
    source.translationOffset,
    characterModelScale
  );
  const rotationOffset = asConstraintRotationOffset(source.rotationOffset);
  return {
    node: resolved.node,
    weight,
    translationOffset,
    rotationOffset,
    debug: {
      sourcePath,
      sourceName,
      weight,
      resolvedSource: Boolean(resolved.node),
      translationOffset: translationOffset
        ? { x: translationOffset.x, y: translationOffset.y, z: translationOffset.z }
        : null,
      rotationOffset: rotationOffset
        ? { x: rotationOffset.x, y: rotationOffset.y, z: rotationOffset.z }
        : null,
    },
  };
}

function resolveReboundConstraintSourceNode(
  graph: UnityConstraintRuntimeGraph,
  sourcePath: string | null,
  sourceName: string | null
): { node: THREE.Object3D | null; reason: string } {
  // ModelUtility.ConstraintSetup deliberately discards the source prefab
  // reference and finds the first transform with the same name under the
  // currently combined model. Traversing the live root also excludes detached
  // body/head skeleton branches that remain addressable by their old paths.
  if (sourceName) {
    let match: THREE.Object3D | null = null;
    graph.root.traverse((node) => {
      if (!match && node.name === sourceName) {
        match = node;
      }
    });
    if (match) {
      return { node: match, reason: "rebound by transform name in the combined model" };
    }
  }
  return resolveConstraintGraphNode(graph, sourcePath, sourceName);
}

function resolveConstraintGraphNode(
  graph: UnityConstraintRuntimeGraph,
  path: string | null,
  name: string | null
): { node: THREE.Object3D | null; reason: string } {
  if (path) {
    const exact = graph.nodeByPath.get(path);
    if (exact) {
      return { node: exact, reason: "resolved by transform path" };
    }
  }
  if (!name) {
    return { node: null, reason: "constraint transform path and name are missing" };
  }
  const candidates: THREE.Object3D[] = [];
  for (const node of graph.nodeByPath.values()) {
    if (node.name === name) {
      candidates.push(node);
    }
  }
  if (candidates.length === 1) {
    return { node: candidates[0], reason: "resolved by exact transform name" };
  }
  if (candidates.length > 1) {
    return { node: null, reason: `transform name ${name} matched ${candidates.length} nodes` };
  }
  return { node: null, reason: `transform name ${name} was not found` };
}

// ---- Unity-space evaluation ----
// src/engine/wasm/constraints.c solves the constraints in Unity space with Unity's conventions (Quaternion.Euler =
// Y * X * Z, LookRotation basis right = up x forward) and writes them back to the engine nodes: engine p = (-x, y, z),
// q = (x, -y, -z, w). Weights are normalized by their sum, negative weights ignored. Affected axes take the constrained
// local value, the others the at-rest value; the result blends from the at-rest value by the constraint weight (weight 0 = at rest).
//   ParentConstraint: per source position + source rotation * translation offset and source rotation * offset.
//   PositionConstraint: the weighted source position in the parent space plus m_TranslationOffset (parent space: at rest the
//     offset turns the knee midpoint of body 21/0824 into its CL_ThighSphereCollider m_TranslationAtRest).
//   RotationConstraint: weighted source rotation * rotation offset.
//   AimConstraint: aim vector toward the weighted source position, up vector toward the world up of m_UpType (SceneUp 0,
//     ObjectUp 1, ObjectRotationUp 2, Vector 3, None 4), then the rotation offset.

const toUnityPosition = (v: THREE.Vector3) => new THREE.Vector3(-v.x, v.y, v.z);

// UnityEngine.Quaternion.Euler (degrees): z, then x, then y about the fixed axes.
function unityEuler(degrees: THREE.Vector3) {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(degrees.x),
    THREE.MathUtils.degToRad(degrees.y),
    THREE.MathUtils.degToRad(degrees.z),
    "YXZ"
  ));
}

// UnityEngine.Quaternion.LookRotation(forward, up).
function unityLookRotation(forward: THREE.Vector3, up: THREE.Vector3) {
  const f = forward.clone().normalize();
  let r = new THREE.Vector3().crossVectors(up, f);
  if (r.lengthSq() < 1e-12) {
    // up parallel to forward: Unity falls back to a rotation that only aligns forward.
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), f);
  }
  r = r.normalize();
  const u = new THREE.Vector3().crossVectors(f, r);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, f));
}

function asRawUnityVector(value: UnityVectorLike): THREE.Vector3 {
  return readUnityVector3(value, new THREE.Vector3());
}

function asConstraintTranslationOffset(
  value: RuntimeConstraintBindingSource["translationOffset"],
  characterModelScale: number
): THREE.Vector3 | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  // Engine-space offset (mirrored) scaled like ModelUtility.ConstraintSetup's offset * height.
  return convertUnityPositionToThree(
    readUnityVector3(value, new THREE.Vector3())
  ).multiplyScalar(characterModelScale);
}

function asConstraintRotationOffset(
  value: RuntimeConstraintBindingSource["rotationOffset"]
): THREE.Vector3 | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  return readUnityVector3(value, new THREE.Vector3());
}

function readRuntimeString(value: unknown) {
  return typeof value === "string" ? value : null;
}

function readRuntimeNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
