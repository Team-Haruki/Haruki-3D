import assert from "node:assert/strict";
import test from "node:test";

import { freeBuffer, freeBytes } from "../src/unity/freeBytes.ts";
import { loadingCores } from "../src/unity/cores.ts";
import { OriginalBundle } from "../src/unity/unityBundle.ts";
import { OriginalBundleStore } from "../src/unity/originalBundleStore.ts";
import { encode } from "@msgpack/msgpack";

test("bytes are freed only by the array that has them to itself", () => {
  const own = new Uint8Array(8), part = new Uint8Array(8).subarray(2, 4);
  freeBytes(own);
  freeBytes(part);
  assert.equal(own.length, 0);
  assert.equal(part.length, 2);
  freeBuffer(part.buffer);
  assert.equal(part.length, 0);
});

test("a compacted bundle keeps what nobody has asked for, and says so of the rest", () => {
  const bundle = new OriginalBundle("b", new Map()), bytes = Uint8Array.from({ length: 100 }, (_, i) => i);
  bundle.streams.set("s", bytes);
  assert.deepEqual([...bundle.stream("archive:/x/s", 10, 3)], [10, 11, 12]);
  bundle.stream("archive:/x/s", 11, 9);
  bundle.compact();
  bytes.fill(0);
  assert.deepEqual([...bundle.stream("archive:/x/s", 0, 2)], [0, 1]);
  assert.deepEqual([...bundle.stream("archive:/x/s", 20, 3)], [20, 21, 22]);
  assert.throws(() => bundle.stream("archive:/x/s", 10, 3), /let go/);
  assert.throws(() => bundle.stream("archive:/x/s", 9, 2), /let go/);
});

test("a released bundle is asked for again; one that another depends on stays", async () => {
  const asked = [], needs = { a: ["common"], common: [] };
  const store = new OriginalBundleStore({
    catalog: async () => encode({ version: "1", bundles: { a: { bundleName: "a" }, common: { bundleName: "common" } } }),
    bundle: async ({ bundleName }) => { asked.push(bundleName); return new Uint8Array([...new TextEncoder().encode("UnityFS\0"), 0]); },
  }, 1000, name => ({ name, cabName: `CAB-${name}`, size: 1, assetBundle: { m_Dependencies: needs[name], m_PreloadTable: [], m_Container: [] }, compact: () => [] }));
  await store.load("a");
  store.release("common");
  assert.equal(store.byCab("CAB-common")?.name, "common");
  store.release("a");
  await new Promise(resolve => setTimeout(resolve));
  assert.equal(store.byCab("CAB-a"), null);
  await store.load("a");
  assert.deepEqual(asked, ["a", "common", "a"]);
});

test("a phone loads with at most four threads", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const as = value => { Object.defineProperty(globalThis, "navigator", { value, configurable: true }); return loadingCores(); };
  try {
    assert.equal(as({ hardwareConcurrency: 8, userAgent: "Mozilla/5.0 (Linux; Android 15; 24069RA21C)", maxTouchPoints: 5 }), 4);
    assert.equal(as({ hardwareConcurrency: 8, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 }), 4);
    assert.equal(as({ hardwareConcurrency: 16, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 }), 16);
  } finally { Object.defineProperty(globalThis, "navigator", before); }
});
