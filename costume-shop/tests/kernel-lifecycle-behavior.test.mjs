import assert from "node:assert/strict";
import test from "node:test";
import { createHaruki3DKernelRuntime } from "../src/costume_shop/CostumeShopKernel.ts";

test("destroy waits for an in-flight load and never renders its late result", async () => {
  let finishLoad;
  const loadGate = new Promise((resolve) => {
    finishLoad = resolve;
  });
  const calls = [];
  const engine = fakeEngine(calls, () => loadGate);
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  const loading = kernel.load(recipe());
  kernel.destroy();

  assert.deepEqual(calls, [["load", "content"]]);
  finishLoad();
  await loading;
  await Promise.resolve();

  assert.deepEqual(calls, [
    ["load", "content"],
    ["destroy"],
  ]);
});

test("a completed load prepares and renders exactly one initial frame", async () => {
  const calls = [];
  const engine = fakeEngine(calls, async () => {});
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  await kernel.load(recipe());

  assert.deepEqual(calls, [
    ["load", "content"],
    ["step", 0, false, 0],
    ["render"],
  ]);
  kernel.destroy();
  await Promise.resolve();
});

test("CostumeShop compatibility yaw rotates the view, never the character", () => {
  const calls = [];
  const engine = fakeEngine(calls, async () => {});
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  kernel.setCharacterYawDegrees(90);

  assert.deepEqual(calls, [["view-yaw", 90], ["render"]]);
});

test("prepare loads a recipe without rendering and the matching load reuses it", async () => {
  const calls = [];
  const engine = fakeEngine(calls, async () => {});
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  await kernel.prepare(recipe());
  assert.deepEqual(calls, [["load", "content"]]);

  await kernel.load(recipe());
  assert.deepEqual(calls, [
    ["load", "content"],
    ["step", 0, false, 0],
    ["render"],
  ]);
  kernel.destroy();
  await Promise.resolve();
});

test("concurrent prepares for the same recipe share one engine load", async () => {
  let finishLoad;
  const loadGate = new Promise(resolve => {
    finishLoad = resolve;
  });
  const calls = [];
  const engine = fakeEngine(calls, () => loadGate);
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  const first = kernel.prepare(recipe());
  const second = kernel.prepare(recipe());
  assert.equal(first, second);
  assert.deepEqual(calls, [["load", "content"]]);

  finishLoad();
  await first;
  kernel.destroy();
  await Promise.resolve();
});

test("a failed prepare can be retried", async () => {
  let attempts = 0;
  const calls = [];
  const engine = fakeEngine(calls, async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("network failed");
  });
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  await assert.rejects(kernel.prepare(recipe()), /network failed/);
  await kernel.prepare(recipe());
  assert.equal(attempts, 2);
  kernel.destroy();
  await Promise.resolve();
});

test("destroy exposes one promise that settles after engine resources are released", async () => {
  let finishLoad;
  const loadGate = new Promise(resolve => {
    finishLoad = resolve;
  });
  const calls = [];
  const engine = fakeEngine(calls, () => loadGate);
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  void kernel.prepare(recipe());
  const first = kernel.destroy();
  const second = kernel.destroy();
  assert.equal(first, second);
  assert.equal(typeof first?.then, "function");
  assert.deepEqual(calls, [["load", "content"]]);

  finishLoad();
  await first;
  assert.deepEqual(calls, [["load", "content"], ["destroy"]]);
});

test("setPartDisplay forwards to the engine and renders one frame only while paused", () => {
  const calls = [];
  const engine = {
    ...fakeEngine(calls, async () => {}),
    setPartDisplay(display) {
      calls.push(["part-display", display]);
    },
  };
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  kernel.setPartDisplay("head_optional");
  kernel.play();
  kernel.setPartDisplay("all");
  kernel.pause();
  kernel.setPartDisplay("head_optional");

  assert.deepEqual(calls, [
    ["part-display", "head_optional"],
    ["render"],
    ["part-display", "all"],
    ["part-display", "head_optional"],
    ["render"],
  ]);
  assert.throws(() => kernel.setPartDisplay("accessory"), /part display must be one of/);
  kernel.destroy();
  assert.throws(() => kernel.setPartDisplay("all"), /destroyed/);
  assert.equal(calls.length, 5);
});

test("view zoom and height go to the engine and render one frame only while paused", () => {
  const calls = [];
  const engine = {
    ...fakeEngine(calls, async () => {}),
    setViewZoom(zoom) { calls.push(["zoom", zoom]); return { zoom, heightOffset: 0 }; },
    setViewHeightOffset(metres) { calls.push(["height", metres]); return { zoom: 2, heightOffset: Math.min(metres, 0.2) }; },
  };
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  assert.deepEqual(kernel.setViewZoom(2), { zoom: 2, heightOffset: 0 });
  kernel.play();
  // The framing the engine applied (its height offset clamped to the view's range).
  assert.deepEqual(kernel.setViewHeightOffset(0.3), { zoom: 2, heightOffset: 0.2 });
  kernel.pause();

  assert.deepEqual(calls, [["zoom", 2], ["render"], ["height", 0.3]]);
  kernel.destroy();
  assert.throws(() => kernel.setViewZoom(1), /destroyed/);
});

test("captureImage hands the engine's off-screen image on and needs an engine that can capture", async () => {
  const calls = [];
  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
  const engine = { ...fakeEngine(calls, async () => {}), captureImage: async (options) => { calls.push(["capture", options?.height]); return png; } };
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);
  assert.equal(await kernel.captureImage({ height: 3000 }), png);
  assert.deepEqual(calls, [["capture", 3000]]);
  const plain = createHaruki3DKernelRuntime(fakeEngine([], async () => {}), CONTENT);
  await assert.rejects(plain.captureImage(), /cannot capture/);
  await kernel.destroy();
  await assert.rejects(kernel.captureImage(), /destroyed/);
});

test("setPartDisplay rejects an engine without part display support", () => {
  const kernel = createHaruki3DKernelRuntime(fakeEngine([], async () => {}), CONTENT);
  assert.throws(() => kernel.setPartDisplay("head_optional"), /cannot change the part display/);
});

test("a different motionType is a different recipe to prepare", async () => {
  const calls = [];
  const engine = fakeEngine(calls, async () => {});
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);

  await kernel.prepare(recipe());
  await kernel.prepare({ ...recipe(), motionType: "costume" });
  await kernel.prepare({ ...recipe(), motionType: "result" });

  assert.deepEqual(calls, [["load", "content"], ["load", "content"]]);
});

test("a head accessory recipe is prepared separately from a character recipe of the same role", async () => {
  const calls = [];
  const engine = fakeEngine(calls, async () => {});
  installAnimationFrameStubs();
  const kernel = createHaruki3DKernelRuntime(engine, CONTENT);
  const accessory = { kind: "head_optional", roleId: "5:light_sound", headOptionalCostume3dId: 3 };

  await kernel.prepare(recipe());
  await kernel.prepare(accessory);
  await kernel.prepare(accessory);

  assert.deepEqual(calls, [["load", "content"], ["load", "content"]]);
});

// The host content the kernel passes with every recipe.
const CONTENT = { assetBundleInfo: "catalog", provideBundle: () => "bundle", provideMasterData: () => ({}) };

function fakeEngine(calls, load) {
  return {
    loadRenderRecipe(request) {
      calls.push(["load", request.content === CONTENT ? "content" : "other content"]);
      return load();
    },
    stepRuntimeFrame(delta, options) {
      calls.push(["step", delta, options.advanceAnimation, options.elapsedTime]);
    },
    renderFrame() {
      calls.push(["render"]);
    },
    setViewportSize(width, height) {
      calls.push(["resize", width, height]);
    },
    setCharacterYawDegrees(degrees) {
      calls.push(["character-yaw", degrees]);
    },
    setViewYawDegrees(degrees) {
      calls.push(["view-yaw", degrees]);
    },
    destroy() {
      calls.push(["destroy"]);
    },
  };
}

function installAnimationFrameStubs() {
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
}

function recipe() {
  return {
    roleId: "5:light_sound",
    bodyCostume3dId: 1,
    headCostume3dId: 2,
    hairCostume3dId: 3,
    headOptionalCostume3dId: null,
  };
}
