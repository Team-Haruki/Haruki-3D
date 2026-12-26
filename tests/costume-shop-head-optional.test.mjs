import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import {
  HeadOptionalStage,
  assertHarukiPartDisplay,
  collectHeadOptionalMeshes,
  findHeadOptionalRoot,
  headOptionalCameraPose,
  measureMeshBoundingSphere,
} from "../src/costume_shop/headOptionalDisplay.ts";

// characterRoot > Head (rotated, at head height) > a03 > optional > Acc (the head_optional mesh), plus the head's own
// "Acc" mesh (partKind Head) that must stay with the character.
function character({ boneOutside = false } = {}) {
  const root = new THREE.Group();
  const head = new THREE.Object3D();
  head.name = "Head";
  head.position.set(0.02, 1.4, 0.01);
  head.quaternion.setFromEuler(new THREE.Euler(0.3, -0.5, 0.1));
  root.add(head);
  const attach = new THREE.Object3D();
  attach.name = "a03";
  attach.position.set(0, 0.05, 0.08);
  head.add(attach);
  const optional = new THREE.Object3D();
  optional.name = "optional";
  optional.userData.pjskTransformPath = "optional";
  optional.position.set(0.01, 0, 0.02);
  attach.add(optional);
  const accessory = boneOutside
    ? skinnedMesh(head)
    : new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.04).translate(0.03, 0.01, 0), new THREE.MeshBasicMaterial());
  accessory.name = "Acc";
  accessory.userData = { pjskNativeUnityMesh: true, pjskPartKind: "Accessory" };
  optional.add(accessory);
  const headAccessory = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial());
  headAccessory.name = "Acc";
  headAccessory.userData = { pjskNativeUnityMesh: true, pjskPartKind: "Head" };
  head.add(headAccessory);
  root.updateMatrixWorld(true);
  return { root, attach, optional, accessory };
}

function skinnedMesh(outsideBone) {
  const geometry = new THREE.BoxGeometry(0.2, 0.1, 0.04);
  const count = geometry.getAttribute("position").count;
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(new Float32Array(count * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  mesh.bind(new THREE.Skeleton([outsideBone]));
  return mesh;
}

test("only head_optional meshes (partKind Accessory) are collected, not the head's own accessory", () => {
  const { root, accessory } = character();
  assert.deepEqual(collectHeadOptionalMeshes(root), [accessory]);
});

test("the stage takes the accessory off the head, centred at the origin with its worn orientation", () => {
  const { root, attach, optional, accessory } = character();
  const wornQuaternion = accessory.getWorldQuaternion(new THREE.Quaternion());
  const wornRadius = measureMeshBoundingSphere([accessory]).radius;
  const stage = new HeadOptionalStage();

  assert.equal(stage.detach(root), true);
  assert.equal(stage.root, optional);
  assert.equal(optional.parent, stage.group);
  const sphere = measureMeshBoundingSphere([accessory]);
  assert.ok(sphere.center.length() < 1e-9, `centre ${sphere.center.toArray()}`);
  assert.ok(Math.abs(sphere.radius - wornRadius) < 1e-9);
  assert.ok(Math.abs(stage.radius - wornRadius) < 1e-9);
  assert.ok(accessory.getWorldQuaternion(new THREE.Quaternion()).angleTo(wornQuaternion) < 1e-9);

  // Moving the character no longer moves the accessory.
  root.position.set(3, 0, 0);
  root.updateMatrixWorld(true);
  assert.ok(measureMeshBoundingSphere([accessory]).center.length() < 1e-9);

  stage.reattach();
  assert.equal(stage.root, null);
  assert.equal(optional.parent, attach);
  assert.deepEqual(optional.position.toArray(), [0.01, 0, 0.02]);
  assert.deepEqual(optional.quaternion.toArray(), [0, 0, 0, 1]);
});

test("there is nothing to take when the character has no head accessory or it is skinned outside its prefab", () => {
  const stage = new HeadOptionalStage();
  const bare = character();
  bare.optional.remove(bare.accessory);
  assert.equal(stage.detach(bare.root), false);
  assert.equal(stage.root, null);

  const outside = character({ boneOutside: true });
  assert.equal(findHeadOptionalRoot(collectHeadOptionalMeshes(outside.root)), null);
  assert.equal(stage.detach(outside.root), false);
  assert.equal(outside.optional.parent, outside.attach);
});

test("the camera fits the accessory in the narrower field of view on the view yaw", () => {
  const center = new THREE.Vector3(0, 0, 0);
  const front = headOptionalCameraPose(center, 0.1, 0, 30, 0.5);
  const halfHorizontal = Math.atan(Math.tan(THREE.MathUtils.degToRad(15)) * 0.5);
  assert.ok(Math.abs(front.distance - (0.1 * 1.2) / Math.sin(halfHorizontal)) < 1e-9);
  assert.ok(Math.abs(front.position.x) < 1e-9 && front.position.z > 0);

  const side = headOptionalCameraPose(center, 0.1, 90, 30, 2);
  assert.ok(Math.abs(side.distance - (0.1 * 1.2) / Math.sin(THREE.MathUtils.degToRad(15))) < 1e-9);
  assert.ok(Math.abs(side.position.x - side.distance) < 1e-9 && Math.abs(side.position.z) < 1e-9);
});

test("part display values are validated", () => {
  assertHarukiPartDisplay("all");
  assertHarukiPartDisplay("head_optional");
  assert.throws(() => assertHarukiPartDisplay("accessory"), /part display must be one of/);
});

// --- Head accessory loaded alone ({ kind: "head_optional" }) ---

import { composeHeadOptionalOnlyAsset } from "../src/parts/runtimePartComposer.ts";
import { buildUnityPartPrefabSourceGraph, installUnityRuntimeNativeMeshes } from "../src/engine/unityPrefabRuntime.ts";
import { isHarukiHeadOptionalRecipe, normalizeHarukiHeadOptionalRecipe } from "../src/kernel/renderRecipe.ts";

function accessoryRuntime() {
  const quad = {
    partKind: "Accessory",
    meshPath: "optional/Acc",
    meshName: "Acc",
    rendererPathId: 30,
    rendererTransformPathId: 2,
    rendererTransformPath: "optional/Acc",
    bonePathIds: [],
    bonePaths: [],
    submeshes: [{ slotIndex: 0, materialKey: "0:9", materialName: "acc", start: 0, count: 6, indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }],
    positions: new Float32Array([0, 0, 0, 0.1, 0, 0, 0.1, 0.1, 0, 0, 0.1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    tangents: new Float32Array(0),
    uv0: new Float32Array(8),
    uv1: new Float32Array(0),
    uv2: new Float32Array(0),
    morphTargets: [],
  };
  return {
    version: "original-1",
    packagePath: "original/head_optional/character/head_optional/0019/a03",
    part: { costume3dId: 11129, partType: "head_optional", characterId: 21, unit: "piapro", name: "acc" },
    springBone: {
      prefabGraph: {
        transforms: [
          { pathId: 1, name: "optional", transformPath: "optional", parentPathId: null, childPathIds: [2], localPosition: { X: 0.3, Y: 1.2, Z: 0 }, localRotation: { x: 0, y: 0.7071068, z: 0, w: 0.7071068 }, localScale: { X: 1, Y: 1, Z: 1 } },
          { pathId: 2, name: "Acc", transformPath: "optional/Acc", parentPathId: 1, childPathIds: [], localPosition: { X: 0, Y: 0, Z: 0 }, localRotation: { x: 0, y: 0, z: 0, w: 1 }, localScale: { X: 1, Y: 1, Z: 1 } },
        ],
        monoBehaviours: [],
      },
    },
    nativeMeshes: { version: "0414", meshes: [quad, { ...quad, rendererTransformPath: "elsewhere/Acc", rendererTransformPathId: 99 }] },
    materialSlots: [{ part: "head_optional", meshName: "Acc", slotIndex: 0, materialKey: "0:9", rawMaterial: { textureProperties: [{ name: "_MainTex", uri: "original:cab:5" }] } }],
    warnings: [],
  };
}

test("an accessory composes on its own: prefab root 'optional' unmounted, only its renderers and materials", () => {
  const role = { roleId: 21, characterId: 21, unit: "piapro", characterHeightMeters: 1.58, skinColors: { default: "#fff", shadow1: "#eee", shadow2: "#ddd" } };
  const asset = composeHeadOptionalOnlyAsset({ runtime: accessoryRuntime(), role });

  assert.equal(asset.characterHeightMeters, 1.58);
  assert.equal(asset.characterId, 21);
  assert.deepEqual(asset.skinColors, role.skinColors);
  assert.deepEqual(asset.materialSlots.map((slot) => slot.materialKey), ["0:9"]);
  const setup = asset.runtimeExtension.pjskSpringBone.runtimeUnitySetup;
  assert.equal(setup.prefabGraphs.length, 1);
  const root = setup.prefabGraphs[0].transforms.find((t) => t.transformPath === "optional");
  assert.equal(root.parentPathId, null);
  assert.deepEqual(root.localPosition, { X: 0, Y: 0, Z: 0 });
  assert.deepEqual(root.localRotation, { x: 0, y: 0, z: 0, w: 1 });
  assert.deepEqual(asset.runtimeExtension.nativeMeshes.meshes.map((m) => m.rendererTransformPath), ["optional/Acc"]);
  assert.equal(setup.bones.length + setup.managers.length + setup.constraintSetup.constraints.length, 0);

  // The engine's single-part graph and mesh install take it as is.
  const graph = buildUnityPartPrefabSourceGraph(asset.runtimeExtension);
  assert.equal(graph.headRoot, null);
  const installed = installUnityRuntimeNativeMeshes(graph, asset.runtimeExtension);
  assert.equal(installed.error, null);
  assert.equal(installed.meshCount, 1);
  const meshes = collectHeadOptionalMeshes(graph.root);
  assert.equal(meshes.length, 1);
  assert.equal(findHeadOptionalRoot(meshes)?.userData.pjskTransformPath, "optional");
});

test("only head_optional parts compose alone", () => {
  const runtime = accessoryRuntime();
  runtime.part.partType = "body";
  assert.throws(() => composeHeadOptionalOnlyAsset({ runtime, role: null }), /not a head_optional part/);
});

test("head accessory recipes are recognised and validated", () => {
  assert.equal(isHarukiHeadOptionalRecipe({ kind: "head_optional", roleId: "21:piapro", headOptionalCostume3dId: 1 }), true);
  assert.equal(isHarukiHeadOptionalRecipe({ roleId: "21:piapro", bodyCostume3dId: 1, headCostume3dId: 2, hairCostume3dId: 3 }), false);
  assert.deepEqual(
    normalizeHarukiHeadOptionalRecipe({ kind: "head_optional", roleId: " 21:piapro ", headOptionalCostume3dId: 11129 }),
    { kind: "head_optional", roleId: "21:piapro", headOptionalCostume3dId: 11129 }
  );
  assert.throws(() => normalizeHarukiHeadOptionalRecipe({ kind: "head_optional", roleId: "21:piapro", headOptionalCostume3dId: 0 }), /positive integer/);
  assert.throws(() => normalizeHarukiHeadOptionalRecipe({ kind: "head_optional", roleId: "x y", headOptionalCostume3dId: 1 }), /roleId/);
});
