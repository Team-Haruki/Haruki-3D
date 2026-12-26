import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { resolveSekaiPreviewPixelRatio } from "../src/engine/sekaiPreviewPostProcessor.ts";
import { sekaiPreviewPostProcessDefaults } from "../src/engine/sekaiPreviewPostProcessor.ts";

test("Sekai preview keeps the official 1024 backing buffer before UI presentation", () => {
  assert.deepEqual(sekaiPreviewPostProcessDefaults, {
    maxOutputSize: 1024,
    enabled: false,
  });
  // The backing buffer is 1024 pixels high whatever the device pixel ratio (the CostumeShop RenderTexture).
  assert.equal(resolveSekaiPreviewPixelRatio(1024, 1024, 2), 1);
  assert.equal(resolveSekaiPreviewPixelRatio(628, 690, 1), 1024 / 690);
  assert.equal(resolveSekaiPreviewPixelRatio(628, 690, 3), 1024 / 690);
  assert.equal(resolveSekaiPreviewPixelRatio(1400, 1000, 2), 1024 / 1000);
  assert.equal(resolveSekaiPreviewPixelRatio(1600, 1600, 2), 0.64);
  // A canvas much wider than tall stops at a 2048-pixel edge.
  assert.equal(resolveSekaiPreviewPixelRatio(1600, 400, 1), 2048 / 1600);
});

