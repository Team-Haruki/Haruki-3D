// A content (src/unity/originalContent.ts) read from URLs laid out like the raw-bundle mirror
// (raw-bundles/<region>/android/, rawsync.py): current.json naming the synced catalog, catalogs/<assetVersion>.msgpack
// (the decrypted AssetBundleInfo) and bundles/<bundle name>.bundle (decrypted UnityFS); with the master rows next to
// them (master/<table>.json, the haruki-sekai-master files of the region, or master/characters/<id>.json, one
// character's rows as the Toolbox backend serves them) and ui/archive-background/ unless given elsewhere. For hosts
// that serve such a tree (the Toolbox backend's /api/misc/costume3d/<region>/, the capture service, development pages);
// others implement the content themselves.

import type { HarukiCostumeMasterData,HarukiCostumeShopContent,HarukiOriginalAssetBundleElement } from "../unity/originalContent";

export type MirrorContentOptions = {
  // Default: <base>master/.
  masterBaseUrl?: string;
  // "tables" (default): master/<table>.json, whole tables read once. "characters": master/characters/<id>.json, the
  // rows of one character per request (HarukiCostumeMasterData).
  masterLayout?: "tables" | "characters";
  // Default: <base> (ui/archive-background/ under it).
  archiveBackgroundBaseUrl?: string;
  // Reads current.json and the master rows (default: the page's fetch), for a host with another route to the tree.
  fetch?: (url: string) => Promise<Response>;
};

const MASTER_TABLES = [
  "gameCharacters",
  "gameCharacterUnits",
  "gameCharacterUnit3dMotions",
  "character3ds",
  "costume3ds",
  "costume3dModels",
  "costume3dModelNotAvailablePatterns",
  "costume3dModelDefaultHairs",
] as const;

// An address outside the mirror is not followed.
export function mirrorFolder(base: URL, value: unknown) {
  if (typeof value !== "string" || !value.endsWith("/") || !URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  return url.href.startsWith(base.href) ? url : null;
}

const directory = (url: string) => new URL(url.endsWith("/") ? url : `${url}/`, globalThis.location?.href);

async function json<T>(url: URL, read: MirrorContentOptions["fetch"]): Promise<T> {
  const response = await (read ? read(url.toString()) : fetch(url));
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

// The mirror has smaller copies: the packed files that the songs read, too, the older ones in Brotli, or both while hosts move from
// one to the other (packedBundles.ts). A bundle without one comes as it is.
async function smallerContent(catalog: URL, packed: URL | null, brotli: URL | null, original: (bundle: HarukiOriginalAssetBundleElement) => string): Promise<Pick<HarukiCostumeShopContent, "assetBundleInfo" | "provideBundle">> {
  const [{ packedBundles, brotliBundles }, { readOriginalCatalog }] = await Promise.all([import("./packedBundles"), import("../unity/originalBundleStore")]);
  const readPacked = packed && packedBundles(packed), readBrotli = brotli && brotliBundles(brotli);
  let info: Promise<{ bytes: Uint8Array; rows: ReadonlyMap<string, HarukiOriginalAssetBundleElement> }> | null = null;
  const load = () => {
    info ??= fetch(catalog).then(async (response) => {
      if (!response.ok) throw new Error(`${catalog}: HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { bytes, rows: readOriginalCatalog(bytes).bundles };
    });
    info.catch(() => { info = null; });
    return info;
  };
  return {
    // Only the packed files need the whole list.
    assetBundleInfo: packed ? async () => (await load()).bytes.slice() : catalog.toString(),
    provideBundle: async (bundle, { signal }) => {
      for (const read of [
        readPacked && (async () => await readPacked(bundle.bundleName, (await load()).rows, signal)),
        readBrotli && (async () => (await readBrotli(bundle, signal)).bytes),
      ]) {
        if (!read) continue;
        try {
          return await read();
        } catch {
          signal.throwIfAborted();
        }
      }
      return original(bundle);
    },
  };
}

export async function createMirrorContent(baseUrl: string, options: MirrorContentOptions = {}): Promise<HarukiCostumeShopContent> {
  const base = directory(baseUrl);
  const current = await json<{ catalog?: string; costumeCatalog?: string; packedFiles?: string; packedBundles?: string; dataVersion?: string; assetVersion?: string }>(
    new URL("current.json", base),
    options.fetch
  );
  // The mirror's CostumeShop cut of the catalog (its bundles and their dependencies, the fields the kernel reads) when
  // it has one, else the whole AssetBundleInfo.
  const catalog = current.costumeCatalog || current.catalog;
  if (!catalog) throw new Error(`${new URL("current.json", base)} names no catalog`);
  const packed = mirrorFolder(base, current.packedFiles), brotli = mirrorFolder(base, current.packedBundles);
  const masterBase = directory(options.masterBaseUrl ?? new URL("master/", base).toString());
  // The whole tables, read once: the kernel keeps only the rows of the character it loads.
  let master: Promise<HarukiCostumeMasterData> | null = null;
  const original = (bundle: HarukiOriginalAssetBundleElement) =>
    new URL(`bundles/${bundle.bundleName.split("/").map(encodeURIComponent).join("/")}.bundle?h=${encodeURIComponent(bundle.hash || `crc${bundle.crc}-${bundle.fileSize}`)}`, base).toString();
  return {
    ...packed || brotli ? await smallerContent(new URL(catalog, base), packed, brotli, original) : {
      assetBundleInfo: new URL(catalog, base).toString(),
      // The mirror overwrites a bundle in place; its catalog identity in the query keys the HTTP cache: the hash, or
      // (Nuverse catalogs carry none) crc and size.
      provideBundle: original,
    },
    provideMasterData: (characterId) => {
      if (options.masterLayout === "characters") {
        return json<HarukiCostumeMasterData>(new URL(`characters/${characterId}.json`, masterBase), options.fetch);
      }
      master ??= Promise.all(MASTER_TABLES.map((table) => json<unknown[]>(new URL(`${table}.json`, masterBase), options.fetch)))
        .then((tables) => ({
          version: current.dataVersion ?? current.assetVersion,
          ...Object.fromEntries(MASTER_TABLES.map((table, i) => [table, tables[i]])),
        }) as HarukiCostumeMasterData);
      master.catch(() => { master = null; });
      return master;
    },
    archiveBackgroundBaseUrl: directory(options.archiveBackgroundBaseUrl ?? base.toString()).toString(),
  };
}
