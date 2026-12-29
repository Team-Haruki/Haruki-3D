import assert from "node:assert/strict";
import test from "node:test";
import { DataUtils } from "three";

import { OriginalBundleStore } from "../src/unity/originalBundleStore.ts";
import { gameResource, MESH_FILE, partMesh } from "../src/unity/gameResources.ts";
import { decodePixels, fractionToHalf } from "../src/unity/textureDecoding.ts";
import { createOriginalTexture, decodeTexturePayloadRgba8 } from "../src/unity/originalTextures.ts";
import { hairClasses } from "../src/original/hairRecolor.ts";
import { hairWork } from "../src/original/hairWork.ts";
import table from "../src/unity/gameMeshes.json";

test("the built-in meshes are asked for once, and only for a bundle that names their file", async () => {
  let asked = 0, broken = true;
  const store = new OriginalBundleStore({
    catalog: async () => { throw new Error("not read"); },
    bundle: async () => { throw new Error("not read"); },
    gameMeshes: async () => { asked++; if (broken) throw new Error("offline"); return new TextEncoder().encode(JSON.stringify(table)); },
  });
  const cube = { m_FileID: 1, m_PathID: 10202n };
  const part = (...files) => ({ externalFiles: files, externalCab: (file) => files[file - 1] ?? null, local: () => null });

  await store.loadGameMeshes(part("cab-1", "unity_builtin_extra"));
  assert.equal(asked, 0);
  assert.equal(partMesh(part(MESH_FILE), cube).pathId, 10202n);
  assert.throws(() => partMesh(part(MESH_FILE), cube).read(), /built-in mesh 10202 has not been loaded/);

  // Two parts at once share one request, also a failed one; after that it is asked for again.
  const both = () => Promise.allSettled([store.loadGameMeshes(part("cab-1", MESH_FILE)), store.loadGameMeshes(part(MESH_FILE))]);
  assert.deepEqual((await both()).map(({ status }) => status), ["rejected", "rejected"]);
  assert.equal(asked, 1);
  broken = false;
  assert.deepEqual((await both()).map(({ status }) => status), ["fulfilled", "fulfilled"]);
  await store.loadGameMeshes(part(MESH_FILE));
  assert.equal(asked, 2);
  const mesh = partMesh(part(MESH_FILE), cube).read();
  assert.equal(mesh.m_Name, "Cube");
  assert.deepEqual(mesh.m_IndexBuffer, new Uint8Array(Buffer.from(table[10202].m_IndexBuffer, "base64")));
  assert.equal(typeof mesh.m_StreamData.offset, "bigint");
  assert.equal(gameResource("Unity Default Resources").object(10202n).read(), mesh);
});

test("RGB565 becomes the half floats three.js makes of its fractions", async () => {
  for (const most of [31, 63]) {
    for (let i = 0; i <= most; i++) assert.equal(fractionToHalf(i / most), DataUtils.toHalfFloat(i / most), `${i}/${most}`);
  }
  // Red 31, green 32, blue 1.
  const payload = { name: "t", width: 1, height: 1, format: 7, data: Uint8Array.of(0x01, 0xfc) };
  const [level] = await decodePixels(payload);
  assert.deepEqual([...level.data], [31 / 31, 32 / 63, 1 / 31, 1].map((value) => DataUtils.toHalfFloat(value)));
  assert.deepEqual([...await decodeTexturePayloadRgba8(payload)], [255, 130, 8, 255]);
  const texture = await createOriginalTexture(payload, { nativeAstc: false });
  assert.deepEqual([...texture.image.data], [...level.data]);
});

test("an uncompressed texture needs no decoder: its channels are put in order", async () => {
  const payload = { name: "t", width: 1, height: 1, format: 5, data: Uint8Array.of(4, 1, 2, 3) }; // ARGB32
  assert.deepEqual([...await decodeTexturePayloadRgba8(payload)], [1, 2, 3, 4]);
  const texture = await createOriginalTexture(payload, { nativeAstc: false });
  assert.deepEqual([...texture.image.data], [1, 2, 3, 4]);
});

test("shader/live is read only for a host that asks what the bundles hold", async () => {
  const bundles = { part: ["shader/live", "common"], common: [], "shader/live": [] };
  const read = (name) => ({ cabName: `cab-${name}`, size: 1, name, objects: [], assetBundle: { m_Dependencies: bundles[name], m_PreloadTable: [], m_Container: [] } });
  const unityFs = () => Uint8Array.of(0x55, 0x6e, 0x69, 0x74, 0x79, 0x46, 0x53, 0x00);
  const load = async (more) => {
    const asked = [];
    const info = { version: "1", bundles: Object.fromEntries(Object.keys(bundles).map((bundleName) => [bundleName, { bundleName }])) };
    await new OriginalBundleStore({
      catalog: async () => new TextEncoder().encode(JSON.stringify(info)),
      bundle: async ({ bundleName }) => { asked.push(bundleName); return unityFs(); },
      gameMeshes: async () => { throw new Error("not read"); },
      ...more,
    }, undefined, read).load("part");
    return asked;
  };
  assert.deepEqual(await load({}), ["part", "common"]);
  assert.deepEqual(await load({ onBundleIndex: () => {} }), ["part", "shader/live", "common"]);
});

test("a hair is recoloured with the given tones, its skin with the wearer's, its ornaments not at all", async () => {
  const size = 8, pixels = (at) => {
    const data = new Uint8Array(size * size * 4).fill(255);
    for (let i = 0; i < size * size; i++) data.set(at(i % size, Math.floor(i / size)), i * 4);
    return { width: size, height: size, data };
  };
  const mask = (at) => Uint8Array.from({ length: size * size }, (_, i) => Number(at(i % size, Math.floor(i / size))));
  const hair = mask((x) => x < 6), face = mask((x) => x >= 6);
  // Dark and main tone in rows; the right columns are skin, the first texel is an ornament.
  const donor = pixels((x, y) => x + y === 0 ? [240, 230, 40] : x >= 6 ? [250, 220, 200] : y < 3 ? [20, 20, 90] : [60, 60, 180]);
  const palette = pixels((x, y) => x >= 6 ? [230, 190, 170] : y < 3 ? [110, 20, 20] : [220, 70, 70]);
  const [tones, none] = await hairWork("hairTonesOf", [{ image: palette, classes: hairClasses(palette, hair, null) }, { image: palette, classes: new Uint8Array(size * size) }]);
  assert.equal(none, null);
  const [red] = await hairWork("recolorHair", {
    donor, donorValue: null, donorMask: hair, ornaments: mask((x, y) => x + y === 0), targets: [tones], palette, donorSkin: face, paletteSkin: face,
  });
  const near = (x, y, to) => to.forEach((v, c) => assert.ok(Math.abs(red[(y * size + x) * 4 + c] - v) <= 3, `${x},${y} is not ${to}`));
  near(1, 0, [110, 20, 20]);
  near(1, 7, [220, 70, 70]);
  near(7, 7, [230, 190, 170]);
  assert.deepEqual([...red.slice(0, 4)], [240, 230, 40, 255]);
  assert.equal(donor.data[(7 * size + 1) * 4], 60, "the donor's own pixels stay");
});
