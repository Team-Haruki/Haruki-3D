// A role's parts, for a host's costume picker: what the kernel builds a role from (its character3ds preset and the
// part list resolved against the AssetBundleInfo, src/unity/costumeIndex.ts), without loading any bundle. Shares
// the kernel's worker for the same content object.

import type { RuntimeRole } from "../parts/runtimePartComposer";
import type { HarukiCostumeShopContent,HarukiCostumeSource } from "./originalContent";
import type { Model3dMotionEntry } from "./model3dMotion";
import { originalPartProviderFor } from "./originalPartProvider";

export type HarukiRolePart = {
  costume3dId: number;
  // The role's character (a part borrowed from another character's costume is listed under the role's).
  characterId: number;
  // "body", "head", "hair" or "head_optional" (a head row of type head_only / head_all / head_front / head_back).
  partType: string;
  unit: string | null;
  // "ready": its bundle is in the AssetBundleInfo; "empty": an accessory slot with nothing to show; "missing": no bundle.
  status: "ready" | "empty" | "missing";
  // Identifies the part's source; pass it as the recipe's headPackagePath when one head costume3dId has two sources.
  packagePath: string;
  headCostume3dAssetbundleType: string | null;
  name: string | null;
  colorId: number | null;
  colorName: string | null;
  costume3dGroupId: number | null;
  thumbnailAssetbundleName: string | null;
};

export type HarukiRoleParts = {
  // The role's character3ds preset (the CostumeShop default) and its character data.
  role: RuntimeRole;
  // The units the CostumeShop offers the character, each a role of its own ("<characterId>:<unit>"): Miku's six
  // (supportUnitType "full"); every other character only its own.
  units: string[];
  parts: HarukiRolePart[];
  // costume3dModelNotAvailablePatterns of the role's unit: a head and a hair that cannot be worn together (the game's
  // CostumeSelectCell hair / accessory incompatibility).
  notAvailablePatterns: { headCostume3dId: number; hairCostume3dId: number }[];
  // Every motion the content has, for a recipe's motionRoleId / motionType: each unit's CostumeShop ("costume") and
  // Live result ("result") motion, and the ladies / mens preview loops.
  motions: Model3dMotionEntry[];
  // The hair each head of the role's unit brings (costume3dModelDefaultHairs; the game's
  // GetMasterCostume3dModelDefaultHair): what the hair turns to when a head that overrides it is worn.
  defaultHairs: { headCostume3dId: number; hairCostume3dId: number }[];
  // The host's costume3dSources rows of the role's character (empty when its master data has none).
  sources: HarukiCostumeSource[];
};

export async function listRoleParts(content: HarukiCostumeShopContent, roleId: string): Promise<HarukiRoleParts> {
  const match = /^(\d+):(.+)$/.exec(String(roleId).trim());
  if (!match) throw new Error(`roleId must be '<characterId>:<unit>', got ${roleId}`);
  const provider = originalPartProviderFor(content);
  const [index, sources] = await Promise.all([
    provider.roleIndex(Number(match[1]), match[2]!),
    provider.costumeSources(Number(match[1])),
  ]);
  return {
    sources: sources.map((source) => ({ ...source })),
    role: index.role,
    units: [...index.units],
    motions: index.motions.map((motion) => ({ ...motion })),
    notAvailablePatterns: (index.compatibility.rules ?? [])
      .filter((rule) => rule.state === "not_available")
      .map((rule) => ({ headCostume3dId: rule.headCostume3dId, hairCostume3dId: rule.hairCostume3dId })),
    defaultHairs: (index.compatibility.rules ?? [])
      .filter((rule) => rule.state === "default_hint")
      .map((rule) => ({ headCostume3dId: rule.headCostume3dId, hairCostume3dId: rule.hairCostume3dId })),
    // The character's own costumes, as the game's costume lists (MasterDataManager.GetMasterCostume3DList filters by
    // characterId): a part another character's costume lends to a preset is left out.
    parts: index.registry.filter((entry) => !entry.presetAlias).map((entry) => ({
      costume3dId: entry.costume3dId,
      characterId: entry.characterId,
      partType: String(entry.partType),
      unit: entry.unit ?? null,
      status: (entry.status ?? "ready") as HarukiRolePart["status"],
      packagePath: entry.packagePath,
      headCostume3dAssetbundleType: entry.headCostume3dAssetbundleType ?? null,
      name: entry.name ?? null,
      colorId: entry.colorId ?? null,
      colorName: entry.colorName ?? null,
      costume3dGroupId: entry.costume3dGroupId ?? null,
      thumbnailAssetbundleName: entry.thumbnailAssetbundleName ?? null,
    })),
  };
}

export type HarukiDefaultOutfit = {
  // The role ("<characterId>:<unit>") the outfit belongs to; pass it as the recipe's bodyFromUnit.
  unit: string;
  // Pass it as the recipe's bodyFromCostume3dId (or leave that out for the unit's preset).
  bodyCostume3dId: number;
  // The unit role's character3ds preset body (the first default outfit); false: a later one (the "_v2" outfits).
  preset: boolean;
  name: string | null;
  thumbnailAssetbundleName: string | null;
};

// A character's default outfits, its own unit first, for a host's borrowed-outfit picker (the recipe's
// bodyFromCharacterId / bodyFromUnit / bodyFromCostume3dId): per unit the CostumeShop offers it (Miku's six; every other
// character its one), the unit role's character3ds preset body, then its other default outfits by id (the bodies named
// body_default_*: the second default outfits, body_default_01_v2; Miku's per unit, the other Virtual Singers' several).
// Shares the kernel's worker and role indexes.
export async function listDefaultOutfits(content: HarukiCostumeShopContent, characterId: number): Promise<HarukiDefaultOutfit[]> {
  const provider = originalPartProviderFor(content);
  const own = await provider.characterUnit(characterId);
  const first = await provider.roleIndex(characterId, own);
  const units = [...new Set([own, ...first.units].filter((unit): unit is string => Boolean(unit)))];
  const outfits: HarukiDefaultOutfit[] = [];
  for (const unit of units) {
    const index = unit === own ? first : await provider.roleIndex(characterId, unit);
    const presetId = index.role.bodyCostume3dId;
    const bodies = index.registry
      .filter((e) => e.partType === "body" && !e.presetAlias && (e.unit == null || e.unit === unit))
      .filter((e) => e.costume3dId === presetId || /^body_default/i.test(e.thumbnailAssetbundleName ?? ""))
      .sort((a, b) => Number(b.costume3dId === presetId) - Number(a.costume3dId === presetId) || a.costume3dId - b.costume3dId);
    for (const entry of bodies) {
      if (outfits.some((outfit) => outfit.bodyCostume3dId === entry.costume3dId)) continue;
      outfits.push({
        unit,
        bodyCostume3dId: entry.costume3dId,
        preset: entry.costume3dId === presetId,
        name: entry.name ?? null,
        thumbnailAssetbundleName: entry.thumbnailAssetbundleName ?? null,
      });
    }
  }
  return outfits;
}
