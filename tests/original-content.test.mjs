import assert from "node:assert/strict";
import test from "node:test";
import { encode } from "@msgpack/msgpack";

import { decodeOriginalBundleBytes, readOriginalCatalog } from "../src/unity/originalBundleStore.ts";
import { registerOriginalHost, runOriginalWorkerRequest, releaseOriginalContent } from "../src/unity/originalPartWorker.ts";
import { characterMaster, commonMaster } from "../src/unity/costumeIndex.ts";
import { createMirrorContent } from "../src/content/mirrorContent.ts";

const UNITYFS = [...new TextEncoder().encode("UnityFS\0")];
const unityFs = () => new Uint8Array([...UNITYFS, ...Array.from({ length: 200 }, (_, i) => i & 0xff)]);

test("a supplied bundle is read as decrypted UnityFS or as the game's encrypted CDN bytes", () => {
  const plain = unityFs();
  assert.equal(decodeOriginalBundleBytes(plain, "a"), plain);

  // Header 0x10: the first 128 bytes of the UnityFS file are inverted in five of every eight positions.
  const inverted = unityFs().map((b, i) => (i < 128 && (i & 7) < 5 ? b ^ 0xff : b));
  assert.deepEqual(decodeOriginalBundleBytes(new Uint8Array([0x10, 0, 0, 0, ...inverted]), "b"), unityFs());
  // Header 0x20: only the header.
  assert.deepEqual(decodeOriginalBundleBytes(new Uint8Array([0x20, 0, 0, 0, ...unityFs()]), "c"), unityFs());

  assert.throws(() => decodeOriginalBundleBytes(new Uint8Array([1, 2, 3, 4, 5]), "d"), /neither UnityFS nor an encrypted/);
  assert.throws(() => decodeOriginalBundleBytes(new Uint8Array([0x20, 0, 0, 0, 1, 2, 3]), "e"), /does not decrypt to UnityFS/);
});

const row = (bundleName) => ({ bundleName, hash: `h-${bundleName}`, crc: 0, fileSize: 1, dependencies: [], category: "OnDemand" });

test("the AssetBundleInfo is read from MessagePack (JP / EN) or JSON (ROW)", () => {
  const info = { version: "7.1.0.60", os: "android", bundles: { "shader/live": row("shader/live") } };
  for (const bytes of [encode(info), new TextEncoder().encode(` ${JSON.stringify(info)}`)]) {
    const catalog = readOriginalCatalog(bytes);
    assert.equal(catalog.version, "7.1.0.60");
    assert.deepEqual([...catalog.bundles.keys()], ["shader/live"]);
    assert.equal(catalog.bundles.get("shader/live").hash, "h-shader/live");
  }
  assert.throws(() => readOriginalCatalog(encode({ version: "x" })), /no bundles/);
});

// Miku (21) with one piapro role, her costume_setting motion and the preview figure.
const master = {
  version: "7.1.0.60",
  gameCharacters: [{ id: 21, figure: "ladies", breastSize: "s", height: 158 }],
  gameCharacterUnits: [{ id: 21, gameCharacterId: 21, unit: "piapro", skinColorCode: "#ffeeee", skinShadowColorCode1: "#eedddd", skinShadowColorCode2: "#ddcccc" }],
  gameCharacterUnit3dMotions: [{ id: 21, gameCharacterUnitId: 21, motionType: "costume_setting", assetbundleName: "21_00" }],
  character3ds: [{ id: 21, characterType: "game_character", characterId: 21, unit: "piapro", name: "21", bodyCostume3dId: 1, headCostume3dId: 2, hairCostume3dId: 3 }],
  costume3ds: [
    { id: 1, costume3dGroupId: 1, name: "body", partType: "body", colorId: 1, colorName: "n", characterId: 21, assetbundleName: "0001" },
    { id: 2, costume3dGroupId: 2, name: "head", partType: "head", colorId: 1, colorName: "n", characterId: 21, assetbundleName: "21/0001" },
    { id: 3, costume3dGroupId: 3, name: "hair", partType: "hair", colorId: 1, colorName: "n", characterId: 21, assetbundleName: "21/0001" },
  ],
  costume3dModels: [
    { id: 1, costume3dId: 1, unit: "piapro", assetbundleName: "21/0001" },
    { id: 2, costume3dId: 2, unit: "piapro", assetbundleName: "21/0001", headCostume3dAssetbundleType: "head_and_hair" },
    { id: 3, costume3dId: 3, unit: "piapro", assetbundleName: "21/0001" },
  ],
  costume3dModelNotAvailablePatterns: [],
  costume3dModelDefaultHairs: [],
};

test("the worker answers a role and a motion from the host's AssetBundleInfo and master rows", async () => {
  const names = [
    "live_pv/model/characterv2/body/21/0001/ladies_s",
    "live_pv/model/characterv2/face/21/0001",
    "character/motion/costume_setting/21_00",
    "character/motion/costume_setting/ladies",
  ];
  const asked = [];
  registerOriginalHost(901, {
    catalog: async () => {
      asked.push("catalog");
      return encode({ version: "7.1.0.60", bundles: Object.fromEntries(names.map((name) => [name, row(name)])) });
    },
    bundle: async () => { throw new Error("no bundle is read for an index"); },
  });
  try {
    const { roleIndex } = await runOriginalWorkerRequest({
      kind: "roleIndex", contentId: 901, characterId: 21, unit: "piapro",
      common: commonMaster(master), character: characterMaster(master, 21),
    });
    assert.equal(roleIndex.role.roleId, 21);
    assert.equal(roleIndex.masterVersion, "7.1.0.60");
    assert.deepEqual(roleIndex.registry.map((e) => [e.partType, e.status, e.bundlePath]), [
      ["body", "ready", "live_pv/model/characterv2/body/21/0001/ladies_s"],
      ["head", "ready", "live_pv/model/characterv2/face/21/0001"],
      ["hair", "ready", "live_pv/model/characterv2/face/21/0001"],
    ]);
    const motion = (motionType) => runOriginalWorkerRequest({
      kind: "motionName", contentId: 901, gameCharacterId: 21, unit: "piapro", motionType, common: commonMaster(master),
    }).then((reply) => reply.bundleName);
    assert.equal(await motion("costume"), "character/motion/costume_setting/21_00");
    assert.equal(await motion("preview"), "character/motion/costume_setting/ladies");
    assert.equal(await motion("result"), "model3d/motion/result/01");
    assert.deepEqual(asked, ["catalog"]);
  } finally {
    releaseOriginalContent(901);
  }
});

test("a mirror tree content names the synced catalog, hash-keyed bundle URLs and reads the master tables once", async () => {
  const fetched = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    fetched.push(path);
    if (path.endsWith("/current.json")) return Response.json({ catalog: "catalogs/7.1.0.60.msgpack", dataVersion: "7.1.0.60" });
    const table = /\/master\/(\w+)\.json$/.exec(path)?.[1];
    if (table) return Response.json(master[table]);
    return new Response("missing", { status: 404 });
  };
  try {
    const content = await createMirrorContent("http://assets.example/raw-bundles/jp/android");
    assert.equal(content.assetBundleInfo, "http://assets.example/raw-bundles/jp/android/catalogs/7.1.0.60.msgpack");
    assert.equal(
      content.provideBundle(row("live_pv/model/characterv2/face/21/0001")),
      "http://assets.example/raw-bundles/jp/android/bundles/live_pv/model/characterv2/face/21/0001.bundle?h=h-live_pv%2Fmodel%2Fcharacterv2%2Fface%2F21%2F0001"
    );
    // A Nuverse catalog row has no hash: crc and size key the bundle instead.
    assert.equal(
      content.provideBundle({ ...row("shader/live"), hash: null, crc: 1952433795, fileSize: 1069375 }),
      "http://assets.example/raw-bundles/jp/android/bundles/shader/live.bundle?h=crc1952433795-1069375"
    );
    assert.equal(content.archiveBackgroundBaseUrl, "http://assets.example/raw-bundles/jp/android/");
    const rows = await content.provideMasterData(21);
    await content.provideMasterData(11);
    assert.equal(rows.version, "7.1.0.60");
    assert.deepEqual(rows.costume3ds, master.costume3ds);
    assert.equal(fetched.filter((path) => path.includes("/master/")).length, 8);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

import { listRoleParts } from "../src/unity/roleParts.ts";

test("a mirror tree content can read one character's master rows per request (the Toolbox backend layout)", async () => {
  const fetched = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    fetched.push(path);
    if (path.endsWith("/current.json")) {
      return Response.json({ catalog: "catalogs/7.1.0.60.msgpack", costumeCatalog: "catalogs/7.1.0.60.costume.msgpack" });
    }
    if (path.endsWith("/master/characters/21.json")) return Response.json(master);
    return new Response("missing", { status: 404 });
  };
  try {
    const content = await createMirrorContent("http://toolbox.example/api/misc/costume3d/jp/", { masterLayout: "characters" });
    // The mirror's CostumeShop cut of the catalog, when current.json names one.
    assert.equal(content.assetBundleInfo, "http://toolbox.example/api/misc/costume3d/jp/catalogs/7.1.0.60.costume.msgpack");
    assert.deepEqual(await content.provideMasterData(21), master);
    assert.deepEqual(fetched, ["/api/misc/costume3d/jp/current.json", "/api/misc/costume3d/jp/master/characters/21.json"]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("listRoleParts gives a costume picker the role's preset and parts without loading a bundle", async () => {
  const names = ["live_pv/model/characterv2/body/21/0001/ladies_s", "live_pv/model/characterv2/face/21/0001"];
  let bundleAsked = false;
  const content = {
    assetBundleInfo: encode({ version: "7.1.0.60", bundles: Object.fromEntries(names.map((name) => [name, row(name)])) }),
    provideBundle: () => { bundleAsked = true; throw new Error("no bundle"); },
    // A second unit, and a head / hair pair each unit forbids: only the role's unit's pair is listed.
    provideMasterData: () => ({
      ...master,
      gameCharacterUnits: [...master.gameCharacterUnits, { ...master.gameCharacterUnits[0], id: 27, unit: "light_sound" }],
      costume3dModelNotAvailablePatterns: [
        { id: 1, headCostume3dId: 2, hairCostume3dId: 3, unit: "light_sound" },
        { id: 2, headCostume3dId: 2, hairCostume3dId: 3, unit: "piapro" },
      ],
      costume3dModelDefaultHairs: [
        { id: 1, headCostume3dId: 2, hairCostume3dId: 5, unit: "light_sound" },
        { id: 2, headCostume3dId: 2, hairCostume3dId: 4, unit: "piapro" },
      ],
      // The host's note on each costume's source, handed on as it is.
      costume3dSources: [{ costume3dId: 1, source: "card", cardSupply: "limited", originCharacterId: 1, year: 2021 }],
    }),
  };
  // Bun's workers are not browser module workers: run the worker's requests in place, as without Worker support.
  const previousWorker = globalThis.Worker;
  globalThis.Worker = undefined;
  let result;
  try {
    result = await listRoleParts(content, "21:piapro");
  } finally {
    globalThis.Worker = previousWorker;
  }
  const { role, parts, units, notAvailablePatterns } = result;
  assert.deepEqual(units, ["piapro", "light_sound"]);
  assert.deepEqual(notAvailablePatterns, [{ headCostume3dId: 2, hairCostume3dId: 3 }]);
  assert.deepEqual(result.defaultHairs, [{ headCostume3dId: 2, hairCostume3dId: 4 }]);
  assert.deepEqual(result.sources, [{ costume3dId: 1, source: "card", cardSupply: "limited", originCharacterId: 1, year: 2021 }]);
  // The fixture lists no motion bundle, so the content offers no motion.
  assert.deepEqual(result.motions, []);
  assert.deepEqual([role.roleId, role.bodyCostume3dId, role.headCostume3dId, role.hairCostume3dId], [21, 1, 2, 3]);
  assert.deepEqual(parts.map((p) => [p.partType, p.costume3dId, p.status, p.name, p.colorId]), [
    ["body", 1, "ready", "body", 1],
    ["head", 2, "ready", "head", 1],
    ["hair", 3, "ready", "hair", 1],
  ]);
  assert.equal(bundleAsked, false);
  await assert.rejects(listRoleParts(content, "21"), /roleId must be/);
});

import { costumeShopUnits } from "../src/unity/costumeIndex.ts";

test("only Miku's costume shop changes unit; the other Virtual Singers stay on their own", () => {
  const units = ["piapro", "light_sound", "idol", "street", "theme_park", "school_refusal"];
  const master = {
    gameCharacters: [
      { id: 21, supportUnitType: "full", unit: "piapro" },
      { id: 22, supportUnitType: "unit", unit: "piapro" },
      { id: 1, supportUnitType: "none", unit: "light_sound" },
    ],
    gameCharacterUnits: [
      ...units.flatMap((unit, i) => [
        { id: 27 + i, gameCharacterId: 21, unit },
        { id: 33 + i, gameCharacterId: 22, unit },
      ]),
      { id: 1, gameCharacterId: 1, unit: "light_sound" },
    ],
  };
  assert.deepEqual(costumeShopUnits(master, 21), units);
  assert.deepEqual(costumeShopUnits(master, 22), ["piapro"]);
  assert.deepEqual(costumeShopUnits(master, 1), ["light_sound"]);
});

import { OriginalBundleStore } from "../src/unity/originalBundleStore.ts";

test("the bundle cache never evicts a bundle that is still downloading", async () => {
  const catalog = encode({ version: "1", bundles: { a: row("a"), b: row("b"), c: row("c") } });
  let releaseA;
  const host = {
    catalog: async () => catalog,
    bundle: (element) =>
      element.bundleName === "a"
        ? new Promise((resolve) => { releaseA = () => resolve(new Uint8Array([...UNITYFS, 0])); })
        : new Uint8Array([...UNITYFS, 0]),
  };
  const sizes = { a: 10, b: 150, c: 150 };
  const fake = (name) => ({ name, cabName: `CAB-${name}`, size: sizes[name], assetBundle: { m_Dependencies: [] } });
  const store = new OriginalBundleStore(host, 100, fake);

  const a = store.load("a");
  await new Promise((resolve) => setTimeout(resolve, 0));
  await store.load("b"); // over the limit while "a" is still downloading
  releaseA();
  await a;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(store.byCab("CAB-a")?.name, "a");

  // Once downloaded it can go: "c" pushes the least recently used bundles out.
  await store.load("c");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(store.byCab("CAB-b"), null);
  assert.equal(store.byCab("CAB-c")?.name, "c");
});
