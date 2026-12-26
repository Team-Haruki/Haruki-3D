import assert from "node:assert/strict";
import test from "node:test";
import { buildPartRegistry, buildRoleIndex, characterMaster, commonMaster, resolveFaceBundle } from "../src/unity/costumeIndex.ts";
import { getModel3DMotionBundleName, getRandomMasterGameCharacterUnit3DMotion, listModel3dMotions } from "../src/unity/model3dMotion.ts";
import { normalizeHarukiRenderRecipe } from "../src/kernel/renderRecipe.ts";
import { resolveHairRegistryEntry } from "../src/parts/runtimePartComposer.ts";

const store = (names) => (name) => names.includes(name);
const v1 = (n) => `live_pv/model/character/face/${n}`;
const v2 = (n) => `live_pv/model/characterv2/face/${n}`;

test("GetLiveCharacterFaceModelName: head-type suffix, characterv2 first, 0000 -> 0001, Miku fallback", () => {
  const exists = store([v2("11/0001"), v1("11/0001"), v1("11/0001_head_all"), v2("11/0001_head_all"), v1("21/0001"), v1("05/0123")]);
  assert.equal(resolveFaceBundle(exists, "11/0000"), v2("11/0001"));
  assert.equal(resolveFaceBundle(exists, "11/0000", "head_all"), v2("11/0001_head_all"));
  // head_only is not a special head type; head_front has no bundle -> the Miku fallback (game: "β1暫定対応").
  assert.equal(resolveFaceBundle(exists, "11/0000", "head_only"), v2("11/0001"));
  assert.equal(resolveFaceBundle(exists, "11/0000", "head_front"), v1("21/0001"));
  // Only bundles containing 0000 / 0001 get the suffix.
  assert.equal(resolveFaceBundle(exists, "05/0123", "head_all"), v1("05/0123"));
  assert.equal(resolveFaceBundle(store([]), "05/0123"), null);
});

test("hair under a head_all accessory uses the hair's head-type bundle", () => {
  const entry = (partType, costume3dId, extra = {}) => ({
    costume3dId, partType, characterId: 11, unit: "street", status: "ready",
    packagePath: `original/${partType}/${costume3dId}`, ...extra,
  });
  const hair = entry("hair", 211, {
    bundlePath: v2("11/0001"),
    headTypeVariants: { head_all: { bundlePath: v2("11/0001_head_all"), packagePath: "original/hair/characterv2/face/11/0001_head_all" } },
  });
  const partSet = {
    registry: [hair, entry("head", 11, { headCostume3dAssetbundleType: "head_and_hair" }), entry("head_optional", 57001, { headCostume3dAssetbundleType: "head_all" })],
    role: null, packages: new Map(),
  };
  const selection = { characterId: 11, unit: "street", bodyCostume3dId: 1, hairCostume3dId: 211, headOptionalCostume3dId: null };
  assert.equal(resolveHairRegistryEntry(partSet, { ...selection, headCostume3dId: 11 }).packagePath, hair.packagePath);
  assert.equal(resolveHairRegistryEntry(partSet, { ...selection, headCostume3dId: 57001 }).packagePath, "original/hair/characterv2/face/11/0001_head_all");
});

// Units with a costume_setting motion (7, 11, 27) and virtual singers in another unit without one (34 Rin, figure
// "girls" here; 37 Len, figure "boys").
const motionMaster = {
  gameCharacters: [{ id: 7, figure: "ladies" }, { id: 21, figure: "ladies" }, { id: 22, figure: "girls" }, { id: 23, figure: "boys" }, { id: 11, figure: "mens" }],
  gameCharacterUnits: [
    { id: 7, gameCharacterId: 7, unit: "idol" },
    { id: 11, gameCharacterId: 11, unit: "street" },
    { id: 27, gameCharacterId: 21, unit: "piapro" },
    { id: 34, gameCharacterId: 22, unit: "street" },
    { id: 37, gameCharacterId: 23, unit: "light_sound" },
  ],
  gameCharacterUnit3dMotions: [
    { id: 7, gameCharacterUnitId: 7, motionType: "costume_setting", assetbundleName: "07_00" },
    { id: 11, gameCharacterUnitId: 11, motionType: "costume_setting", assetbundleName: "11_00" },
    { id: 27, gameCharacterUnitId: 27, motionType: "costume_setting", assetbundleName: "27_00" },
  ],
};
const unit = (id) => motionMaster.gameCharacterUnits.find((u) => u.id === id);
const motionName = (id, type, exists = () => true) => getModel3DMotionBundleName(motionMaster, unit(id), type, exists);

test("GetModel3DMotionBundleName (Costume): the unit's costume_setting bundle, result/01 when missing", () => {
  assert.equal(motionName(27, "costume"), "character/motion/costume_setting/27_00");
  assert.equal(motionName(27, "costume", () => false), "model3d/motion/result/01");
  // The game logs an error and dereferences null.
  assert.throws(() => motionName(34, "costume"), /34 has no costume_setting motion/);
});

test("GetRandomMasterGameCharacterUnit3DMotion: Random.Range over the unit's rows of that type", () => {
  const master = {
    ...motionMaster,
    gameCharacterUnit3dMotions: [
      ...motionMaster.gameCharacterUnit3dMotions,
      { id: 99, gameCharacterUnitId: 27, motionType: "costume_setting", assetbundleName: "27_01" },
      { id: 100, gameCharacterUnitId: 27, motionType: "other", assetbundleName: "27_02" },
    ],
  };
  assert.equal(getRandomMasterGameCharacterUnit3DMotion(master, 27, "costume_setting", () => 0).assetbundleName, "27_00");
  assert.equal(getRandomMasterGameCharacterUnit3DMotion(master, 27, "costume_setting", () => 0.99).assetbundleName, "27_01");
  assert.equal(getRandomMasterGameCharacterUnit3DMotion(master, 34, "costume_setting"), null);
});

test("GetModel3DMotionBundleName (Result): result/<gameCharacterUnit id, two digits>, result/01 when missing", () => {
  const exists = (name) => name !== "model3d/motion/result/34";
  assert.equal(motionName(7, "result", exists), "model3d/motion/result/07");
  assert.equal(motionName(27, "result", exists), "model3d/motion/result/27");
  assert.equal(motionName(34, "result", exists), "model3d/motion/result/01");
});

test("GetModel3DMotionBundleName (Preview): ladies for figure ladies / girls, else mens; result/01 when missing", () => {
  assert.equal(motionName(7, "preview"), "character/motion/costume_setting/ladies");
  assert.equal(motionName(34, "preview"), "character/motion/costume_setting/ladies");
  assert.equal(motionName(11, "preview"), "character/motion/costume_setting/mens");
  assert.equal(motionName(37, "preview"), "character/motion/costume_setting/mens");
  assert.equal(motionName(11, "preview", () => false), "model3d/motion/result/01");
});

test("listModel3dMotions: every unit's costume and result motion the AssetBundleInfo lists, then a role per preview figure", () => {
  // No result bundle for unit 34, no costume_setting row for 34 / 37, and unit 11's costume bundle missing.
  const exists = (name) => name !== "model3d/motion/result/34" && name !== "character/motion/costume_setting/11_00";
  const entries = listModel3dMotions(motionMaster, exists).map((m) => [m.motionType, m.motionRoleId, m.figure]);
  assert.deepEqual(entries, [
    ["costume", "7:idol", null],
    ["result", "7:idol", null],
    ["result", "11:street", null],
    ["costume", "21:piapro", null],
    ["result", "21:piapro", null],
    ["result", "23:light_sound", null],
    ["preview", "7:idol", "ladies"],
    ["preview", "11:street", "mens"],
  ]);
  assert.deepEqual(listModel3dMotions(motionMaster, () => false), []);
});

test("the store carries the master rows the engine's motion choice reads", () => {
  const master = { ...motionMaster, version: "6.0.0", costume3ds: [] };
  assert.deepEqual(Object.keys(commonMaster(master)).sort(), ["gameCharacterUnit3dMotions", "gameCharacterUnits", "gameCharacters", "version"]);
  assert.throws(() => getModel3DMotionBundleName(master, { id: 99, gameCharacterId: 22, unit: "idol" }, "costume", () => true), /no unit idol of character 22/);
});

// Two characters: 21 (two units, a costume shared by both, a preset borrowing character 1's hair) and 1.
const costumeMasterFixture = () => {
  const costume = (id, characterId, partType, assetbundleName) => ({ id, costume3dGroupId: id, name: `c${id}`, partType, colorId: 1, colorName: "n", characterId, assetbundleName });
  return {
    version: "6.0.0",
    gameCharacters: [{ id: 1, figure: "ladies", breastSize: "s", height: 158 }, { id: 21, figure: "ladies", breastSize: "s", height: 158 }],
    gameCharacterUnits: [
      { id: 1, gameCharacterId: 1, unit: "light_sound", skinColorCode: "#ffeeee", skinShadowColorCode1: "#eedddd", skinShadowColorCode2: "#ddcccc" },
      { id: 21, gameCharacterId: 21, unit: "piapro", skinColorCode: "#ffeeef", skinShadowColorCode1: "#eeddde", skinShadowColorCode2: "#ddcccd" },
      { id: 27, gameCharacterId: 21, unit: "light_sound", skinColorCode: "#ffeef0", skinShadowColorCode1: "#eeddd0", skinShadowColorCode2: "#ddccc0" },
    ],
    gameCharacterUnit3dMotions: [],
    costume3ds: [
      costume(1, 1, "body", "0001"), costume(2, 1, "head", "01/0001"), costume(3, 1, "hair", "01/0001"),
      costume(21, 21, "body", "0001"), costume(22, 21, "head", "21/0001"), costume(23, 21, "hair", "21/0001"),
    ],
    costume3dModels: [
      { id: 1, costume3dId: 1, unit: "light_sound", assetbundleName: "01/0001" },
      { id: 2, costume3dId: 2, unit: "light_sound", assetbundleName: "01/0001", headCostume3dAssetbundleType: "head_and_hair" },
      { id: 3, costume3dId: 3, unit: "light_sound", assetbundleName: "01/0001" },
      { id: 21, costume3dId: 21, unit: null, assetbundleName: "21/0001" },
      { id: 22, costume3dId: 22, unit: "piapro", assetbundleName: "21/0001", headCostume3dAssetbundleType: "head_and_hair" },
      { id: 23, costume3dId: 22, unit: "light_sound", assetbundleName: "21/0001", headCostume3dAssetbundleType: "head_and_hair" },
      { id: 24, costume3dId: 23, unit: "piapro", assetbundleName: "21/0001" },
    ],
    character3ds: [
      { id: 1, characterType: "game_character", characterId: 1, unit: "light_sound", name: "1", bodyCostume3dId: 1, headCostume3dId: 2, hairCostume3dId: 3 },
      { id: 21, characterType: "game_character", characterId: 21, unit: "piapro", name: "21", bodyCostume3dId: 21, headCostume3dId: 22, hairCostume3dId: 23 },
      { id: 23, characterType: "game_character", characterId: 21, unit: "light_sound", name: "23", bodyCostume3dId: 21, headCostume3dId: 22, hairCostume3dId: 3 },
    ],
    costume3dModelNotAvailablePatterns: [{ unit: "piapro", headCostume3dId: 22, hairCostume3dId: 99 }, { unit: "light_sound", headCostume3dId: 2, hairCostume3dId: 98 }],
    costume3dModelDefaultHairs: [{ unit: "light_sound", headCostume3dId: 22, hairCostume3dId: 3 }],
  };
};

test("a character's master slice holds its costumes, the costumes its presets borrow, their models and patterns", () => {
  const slice = characterMaster(costumeMasterFixture(), 21);
  assert.deepEqual(slice.costume3ds.map((c) => c.id), [3, 21, 22, 23]);
  assert.deepEqual(slice.costume3dModels.map((m) => m.id), [3, 21, 22, 23, 24]);
  assert.deepEqual(slice.character3ds.map((p) => p.id), [21, 23]);
  assert.deepEqual(slice.costume3dModelNotAvailablePatterns, [{ unit: "piapro", headCostume3dId: 22, hairCostume3dId: 99 }]);
  assert.equal(slice.costume3dModelDefaultHairs.length, 1);
});

test("a role's index from its character's slice equals the full master's, filtered to the role", () => {
  const master = costumeMasterFixture();
  const exists = (name) => !name.includes("characterv2");
  for (const [characterId, unit] of [[21, "piapro"], [21, "light_sound"], [1, "light_sound"]]) {
    const index = buildRoleIndex(commonMaster(master), characterMaster(master, characterId), characterId, unit, exists);
    assert.deepEqual(index.registry, buildPartRegistry(master, exists).filter((e) => e.characterId === characterId && e.unit === unit));
    assert.equal(index.masterVersion, "6.0.0");
  }
  const lightSound = buildRoleIndex(commonMaster(master), characterMaster(master, 21), 21, "light_sound", exists);
  // The borrowed hair of character 1 becomes a character 21 entry; a role lists only rows of its own unit.
  assert.deepEqual(lightSound.registry.map((e) => [e.partType, e.costume3dId]).sort(), [["hair", 3], ["head", 22]]);
  assert.deepEqual(lightSound.role, {
    roleId: 23, characterId: 21, characterHeightMeters: Math.fround(1.58), unit: "light_sound",
    bodyCostume3dId: 21, headCostume3dId: 22, hairCostume3dId: 3,
    skinColors: { default: "#ffeef0", shadow1: "#eeddd0", shadow2: "#ddccc0" },
  });
  assert.deepEqual(lightSound.compatibility.rules.map((r) => [r.unit, r.headCostume3dId, r.hairCostume3dId, r.state]), [["light_sound", 22, 3, "default_hint"]]);
  assert.throws(() => buildRoleIndex(commonMaster(master), characterMaster(master, 21), 21, "idol", exists), /no CostumeShop role 21:idol/);
});

test("render recipe motionType defaults to the costume motion", () => {
  const recipe = { roleId: "21:piapro", bodyCostume3dId: 1, headCostume3dId: 2, hairCostume3dId: 3 };
  assert.equal(normalizeHarukiRenderRecipe(recipe).motionType, "costume");
  assert.equal(normalizeHarukiRenderRecipe({ ...recipe, motionType: "result" }).motionType, "result");
  assert.equal(normalizeHarukiRenderRecipe({ ...recipe, motionType: "preview" }).motionType, "preview");
  assert.throws(() => normalizeHarukiRenderRecipe({ ...recipe, motionType: "live" }), /motionType must be/);
});

test("a preset reusing another character's costume gets a loadable alias that is marked as not the character's own", () => {
  const master = {
    gameCharacters: [
      { id: 1, figure: "ladies", breastSize: "m", height: 156 },
      { id: 2, figure: "ladies", breastSize: "m", height: 157 },
    ],
    gameCharacterUnits: [],
    character3ds: [{ id: 1688, characterId: 2, unit: "light_sound", bodyCostume3dId: 0, headCostume3dId: 0, hairCostume3dId: 201 }],
    costume3ds: [
      { id: 201, characterId: 1, partType: "hair", name: "default" },
      { id: 202, characterId: 2, partType: "hair", name: "default" },
    ],
    costume3dModels: [
      { costume3dId: 201, unit: "light_sound", assetbundleName: "01/0001" },
      { costume3dId: 202, unit: "light_sound", assetbundleName: "02/0001" },
    ],
    costume3dModelNotAvailablePatterns: [],
    costume3dModelDefaultHairs: [],
  };
  const saki = buildPartRegistry(master, () => true).filter((e) => e.characterId === 2);
  assert.deepEqual(saki.map((e) => [e.costume3dId, Boolean(e.presetAlias)]), [[202, false], [201, true]]);
});
