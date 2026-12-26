import { indexBundle } from "./unityDrawSort";
// Original asset bundles as the host supplies them (src/unity/originalContent.ts): the AssetBundleInfo answers
// ExistsBundleFile and names each bundle's row, the host returns its bytes, decrypted UnityFS or the game's
// encrypted CDN bytes (AssetBundleManager.XORStream: a 4-byte header 0x10 / 0x20, then UnityFS whose first 128
// bytes are inverted in five of every eight positions for 0x10; OriginalBundleBytes.DecodeInPlace). Opened bundles
// are cached by decompressed size (LRU) and registered by CAB name so cross-bundle references (shader/live,
// face/common) resolve; a bundle's dependencies come from its own AssetBundle.

import { decode } from "@msgpack/msgpack";
import type { HarukiOriginalAssetBundleElement } from "./bundleTypes";
import { freeBuffer } from "./freeBytes";
import { gameResource,loadGameMeshes,MESH_FILE } from "./gameResources";
import { OriginalBundle } from "./unityBundle";

export type OriginalCatalog = {
  version: string;
  bundles: Map<string, HarukiOriginalAssetBundleElement>;
};

// The host side of a store: the AssetBundleInfo bytes, one bundle's bytes, and gameMeshes.json as bytes.
export type OriginalBundleHost = {
  // Without it nobody asks what is in shader/live: the materials name their shaders by path id, and the kernel draws with
  // tables of its own. It is not read then.
  onBundleIndex?: (index: import("./unityDrawSort").BundleIndex) => void;
  catalog(): Promise<Uint8Array>;
  bundle(element: HarukiOriginalAssetBundleElement, version: string): Promise<Uint8Array>;
  gameMeshes(): Promise<Uint8Array>;
};

export const SHADERS = "shader/live";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const UNITYFS = [0x55, 0x6e, 0x69, 0x74, 0x79, 0x46, 0x53, 0x00];
const isUnityFs = (b: Uint8Array, offset = 0) => UNITYFS.every((v, i) => b[offset + i] === v);

// The UnityFS file of a supplied bundle (decoded in place).
export function decodeOriginalBundleBytes(bytes: Uint8Array, name: string): Uint8Array {
  if (isUnityFs(bytes)) return bytes;
  const header = bytes[0];
  check(
    bytes.length > 4 && (header === 0x10 || header === 0x20) && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 0,
    `original bundle ${name} is neither UnityFS nor an encrypted game bundle`
  );
  const file = bytes.subarray(4);
  if (header === 0x10 && file.length >= 128) {
    for (let i = 0; i < 128; i++) if ((i & 7) < 5) file[i] ^= 0xff;
  }
  check(isUnityFs(file), `original bundle ${name} has header 0x${header!.toString(16)} but does not decrypt to UnityFS`);
  return file;
}

// AssetBundleInfo: decrypted MessagePack (JP / EN) or AssetBundleInfoNew.json (ROW), { version, bundles: { name: row } }.
export function readOriginalCatalog(bytes: Uint8Array): OriginalCatalog {
  const first = bytes.find((b) => b !== 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09);
  const info = (first === 0x7b ? JSON.parse(new TextDecoder().decode(bytes)) : decode(bytes)) as {
    version?: unknown;
    bundles?: Record<string, HarukiOriginalAssetBundleElement>;
  };
  check(info && typeof info.bundles === "object" && info.bundles, "AssetBundleInfo has no bundles");
  return { version: String(info.version ?? ""), bundles: new Map(Object.entries(info.bundles)) };
}

export class OriginalBundleStore {
  private catalogPromise: Promise<OriginalCatalog> | null = null;
  private readonly open = new Map<string, Promise<OriginalBundle>>();
  private readonly sizes = new Map<string, number>();
  private readonly byCabName = new Map<string, OriginalBundle>();
  private total = 0;
  private users = 0;

  constructor(
    private readonly host: OriginalBundleHost,
    private readonly cacheBytes = 384 * 1024 * 1024,
    // Reads one bundle's bytes (tests give a stand-in).
    private readonly read: (name: string, bytes: Uint8Array) => OriginalBundle = (name, bytes) => new OriginalBundle(name, bytes)
  ) {}

  catalog(): Promise<OriginalCatalog> {
    if (!this.catalogPromise) {
      const loading = this.host.catalog().then(readOriginalCatalog);
      this.catalogPromise = loading;
      loading.catch(() => {
        if (this.catalogPromise === loading) this.catalogPromise = null;
      });
    }
    return this.catalogPromise;
  }

  // AssetBundleManager.ExistsBundleFile.
  async has(name: string) {
    return (await this.catalog()).bundles.has(name);
  }

  byCab(cab: string): OriginalBundle | null {
    return this.byCabName.get(cab) ?? gameResource(cab);
  }

  // The meshes built into the game, before a bundle that may point at them is read (partMesh). Few bundles do.
  async loadGameMeshes(bundle: OriginalBundle) {
    if (bundle.externalFiles.includes(MESH_FILE)) await loadGameMeshes(() => this.host.gameMeshes());
  }

  // Runs work that reads several bundles: none is evicted under it, whatever loads beside it.
  async use<T>(work: () => Promise<T>): Promise<T> {
    this.users++;
    try {
      return await work();
    } finally {
      this.users--;
      this.evict(null);
    }
  }

  // The bundle and, recursively, its dependencies (AssetBundle.m_Dependencies).
  async load(name: string): Promise<OriginalBundle> {
    const bundle = await this.loadOne(name);
    const needed = bundle.assetBundle.m_Dependencies.filter((name) => name !== SHADERS || this.host.onBundleIndex);
    await Promise.all(needed.map((dep) => this.load(dep)));
    return bundle;
  }

  // Forgets a bundle that only one part needed. It is asked for again if another one does.
  release(name: string) {
    const size = this.sizes.get(name);
    if (size === undefined || [...this.byCabName.values()].some(({ assetBundle }) => assetBundle.m_Dependencies.includes(name))) return;
    void this.open.get(name)?.then(bundle => {
      if (this.byCabName.get(bundle.cabName) === bundle) this.byCabName.delete(bundle.cabName);
      bundle.compact().forEach(freeBuffer);
    });
    this.open.delete(name);
    this.sizes.delete(name);
    this.total -= size;
  }

  // Lets go of the files of the open bundles, or of one (OriginalBundle.compact).
  async compact(name?: string): Promise<ArrayBufferLike[]> {
    const files: ArrayBufferLike[] = [], bundles = name === undefined ? [...this.open.values()] : [this.open.get(name)];
    for (const bundle of bundles) files.push(...(await bundle?.catch(() => undefined))?.compact() ?? []);
    return files;
  }

  private loadOne(name: string): Promise<OriginalBundle> {
    let pending = this.open.get(name);
    if (pending) {
      // LRU touch.
      this.open.delete(name);
      this.open.set(name, pending);
      return pending;
    }
    pending = (async () => {
      const catalog = await this.catalog();
      const element = catalog.bundles.get(name);
      check(element, `original bundle ${name} is not in the AssetBundleInfo`);
      const bytes = decodeOriginalBundleBytes(await this.host.bundle(element, catalog.version), name);
      const bundle = this.read(name, bytes);
      this.host.onBundleIndex?.(indexBundle(bundle));
      this.byCabName.set(bundle.cabName, bundle);
      this.sizes.set(name, bundle.size);
      this.total += bundle.size;
      this.evict(name);
      return bundle;
    })();
    this.open.set(name, pending);
    pending.catch(() => this.open.delete(name));
    return pending;
  }

  // Least recently used first, down to cacheBytes. A bundle still downloading has no size yet and stays: a part
  // waiting for it resolves its CAB references once it arrives.
  private evict(keep: string | null) {
    if (this.users > 0) return;
    for (const name of this.open.keys()) {
      if (this.total <= this.cacheBytes) break;
      const size = this.sizes.get(name);
      if (name === keep || name === SHADERS || size === undefined) continue;
      void this.open.get(name)!.then((b) => {
        // Only this bundle's entry: the same CAB may already be open again.
        if (this.byCabName.get(b.cabName) === b) this.byCabName.delete(b.cabName);
      });
      this.open.delete(name);
      this.sizes.delete(name);
      this.total -= size;
    }
  }
}
