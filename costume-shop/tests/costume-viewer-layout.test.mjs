import assert from "node:assert/strict";
import test from "node:test";
import { archiveCostumeViewerLayout } from "../src/costume_shop/uiParts3DCharacterViewer.ts";
import { planStudioSupersample } from "../src/engine/previewSupersampler.ts";

test("the archive viewer shows the studio texture as a centred square as high as the canvas, its shadow 35 units right", () => {
  const layout = archiveCostumeViewerLayout(735, 822);
  assert.deepEqual(layout.modelTexture, { x: Math.round((735 - 822) / 2), y: 0, width: 822, height: 822 });
  assert.equal(layout.shadowTexture.x - layout.modelTexture.x, 35 * (822 / 647.28));
  // On the pixel grid even when the free width is odd.
  assert.ok(Number.isInteger(archiveCostumeViewerLayout(558, 723).modelTexture.x));
});

test("the studio texture renders at twice the square's pixels, up to 2048", () => {
  assert.deepEqual(planStudioSupersample(722), { side: 722, targetSide: 1444, footprint: 2 });
  assert.deepEqual(planStudioSupersample(364), { side: 364, targetSide: 728, footprint: 2 });
  const large = planStudioSupersample(1233);
  assert.equal(large.targetSide, 2048);
  assert.equal(large.footprint, 2048 / 1233);
});
