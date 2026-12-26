import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { UnityPrefabSpringRuntime } from "../src/engine/unityPrefabSpringRuntimeAdapter.ts";

test("shared wind provider advances inside each official GetForceOnBone call", () => {
  const root = new THREE.Group();
  const wind = addNode(root, "wind");
  const boneA = addNode(root, "boneA");
  const boneB = addNode(root, "boneB");
  wind.rotation.y = 0.2;

  const extension = makeWindRuntimeExtension();
  // Keep the per-bone phase signal above Unity's near-parallel rotation cutoff.
  extension.pjskSpringBone.runtimeUnitySetup.managers[0].forceProviders[0].raw.weight = 20;
  const runtime = UnityPrefabSpringRuntime.fromPjskRuntimeExtension(extension, root);

  assert.ok(runtime);
  runtime.update(0.125);

  assert.ok(boneA.quaternion.angleTo(new THREE.Quaternion()) > 1e-6);
  assert.ok(boneB.quaternion.angleTo(new THREE.Quaternion()) > 1e-6);
  assert.ok(boneA.quaternion.angleTo(boneB.quaternion) > 1e-6);
});

test("active late-update wind also advances per manager bone", () => {
  const root = new THREE.Group();
  addNode(root, "wind");
  const boneA = addNode(root, "boneA");
  const boneB = addNode(root, "boneB");
  const extension = makeWindRuntimeExtension();
  extension.pjskSpringBone.runtimeUnitySetup.managers[0].forceProviders[0].raw.isActive = true;
  extension.pjskSpringBone.runtimeUnitySetup.managers[0].forceProviders[0].raw.weight = 20;

  const runtime = UnityPrefabSpringRuntime.fromPjskRuntimeExtension(extension, root);

  assert.ok(runtime);
  runtime.update(0.125);
  assert.ok(boneA.quaternion.angleTo(new THREE.Quaternion()) > 1e-6);
  assert.ok(boneA.quaternion.angleTo(boneB.quaternion) > 1e-6);
});

test("spring reset preserves serialized local bone scale", () => {
  const root = new THREE.Group();
  addNode(root, "wind");
  const boneA = addNode(root, "boneA");
  addNode(root, "boneB");
  boneA.scale.set(1.2, 0.9, 1.1);

  const runtime = UnityPrefabSpringRuntime.fromPjskRuntimeExtension(
    makeWindRuntimeExtension(),
    root
  );

  assert.ok(runtime);
  boneA.scale.setScalar(2);
  runtime.resetPose();
  assert.deepEqual(boneA.scale.toArray(), [1.2, 0.9, 1.1]);
});

function makeWindRuntimeExtension() {
  return {
    pjskSpringBone: {
      runtimeUnitySetup: {
        version: "0414",
        prefabGraphs: [{
          transforms: [
            transform(1, "boneA"),
            transform(2, "boneB"),
            transform(3, "wind"),
          ],
        }],
        managers: [{
          pathId: 100,
          nodeName: "shared-wind-manager",
          automaticUpdates: true,
          isSumOfForcesOnBone: true,
          simulationFrameRate: 60,
          rawGravity: { x: 0, y: 0, z: 0 },
          bonePathIds: [10, 20],
          forceProviders: [{
            sourcePathId: 500,
            scriptName: "WindVolumeOneSelf",
            nodePath: "wind",
            springManagerPathId: 100,
            raw: {
              m_Enabled: true,
              isActive: false,
              weight: 1,
              strength: 1,
              period: 1,
              currentTime: 0,
              spinPeriod: 0,
              amplitude: 0.5,
              peakDistance: 1,
            },
          }],
        }],
        bones: [
          springBone(10, "boneA"),
          springBone(20, "boneB"),
        ],
      },
    },
  };
}

function transform(pathId, transformPath) {
  return {
    pathId,
    name: transformPath,
    transformPath,
    childPathIds: [],
    localPosition: { x: 0, y: 0, z: 0 },
  };
}

function springBone(pathId, nodePath) {
  return {
    pathId,
    nodeName: nodePath,
    nodePath,
    rawStiffnessForce: 0,
    rawDragForce: 0,
    rawWindInfluence: 1,
    rawSpringForce: { x: 0, y: 0, z: 0 },
  };
}

function addNode(root, name) {
  const node = new THREE.Group();
  node.name = name;
  root.add(node);
  return node;
}
