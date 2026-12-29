import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { HAIR_TONE, hairBases, hairClasses, hairTones, rasterizeUvMask, recolorHairAtlases } from "../src/original/hairRecolor.ts";
import { fitHairToFace } from "../src/original/borrowedHair.ts";
import { findHairOrnaments, ornamentMask } from "../src/original/hairOrnaments.ts";
import { normalizeHarukiRenderRecipe } from "../src/kernel/renderRecipe.ts";

const image = (width, height, fill) => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...fill(i % width, Math.floor(i / width)), 255], i * 4);
  return { width, height, data };
};

test("a mesh's UV triangles cover their texels", () => {
  // One triangle over the lower-left half of a 4 x 4 texture (v = 0 at the first row).
  const mask = rasterizeUvMask(4, 4, new Float32Array([0, 0, 1, 0, 0, 1]), [0, 1, 2]);
  assert.equal(mask[0], 1);
  assert.equal(mask[15], 0);
});

const sum = (px) => px[0] + px[1] + px[2];

// The value texture as the game paints it: blue 0 on the darker tone, 128 on the main one.
const valueOf = (width, height, isDark) => image(width, height, (x, y) => [0, 0, isDark(x, y) ? 0 : 128]);
const everywhere = (n) => new Uint8Array(n).fill(1);
const recolored = (donor, donorValue, to) => {
  const [out] = recolorHairAtlases(donor, hairBases(donor, hairClasses(donor, everywhere(donor.width * donor.height), donorValue)), [to]);
  return (x, y) => Array.from(out.slice((y * donor.width + x) * 4, (y * donor.width + x) * 4 + 3));
};
// Wearer: a dark navy under layer and a lighter navy main tone, and a red streak of the main tone.
const NAVY = { dark: [30, 35, 60], main: [70, 90, 140] };
const wearer = image(32, 32, (x, y) => (x < 12 ? NAVY.dark : y > 28 ? [220, 60, 60] : NAVY.main));
const wearerTones = () => hairTones(wearer, hairClasses(wearer, everywhere(1024), valueOf(32, 32, (x) => x < 12)));
const close = (a, b, by, message) => { for (let c = 0; c < 3; c++) assert.ok(Math.abs(a[c] - b[c]) <= by, `${message}: ${a} ~ ${b}`); };

test("the value texture tells the hair's two painted tones apart, lightness does without one", () => {
  const donor = image(8, 8, (x) => (x < 3 ? [90, 90, 90] : [200, 200, 200]));
  const value = image(8, 8, (x, y) => [0, 0, y === 7 ? 255 : x < 5 ? 0 : 128]);
  const classes = hairClasses(donor, everywhere(64), value);
  assert.deepEqual([classes[0], classes[4], classes[6], classes[7 * 8]], [HAIR_TONE.dark, HAIR_TONE.dark, HAIR_TONE.main, HAIR_TONE.none]);
  const guessed = hairClasses(donor, everywhere(64), null);
  assert.deepEqual([guessed[0], guessed[4]], [HAIR_TONE.dark, HAIR_TONE.main]);
});

test("recolouring gives the borrowed hair exactly the wearer's two flat colours, its lines stay", () => {
  const to = wearerTones();
  // Light grey hair, its main tone with a step of noise, a dark line and a glaring white strand.
  const isDark = (x) => x < 12;
  const donor = image(32, 32, (x, y) => (isDark(x) ? [150, 150, 150] : x === 20 ? [110, 110, 110] : x === 26 ? [255, 255, 255] : [200 + (y % 2), 200 + (y % 2), 200 + (y % 2)]));
  const at = recolored(donor, valueOf(32, 32, isDark), to);
  close(at(5, 10), NAVY.dark, 2, "the darker tone");
  close(at(16, 10), NAVY.main, 2, "the main tone");
  close(at(16, 10), at(16, 11), 1, "noise does not grow");
  assert.ok(sum(at(20, 10)) < sum(at(16, 10)) - 60, "the line stays darker");
  assert.ok(sum(at(26, 10)) - sum(at(16, 10)) < 30, "nothing shines brighter than the wearer's highlights");
});

test("a borrowed hair's own dyes go: a gradient, a second half, a thin strand of it", () => {
  const to = wearerTones();
  const isDark = (x) => x < 24;
  // Yellow roots run into pink tips over rows 20 - 100; right of column 50 a dark purple half; a yellow strand in it.
  const mix = (a, b, y) => a.map((v, c) => Math.round(v + (b[c] - v) * Math.min(1, Math.max(0, (y - 20) / 80))));
  const donor = image(80, 128, (x, y) => (x >= 50 && !(x === 60 && y > 10) ? [93, 87, 129]
    : isDark(x) ? mix([200, 160, 70], [190, 90, 130], y) : mix([250, 230, 140], [245, 160, 190], y)));
  const at = recolored(donor, valueOf(80, 128, isDark), to);
  for (const [x, y, name] of [[35, 5, "roots"], [35, 60, "middle"], [35, 120, "tips"], [55, 32, "the other half"]]) close(at(x, y), NAVY.main, 8, name);
  for (const y of [5, 60, 120]) close(at(8, y), NAVY.dark, 8, "the darker tone");
  assert.ok(sum(at(60, 40)) - sum(at(55, 40)) < 30, "the strand does not shine out");
});

// A cap of a sphere around the origin (y up), open below 100 degrees from its top.
const capSkin = (radius, turn = 0) => {
  const positions = [], triangles = [], around = 24;
  for (let t = 0; t <= 100; t += 10) for (let p = 0; p < around; p++) {
    const th = ((t + turn) * Math.PI) / 180, ph = ((p + turn / 10) * 2 * Math.PI) / around;
    positions.push(radius * Math.sin(th) * Math.sin(ph), radius * Math.cos(th), radius * Math.sin(th) * Math.cos(ph));
  }
  for (let r = 0; r < 10; r++) for (let p = 0; p < around; p++) {
    const a = r * around + p, b = r * around + ((p + 1) % around);
    triangles.push(a, a + around, b, a + around, b + around, b);
  }
  return { positions: Float32Array.from(positions), triangles };
};

test("a borrowed hair moves with the wearer's face, not along the donor's own edge", () => {
  const donor = capSkin(0.05), face = capSkin(0.054, 3);
  // Hair over the top, hair on the donor's edge, hair far below.
  const edge = [0, -0.0087, 0.0492];
  const hair = Float32Array.from([0, 0.056, 0, ...edge, 0, -0.1, 0]);
  const fitted = fitHairToFace(hair, face, donor, new THREE.Vector3());
  assert.ok(fitted[1] - 0.056 > 0.003 && fitted[1] - 0.056 < 0.0045, `hair moves out by the faces' 4 mm (${fitted[1]})`);
  assert.deepEqual(Array.from(fitted.slice(3)), Array.from(hair.slice(3)), "the other hair stays");
  const near = fitHairToFace(Float32Array.from([0, 0.041, 0.041]), donor, face, new THREE.Vector3());
  const moved = 0.058 - Math.hypot(near[1], near[2]);
  assert.ok(moved > 0.0025 && moved < 0.0045, `hair follows a smaller face (${moved})`);
});

test("a recipe may borrow another character's hair", () => {
  const base = { roleId: "5:idol", bodyCostume3dId: 10, headCostume3dId: 105, hairCostume3dId: 205 };
  assert.equal(normalizeHarukiRenderRecipe(base).hairFromCharacterId, null);
  assert.equal(normalizeHarukiRenderRecipe({ ...base, hairFromCharacterId: 6 }).hairFromCharacterId, 6);
  assert.equal(normalizeHarukiRenderRecipe({ ...base, hairFromCharacterId: 6 }).hairFromCostume3dId, null);
  assert.equal(normalizeHarukiRenderRecipe({ ...base, hairFromCharacterId: 6, hairFromCostume3dId: 612 }).hairFromCostume3dId, 612);
  assert.equal(normalizeHarukiRenderRecipe({ ...base, hairFromCostume3dId: 612 }).hairFromCostume3dId, null);
  const borrowed = normalizeHarukiRenderRecipe({ ...base, headCostume3dId: 109, headFromCharacterId: 9, bodyCostume3dId: 18, bodyFromCharacterId: 9 });
  assert.equal(borrowed.headFromCharacterId, 9);
  assert.equal(borrowed.bodyFromCharacterId, 9);
  assert.equal(normalizeHarukiRenderRecipe(base).bodyFromCharacterId, null);
  assert.throws(() => normalizeHarukiRenderRecipe({ ...base, bodyFromCharacterId: -1 }), /bodyFromCharacterId/);
  assert.equal(borrowed.bodyFromUnit, null);
  assert.equal(normalizeHarukiRenderRecipe({ ...base, bodyFromCharacterId: 21, bodyFromUnit: "light_sound" }).bodyFromUnit, "light_sound");
  assert.equal(normalizeHarukiRenderRecipe({ ...base, bodyFromUnit: "light_sound" }).bodyFromUnit, null);
  assert.throws(() => normalizeHarukiRenderRecipe({ ...base, bodyFromCharacterId: 21, bodyFromUnit: "a b" }), /bodyFromUnit/);
  assert.equal(borrowed.bodyFromCostume3dId, null);
  assert.equal(normalizeHarukiRenderRecipe({ ...base, bodyFromCharacterId: 1, bodyFromCostume3dId: 301 }).bodyFromCostume3dId, 301);
  assert.equal(normalizeHarukiRenderRecipe({ ...base, bodyFromCostume3dId: 301 }).bodyFromCostume3dId, null);
  assert.throws(() => normalizeHarukiRenderRecipe({ ...base, bodyFromCharacterId: 1, bodyFromCostume3dId: 0 }), /bodyFromCostume3dId/);
  assert.throws(() => normalizeHarukiRenderRecipe({ ...base, hairFromCharacterId: 0 }), /hairFromCharacterId/);
});

test("the forehead's hair shadow is redrawn under the borrowed hair", async () => {
  const { hairCylinderMap, hairMapRows, paintHairShadow } = await import("../src/original/faceHairShadow.ts");
  const frame = { center: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), across: new THREE.Vector3(1, 0, 0), front: new THREE.Vector3(0, 0, 1) };
  // A 16 x 4 forehead: column x at angle (x - 7.5) * 0.05 rad, row y at height 0.02 + 0.004 y, 5 cm from the axis.
  // Its own painted shadow covers it all (so the shadow is full strength at every height).
  const W = 16, H = 4;
  const skin = [255, 245, 235], shade = [240, 180, 200];
  const color = { ...image(W, H, () => shade) }, shadow = image(W, H, () => shade);
  const faceAt = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const angle = (x - 7.5) * 0.05;
      faceAt.set([0.05 * Math.sin(angle), 0.02 + 0.004 * y, 0.05 * Math.cos(angle)], (y * W + x) * 3);
    }
  }
  // The borrowed hair: a sheet 6 cm out over the left half (angles -0.5 .. 0), heights 0 .. 0.1.
  const at = (angle, h) => [0.06 * Math.sin(angle), h, 0.06 * Math.cos(angle)];
  const hair = new Float32Array([...at(-0.5, 0), ...at(0, 0), ...at(0, 0.1), ...at(-0.5, 0.1)]);
  const h0 = 0, rows = hairMapRows(0, 0.1);
  const hairMap = hairCylinderMap(frame, hair, [0, 1, 2, 0, 2, 3], h0, rows);
  const out = paintHairShadow({ color, shadow, skin, frame, faceAt, region: new Uint8Array(W * H).fill(1), hairMap, h0, rows });
  const px = (x, y) => Array.from(out.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
  const close = (got, want, message) => assert.ok(got.every((v, c) => Math.abs(v - want[c]) <= 2), `${message}: ${got} vs ${want}`);
  // Well above the hair's lowest edge (row 0, where the shadow starts just above it and fades in): full shadow.
  close(px(1, 3), shade, "under the hair: the shadow colour");
  close(px(4, 3), shade, "under the hair");
  const lowest = px(1, 0);
  assert.ok(lowest[1] > shade[1] + 4, `at the hair's lowest edge the shadow has not set in yet (${lowest})`);
  close(px(14, 1), skin, "uncovered forehead: the skin colour (the face's own bang shadow is gone)");
  close(px(11, 2), skin, "uncovered forehead");
  const edge = px(8, 1);
  assert.ok(edge[1] > shade[1] && edge[1] < skin[1], "the edge is soft");
});

test("a face's outer skin edge moves onto the donor face's, its middle stays", async () => {
  const { conformFaceEdge, outerEdge } = await import("../src/original/faceConform.ts");
  // A 9 x 9 grid sheet 5 cm in front of the centre, half-width `half`, two triangles per cell.
  const sheet = (half) => {
    const positions = [], triangles = [];
    for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) positions.push(((x - 4) / 4) * half, ((y - 4) / 4) * half, 0.05);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = y * 9 + x;
      triangles.push(i, i + 1, i + 10, i, i + 10, i + 9);
    }
    return { positions: Float32Array.from(positions), triangles };
  };
  const face = sheet(0.03), donor = sheet(0.036);
  assert.equal(outerEdge(face).length, 32);
  const frame = { center: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), across: new THREE.Vector3(1, 0, 0), front: new THREE.Vector3(0, 0, 1) };
  const out = conformFaceEdge(face.positions, face, donor, frame);
  const corner = 8 * 9 + 8, middle = 4 * 9 + 4;
  const reach = Math.max(Math.abs(out[corner * 3]), Math.abs(out[corner * 3 + 1]));
  assert.ok(Math.abs(reach - 0.036) < 0.001, `the edge lands on the donor's edge (${reach})`);
  assert.deepEqual(Array.from(out.slice(middle * 3, middle * 3 + 3)), Array.from(face.positions.slice(middle * 3, middle * 3 + 3)), "the middle (3 cm in) stays");
});

test("the face's neck opening, where the body joins, stays while the edge above it moves", async () => {
  const { conformFaceEdge } = await import("../src/original/faceConform.ts");
  // A 17 x 17 grid sheet (0.5 cm cells, 8 cm across) with one cell left open near its lower side: the neck's opening.
  const sheet = (half, hole) => {
    const positions = [], triangles = [];
    for (let y = 0; y < 17; y++) for (let x = 0; x < 17; x++) positions.push(((x - 8) / 8) * half, ((y - 8) / 8) * half, 0.05 + (y - 8) / 800);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      if (hole && x === 14 && y === 2) continue;
      const i = y * 17 + x;
      triangles.push(i, i + 1, i + 18, i, i + 18, i + 17);
    }
    return { positions: Float32Array.from(positions), triangles };
  };
  const face = sheet(0.04, true), donor = sheet(0.046, false);
  // The frame's centre 1.7 cm above the sheet's and level with the opening, which runs around the head's axis and 4.2-4.7 cm
  // below the centre, 0.5 cm in from the side, whose edge above moves.
  const frame = { center: new THREE.Vector3(0, 0.017, 0.043), up: new THREE.Vector3(0, 1, 0), across: new THREE.Vector3(1, 0, 0), front: new THREE.Vector3(0, 0, 1) };
  const out = conformFaceEdge(face.positions, face, donor, frame);
  for (const i of [2 * 17 + 14, 2 * 17 + 15, 3 * 17 + 14, 3 * 17 + 15]) {
    assert.deepEqual(Array.from(out.slice(i * 3, i * 3 + 3)), Array.from(face.positions.slice(i * 3, i * 3 + 3)), `opening vertex ${i} stays`);
  }
  const top = 16 * 17 + 16;
  assert.ok(Math.abs(out[top * 3] - face.positions[top * 3]) > 0.003, "the edge above still moves");
});

// A grid sheet of 1 cm cells in the plane z = 0.05, columns x0..x1 and rows y0..y1 (cm).
const gridSkin = (x0, x1, y0, y1, bend = () => 0) => {
  const positions = [], triangles = [], w = x1 - x0 + 1;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) positions.push(x / 100, y / 100, 0.05 + bend(x, y));
  for (let y = 0; y < y1 - y0; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x;
    triangles.push(i, i + 1, i + w + 1, i, i + w + 1, i + w);
  }
  return { positions: Float32Array.from(positions), triangles };
};

test("the donor's skin past the wearer's edge fills in, the rest stays out", async () => {
  const { uncoveredSkin } = await import("../src/original/faceConform.ts");
  const face = gridSkin(-4, 4, 0, 4), donor = gridSkin(-4, 4, -2, 4);
  const { positions, triangles } = uncoveredSkin(face, donor);
  assert.equal(triangles.length / 3, 2 * 8 * 2, "the two rows below the wearer's edge");
  const rows = new Set(triangles.map((i) => Math.round(donor.positions[i * 3 + 1] * 100)));
  assert.deepEqual([...rows].sort(), [-1, -2, 0].sort());
  for (const i of new Set(triangles)) for (let c = 0; c < 3; c++) {
    assert.ok(Math.abs(positions[i * 3 + c] - donor.positions[i * 3 + c]) < 1e-6, "on the edge and past it the skin lies as the donor's");
  }
  assert.equal(uncoveredSkin(donor, face).triangles.length, 0, "a wearer who has all of it gets none");
});

test("a skin's ears come apart from it, a mark on their patch of the atlas does not", async () => {
  const { splitEars } = await import("../src/original/faceConform.ts");
  const skin = gridSkin(-8, 8, -5, 5);
  const at = (x, y) => (y + 5) * 17 + x + 8;
  const mask = new Uint8Array(skin.positions.length / 3);
  for (const side of [-1, 1]) for (let x = 5; x <= 7; x++) for (let y = -1; y <= 1; y++) mask[at(side * x, y)] = 1;
  // The mark by the eye.
  for (const [x, y] of [[2, 3], [3, 3], [3, 4]]) mask[at(x, y)] = 1;
  const frame = { center: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), across: new THREE.Vector3(1, 0, 0), front: new THREE.Vector3(0, 0, 1) };
  const { ears, others, around, joint } = splitEars(skin, mask, frame);
  assert.equal(ears.length / 3, 2 * 4 * 2, "two ears of 2 x 2 cells");
  assert.equal(ears.length + others.length, skin.triangles.length);
  assert.ok(others.includes(at(2, 3)) && !ears.includes(at(2, 3)), "the mark stays");
  assert.deepEqual([...joint].sort((a, b) => a - b), [...new Set(ears)].filter((i) => i !== at(6, 0) && i !== at(-6, 0)).sort((a, b) => a - b), "the ears' rims join");
  for (let t = 0; t < around.length; t += 3) assert.ok(around.slice(t, t + 3).some((i) => joint.has(i)));
});

test("a triangle the conformed face turned over leaves its place to the donor's skin", async () => {
  const { uncoveredSkin, unturnedTriangles } = await import("../src/original/faceConform.ts");
  const face = gridSkin(-4, 4, 0, 4);
  assert.equal(unturnedTriangles(face.positions, face.positions, face.triangles).length, face.triangles.length);
  const moved = face.positions.slice();
  // The lower corner (0, 0) goes past its neighbours' far side.
  moved[4 * 3 + 1] = 0.015;
  const kept = unturnedTriangles(face.positions, moved, face.triangles);
  assert.ok(kept.length < face.triangles.length, "the turned triangles go");
  const filled = uncoveredSkin({ positions: moved, triangles: kept }, face, face);
  assert.ok(filled.triangles.includes(4), "the donor's skin around the point comes in");
});

test("the mouth's opening is not taken for the neck's when the face has no skin at the nape", async () => {
  const { conformFaceEdge } = await import("../src/original/faceConform.ts");
  // One open cell in front of the head's axis, as low as a neck: the skin around it moves like any other.
  const open = (skin) => ({ ...skin, triangles: skin.triangles.filter((_, k) => Math.floor(k / 6) !== 3) });
  const face = open(gridSkin(-4, 4, -5, 4)), donor = gridSkin(-4, 4, -5, 4);
  for (let i = 0; i < donor.positions.length; i += 3) donor.positions[i] *= 1.1;
  const frame = { center: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), across: new THREE.Vector3(1, 0, 0), front: new THREE.Vector3(0, 0, 1) };
  const out = conformFaceEdge(face.positions, face, donor, frame);
  const corner = 0;
  assert.ok(Math.abs(out[corner * 3] - donor.positions[corner * 3]) < 0.001, "the outer edge reaches the donor's");
});

test("a borrowed outfit's painted skin takes the wearer's skin colours, its cloth stays", async () => {
  const { recolorSkin } = await import("../src/original/skinRecolor.ts");
  const hex = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const mafuyu = { default: "#feefe0", shadow1: "#efafbb", shadow2: "#e07889" };
  const haruka = { default: "#fff5e8", shadow1: "#f4b6cd", shadow2: "#e982a5" };
  // Texels: Mafuyu's lit skin, her shadow, her deep shadow, black cloth, red cloth.
  const colours = [hex(mafuyu.default), hex(mafuyu.shadow1), hex(mafuyu.shadow2), [30, 30, 32], [200, 30, 40]];
  const img = image(5, 1, (x) => colours[x]);
  const out = recolorSkin(img, mafuyu, haruka);
  const at = (x) => Array.from(out.slice(x * 4, x * 4 + 3));
  const close = (got, want) => got.every((v, c) => Math.abs(v - want[c]) <= 2);
  assert.ok(close(at(0), hex(haruka.default)), `lit skin ${at(0)}`);
  assert.ok(close(at(1), hex(haruka.shadow1)), `shadow ${at(1)}`);
  assert.ok(close(at(2), hex(haruka.shadow2)), `deep shadow ${at(2)}`);
  assert.deepEqual(at(3), [30, 30, 32]);
  assert.deepEqual(at(4), [200, 30, 40]);
});

// A tube of quads around the y axis (radius r, from y0 to y1) on the texture rectangle [u0, v0, u1, v1]; `closed` at its top.
const tube = (r, y0, y1, [u0, v0, u1, v1], { closed = false, x = 0 } = {}) => {
  const positions = [], uv = [], indices = [], n = 8;
  for (let row = 0; row < 2; row++) for (let k = 0; k <= n; k++) {
    const a = (k % n) / n * 2 * Math.PI, s = row && closed ? 0 : r;
    positions.push(x + s * Math.cos(a), row ? y1 : y0, s * Math.sin(a));
    uv.push(u0 + (u1 - u0) * k / n, row ? v1 : v0);
  }
  for (let k = 0; k < n; k++) indices.push(k, k + 1, k + n + 1, k + 1, k + n + 2, k + n + 1);
  return { positions, uv, indices };
};
const meshOf = (...parts) => {
  const positions = [], uv = [], indices = [];
  for (const part of parts) {
    const from = positions.length / 3;
    positions.push(...part.positions); uv.push(...part.uv); indices.push(...part.indices.map((i) => i + from));
  }
  return { positions, uv0: new Float32Array(uv), submeshes: [{ indices }] };
};

test("ornaments in a Hair mesh are told from its hair by shape and colour", () => {
  // The atlas in quarters: brown hair, red, brown again, and red once more.
  const BROWN = [120, 80, 60], RED = [220, 40, 60];
  const atlas = image(64, 64, (x, y) => ((x < 32) === (y < 32) ? BROWN : RED));
  const hair = tube(0.02, 0, 0.3, [0, 0, 0.5, 0.5], { closed: true });
  const quarter = { red: [0.6, 0.1, 0.9, 0.2], brown: [0.6, 0.6, 0.9, 0.7], red2: [0.1, 0.6, 0.4, 0.7] };
  const found = (...parts) => {
    const [{ ornaments, hair: rest }] = findHairOrnaments(atlas, null, [meshOf(hair, ...parts)]);
    assert.equal(ornaments.length + rest.length, meshOf(hair, ...parts).submeshes[0].indices.length);
    return ornaments.length / 3;
  };
  // On the hair's rim, joined to it: ties (open at both ends) and strands (closed at the tip).
  assert.equal(found(tube(0.02, 0, -0.01, quarter.red)), 16, "a tie in a colour of its own");
  assert.equal(found(tube(0.02, 0, -0.01, quarter.brown)), 0, "a tie of hair");
  assert.equal(found(tube(0.02, 0, -0.03, quarter.red, { closed: true })), 0, "a dyed strand");
  assert.equal(found(tube(0.02, 0, -0.2, quarter.red)), 0, "a long dyed strand cut open");
  // Apart from the hair.
  assert.equal(found(tube(0.004, 0, 0.004, quarter.red, { closed: true, x: 0.2 })), 16, "a small ornament");
  assert.equal(found(tube(0.004, 0, 0.004, quarter.brown, { closed: true, x: 0.2 })), 0, "a small lock of hair");
});

test("a clip marked in the value texture is an ornament in any shape and colour", () => {
  const atlas = image(64, 64, () => [120, 80, 60]);
  const value = image(64, 64, (x) => [0, 0, x < 32 ? 128 : 148]);
  const strand = (at) => tube(0.02, 0, -0.03, at, { closed: true });
  const hair = tube(0.02, 0, 0.3, [0, 0, 0.5, 0.5], { closed: true });
  const count = (at) => findHairOrnaments(atlas, value, [meshOf(hair, strand(at))])[0].ornaments.length / 3;
  assert.deepEqual([count([0.6, 0.1, 0.9, 0.4]), count([0.1, 0.6, 0.4, 0.9])], [16, 0]);
});

test("the ornaments' mask has a margin that stops at the hair", () => {
  const square = (x0, x1) => [[x0, 8], [x1, 8], [x1, 24], [x0, 8], [x1, 24], [x0, 24]].flatMap(([x, y]) => [x / 32, y / 32]);
  const parts = [{ uv0: new Float32Array([...square(8, 16), ...square(17, 28)]), ornaments: [0, 1, 2, 3, 4, 5], hair: [6, 7, 8, 9, 10, 11] }];
  const mask = ornamentMask(parts, 32, 32), row = Array.from(mask.slice(12 * 32, 13 * 32), (v) => (v ? 1 : 0)).join("");
  assert.equal(row, "00000" + "1".repeat(12) + "0".repeat(15));
  assert.equal(ornamentMask([{ ...parts[0], ornaments: [] }], 32, 32), null);
});
