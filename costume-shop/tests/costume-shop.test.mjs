import assert from "node:assert/strict";
import test from "node:test";
import { COSTUME_SHOP_CAMERA_SETTING } from "../src/costume_shop/modelRenderStudio.ts";
import { ModelRenderStudioCamera } from "../src/costume_shop/modelRenderStudio.ts";
import { UIParts3DCharacterViewer } from "../src/costume_shop/uiParts3DCharacterViewer.ts";
import { costumeShopViewerLayout } from "../src/costume_shop/uiParts3DCharacterViewer.ts";
import {
  ARCHIVE_VIEWER_BACKGROUND,
  ArchiveViewerParticles,
  evaluateAlpha,
  evaluateCurve,
} from "../src/costume_shop/archiveViewerBackground.ts";
import { CostumeShopRenderStudioLights } from "../src/costume_shop/renderStudioLights.ts";
import { unityQuaternionEuler } from "../src/engine/official/sekaiLightComponents.ts";

const f = Math.fround;
const close = (actual, expected, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

function studio() {
  const camera = new ModelRenderStudioCamera();
  camera.initialize(COSTUME_SHOP_CAMERA_SETTING);
  return camera;
}

function yawDegrees(q) {
  const [x, y, z, w] = q;
  return (Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + x * x)) * 180) / Math.PI;
}

test("ModelRenderStudio Initialize starts zoomed in at the top of the move range", () => {
  const camera = studio();
  assert.equal(camera.fieldOfView, 25);
  assert.equal(camera.zoomValue, 0);
  assert.equal(camera.zoomMoveValue, 1);
  assert.equal(camera.zoomDurationRatio, 0);
  assert.deepEqual(camera.cameraLocalPosition, [0, f(1.25), f(2.3)]);
  // Camera under CameraRoot keeps the prefab rotation (a half turn about Y): it looks back at the root axis.
  assert.deepEqual(camera.cameraWorldPosition(), [0, f(1.25), f(2.3)]);
});

test("Zoom clamps to ZoomDuration and moves z and the y range with the ratio", () => {
  const camera = studio();
  camera.zoom(1, 0.5, false);
  assert.equal(camera.zoomValue, f(0.35));
  assert.equal(camera.zoomDurationRatio, 1);
  assert.equal(camera.cameraLocalPosition[2], f(4.5));
  // Bottom and top limits meet at 0.85 when fully zoomed out.
  assert.equal(camera.cameraLocalPosition[1], f(0.85));
  camera.zoom(f(-0.175), 0, false);
  close(camera.zoomDurationRatio, 0.5);
  close(camera.cameraLocalPosition[2], 3.4, 1e-6);
  close(camera.cameraLocalPosition[1], 0.625, 1e-6);
  camera.zoom(-5, 1, false);
  assert.equal(camera.zoomValue, 0);
  assert.equal(camera.cameraLocalPosition[1], f(1.25));
});

test("MoveVertical clamps to the zoom's y range and is disabled when fully zoomed out", () => {
  const camera = studio();
  camera.moveVertical(f(-0.5));
  close(camera.cameraLocalPosition[1], 0.75, 1e-6);
  close(camera.zoomMoveValue, (0.75 - 0.4) / (1.25 - 0.4), 1e-6);
  camera.moveVertical(-5);
  assert.equal(camera.cameraLocalPosition[1], f(0.4));
  assert.equal(camera.zoomMoveValue, 0);
  camera.zoom(1, 0, false);
  const y = camera.cameraLocalPosition[1];
  camera.moveVertical(0.3);
  assert.equal(camera.cameraLocalPosition[1], y);
});

test("Rotate turns CameraRoot about up by -x, only while a model is shown", () => {
  const camera = studio();
  camera.rotate(-90, 0, false);
  assert.deepEqual(camera.cameraRootRotation, [0, 0, 0, 1]);
  camera.rotate(-90, 0, true);
  close(yawDegrees(camera.cameraRootRotation), 90, 1e-4);
  const [x, y, z] = camera.cameraWorldPosition();
  close(x, 2.3, 1e-5);
  close(y, 1.25, 1e-6);
  close(z, 0, 1e-5);
});

test("viewer layout follows the 1920 x 1080 canvas scaler and the prefab offsets", () => {
  const hd = costumeShopViewerLayout(1920, 1080);
  assert.equal(hd.scaleFactor, 1);
  assert.deepEqual(hd.modelTexture, { x: 960 - 583 - 540, y: 0, width: 1080, height: 1080 });
  assert.equal(hd.shadowTexture.x, hd.modelTexture.x + 35);

  // Wider than 16:9: match height.
  const wide = costumeShopViewerLayout(2400, 1080);
  assert.equal(wide.scaleFactor, 1);
  assert.equal(wide.contentWidth, 2400);
  assert.equal(wide.modelTexture.x, 1200 - 583 - 540);

  // 4:3: match width, the canvas grows taller than 1080 and the square fills the screen height.
  const tablet = costumeShopViewerLayout(1440, 1080);
  close(tablet.scaleFactor, 0.75, 1e-6);
  close(tablet.contentHeight, 1440, 1e-3);
  close(tablet.modelTexture.height, 1080, 1e-3);
  close(tablet.modelTexture.x, (960 - 583 - 720) * 0.75, 1e-3);
  close(tablet.shadowTexture.x - tablet.modelTexture.x, 35 * 0.75, 1e-3);
});

function viewer() {
  const camera = studio();
  return { camera, viewer: new UIParts3DCharacterViewer(camera), layout: costumeShopViewerLayout(1920, 1080) };
}

test("a one-finger drag rotates by 0.33 degree per pixel and moves by -0.001 per pixel", () => {
  const { camera, viewer: v, layout } = viewer();
  v.touchBegan(1, 100, 10);
  v.update(layout, true);
  v.touchMoved(1, 200, 10);
  v.update(layout, true);
  close(yawDegrees(camera.cameraRootRotation), 33, 1e-4);
  v.touchMoved(1, 200, 110);
  v.update(layout, true);
  close(camera.cameraLocalPosition[1], 1.25 - 0.1, 1e-6);
  // The drag continues every frame, with a zero delta when the finger rests.
  v.update(layout, true);
  close(yawDegrees(camera.cameraRootRotation), 33, 1e-4);
  v.touchEnded(1, 200, 110);
  v.update(layout, true);
  assert.equal(v.snapshot.touchCount, 0);
});

test("the drag threshold compares distances from the screen origin (game behaviour)", () => {
  const { camera, viewer: v, layout } = viewer();
  // (300, 400) -> (400, 300): 141 px of motion at the same distance from the origin never starts a drag.
  v.touchBegan(1, 300, 400);
  v.update(layout, true);
  v.touchMoved(1, 400, 300);
  v.update(layout, true);
  assert.deepEqual(camera.cameraRootRotation, [0, 0, 0, 1]);
});

test("a press must hit the TapCollider, which is twice as wide after the first release (game behaviour)", () => {
  const { camera, viewer: v, layout } = viewer();
  const right = layout.modelTexture.x + layout.modelTexture.width;
  // Just right of the model texture: missed before any release.
  v.touchBegan(1, right + 100, 10);
  v.update(layout, true);
  assert.equal(v.snapshot.touchCount, 0);
  v.touchEnded(1, right + 100, 10);
  v.update(layout, true);
  // A press on the texture and its release widen the collider by half its width on each side.
  v.touchBegan(2, right - 10, 10);
  v.update(layout, true);
  v.touchEnded(2, right - 10, 10);
  v.update(layout, true);
  assert.equal(v.snapshot.collider, "released");
  v.touchBegan(3, right + 100, 10);
  v.update(layout, true);
  assert.equal(v.snapshot.touchCount, 1);
  v.touchMoved(3, right + 200, 10);
  v.update(layout, true);
  close(yawDegrees(camera.cameraRootRotation), 33, 1e-4);
});

test("pinching zooms by 0.001 per pixel of distance change and recentres when a spread starts", () => {
  const { camera, viewer: v, layout } = viewer();
  camera.zoom(1, 0, false);
  v.touchBegan(1, 100, 300);
  v.touchBegan(2, 300, 300);
  v.update(layout, true);
  // First two-finger frame: previous distance = distance, no zoom.
  assert.equal(camera.zoomValue, f(0.35));
  v.touchMoved(2, 400, 300);
  v.update(layout, true);
  // Spread by 100 px: Zoom(-0.1), recentred on the pinch (y 300 of 1080) weighted by half the old ratio.
  close(camera.zoomValue, 0.25, 1e-6);
  assert.equal(v.snapshot.isZoomIncontinuous, true);
  assert.equal(v.snapshot.currentPinchCenter, 300);
  close(camera.zoomMoveValue, 0 + (300 / 1080 - 0) * 0.5, 1e-6);
  // Pinch in by 50 px: Zoom(+0.05) and the recentring stops.
  v.touchMoved(2, 350, 300);
  v.update(layout, true);
  close(camera.zoomValue, 0.3, 1e-6);
  assert.equal(v.snapshot.isZoomIncontinuous, false);
  // Changes under 0.1 px are ignored.
  v.touchMoved(2, 350.05, 300);
  v.update(layout, true);
  close(camera.zoomValue, 0.3, 1e-6);
});

// Archive viewer background (CostumeShop archive particles).

const tri = ARCHIVE_VIEWER_BACKGROUND.tri;
const flare = ARCHIVE_VIEWER_BACKGROUND.flare;

test("the archive viewer curves evaluate the prefab keys", () => {
  assert.equal(evaluateCurve(tri.sizeCurve, 0), tri.sizeCurve[0][1]);
  assert.equal(evaluateCurve(tri.sizeCurve, 1), 1);
  assert.equal(evaluateCurve(tri.sizeCurve, 2), 1);
  // Hermite with slopes (0, 0.35263) between 0.18178 and 1: s = 0.5 -> (v0 + v1) / 2 + (0 - 0.35263) / 8.
  assert.ok(Math.abs(evaluateCurve(tri.sizeCurve, 0.5) - ((tri.sizeCurve[0][1] + 1) / 2 - tri.sizeCurve[1][2] / 8)) < 1e-12);
  assert.ok(Math.abs(evaluateCurve(flare.sizeCurve, flare.sizeCurve[1][0]) - flare.sizeCurve[1][1]) < 1e-12);
  assert.equal(evaluateAlpha(tri.alphaKeys, 0), 0);
  assert.equal(evaluateAlpha(tri.alphaKeys, 0.5), 1);
  assert.equal(evaluateAlpha(tri.alphaKeys, 1), 0);
  assert.ok(Math.abs(evaluateAlpha(flare.alphaKeys, flare.alphaKeys[1][0] / 2) - 0.5) < 1e-12);
});

test("tri_02 bursts radially out of the cone ring at the prefab rate", () => {
  const p = new ArchiveViewerParticles(7);
  for (let i = 0; i < 300; i++) p.step(1 / 60);
  // 8 / s for 5 s (nobody has died yet: lifetime >= 6 s); the summed 1/60 steps may stop just short.
  assert.ok(p.tri.length === 39 || p.tri.length === 40, String(p.tri.length));
  const inner = tri.radius * (1 - tri.radiusThickness);
  for (const particle of p.tri) {
    const speed = Math.hypot(particle.vx, particle.vy);
    assert.ok(speed >= tri.speed[0] && speed <= tri.speed[1]);
    // Radial: the position is the direction times (spawn radius + speed * age), spawn radius in the annulus.
    const r = Math.hypot(particle.x, particle.y);
    const spawn = r - speed * particle.age;
    assert.ok(spawn >= inner - 1e-9 && spawn <= tri.radius + 1e-9, String(spawn));
    assert.ok(Math.abs(particle.x * particle.vy - particle.y * particle.vx) < 1e-9);
    assert.ok(particle.startSize >= tri.size[0] && particle.startSize <= tri.size[1]);
    assert.ok(particle.lifetime >= tri.lifetime[0] && particle.lifetime <= tri.lifetime[1]);
    assert.ok(Number.isInteger(particle.frame) && particle.frame >= 0 && particle.frame < 4);
    assert.ok(Math.abs(particle.angularVelocity[2]) <= -tri.angularVelocityZ[0]);
  }
  // Steady state: about rate * mean lifetime alive, nobody past its lifetime.
  for (let i = 0; i < 1200; i++) p.step(1 / 60);
  assert.ok(p.tri.length >= 48 && p.tri.length <= 56, String(p.tri.length));
  assert.ok(p.tri.every((particle) => particle.age < particle.lifetime));
});

test("prewarm runs one tri_02 loop and starts the flare loop at play", () => {
  const p = new ArchiveViewerParticles(3);
  p.prewarm();
  assert.equal(p.flareAge, 0);
  assert.ok(p.tri.length >= 46 && p.tri.length <= 48, String(p.tri.length));
  p.step(2);
  assert.equal(p.flareAge, 2);
  p.step(4);
  assert.ok(Math.abs(p.flareAge - 1) < 1e-12);
});

test("the archive viewer particles are deterministic per seed", () => {
  const a = new ArchiveViewerParticles(3);
  const b = new ArchiveViewerParticles(3);
  a.prewarm();
  b.prewarm();
  assert.deepEqual(a.tri, b.tri);
  const c = new ArchiveViewerParticles(4);
  c.prewarm();
  assert.notDeepEqual(a.tri, c.tri);
});

// Studio lights.
test("studio rig reproduces the captured CostumeShop light globals", () => {
  const rig = new CostumeShopRenderStudioLights();
  // The capture was taken after a small view drag: CameraRoot yaw about -2.45 degrees.
  rig.setCameraRoot(unityQuaternionEuler(0, -2.4497, 0), [0, 0, 0]);
  rig.update();
  const g = rig.globals;
  const dir = g.get("_SekaiDirectionalLight");
  [0.71274465, 0.25881904, 0.65192622].forEach((v, i) => close(dir[i], v, 5e-5));
  const rim = Array.from(g.get("_SekaiRimLightArray")).slice(0, 3);
  [-0.83312511, -0.34202015, 0.43465474].forEach((v, i) => close(rim[i], v, 5e-5));
  assert.deepEqual(Array.from(g.get("_SekaiRimLightFactor")).slice(0, 4), [7, 0, 0.0010000000474974513, 1]);
  assert.deepEqual(Array.from(g.get("_SekaiRimLightColorArray")).slice(0, 4), [0.5, 0.5, 0.5, 1]);
  assert.deepEqual(Array.from(g.get("_SekaiCharacterAmbientLightColorArray")).slice(0, 4), [0.5, 0.5, 0.5, 1]);
  assert.equal(g.get("_SekaiShadowThreshold"), 0.40625);
  assert.deepEqual(g.get("_SekaiShadowColor"), [1, 1, 1, 1]);
  assert.equal(g.maximumLOD, 300);
  assert.deepEqual(g.get("_SekaiFogFactor"), [Math.fround(300 / 299), Math.fround(1 / 299), 0, 0]);
  assert.equal(g.get("_SekaiGlobalSpotLightEnabled"), undefined);
  assert.equal(rig.directional.characterDirectionalLightData.shadowTexWeight, 1);
});
