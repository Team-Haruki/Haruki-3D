import type { RuntimeCombinedCharacterAsset } from "./runtimeTypes";
import { CustomWardrobeController } from "../parts/customWardrobeController";
import type {
CustomPartSelection,
PartPackageSet,
PartRegistryEntry,
RuntimeRole,
} from "../parts/runtimePartComposer";
import type { OriginalPartProvider } from "../unity/originalPartProvider";
import { buildBorrowedBodyPackage,buildBorrowedHairPackage,isBorrowedBodyPackagePath,isBorrowedHairPackagePath } from "../original/borrowedHair";

export type RuntimePackageLoadResult = {
  // The role's default character (its character3ds preset), unless deferred.
  combinedCharacter: RuntimeCombinedCharacterAsset | null;
  partSet: PartPackageSet;
  wardrobe: CustomWardrobeController;
};

export type RuntimePackageLoadOptions = {
  deferDefaultSelection?: boolean;
  roleId: string;
};

// A role of the host content: its part set (registry, role entry and head / hair rules, built by the part worker from
// the master rows and the AssetBundleInfo) in a wardrobe, and, unless deferred, its default character.
export async function loadRuntimePackage(
  provider: OriginalPartProvider,
  options: RuntimePackageLoadOptions
): Promise<RuntimePackageLoadResult> {
  const role = parseRuntimeRoleIdOption(options.roleId);
  const index = await provider.roleIndex(role.characterId, role.unit);
  if (index.registry.length === 0) {
    throw new Error(`The master rows have no parts for role ${options.roleId}.`);
  }
  const partSet: PartPackageSet = {
    registry: index.registry,
    role: index.role,
    masterVersion: index.masterVersion,
    compatibility: index.compatibility,
    packages: new Map(),
    contentId: provider.id,
  };
  const wardrobe = new CustomWardrobeController({
    loadPartRuntime: (entry) => loadPartRuntimePackage(provider, partSet, entry),
  });
  wardrobe.loadPartPackageSet(partSet);
  const combinedCharacter = options.deferDefaultSelection
    ? null
    : await wardrobe.setCustomSelection(roleDefaultSelection(index.role));
  return { combinedCharacter, partSet, wardrobe };
}

// The role's character3ds preset (the CostumeShop default).
export function roleDefaultSelection(role: RuntimeRole): CustomPartSelection {
  return {
    characterId: role.characterId,
    unit: role.unit,
    bodyCostume3dId: role.bodyCostume3dId,
    headCostume3dId: role.headCostume3dId,
    headPackagePath: null,
    hairCostume3dId: role.hairCostume3dId,
    headOptionalCostume3dId: null,
  };
}

// One part of the role's registry, built from its original bundle (or from other parts); the provider keeps the recent
// ones.
export async function loadPartRuntimePackage(provider: OriginalPartProvider, partSet: PartPackageSet, entry: PartRegistryEntry) {
  const cached = partSet.packages.get(entry.packagePath);
  if (cached) {
    return cached;
  }
  const borrowedKey = `${entry.characterId}:${entry.unit ?? ""}|${entry.packagePath}`;
  const runtime = isBorrowedHairPackagePath(entry.packagePath)
    ? await provider.derive(borrowedKey, () => buildBorrowedHairPackage(provider, partSet, entry))
    : isBorrowedBodyPackagePath(entry.packagePath)
      ? await provider.derive(borrowedKey, () => buildBorrowedBodyPackage(provider, partSet, entry))
      : await provider.build(entry);
  partSet.packages.set(entry.packagePath, runtime);
  return runtime;
}

function parseRuntimeRoleIdOption(roleId: string) {
  if (!roleId) {
    throw new Error("Runtime role id is required.");
  }
  const [characterIdPart, ...unitParts] = roleId.split(":");
  const characterId = Number(characterIdPart);
  if (!Number.isInteger(characterId) || characterId <= 0) {
    throw new Error(`Invalid runtime role id: ${roleId}`);
  }
  const unit = unitParts.join(":") || null;
  return { characterId, unit };
}
