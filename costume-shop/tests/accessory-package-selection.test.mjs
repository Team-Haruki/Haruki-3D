import assert from "node:assert/strict";
import test from "node:test";

import { CustomWardrobeController } from "../src/parts/customWardrobeController.ts";
import { roleDefaultSelection } from "../src/runtime/runtimePackageLoader.ts";

function makePartSet(registry) {
  return {
    registry,
    role: null,
    compatibility: null,
    packages: new Map([
      ["parts/body", {}],
      ["parts/hair", {}],
    ]),
    baseUrl: "/runtime/jp/",
  };
}

function makeRuntime(entry) {
  return {
    version: "1",
    packagePath: entry.packagePath,
    part: { ...entry },
    // One slot named after the package: the composed materialSlots show which parts contributed.
    materialSlots: [{ part: entry.partType, meshName: entry.packagePath, slotIndex: 0, materialKey: entry.packagePath }],
    nativeMeshes: {
      meshes: entry.partType === "head"
        ? [
          { rendererTransformPath: "face/Face" },
          { rendererTransformPath: "face/Hair" },
        ]
        : [],
    },
    springBone: {
      prefabGraph: {
        transforms: entry.partType === "body"
          ? [
            { pathId: 1, parentPathId: null, transformPath: "body" },
            { pathId: 2, parentPathId: 1, transformPath: "body/Position/PositionOffset/Hip/Waist/Spine/Chest/Neck" },
            { pathId: 3, parentPathId: 2, transformPath: "body/Position/PositionOffset/Hip/Waist/Spine/Chest/Neck/Head" },
          ]
          : [
            { pathId: 1, parentPathId: null, transformPath: "face" },
            { pathId: 2, parentPathId: 1, transformPath: "face/Position/Hip/Waist/Spine/Chest/Neck" },
            { pathId: 3, parentPathId: 2, transformPath: "face/Position/Hip/Waist/Spine/Chest/Neck/Head" },
          ],
      },
    },
  };
}

const ROLE = {
  roleId: 2,
  characterId: 2,
  characterHeightMeters: 1.59,
  unit: "light_sound",
  bodyCostume3dId: 100,
  headCostume3dId: 3,
  hairCostume3dId: 102,
  skinColors: { default: "#feefe0", shadow1: "#efafbb", shadow2: "#e07889" },
};

// The parts a composed character took its material slots from, in order.
const sources = (combined) => combined.materialSlots.map((slot) => slot.meshName);

function withRole(partSet) {
  return { ...partSet, role: { ...ROLE } };
}

function makeComposablePartSet(registry, activeContributors) {
  return {
    ...makePartSet(registry),
    compatibility: {
      rules: [{
        unit: "light_sound",
        headCostume3dId: 797009,
        hairCostume3dId: 102,
        state: "available",
        headCompositionKind: "raw-only",
        activeContributors,
      }],
    },
    packages: new Map(registry.map((entry) => [entry.packagePath, makeRuntime(entry)])),
  };
}

function makeFixture(order = "shared-first") {
  const shared = {
    costume3dId: 797009,
    partType: "head_optional",
    headCostume3dAssetbundleType: "head_only",
    characterId: 2,
    unit: "light_sound",
    packagePath: "parts/_sources/head_optional/shared",
    status: "available",
  };
  const exclusive = {
    costume3dId: 797009,
    partType: "head",
    headCostume3dAssetbundleType: "head_and_hair",
    characterId: 2,
    unit: "light_sound",
    packagePath: "parts/_sources/head/exclusive",
    status: "available",
  };
  const fixed = [
    {
      costume3dId: 100,
      partType: "body",
      characterId: 2,
      unit: "light_sound",
      packagePath: "parts/body",
      status: "available",
    },
    {
      costume3dId: 102,
      partType: "hair",
      characterId: 2,
      unit: "light_sound",
      packagePath: "parts/hair",
      status: "available",
    },
  ];
  return {
    shared,
    exclusive,
    registry: [
      ...fixed,
      ...(order === "shared-first" ? [shared, exclusive] : [exclusive, shared]),
    ],
  };
}

function selection(headPackagePath) {
  return {
    characterId: 2,
    unit: "light_sound",
    bodyCostume3dId: 100,
    headCostume3dId: 797009,
    headPackagePath,
    hairCostume3dId: 102,
    headOptionalCostume3dId: null,
  };
}

test("same raw accessory id selects its exact package independent of registry order", async () => {
  for (const order of ["shared-first", "exclusive-first"]) {
    const fixture = makeFixture(order);
    const selected = [];
    const wardrobe = new CustomWardrobeController({
      loadPartRuntime: async (entry) => {
        selected.push(entry.packagePath);
        throw new Error(`selected:${entry.packagePath}`);
      },
    });
    wardrobe.loadPartPackageSet(makePartSet(fixture.registry));
    wardrobe.selectRole(2, "light_sound");

    await assert.rejects(
      wardrobe.setCustomSelection(selection(fixture.shared.packagePath)),
      new RegExp(`selected:${fixture.shared.packagePath}`)
    );
    await assert.rejects(
      wardrobe.setCustomSelection(selection(fixture.exclusive.packagePath)),
      new RegExp(`selected:${fixture.exclusive.packagePath}`)
    );
    assert.deepEqual(selected, [fixture.shared.packagePath, fixture.exclusive.packagePath]);
  }
});

test("a complete head is loaded without the hair it replaces", async () => {
  for (const [head, expected] of [["exclusive", ["parts/body", "parts/_sources/head/exclusive"]],
    ["shared", ["parts/body", "parts/_sources/head_optional/shared", "parts/hair"]]]) {
    const fixture = makeFixture(), loaded = [];
    const partSet = withRole({ ...makeComposablePartSet(fixture.registry, [fixture[head].packagePath, "parts/body", "parts/hair"]), packages: new Map() });
    const wardrobe = new CustomWardrobeController({
      loadPartRuntime: async (entry) => {
        loaded.push(entry.packagePath);
        partSet.packages.set(entry.packagePath, makeRuntime(entry));
        return true;
      },
    });
    wardrobe.loadPartPackageSet(partSet);
    wardrobe.selectRole(2, "light_sound");
    const combined = await wardrobe.setCustomSelection(selection(fixture[head].packagePath));
    assert.deepEqual(loaded, expected);
    assert.equal(sources(combined).includes("parts/hair"), head === "shared");
  }
});

test("same raw accessory id without a package path is rejected as ambiguous", async () => {
  const fixture = makeFixture();
  const selected = [];
  const wardrobe = new CustomWardrobeController({
    loadPartRuntime: async (entry) => {
      selected.push(entry.packagePath);
      return null;
    },
  });
  wardrobe.loadPartPackageSet(makePartSet(fixture.registry));
  wardrobe.selectRole(2, "light_sound");

  await assert.rejects(
    wardrobe.setCustomSelection(selection(null)),
    /Ambiguous head registry entry.*specify headPackagePath/
  );
  assert.deepEqual(selected, []);
});

test("raw hair denial is evaluated against the resolved source slot", async () => {
  const fixture = makeFixture();
  const partSet = withRole(makeComposablePartSet(fixture.registry, ["hair", "head_optional"]));
  partSet.compatibility.rules[0].state = "not_available";
  const wardrobe = new CustomWardrobeController({});
  wardrobe.loadPartPackageSet(partSet);
  wardrobe.selectRole(2, "light_sound");

  await assert.rejects(
    wardrobe.setCustomSelection(selection(fixture.shared.packagePath)),
    /not available together/
  );
  const exclusive = await wardrobe.setCustomSelection(selection(fixture.exclusive.packagePath));
  assert.deepEqual(sources(exclusive), ["parts/body", fixture.exclusive.packagePath]);
});

test("an empty accessory source is a head source of its own for the role default", async () => {
  const fixture = makeFixture();
  const empty = { ...fixture.shared, status: "empty", packagePath: "parts/_sources/head_optional/empty" };
  const registry = [...fixture.registry.filter((entry) => entry !== fixture.shared), empty];
  const partSet = withRole(makeComposablePartSet(registry, ["head"]));
  partSet.role = { ...ROLE, headCostume3dId: 797009 };
  const wardrobe = new CustomWardrobeController({});
  wardrobe.loadPartPackageSet(partSet);

  await assert.rejects(wardrobe.setCustomSelection(roleDefaultSelection(partSet.role)), /Ambiguous head registry entry/);
});

test("an exact empty optional source composes with hair instead of raw metadata", async () => {
  const fixture = makeFixture();
  const empty = {
    ...fixture.shared,
    status: "empty",
    packagePath: "parts/_sources/head_optional/empty",
  };
  const registry = [
    ...fixture.registry.filter((entry) => entry !== fixture.shared),
    empty,
  ];
  const partSet = withRole(makeComposablePartSet(registry, ["head"]));
  const wardrobe = new CustomWardrobeController({});
  wardrobe.loadPartPackageSet(partSet);
  wardrobe.selectRole(2, "light_sound");

  const combined = await wardrobe.setCustomSelection(selection(empty.packagePath));
  assert.deepEqual(sources(combined), ["parts/body", "parts/hair"]);
});

test("legacy optional-head selector rejects independent sources with the same raw id", async () => {
  const fixture = makeFixture();
  const optionalA = {
    ...fixture.shared,
    costume3dId: 555,
    packagePath: "parts/_sources/head_optional/optional-a",
  };
  const optionalB = {
    ...fixture.shared,
    costume3dId: 555,
    packagePath: "parts/_sources/head_optional/optional-b",
  };
  const registry = [...fixture.registry, optionalA, optionalB];
  const wardrobe = new CustomWardrobeController({});
  wardrobe.loadPartPackageSet(makeComposablePartSet(registry, ["head"]));
  wardrobe.selectRole(2, "light_sound");

  await assert.rejects(
    wardrobe.setCustomSelection({
      ...selection(fixture.exclusive.packagePath),
      headOptionalCostume3dId: 555,
    }),
    /Ambiguous head_optional registry entry.*cannot identify one original source/
  );
});

test("a composed character takes only the selected parts and the role's master data", async () => {
  const fixture = makeFixture();
  const defaultHair = { ...fixture.registry[1], costume3dId: 202, packagePath: "parts/default-hair" };
  const defaultBody = { ...fixture.registry[0], costume3dId: 50, packagePath: "parts/default-body" };
  const registry = [...fixture.registry, defaultHair, defaultBody];
  const partSet = withRole(makeComposablePartSet(registry, ["head"]));
  partSet.role = { ...ROLE, bodyCostume3dId: 50, hairCostume3dId: 202 };
  for (const entry of [defaultHair, defaultBody, fixture.exclusive, ...fixture.registry.slice(0, 2)]) {
    partSet.packages.delete(entry.packagePath);
  }
  const loaded = [];
  const wardrobe = new CustomWardrobeController({
    loadPartRuntime: async (entry) => {
      loaded.push(entry.packagePath);
      const runtime = makeRuntime(entry);
      partSet.packages.set(entry.packagePath, runtime);
      return runtime;
    },
  });
  wardrobe.loadPartPackageSet(partSet);
  wardrobe.selectRole(2, "light_sound");
  const combined = await wardrobe.setCustomSelection(selection(fixture.exclusive.packagePath));

  // Neither the role's default body nor its default hair is loaded for a complete head.
  assert.deepEqual(loaded.sort(), ["parts/_sources/head/exclusive", "parts/body"]);
  assert.deepEqual(sources(combined), ["parts/body", fixture.exclusive.packagePath]);
  assert.equal(combined.characterId, 2);
  assert.equal(combined.characterHeightMeters, 1.59);
  assert.deepEqual(combined.skinColors, ROLE.skinColors);
  assert.deepEqual(Object.keys(combined.runtimeExtension).sort(), ["characterControllers", "nativeMeshes", "pjskSpringBone"]);
});

test("a part set without the selected role cannot compose", async () => {
  const fixture = makeFixture();
  const wardrobe = new CustomWardrobeController({});
  wardrobe.loadPartPackageSet(makeComposablePartSet(fixture.registry, ["head"]));
  wardrobe.selectRole(2, "light_sound");
  await assert.rejects(wardrobe.setCustomSelection(selection(fixture.exclusive.packagePath)), /no role 2:light_sound/);
});

test("a composed character keeps the textures of its parts after the parts are gone", async () => {
  const fixture = makeFixture(), textures = [];
  const compose = async () => {
    const partSet = withRole({ ...makeComposablePartSet(fixture.registry, [fixture.shared.packagePath, "parts/body", "parts/hair"]), packages: new Map() });
    const wardrobe = new CustomWardrobeController({
      loadPartRuntime: async (entry) => {
        const texture = { data: new Uint8Array(1 << 20) };
        textures.push(new WeakRef(texture));
        partSet.packages.set(entry.packagePath, { ...makeRuntime(entry), textures: [texture] });
        return true;
      },
    });
    wardrobe.loadPartPackageSet(partSet);
    wardrobe.selectRole(2, "light_sound");
    return { asset: await wardrobe.setCustomSelection(selection(fixture.shared.packagePath)) };
  };
  const member = await compose();
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    Bun.gc(true);
  }
  assert.equal(textures.length, 3);
  assert.ok(textures.every((texture) => texture.deref()));
  // Beside the asset, not in it: a capture writes the asset as JSON.
  assert.equal("textures" in member.asset, false);
});
