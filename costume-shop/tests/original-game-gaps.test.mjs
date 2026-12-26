import assert from "node:assert/strict";
import test from "node:test";
import { resolveOfficialShaderName } from "../src/engine/official/installOfficialCharacter.ts";
import { loadTextureAsset, ownerOf } from "../src/unity/partBuilder.ts";

// Parts the game ships in an unusual form, found by building the parts of every region's lists.

function bundleWith(...files) {
  const container = files.map((first, i) => ({ first, second: { asset: i } }));
  return { name: "bundle", assetBundle: { m_Container: container }, local: (asset) => ({ classId: 28, file: files[asset] }) };
}

test("a texture stored twice under one name is the first of the two (body 0029/03)", () => {
  const bundle = bundleWith("body/03/tex_body_c.png", "body/03/tex_body_h.png", "body/03/tex_body_h.tga");
  assert.equal(loadTextureAsset(bundle, "tex_body_H").file, "body/03/tex_body_h.png");
  assert.throws(() => loadTextureAsset(bundle, "tex_body_S"), /no texture named tex_body_S/);
});

test("a space around a stored texture's name does not hide it (accessory 0217/a03/01)", () => {
  assert.equal(loadTextureAsset(bundleWith("a03/01/tex_acc_h .png"), "tex_acc_H").file, "a03/01/tex_acc_h .png");
});

test("a renderer's mesh or material may be in another part's bundle (body 2226/ladies_m)", () => {
  const other = { name: "ladies_l" };
  const bundle = { name: "ladies_m", externalCab: (file) => ["CAB-ladies-l", "unity default resources"][file - 1] ?? null };
  const resolve = (cab) => (cab === "CAB-ladies-l" ? other : null);
  assert.equal(ownerOf(bundle, { m_FileID: 1, m_PathID: 5n }, resolve), other);
  assert.equal(ownerOf(bundle, { m_FileID: 0, m_PathID: 5n }, resolve), bundle);
  assert.equal(ownerOf(bundle, { m_FileID: 2, m_PathID: 5n }, resolve), null);
  assert.equal(ownerOf(bundle, { m_FileID: 0, m_PathID: 0n }, resolve), null);
});

test("the outfits with a Toon-v3 of their own are drawn with Toon-v3; another unknown shader is an error", () => {
  for (const shaderKey of ["ref:0:386020542970438533", "ref:1:-6530960266454228934"]) {
    assert.equal(resolveOfficialShaderName({ shaderKey }), "Sekai/Live/Character/Toon-v3");
  }
  assert.throws(() => resolveOfficialShaderName({ shaderKey: "ref:1:42" }), /unknown character shader reference ref:1:42/);
});
