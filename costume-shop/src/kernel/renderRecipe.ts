import type { HarukiCostumeShopContent } from "../unity/originalContent";

export type HarukiRenderRecipe = {
  roleId: string;
  bodyCostume3dId: number;
  headCostume3dId: number;
  headPackagePath?: string | null;
  hairCostume3dId: number;
  headOptionalCostume3dId?: number | null;
  // The role whose CostumeShop display motion plays (its gameCharacterUnit3dMotions costume_setting bundle), in the
  // roleId form; null / absent: the character's own role. Any of the 31 character units' motions on any character.
  motionRoleId?: string | null;
  // Which of that role's motions plays (Model3dMotionType): "costume" (default; the CostumeShop costume_setting
  // motion), "result" (its Live result motion, model3d/motion/result/<gameCharacterUnit id>) or "preview" (the
  // near-still ladies / mens loop of its character's figure). With "result" or "preview", motionRoleId may name any
  // of the 56 character units, the virtual singers in the other units included.
  motionType?: HarukiMotionType | null;
  // Experimental: wear a hairstyle of this character instead of hairCostume3dId, recoloured with the colours of the
  // role character's own default hair and fitted to the role's face (borrowedHair.ts). null / absent: the hair of
  // hairCostume3dId.
  hairFromCharacterId?: number | null;
  // With hairFromCharacterId: which of its hairs (a hair costume3dId of that character); null / absent: its default.
  hairFromCostume3dId?: number | null;
  // Experimental: headCostume3dId is a complete head (head_and_hair) of this character, its hair recoloured like a
  // borrowed hair and its accessories as they are. null / absent: a head of the role.
  headFromCharacterId?: number | null;
  // Experimental: wear this character's default outfit (its preset body, in its own figure) instead of
  // bodyCostume3dId. null / absent: the body of bodyCostume3dId.
  bodyFromCharacterId?: number | null;
  // With bodyFromCharacterId: the unit whose default outfit (that role's preset body; Miku has one per unit, as
  // listDefaultOutfits lists them). null / absent: the character's own unit.
  bodyFromUnit?: string | null;
  // With bodyFromCharacterId: which of that unit's default outfits (a body costume3dId, as listDefaultOutfits lists
  // them: the second default outfits). null / absent: the unit role's preset body.
  bodyFromCostume3dId?: number | null;
};

export type HarukiMotionType = "costume" | "result" | "preview";

export type HarukiRuntimeRenderRecipe = HarukiRenderRecipe & {
  content: HarukiCostumeShopContent;
};

export type NormalizedHarukiRenderRecipe = {
  roleId: string;
  bodyCostume3dId: number;
  headCostume3dId: number;
  headPackagePath: string | null;
  hairCostume3dId: number;
  headOptionalCostume3dId: number | null;
  motionRoleId: string | null;
  motionType: HarukiMotionType;
  hairFromCharacterId: number | null;
  hairFromCostume3dId: number | null;
  headFromCharacterId: number | null;
  bodyFromCharacterId: number | null;
  bodyFromUnit: string | null;
  bodyFromCostume3dId: number | null;
};

const ROLE_ID = /^\d+(?::[A-Za-z0-9_/-]+)?$/;

export function normalizeHarukiRenderRecipe(
  recipe: HarukiRenderRecipe
): NormalizedHarukiRenderRecipe {
  const roleId = String(recipe.roleId ?? "").trim();
  if (!ROLE_ID.test(roleId)) {
    throw new Error("roleId must be '<characterId>:<unit>' or '<characterId>'.");
  }
  const motionRoleId = recipe.motionRoleId == null ? null : String(recipe.motionRoleId).trim();
  if (motionRoleId !== null && !ROLE_ID.test(motionRoleId)) {
    throw new Error("motionRoleId must be null, '<characterId>:<unit>' or '<characterId>'.");
  }

  const motionType = recipe.motionType ?? "costume";
  if (motionType !== "costume" && motionType !== "result" && motionType !== "preview") {
    throw new Error('motionType must be "costume", "result", "preview" or null.');
  }

  const readPartId = (name: keyof HarukiRenderRecipe) => {
    const value = recipe[name];
    if (!Number.isInteger(value) || Number(value) <= 0) {
      throw new Error(`${name} must be a positive integer.`);
    }
    return Number(value);
  };

  const rawHeadPackagePath = recipe.headPackagePath;
  const headPackagePath = rawHeadPackagePath == null
    ? null
    : String(rawHeadPackagePath).trim();
  if (headPackagePath !== null && (
    headPackagePath.length === 0 ||
    headPackagePath.length > 1024 ||
    headPackagePath.includes("\0")
  )) {
    throw new Error("headPackagePath must be null or a non-empty string of at most 1024 characters without NUL bytes.");
  }

  const rawOptionalId = recipe.headOptionalCostume3dId;
  const headOptionalCostume3dId = rawOptionalId == null
    ? null
    : readPartId("headOptionalCostume3dId");

  const hairFromCharacterId = recipe.hairFromCharacterId == null ? null : readPartId("hairFromCharacterId");
  const hairFromCostume3dId = hairFromCharacterId == null || recipe.hairFromCostume3dId == null
    ? null
    : readPartId("hairFromCostume3dId");
  const headFromCharacterId = recipe.headFromCharacterId == null ? null : readPartId("headFromCharacterId");
  const bodyFromCharacterId = recipe.bodyFromCharacterId == null ? null : readPartId("bodyFromCharacterId");
  const bodyFromUnit = bodyFromCharacterId == null || recipe.bodyFromUnit == null ? null : String(recipe.bodyFromUnit).trim();
  if (bodyFromUnit !== null && !/^[A-Za-z0-9_/-]+$/.test(bodyFromUnit)) {
    throw new Error("bodyFromUnit must be a unit name.");
  }
  const bodyFromCostume3dId = bodyFromCharacterId == null || recipe.bodyFromCostume3dId == null
    ? null
    : readPartId("bodyFromCostume3dId");

  return {
    roleId,
    hairFromCharacterId,
    hairFromCostume3dId,
    headFromCharacterId,
    bodyFromCharacterId,
    bodyFromUnit,
    bodyFromCostume3dId,
    bodyCostume3dId: readPartId("bodyCostume3dId"),
    headCostume3dId: readPartId("headCostume3dId"),
    headPackagePath,
    hairCostume3dId: readPartId("hairCostume3dId"),
    headOptionalCostume3dId,
    motionRoleId,
    motionType,
  };
}

// Only a head accessory (head_optional), loaded on its own: the role's part registry and that accessory's bundle,
// without the body, face, hair or motion. headOptionalCostume3dId is the role's head_optional costume3dId.
export type HarukiHeadOptionalRecipe = {
  kind: "head_optional";
  roleId: string;
  headOptionalCostume3dId: number;
};

export type HarukiAnyRenderRecipe = HarukiRenderRecipe | HarukiHeadOptionalRecipe;

export function isHarukiHeadOptionalRecipe(recipe: HarukiAnyRenderRecipe): recipe is HarukiHeadOptionalRecipe {
  return (recipe as { kind?: unknown }).kind === "head_optional";
}

export function normalizeHarukiHeadOptionalRecipe(recipe: HarukiHeadOptionalRecipe): HarukiHeadOptionalRecipe {
  const roleId = String(recipe.roleId ?? "").trim();
  if (!ROLE_ID.test(roleId)) {
    throw new Error("roleId must be '<characterId>:<unit>' or '<characterId>'.");
  }
  const id = recipe.headOptionalCostume3dId;
  if (!Number.isInteger(id) || Number(id) <= 0) {
    throw new Error("headOptionalCostume3dId must be a positive integer.");
  }
  return { kind: "head_optional", roleId, headOptionalCostume3dId: Number(id) };
}
