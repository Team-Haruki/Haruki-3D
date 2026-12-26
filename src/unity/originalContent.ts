// What the CostumeShop kernel reads, supplied by the host the way the MV / Virtual Live player takes it
// (docs/original-bundle-intake.md): the game's AssetBundleInfo, its original bundles one at a time, and master rows.
// How bundles are stored, cached or proxied is the host's choice.

import type { HarukiOriginalAssetBundleElement,HarukiOriginalBytesSource } from "./bundleTypes";
import type {
MasterCharacter3d,
MasterCostume3d,
MasterCostume3dModel,
MasterGameCharacter,
MasterGameCharacterUnit,
MasterGameCharacterUnit3dMotion,
MasterModelPattern,
} from "./costumeIndex";

export type { HarukiOriginalAssetBundleElement, HarukiOriginalBytesSource };

// Original master rows, as the game has them. The host may give only the rows the asked character needs: its
// costume3ds and their costume3dModels, its character3ds rows (and the costumes they borrow from other characters),
// the head / hair patterns of its heads, and the gameCharacters / gameCharacterUnits / gameCharacterUnit3dMotions
// rows (small: give all of them, a motion may come from another character).
// A host's note on where a costume comes from (the Haruki mirror's costume3dSources, for a costume picker's filters).
// The kernel does not read it: listRoleParts hands the rows of the role's character on.
export type HarukiCostumeSource = {
  costume3dId: number;
  // The costume's original source: "card", "initial", "shop", "gacha", "pass", "pack", "event" or "other".
  source: string;
  // A card's supply: "normal" (permanent) or "limited".
  cardSupply?: "normal" | "limited";
  // The character whose card brings the costume's series, or the costume's own character (initial costumes).
  originCharacterId?: number;
  // The year the original came out.
  year?: number;
  // A region's exclusive costume: the regions that have it.
  regions?: string[];
  // A costume the region has not released yet: when it does (ms; a host hides it until then).
  releaseAt?: number;
};

export type HarukiCostumeMasterData = {
  version?: string;
  gameCharacters: MasterGameCharacter[];
  gameCharacterUnits: MasterGameCharacterUnit[];
  gameCharacterUnit3dMotions: MasterGameCharacterUnit3dMotion[];
  character3ds: MasterCharacter3d[];
  costume3ds: MasterCostume3d[];
  costume3dModels: MasterCostume3dModel[];
  costume3dModelNotAvailablePatterns: MasterModelPattern[];
  costume3dModelDefaultHairs: MasterModelPattern[];
  // Optional, the host's (HarukiCostumeSource).
  costume3dSources?: HarukiCostumeSource[];
};

export type HarukiCostumeShopContent = {
  // What each bundle read holds, shader/live too, for a page that sorts its draws as the game does. Without it shader/live
  // is not read. Set it before the content is used.
  onBundleIndex?: (index: import("./unityDrawSort").BundleIndex) => void;
  // The version's AssetBundleInfo as the game API returns it: decrypted MessagePack (JP / EN) or
  // AssetBundleInfoNew.json (ROW). Its names answer ExistsBundleFile; its rows are passed to provideBundle. A function
  // is asked each time the kernel reads it (once per content, again only after its worker had to be started anew).
  assetBundleInfo:
    | HarukiOriginalBytesSource
    | ((context: { signal: AbortSignal }) => HarukiOriginalBytesSource | Promise<HarukiOriginalBytesSource>);
  // One original bundle: its decrypted UnityFS or the game's encrypted CDN bytes (told apart by the first bytes), or
  // a URL serving either. Transport compression (Content-Encoding) is the browser's or the host's to remove.
  provideBundle(
    bundle: HarukiOriginalAssetBundleElement,
    context: { version: string; signal: AbortSignal }
  ): HarukiOriginalBytesSource | Promise<HarukiOriginalBytesSource>;
  // The master rows a character's load reads (see HarukiCostumeMasterData).
  provideMasterData(characterId: number): HarukiCostumeMasterData | Promise<HarukiCostumeMasterData>;
  // Where ui/archive-background/* (APK player data, tools/content/extract-archive-background.py) is served, for
  // the "archive" canvas background.
  archiveBackgroundBaseUrl?: string;
  // How many workers build parts side by side, those of one character in the same one. Default 1.
  partWorkers?: number;
  // How much the kernel keeps to use again without asking the host, in bytes; the least recently used goes first.
  cache?: {
    // Opened (decompressed) bundles in the worker. Default 384 MB.
    bundleBytes?: number;
    // Built parts with their textures on the page. Default 128 MB.
    partBytes?: number;
  };
};

// The bytes of a host source, read whole.
export async function readOriginalBytes(source: HarukiOriginalBytesSource, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (source instanceof ArrayBuffer) return source;
  if (ArrayBuffer.isView(source)) {
    return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
  }
  if (typeof Blob !== "undefined" && source instanceof Blob) return source.arrayBuffer();
  const response = typeof Response !== "undefined" && source instanceof Response
    ? source
    : await fetch(new URL(String(source), globalThis.location?.href), { signal });
  if (!response.ok) throw new Error(`${response.url || String(source)}: HTTP ${response.status}`);
  return response.arrayBuffer();
}
