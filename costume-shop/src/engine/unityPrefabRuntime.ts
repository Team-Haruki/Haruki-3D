import * as THREE from "three";
import type { RuntimeNumericArray } from "../runtime/runtimeTypes";
import { buildPrefabNodePathLookup } from "./prefabNodeLookup";
import { storeTransform,updateSceneMatrixWorld } from "./gl/sceneOrder.js";
import {
UnityConstraintRuntime,
applyUnityRuntimeConstraints,
type RuntimeConstraintDebug,
type RuntimeConstraintSetupSource,
} from "./unityConstraintRuntime";
import {
convertUnityPositionToThree,
getUnityWorldQuaternion,
convertUnityQuaternionToThree,
readUnityQuaternion,
readUnityVector3,
type UnityQuaternionLike,
type UnityVectorLike,
} from "./unityCoordinateConversion";

export type PrefabHeadFollowDebug = {
  active: boolean;
  sourcePath: string | null;
  targetPath: string | null;
  reason: string | null;
  setupVersion?: string;
  targetCount?: number;
  targetPaths?: string[];
  mountedHeadRootCount?: number;
  mountedHeadOriginPaths?: string[];
  assemblyCounts?: {
    inputTransforms: number;
    retainedTransforms: number;
    removedTransforms: number;
    capturedCommonRemovedTransforms: number;
    removedAtLeastCapturedCommonCount: boolean;
  };
  positionRoots?: PrefabHeadFollowNodeDebug[];
  keyNodes?: Record<string, PrefabHeadFollowNodeDebug | null>;
  assemblyDistances?: {
    bodyNeckToFaceNeck: number | null;
    bodyHeadToFaceHead: number | null;
  };
};

export type PrefabHeadFollowNodeDebug = {
  path: string;
  canonicalPath: string;
  parentPath: string | null;
  destroyed: boolean;
  localPosition: { x: number; y: number; z: number };
  localQuaternion: { x: number; y: number; z: number; w: number };
  worldPosition: { x: number; y: number; z: number };
  worldQuaternion: { x: number; y: number; z: number; w: number };
  worldForward: { x: number; y: number; z: number };
};

export type UnityPrefabSourceGraph = {
  root: THREE.Group;
  nodeByPath: Map<string, THREE.Object3D>;
  nodeByPathId: Map<number, THREE.Object3D>;
  ambiguousPaths: Set<string>;
  meshCarrierBindings: Array<{
    source: THREE.Object3D;
    target: THREE.Object3D;
  }>;
  bodyAttach: THREE.Object3D | null;
  bodyAttachPath: string | null;
  headRoot: THREE.Object3D | null;
  headRootPath: string | null;
  headOrigin: THREE.Object3D | null;
  headOriginPath: string | null;
  bodyRootBone: THREE.Object3D | null;
  bodyRootBonePath: string | null;
  headRendererPaths: string[];
  debug: PrefabHeadFollowDebug;
};

export type NativeMeshInstallDiagnostics = {
  meshCount: number;
  boneCount: number;
  skinnedMeshCount: number;
  skinBindings: NativeMeshSkinBindingDiagnostics[];
  error: string | null;
  warnings: string[];
};

export type NativeMeshSkinBindingDiagnostics = {
  meshName: string;
  partKind: string | null;
  rendererTransformPath: string | null;
  rootBonePath: string | null;
  rootBoneResolved: boolean;
  effectiveRootBonePath: string | null;
  effectiveRootBoneResolved: boolean;
  boneCount: number;
  restTranslation: { x: number; y: number; z: number };
  restScale: { x: number; y: number; z: number };
  restMatrixSpread: number;
  restMatrixSpreadBonePath: string | null;
};

export function applyUnityCharacterModelScale(
  graph: UnityPrefabSourceGraph,
  characterModelScale: number
) {
  // CharacterModel.Setup: PositionNote.localScale = Vector3.one * height (see costume_shop/heightPolicy).
  const scale = characterModelScale;
  const positionNote = graph.nodeByPath.get("body/Position");
  if (!positionNote) {
    throw new Error("Official CharacterModel PositionNote 'body/Position' was not found.");
  }
  positionNote.scale.setScalar(scale);
  positionNote.updateMatrix();
  graph.root.updateMatrixWorld(true);
  return positionNote;
}

type RuntimePrefabTransformSource = {
  pathId?: number;
  name?: string | null;
  transformPath?: string | null;
  poseRoot?: string | null;
  runtimePartIndex?: number;
  parentPathId?: number | null;
  childPathIds?: number[];
  localPosition?: UnityVectorLike;
  localRotation?: UnityQuaternionLike;
  localScale?: UnityVectorLike;
};

type RuntimePrefabRendererSource = {
  pathId?: number;
  typeName?: string | null;
  transformPathId?: number | null;
  transformPath?: string | null;
};

type RuntimePrefabGraphSource = {
  partKind?: string;
  transforms?: RuntimePrefabTransformSource[];
  renderers?: RuntimePrefabRendererSource[];
};

type RuntimeUnitySetupSource = {
  version?: string | number;
  prefabGraphs?: RuntimePrefabGraphSource[];
  bodyHeadAssembly?: RuntimeUnityBodyHeadAssemblySource;
  constraintSetup?: RuntimeConstraintSetupSource;
};

type RuntimeUnityBodyHeadAssemblySource = {
  version?: string | number;
  sourceKind?: string;
  parentRootPath?: string | null;
  parentAttachPath?: string | null;
  childRootPath?: string | null;
  childOriginPath?: string | null;
  parentingMode?: string;
  coordinateSpace?: string;
  faceRendererName?: string | null;
  combineNodeAName?: string | null;
  combineNodeBName?: string | null;
  childMoveSuffix?: string | null;
  parentCombineNodeAPath?: string | null;
  parentCombineNodeBPath?: string | null;
  childCombineNodeAPath?: string | null;
  childCombineNodeBPath?: string | null;
};

type RuntimeNativeMeshSetSource = {
  version?: string | number;
  meshes?: RuntimeNativeMeshSource[];
  warnings?: string[];
};

type RuntimeNativeMeshSource = {
  partKind?: string;
  meshPath?: string;
  meshName?: string;
  rendererPathId?: number;
  rendererTransformPathId?: number | null;
  rendererTransformPath?: string;
  rootBonePathId?: number | null;
  rootBonePath?: string | null;
  bonePathIds?: number[];
  bonePaths?: string[];
  boneInverseBindMatrices?: RuntimeNumericArray;
  submeshes?: RuntimeNativeSubmeshSource[];
  positions?: RuntimeNumericArray;
  normals?: RuntimeNumericArray;
  tangents?: RuntimeNumericArray;
  uv0?: RuntimeNumericArray;
  uv1?: RuntimeNumericArray;
  uv2?: RuntimeNumericArray;
  colors?: RuntimeNumericArray;
  skinIndices?: RuntimeNumericArray;
  skinWeights?: RuntimeNumericArray;
  morphTargets?: RuntimeNativeMorphTargetSource[];
};

type RuntimeNativeSubmeshSource = {
  slotIndex: number;
  materialKey: string;
  materialFileId?: number;
  materialPathId?: number;
  materialName?: string;
  start?: number;
  count?: number;
  indices?: RuntimeNumericArray;
};

type RuntimeNativeMorphTargetSource = {
  name?: string;
  indices?: RuntimeNumericArray;
  hasPositionDeltas?: boolean;
  positionDeltas?: RuntimeNumericArray;
  hasNormalDeltas?: boolean;
  normalDeltas?: RuntimeNumericArray;
  hasTangentDeltas?: boolean;
  tangentDeltas?: RuntimeNumericArray;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

// The composed parts' runtime setup (src/parts/runtimePartComposer.ts: runtimeExtension.pjskSpringBone).
function readRuntimeUnitySetup0414(extension: unknown): RuntimeUnitySetupSource | null {
  const setup = asRecord(asRecord(asRecord(extension).pjskSpringBone).runtimeUnitySetup) as RuntimeUnitySetupSource;
  return setup.version === "0414" ? setup : null;
}

function readRuntimeNativeMeshSet0414(extension: unknown): RuntimeNativeMeshSetSource | null {
  const payload = asRecord(extension);
  const nativeMeshes = asRecord(payload.nativeMeshes) as RuntimeNativeMeshSetSource;
  return nativeMeshes.version === "0414" ? nativeMeshes : null;
}

function resolvePrefabGraphNode(
  nodeByPath: ReadonlyMap<string, THREE.Object3D>,
  candidates: readonly (string | null | undefined)[]
) {
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    const node = nodeByPath.get(candidate);
    if (node) {
      return { path: candidate, node };
    }
  }
  return null;
}

function isModelCombineSetupAssembly(
  assembly: RuntimeUnityBodyHeadAssemblySource | undefined
): assembly is RuntimeUnityBodyHeadAssemblySource {
  return assembly?.parentingMode === "model_combine_setup";
}

function setParentKeepingLocal(child: THREE.Object3D, parent: THREE.Object3D) {
  if (child.parent) {
    child.parent.remove(child);
  }
  parent.add(child);
  child.updateMatrix();
}

function drainChildrenKeepingLocal(
  sourceParent: THREE.Object3D,
  destParent: THREE.Object3D
) {
  while (sourceParent.children.length > 0) {
    setParentKeepingLocal(sourceParent.children[0], destParent);
  }
}

function moveFaceRendererTransforms(
  nodeByPath: Map<string, THREE.Object3D>,
  rendererPaths: readonly string[],
  destParent: THREE.Object3D,
) {
  const movedPaths: string[] = [];
  const movedNodes = new Set<THREE.Object3D>();
  for (const rendererPath of rendererPaths) {
    const node = nodeByPath.get(rendererPath);
    if (node && !movedNodes.has(node)) {
      setParentKeepingLocal(node, destParent);
      movedNodes.add(node);
      movedPaths.push(rendererPath);
    }
  }
  return movedPaths;
}

function detachRuntimeSubtree(
  node: THREE.Object3D,
  nodeByPath: Map<string, THREE.Object3D>,
  nodeByPathId: Map<number, THREE.Object3D>
) {
  if (node.parent) {
    node.parent.remove(node);
  }
  const detached = new Set<THREE.Object3D>();
  node.traverse((child) => {
    child.userData.pjskModelCombineDestroyed = true;
    detached.add(child);
  });
  for (const [path, candidate] of nodeByPath.entries()) {
    if (detached.has(candidate)) {
      nodeByPath.delete(path);
    }
  }
  for (const [pathId, candidate] of nodeByPathId.entries()) {
    if (detached.has(candidate)) {
      nodeByPathId.delete(pathId);
    }
  }
}

function replacePathIdNodeReferences(
  nodeByPathId: Map<number, THREE.Object3D>,
  source: THREE.Object3D,
  replacement: THREE.Object3D
) {
  for (const [pathId, candidate] of nodeByPathId.entries()) {
    if (candidate === source) {
      nodeByPathId.set(pathId, replacement);
    }
  }
}

function applyOfficialModelCombineSetup(
  root: THREE.Group,
  nodeByPath: Map<string, THREE.Object3D>,
  nodeByPathId: Map<number, THREE.Object3D>,
  assembly: RuntimeUnityBodyHeadAssemblySource,
  headRendererPaths: readonly string[]
) {
  const childMoveSuffix = assembly.childMoveSuffix ?? "_target";
  const parentRootPath = assembly.parentRootPath;
  const childRootPath = assembly.childRootPath;
  const bodyNodeA = resolvePrefabGraphNode(nodeByPath, [
    assembly.parentCombineNodeAPath ?? assembly.parentAttachPath,
  ]);
  const bodyNodeB = resolvePrefabGraphNode(nodeByPath, [
    assembly.parentCombineNodeBPath,
  ]);
  const faceNodeA = resolvePrefabGraphNode(nodeByPath, [
    assembly.childCombineNodeAPath ?? assembly.childOriginPath,
  ]);
  const faceNodeB = resolvePrefabGraphNode(nodeByPath, [
    assembly.childCombineNodeBPath,
  ]);
  const childRoot = resolvePrefabGraphNode(nodeByPath, [childRootPath]);

  if (
    !parentRootPath ||
    !childRootPath ||
    !bodyNodeA ||
    !bodyNodeB ||
    !faceNodeA ||
    !faceNodeB ||
    !childRoot
  ) {
    throw new Error("Official model_combine_setup paths were not fully resolved.");
  }

  drainChildrenKeepingLocal(bodyNodeB.node, faceNodeB.node);

  const bodyNodeAParent = bodyNodeA.node.parent;
  const faceNodeAParent = faceNodeA.node.parent;
  if (bodyNodeAParent && faceNodeAParent) {
    // CharacterNode.ModelCombineSetup moves the face Neck's length targets
    // before copying the body pose. Unity's SetParent keeps their world pose.
    for (const child of [...faceNodeA.node.children]) {
      if (child.name.endsWith(childMoveSuffix)) bodyNodeAParent.attach(child);
    }
    const movedRendererPaths = moveFaceRendererTransforms(
      nodeByPath,
      headRendererPaths,
      nodeByPath.get(parentRootPath) ?? bodyNodeAParent,
    );
    const missingRendererPaths = headRendererPaths.filter(
      (path) => !movedRendererPaths.includes(path)
    );
    if (missingRendererPaths.length > 0) {
      throw new Error(
        `Official model_combine_setup head renderers were not moved: ${missingRendererPaths.join(", ")}.`
      );
    }
    const requiredFaceRendererPath =
      `${childRootPath}/${assembly.faceRendererName ?? "Face"}`;
    if (!movedRendererPaths.includes(requiredFaceRendererPath)) {
      throw new Error(
        `Official model_combine_setup face renderer '${requiredFaceRendererPath}' was not moved.`
      );
    }
    setParentKeepingLocal(faceNodeA.node, bodyNodeAParent);
  }

  faceNodeA.node.position.copy(bodyNodeA.node.position);
  faceNodeA.node.quaternion.copy(bodyNodeA.node.quaternion);
  faceNodeA.node.scale.copy(bodyNodeA.node.scale);
  faceNodeA.node.updateMatrix();
  faceNodeB.node.position.copy(bodyNodeB.node.position);
  faceNodeB.node.quaternion.copy(bodyNodeB.node.quaternion);
  faceNodeB.node.scale.copy(bodyNodeB.node.scale);
  faceNodeB.node.updateMatrix();

  // Unity patches the body renderer's Neck/Head bone slots to the retained
  // face Neck/Head before destroying the body-side duplicates. Keep the
  // original body PathIDs as aliases to those retained nodes so native mesh
  // bindings reproduce the same object-reference replacement.
  replacePathIdNodeReferences(nodeByPathId, bodyNodeA.node, faceNodeA.node);
  replacePathIdNodeReferences(nodeByPathId, bodyNodeB.node, faceNodeB.node);

  detachRuntimeSubtree(bodyNodeB.node, nodeByPath, nodeByPathId);
  detachRuntimeSubtree(bodyNodeA.node, nodeByPath, nodeByPathId);
  // The instantiated face prefab is only an assembly input. Its wrapper,
  // control nodes, and duplicate Position -> Chest_const chain do not survive
  // ModelCombineSetup; Face/Neck/Head and its SkinnedMeshRenderers were
  // extracted above. Static renderers remain in the wrapper and are destroyed.
  detachRuntimeSubtree(childRoot.node, nodeByPath, nodeByPathId);

  nodeByPath.set(bodyNodeA.path, faceNodeA.node);
  nodeByPath.set(bodyNodeB.path, faceNodeB.node);
  if (assembly.parentAttachPath) {
    nodeByPath.set(assembly.parentAttachPath, faceNodeA.node);
  }
  if (assembly.parentCombineNodeBPath) {
    nodeByPath.set(assembly.parentCombineNodeBPath, faceNodeB.node);
  }

  root.updateMatrixWorld(true);

  return { bodyNodeA, bodyNodeB, faceNodeA, faceNodeB };
}

function collectOfficialHeadRendererPaths(
  extension: unknown,
  childRootPath: string
) {
  return [...new Set(
    (readRuntimeUnitySetup0414(extension)?.prefabGraphs ?? [])
      .flatMap((graph) => graph.renderers ?? [])
      .filter((renderer) => renderer.typeName === "SkinnedMeshRenderer")
      .map((renderer) => renderer.transformPath)
      .filter((path): path is string => Boolean(
        path && path.startsWith(`${childRootPath}/`)
      ))
  )];
}

function isDestroyedStaticFaceRenderer(
  extension: unknown,
  source: RuntimeNativeMeshSource
) {
  const setup = readRuntimeUnitySetup0414(extension);
  const childRootPath = setup?.bodyHeadAssembly?.childRootPath;
  const transformPath = source.rendererTransformPath;
  if (
    !childRootPath ||
    !transformPath?.startsWith(`${childRootPath}/`)
  ) {
    return false;
  }
  const matchingRenderers = (setup.prefabGraphs ?? [])
    .flatMap((graph) => graph.renderers ?? [])
    .filter((renderer) => renderer.transformPath === transformPath);
  return matchingRenderers.length > 0 && matchingRenderers.every(
    (renderer) => renderer.typeName !== "SkinnedMeshRenderer"
  );
}

function resolveOfficialBodyRootBone(
  extension: unknown,
  parentRootPath: string
) {
  const bodyMesh = (readRuntimeNativeMeshSet0414(extension)?.meshes ?? [])
    .find((mesh) =>
      mesh.rendererTransformPath?.startsWith(`${parentRootPath}/`) &&
      typeof mesh.rootBonePath === "string"
    );
  return bodyMesh?.rootBonePath ?? null;
}

function resolvePrefabInstanceRoot(
  source: RuntimePrefabTransformSource,
  sourceByPathId: ReadonlyMap<number, RuntimePrefabTransformSource>
) {
  let current = source;
  const visited = new Set<number>();
  while (typeof current.parentPathId === "number") {
    if (typeof current.pathId === "number" && !visited.add(current.pathId)) {
      throw new Error(`Runtime prefab graph contains a parent cycle at PathID ${current.pathId}.`);
    }
    const parent = sourceByPathId.get(current.parentPathId);
    if (!parent) {
      break;
    }
    current = parent;
  }
  return current;
}

function prefabInstanceKey(source: RuntimePrefabTransformSource) {
  const topLevelPath = source.transformPath?.split("/")[0];
  return topLevelPath
    ? `${source.runtimePartIndex ?? -1}:${topLevelPath}`
    : null;
}

function resolvePreferredPrefabRoots(
  extension: unknown,
  sourceByPathId: ReadonlyMap<number, RuntimePrefabTransformSource>
) {
  const preferredRootByKey = new Map<string, number>();
  for (const mesh of readRuntimeNativeMeshSet0414(extension)?.meshes ?? []) {
    if (typeof mesh.rendererTransformPathId !== "number") {
      continue;
    }
    const renderer = sourceByPathId.get(mesh.rendererTransformPathId);
    if (!renderer) {
      continue;
    }
    const root = resolvePrefabInstanceRoot(renderer, sourceByPathId);
    const key = prefabInstanceKey(renderer);
    if (!key || typeof root.pathId !== "number") {
      continue;
    }
    const previous = preferredRootByKey.get(key);
    if (previous !== undefined && previous !== root.pathId) {
      throw new Error(
        `Runtime native meshes reference multiple Unity prefab instances for '${key}' (${previous}, ${root.pathId}).`
      );
    }
    preferredRootByKey.set(key, root.pathId);
  }
  return preferredRootByKey;
}

function buildUnityPrefabNodes(extension: unknown, setup: RuntimeUnitySetupSource) {
  const prefabGraphs = setup.prefabGraphs ?? [];
  const root = storeTransform(new THREE.Group());
  root.name = "UnityPrefabSourceRoot";
  root.userData.pjskUnityPrefabSourceGraph = true;
  const nodeByPathId = new Map<number, THREE.Object3D>();
  const sourceByPathId = new Map<number, RuntimePrefabTransformSource>();
  const nodeByPath = new Map<string, THREE.Object3D>();
  const pathCounts = new Map<string, number>();

  for (const graph of prefabGraphs) {
    for (const transform of graph.transforms ?? []) {
      if (typeof transform.pathId !== "number" || !transform.transformPath) {
        continue;
      }
      sourceByPathId.set(transform.pathId, transform);
      pathCounts.set(
        transform.transformPath,
        (pathCounts.get(transform.transformPath) ?? 0) + 1
      );
    }
  }
  const ambiguousPaths = new Set(
    [...pathCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([path]) => path)
  );
  const preferredRootByKey = resolvePreferredPrefabRoots(extension, sourceByPathId);

  for (const graph of prefabGraphs) {
    for (const transform of graph.transforms ?? []) {
      if (typeof transform.pathId !== "number" || !transform.transformPath) {
        continue;
      }
      const node = storeTransform(new THREE.Object3D());
      node.name = transform.name ?? transform.transformPath.split("/").pop() ?? `path_${transform.pathId}`;
      node.userData.pjskTransformPath = transform.transformPath;
      node.userData.pjskRuntimePartIndex = transform.runtimePartIndex;
      node.userData.pjskPoseRoot = transform.poseRoot ?? null;
      node.position.copy(convertUnityPositionToThree(
        readUnityVector3(transform.localPosition, new THREE.Vector3())
      ));
      node.quaternion.copy(convertUnityQuaternionToThree(
        readUnityQuaternion(transform.localRotation)
      ));
      node.scale.copy(readUnityVector3(
        transform.localScale,
        new THREE.Vector3(1, 1, 1)
      ));
      node.updateMatrix();
      nodeByPathId.set(transform.pathId, node);
      const rootSource = resolvePrefabInstanceRoot(transform, sourceByPathId);
      const preferredRoot = preferredRootByKey.get(prefabInstanceKey(transform) ?? "");
      if (
        preferredRoot === undefined ||
        preferredRoot === rootSource.pathId ||
        !nodeByPath.has(transform.transformPath)
      ) {
        nodeByPath.set(transform.transformPath, node);
      }
    }
  }

  for (const [pathId, node] of nodeByPathId.entries()) {
    const source = sourceByPathId.get(pathId);
    const parentPathId = source?.parentPathId;
    const parent = typeof parentPathId === "number"
      ? nodeByPathId.get(parentPathId)
      : null;
    (parent ?? root).add(node);
  }

  root.updateMatrixWorld(true);
  return { root, nodeByPath, nodeByPathId, ambiguousPaths };
}

export function buildUnityPrefabSourceGraph(
  extension: unknown,
  meshCarrierRoot?: THREE.Object3D | null
): UnityPrefabSourceGraph | null {
  const setup = readRuntimeUnitySetup0414(extension);
  if (!setup?.prefabGraphs?.length) {
    return null;
  }

  const { root, nodeByPath, nodeByPathId, ambiguousPaths } = buildUnityPrefabNodes(extension, setup);
  root.updateMatrixWorld(true);
  const inputTransformCount = countRuntimeTransforms(root);
  const assembly = setup.bodyHeadAssembly;
  if (!isModelCombineSetupAssembly(assembly)) {
    throw new Error("Runtime package must provide the official model_combine_setup body/head assembly.");
  }
  const bodyAttach = resolvePrefabGraphNode(nodeByPath, [assembly.parentAttachPath]);
  const headRoot = resolvePrefabGraphNode(nodeByPath, [assembly.childRootPath]);
  const headOrigin = resolvePrefabGraphNode(nodeByPath, [assembly.childOriginPath]);
  if (!bodyAttach || !headRoot || !headOrigin) {
    throw new Error("Official model_combine_setup body/head roots were not fully resolved.");
  }
  const headRendererPaths = collectOfficialHeadRendererPaths(
    extension,
    headRoot.path
  );
  const modelCombine = applyOfficialModelCombineSetup(
    root,
    nodeByPath,
    nodeByPathId,
    assembly,
    headRendererPaths
  );
  const bodyRootBonePath = resolveOfficialBodyRootBone(extension, bodyAttach.path.split("/")[0]!);
  const bodyRootBone = bodyRootBonePath
    ? nodeByPath.get(bodyRootBonePath) ?? null
    : null;
  const retainedTransformCount = countRuntimeTransforms(root);
  const removedTransformCount = inputTransformCount - retainedTransformCount;

  const meshCarrierBindings: UnityPrefabSourceGraph["meshCarrierBindings"] = [];
  if (meshCarrierRoot) {
    const carrierNodeByPath = buildPrefabNodePathLookup(meshCarrierRoot);
    for (const [path, source] of nodeByPath.entries()) {
      const target = carrierNodeByPath.get(path);
      if (target) {
        meshCarrierBindings.push({ source, target });
      }
    }
  }

  const debug: PrefabHeadFollowDebug = {
    active: true,
    sourcePath: modelCombine.bodyNodeA.path,
    targetPath: modelCombine.faceNodeA.path,
    reason: null,
    setupVersion: String(setup.version ?? ""),
    mountedHeadRootCount: 1,
    mountedHeadOriginPaths: [modelCombine.faceNodeA.path],
    assemblyCounts: {
      inputTransforms: inputTransformCount,
      retainedTransforms: retainedTransformCount,
      removedTransforms: removedTransformCount,
      capturedCommonRemovedTransforms: 14,
      removedAtLeastCapturedCommonCount: removedTransformCount >= 14,
    },
    targetCount: meshCarrierBindings.length,
    targetPaths: meshCarrierBindings.slice(0, 24).map((binding) =>
      String(binding.source.userData.pjskTransformPath ?? binding.source.name)
    ),
    keyNodes: {
      runtimeMount: null,
      modelCombineBodyNeck: makePrefabNodeDebug(modelCombine.bodyNodeA.node, root),
      modelCombineFaceNeck: makePrefabNodeDebug(modelCombine.faceNodeA.node, root),
    },
  };

  return {
    root,
    nodeByPath,
    nodeByPathId,
    ambiguousPaths,
    meshCarrierBindings,
    bodyAttach: modelCombine.faceNodeA.node,
    bodyAttachPath: bodyAttach.path,
    headRoot: modelCombine.faceNodeA.node,
    headRootPath: modelCombine.faceNodeA.path,
    headOrigin: modelCombine.faceNodeA.node,
    headOriginPath: modelCombine.faceNodeA.path,
    bodyRootBone,
    bodyRootBonePath,
    headRendererPaths,
    debug,
  };
}

// A single part's prefab (a head accessory on its own): the graph without the official model_combine body/head
// assembly, so the body / head fields are null.
export function buildUnityPartPrefabSourceGraph(extension: unknown): UnityPrefabSourceGraph | null {
  const setup = readRuntimeUnitySetup0414(extension);
  if (!setup?.prefabGraphs?.length) {
    return null;
  }
  const { root, nodeByPath, nodeByPathId, ambiguousPaths } = buildUnityPrefabNodes(extension, setup);
  const transformCount = countRuntimeTransforms(root);
  return {
    root,
    nodeByPath,
    nodeByPathId,
    ambiguousPaths,
    meshCarrierBindings: [],
    bodyAttach: null,
    bodyAttachPath: null,
    headRoot: null,
    headRootPath: null,
    headOrigin: null,
    headOriginPath: null,
    bodyRootBone: null,
    bodyRootBonePath: null,
    headRendererPaths: [],
    debug: {
      active: false,
      sourcePath: null,
      targetPath: null,
      reason: "single part prefab (no model_combine_setup)",
      setupVersion: String(setup.version ?? ""),
      mountedHeadRootCount: 0,
      mountedHeadOriginPaths: [],
      assemblyCounts: {
        inputTransforms: transformCount,
        retainedTransforms: transformCount,
        removedTransforms: 0,
        capturedCommonRemovedTransforms: 0,
        removedAtLeastCapturedCommonCount: false,
      },
      targetCount: 0,
      targetPaths: [],
      keyNodes: { runtimeMount: null, modelCombineBodyNeck: null, modelCombineFaceNeck: null },
    },
  };
}

function countRuntimeTransforms(root: THREE.Object3D) {
  let count = 0;
  root.traverse((node) => {
    if (node !== root) {
      count += 1;
    }
  });
  return count;
}

export function installUnityRuntimeNativeMeshes(
  graph: UnityPrefabSourceGraph,
  extension: unknown
): NativeMeshInstallDiagnostics {
  const nativeMeshes = readRuntimeNativeMeshSet0414(extension);
  const meshes = nativeMeshes?.meshes ?? [];
  if (!nativeMeshes || meshes.length === 0) {
    return {
      meshCount: 0,
      boneCount: graph.nodeByPath.size,
      skinnedMeshCount: 0,
      skinBindings: [],
      error: "Unity runtime nativeMeshes version 0414 is missing or empty.",
      warnings: nativeMeshes?.warnings ?? [],
    };
  }

  let meshCount = 0;
  let skinnedMeshCount = 0;
  const skinBindings: NativeMeshSkinBindingDiagnostics[] = [];
  const warnings = [...(nativeMeshes.warnings ?? [])];
  const fatalErrors: string[] = [];
  graph.root.updateMatrixWorld(true);

  for (const source of meshes) {
    if (isDestroyedStaticFaceRenderer(extension, source)) {
      continue;
    }
    const targetPath = source.rendererTransformPath;
    const bonePaths = source.bonePaths ?? [];
    const bonePathIds = source.bonePathIds ?? [];
    const ambiguousLegacyPaths = [
      ...(typeof source.rendererTransformPathId !== "number" ? [targetPath] : []),
      ...(bonePathIds.length === 0 ? bonePaths : []),
      ...(typeof source.rootBonePathId !== "number" ? [source.rootBonePath] : []),
    ].filter((path): path is string => Boolean(path && graph.ambiguousPaths.has(path)));
    if (ambiguousLegacyPaths.length > 0) {
      const error = `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has an ambiguous legacy PathID-less skin binding (${[...new Set(ambiguousLegacyPaths)].join(", ")}); regenerate it with a current Haruki-3D-Exporter.`;
      warnings.push(error);
      fatalErrors.push(error);
      continue;
    }
    if (bonePathIds.length > 0 && bonePathIds.length !== bonePaths.length) {
      const error = `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has ${bonePaths.length} bone paths but ${bonePathIds.length} bone PathIDs; regenerate it with a current Haruki-3D-Exporter.`;
      warnings.push(error);
      fatalErrors.push(error);
      continue;
    }
    const parent = typeof source.rendererTransformPathId === "number"
      ? graph.nodeByPathId.get(source.rendererTransformPathId)
      : targetPath
        ? graph.nodeByPath.get(targetPath)
        : null;
    if (!parent) {
      const error = `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' skipped: renderer transform '${targetPath ?? "<null>"}' was not found.`;
      warnings.push(error);
      fatalErrors.push(error);
      continue;
    }

    const geometry = buildUnityRuntimeNativeGeometry(source);
    if (!geometry) {
      const error = `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' skipped: invalid geometry payload.`;
      warnings.push(error);
      fatalErrors.push(error);
      continue;
    }

    const submeshes = source.submeshes ?? [];
    if (submeshes.length === 0 || geometry.groups.length !== submeshes.length) {
      geometry.dispose();
      const error = `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has no exact submesh/material-slot mapping.`;
      warnings.push(error);
      fatalErrors.push(error);
      continue;
    }
    const materials = submeshes.map((submesh, index) => {
      if (!submesh.materialKey || typeof submesh.slotIndex !== "number") {
        throw new Error(
          `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has a submesh without material identity; regenerate it with Haruki-3D-Exporter materialKey runtime support.`
        );
      }
      if (submesh.slotIndex !== index) {
        throw new Error(
          `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' material slot ${submesh.slotIndex} is out of order; expected ${index}.`
        );
      }
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: geometry.hasAttribute("color"),
      });
      material.name = submesh.materialName ?? source.meshName ?? source.meshPath ?? "native_material";
      material.userData.pjskMaterialKey = submesh.materialKey;
      material.userData.pjskMaterialSlotIndex = submesh.slotIndex;
      material.userData.pjskPlaceholderMaterial = true;
      return material;
    });
    const meshMaterials = materials;
    const meshName = source.meshName ?? source.meshPath?.split("/").pop() ?? "UnityNativeMesh";
    // An empty bone slot (path "", a null PPtr no vertex weighs on) keeps its index with the renderer's node.
    const bones = bonePaths
      .map((path, index) => path === ""
        ? parent
        : bonePathIds.length > 0
          ? graph.nodeByPathId.get(bonePathIds[index]!)
          : graph.nodeByPath.get(path))
      .filter((node): node is THREE.Object3D => Boolean(node));

    let mesh: THREE.Mesh | THREE.SkinnedMesh;
    let skinnedMeshForBind: THREE.SkinnedMesh | null = null;
    let skeletonBones: THREE.Object3D[] = [];
    if (bonePaths.length > 0) {
      if (bones.length !== bonePaths.length) {
        const error = `Native mesh '${source.meshPath ?? meshName}' skipped: ${bonePaths.length - bones.length} skin bones were unresolved.`;
        warnings.push(error);
        fatalErrors.push(error);
        geometry.dispose();
        continue;
      }
      const skinned = storeTransform(new THREE.SkinnedMesh(geometry, meshMaterials));
      mesh = skinned;
      skinnedMeshForBind = skinned;
      skeletonBones = bones;
      skinnedMeshCount += 1;
    } else {
      mesh = storeTransform(new THREE.Mesh(geometry, meshMaterials));
    }

    mesh.name = meshName;
    mesh.userData.pjskNativeUnityMesh = true;
    mesh.userData.pjskPartKind = source.partKind ?? null;
    mesh.userData.pjskRendererPathId = source.rendererPathId ?? null;
    mesh.frustumCulled = false;
    parent.add(mesh);
    if (skinnedMeshForBind) {
      graph.root.updateMatrixWorld(true);
      skinnedMeshForBind.updateMatrixWorld(true);
      const inverseBindMatrices = buildUnityRuntimeBoneInverseBindMatrices(
        source,
        skeletonBones.length
      );
      const rendererBindMatrix = skinnedMeshForBind.matrixWorld.clone();
      if (inverseBindMatrices.length > 0) {
        // Unity stores bind poses in mesh-local space:
        //   world = boneWorld * unityBindPose * vertex.
        // Three.js also applies the SkinnedMesh bind matrix around skinning, so
        // using the Unity matrix directly would apply a non-identity renderer
        // transform twice. Convert it to Three's bone-inverse space:
        //   threeBoneInverse = unityBindPose * inverse(rendererBindMatrix).
        const rendererBindMatrixInverse = rendererBindMatrix.clone().invert();
        for (const inverseBindMatrix of inverseBindMatrices) {
          inverseBindMatrix.multiply(rendererBindMatrixInverse);
        }
      }
      const skeleton = new THREE.Skeleton(
        skeletonBones as unknown as THREE.Bone[],
        inverseBindMatrices.length > 0 ? inverseBindMatrices : undefined
      );
      if (inverseBindMatrices.length === 0) {
        skeleton.calculateInverses();
      }
      skinnedMeshForBind.bind(skeleton, rendererBindMatrix);
      const restTransform = makeSkinRestTransform(
        skeletonBones[0]!,
        skeleton.boneInverses[0]!
      );
      const restMatrixSpread = measureSkinRestMatrixSpread(
        skeletonBones,
        skeleton.boneInverses
      );
      // The SkinnedMeshRenderer's effective rootBone (ModelCombineSetup gives head renderers the body root bone): Unity
      // draws the skinned result in its space, so the official programs read object space from it.
      const effectiveRootBone = targetPath && graph.headRendererPaths.includes(targetPath)
        ? graph.bodyRootBone ?? null
        : typeof source.rootBonePathId === "number"
          ? graph.nodeByPathId.get(source.rootBonePathId) ?? null
          : source.rootBonePath
            ? graph.nodeByPath.get(source.rootBonePath) ?? null
            : null;
      mesh.userData.pjskUnityRootBone = effectiveRootBone;
      skinBindings.push({
        meshName,
        partKind: source.partKind ?? null,
        rendererTransformPath: targetPath ?? null,
        rootBonePath: source.rootBonePath ?? null,
        rootBoneResolved: typeof source.rootBonePathId === "number"
          ? graph.nodeByPathId.has(source.rootBonePathId)
          : source.rootBonePath
            ? graph.nodeByPath.has(source.rootBonePath)
            : false,
        effectiveRootBonePath: targetPath && graph.headRendererPaths.includes(targetPath)
          ? graph.bodyRootBonePath
          : source.rootBonePath ?? null,
        effectiveRootBoneResolved: targetPath && graph.headRendererPaths.includes(targetPath)
          ? Boolean(graph.bodyRootBone)
          : typeof source.rootBonePathId === "number"
            ? graph.nodeByPathId.has(source.rootBonePathId)
            : source.rootBonePath
              ? graph.nodeByPath.has(source.rootBonePath)
              : false,
        boneCount: skeletonBones.length,
        ...restTransform,
        ...restMatrixSpread,
      });
    }
    meshCount += 1;
  }

  graph.root.updateMatrixWorld(true);
  return {
    meshCount,
    boneCount: graph.nodeByPath.size,
    skinnedMeshCount,
    skinBindings,
    error: fatalErrors.length > 0
      ? fatalErrors.join(" ")
      : meshCount > 0
        ? null
        : "Unity runtime nativeMeshes did not produce any renderable mesh.",
    warnings,
  };
}

function makeSkinRestTransform(
  bone: THREE.Object3D,
  inverseBindMatrix: THREE.Matrix4
) {
  const matrix = new THREE.Matrix4()
    .multiplyMatrices(bone.matrixWorld, inverseBindMatrix);
  const translation = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(translation, rotation, scale);
  return {
    restTranslation: vectorDebugSnapshot(translation),
    restScale: vectorDebugSnapshot(scale),
  };
}

function measureSkinRestMatrixSpread(
  bones: readonly THREE.Object3D[],
  inverseBindMatrices: readonly THREE.Matrix4[]
) {
  if (bones.length < 2 || inverseBindMatrices.length !== bones.length) {
    return {
      restMatrixSpread: 0,
      restMatrixSpreadBonePath: null,
    };
  }
  const reference = new THREE.Matrix4()
    .multiplyMatrices(bones[0]!.matrixWorld, inverseBindMatrices[0]!);
  const candidate = new THREE.Matrix4();
  let maxDifference = 0;
  let maxDifferenceBonePath: string | null = null;
  for (let index = 1; index < bones.length; index += 1) {
    candidate.multiplyMatrices(bones[index]!.matrixWorld, inverseBindMatrices[index]!);
    for (let element = 0; element < 16; element += 1) {
      const difference = Math.abs(
        candidate.elements[element]! - reference.elements[element]!
      );
      if (difference > maxDifference) {
        maxDifference = difference;
        maxDifferenceBonePath = String(
          bones[index]!.userData.pjskTransformPath ?? bones[index]!.name
        );
      }
    }
  }
  const restMatrixSpread = Number(maxDifference.toFixed(6));
  return {
    restMatrixSpread,
    restMatrixSpreadBonePath:
      restMatrixSpread > 0 ? maxDifferenceBonePath : null,
  };
}

function buildUnityRuntimeBoneInverseBindMatrices(
  source: RuntimeNativeMeshSource,
  boneCount: number
) {
  const values = source.boneInverseBindMatrices ?? [];
  if (boneCount === 0 || values.length === 0) {
    if (boneCount === 0 && values.length === 0) {
      return [];
    }
    throw new Error(
      `Native mesh inverse bind matrices are missing for ${boneCount} bones.`
    );
  }
  if (values.length !== boneCount * 16) {
    throw new Error(`Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has ${values.length} inverse bind matrix floats for ${boneCount} bones; expected ${boneCount * 16}.`);
  }

  const matrices: THREE.Matrix4[] = [];
  for (let offset = 0; offset < values.length; offset += 16) {
    matrices.push(new THREE.Matrix4().fromArray(values, offset));
  }
  return matrices;
}

function allFinite(values: ArrayLike<number>) {
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return false;
  return true;
}

// Vertex colors as the bytes that the game's meshes have, a quarter of the memory a vertex reads; null: they are finer.
function colorBytes(values: ArrayLike<number>) {
  const bytes = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const byte = Math.round(values[i]! * 255);
    if (!(byte >= 0 && byte <= 255) || Math.fround(byte / 255) !== Math.fround(values[i]!)) return null;
    bytes[i] = byte;
  }
  return bytes;
}

function allBelow(values: ArrayLike<number>, end: number) {
  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    if (!Number.isInteger(value) || value < 0 || value >= end) return false;
  }
  return true;
}

export function buildUnityRuntimeNativeGeometry(source: RuntimeNativeMeshSource) {
  const positions = source.positions ?? [];
  if (positions.length === 0 || positions.length % 3 !== 0) {
    return null;
  }
  const vertexCount = positions.length / 3;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  requireOptionalAttributeLength(source, "normals", vertexCount * 3);
  requireOptionalAttributeLength(source, "tangents", vertexCount * 4);
  requireOptionalAttributeLength(source, "uv0", vertexCount * 2);
  requireOptionalAttributeLength(source, "uv1", vertexCount * 2);
  requireOptionalAttributeLength(source, "uv2", vertexCount * 2);
  requireOptionalAttributeLength(source, "colors", vertexCount * 4);
  requireOptionalAttributeLength(source, "skinIndices", vertexCount * 4);
  requireOptionalAttributeLength(source, "skinWeights", vertexCount * 4);
  if ((source.skinIndices?.length ?? 0) !== (source.skinWeights?.length ?? 0)) {
    throw new Error(
      `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has incomplete skin indices/weights.`
    );
  }
  if ((source.normals?.length ?? 0) > 0) {
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(source.normals!, 3));
  }
  if ((source.tangents?.length ?? 0) > 0) {
    geometry.setAttribute("tangent", new THREE.Float32BufferAttribute(source.tangents!, 4));
  }
  if ((source.uv0?.length ?? 0) > 0) {
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(source.uv0!, 2));
  }
  if ((source.uv1?.length ?? 0) > 0) {
    geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(source.uv1!, 2));
  }
  if ((source.uv2?.length ?? 0) > 0) {
    geometry.setAttribute("uv2", new THREE.Float32BufferAttribute(source.uv2!, 2));
  }
  if ((source.colors?.length ?? 0) > 0) {
    const bytes = colorBytes(source.colors!);
    geometry.setAttribute("color", bytes ? new THREE.BufferAttribute(bytes, 4, true) : new THREE.Float32BufferAttribute(source.colors!, 4));
  }
  if ((source.skinIndices?.length ?? 0) > 0) {
    geometry.setAttribute("skinIndex", new THREE.BufferAttribute(
      allBelow(source.skinIndices!, 256) ? new Uint8Array(source.skinIndices!) : new Uint16Array(source.skinIndices!), 4));
  }
  if ((source.skinWeights?.length ?? 0) > 0) {
    geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(source.skinWeights!, 4));
  }

  const indexCount = (source.submeshes ?? []).reduce((count, submesh) => count + (submesh.indices?.length ?? 0), 0);
  const allIndices = vertexCount > 65536 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let start = 0;
  for (const submesh of source.submeshes ?? []) {
    const indices = submesh.indices ?? [];
    if (indices.length === 0 || !allBelow(indices, vertexCount)) {
      throw new Error(
        `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has invalid submesh indices.`
      );
    }
    allIndices.set(indices, start);
    geometry.addGroup(start, indices.length, geometry.groups.length);
    start += indices.length;
  }
  if (allIndices.length > 0) {
    geometry.setIndex(new THREE.BufferAttribute(allIndices, 1));
  }

  const morphPositions: THREE.BufferAttribute[] = [];
  const morphNormals: THREE.BufferAttribute[] = [];
  const morphTangents: THREE.BufferAttribute[] = [];
  const morphNames = new Set<string>();
  // The last shape that moved each vertex, counted from 1.
  const seenIn = new Uint32Array(vertexCount);
  let shape = 0;
  for (const target of source.morphTargets ?? []) {
    const name = target.name;
    if (typeof name !== "string" || name.trim().length === 0) {
      throw new Error(
        `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has a morph target without a name.`
      );
    }
    if (morphNames.has(name)) {
      throw new Error(
        `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has duplicate target name '${name}'.`
      );
    }
    morphNames.add(name);

    if (target.hasPositionDeltas !== true) {
      throw new Error(
        `Native morph target '${name}' must explicitly declare position deltas present with hasPositionDeltas=true.`
      );
    }
    if (typeof target.hasNormalDeltas !== "boolean") {
      throw new Error(`Native morph target '${name}' must explicitly declare hasNormalDeltas.`);
    }
    if (typeof target.hasTangentDeltas !== "boolean") {
      throw new Error(`Native morph target '${name}' must explicitly declare hasTangentDeltas.`);
    }

    const indices = target.indices;
    const positionDeltas = target.positionDeltas;
    const normalDeltas = target.normalDeltas;
    const tangentDeltas = target.tangentDeltas;
    if (!indices) {
      throw new Error(`Native morph target '${name}' must contain an indices array.`);
    }
    if (!positionDeltas || positionDeltas.length !== indices.length * 3) {
      throw new Error(`Native morph target '${name}' has invalid positionDeltas length.`);
    }
    if (!normalDeltas || normalDeltas.length !==
      (target.hasNormalDeltas ? indices.length * 3 : 0)) {
      throw new Error(
        `Native morph target '${name}' has invalid normalDeltas length for hasNormalDeltas=${target.hasNormalDeltas}.`
      );
    }
    if (!tangentDeltas || tangentDeltas.length !==
      (target.hasTangentDeltas ? indices.length * 3 : 0)) {
      throw new Error(
        `Native morph target '${name}' has invalid tangentDeltas length for hasTangentDeltas=${target.hasTangentDeltas}.`
      );
    }
    if (
      !allFinite(positionDeltas) || !allFinite(normalDeltas) || !allFinite(tangentDeltas)
    ) {
      throw new Error(`Native morph target '${name}' delta arrays must contain only finite numbers.`);
    }

    const positionArray = new Float32Array(vertexCount * 3);
    const normalArray = target.hasNormalDeltas
      ? new Float32Array(vertexCount * 3)
      : null;
    const tangentArray = target.hasTangentDeltas
      ? new Float32Array(vertexCount * 3)
      : null;
    shape++;
    for (let index = 0; index < indices.length; index += 1) {
      const vertexIndex = indices[index];
      if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= vertexCount) {
        throw new Error(`Native morph target '${name}' has invalid vertex index ${vertexIndex}.`);
      }
      if (seenIn[vertexIndex] === shape) {
        throw new Error(`Native morph target '${name}' has duplicate vertex index ${vertexIndex}.`);
      }
      seenIn[vertexIndex] = shape;
      positionArray[vertexIndex * 3] = positionDeltas[index * 3]!;
      positionArray[vertexIndex * 3 + 1] = positionDeltas[index * 3 + 1]!;
      positionArray[vertexIndex * 3 + 2] = positionDeltas[index * 3 + 2]!;
      if (normalArray) {
        normalArray[vertexIndex * 3] = normalDeltas[index * 3]!;
        normalArray[vertexIndex * 3 + 1] = normalDeltas[index * 3 + 1]!;
        normalArray[vertexIndex * 3 + 2] = normalDeltas[index * 3 + 2]!;
      }
      if (tangentArray) {
        tangentArray[vertexIndex * 3] = tangentDeltas[index * 3]!;
        tangentArray[vertexIndex * 3 + 1] = tangentDeltas[index * 3 + 1]!;
        tangentArray[vertexIndex * 3 + 2] = tangentDeltas[index * 3 + 2]!;
      }
    }
    const positionAttribute = new THREE.BufferAttribute(positionArray, 3);
    positionAttribute.name = name;
    morphPositions.push(positionAttribute);
    if (normalArray) {
      const normalAttribute = new THREE.BufferAttribute(normalArray, 3);
      normalAttribute.name = name;
      morphNormals.push(normalAttribute);
    }
    if (tangentArray) {
      const tangentAttribute = new THREE.BufferAttribute(tangentArray, 3);
      tangentAttribute.name = name;
      morphTangents.push(tangentAttribute);
    }
  }
  if (morphPositions.length > 0) {
    geometry.morphAttributes.position = morphPositions;
    geometry.morphTargetsRelative = true;
  }
  if (morphNormals.length > 0 && morphNormals.length !== morphPositions.length) {
    throw new Error(
      `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has mixed normal delta presence across morph targets.`
    );
  }
  if (morphNormals.length > 0) {
    geometry.morphAttributes.normal = morphNormals;
  }
  if (morphTangents.length > 0 && morphTangents.length !== morphPositions.length) {
    throw new Error(
      `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' has mixed tangent delta presence across morph targets.`
    );
  }
  if (morphTangents.length > 0) {
    const preservedMorphAttributes = geometry.morphAttributes as
      typeof geometry.morphAttributes & { tangent?: THREE.BufferAttribute[] };
    // Three's morph texture packs position / normal / color only; the official programs that read TANGENT apply
    // these through their own texture (OfficialCharacterRenderer).
    preservedMorphAttributes.tangent = morphTangents;
  }

  geometry.computeBoundingSphere();
  return geometry;
}

function requireOptionalAttributeLength(
  source: RuntimeNativeMeshSource,
  name: "normals" | "tangents" | "uv0" | "uv1" | "uv2" | "colors" | "skinIndices" | "skinWeights",
  expected: number
) {
  const values = source[name] ?? [];
  if (values.length !== 0 && values.length !== expected) {
    throw new Error(
      `Native mesh '${source.meshPath ?? source.meshName ?? "<unnamed>"}' attribute '${name}' has ${values.length} values; expected ${expected}.`
    );
  }
}

// applyConstraints = false only copies the source graph to the mesh carriers: the per-frame step runs the
// constraints before the springs (Unity's PreLateUpdate.ConstraintManagerUpdate precedes the LateUpdate
// SpringManager) and publishes the spring result without re-evaluating them.
export function syncUnityPrefabSourceGraph(
  graph: UnityPrefabSourceGraph,
  extension: unknown,
  characterModelScale: number,
  constraintRuntime?: UnityConstraintRuntime | null,
  applyConstraints = true,
  reactivated = false
): RuntimeConstraintDebug | null {
  let diagnostics: RuntimeConstraintDebug | null = null;
  if (applyConstraints) {
    updateSceneMatrixWorld(graph.root, true);
    if (constraintRuntime) {
      constraintRuntime.update(reactivated);
      diagnostics = constraintRuntime.diagnostics();
    } else {
      diagnostics = applyUnityRuntimeConstraints(graph, readRuntimeUnitySetup0414(extension)?.constraintSetup, characterModelScale);
    }
  }

  for (const binding of graph.meshCarrierBindings) {
    binding.target.position.copy(binding.source.position);
    binding.target.quaternion.copy(binding.source.quaternion);
    binding.target.scale.copy(binding.source.scale);
    binding.target.updateMatrix();
  }
  updateSceneMatrixWorld(graph.root, true);
  return diagnostics;
}

export function createUnityPrefabConstraintRuntime(
  graph: UnityPrefabSourceGraph,
  extension: unknown,
  characterModelScale: number
) {
  const setup = readRuntimeUnitySetup0414(extension)?.constraintSetup;
  return setup
    ? new UnityConstraintRuntime(graph, setup, characterModelScale)
    : null;
}

function stripThreeDuplicateSuffix(name: string) {
  return name.replace(/_\d+$/, "");
}

function buildObjectPath(
  node: THREE.Object3D,
  root: THREE.Object3D,
  canonical = false
) {
  const segments: string[] = [];
  let current: THREE.Object3D | null = node;
  while (current && current !== root) {
    if (current.name) {
      segments.push(canonical ? stripThreeDuplicateSuffix(current.name) : current.name);
    }
    current = current.parent;
  }
  return segments.reverse().join("/");
}

function vectorDebugSnapshot(vector: THREE.Vector3) {
  return {
    x: Number(vector.x.toFixed(5)),
    y: Number(vector.y.toFixed(5)),
    z: Number(vector.z.toFixed(5)),
  };
}

function quaternionDebugSnapshot(quaternion: THREE.Quaternion) {
  return {
    x: Number(quaternion.x.toFixed(5)),
    y: Number(quaternion.y.toFixed(5)),
    z: Number(quaternion.z.toFixed(5)),
    w: Number(quaternion.w.toFixed(5)),
  };
}

function makePrefabNodeDebug(
  node: THREE.Object3D,
  root: THREE.Object3D
): PrefabHeadFollowNodeDebug {
  node.updateMatrixWorld(true);
  const worldPosition = new THREE.Vector3();
  const worldQuaternion = new THREE.Quaternion();
  const worldForward = new THREE.Vector3(0, 0, 1);
  node.getWorldPosition(worldPosition);
  getUnityWorldQuaternion(node, worldQuaternion);
  worldForward.applyQuaternion(worldQuaternion).normalize();
  return {
    path: buildObjectPath(node, root),
    canonicalPath: buildObjectPath(node, root, true),
    parentPath: node.parent && node.parent !== root
      ? buildObjectPath(node.parent, root)
      : null,
    destroyed: node.userData.pjskModelCombineDestroyed === true,
    localPosition: vectorDebugSnapshot(node.position),
    localQuaternion: quaternionDebugSnapshot(node.quaternion),
    worldPosition: vectorDebugSnapshot(worldPosition),
    worldQuaternion: quaternionDebugSnapshot(worldQuaternion),
    worldForward: vectorDebugSnapshot(worldForward),
  };
}

