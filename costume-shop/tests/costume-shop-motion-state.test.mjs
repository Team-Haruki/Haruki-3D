import assert from "node:assert/strict";
import test from "node:test";
import { Haruki3DEngine } from "../src/engine/Haruki3DEngine.ts";

const content = {};
const recipe = (motionType, bodyCostume3dId = 1) => ({
  content, roleId: "1:light_sound", bodyCostume3dId, headCostume3dId: 2, hairCostume3dId: 3, motionType,
});

/**
 * The engine's recipe loading over a wardrobe that only names the composed character; `importCombinedCharacter` stands
 * for the model build and plays the motion with it, as the real one does.
 */
function harness() {
  const engine = Object.create(Haruki3DEngine.prototype);
  const played = [];
  const state = { imports: 0, clip: async () => {}, parts: async () => {} };
  let combined = null;
  Object.assign(engine, {
    customSelectionQueue: Promise.resolve(),
    customSelectionGeneration: 0,
    costumeShopMotionRoleId: null,
    costumeShopMotionType: "costume",
    costumeShopPlayedMotion: null,
    currentModelKind: "character",
    currentPrefabSourceGraph: null,
    providerFor: () => ({ id: 1 }),
    costumeShopMotion: {
      active: true,
      loadMotion: async (_characterId, _unit, motionType) => {
        await state.clip(motionType);
        return motionType;
      },
      playMotion: (_roleId, bundle) => played.push(bundle),
    },
    currentLoadedRuntimePackage: {
      partSet: { contentId: 1 },
      wardrobe: {
        getActiveRoleId: () => "1:light_sound",
        getCombinedCharacter: () => combined,
        setCustomSelection: async (selection, isLatest) => {
          await state.parts(selection);
          if (!isLatest()) throw new Error("superseded");
          return (combined = { id: JSON.stringify(selection) });
        },
      },
    },
    importCombinedCharacter: async () => {
      state.imports += 1;
      engine.currentPrefabSourceGraph = null;
      const requested = engine.costumeShopRequestedMotion?.();
      const bundle = await engine.loadCostumeShopMotion(engine.costumeShopMotion);
      engine.currentPrefabSourceGraph = {};
      engine.costumeShopMotion.playMotion("1:light_sound", bundle);
      engine.costumeShopPlayedMotion = requested;
    },
  });
  return { engine, played, state };
}

test("a motion a superseded load asked for still plays with the next load of the same model", async () => {
  const { engine, played, state } = harness();
  await engine.loadRenderRecipe(recipe("costume"));
  let release;
  state.parts = () => new Promise((resolve) => { release = resolve; });
  const superseded = engine.loadRenderRecipe(recipe("result"));
  await new Promise((resolve) => setTimeout(resolve));
  const next = engine.loadRenderRecipe(recipe("result"));
  state.parts = async () => {};
  release();
  await assert.rejects(superseded);
  await next;
  assert.deepEqual(played, ["costume", "result"]);
  await engine.loadRenderRecipe(recipe("result"));
  assert.deepEqual(played, ["costume", "result"], "a motion that plays is not started again");
  assert.equal(state.imports, 1, "the model was kept");
});

test("a motion that failed to load is loaded again by the next load of the same model", async () => {
  const { engine, played, state } = harness();
  await engine.loadRenderRecipe(recipe("costume"));
  state.clip = async () => { throw new Error("no motion"); };
  await assert.rejects(engine.loadRenderRecipe(recipe("result")), /no motion/);
  state.clip = async () => {};
  await engine.loadRenderRecipe(recipe("result"));
  assert.deepEqual(played, ["costume", "result"]);
});

test("a model whose build failed is built again, also with another motion", async () => {
  const { engine, played, state } = harness();
  await engine.loadRenderRecipe(recipe("costume"));
  state.clip = async (motionType) => { if (motionType === "result") throw new Error("no motion"); };
  await assert.rejects(engine.loadRenderRecipe(recipe("result", 11)), /no motion/);
  await engine.loadRenderRecipe(recipe("costume", 11));
  assert.equal(state.imports, 3);
  assert.deepEqual(played, ["costume", "costume"]);
});
