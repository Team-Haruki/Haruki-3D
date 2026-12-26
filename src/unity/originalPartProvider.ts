// Main-thread side of original part building for one host content (src/unity/originalContent.ts): requests go to
// the part worker (decode, build off the main thread), which asks back here for the AssetBundleInfo and each bundle,
// supplied by the host; texture payloads are registered with the page's original texture source. Master rows come from
// the host per character and are cut down to what the request reads before they are posted. Without Worker support the
// requests run in place.

import { loadingCores } from "./cores";
import type { PartRegistryEntry,PartRuntimePackage } from "../parts/runtimePartComposer";
import type { OriginalBundleHost } from "./originalBundleStore";
import type { OriginalHostRequest,OriginalWorkerRequest,OriginalWorkerRequestBody } from "./originalPartWorker";
import { characterMaster,commonMaster,type CostumeMaster,type RoleIndex } from "./costumeIndex";
import type { Model3dMotionType } from "./model3dMotion";
import type { UnityClipData } from "./unityAnimationClip";
import type { OriginalPartType } from "./partBuilder";
import { originalTextureSource } from "./originalTextures";
import type { OriginalTexturePayload } from "./texturePixels";
import { heldBytes,RecentCache } from "./recentCache";
import { readOriginalBytes,type HarukiCostumeMasterData,type HarukiCostumeShopContent,type HarukiCostumeSource } from "./originalContent";

type Reply = {
  id: number;
  runtime?: PartRuntimePackage;
  textures?: Record<string, OriginalTexturePayload>;
  bytes?: number;
  clips?: Record<string, UnityClipData[] | null>;
  bundleName?: string;
  roleIndex?: RoleIndex;
  error?: string;
};

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type WorkerRequest = DistributiveOmit<OriginalWorkerRequest, "id" | "contentId">;

let nextContentId = 1;

// What a content keeps at most (HarukiCostumeShopContent.cache sets the parts' bytes): everything can be read again.
const PART_BYTES = 128 * 1024 * 1024;
const MOTION_BUNDLES = 8;
const ROLE_INDEXES = 8;
const MASTER_CHARACTERS = 4;
// Milliseconds without work after which one of several workers ends.
const REST = 400;

export class OriginalPartProvider {
  // Names this content in the worker (and in a composed character's identity).
  readonly id = nextContentId++;
  // Workers by lane. The first one answers everything but parts, which go by character.
  private readonly workers = new Map<number, Worker>();
  private readonly lanes = new Map<number, number>();
  private readonly resting = new Map<number, ReturnType<typeof setTimeout>>();
  // With several workers: copies of what they have asked for, until all requests are answered.
  private readonly handed = new Map<string, Promise<Uint8Array>>();
  private nextId = 1;
  private readonly abort = new AbortController();
  private readonly pending = new Map<number, { message: object; lane: number; resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  // Worker script load failures in a row (a module import dropped on a flaky link); retried a few times before giving up.
  private workerLoadFailures = 0;
  // The recent parts by the bytes they hold, textures included; a model's own parts stay with it when they drop out.
  private readonly parts: RecentCache<PartRuntimePackage>;
  private readonly partBytes = new WeakMap<PartRuntimePackage, number>();
  private readonly clipBundles = new RecentCache<UnityClipData[] | null>(MOTION_BUNDLES);
  private readonly roleIndexes = new RecentCache<RoleIndex>(ROLE_INDEXES);
  private readonly masters = new RecentCache<HarukiCostumeMasterData>(MASTER_CHARACTERS);
  private inPlace: Promise<typeof import("./originalPartWorker")> | null = null;

  constructor(readonly content: HarukiCostumeShopContent) {
    this.parts = new RecentCache(content.cache?.partBytes ?? PART_BYTES, (part) => this.partBytes.get(part) ?? 0);
    if (content.onBundleIndex) this.host.onBundleIndex = (index) => content.onBundleIndex?.(index);
  }

  // The host side of the worker's store.
  private readonly host: OriginalBundleHost = {
    catalog: async () => {
      const signal = this.abort.signal;
      const info = this.content.assetBundleInfo;
      return new Uint8Array(await readOriginalBytes(typeof info === "function" ? await info({ signal }) : info, signal));
    },
    bundle: async (element, version) => {
      const signal = this.abort.signal;
      const source = await this.content.provideBundle(element, { version, signal });
      return new Uint8Array(await readOriginalBytes(source, signal));
    },
    gameMeshes: async () => new TextEncoder().encode(JSON.stringify((await import("./gameMeshes.json")).default)),
  };

  // Starts the worker before there is something to build.
  warm() {
    if (typeof Worker !== "undefined") for (let lane = 0; lane < this.laneCount; lane++) this.workerOf(lane);
  }

  private get laneCount() {
    return Math.max(1, Math.min(this.content.partWorkers ?? 1, loadingCores() >> 1));
  }

  private laneOf(character: number) {
    let lane = this.lanes.get(character);
    if (lane === undefined) this.lanes.set(character, lane = this.lanes.size % this.laneCount);
    return lane;
  }

  private workerOf(lane: number) {
    let worker = this.workers.get(lane);
    if (!worker) this.workers.set(lane, worker = this.createWorker(lane));
    return worker;
  }

  // Several workers are for a cast that loads at once. Each holds what it has opened, so it ends when it has been without
  // work for a moment; the next request starts another.
  private rest(lane: number) {
    clearTimeout(this.resting.get(lane));
    this.resting.delete(lane);
    const idle = () => ![...this.pending.values()].some(waiter => waiter.lane === lane);
    if (this.laneCount < 2 || !idle()) return;
    this.resting.set(lane, setTimeout(() => {
      this.resting.delete(lane);
      if (!idle()) return;
      this.workers.get(lane)?.terminate();
      this.workers.delete(lane);
    }, REST));
  }

  build(entry: PartRegistryEntry): Promise<PartRuntimePackage> {
    const bundleName = entry.bundlePath;
    if (!bundleName) return Promise.reject(new Error(`registry entry ${entry.costume3dId} has no bundle`));
    const partType = entry.partType as OriginalPartType;
    const key = `${partType}|${bundleName}|${entry.prefabName ?? ""}|${entry.colorVariationBundlePath ?? ""}|${entry.costume3dId}|${entry.unit ?? ""}|${entry.characterId}`;
    return this.parts.get(key, async () => {
      const reply = await this.post({
        kind: "part",
        entry,
        partType,
        bundleName,
        colorBundleName: entry.colorVariationBundlePath ?? null,
        attachNode: (entry as { attachNode?: string | null }).attachNode ?? null,
        brief: this.laneCount > 1,
      }, this.laneOf(entry.characterId ?? 0));
      if (reply.error) throw new Error(`original part ${bundleName}: ${reply.error}`);
      const textures = originalTextureSource().register(reply.textures ?? {});
      const part: PartRuntimePackage = { ...reply.runtime!, textures: Object.values(textures) };
      this.partBytes.set(part, reply.bytes ?? 0);
      return part;
    });
  }

  // A part made from other parts (borrowedHair.ts), kept like the built ones. Its defined textures count as made.
  derive(key: string, create: () => Promise<PartRuntimePackage>): Promise<PartRuntimePackage> {
    return this.parts.get(`derived|${key}`, async () => {
      const part = await create();
      const defined = (part.textures ?? []).reduce<number>((sum, texture) => sum + ((texture as { bytes?: number } | null)?.bytes ?? 0), 0);
      this.partBytes.set(part, heldBytes(part) + defined);
      return part;
    });
  }

  // AnimationClips of motion bundles (null for a bundle the AssetBundleInfo does not have).
  clips(bundleNames: readonly string[]): Promise<Record<string, UnityClipData[] | null>> {
    const missing = bundleNames.filter((name) => !this.clipBundles.has(name));
    if (missing.length) {
      const reply = this.post({ kind: "clips", bundleNames: missing }).then((r) => {
        if (r.error) throw new Error(`original motion ${missing.join(", ")}: ${r.error}`);
        return r.clips!;
      });
      for (const name of missing) void this.clipBundles.get(name, () => reply.then((clips) => clips[name] ?? null));
    }
    return Promise.all(bundleNames.map(async (name) => [name, await this.clipBundles.get(name, async () => null)] as const))
      .then((entries) => Object.fromEntries(entries));
  }

  // The master rows the host gives for a character (the recent ones kept).
  private master(characterId: number): Promise<HarukiCostumeMasterData> {
    return this.masters.get(String(characterId), async () => this.content.provideMasterData(characterId));
  }

  // The host's costume3dSources rows of a character's master data (none when it gives none).
  async costumeSources(characterId: number): Promise<HarukiCostumeSource[]> {
    const master = await this.master(characterId);
    return Array.isArray(master.costume3dSources) ? master.costume3dSources : [];
  }

  // A character's own unit (gameCharacters.unit): the role of its default parts.
  async characterUnit(characterId: number): Promise<string | null> {
    const master = (await this.master(characterId)) as CostumeMaster;
    return (master.gameCharacters as { id: number; unit?: string | null }[] | undefined)
      ?.find((c) => c.id === characterId)?.unit ?? null;
  }

  // The role's part registry, role entry and head / hair rules, built by the worker from its character's master rows
  // and the AssetBundleInfo (src/unity/costumeIndex.ts).
  roleIndex(characterId: number, unit: string | null): Promise<RoleIndex> {
    const key = `${characterId}:${unit ?? ""}`;
    return this.roleIndexes.get(key, async () => {
      const master = (await this.master(characterId)) as CostumeMaster;
      const reply = await this.post({
        kind: "roleIndex",
        characterId,
        unit,
        common: commonMaster(master),
        character: characterMaster(master, characterId),
      });
      if (reply.error) throw new Error(`role ${key}: ${reply.error}`);
      return reply.roleIndex!;
    });
  }

  // AssetBundleNames.GetModel3DMotionBundleName of a MasterGameCharacterUnit, resolved by the worker on the master rows
  // and the AssetBundleInfo (src/unity/model3dMotion.ts). Not cached: the Costume choice is random per call.
  async model3DMotionBundleName(gameCharacterId: number, unit: string | null, motionType: Model3dMotionType) {
    const common = commonMaster((await this.master(gameCharacterId)) as CostumeMaster);
    const reply = await this.post({ kind: "motionName", gameCharacterId, unit, motionType, common });
    if (reply.error) throw new Error(`motion of ${gameCharacterId}:${unit ?? "default"} (${motionType}): ${reply.error}`);
    return reply.bundleName!;
  }

  private async post(request: WorkerRequest, lane = 0): Promise<Reply> {
    if (this.abort.signal.aborted) throw new Error("the content was released");
    const message = { ...request, contentId: this.id, cacheBytes: this.content.cache?.bundleBytes, indexed: this.content.onBundleIndex !== undefined } as OriginalWorkerRequestBody;
    if (typeof Worker === "undefined") {
      this.inPlace ??= import("./originalPartWorker").then((worker) => {
        worker.registerOriginalHost(this.id, this.host);
        return worker;
      });
      try {
        return { id: 0, ...(await (await this.inPlace).runOriginalWorkerRequest(message)) };
      } catch (error) {
        return { id: 0, error: error instanceof Error ? error.message : String(error) };
      }
    }
    const worker = this.workerOf(lane), id = this.nextId++;
    return new Promise<Reply>((resolve, reject) => {
      this.pending.set(id, { message, lane, resolve, reject });
      worker.postMessage({ id, ...message });
    });
  }

  // A bundle that only this worker's requests name, unlike what the bundles of all characters depend on.
  private ownOf(lane: number, name: string) {
    let own = false;
    for (const waiter of this.pending.values()) {
      const { bundleName, colorBundleName } = waiter.message as { bundleName?: string; colorBundleName?: string | null };
      if (bundleName !== name && colorBundleName !== name) continue;
      if (waiter.lane !== lane) return false;
      own = true;
    }
    return own && !this.handed.has(name);
  }

  // Another worker may ask for the same one, and a buffer that is sent is gone.
  private async bundleFor({ element, version = "" }: OriginalHostRequest, lane: number) {
    if (this.laneCount < 2 || this.ownOf(lane, element!.bundleName)) return await this.host.bundle(element!, version);
    let bytes = this.handed.get(element!.bundleName);
    if (!bytes) {
      this.handed.set(element!.bundleName, bytes = this.host.bundle(element!, version));
      bytes.catch(() => this.handed.delete(element!.bundleName));
    }
    return (await bytes).slice();
  }

  // A worker question: the AssetBundleInfo or one bundle, from the host, or the built-in meshes.
  private async answer(worker: Worker, request: OriginalHostRequest, lane: number) {
    try {
      const bytes = request.what === "catalog"
        ? await this.host.catalog()
        : request.what === "gameMeshes" ? await this.host.gameMeshes() : await this.bundleFor(request, lane);
      const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer as ArrayBuffer
        : bytes.slice().buffer;
      worker.postMessage({ hostResponse: request.hostRequest, bytes: buffer }, [buffer]);
    } catch (error) {
      worker.postMessage({ hostResponse: request.hostRequest, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private createWorker(lane: number) {
    const worker = new Worker(new URL("./originalPartWorker.ts", import.meta.url), { type: "module" });
    let replied = false;
    worker.onmessage = (event: MessageEvent<Reply | OriginalHostRequest | { index: import("./unityDrawSort").BundleIndex }>) => {
      replied = true;
      this.workerLoadFailures = 0;
      const data = event.data;
      if ("index" in data) { this.content.onBundleIndex?.(data.index); return; }
      if ("hostRequest" in data) {
        void this.answer(worker, data, lane);
        return;
      }
      const waiter = this.pending.get(data.id);
      if (!waiter) return;
      this.pending.delete(data.id);
      if (!this.pending.size) this.handed.clear();
      this.rest(lane);
      waiter.resolve(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      if (this.workers.get(lane) === worker) this.workers.delete(lane);
      // A load failure (the script or one of its imports did not arrive) carries no message; the worker never ran.
      // Start a fresh worker and send the waiting requests again.
      const loadFailure = !replied && !event.message;
      if (loadFailure && this.workerLoadFailures < 3 && !this.abort.signal.aborted) {
        const attempt = ++this.workerLoadFailures;
        console.warn(`original part worker failed to load, retry ${attempt}/3`);
        setTimeout(() => {
          if (this.abort.signal.aborted || this.pending.size === 0) return;
          for (const [id, waiter] of this.pending) if (waiter.lane === lane) this.workerOf(lane).postMessage({ id, ...waiter.message });
        }, 500 * attempt);
        return;
      }
      // The next request starts over with its own retries.
      this.workerLoadFailures = 0;
      const reason = event.message || "worker script failed to load (network dropped a module request)";
      this.rejectPending(`original part worker: ${reason}`, lane);
    };
    return worker;
  }

  private rejectPending(message: string, lane?: number) {
    for (const [id, waiter] of this.pending) if (lane === undefined || waiter.lane === lane) {
      this.pending.delete(id);
      waiter.reject(new Error(message));
    }
    if (!this.pending.size) this.handed.clear();
  }

  dispose() {
    this.abort.abort();
    for (const timer of this.resting.values()) clearTimeout(timer);
    this.resting.clear();
    for (const worker of this.workers.values()) worker.terminate();
    this.workers.clear();
    this.rejectPending("the content was released");
    void this.inPlace?.then((worker) => worker.releaseOriginalContent(this.id));
    this.inPlace = null;
    this.parts.clear();
    this.clipBundles.clear();
    this.roleIndexes.clear();
    this.masters.clear();
  }
}

// One provider (one worker, one AssetBundleInfo) per content object, shared by every kernel and listRoleParts call
// that reads it.
const providers = new WeakMap<HarukiCostumeShopContent, OriginalPartProvider>();

export function originalPartProviderFor(content: HarukiCostumeShopContent) {
  let provider = providers.get(content);
  if (!provider) {
    provider = new OriginalPartProvider(content);
    providers.set(content, provider);
  }
  return provider;
}

// Ends a content nobody reads any more: its worker, the AssetBundleInfo, opened bundles and kept parts go. Destroy the
// kernels on it first. A later use of the same content object starts afresh.
export function releaseCostumeShopContent(content: HarukiCostumeShopContent) {
  providers.get(content)?.dispose();
  providers.delete(content);
}
