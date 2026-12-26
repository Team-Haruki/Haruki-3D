import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { storeTransform } from "../src/engine/gl/sceneOrder.js";
import { UnityConstraintRuntime, applyUnityRuntimeConstraints } from "../src/engine/unityConstraintRuntime.ts";

// ConstraintManager::Update of Unity 6000.0.84f1, checked against the constraint list and the poses of 26 moments.
const rotation = (ownerPath, sourcePath, y, extra = {}) => ({
  type: "rotation", ownerPath, ownerName: ownerPath.split("/").at(-1), enabled: true, active: true, weight: 1,
  rotationAxis: 7, rotationAtRest: { x: 0, y: 0, z: 0 }, rotationOffset: { x: 0, y, z: 0 },
  sources: [{ sourcePath, sourceName: sourcePath.split("/").at(-1), weight: 1 }], ...extra,
});

function graph(...paths) {
  const root = storeTransform(new THREE.Group());
  const nodeByPath = new Map();
  for (const path of paths) {
    const node = storeTransform(new THREE.Object3D());
    node.name = path.split("/").at(-1);
    (nodeByPath.get(path.slice(0, path.lastIndexOf("/"))) ?? root).add(node);
    nodeByPath.set(path, node);
  }
  return { root, nodeByPath };
}
const yaw = node => Math.round(THREE.MathUtils.radToDeg(2 * Math.atan2(node.quaternion.y, node.quaternion.w)));

test("of two constraints on one GameObject the last registered decides, in component order after a reactivation", () => {
  const scene = graph("Head", "Chest", "Head/Hair");
  const constraints = [rotation("Head/Hair", "Chest", 40, { componentIndex: 2 }), rotation("Head/Hair", "Chest", 15, { componentIndex: 1 })];
  const runtime = new UnityConstraintRuntime(scene, { constraints }, 1);
  runtime.update();
  assert.equal(Math.abs(yaw(scene.nodeByPath.get("Head/Hair"))), 15);
  runtime.update(true);
  assert.equal(Math.abs(yaw(scene.nodeByPath.get("Head/Hair"))), 40);
  runtime.update(false);
  assert.equal(Math.abs(yaw(scene.nodeByPath.get("Head/Hair"))), 15);
});

test("a constraint runs after those its sources hang on, wherever it is listed", () => {
  const scene = graph("Target", "A", "B", "B/Child", "C");
  const debug = applyUnityRuntimeConstraints(scene, { constraints: [
    rotation("A", "B/Child", 0), rotation("B", "C", 0), rotation("C", "Target", 30),
  ] }, 1);
  assert.deepEqual(debug.constraints.map(({ ownerName }) => ownerName), ["C", "B", "A"]);
  assert.equal(Math.abs(yaw(scene.nodeByPath.get("A"))), 30);
});
