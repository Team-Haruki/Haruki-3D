// Worker: decode the host's original bundles and build part packages off the main thread. Replies with the
// PartRuntimePackage and the texture payloads its materials reference, with the AnimationClips of motion bundles, a
// role's index or a motion bundle name; typed arrays are transferred. The bundles and the AssetBundleInfo come from the
// host (src/unity/originalContent.ts) through the main thread: the worker asks for them by message.

import type { PartRegistryEntry } from "../parts/runtimePartComposer";
import type { HarukiOriginalAssetBundleElement } from "./bundleTypes";
import { OriginalBundleStore,type OriginalBundleHost } from "./originalBundleStore";
import { buildOriginalPart,type OriginalPartType } from "./partBuilder";
import { extractTexturePayload } from "./texturePayload";
import type { OriginalTexturePayload } from "./texturePixels";
import { decodeUnityClip,type UnityClipData } from "./unityAnimationClip";
import { heldBytes } from "./recentCache";
import { ClassId } from "./unityBundle";
import type { BundleIndex } from "./unityDrawSort";
import { getMasterGameCharacterUnit,getModel3DMotionBundleName,type Model3dMotionType } from "./model3dMotion";
import { buildRoleIndex,type CharacterMaster,type CommonMaster } from "./costumeIndex";

// Every request names the host content (OriginalPartProvider) it reads.
// `cacheBytes`: what its store keeps (HarukiCostumeShopContent.cache.bundleBytes), read when the store is made.
// `indexed`: the host wants every bundle's index (HarukiCostumeShopContent.onBundleIndex), read then, too.
type ContentRequest = { id: number; contentId: number; cacheBytes?: number; indexed?: boolean };

export type OriginalPartRequest = ContentRequest & {
  kind: "part";
  entry: PartRegistryEntry;
  partType: OriginalPartType;
  bundleName: string;
  colorBundleName: string | null;
  attachNode: string | null;
  brief?: boolean;
};

// All AnimationClips of the named bundles (null: the bundle is not in the AssetBundleInfo, ExistsBundleFile).
export type OriginalClipRequest = ContentRequest & { kind: "clips"; bundleNames: string[] };

// The role's part registry, role entry and head / hair rules (src/unity/costumeIndex.ts) from its character's master
// rows and the AssetBundleInfo.
export type OriginalRoleIndexRequest = ContentRequest & {
  kind: "roleIndex";
  characterId: number;
  unit: string | null;
  common: CommonMaster;
  character: CharacterMaster;
};

// GetModel3DMotionBundleName of a MasterGameCharacterUnit (src/unity/model3dMotion.ts) on the master rows
// (MasterDataManager) and the AssetBundleInfo (AssetBundleManager).
export type OriginalMotionNameRequest = ContentRequest & {
  kind: "motionName";
  gameCharacterId: number;
  unit: string | null;
  motionType: Model3dMotionType;
  common: CommonMaster;
};

export type OriginalWorkerRequest =
  OriginalPartRequest | OriginalClipRequest | OriginalRoleIndexRequest | OriginalMotionNameRequest;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type OriginalWorkerRequestBody = DistributiveOmit<OriginalWorkerRequest, "id">;

// The worker's questions to the main thread, and their answers.
export type OriginalHostRequest = {
  hostRequest: number;
  contentId: number;
  what: "catalog" | "bundle" | "gameMeshes";
  element?: HarukiOriginalAssetBundleElement;
  version?: string;
};
export type OriginalHostResponse = { hostResponse: number; bytes?: ArrayBuffer; error?: string };

// Hosts registered in this realm (the main thread runs the requests in place when there is no Worker).
const hosts = new Map<number, OriginalBundleHost>();
export function registerOriginalHost(contentId: number, host: OriginalBundleHost) {
  hosts.set(contentId, host);
}

let nextHostRequest = 1;
const hostWaiters = new Map<number, { resolve: (bytes: Uint8Array) => void; reject: (error: Error) => void }>();

function askMainThread(contentId: number, what: OriginalHostRequest["what"], element?: HarukiOriginalAssetBundleElement, version?: string) {
  const hostRequest = nextHostRequest++;
  return new Promise<Uint8Array>((resolve, reject) => {
    hostWaiters.set(hostRequest, { resolve, reject });
    (self as unknown as Worker).postMessage({ hostRequest, contentId, what, element, version } satisfies OriginalHostRequest);
  });
}

const stores = new Map<number, OriginalBundleStore>();

function storeFor({ contentId, cacheBytes, indexed }: Pick<ContentRequest, "contentId" | "cacheBytes" | "indexed">) {
  let store = stores.get(contentId);
  if (!store) {
    store = new OriginalBundleStore(hosts.get(contentId) ?? {
      ...indexed && { onBundleIndex: (index: BundleIndex) => (self as unknown as Worker).postMessage({ index }) },
      catalog: () => askMainThread(contentId, "catalog"),
      bundle: (element, version) => askMainThread(contentId, "bundle", element, version),
      gameMeshes: () => askMainThread(contentId, "gameMeshes"),
    }, cacheBytes);
    stores.set(contentId, store);
  }
  return store;
}

export function releaseOriginalContent(contentId: number) {
  stores.delete(contentId);
  hosts.delete(contentId);
}

export async function loadOriginalClipsRequest(request: Omit<OriginalClipRequest, "id">) {
  const store = storeFor(request);
  const clips: Record<string, UnityClipData[] | null> = {};
  await Promise.all(request.bundleNames.map(async (name) => {
    if (!(await store.has(name))) {
      clips[name] = null;
      return;
    }
    const bundle = await store.load(name);
    // AssetBundle container order (LoadAsset resolves by asset name).
    clips[name] = bundle.assetBundle.m_Container
      .map((entry) => bundle.object(entry.second.asset.m_PathID))
      .filter((object) => object?.classId === ClassId.AnimationClip)
      .map((object) => decodeUnityClip(object!.readOnce()));
  }));
  return { clips };
}

export async function loadOriginalRoleIndexRequest(request: Omit<OriginalRoleIndexRequest, "id">) {
  const catalog = await storeFor(request).catalog();
  const roleIndex = buildRoleIndex(request.common, request.character, request.characterId, request.unit, (name) => catalog.bundles.has(name));
  return { roleIndex: { ...roleIndex, masterVersion: roleIndex.masterVersion || catalog.version } };
}

export async function resolveOriginalMotionNameRequest(request: Omit<OriginalMotionNameRequest, "id">) {
  const catalog = await storeFor(request).catalog();
  const character = getMasterGameCharacterUnit(request.common, request.gameCharacterId, request.unit);
  return {
    bundleName: getModel3DMotionBundleName(request.common, character, request.motionType, (name) => catalog.bundles.has(name)),
  };
}

export async function buildOriginalPartRequest(request: Omit<OriginalPartRequest, "id">) {
  const store = storeFor(request);
  const [bundle, colorBundle] = await Promise.all([
    store.load(request.bundleName),
    request.colorBundleName ? store.load(request.colorBundleName) : Promise.resolve(null),
  ]);
  await store.loadGameMeshes(bundle);
  const runtime = buildOriginalPart({
    entry: request.entry,
    partType: request.partType,
    bundle,
    colorBundle,
    resolveBundle: (cab) => store.byCab(cab),
    attachNode: request.attachNode,
  });
  const textures: Record<string, OriginalTexturePayload> = {};
  for (const slot of runtime.materialSlots ?? []) {
    for (const t of slot.rawMaterial.textureProperties) {
      if (!t.uri || textures[t.uri]) continue;
      const m = /^original:([^:]+):(-?\d+)$/.exec(t.uri)!;
      const owner = store.byCab(m[1]!);
      if (!owner) throw new Error(`texture bundle ${m[1]} is not loaded`);
      const payload = extractTexturePayload(owner, BigInt(m[2]!));
      textures[t.uri] = { ...payload, data: payload.data.slice() };
    }
  }
  return { runtime, textures, bytes: heldBytes([runtime, textures]) };
}

// How many of the requests at hand name a bundle: one of several workers opens it for them alone (`brief`).
const wanted = new Map<string, number>();
const partNames = ({ bundleName, colorBundleName }: Pick<OriginalPartRequest, "bundleName" | "colorBundleName">) => [bundleName, colorBundleName].filter(name => name !== null);

async function briefPart(request: Omit<OriginalPartRequest, "id">) {
  const store = storeFor(request), names = partNames(request);
  for (const name of names) wanted.set(name, (wanted.get(name) ?? 0) + 1);
  try {
    return await store.use(() => buildOriginalPartRequest(request));
  } finally {
    for (const name of names) {
      const left = wanted.get(name)! - 1;
      if (left) wanted.set(name, left);
      else {
        wanted.delete(name);
        store.release(name);
      }
    }
  }
}

export function runOriginalWorkerRequest(request: OriginalWorkerRequestBody) {
  switch (request.kind) {
    case "part": return request.brief ? briefPart(request) : storeFor(request).use(() => buildOriginalPartRequest(request));
    case "clips": return storeFor(request).use(() => loadOriginalClipsRequest(request));
    case "roleIndex": return loadOriginalRoleIndexRequest(request);
    case "motionName": return resolveOriginalMotionNameRequest(request);
  }
}

function transferables(value: unknown, out = new Set<ArrayBuffer>(), seen = new Set<object>()) {
  if (!value || typeof value !== "object") return out;
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && value.byteLength > 0) out.add(value.buffer);
    return out;
  }
  if (seen.has(value)) return out;
  seen.add(value);
  for (const v of Array.isArray(value) ? value : Object.values(value)) transferables(v, out, seen);
  return out;
}

declare const WorkerGlobalScope: { new (): unknown } | undefined;
if (typeof WorkerGlobalScope !== "undefined" && self instanceof (WorkerGlobalScope as unknown as typeof Object)) {
  self.onmessage = async (event: MessageEvent<OriginalWorkerRequest | OriginalHostResponse | { release: number }>) => {
    const data = event.data;
    if ("hostResponse" in data) {
      const waiter = hostWaiters.get(data.hostResponse);
      hostWaiters.delete(data.hostResponse);
      if (data.error !== undefined || !data.bytes) waiter?.reject(new Error(data.error ?? "no bytes"));
      else waiter?.resolve(new Uint8Array(data.bytes));
      return;
    }
    if ("release" in data) {
      releaseOriginalContent(data.release);
      return;
    }
    const { id, ...request } = data;
    try {
      const result = await runOriginalWorkerRequest(request);
      (self as unknown as Worker).postMessage({ id, ...result }, [...transferables(result)]);
    } catch (error) {
      (self as unknown as Worker).postMessage({ id, error: error instanceof Error ? `${error.message}\n${error.stack}` : String(error) });
    }
  };
}
