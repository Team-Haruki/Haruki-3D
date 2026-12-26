import type {
RuntimeCombinedCharacterAsset,
RuntimeExtension,
RuntimeMaterialSlot,
RuntimeSkinColors,
} from "../runtime/runtimeTypes";

export type RuntimePartType = "body" | "head" | "hair" | "head_optional";

export type PartRegistryEntry = {
  costume3dId: number;
  partType: RuntimePartType | string;
  characterId: number;
  unit?: string | null;
  name?: string | null;
  colorId?: number | null;
  colorName?: string | null;
  costume3dGroupId?: number | null;
  thumbnailAssetbundleName?: string | null;
  modelAssetbundleName?: string | null;
  headCostume3dAssetbundleType?: string | null;
  bundlePath?: string | null;
  colorVariationBundlePath?: string | null;
  prefabName?: string;
  packagePath: string;
  status?: string;
  warnings?: string[] | null;
  // Hair: the face bundle used under a head accessory of type head_all / head_front / head_back
  // (AssetBundleNames.GetLiveCharacterFaceModelName with that type), when it differs from bundlePath.
  headTypeVariants?: Partial<Record<string, { bundlePath: string; packagePath: string }>> | null;
};

// A CostumeShop role (character3ds 1..31) from master data (src/unity/costumeIndex.ts buildRole).
export type RuntimeRole = {
  roleId: number;
  characterId: number;
  unit: string | null;
  characterHeightMeters: number;
  // The preset parts (the CostumeShop default).
  bodyCostume3dId: number;
  headCostume3dId: number;
  hairCostume3dId: number;
  skinColors: RuntimeSkinColors;
};

export type HeadHairCompatibility = {
  version?: string;
  allowed?: Array<{
    unit?: string | null;
    headCostume3dId: number;
    hairCostume3dId: number;
    headCompositionKind?: string | null;
    mainHeadCostume3dId?: number | null;
    mainHairCostume3dId?: number | null;
    activeContributors?: string[] | null;
  }>;
  denied?: Array<{
    unit?: string | null;
    headCostume3dId: number;
    hairCostume3dId: number;
  }>;
  rules?: Array<{
    unit?: string | null;
    headCostume3dId: number;
    hairCostume3dId: number;
    state?: string | null;
    headCompositionKind?: string | null;
    mainHeadCostume3dId?: number | null;
    mainHairCostume3dId?: number | null;
    activeContributors?: string[] | null;
  }>;
};

const deniedHeadHairCompatibilityKeys = new WeakMap<HeadHairCompatibility, ReadonlySet<string>>();

export type PartRuntimePackage = {
  version: string;
  packagePath?: string;
  part: {
    costume3dId: number;
    partType: RuntimePartType | string;
    characterId: number;
    unit?: string | null;
    name?: string | null;
    modelAssetbundleName?: string | null;
    headCostume3dAssetbundleType?: string | null;
  };
  // The bundle the part was built from (the face id "01/0016" of a head is read from it).
  source?: { bundlePath?: string | null; colorVariationBundlePath?: string | null };
  mount?: Record<string, unknown>;
  nativeMeshes?: Record<string, unknown>;
  materialSlots?: RuntimeMaterialSlot[];
  characterControllers?: Record<string, unknown>;
  springBone?: Record<string, unknown>;
  warnings?: string[];
  // What its materials' "original:" uris need, kept alive with the part (OriginalTextureSource holds them weakly).
  textures?: readonly unknown[];
};

export type PartPackageSet = {
  registry: PartRegistryEntry[];
  // The role the part set belongs to (one per load: CostumeShop switches parts within a role).
  role: RuntimeRole | null;
  masterVersion?: string;
  compatibility: HeadHairCompatibility | null;
  packages: Map<string, PartRuntimePackage>;
  // The host content the parts come from (OriginalPartProvider.id).
  contentId: number;
};

export type CustomPartSelection = {
  characterId: number;
  unit: string | null;
  bodyCostume3dId: number;
  headCostume3dId: number;
  headPackagePath?: string | null;
  hairCostume3dId: number;
  headOptionalCostume3dId?: number | null;
};

export type ComposePartAssetInput = {
  partSet: PartPackageSet;
  selection: CustomPartSelection;
  activeRoleId: string | null;
};

type RuntimeSetup = {
  version?: string;
  prefabGraphs?: unknown[];
  raw?: {
    body?: { extraBones?: RuntimeExtraBone[] };
    head?: { extraBones?: RuntimeExtraBone[] };
  };
  rootSelectionProfile?: Record<string, unknown>;
  setupPlan?: Record<string, unknown>;
  activeRootProfile?: Record<string, unknown>;
  bindingDecisions?: RuntimeBindingDecision[];
  managers?: RuntimeManager[];
  bones?: RuntimeBone[];
  extraBones?: RuntimeExtraBone[];
  colliders?: RuntimeCollider[];
  colliderBindings?: RuntimeColliderBinding[];
  managerColliderCaches?: RuntimeManagerColliderCache[];
  constraintSetup?: RuntimeConstraintSetup;
  warnings?: string[];
  [key: string]: unknown;
};

type RuntimePrefabGraph = Record<string, unknown> & {
  transforms?: RuntimePrefabTransform[];
  monoBehaviours?: RuntimePrefabMonoBehaviour[];
};

type RuntimePrefabTransform = Record<string, unknown> & {
  pathId?: number;
  gameObjectPathId?: number | null;
  name?: string | null;
  transformPath?: string | null;
  parentPathId?: number | null;
  childPathIds?: number[];
  localPosition?: VectorLike | null;
  localRotation?: QuaternionLike | null;
  localScale?: VectorLike | null;
  runtimePartIndex?: number;
};

type RuntimePrefabMonoBehaviour = Record<string, unknown> & {
  pathId?: number;
  scriptName?: string | null;
  transformPath?: string | null;
  runtimePartIndex?: number;
};

type AccessoryTransformAdjustment = {
  position?: VectorLike | null;
  rotationEulerDegrees?: VectorLike | null;
  scale?: VectorLike | null;
};

type VectorLike = {
  x?: number;
  y?: number;
  z?: number;
  X?: number;
  Y?: number;
  Z?: number;
};

type QuaternionLike = {
  x?: number;
  y?: number;
  z?: number;
  w?: number;
};

type RuntimeManager = Record<string, unknown> & {
  partKind?: string;
  pathId?: number;
  nodeName?: string | null;
  nodePath?: string | null;
  poseRoot?: string | null;
  bonePathIds?: number[];
};

type RuntimeBone = Record<string, unknown> & {
  partKind?: string;
  pathId?: number;
  nodeName?: string | null;
  nodePath?: string | null;
  poseRoot?: string | null;
  colliderFlag?: number;
  directColliderPathIds?: number[];
};

type RuntimeObjectRef = Record<string, unknown> & {
  pathId?: number;
  PathId?: number;
  transformPath?: string | null;
  TransformPath?: string | null;
};

type RuntimeExtraBone = Record<string, unknown> & {
  pathId?: number;
  PathId?: number;
  gameObject?: RuntimeObjectRef | null;
  GameObject?: RuntimeObjectRef | null;
  referenceBone?: RuntimeObjectRef | null;
  ReferenceBone?: RuntimeObjectRef | null;
  nodePath?: string | null;
  poseRoot?: string | null;
};

type RuntimeCollider = Record<string, unknown> & {
  partKind?: string;
  index?: number;
  pathId?: number;
  scriptName?: string;
  nodeName?: string | null;
  nodePath?: string | null;
  poseRoot?: string | null;
};

type RuntimeColliderBinding = Record<string, unknown> & {
  sourceKind?: string | null;
  partKind?: string;
  sourceSpringBonePathId?: number;
  colliderFlag?: number | null;
  matchedPrefixes?: string[] | null;
  collidersByRoot?: Record<string, number[]> | null;
  defaultRoot?: string | null;
  sourceColliderPathIds?: number[];
  colliders?: number[];
};

type RuntimeBindingDecision = Record<string, unknown> & {
  sourceKind?: string | null;
  partKind?: string;
  sourceSpringBonePathId?: number;
  nodePath?: string | null;
  poseRoot?: string | null;
  colliderFlag?: number | null;
  directColliderPathIds?: number[];
  candidateRoots?: Record<string, number[]> | null;
  defaultRoot?: string | null;
  selectedColliderIndexes?: number[];
  reason?: string;
};

type RuntimeManagerColliderCache = Record<string, unknown> & {
  managerPathId?: number;
  partKind?: string;
  sourcePoseRoot?: string | null;
  managerNodeName?: string | null;
  managerNodePath?: string | null;
  springBonePathIds?: number[];
  sphereColliderIndexes?: number[];
  capsuleColliderIndexes?: number[];
  panelColliderIndexes?: number[];
};

type RuntimeConstraintSetup = Record<string, unknown> & {
  version?: string | number;
  sourceKind?: string;
  constraints?: RuntimeConstraint[];
  warnings?: string[];
};

type RuntimeConstraint = Record<string, unknown> & {
  partKind?: string;
  type?: string;
  pathId?: number;
  ownerPath?: string | null;
  ownerName?: string | null;
  enabled?: boolean | null;
  active?: boolean | null;
  worldUpObjectPathId?: number | null;
  sources?: RuntimeConstraintSource[];
  status?: string;
  reason?: string;
  runtimePartIndex?: number;
};

type RuntimeConstraintSource = Record<string, unknown> & {
  sourcePathId?: number | null;
  sourceName?: string | null;
  sourcePath?: string | null;
  weight?: number;
  translationOffset?: VectorLike | null;
};

type RuntimePartWithIndex = {
  runtime: PartRuntimePackage;
  partIndex: number;
  partType: RuntimePartType;
};

type RemappedRuntimePart = RuntimePartWithIndex & {
  setup: RuntimeSetup;
  prefabGraph: RuntimePrefabGraph | null;
  managers: RuntimeManager[];
  bones: RuntimeBone[];
  extraBones: RuntimeExtraBone[];
  colliders: RuntimeCollider[];
  colliderBindings: RuntimeColliderBinding[];
  managerColliderCaches: RuntimeManagerColliderCache[];
  constraints: RuntimeConstraint[];
  activeRoots: string[];
};

type HeadHairComposition = {
  kind: string;
  activePartTypes: ReadonlySet<RuntimePartType>;
};

export function normalizeRuntimePartType(value: string): RuntimePartType {
  const normalized = value.toLowerCase();
  if (normalized === "head_optional" || normalized === "accessory") {
    return "head_optional";
  }
  if (normalized === "body" || normalized === "head" || normalized === "hair") {
    return normalized;
  }
  throw new Error(`Unsupported runtime part type: ${value}`);
}

export function runtimePartSlot(part: {
  partType: RuntimePartType | string;
  headCostume3dAssetbundleType?: string | null;
}): RuntimePartType {
  const slot = normalizeRuntimePartType(part.partType);
  if (
    (slot === "head" || slot === "head_optional") &&
    isCompleteHeadCostumeType(part.headCostume3dAssetbundleType)
  ) {
    return "head";
  }
  if (
    slot === "head" &&
    isAccessoryHeadCostumeType(part.headCostume3dAssetbundleType)
  ) {
    return "head_optional";
  }
  return slot;
}

export function tryRuntimePartSlot(part: {
  partType: RuntimePartType | string;
  headCostume3dAssetbundleType?: string | null;
}): RuntimePartType | null {
  try {
    return runtimePartSlot(part);
  } catch {
    return null;
  }
}

function isCompleteHeadCostumeType(value: string | null | undefined) {
  const type = (value ?? "").trim().toLowerCase();
  return type === "head_and_hair";
}

function isAccessoryHeadCostumeType(value: string | null | undefined) {
  const type = (value ?? "").trim().toLowerCase();
  return type === "head_only" ||
    type === "head_all" ||
    type === "head_front" ||
    type === "head_back";
}

export function runtimeRoleId(characterId: number, unit: string | null | undefined) {
  return `${characterId}:${normalizeUnit(unit)}`;
}

export function listSelectableParts(
  partSet: PartPackageSet,
  characterId: number,
  partType: RuntimePartType,
  options: { unit?: string | null } = {}
): PartRegistryEntry[] {
  return partSet.registry
    .filter((entry) => entry.characterId === characterId)
    .filter((entry) => options.unit === undefined || sameUnit(entry.unit, options.unit))
    .filter((entry) => tryRuntimePartSlot(entry) === partType)
    .filter(isUsableRegistryEntry)
    .sort((left, right) => left.costume3dId - right.costume3dId);
}

export function composeRuntimeCombinedCharacterAsset(
  input: ComposePartAssetInput
): RuntimeCombinedCharacterAsset {
  const { partSet, selection, activeRoleId } = input;
  const selectionRoleId = runtimeRoleId(selection.characterId, selection.unit);
  if (activeRoleId !== null && selectionRoleId !== activeRoleId) {
    throw new Error(
      `Custom switching is limited to role ${activeRoleId}. Reload/select another role before switching to ${selectionRoleId}.`
    );
  }

  const body = requirePart(partSet, selection.characterId, selection.unit, "body", selection.bodyCostume3dId);
  const selectedHeadEntry = resolveHeadRegistryEntry(partSet, selection);
  const hair = resolveHairRegistryEntry(partSet, selection);
  const resolvedSelection = {
    ...selection,
    headPackagePath: selectedHeadEntry.packagePath,
  };
  const selectedHead = resolveHeadRuntime(partSet, resolvedSelection, selectedHeadEntry);
  const head = selectedHead && runtimePartSlot(selectedHead.part) === "head" ? selectedHead : requireRegistryRuntime(partSet, hair, "hair");
  const accessory = selectedHead && runtimePartSlot(selectedHead.part) === "head_optional" ? selectedHead : null;
  const optional = resolveOptionalHeadRuntime(partSet, selection);

  assertSameRole(selection.characterId, selection.unit, [body, head, accessory, optional].filter(Boolean) as PartRuntimePackage[]);
  assertHeadHairCompatible(partSet.compatibility, resolvedSelection, runtimePartSlot(selectedHeadEntry));
  const allRuntimes = [body, head, accessory, optional].filter(Boolean) as PartRuntimePackage[];
  const headHairComposition = resolveHeadHairComposition(selectedHeadEntry);
  const contributingRuntimes = filterRuntimeContributors(allRuntimes, headHairComposition);

  const role = partSet.role && runtimeRoleId(partSet.role.characterId, partSet.role.unit) === selectionRoleId
    ? partSet.role
    : null;
  if (!role) {
    throw new Error(`The part set has no role ${selectionRoleId}.`);
  }
  // Body slots first, then the face / hair / accessory parts' (a later slot of the same material key wins).
  const headParts = filterRuntimeContributors([head, accessory, optional].filter(Boolean) as PartRuntimePackage[], headHairComposition);
  const materialSlots = [body, ...headParts].flatMap((runtime) => runtime.materialSlots ?? []);
  const combinedIdentity = [
    `content:${partSet.contentId}`,
    partSet.masterVersion ?? "unknown-master",
    selectionRoleId,
    `requested:${selection.bodyCostume3dId}:${selection.headCostume3dId}:${selection.hairCostume3dId}:${selection.headOptionalCostume3dId ?? "none"}`,
    `body:${body.packagePath ?? "unknown"}`,
    `head:${selectedHeadEntry.packagePath}`,
    `hair:${hair.packagePath ?? "unknown"}`,
    `accessory:${optional?.packagePath ?? accessory?.packagePath ?? "none"}`,
  ].map(encodeURIComponent).join("-");

  const asset: RuntimeCombinedCharacterAsset = {
    id: `custom-${combinedIdentity}`,
    displayName: `Custom ${selectionRoleId}`,
    characterId: selection.characterId,
    characterHeightMeters: role.characterHeightMeters,
    skinColors: role.skinColors,
    materialSlots,
    runtimeExtension: composeRuntimeExtension(contributingRuntimes),
  };
  partTextures.set(asset, allRuntimes.map(runtime => runtime.textures));
  return asset;
}

// What the "original:" uris of a combined character need, for as long as the character is there to be assembled: the parts
// themselves can be gone by then. A table beside it, since the asset is written into captures.
const partTextures = new WeakMap<RuntimeCombinedCharacterAsset, readonly unknown[]>();

function requirePart(
  partSet: PartPackageSet,
  characterId: number,
  unit: string | null | undefined,
  partType: RuntimePartType,
  costume3dId: number
): PartRuntimePackage {
  const entry = findRegistryPart(partSet, characterId, unit, partType, costume3dId);
  if (!entry) {
    throw new Error(`Missing ${partType} registry entry for role ${runtimeRoleId(characterId, unit)}, costume3dId ${costume3dId}.`);
  }
  return requireRegistryRuntime(partSet, entry, partType);
}

function requireRegistryRuntime(partSet: PartPackageSet, entry: PartRegistryEntry, partType: RuntimePartType) {
  if (!partSet.packages.has(entry.packagePath)) {
    throw new Error(`Missing loaded ${partType} package for role ${runtimeRoleId(entry.characterId, entry.unit)}, ${partRegistryDiagnostic(entry)}.`);
  }
  const runtime = partSet.packages.get(entry.packagePath);
  return withRegistryEntryRuntimeMetadata(runtime!, entry);
}

// ModelUtility.CreateCharacterModelPartsGroup 0x505a700: unless the head is head_and_hair, the face bundle is
// GetLiveCharacterFaceModelName(hair bundle, head accessory type); head_all / head_front / head_back select the
// hair's suffixed bundle when the store has one (headTypeVariants).
export function resolveHairRegistryEntry(partSet: PartPackageSet, selection: CustomPartSelection): PartRegistryEntry {
  const hair = findRegistryPart(partSet, selection.characterId, selection.unit, "hair", selection.hairCostume3dId);
  if (!hair) {
    throw new Error(`Missing hair registry entry for role ${runtimeRoleId(selection.characterId, selection.unit)}, costume3dId ${selection.hairCostume3dId}.`);
  }
  const head = resolveHeadRegistryEntry(partSet, selection);
  const type = head.headCostume3dAssetbundleType?.trim().toLowerCase();
  const variant = type ? hair.headTypeVariants?.[type] : undefined;
  return variant ? { ...hair, bundlePath: variant.bundlePath, packagePath: variant.packagePath } : hair;
}

// The parts that are loaded for a selection.
export function selectionRegistryEntries(partSet: PartPackageSet, selection: CustomPartSelection): PartRegistryEntry[] {
  const body = listSelectableParts(partSet, selection.characterId, "body", { unit: selection.unit })
    .find(candidate => candidate.costume3dId === selection.bodyCostume3dId);
  if (!body) {
    throw new Error(`No body registry entry for role ${runtimeRoleId(selection.characterId, selection.unit)}, costume3dId ${selection.bodyCostume3dId}.`);
  }
  const head = resolveHeadRegistryEntry(partSet, selection);
  // A complete head brings its own hair.
  return [body, head, runtimePartSlot(head) === "head" ? null : resolveHairRegistryEntry(partSet, selection), resolveOptionalHeadRegistryEntry(partSet, selection)]
    .filter((entry): entry is PartRegistryEntry => entry !== null && entry.status !== "empty");
}

export function resolveHeadRegistryEntry(
  partSet: PartPackageSet,
  selection: CustomPartSelection
): PartRegistryEntry {
  const requestedPackagePath = selection.headPackagePath?.trim() || null;
  const candidates = partSet.registry
    .filter((candidate) =>
      candidate.characterId === selection.characterId &&
      sameUnit(candidate.unit, selection.unit) &&
      candidate.costume3dId === selection.headCostume3dId &&
      ["head", "head_optional"].includes(tryRuntimePartSlot(candidate) ?? "") &&
      isUsableRegistryEntry(candidate) &&
      (requestedPackagePath === null || candidate.packagePath === requestedPackagePath)
    )
    .sort((left, right) => {
      const packageOrder = left.packagePath.localeCompare(right.packagePath);
      return packageOrder !== 0
        ? packageOrder
        : runtimePartSlot(left).localeCompare(runtimePartSlot(right));
    });

  if (candidates.length === 0) {
    const packageDiagnostic = requestedPackagePath
      ? `, packagePath ${requestedPackagePath}`
      : "";
    throw new Error(
      `Missing head registry entry for role ${runtimeRoleId(selection.characterId, selection.unit)}, costume3dId ${selection.headCostume3dId}${packageDiagnostic}.`
    );
  }

  const identities = new Set(
    candidates.map((candidate) => `${runtimePartSlot(candidate)}|${candidate.packagePath}`)
  );
  if (identities.size > 1) {
    const diagnostic = candidates
      .map((candidate) => `${runtimePartSlot(candidate)}:${candidate.packagePath}`)
      .join(", ");
    throw new Error(
      `Ambiguous head registry entry for role ${runtimeRoleId(selection.characterId, selection.unit)}, costume3dId ${selection.headCostume3dId}; specify headPackagePath. Candidates: ${diagnostic}.`
    );
  }
  return candidates[0]!;
}

function resolveHeadRuntime(
  partSet: PartPackageSet,
  selection: CustomPartSelection,
  entry = resolveHeadRegistryEntry(partSet, selection)
): PartRuntimePackage | null {
  if (isEmptyHeadOptionalEntry(entry)) {
    return null;
  }
  if (!partSet.packages.has(entry.packagePath)) {
    throw new Error(`Missing loaded head package for role ${runtimeRoleId(selection.characterId, selection.unit)}, ${partRegistryDiagnostic(entry)}.`);
  }
  return withRegistryEntryRuntimeMetadata(partSet.packages.get(entry.packagePath)!, entry);
}

function resolveOptionalHeadRuntime(
  partSet: PartPackageSet,
  selection: CustomPartSelection
): PartRuntimePackage | null {
  const entry = resolveOptionalHeadRegistryEntry(partSet, selection);
  if (!entry) {
    return null;
  }
  if (isEmptyHeadOptionalEntry(entry)) {
    return null;
  }
  if (!partSet.packages.has(entry.packagePath)) {
    throw new Error(`Missing loaded head_optional package for role ${runtimeRoleId(selection.characterId, selection.unit)}, ${partRegistryDiagnostic(entry)}.`);
  }
  return withRegistryEntryRuntimeMetadata(partSet.packages.get(entry.packagePath)!, entry);
}

export function resolveOptionalHeadRegistryEntry(
  partSet: PartPackageSet,
  selection: CustomPartSelection
): PartRegistryEntry | null {
  if (!selection.headOptionalCostume3dId) {
    return null;
  }
  const candidates = partSet.registry
    .filter((candidate) =>
      candidate.characterId === selection.characterId &&
      sameUnit(candidate.unit, selection.unit) &&
      candidate.costume3dId === selection.headOptionalCostume3dId &&
      tryRuntimePartSlot(candidate) === "head_optional" &&
      isUsableRegistryEntry(candidate)
    )
    .sort((left, right) => left.packagePath.localeCompare(right.packagePath));
  if (candidates.length === 0) {
    throw new Error(`Missing head_optional registry entry for role ${runtimeRoleId(selection.characterId, selection.unit)}, costume3dId ${selection.headOptionalCostume3dId}.`);
  }
  const packagePaths = new Set(candidates.map((candidate) => candidate.packagePath));
  if (packagePaths.size > 1) {
    throw new Error(
      `Ambiguous head_optional registry entry for role ${runtimeRoleId(selection.characterId, selection.unit)}, costume3dId ${selection.headOptionalCostume3dId}; the legacy selector cannot identify one original source. Candidates: ${[...packagePaths].join(", ")}.`
    );
  }
  return candidates[0]!;
}

function partRegistryDiagnostic(entry: PartRegistryEntry) {
  const details = [
    `costume3dId ${entry.costume3dId}`,
    `partType ${runtimePartSlot(entry)}`,
    `packagePath ${entry.packagePath}`,
  ];
  if (entry.bundlePath) {
    details.push(`bundlePath ${entry.bundlePath}`);
  }
  if (entry.colorVariationBundlePath) {
    details.push(`colorVariationBundlePath ${entry.colorVariationBundlePath}`);
  }
  const firstWarning = entry.warnings?.[0];
  if (firstWarning) {
    details.push(`warning ${firstWarning}`);
  }
  return details.join(", ");
}

// A built part as the requested registry entry (entries sharing a bundle share the built part).
function withRegistryEntryRuntimeMetadata(
  runtime: PartRuntimePackage,
  entry: PartRegistryEntry
): PartRuntimePackage {
  const partType = tryRuntimePartSlot(entry) ?? runtime.part.partType;

  return {
    ...runtime,
    packagePath: entry.packagePath,
    part: {
      ...runtime.part,
      costume3dId: entry.costume3dId,
      partType,
      characterId: entry.characterId,
      unit: entry.unit,
      name: entry.name ?? runtime.part.name,
      modelAssetbundleName: entry.modelAssetbundleName ?? runtime.part.modelAssetbundleName,
      headCostume3dAssetbundleType: entry.headCostume3dAssetbundleType ?? runtime.part.headCostume3dAssetbundleType,
    },
  };
}

function findRegistryPart(
  partSet: PartPackageSet,
  characterId: number,
  unit: string | null | undefined,
  partType: RuntimePartType,
  costume3dId: number
) {
  return partSet.registry.find(
    (candidate) =>
      candidate.characterId === characterId &&
      sameUnit(candidate.unit, unit) &&
      candidate.costume3dId === costume3dId &&
      tryRuntimePartSlot(candidate) === partType &&
      isUsableRegistryEntry(candidate)
  );
}

function isUsableRegistryEntry(entry: PartRegistryEntry) {
  return entry.status !== "missing";
}

function isEmptyHeadOptionalEntry(entry: PartRegistryEntry) {
  return entry.status === "empty" &&
    tryRuntimePartSlot(entry) === "head_optional";
}

function assertSameRole(characterId: number, unit: string | null | undefined, packages: PartRuntimePackage[]) {
  const mismatch = packages.find((runtime) =>
    runtime.part.characterId !== characterId || !sameUnit(runtime.part.unit, unit)
  );
  if (mismatch) {
    throw new Error(
      `Part ${mismatch.part.partType}/${mismatch.part.costume3dId} belongs to role ${runtimeRoleId(mismatch.part.characterId, mismatch.part.unit)}, not ${runtimeRoleId(characterId, unit)}.`
    );
  }
}

function assertHeadHairCompatible(
  compatibility: HeadHairCompatibility | null,
  selection: CustomPartSelection,
  selectedHeadSlot?: RuntimePartType
) {
  if (!compatibility) {
    return;
  }
  if (selectedHeadSlot === "head") {
    return;
  }
  const key = headHairCompatibilityKey(selection.unit, selection.headCostume3dId, selection.hairCostume3dId);
  const deniedKeys = getDeniedHeadHairCompatibilityKeys(compatibility);
  if (deniedKeys.has(key)) {
    throw new Error(`Head ${selection.headCostume3dId} and hair ${selection.hairCostume3dId} are not available together.`);
  }
}

export function getDeniedHeadHairCompatibilityKeys(compatibility: HeadHairCompatibility | null): ReadonlySet<string> {
  if (!compatibility) {
    return new Set<string>();
  }
  const cached = deniedHeadHairCompatibilityKeys.get(compatibility);
  if (cached) {
    return cached;
  }
  const keys = new Set(
    [
      ...(compatibility.denied ?? []),
      ...(compatibility.rules ?? []).filter((entry) => entry.state === "not_available"),
    ].map((entry) =>
      headHairCompatibilityKey(entry.unit, entry.headCostume3dId, entry.hairCostume3dId)
    )
  );
  deniedHeadHairCompatibilityKeys.set(compatibility, keys);
  return keys;
}

export function headHairCompatibilityKey(unit: string | null | undefined, headCostume3dId: number, hairCostume3dId: number) {
  return `${normalizeUnit(unit)}|${headCostume3dId}|${hairCostume3dId}`;
}

function normalizeUnit(unit: string | null | undefined) {
  return unit ?? "";
}

function sameUnit(left: string | null | undefined, right: string | null | undefined) {
  return normalizeUnit(left) === normalizeUnit(right);
}

function resolveHeadHairComposition(
  selectedHeadEntry: PartRegistryEntry
): HeadHairComposition {
  if (runtimePartSlot(selectedHeadEntry) === "head_optional") {
    return {
      kind: "resolved_head_optional_source",
      activePartTypes: new Set(["body", "hair", "head_optional"]),
    };
  }
  return {
    kind: "resolved_complete_head_source",
    activePartTypes: new Set(["body", "head", "head_optional"]),
  };
}

function filterRuntimeContributors(
  runtimes: PartRuntimePackage[],
  composition: HeadHairComposition
): PartRuntimePackage[] {
  return runtimes.filter((runtime) =>
    isRuntimeContributor(runtime, composition)
  );
}

function isRuntimeContributor(
  runtime: PartRuntimePackage,
  composition: HeadHairComposition
) {
  return composition.activePartTypes.has(runtimePartSlot(runtime.part));
}

function readOptionalString(value: unknown) {
  return typeof value === "string" ? value : "";
}

// What the engine reads of the composed parts: the merged prefab graphs and SpringBone / constraint setup, the
// renderers' meshes and the head / hair parts' character controllers.
function composeRuntimeExtension(contributorRuntimes: PartRuntimePackage[]): RuntimeExtension {
  const runtimeSetup = mergeRuntimeSetup(contributorRuntimes);
  return {
    characterControllers: composeCharacterControllers(contributorRuntimes),
    nativeMeshes: mergeNativeMeshes(contributorRuntimes, runtimeSetup),
    pjskSpringBone: { raw: runtimeSetup.raw, runtimeUnitySetup: runtimeSetup },
  };
}

// The head / hair part's controllers (SekaiCharacterEye / SekaiCharacterHair ...), with Transform / GameObject ids
// remapped like that part's prefab graph (mergeRuntimeSetup uses the same runtime order).
function composeCharacterControllers(runtimes: PartRuntimePackage[]) {
  const partIndex = runtimes.findIndex((runtime) => {
    const slot = runtimePartSlot(runtime.part);
    return slot === "head" || slot === "hair";
  });
  const controllers = partIndex >= 0 ? runtimes[partIndex]!.characterControllers ?? {} : {};
  const remapIds = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(remapIds);
    if (!isRecord(value) || ArrayBuffer.isView(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = (key === "pathId" || key === "transformPathId") && typeof entry === "number"
        ? remapNumericId(entry, partIndex)
        : key === "raw" ? entry : remapIds(entry);
    }
    return out;
  };
  return remapIds(controllers) as Record<string, unknown>;
}

function mergeRuntimeSetup(runtimes: PartRuntimePackage[]): RuntimeSetup {
  const remappedParts = runtimes.map((runtime, partIndex) => remapRuntimePart(runtime, partIndex));
  const firstSetup = remappedParts[0]?.setup ?? {};
  const prefabGraphs = remappedParts
    .map((part) => part.prefabGraph)
    .filter((value): value is RuntimePrefabGraph => value !== null);
  const warnings = runtimes.flatMap((runtime) => [
    ...(runtime.warnings ?? []),
    ...((runtime.springBone?.warnings as string[] | undefined) ?? []),
  ]);
  const activeRoots = uniqueStrings(remappedParts.flatMap((part) => part.activeRoots));
  const managers = remappedParts.flatMap((part) => part.managers);
  const bones = remappedParts.flatMap((part) => part.bones);
  const extraBones = remappedParts.flatMap((part) => part.extraBones);
  const colliders = remappedParts.flatMap((part) => part.colliders);
  const constraints = remappedParts.flatMap((part) => part.constraints);
  const colliderBindings = rebuildColliderBindings(remappedParts);
  const composedWarnings = discardResolvedDeferredColliderWarnings(
    warnings,
    colliderBindings
  );
  const managerColliderCaches = rebuildManagerColliderCaches(remappedParts, colliderBindings);
  const bindingDecisions = rebuildBindingDecisions(bones, colliderBindings);
  const bodyHeadAssembly = resolveComposedBodyHeadAssembly(prefabGraphs);
  if (!bodyHeadAssembly) {
    throw new Error("Composed parts do not provide the official model_combine_setup body/head paths.");
  }
  const runtimeSetup: RuntimeSetup = {
    ...firstSetup,
    version: "0414",
    prefabGraphs,
    bodyHeadAssembly,
    rootSelectionProfile: {
      policy: "viewer_composed_active_parts",
      rootCandidates: [],
    },
    setupPlan: {
      discoveryMode: "viewer_composed_part_runtime_package",
      rootPolicy: "active_custom_parts; manager ownership is rebuilt from composed hierarchy",
      orderedSteps: [
        "load active part packages",
        "merge part native meshes",
        "merge active part springbone records",
        "rebuild SpringManager ownership from composed hierarchy",
        "repair constraints after composition",
        "rebind colliderFlag springs to current body colliders",
        "reset spring runtime",
      ],
      directBindingCount: colliderBindings.filter((binding) => binding.sourceKind === "direct").length,
      colliderFlagBindingCount: colliderBindings.filter((binding) => binding.sourceKind === "colliderFlag").length,
    },
    activeRootProfile: {
      defaultBodyRoot: activeRoots[0] ?? "body",
      activeRoots: activeRoots.length ? activeRoots : ["body", "face"],
      inactiveRoots: [],
    },
    funit: mergeRuntimeFUnitSummaries(runtimes),
    raw: mergeRuntimeRawSpringBone(remappedParts),
    managers,
    bones,
    extraBones,
    colliders,
    colliderBindings,
    bindingDecisions,
    constraintSetup: {
      version: "0414",
      sourceKind: "viewer_composed_part_runtime_package",
      constraints,
      warnings: uniqueStrings(remappedParts.flatMap((part) =>
        readStringArray(part.setup.constraintSetup?.warnings)
      )),
    },
    managerColliderCaches,
    warnings: composedWarnings,
  };
  mountHeadOptionalPrefabGraphs(
    remappedParts,
    runtimeSetup,
    resolveHeadOptionalFaceId(runtimes)
  );
  return runtimeSetup;
}

function discardResolvedDeferredColliderWarnings(
  warnings: string[],
  colliderBindings: RuntimeColliderBinding[]
) {
  const colliderFlagBindings = colliderBindings.filter(
    (binding) => binding.sourceKind === "colliderFlag"
  );
  const everyColliderFlagResolved =
    colliderFlagBindings.length > 0 &&
    colliderFlagBindings.every(
      (binding) => readNumberArray(binding.colliders).length > 0
    );
  if (!everyColliderFlagResolved) {
    return warnings;
  }
  return warnings.filter(
    (warning) =>
      !/has colliderFlag .* but no body colliders matched runtime CL_\* prefixes/.test(warning)
  );
}

function mountHeadOptionalPrefabGraphs(
  parts: RemappedRuntimePart[],
  runtimeSetup: RuntimeSetup,
  faceId: string | null
) {
  for (const part of parts.filter((entry) => entry.partType === "head_optional")) {
    const graph = part.prefabGraph;
    const attachNode = normalizePathSegment(readOptionalString(part.runtime.mount?.attachNode));
    const target = attachNode ? findHeadOptionalAttachTransform(parts, attachNode) : null;
    const prefabRoot = (graph?.transforms ?? []).find((transform) =>
      transform.parentPathId == null && readOptionalString(transform.transformPath) === "optional"
    );
    if (!graph || !target || !prefabRoot || typeof target.pathId !== "number" || typeof prefabRoot.pathId !== "number") {
      runtimeSetup.warnings?.push(
        `Head optional prefab '${readOptionalString(part.runtime.part.modelAssetbundleName) || "<unknown>"}' was not instantiated: official prefab root 'optional' or active attach node '${attachNode || "<missing>"}' was not found.`
      );
      continue;
    }

    const controller = (graph.monoBehaviours ?? []).find((entry) =>
      readOptionalString(entry.scriptName) === "CharacterAccessoryTransformController" &&
      isSameOrDescendantPath(readOptionalString(entry.transformPath), "optional")
    );
    if (controller) {
      const controllerPath = readOptionalString(controller.transformPath);
      const controllerTarget = (graph.transforms ?? []).find((transform) =>
        readOptionalString(transform.transformPath) === controllerPath
      );
      if (controllerTarget) {
        applyAccessoryControllerTransform(
          controllerTarget,
          resolveAccessoryTransformAdjustment(part.runtime, faceId)
        );
        graph.headOptionalControllerPath = controllerPath;
      } else {
        runtimeSetup.warnings?.push(
          `Head optional controller target '${controllerPath || "<missing>"}' was not found in prefab 'optional'.`
        );
      }
    } else {
      prefabRoot.localPosition = { X: 0, Y: 0, Z: 0 };
      prefabRoot.localRotation = { x: 0, y: 0, z: 0, w: 1 };
    }

    retainHeadOptionalPrefabSubtree(graph, "optional");
    prefabRoot.parentPathId = target.pathId;
    target.childPathIds = [...new Set([...(target.childPathIds ?? []), prefabRoot.pathId])];
    graph.headOptionalAttachPath = readOptionalString(target.transformPath);
    graph.headOptionalPrefabRootPath = "optional";
  }
}

function findHeadOptionalAttachTransform(
  parts: RemappedRuntimePart[],
  attachNode: string
): RuntimePrefabTransform | null {
  for (const part of parts) {
    if (part.partType === "head_optional" || !part.prefabGraph) {
      continue;
    }
    const transforms = part.prefabGraph.transforms ?? [];
    const transformsById = new Map(
      transforms
        .filter((transform): transform is RuntimePrefabTransform & { pathId: number } =>
          typeof transform.pathId === "number"
        )
        .map((transform) => [transform.pathId, transform])
    );
    const activeByGameObjectPathId = new Map(
      readRecordArray(part.prefabGraph.gameObjects).map((gameObject) => [
        readNumber(gameObject.pathId, Number.NaN),
        gameObject.activeSelf !== false && gameObject.activeInHierarchy !== false,
      ])
    );
    const isActive = (transform: RuntimePrefabTransform) =>
      typeof transform.gameObjectPathId !== "number" ||
      activeByGameObjectPathId.get(transform.gameObjectPathId) !== false;
    const visit = (transform: RuntimePrefabTransform): RuntimePrefabTransform | null => {
      if (!isActive(transform)) {
        return null;
      }
      if (readOptionalString(transform.name) === attachNode || normalizePathSegment(readOptionalString(transform.transformPath)) === attachNode) {
        return transform;
      }
      for (const childPathId of transform.childPathIds ?? []) {
        const child = transformsById.get(childPathId);
        const match = child ? visit(child) : null;
        if (match) {
          return match;
        }
      }
      return null;
    };
    for (const activeRoot of part.activeRoots) {
      const root = transforms.find((transform) =>
        transform.parentPathId == null && readOptionalString(transform.transformPath) === activeRoot
      );
      const match = root ? visit(root) : null;
      if (match) {
        return match;
      }
    }
  }
  return null;
}

function retainHeadOptionalPrefabSubtree(graph: RuntimePrefabGraph, prefabRootPath: string) {
  const belongsToPrefab = (entry: Record<string, unknown>) =>
    isSameOrDescendantPath(readOptionalString(entry.transformPath), prefabRootPath);
  graph.transforms = (graph.transforms ?? []).filter(belongsToPrefab);
  graph.gameObjects = readRecordArray(graph.gameObjects).filter(belongsToPrefab);
  graph.renderers = readRecordArray(graph.renderers).filter(belongsToPrefab);
  graph.animators = readRecordArray(graph.animators).filter(belongsToPrefab);
  graph.monoBehaviours = (graph.monoBehaviours ?? []).filter(belongsToPrefab);
  graph.constraints = readRecordArray(graph.constraints).filter(belongsToPrefab);
  graph.rootTransformPathIds = graph.transforms
    .filter((transform) => readOptionalString(transform.transformPath) === prefabRootPath)
    .map((transform) => transform.pathId)
    .filter((pathId): pathId is number => typeof pathId === "number");
}

function isSameOrDescendantPath(path: string, rootPath: string) {
  return path === rootPath || path.startsWith(`${rootPath}/`);
}

function applyAccessoryControllerTransform(
  target: RuntimePrefabTransform,
  adjustment: AccessoryTransformAdjustment | null
) {
  const position = readVectorLike(adjustment?.position, 0, 0, 0);
  const rotation = readVectorLike(adjustment?.rotationEulerDegrees, 0, 0, 0);
  const scale = readVectorLike(adjustment?.scale, 1, 1, 1);
  target.localPosition = { X: position.x, Y: position.y, Z: position.z };
  target.localRotation = unityQuaternionFromEulerDegrees(rotation);
  target.localScale = { X: Math.abs(scale.x), Y: Math.abs(scale.y), Z: Math.abs(scale.z) };
}

function unityQuaternionFromEulerDegrees(rotation: { x: number; y: number; z: number }) {
  const x = rotation.x * Math.PI / 180;
  const y = rotation.y * Math.PI / 180;
  const z = rotation.z * Math.PI / 180;
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  return {
    x: s1 * c2 * c3 - c1 * s2 * s3,
    y: c1 * s2 * c3 + s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

function mergeRuntimeFUnitSummaries(runtimes: PartRuntimePackage[]) {
  const summaries = runtimes
    .map((runtime) => asRecord(runtime.springBone?.funit))
    .filter((summary) => Object.keys(summary).length > 0);
  const readCount = (summary: Record<string, unknown>, key: string) =>
    typeof summary[key] === "number" && Number.isFinite(summary[key])
      ? Math.max(Math.trunc(summary[key]), 0)
      : 0;
  const detectedScripts = uniqueStrings(summaries.flatMap((summary) =>
    readStringArray(summary.detectedScripts)
  )).sort((left, right) => left.localeCompare(right));
  return {
    present: summaries.some((summary) => summary.present === true),
    scriptCount: summaries.reduce((total, summary) => total + readCount(summary, "scriptCount"), 0),
    springManagerCount: summaries.reduce((total, summary) => total + readCount(summary, "springManagerCount"), 0),
    springBoneCount: summaries.reduce((total, summary) => total + readCount(summary, "springBoneCount"), 0),
    sphereColliderCount: summaries.reduce((total, summary) => total + readCount(summary, "sphereColliderCount"), 0),
    capsuleColliderCount: summaries.reduce((total, summary) => total + readCount(summary, "capsuleColliderCount"), 0),
    panelColliderCount: summaries.reduce((total, summary) => total + readCount(summary, "panelColliderCount"), 0),
    detectedScripts,
    policy: "metadata_only; do not merge with UTJ/Sekai SpringBone runtime",
  };
}

function mergeRuntimeRawSpringBone(parts: RemappedRuntimePart[]) {
  const bodyExtraBones = parts
    .filter((part) => part.partType === "body")
    .flatMap((part) => part.extraBones);
  const headExtraBones = parts
    .filter((part) => part.partType === "head" || part.partType === "hair" || part.partType === "head_optional")
    .flatMap((part) => part.extraBones);
  return {
    body: { extraBones: bodyExtraBones },
    head: { extraBones: headExtraBones },
  };
}

function resolveComposedBodyHeadAssembly(prefabGraphs: unknown[]) {
  const parentAttachPath = resolveComposedBodyAttachPath(prefabGraphs);
  const childOriginPath = resolveComposedHeadOriginPath(prefabGraphs);
  if (
    !parentAttachPath ||
    !hasRuntimeSetupTransformPath(prefabGraphs, "face") ||
    !childOriginPath
  ) {
    return null;
  }
  return {
    version: "0414",
    sourceKind: "viewer_composed_part_runtime_package",
    parentRootPath: "body",
    parentAttachPath,
    childRootPath: "face",
    childOriginPath,
    parentingMode: "model_combine_setup",
    coordinateSpace: "unity-left-handed",
    faceRendererName: "Face",
    combineNodeAName: "Neck",
    combineNodeBName: "Head",
    childMoveSuffix: "_target",
    parentCombineNodeAPath: parentAttachPath,
    parentCombineNodeBPath: `${parentAttachPath}/Head`,
    childCombineNodeAPath: childOriginPath,
    childCombineNodeBPath: `${childOriginPath}/Head`,
  };
}

function resolveComposedBodyAttachPath(prefabGraphs: unknown[]) {
  return [
    "body/Position/PositionOffset/Hip/Waist/Spine/Chest/Neck",
    "body/Position/Hip/Waist/Spine/Chest/Neck",
  ].find((path) => hasRuntimeSetupTransformPath(prefabGraphs, path)) ?? null;
}

function resolveComposedHeadOriginPath(prefabGraphs: unknown[]) {
  return [
    "face/Position/Hip/Waist/Spine/Chest/Neck",
    "face/Position",
  ].find((path) => hasRuntimeSetupTransformPath(prefabGraphs, path)) ?? null;
}

function hasRuntimeSetupTransformPath(prefabGraphs: unknown[], path: string) {
  return prefabGraphs.some((graph) =>
    readRecordArray((graph as Record<string, unknown>)?.transforms)
      .some((transform) => readOptionalString(transform.transformPath) === path)
  );
}

function getPartRuntimeSetup(runtime: PartRuntimePackage): RuntimeSetup {
  const springBone = runtime.springBone ?? {};
  return {
    managers: springBone.managers as RuntimeManager[] | undefined,
    bones: springBone.bones as RuntimeBone[] | undefined,
    extraBones: springBone.extraBones as RuntimeExtraBone[] | undefined,
    colliders: springBone.colliders as RuntimeCollider[] | undefined,
    colliderBindings: springBone.colliderBindings as RuntimeColliderBinding[] | undefined,
    managerColliderCaches: springBone.managerColliderCaches as RuntimeManagerColliderCache[] | undefined,
    activeRootProfile: springBone.activeRootProfile as Record<string, unknown> | undefined,
    funit: springBone.funit as Record<string, unknown> | undefined,
    bindingDecisions: springBone.bindingDecisions as RuntimeBindingDecision[] | undefined,
    constraintSetup: springBone.constraintSetup as RuntimeConstraintSetup | undefined,
  };
}

function remapRuntimePart(runtime: PartRuntimePackage, partIndex: number): RemappedRuntimePart {
  const setup = getPartRuntimeSetup(runtime);
  const partType = runtimePartSlot(runtime.part);
  const selectedActiveRoots = selectRuntimePartActiveRoots(
    partType,
    readStringArray(setup.activeRootProfile?.activeRoots)
  );
  const managers = filterRuntimeRecordsByActiveRoots(
    cloneArrayWithPartPrefix(setup.managers, partIndex, partType) as RuntimeManager[],
    selectedActiveRoots
  );
  const bones = filterRuntimeRecordsByActiveRoots(
    cloneArrayWithPartPrefix(setup.bones, partIndex, partType) as RuntimeBone[],
    selectedActiveRoots
  );
  const extraBones = filterRuntimeRecordsByActiveRoots(
    remapRuntimeExtraBones(setup.extraBones, partIndex, partType),
    selectedActiveRoots
  );
  const colliders = filterRuntimeRecordsByActiveRoots(
    cloneArrayWithPartPrefix(setup.colliders, partIndex, partType) as RuntimeCollider[],
    selectedActiveRoots
  );
  const colliderBindings = filterColliderBindingsByActiveBones(
    cloneArrayWithPartPrefix(setup.colliderBindings, partIndex, partType) as RuntimeColliderBinding[],
    bones
  );
  const managerColliderCaches = filterManagerColliderCachesByActiveManagers(
    cloneArrayWithPartPrefix(
    setup.managerColliderCaches,
    partIndex,
    partType
    ) as RuntimeManagerColliderCache[],
    managers
  );
  const constraints = remapRuntimeConstraints(setup.constraintSetup, partIndex, partType, selectedActiveRoots);
  withInferredSpringManagerBoneRefs(managers, bones, managerColliderCaches);
  return {
    runtime,
    partIndex,
    partType,
    setup,
    prefabGraph: remapPrefabGraph(runtime.springBone?.prefabGraph, partIndex),
    managers,
    bones,
    extraBones,
    colliders,
    colliderBindings,
    managerColliderCaches,
    constraints,
    activeRoots: selectedActiveRoots,
  };
}

function selectRuntimePartActiveRoots(partType: RuntimePartType, activeRoots: string[]): string[] {
  if (partType === "body" && activeRoots.includes("body")) {
    return ["body"];
  }
  if ((partType === "head" || partType === "hair") && activeRoots.includes("face")) {
    return ["face"];
  }
  if (partType === "head_optional" && activeRoots.includes("optional")) {
    return ["optional"];
  }
  if (activeRoots.length) {
    return [activeRoots[0]];
  }
  return [partType === "body" ? "body" : "face"];
}

function filterRuntimeRecordsByActiveRoots<T extends { nodePath?: string | null; poseRoot?: string | null }>(
  records: T[],
  activeRoots: string[]
): T[] {
  const roots = new Set(activeRoots.map((root) => normalizeRootName(root)));
  return records.filter((record) => {
    const root = normalizeRootName(firstPathSegment(record.nodePath) ?? record.poseRoot);
    return roots.has(root);
  });
}

function remapRuntimeExtraBones(
  value: unknown,
  partIndex: number,
  partType: RuntimePartType
): RuntimeExtraBone[] {
  return cloneArrayWithPartPrefix(value, partIndex, partType).map((entry) => {
    const extraBone = entry as RuntimeExtraBone;
    const gameObject = remapRuntimeObjectRef(extraBone.gameObject ?? extraBone.GameObject, partIndex);
    const referenceBone = remapRuntimeObjectRef(extraBone.referenceBone ?? extraBone.ReferenceBone, partIndex);
    extraBone.gameObject = gameObject;
    extraBone.GameObject = gameObject;
    extraBone.referenceBone = referenceBone;
    extraBone.ReferenceBone = referenceBone;
    extraBone.nodePath = gameObject?.transformPath ?? gameObject?.TransformPath ?? null;
    extraBone.poseRoot = firstPathSegment(extraBone.nodePath) ?? null;
    return extraBone;
  });
}

function remapRuntimeObjectRef(
  value: RuntimeObjectRef | null | undefined,
  partIndex: number
): RuntimeObjectRef | null | undefined {
  if (!isRecord(value)) {
    return value;
  }
  const cloned = { ...value } as RuntimeObjectRef;
  if (typeof cloned.pathId === "number") {
    cloned.pathId = remapNumericId(cloned.pathId, partIndex);
  }
  if (typeof cloned.PathId === "number") {
    cloned.PathId = remapNumericId(cloned.PathId, partIndex);
  }
  return cloned;
}

function filterColliderBindingsByActiveBones(
  bindings: RuntimeColliderBinding[],
  bones: RuntimeBone[]
): RuntimeColliderBinding[] {
  const activeBonePathIds = new Set(
    bones
      .map((bone) => bone.pathId)
      .filter((pathId): pathId is number => typeof pathId === "number")
  );
  return bindings.filter((binding) =>
    typeof binding.sourceSpringBonePathId !== "number" ||
    activeBonePathIds.has(binding.sourceSpringBonePathId)
  );
}

function filterManagerColliderCachesByActiveManagers(
  caches: RuntimeManagerColliderCache[],
  managers: RuntimeManager[]
): RuntimeManagerColliderCache[] {
  const activeManagerPathIds = new Set(
    managers
      .map((manager) => manager.pathId)
      .filter((pathId): pathId is number => typeof pathId === "number")
  );
  return caches.filter((cache) =>
    typeof cache.managerPathId !== "number" ||
    activeManagerPathIds.has(cache.managerPathId)
  );
}

function remapRuntimeConstraints(
  setup: RuntimeConstraintSetup | undefined,
  partIndex: number,
  partType: RuntimePartType,
  activeRoots: string[]
): RuntimeConstraint[] {
  const roots = new Set(activeRoots.map((root) => normalizeRootName(root)));
  return (cloneArrayWithPartPrefix(setup?.constraints, partIndex, partType) as RuntimeConstraint[])
    .map((constraint) => {
      const sources = readRecordArray(constraint.sources).map((source) => {
        const cloned = { ...source } as RuntimeConstraintSource;
        if (typeof cloned.sourcePathId === "number") {
          cloned.sourcePathId = remapNumericId(cloned.sourcePathId, partIndex);
        }
        return cloned;
      });
      if (typeof constraint.worldUpObjectPathId === "number") {
        constraint.worldUpObjectPathId = remapNumericId(constraint.worldUpObjectPathId, partIndex);
      }
      return { ...constraint, sources };
    })
    .filter((constraint) => {
      const ownerRoot = normalizeRootName(firstPathSegment(constraint.ownerPath));
      // ConstraintSetup rebinds every source by transform name after model
      // composition. A source path may therefore point at the source prefab's
      // inactive body/face branch and must not decide whether the live owner
      // constraint survives part filtering.
      return !ownerRoot || roots.has(ownerRoot);
    });
}

function remapPrefabGraph(value: unknown, partIndex: number): RuntimePrefabGraph | null {
  if (!isRecord(value)) {
    return null;
  }
  const graph = { ...value } as RuntimePrefabGraph;
  graph.runtimePartIndex = partIndex;
  graph.transforms = readRecordArray(value.transforms).map((entry) => {
    const cloned = { ...entry, runtimePartIndex: partIndex } as RuntimePrefabTransform;
    if (typeof cloned.pathId === "number") {
      cloned.pathId = remapNumericId(cloned.pathId, partIndex);
    }
    if (typeof cloned.PathId === "number") {
      cloned.PathId = remapNumericId(cloned.PathId, partIndex);
    }
    if (typeof cloned.parentPathId === "number") {
      cloned.parentPathId = remapNumericId(cloned.parentPathId, partIndex);
    }
    if (Array.isArray(cloned.childPathIds)) {
      cloned.childPathIds = cloned.childPathIds.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    return cloned;
  });
  graph.monoBehaviours = readRecordArray(value.monoBehaviours).map((entry) => {
    const cloned = { ...entry, runtimePartIndex: partIndex } as RuntimePrefabMonoBehaviour;
    if (typeof cloned.pathId === "number") {
      cloned.pathId = remapNumericId(cloned.pathId, partIndex);
    }
    return cloned;
  });
  return graph;
}

function withInferredSpringManagerBoneRefs(
  managers: RuntimeManager[],
  bones: RuntimeBone[],
  managerColliderCaches: RuntimeManagerColliderCache[]
) {
  const bonesByManagerPathId = new Map<number, number[]>();
  for (const manager of managers) {
    const managerPath = manager.nodePath;
    const inferredBonePathIds = bones
      .filter((bone) => isSameOrDescendantRuntimePath(bone.nodePath, managerPath))
      .map((bone) => bone.pathId)
      .filter((pathId): pathId is number => typeof pathId === "number");
    if (!inferredBonePathIds.length) {
      continue;
    }
    manager.bonePathIds = inferredBonePathIds;
    if (typeof manager.pathId === "number") {
      bonesByManagerPathId.set(manager.pathId, inferredBonePathIds);
    }
  }

  for (const cache of managerColliderCaches) {
    const inferredBonePathIds = typeof cache.managerPathId === "number"
      ? bonesByManagerPathId.get(cache.managerPathId)
      : undefined;
    if (inferredBonePathIds?.length) {
      cache.springBonePathIds = inferredBonePathIds;
    }
  }
}

function isSameOrDescendantRuntimePath(
  childPath: string | null | undefined,
  parentPath: string | null | undefined
) {
  if (!childPath || !parentPath) {
    return false;
  }
  return childPath === parentPath || childPath.startsWith(`${parentPath}/`);
}

function cloneArrayWithPartPrefix<T = unknown>(
  value: unknown,
  partIndex: number,
  partType: RuntimePartType
): T[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((entry) => {
    if (!isRecord(entry)) {
      return entry;
    }
    const cloned = { ...entry };
    cloned.runtimePartIndex = partIndex;
    cloned.runtimePartType = partType;
    if (typeof cloned.pathId === "number") {
      cloned.pathId = remapNumericId(cloned.pathId, partIndex);
    }
    if (typeof cloned.index === "number") {
      cloned.index = remapNumericId(cloned.index, partIndex);
    }
    if (typeof cloned.managerPathId === "number") {
      cloned.managerPathId = remapNumericId(cloned.managerPathId, partIndex);
    }
    if (typeof cloned.pivotSourcePathId === "number") {
      cloned.pivotSourcePathId = remapNumericId(cloned.pivotSourcePathId, partIndex);
    }
    if (typeof cloned.sourceSpringBonePathId === "number") {
      cloned.sourceSpringBonePathId = remapNumericId(cloned.sourceSpringBonePathId, partIndex);
    }
    if (Array.isArray(cloned.bonePathIds)) {
      cloned.bonePathIds = cloned.bonePathIds.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.forceProviders)) {
      cloned.forceProviders = remapRuntimeForceProviders(cloned.forceProviders, partIndex);
    }
    if (Array.isArray(cloned.directColliderPathIds)) {
      cloned.directColliderPathIds = cloned.directColliderPathIds.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.sourceColliderPathIds)) {
      cloned.sourceColliderPathIds = cloned.sourceColliderPathIds.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.colliders)) {
      cloned.colliders = cloned.colliders.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.selectedColliderIndexes)) {
      cloned.selectedColliderIndexes = cloned.selectedColliderIndexes.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.sphereColliderIndexes)) {
      cloned.sphereColliderIndexes = cloned.sphereColliderIndexes.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.capsuleColliderIndexes)) {
      cloned.capsuleColliderIndexes = cloned.capsuleColliderIndexes.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.panelColliderIndexes)) {
      cloned.panelColliderIndexes = cloned.panelColliderIndexes.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (Array.isArray(cloned.springBonePathIds)) {
      cloned.springBonePathIds = cloned.springBonePathIds.map((id) =>
        typeof id === "number" ? remapNumericId(id, partIndex) : id
      );
    }
    if (isRecord(cloned.collidersByRoot)) {
      cloned.collidersByRoot = remapColliderRoots(cloned.collidersByRoot, partIndex);
    }
    if (isRecord(cloned.candidateRoots)) {
      cloned.candidateRoots = remapColliderRoots(cloned.candidateRoots, partIndex);
    }
    return cloned as T;
  });
}

function remapRuntimeForceProviders(value: unknown[], partIndex: number): unknown[] {
  return value.map((entry) => {
    if (!isRecord(entry)) {
      return entry;
    }
    const cloned: Record<string, unknown> = { ...entry, runtimePartIndex: partIndex };
    if (typeof cloned.sourcePathId === "number") {
      cloned.sourcePathId = remapNumericId(cloned.sourcePathId, partIndex);
    }
    if (typeof cloned.springManagerPathId === "number") {
      cloned.springManagerPathId = remapNumericId(cloned.springManagerPathId, partIndex);
    }
    return cloned;
  });
}

function remapNumericId(value: number, partIndex: number) {
  return (partIndex + 1) * 1_000_000_000 + value;
}

function remapColliderRoots(value: Record<string, unknown>, partIndex: number): Record<string, number[]> {
  return Object.fromEntries(
    Object.entries(value).map(([root, indexes]) => [
      root,
      Array.isArray(indexes)
        ? indexes.map((id) => typeof id === "number" ? remapNumericId(id, partIndex) : id)
            .filter((id): id is number => typeof id === "number")
        : [],
    ])
  );
}

const OFFICIAL_COLLIDER_FLAG_PREFIXES: ReadonlyArray<readonly [number, string]> = [
  [1, "CL_Hip"],
  [2, "CL_Chest"],
  [4, "CL_Left_Arm"],
  [8, "CL_Right_Arm"],
  [16, "CL_Left_Elbow"],
  [32, "CL_Right_Elbow"],
];

export function officialColliderFlagPrefixes(flag: number): string[] {
  // Official SpringBoneSetup tests each bit with (flags & bit) != 0, so a
  // serialized -1 selects every CL_ group.
  return OFFICIAL_COLLIDER_FLAG_PREFIXES
    .filter(([bit]) => (flag & bit) !== 0)
    .map(([, prefix]) => prefix);
}

function synthesizeMissingColliderFlagBindings(
  parts: RemappedRuntimePart[]
): RuntimeColliderBinding[] {
  // The exporter's binding pass used `colliderFlag > 0`, silently dropping
  // bones serialized with flag -1 (= all groups, e.g. Shizuku hair 208).
  // Rebuild the deferred binding from the bone record so those chains get
  // their official colliders back.
  return parts.flatMap((part) => {
    if (part.partType === "body") {
      return [];
    }
    return part.bones
      .filter((bone) => {
        const flag = bone.colliderFlag ?? 0;
        if (flag === 0 || typeof bone.pathId !== "number") {
          return false;
        }
        return !part.colliderBindings.some((binding) =>
          binding.sourceSpringBonePathId === bone.pathId &&
          (binding.sourceKind === "deferred_body_colliderFlag" ||
            binding.sourceKind === "colliderFlag")
        );
      })
      .map((bone): RuntimeColliderBinding => ({
        sourceKind: "deferred_body_colliderFlag",
        partKind: bone.partKind ?? part.partType,
        sourceSpringBonePathId: bone.pathId,
        colliderFlag: bone.colliderFlag,
        matchedPrefixes: officialColliderFlagPrefixes(bone.colliderFlag ?? 0),
        collidersByRoot: {},
        defaultRoot: "body",
        sourceColliderPathIds: [],
        colliders: [],
        rebindReason: "viewer_synthesized_missing_colliderFlag_binding",
      }));
  });
}

function rebuildColliderBindings(parts: RemappedRuntimePart[]): RuntimeColliderBinding[] {
  const bodyColliders = parts
    .filter((part) => part.partType === "body")
    .flatMap((part) => part.colliders);
  const currentBodyRoots = collidersByRoot(bodyColliders);
  const synthesized = synthesizeMissingColliderFlagBindings(parts).map((binding) =>
    rebuildDeferredColliderFlagBinding(binding, bodyColliders)
  );
  return synthesized.concat(parts.flatMap((part) =>
    part.colliderBindings.map((binding) => {
      if (binding.sourceKind === "deferred_body_colliderFlag" && part.partType !== "body") {
        return rebuildDeferredColliderFlagBinding(binding, bodyColliders);
      }
      if (binding.sourceKind !== "colliderFlag" || part.partType === "body" || !hasColliderRoots(currentBodyRoots)) {
        return binding;
      }
      const selected = firstColliderRoot(currentBodyRoots);
      return {
        ...binding,
        collidersByRoot: currentBodyRoots,
        defaultRoot: selected.root,
        colliders: selected.indexes,
        sourceColliderPathIds: selected.indexes
          .map((index) => bodyColliders.find((collider) => collider.index === index)?.pathId)
          .filter((pathId): pathId is number => typeof pathId === "number"),
        rebindReason: "viewer_composed_current_body_colliders",
      };
    })
  ));
}

function rebuildDeferredColliderFlagBinding(
  binding: RuntimeColliderBinding,
  bodyColliders: RuntimeCollider[]
): RuntimeColliderBinding {
  const selected = selectBodyCollidersForColliderFlag(binding, bodyColliders);
  return {
    ...binding,
    sourceKind: "colliderFlag",
    originalSourceKind: "deferred_body_colliderFlag",
    collidersByRoot: selected.byRoot,
    defaultRoot: selected.defaultRoot,
    colliders: selected.indexes,
    sourceColliderPathIds: selected.indexes
      .map((index) => bodyColliders.find((collider) => collider.index === index)?.pathId)
      .filter((pathId): pathId is number => typeof pathId === "number"),
    rebindReason: "viewer_composed_deferred_body_colliderFlag",
  };
}

function selectBodyCollidersForColliderFlag(
  binding: RuntimeColliderBinding,
  bodyColliders: RuntimeCollider[]
): { byRoot: Record<string, number[]>; defaultRoot: string; indexes: number[] } {
  const matchedPrefixes = readStringArray(binding.matchedPrefixes);
  const colliders = bodyColliders.filter((collider) =>
    typeof collider.index === "number" &&
    matchesColliderFlagPrefix(collider, matchedPrefixes)
  );
  const byRoot = collidersByRoot(colliders);
  const defaultRoot = hasColliderRoots(byRoot)
    ? firstColliderRoot(byRoot).root
    : normalizeRootName(binding.defaultRoot ?? "body");
  return {
    byRoot,
    defaultRoot,
    indexes: byRoot[defaultRoot] ?? [],
  };
}

function matchesColliderFlagPrefix(collider: RuntimeCollider, matchedPrefixes: string[]) {
  if (!matchedPrefixes.length) {
    return false;
  }
  const nodeName = readOptionalString(collider.nodeName);
  return matchedPrefixes.some((prefix) => nodeName.startsWith(prefix));
}

function rebuildBindingDecisions(
  bones: RuntimeBone[],
  bindings: RuntimeColliderBinding[]
): RuntimeBindingDecision[] {
  const boneByPathId = new Map(
    bones
      .filter((bone) => typeof bone.pathId === "number")
      .map((bone) => [bone.pathId as number, bone])
  );
  return bindings
    .filter((binding) => typeof binding.sourceSpringBonePathId === "number")
    .map((binding) => {
      const bone = boneByPathId.get(binding.sourceSpringBonePathId!);
      const candidateRoots = hasColliderRoots(binding.collidersByRoot)
        ? binding.collidersByRoot!
        : {
            [binding.defaultRoot ?? bone?.poseRoot ?? "unknown"]: binding.colliders ?? [],
          };
      return {
        sourceKind: binding.sourceKind ?? "direct",
        partKind: binding.partKind ?? bone?.partKind ?? "Unknown",
        sourceSpringBonePathId: binding.sourceSpringBonePathId,
        nodePath: bone?.nodePath ?? null,
        poseRoot: bone?.poseRoot ?? null,
        colliderFlag: typeof binding.colliderFlag === "number" ? binding.colliderFlag : null,
        directColliderPathIds: binding.sourceKind === "direct" ? binding.sourceColliderPathIds ?? [] : [],
        candidateRoots,
        defaultRoot: binding.defaultRoot ?? null,
        selectedColliderIndexes: binding.colliders ?? [],
        reason: binding.sourceKind === "colliderFlag"
          ? "viewer custom composer rebound colliderFlag candidates to current body colliders"
          : "direct serialized collider references",
      };
    });
}

function rebuildManagerColliderCaches(
  parts: RemappedRuntimePart[],
  colliderBindings: RuntimeColliderBinding[]
): RuntimeManagerColliderCache[] {
  const colliderByIndex = new Map(
    parts
      .flatMap((part) => part.colliders)
      .filter((collider) => typeof collider.index === "number")
      .map((collider) => [collider.index as number, collider])
  );
  return parts.flatMap((part) =>
    part.managerColliderCaches.map((cache) =>
      part.partType === "head" || part.partType === "hair"
        ? rebuildHeadManagerColliderCache(cache, colliderBindings, colliderByIndex)
        : filterManagerCache(cache, colliderByIndex)
    )
  );
}

function rebuildHeadManagerColliderCache(
  cache: RuntimeManagerColliderCache,
  colliderBindings: RuntimeColliderBinding[],
  colliderByIndex: ReadonlyMap<number, RuntimeCollider>
): RuntimeManagerColliderCache {
  const springBonePathIds = new Set(readNumberArray(cache.springBonePathIds));
  const selectedIndexes = uniqueNumbers(
    colliderBindings
      .filter((binding) =>
        typeof binding.sourceSpringBonePathId === "number" &&
        springBonePathIds.has(binding.sourceSpringBonePathId) &&
        binding.sourceKind === "colliderFlag"
      )
      .flatMap((binding) => readNumberArray(binding.colliders))
      .filter((index) => colliderByIndex.has(index))
  );
  if (!selectedIndexes.length) {
    return filterManagerCache(cache, colliderByIndex);
  }
  return {
    ...cache,
    sphereColliderIndexes: selectedIndexes.filter((index) =>
      readOptionalString(colliderByIndex.get(index)?.scriptName).includes("Sphere")
    ),
    capsuleColliderIndexes: selectedIndexes.filter((index) =>
      readOptionalString(colliderByIndex.get(index)?.scriptName).includes("Capsule")
    ),
    panelColliderIndexes: selectedIndexes.filter((index) =>
      readOptionalString(colliderByIndex.get(index)?.scriptName).includes("Panel")
    ),
    reason: "viewer_composed_head_body_collider_cache",
  };
}

function filterManagerCache(
  cache: RuntimeManagerColliderCache,
  colliderByIndex: ReadonlyMap<number, RuntimeCollider>
): RuntimeManagerColliderCache {
  return {
    ...cache,
    sphereColliderIndexes: readNumberArray(cache.sphereColliderIndexes)
      .filter((index) => colliderByIndex.has(index)),
    capsuleColliderIndexes: readNumberArray(cache.capsuleColliderIndexes)
      .filter((index) => colliderByIndex.has(index)),
    panelColliderIndexes: readNumberArray(cache.panelColliderIndexes)
      .filter((index) => colliderByIndex.has(index)),
    reason: "viewer_composed_active_parts_manager_cache",
  };
}

function collidersByRoot(colliders: RuntimeCollider[]): Record<string, number[]> {
  const roots = new Map<string, number[]>();
  for (const collider of colliders) {
    if (typeof collider.index !== "number") {
      continue;
    }
    const root = normalizeRootName(firstPathSegment(collider.nodePath) ?? collider.poseRoot ?? "body");
    const indexes = roots.get(root) ?? [];
    indexes.push(collider.index);
    roots.set(root, indexes);
  }
  return Object.fromEntries(
    [...roots.entries()].map(([root, indexes]) => [root, [...new Set(indexes)].sort((a, b) => a - b)])
  );
}

function hasColliderRoots(value: Record<string, number[]> | null | undefined): value is Record<string, number[]> {
  return Boolean(value && Object.values(value).some((indexes) => indexes.length > 0));
}

function firstColliderRoot(value: Record<string, number[]>): { root: string; indexes: number[] } {
  const [root, indexes] = Object.entries(value)
    .sort(([left], [right]) => rootPriority(left) - rootPriority(right) || left.localeCompare(right))[0];
  return { root, indexes };
}

function rootPriority(root: string): number {
  return root === "body" ? 0 : root === "sit_body" ? 1 : root === "guitar_body" ? 2 : 10;
}

function normalizeRootName(value: string | null | undefined): string {
  return (value ?? "").trim() || "body";
}

function firstPathSegment(value: string | null | undefined): string | null {
  const segment = value?.split("/").find(Boolean);
  return segment ?? null;
}

function mergeNativeMeshes(runtimes: PartRuntimePackage[], runtimeSetup: RuntimeSetup) {
  const warnings = [...(runtimeSetup.warnings ?? [])];
  const meshes: Record<string, unknown>[] = [];
  for (const [runtimeIndex, runtime] of runtimes.entries()) {
    const partType = runtimePartSlot(runtime.part);
    for (const mesh of readRecordArray(runtime.nativeMeshes?.meshes)) {
      const remappedMesh = remapNativeMeshIds(mesh, runtimeIndex);
      if (partType !== "head_optional") {
        meshes.push(remappedMesh);
        continue;
      }

      const sourceRendererTransformPath = readOptionalString(remappedMesh.rendererTransformPath);
      const mountedGraph = readRecordArray(runtimeSetup.prefabGraphs).find((graph) =>
        readNumber(graph.runtimePartIndex, -1) === runtimeIndex &&
        Boolean(readOptionalString(graph.headOptionalAttachPath))
      );
      const prefabRootPath = readOptionalString(mountedGraph?.headOptionalPrefabRootPath);
      if (!mountedGraph || !prefabRootPath) {
        warnings.push(
          `Head optional mesh '${readOptionalString(mesh.meshPath) || readOptionalString(mesh.meshName) || "<unnamed>"}' was skipped because the official prefab could not be mounted.`
        );
        continue;
      }
      if (
        sourceRendererTransformPath !== prefabRootPath &&
        !sourceRendererTransformPath.startsWith(`${prefabRootPath}/`)
      ) {
        continue;
      }
      meshes.push({
        ...remappedMesh,
        sourceRendererTransformPath,
        rendererTransformPath: sourceRendererTransformPath,
      });
    }
  }
  return {
    version: "0414",
    meshes,
    warnings,
  };
}

function remapNativeMeshIds(mesh: Record<string, unknown>, partIndex: number) {
  const remapped = { ...mesh };
  for (const key of ["rendererPathId", "rendererTransformPathId", "rootBonePathId"] as const) {
    if (typeof remapped[key] === "number") {
      remapped[key] = remapNumericId(remapped[key], partIndex);
    }
  }
  if (Array.isArray(remapped.bonePathIds)) {
    remapped.bonePathIds = remapped.bonePathIds.map((id) =>
      typeof id === "number" ? remapNumericId(id, partIndex) : id
    );
  }
  return remapped;
}

function resolveHeadOptionalFaceId(runtimes: PartRuntimePackage[]) {
  const candidates = [
    ...runtimes.filter((runtime) => runtimePartSlot(runtime.part) === "head"),
    ...runtimes.filter((runtime) => runtimePartSlot(runtime.part) === "hair"),
    ...runtimes.filter((runtime) => runtimePartSlot(runtime.part) !== "head_optional"),
  ];
  for (const runtime of candidates) {
    const fromBundle = extractFaceIdFromBundlePath(readOptionalString(runtime.source?.bundlePath));
    if (fromBundle) {
      return fromBundle;
    }
    const fromModelName = extractFaceIdFromBundlePath(readOptionalString(runtime.part.modelAssetbundleName));
    if (fromModelName) {
      return fromModelName;
    }
  }
  return null;
}

function extractFaceIdFromBundlePath(value: string) {
  const normalized = value.replace(/\\/g, "/").replace(/\.bundle$/i, "");
  const match = normalized.match(/(?:^|\/)face\/([^/]+)\/([^/]+)$/i);
  if (!match) {
    return null;
  }
  return `${match[1]}/${match[2]}`;
}

function resolveAccessoryTransformAdjustment(
  runtime: PartRuntimePackage,
  faceId: string | null
): AccessoryTransformAdjustment | null {
  if (!faceId) {
    return null;
  }
  const adjustments = readAccessoryTransformAdjustments(runtime);
  const adjustment = adjustments[faceId];
  return isRecord(adjustment) ? adjustment as AccessoryTransformAdjustment : null;
}

function readAccessoryTransformAdjustments(runtime: PartRuntimePackage) {
  return asRecord(runtime.mount?.accessoryTransformAdjustments);
}

function readVectorLike(
  value: unknown,
  defaultX: number,
  defaultY: number,
  defaultZ: number
) {
  const record = asRecord(value);
  return {
    x: readNumber(record.x ?? record.X, defaultX),
    y: readNumber(record.y ?? record.Y, defaultY),
    z: readNumber(record.z ?? record.Z, defaultZ),
  };
}

function readNumber(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}


function normalizePathSegment(value: string | null | undefined): string | null {
  const normalized = value?.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "";
  return normalized || null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function readRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Record<string, unknown> => isRecord(entry))
    : [];
}

function readNumberArray(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is number => typeof entry === "number")
    : [];
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)];
}

function uniqueNumbers(values: number[]) {
  return [...new Set(values)].sort((left, right) => left - right);
}

// A head accessory (head_optional) on its own: its official prefab root "optional" becomes the only root (not mounted
// on a head, so neither the attach node nor the per-face CharacterAccessoryTransformController adjustment applies),
// with its renderers and materials. Spring bones and constraints are left out: the accessory is shown in its
// authored pose.
export function composeHeadOptionalOnlyAsset(input: {
  runtime: PartRuntimePackage;
  role: RuntimeRole;
}): RuntimeCombinedCharacterAsset {
  const { runtime, role } = input;
  if (runtimePartSlot(runtime.part) !== "head_optional") {
    throw new Error(`Part ${runtime.packagePath} is not a head_optional part.`);
  }
  const prefabRootPath = "optional";
  const graph = remapPrefabGraph(runtime.springBone?.prefabGraph, 0);
  const prefabRoot = graph?.transforms?.find((transform) =>
    transform.parentPathId == null && readOptionalString(transform.transformPath) === prefabRootPath
  );
  if (!graph || !prefabRoot) {
    throw new Error(`Head optional part ${runtime.packagePath} has no official prefab root '${prefabRootPath}'.`);
  }
  retainHeadOptionalPrefabSubtree(graph, prefabRootPath);
  prefabRoot.localPosition = { X: 0, Y: 0, Z: 0 };
  prefabRoot.localRotation = { x: 0, y: 0, z: 0, w: 1 };
  graph.headOptionalPrefabRootPath = prefabRootPath;

  const meshes = readRecordArray(runtime.nativeMeshes?.meshes)
    .map((mesh) => remapNativeMeshIds(mesh, 0))
    .filter((mesh) => isSameOrDescendantPath(readOptionalString(mesh.rendererTransformPath), prefabRootPath));
  if (meshes.length === 0) {
    throw new Error(`Head optional part ${runtime.packagePath} has no renderer under '${prefabRootPath}'.`);
  }
  const warnings = [...(runtime.warnings ?? [])];
  const runtimeSetup: RuntimeSetup = {
    version: "0414",
    prefabGraphs: [graph],
    managers: [],
    bones: [],
    extraBones: [],
    colliders: [],
    colliderBindings: [],
    managerColliderCaches: [],
    bindingDecisions: [],
    constraintSetup: { version: "0414", sourceKind: "viewer_head_optional_part_runtime_package", constraints: [], warnings: [] },
    warnings,
  };

  const roleId = runtimeRoleId(runtime.part.characterId, runtime.part.unit);
  return {
    id: `head_optional-${encodeURIComponent(roleId)}-${encodeURIComponent(runtime.packagePath ?? String(runtime.part.costume3dId))}`,
    displayName: runtime.part.name ?? `Head optional ${runtime.part.costume3dId}`,
    characterId: runtime.part.characterId,
    characterHeightMeters: role.characterHeightMeters,
    skinColors: role.skinColors,
    materialSlots: runtime.materialSlots ?? [],
    runtimeExtension: {
      characterControllers: {},
      nativeMeshes: { version: "0414", meshes, warnings },
      pjskSpringBone: { raw: {}, runtimeUnitySetup: runtimeSetup },
    },
  };
}
