// CostumeShop costume index, built when a role loads (part worker) from the host's master rows and the AssetBundleInfo
// (src/unity/originalContent.ts): the role's part registry, role entry and head / hair compatibility rules, in the
// shapes the runtime package loader reads. Bundle names are resolved as the game does (Sekai.AssetBundleNames, 7.0.0
// 0x6213C18..0x6214748): each bundle "characterv2" first, then "character". Registry entries name logical bundles;
// packagePath identifies the built part (bundle + color variation). The master rows are cut down to one character's
// (characterMaster) before they reach the worker.

import type {
HeadHairCompatibility,
PartRegistryEntry,
RuntimeRole,
} from "../parts/runtimePartComposer";
import { listModel3dMotions,type Model3dMotionEntry } from "./model3dMotion";

export type MasterCostume3d = {
  id: number;
  costume3dGroupId: number;
  costume3dType?: string;
  name: string;
  partType: string;
  colorId: number;
  colorName: string;
  characterId: number;
  assetbundleName: string;
};

export type MasterCostume3dModel = {
  id: number;
  costume3dId: number;
  unit?: string | null;
  assetbundleName?: string | null;
  headCostume3dAssetbundleType?: string | null;
  colorAssetbundleName?: string | null;
  part?: string | null;
  thumbnailAssetbundleName?: string | null;
};

export type MasterCharacter3d = {
  id: number;
  characterType: string;
  characterId: number;
  unit: string | null;
  name: string;
  headCostume3dId: number;
  hairCostume3dId: number;
  bodyCostume3dId: number;
};

export type MasterGameCharacter = {
  id: number;
  figure: string;
  breastSize: string;
  height: number;
  // "full": the costume shop offers every unit of the character (CostumeUtility.IsChangeableUnit: only Miku); else
  // the shop stays on the character's own `unit`.
  supportUnitType?: string;
  unit?: string;
};
export type MasterGameCharacterUnit = { id: number; gameCharacterId: number; unit: string; skinColorCode: string; skinShadowColorCode1: string; skinShadowColorCode2: string };
export type MasterGameCharacterUnit3dMotion = { id: number; gameCharacterUnitId: number; motionType: string; assetbundleName: string };
export type MasterModelPattern = { unit?: string | null; headCostume3dId: number; hairCostume3dId: number };

// The units the CostumeShop offers the character (ScreenLayerCostumeShop.Setup): every unit (gameCharacterUnits, by
// id) when CostumeUtility.IsChangeableUnit (supportUnitType "full", Miku), else only the character's own unit (the
// other Virtual Singers stay on piapro).
export function costumeShopUnits(
  master: Pick<CostumeMaster, "gameCharacters" | "gameCharacterUnits">,
  characterId: number
): string[] {
  const character = master.gameCharacters.find((c) => c.id === characterId);
  const units = master.gameCharacterUnits
    .filter((u) => u.gameCharacterId === characterId)
    .sort((a, b) => a.id - b.id)
    .map((u) => u.unit);
  if (character?.supportUnitType === "full" || !character?.unit) return units;
  return units.includes(character.unit) ? [character.unit] : units.slice(0, 1);
}

export type CostumeMaster = {
  costume3ds: MasterCostume3d[];
  costume3dModels: MasterCostume3dModel[];
  character3ds: MasterCharacter3d[];
  gameCharacters: MasterGameCharacter[];
  gameCharacterUnits: MasterGameCharacterUnit[];
  gameCharacterUnit3dMotions?: MasterGameCharacterUnit3dMotion[];
  costume3dModelNotAvailablePatterns: MasterModelPattern[];
  costume3dModelDefaultHairs: MasterModelPattern[];
  version?: string;
};

export type OriginalRegistryEntry = PartRegistryEntry & {
  // head_optional: the head node the accessory prefab mounts on.
  attachNode?: string | null;
  // Another character's costume, listed under a preset that reuses it (a character3ds row whose part belongs to a
  // different character): loadable for that preset, but not one of this character's costumes.
  presetAlias?: boolean;
};

const ACCESSORY_HEAD_TYPES = new Set(["head_only", "head_all", "head_front", "head_back"]);
const isAccessoryHead = (type: string | null | undefined) => !!type && ACCESSORY_HEAD_TYPES.has(type.toLowerCase());
const isCompleteHead = (type: string | null | undefined) => type?.toLowerCase() === "head_and_hair";

// Prefer characterv2, then character (AssetBundleNames); null when neither is in the index.
function resolveCharacterBundle(exists: (name: string) => boolean, relative: string): string | null {
  const v2 = `live_pv/model/characterv2/${relative}`;
  if (exists(v2)) return v2;
  const v1 = `live_pv/model/character/${relative}`;
  return exists(v1) ? v1 : null;
}

const bodyFigure = (c: MasterGameCharacter) => (c.breastSize === "none" ? c.figure : `${c.figure}_${c.breastSize}`);

// AssetBundleNames.GetLiveCharacterFaceModelName 0x6213c18: IsSpecialHeadAsset 0x6213f54 (bundle contains "0000" or
// "0001" and the head type is head_all / head_front / head_back) appends "_<type>"; characterv2 before character;
// then "0000" -> "0001"; when none exists the game logs "β1暫定対応 それでもなかったらミクに変換" and uses
// live_pv/model/character/face/21/0001 (null here when the store lacks even that).
export const SPECIAL_HEAD_TYPES = ["head_all", "head_front", "head_back"] as const;

export function resolveFaceBundle(exists: (name: string) => boolean, bundleName: string, headType?: string | null): string | null {
  const special = (bundleName.includes("0000") || bundleName.includes("0001")) &&
    !!headType && (SPECIAL_HEAD_TYPES as readonly string[]).includes(headType.toLowerCase());
  const name = special ? `${bundleName}_${headType!.toLowerCase()}` : bundleName;
  const fallback = "live_pv/model/character/face/21/0001";
  return resolveCharacterBundle(exists, `face/${name}`) ??
    resolveCharacterBundle(exists, `face/${name.replace("0000", "0001")}`) ??
    (exists(fallback) ? fallback : null);
}

function headOptionalDescriptor(costume: MasterCostume3d | null, model: MasterCostume3dModel) {
  const name = [model.assetbundleName, costume?.assetbundleName, model.thumbnailAssetbundleName]
    .find((v) => v && v.trim())?.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "") ?? "";
  const parts = name.split("/").filter(Boolean);
  if (!parts.length) return { accessoryId: null, attachNode: null, empty: false };
  const attachNode = model.part && model.part.trim() ? model.part : parts.length > 1 ? parts[1]! : null;
  const empty = !attachNode && (name.split("/").pop() ?? "").toLowerCase().startsWith("head_default_");
  return { accessoryId: parts[0]!, attachNode, empty };
}

const unitSegment = (unit: string | null | undefined) => unit ?? "default";

export function buildPartRegistry(master: CostumeMaster, exists: (name: string) => boolean): OriginalRegistryEntry[] {
  const characterById = new Map(master.gameCharacters.map((c) => [c.id, c]));
  const costumeById = new Map(master.costume3ds.map((c) => [c.id, c]));
  const modelsByCostume = new Map<number, MasterCostume3dModel[]>();
  for (const m of master.costume3dModels) {
    const list = modelsByCostume.get(m.costume3dId) ?? [];
    list.push(m);
    modelsByCostume.set(m.costume3dId, list);
  }
  const entries: OriginalRegistryEntry[] = [];
  for (const costume of [...master.costume3ds].sort((a, b) => a.id - b.id)) {
    const models = modelsByCostume.get(costume.id) ?? [];
    for (const model of [...models].sort((a, b) => (a.unit ?? "").localeCompare(b.unit ?? ""))) {
      entries.push(buildEntry(costume, model, costume.characterId, characterById, exists));
    }
  }
  // Official preset parts of another character (character3ds rows reusing a costume of a different character).
  const byCostumeUnit = new Map<string, OriginalRegistryEntry[]>();
  for (const e of entries) {
    const key = `${e.costume3dId}|${e.unit ?? ""}`;
    byCostumeUnit.set(key, [...(byCostumeUnit.get(key) ?? []), e]);
  }
  const existing = new Set(entries.map((e) => `${e.characterId}|${e.unit ?? ""}|${e.partType}|${e.costume3dId}`));
  for (const preset of [...master.character3ds].sort((a, b) => a.id - b.id)) {
    for (const id of [preset.bodyCostume3dId, preset.headCostume3dId, preset.hairCostume3dId]) {
      const candidates = byCostumeUnit.get(`${id}|${preset.unit ?? ""}`) ?? byCostumeUnit.get(`${id}|`) ?? [];
      for (const e of candidates) {
        if (e.characterId === preset.characterId) continue;
        const costume = costumeById.get(e.costume3dId)!;
        const model = (modelsByCostume.get(e.costume3dId) ?? []).find((m) => (m.unit ?? null) === (e.unit ?? null))!;
        const alias = buildEntry(costume, model, preset.characterId, characterById, exists);
        alias.unit = e.unit ?? preset.unit;
        alias.presetAlias = true;
        const key = `${alias.characterId}|${alias.unit ?? ""}|${alias.partType}|${alias.costume3dId}`;
        if (!existing.has(key)) {
          existing.add(key);
          entries.push(alias);
        }
      }
    }
  }
  return entries;
}

function buildEntry(
  costume: MasterCostume3d,
  model: MasterCostume3dModel,
  characterId: number,
  characterById: Map<number, MasterGameCharacter>,
  exists: (name: string) => boolean
): OriginalRegistryEntry {
  const warnings: string[] = [];
  const accessory = isAccessoryHead(model.headCostume3dAssetbundleType);
  const partType = accessory ? "head_optional" : costume.partType;
  const character = characterById.get(characterId);
  let bundle: string | null = null;
  let color: string | null = null;
  let attachNode: string | null = null;
  let status = "missing";
  if (partType === "body") {
    if (!character) warnings.push(`missing gameCharacters row ${characterId}`);
    else if (!model.assetbundleName) warnings.push("missing model assetbundleName");
    else {
      bundle = resolveCharacterBundle(exists, `body/${model.assetbundleName}/${bodyFigure(character)}`);
      if (!bundle) warnings.push(`body bundle not found: ${model.assetbundleName}/${bodyFigure(character)}`);
      if (model.colorAssetbundleName) {
        color = resolveCharacterBundle(exists, `color_variation/body/${model.assetbundleName}/${bodyFigure(character)}/${model.colorAssetbundleName}`);
        if (!color) warnings.push(`body color variation not found: ${model.colorAssetbundleName}`);
      }
    }
  } else if (partType === "head_optional") {
    const d = headOptionalDescriptor(costume, model);
    attachNode = d.attachNode;
    if (d.empty) status = "empty";
    else if (!d.accessoryId || !d.attachNode) warnings.push("head_only row has no accessory id or attach node");
    else {
      bundle = resolveCharacterBundle(exists, `head_optional/${d.accessoryId}/${d.attachNode}`);
      if (!bundle) warnings.push(`head_optional bundle not found: ${d.accessoryId}/${d.attachNode}`);
      if (model.colorAssetbundleName) {
        color = resolveCharacterBundle(exists, `color_variation/head_optional/${d.accessoryId}/${d.attachNode}/${model.colorAssetbundleName}`);
        if (!color) warnings.push(`head_optional color variation not found: ${d.accessoryId}/${d.attachNode}/${model.colorAssetbundleName}`);
      }
    }
  } else if (partType === "head" || partType === "hair") {
    if (!model.assetbundleName) warnings.push("missing model assetbundleName");
    else {
      bundle = resolveFaceBundle(exists, model.assetbundleName);
      if (!bundle) warnings.push(`face bundle not found: ${model.assetbundleName}`);
    }
  }
  if (bundle) status = "ready";
  const originalPackagePath = (name: string) =>
    `original/${partType}/${name.replace(/^live_pv\/model\//, "")}${color ? `/+${color.split("/").pop()}` : ""}`;
  const packagePath = bundle ? originalPackagePath(bundle) : `parts/${partType}/${costume.id}/${unitSegment(model.unit)}`;
  let headTypeVariants: Record<string, { bundlePath: string; packagePath: string }> | null = null;
  if (partType === "hair" && bundle && model.assetbundleName) {
    for (const type of SPECIAL_HEAD_TYPES) {
      const variant = resolveFaceBundle(exists, model.assetbundleName, type);
      if (variant && variant !== bundle) (headTypeVariants ??= {})[type] = { bundlePath: variant, packagePath: originalPackagePath(variant) };
    }
  }
  return {
    costume3dId: costume.id,
    partType,
    characterId,
    unit: model.unit ?? null,
    name: costume.name,
    // For a costume picker (listRoleParts); the kernel does not read them.
    colorId: costume.colorId,
    colorName: costume.colorName,
    costume3dGroupId: costume.costume3dGroupId,
    thumbnailAssetbundleName: model.thumbnailAssetbundleName ?? costume.assetbundleName ?? null,
    modelAssetbundleName: model.assetbundleName ?? null,
    headCostume3dAssetbundleType: model.headCostume3dAssetbundleType ?? null,
    bundlePath: bundle,
    colorVariationBundlePath: color,
    packagePath,
    attachNode,
    ...(headTypeVariants ? { headTypeVariants } : {}),
    status,
    warnings,
  };
}

export function buildHeadHairCompatibility(master: CostumeMaster): HeadHairCompatibility {
  const key = (p: MasterModelPattern) => `${p.unit ?? ""}|${p.headCostume3dId}|${p.hairCostume3dId}`;
  const notAvailable = new Map<string, MasterModelPattern>();
  for (const p of master.costume3dModelNotAvailablePatterns) if (!notAvailable.has(key(p))) notAvailable.set(key(p), p);
  const defaults = new Map<string, MasterModelPattern>();
  for (const p of master.costume3dModelDefaultHairs) if (!defaults.has(key(p))) defaults.set(key(p), p);
  const models = new Map<number, MasterCostume3dModel[]>();
  for (const m of master.costume3dModels) models.set(m.costume3dId, [...(models.get(m.costume3dId) ?? []), m]);
  const patternModel = (id: number, unit: string | null | undefined) => {
    const list = models.get(id) ?? [];
    return list.find((m) => (m.unit ?? "").toLowerCase() === (unit ?? "").toLowerCase()) ?? list.find((m) => !m.unit) ?? list[0] ?? null;
  };
  const keys = [...new Set([...notAvailable.keys(), ...defaults.keys()])].sort();
  return {
    version: "1",
    rules: keys.map((k) => {
      const chosen = notAvailable.get(k) ?? defaults.get(k)!;
      const head = patternModel(chosen.headCostume3dId, chosen.unit);
      const composition = head && isCompleteHead(head.headCostume3dAssetbundleType)
        ? { kind: "complete_head", active: ["head"] }
        : head && isAccessoryHead(head.headCostume3dAssetbundleType)
          ? { kind: "base_hair_with_head_optional_accessory", active: ["hair", "head_optional"] }
          : { kind: "custom_head_hair", active: ["head", "hair"] };
      return {
        unit: chosen.unit ?? null,
        headCostume3dId: chosen.headCostume3dId,
        hairCostume3dId: chosen.hairCostume3dId,
        state: notAvailable.has(k) ? "not_available" : "default_hint",
        headCompositionKind: composition.kind,
        activeContributors: composition.active,
      };
    }),
  };
}

// original/master/common.json: the rows shared by every character (GetModel3DMotionBundleName reads them too).
export type CommonMaster = {
  version?: string;
  gameCharacters: MasterGameCharacter[];
  gameCharacterUnits: MasterGameCharacterUnit[];
  gameCharacterUnit3dMotions: MasterGameCharacterUnit3dMotion[];
};

// original/master/characters/<characterId>.json.br: the costume rows one character's parts read.
export type CharacterMaster = Pick<
  CostumeMaster,
  "costume3ds" | "costume3dModels" | "character3ds" | "costume3dModelNotAvailablePatterns" | "costume3dModelDefaultHairs"
>;

export function commonMaster(master: CostumeMaster): CommonMaster {
  return {
    version: master.version,
    gameCharacters: master.gameCharacters ?? [],
    gameCharacterUnits: master.gameCharacterUnits ?? [],
    gameCharacterUnit3dMotions: master.gameCharacterUnit3dMotions ?? [],
  };
}

// The rows of one character: its costumes, its character3ds presets and the costumes they borrow from other
// characters, those costumes' models, and the head / hair patterns of their heads.
export function characterMaster(master: CostumeMaster, characterId: number): CharacterMaster {
  // A host may leave out tables it has no rows of.
  const rows = <T>(table: T[] | undefined) => table ?? [];
  const character3ds = rows(master.character3ds).filter((p) => p.characterId === characterId);
  const ids = new Set(rows(master.costume3ds).filter((c) => c.characterId === characterId).map((c) => c.id));
  for (const p of character3ds) for (const id of [p.bodyCostume3dId, p.headCostume3dId, p.hairCostume3dId]) ids.add(id);
  return {
    costume3ds: rows(master.costume3ds).filter((c) => ids.has(c.id)),
    costume3dModels: rows(master.costume3dModels).filter((m) => ids.has(m.costume3dId)),
    character3ds,
    costume3dModelNotAvailablePatterns: rows(master.costume3dModelNotAvailablePatterns).filter((p) => ids.has(p.headCostume3dId)),
    costume3dModelDefaultHairs: rows(master.costume3dModelDefaultHairs).filter((p) => ids.has(p.headCostume3dId)),
  };
}

// The CostumeShop role (character3ds 1..31, the game's default presets) of a character unit.
export function buildRole(common: CommonMaster, character: CharacterMaster, characterId: number, unit: string | null): RuntimeRole {
  const preset = character.character3ds.find((p) => p.id >= 1 && p.id <= 31 && p.characterId === characterId && p.unit === unit);
  if (!preset) throw new Error(`character3ds has no CostumeShop role ${characterId}:${unit ?? "default"}`);
  const gameUnit = common.gameCharacterUnits.find((u) => u.gameCharacterId === characterId && u.unit === unit);
  if (!gameUnit) throw new Error(`gameCharacterUnits is missing role ${characterId}/${unit ?? "default"}`);
  const height = common.gameCharacters.find((c) => c.id === characterId)?.height;
  if (!height || height <= 0) throw new Error(`gameCharacters has no height for ${characterId}`);
  return {
    roleId: preset.id,
    characterId,
    characterHeightMeters: height > 10 ? Math.fround(height / 100) : height,
    unit,
    bodyCostume3dId: preset.bodyCostume3dId,
    headCostume3dId: preset.headCostume3dId,
    hairCostume3dId: preset.hairCostume3dId,
    skinColors: { default: gameUnit.skinColorCode, shadow1: gameUnit.skinShadowColorCode1, shadow2: gameUnit.skinShadowColorCode2 },
  };
}

export type RoleIndex = {
  masterVersion: string;
  role: RuntimeRole;
  // The character's units (gameCharacterUnits, by id): a Virtual Singer has one role per unit.
  units: string[];
  // Every motion this content has, for any role (listModel3dMotions).
  motions: Model3dMotionEntry[];
  registry: OriginalRegistryEntry[];
  compatibility: HeadHairCompatibility;
};

// Everything a role's load reads, from its character's rows and the bundle index.
export function buildRoleIndex(
  common: CommonMaster,
  character: CharacterMaster,
  characterId: number,
  unit: string | null,
  exists: (name: string) => boolean
): RoleIndex {
  // Rows of another unit never yield an entry or rule of this one (a unitless model row serves every unit).
  const ofUnit = <T extends { unit?: string | null }>(rows: T[]) => rows.filter((r) => !r.unit || r.unit === unit);
  const master: CostumeMaster = {
    ...common,
    ...character,
    costume3dModels: ofUnit(character.costume3dModels),
    costume3dModelNotAvailablePatterns: ofUnit(character.costume3dModelNotAvailablePatterns),
    costume3dModelDefaultHairs: ofUnit(character.costume3dModelDefaultHairs),
  };
  const compatibility = buildHeadHairCompatibility(master);
  return {
    masterVersion: common.version ?? "",
    role: buildRole(common, character, characterId, unit),
    units: costumeShopUnits(common, characterId),
    motions: listModel3dMotions(common, exists),
    registry: buildPartRegistry(master, exists)
      .filter((e) => e.characterId === characterId && (e.unit ?? null) === unit),
    compatibility,
  };
}
