import assert from "node:assert/strict";
import { test } from "node:test";
import { readUnityUniforms } from "../src/materials/official/officialUnityMaterial.ts";

test("only what a material of the game can set counts as its uniforms", () => {
  const names = readUnityUniforms([
    "uniform highp sampler2D boneTexture;",
    "uniform highp sampler2DArray morphTargetsTexture;",
    "uniform highp sampler2DArray harukiMorphTangentTexture;",
    "uniform highp sampler2D _MainTex;",
    "uniform vec4 _MainTex_ST;",
  ].join("\n")).map(({ name }) => name);
  assert.deepEqual(names, ["_MainTex", "_MainTex_ST"]);
});
