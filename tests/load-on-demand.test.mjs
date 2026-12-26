import assert from "node:assert/strict";
import test from "node:test";
import { DataUtils } from "three";

import { OriginalBundleStore } from "../src/unity/originalBundleStore.ts";
import { gameResource, MESH_FILE, partMesh } from "../src/unity/gameResources.ts";
import { decodePixels, fractionToHalf } from "../src/unity/textureDecoding.ts";
import { createOriginalTexture, decodeTexturePayloadRgba8 } from "../src/unity/originalTextures.ts";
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
