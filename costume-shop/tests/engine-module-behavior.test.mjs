import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { flipAndUnpremultiply } from "../src/engine/Haruki3DEngine.ts";
import { getCostumeShopCameraPose } from "../src/costume_shop/cameraPolicy.ts";
import { resolveCameraPreset } from "../src/costume_shop/cameraPolicy.ts";
import { shiftCameraPoseRight } from "../src/costume_shop/cameraPolicy.ts";
import { studioViewHeightRange } from "../src/costume_shop/cameraPolicy.ts";
import { studioViewFrameHeight } from "../src/costume_shop/cameraPolicy.ts";

const vector = (value) => [value.x, value.y, value.z].map((entry) => Number(entry.toFixed(5)));

test("two camera presets: the game's studio (archive or CostumeShop layout) and capture; former names map onto them", () => {
  assert.deepEqual(resolveCameraPreset("studio"), { preset: "studio", layout: "archive" });
  assert.deepEqual(resolveCameraPreset("costume-viewer"), { preset: "studio", layout: "archive" });
  // The removed hand-fitted framing is the studio's archive viewer now.
  assert.deepEqual(resolveCameraPreset("default"), { preset: "studio", layout: "archive" });
  assert.deepEqual(resolveCameraPreset("costume-shop"), { preset: "studio", layout: "costume-shop" });
  assert.equal(resolveCameraPreset("capture").preset, "capture");
  assert.equal(resolveCameraPreset("id5-debug"), null);
});

test("a capture's GL pixels become a top-down, straight-alpha image", () => {
  // Two rows of one pixel: bottom row (first in GL) opaque red, top row premultiplied half-transparent white.
  const gl = new Uint8Array([255, 0, 0, 255, 64, 64, 64, 128]);
  assert.deepEqual([...flipAndUnpremultiply(gl, 1, 2)], [128, 128, 128, 128, 255, 0, 0, 255]);
});

test("the archive viewer pans only as far as the game's camera limits, widened by what a closer view loses", () => {
  const round = ({ min, max }) => [Number(min.toFixed(4)), Number(max.toFixed(4))];
  // The game's nearest view: camera height 0.4..1.25, starting at the top.
  assert.deepEqual(round(studioViewHeightRange(1)), [-0.85, 0]);
  // Its farthest view (host zoom 0.5) does not move; nothing above the start in between.
  assert.deepEqual(round(studioViewHeightRange(0.5)), [0, 0]);
  assert.equal(studioViewHeightRange(0.75).max, 0);
  // Twice as close: half the frame (2.3 * tan 12.5 deg / 2 = 0.2549) more each way, so the frame's edges reach the same
  // heights as at the nearest view.
  assert.deepEqual(round(studioViewHeightRange(2)), [-1.1049, 0.2549]);
  // The frame's height at the character: 2 * 2.3 * tan 12.5 deg at the nearest view, FarZ / NearZ times that at the
  // farthest, half of it twice as close.
  assert.equal(Number(studioViewFrameHeight(1).toFixed(4)), 1.0198);
  assert.equal(Number(studioViewFrameHeight(0.5).toFixed(4)), Number((1.0198 * 4.5 / 2.3).toFixed(4)));
  assert.equal(Number(studioViewFrameHeight(2).toFixed(4)), 0.5099);
});

test("camera poses retain official profiles and the calibrated legacy Cloud framing", () => {
  const official = getCostumeShopCameraPose("official-default");
  assert.deepEqual(vector(official.target), [0, 1.25, 0]);
  assert.deepEqual(vector(official.position), [0, 1.25, 2.3]);
  assert.equal(official.fov, 25);
  assert.equal(official.costumeShopState.zoomRatio, 0);

  const fullBody = getCostumeShopCameraPose("full-body");
  assert.deepEqual(vector(fullBody.target), [0, 0.765, 0]);
  assert.deepEqual(vector(fullBody.position), [0, 0.765, 4.5]);
  assert.equal(fullBody.costumeShopState.zoomRatio, 1);

  const side = getCostumeShopCameraPose("full-body", 90);
  assert.deepEqual(vector(side.target), [0, 0.765, 0]);
  assert.deepEqual(vector(side.position), [4.5, 0.765, 0]);
  assert.equal(side.costumeShopState.cameraRootYawDegrees, 90);

  const legacyCloud = getCostumeShopCameraPose("legacy-cloud");
  assert.deepEqual(vector(legacyCloud.target), [0, 0.46, 0]);
  assert.deepEqual(vector(legacyCloud.position), [0, 0.46, 2.74]);
  assert.equal(legacyCloud.fov, 25);
  assert.equal(legacyCloud.costumeShopState, null);

  const legacyCloudSide = getCostumeShopCameraPose("legacy-cloud", 90);
  assert.deepEqual(vector(legacyCloudSide.target), vector(legacyCloud.target));
  assert.deepEqual(vector(legacyCloudSide.position), [2.74, 0.46, 0]);

  const shifted = shiftCameraPoseRight(fullBody.position, fullBody.target, 1, 1);
  assert.deepEqual(
    vector(shifted.position.clone().sub(fullBody.position)),
    vector(shifted.target.clone().sub(fullBody.target))
  );
});

