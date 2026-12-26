import assert from "node:assert/strict";
import test from "node:test";
import { encode } from "@msgpack/msgpack";

import { heldBytes, RecentCache } from "../src/unity/recentCache.ts";
import { OriginalBundleStore } from "../src/unity/originalBundleStore.ts";
import { OriginalPartProvider, originalPartProviderFor, releaseCostumeShopContent } from "../src/unity/originalPartProvider.ts";
import { OriginalTextureSource } from "../src/unity/originalTextures.ts";
import { createMirrorContent } from "../src/content/mirrorContent.ts";
import { CustomWardrobeController, keepPartPackages } from "../src/parts/customWardrobeController.ts";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test("a recent cache drops the least recently used past its limit, never a running or the newest one", async () => {
  const made = [];
  const cache = new RecentCache(10, (value) => value.size);
  const get = (key, size) => cache.get(key, async () => { made.push(key); return { size }; });
  await get("a", 4);
  await get("b", 4);
  await get("a", 4); // touched: "b" is now the oldest
  await get("c", 4);
  await tick();
  assert.deepEqual(["a", "b", "c"].map((key) => cache.has(key)), [true, false, true]);
  assert.deepEqual(made, ["a", "b", "c"]);

  let finish;
  const running = cache.get("slow", () => new Promise((resolve) => { finish = () => resolve({ size: 1 }); }));
  await get("huge", 100);
  await tick();
  assert.deepEqual(["a", "c", "slow", "huge"].map((key) => cache.has(key)), [false, false, true, true]);
  finish();
  await running;

  await assert.rejects(cache.get("bad", async () => { throw new Error("down"); }), /down/);
  await tick();
  assert.equal(cache.has("bad"), false);
});

test("held bytes count each buffer of a value once", () => {
  const shared = new Uint8Array(16);
  assert.equal(heldBytes({ a: shared, b: [shared.subarray(4), new Float32Array(2)], c: "text", d: new ArrayBuffer(3) }), 27);
});

test("bundles a request reads stay open until it is done, whatever loads beside it", async () => {
  const bundle = (name) => ({ name, cabName: `CAB-${name}`, size: 60, assetBundle: { m_Dependencies: [] } });
  const store = new OriginalBundleStore({
    catalog: async () => encode({ version: "1", bundles: { a: { bundleName: "a" }, b: { bundleName: "b" } } }),
    bundle: async () => new Uint8Array([...new TextEncoder().encode("UnityFS\0"), 0]),
  }, 100, bundle);
  await store.use(async () => {
    await store.load("a");
    await store.load("b");
    await tick();
    assert.equal(store.byCab("CAB-a")?.name, "a");
  });
  await tick();
  assert.equal(store.byCab("CAB-a"), null);
  assert.equal(store.byCab("CAB-b")?.name, "b");
});

// A page's Worker: each one records its messages and does what `behave` says with them.
async function withWorkers(behave, run) {
  const workers = [];
  const previous = globalThis.Worker;
  globalThis.Worker = class {
    messages = [];
    terminated = false;
    constructor() {
      workers.push(this);
      this.index = workers.length;
      queueMicrotask(() => behave.start?.(this));
    }
    postMessage(message) {
      this.messages.push(message);
      behave.message?.(this, message);
    }
    terminate() { this.terminated = true; }
    fail(message) { this.onerror({ message, preventDefault() {} }); }
    reply(message) { this.onmessage({ data: message }); }
  };
  try {
    return await run(workers);
  } finally {
    globalThis.Worker = previous;
  }
}

const content = (more = {}) => ({
  assetBundleInfo: encode({ version: "1", bundles: {} }),
  provideBundle: () => { throw new Error("no bundle"); },
  provideMasterData: () => ({ gameCharacters: [], gameCharacterUnits: [], gameCharacterUnit3dMotions: [], character3ds: [], costume3ds: [], costume3dModels: [] }),
  ...more,
});

test("a part worker that failed to load is replaced and asked again", async () => {
  await withWorkers({
    start: (worker) => { if (worker.index < 3) worker.fail(undefined); },
    message: (worker, message) => { if (worker.index === 3) queueMicrotask(() => worker.reply({ id: message.id, roleIndex: { ok: true } })); },
  }, async (workers) => {
    const provider = new OriginalPartProvider(content());
    assert.deepEqual(await provider.roleIndex(21, "piapro"), { ok: true });
    assert.deepEqual(workers.map((worker) => worker.terminated), [true, true, false]);
    assert.equal(workers[2].messages[0].kind, "roleIndex");
    provider.dispose();
  });
});

test("after the last retry the request fails, and the next one starts over with a fresh worker", async () => {
  let broken = true;
  await withWorkers({
    start: (worker) => { if (broken) worker.fail(undefined); },
    message: (worker, message) => { if (!broken) queueMicrotask(() => worker.reply({ id: message.id, roleIndex: { ok: true } })); },
  }, async (workers) => {
    const provider = new OriginalPartProvider(content());
    await assert.rejects(provider.roleIndex(21, "piapro"), /failed to load/);
    assert.equal(workers.length, 4);
    broken = false;
    assert.deepEqual(await provider.roleIndex(21, "piapro"), { ok: true });
    assert.equal(workers.length, 5);
    provider.dispose();
  });
});

test("a worker that crashed at work fails its requests at once and is not used again", async () => {
  await withWorkers({
    message: (worker, message) => queueMicrotask(() => {
      if (worker.index === 1) worker.fail("out of memory");
      else worker.reply({ id: message.id, roleIndex: { ok: true } });
    }),
  }, async (workers) => {
    const provider = new OriginalPartProvider(content());
    await assert.rejects(provider.roleIndex(21, "piapro"), /out of memory/);
    assert.equal(workers[0].terminated, true);
    assert.deepEqual(await provider.roleIndex(21, "piapro"), { ok: true });
    provider.dispose();
  });
});

const entry = (id) => ({ costume3dId: id, characterId: 1, unit: null, partType: "body", bundlePath: `body/${id}`, packagePath: `body/${id}` });

test("built parts are kept up to the content's bytes and built again past them", async () => {
  await withWorkers({
    message: (worker, message) => queueMicrotask(() => worker.reply({ id: message.id, runtime: { part: { costume3dId: message.entry.costume3dId } }, textures: {}, bytes: 40 })),
  }, async (workers) => {
    const provider = new OriginalPartProvider(content({ cache: { partBytes: 100, bundleBytes: 7 } }));
    const first = await provider.build(entry(1));
    assert.equal(await provider.build(entry(1)), first);
    await provider.build(entry(2));
    await provider.build(entry(3));
    await tick();
    assert.equal(workers[0].messages.length, 3);
    assert.equal(workers[0].messages[0].cacheBytes, 7);
    await provider.build(entry(3));
    assert.equal(workers[0].messages.length, 3);
    assert.notEqual(await provider.build(entry(1)), first);
    assert.equal(workers[0].messages.length, 4);
    // A part made from others counts what it holds and the textures it defines.
    const made = [];
    const derive = (key, bytes) => provider.derive(key, async () => { made.push(key); return { part: {}, textures: [{ bytes }] }; });
    await derive("x", 90);
    await derive("y", 90);
    await tick();
    await derive("x", 90);
    assert.deepEqual(made, ["x", "y", "x"]);
    provider.dispose();
  });
});

test("releasing a content ends its worker and what waits on it; using it again starts afresh", async () => {
  await withWorkers({}, async (workers) => {
    const given = content();
    const provider = originalPartProviderFor(given);
    const waiting = provider.roleIndex(21, "piapro");
    await tick();
    releaseCostumeShopContent(given);
    await assert.rejects(waiting, /released/);
    assert.equal(workers[0].terminated, true);
    await assert.rejects(provider.roleIndex(21, "piapro"), /released/);
    assert.equal(workers.length, 1);
    assert.notEqual(originalPartProviderFor(given), provider);
    releaseCostumeShopContent(given);
    releaseCostumeShopContent({}); // nothing to release
  });
});

test("the AssetBundleInfo may be asked for with a function, and a mirror read through the host's fetch", async () => {
  const previousWorker = globalThis.Worker;
  globalThis.Worker = undefined;
  try {
    let asked = 0;
    const info = { version: "9", bundles: { "body/1": { bundleName: "body/1" } } };
    const provider = new OriginalPartProvider(content({ assetBundleInfo: async ({ signal }) => { asked++; assert.equal(signal.aborted, false); return encode(info); } }));
    assert.deepEqual(await provider.clips(["motion/none"]), { "motion/none": null });
    assert.equal(asked, 1);
    provider.dispose();
  } finally {
    globalThis.Worker = previousWorker;
  }

  const read = [];
  const mirror = await createMirrorContent("https://assets.example/jp", {
    masterLayout: "characters",
    fetch: async (url) => {
      read.push(url);
      return url.endsWith("current.json") ? Response.json({ catalog: "catalogs/1.msgpack" }) : Response.json({ costume3ds: [] });
    },
  });
  await mirror.provideMasterData(3);
  assert.deepEqual(read, ["https://assets.example/jp/current.json", "https://assets.example/jp/master/characters/3.json"]);
});

test("a defined texture is made on its first load, and made again after a failure", async () => {
  const source = new OriginalTextureSource({ nativeAstc: true });
  let attempts = 0;
  const kept = source.define("original:recolor/1", 8, async () => {
    attempts++;
    if (attempts === 1) throw new Error("decoder");
    return { attempts };
  });
  assert.equal(attempts, 0);
  assert.equal(source.define("original:recolor/1", 8, async () => { throw new Error("not asked"); }), kept);
  await assert.rejects(source.loadAsync("original:recolor/1"), /decoder/);
  assert.deepEqual(await source.loadAsync("original:recolor/1"), { attempts: 2 });
  await source.loadAsync("original:recolor/1");
  assert.equal(attempts, 2);
  assert.throws(() => source.loadAsync("original:none:1"), /was not delivered/);
});

test("parts sharing a texture keep one payload", () => {
  const source = new OriginalTextureSource({ nativeAstc: true });
  const payload = () => ({ name: "tex", width: 4, height: 4, format: 48, data: new Uint8Array(16) });
  const first = source.register({ "original:cab:1": payload() });
  const second = source.register({ "original:cab:1": payload(), "original:cab:2": payload() });
  assert.equal(second["original:cab:1"], first["original:cab:1"]);
  assert.equal(source.payload("original:cab:1"), first["original:cab:1"]);
  assert.equal(source.payload("original:cab:3"), null);
});

test("a part set keeps only the packages named", () => {
  const partSet = { packages: new Map([["a", {}], ["b", {}], ["c", {}]]) };
  keepPartPackages(partSet, ["b", "missing"]);
  assert.deepEqual([...partSet.packages.keys()], ["b"]);
  assert.equal(typeof CustomWardrobeController, "function");
});
