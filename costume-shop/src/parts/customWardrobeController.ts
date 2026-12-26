import type { RuntimeCombinedCharacterAsset } from "../runtime/runtimeTypes";
import {
composeRuntimeCombinedCharacterAsset,
resolveHeadRegistryEntry,
runtimeRoleId,
selectionRegistryEntries,
type CustomPartSelection,
type PartPackageSet,
type PartRegistryEntry,
type PartRuntimePackage,
} from "./runtimePartComposer";

export type CustomWardrobeControllerOptions = {
  loadPartRuntime?: (entry: PartRegistryEntry) => Promise<PartRuntimePackage | null>;
};

// Drops the set's packages but the named ones: the part provider keeps the recent parts, the set only what is worn.
export function keepPartPackages(partSet: PartPackageSet, packagePaths: Iterable<string>): void {
  const worn = new Set(packagePaths);
  for (const path of [...partSet.packages.keys()]) {
    if (!worn.has(path)) partSet.packages.delete(path);
  }
}

export class CustomWardrobeController {
  private partSet: PartPackageSet | null = null;
  private selection: CustomPartSelection | null = null;
  private activeRoleId: string | null = null;
  private combined: RuntimeCombinedCharacterAsset | null = null;

  constructor(private readonly options: CustomWardrobeControllerOptions) {
  }

  loadPartPackageSet(partSet: PartPackageSet): void {
    this.partSet = partSet;
    this.selection = null;
    this.activeRoleId = null;
    this.combined = null;
  }

  getPartPackageSet(): PartPackageSet | null {
    return this.partSet;
  }

  getActiveRoleId(): string | null {
    return this.activeRoleId;
  }

  selectRole(characterId: number, unit: string | null): void {
    if (!this.partSet) {
      throw new Error("No custom part package set is loaded.");
    }
    this.activeRoleId = runtimeRoleId(characterId, unit);
    if (
      this.selection &&
      runtimeRoleId(this.selection.characterId, this.selection.unit) !== this.activeRoleId
    ) {
      this.selection = null;
      this.combined = null;
    }
  }

  getCombinedCharacter(): RuntimeCombinedCharacterAsset | null {
    return this.combined;
  }

  async setCustomSelection(
    selection: CustomPartSelection,
    isLatest: () => boolean = () => true
  ): Promise<RuntimeCombinedCharacterAsset> {
    if (!this.partSet) {
      throw new Error("No custom part package set is loaded.");
    }
    const resolvedSelection = this.resolveHeadSource(selection);
    this.assertSameActiveCharacter(resolvedSelection);
    const packagePaths = await this.ensureSelectionPackages(resolvedSelection);
    if (!isLatest()) {
      throw supersededSelectionError();
    }
    this.activeRoleId ??= runtimeRoleId(resolvedSelection.characterId, resolvedSelection.unit);
    const combined = this.compose(resolvedSelection);
    this.selection = { ...resolvedSelection };
    this.combined = combined;
    if (packagePaths) {
      keepPartPackages(this.partSet, packagePaths);
    }
    return combined;
  }

  private resolveHeadSource(selection: CustomPartSelection): CustomPartSelection {
    if (!this.partSet) {
      throw new Error("No custom part package set is loaded.");
    }
    const entry = resolveHeadRegistryEntry(this.partSet, selection);
    return { ...selection, headPackagePath: entry.packagePath };
  }

  private assertSameActiveCharacter(selection: CustomPartSelection): void {
    const nextRoleId = runtimeRoleId(selection.characterId, selection.unit);
    if (this.activeRoleId !== null && nextRoleId !== this.activeRoleId) {
      throw new Error(
        `Custom switching is limited to active role ${this.activeRoleId}. Select/reload role ${nextRoleId} before switching parts.`
      );
    }
  }

  // -> the package paths of the selection; null when the set's packages are given, not loaded here.
  private async ensureSelectionPackages(selection: CustomPartSelection): Promise<string[] | null> {
    if (!this.partSet || !this.options.loadPartRuntime) {
      return null;
    }
    const entries = selectionRegistryEntries(this.partSet, selection);

    await Promise.all(entries.map(async (entry) => {
      if (this.partSet!.packages.has(entry.packagePath)) {
        return;
      }
      const loaded = await this.options.loadPartRuntime!(entry);
      if (!loaded) {
        throw new Error(`Failed to load ${entry.partType} package ${entry.packagePath}.`);
      }
    }));
    return entries.map((entry) => entry.packagePath);
  }

  private compose(selection: CustomPartSelection): RuntimeCombinedCharacterAsset {
    if (!this.partSet) {
      throw new Error("No custom part package set is loaded.");
    }
    return composeRuntimeCombinedCharacterAsset({
      partSet: this.partSet,
      selection,
      activeRoleId: this.activeRoleId ?? runtimeRoleId(selection.characterId, selection.unit),
    });
  }
}

function supersededSelectionError() {
  const error = new Error("Custom part selection was superseded by a newer request.");
  error.name = "AbortError";
  return error;
}
