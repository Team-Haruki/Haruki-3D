import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { UnityPrefabSpringRuntime } from "../src/engine/unityPrefabSpringRuntimeAdapter.ts";

// One hair bone whose tip starts on its limit target, pulled down by gravity.
function setup(target, enableLengthLimits) {
  const root = new THREE.Group();
  const records = [];
  const add = (id, name, parent, path, position = [0, 0, 0]) => {
    const node = new THREE.Group();
    node.name = name;
    node.position.fromArray(position);
    node.userData.pjskTransformPath = path;
    parent.add(node);
    records.push({ pathId: id, name, transformPath: path, childPathIds: [] });
  };
  add(1, "Neck", root, "Neck");
  const neck = root.children[0];
  add(2, "hair", neck, "Neck/hair");
  add(3, "hair_end", neck.children[0], "Neck/hair/hair_end", [-0.1, 0, 0]);
  add(4, "hair_target", neck, "Neck/hair_target", [-0.1, 0, 0]);
  records[0].childPathIds = [2, 4];
  records[1].childPathIds = [3];
  const runtime = UnityPrefabSpringRuntime.fromPjskRuntimeExtension({ pjskSpringBone: { runtimeUnitySetup: {
    version: "0414",
    prefabGraphs: [{ transforms: records, monoBehaviours: [{ pathId: 10, scriptName: "SekaiSpringBone", transformPath: "Neck/hair" }] }],
    managers: [{ pathId: 100, nodePath: "Neck", bonePathIds: [], simulationFrameRate: 60, enableLengthLimits,
      rawGravity: { x: 0, y: -9.8, z: 0 }, enableCollision: false }],
    bones: [{ pathId: 10, nodePath: "Neck/hair", nodeName: "hair", rawStiffnessForce: 0, rawDragForce: 0.4,
      rawSpringForce: { x: 0, y: 0, z: 0 }, rawSpringConstant: 300, lengthLimitTargets: [target] }],
  } } }, root);
  for (let frame = 0; frame < 30; frame++) runtime.update(1 / 60);
  return runtime.bones[0].state.currTipPos.y;
}

test("a spring bone's length limits hold its tip at the targets the part builder names", () => {
  // The reference as original/partSpring.ts writes it, and as the older runtime setups did.
  const builder = { name: "hair_target", path: "Neck/hair_target", pathId: 4 };
  const older = { nodeName: "hair_target", nodePath: "Neck/hair_target", sourcePathId: 4 };
  const free = setup(builder, false);
  const held = setup(builder, true);
  assert.ok(free < -0.05, `without the manager's switch the tip falls (${free})`);
  assert.ok(held > free / 2, `the target holds the tip (${held}, free ${free})`);
  assert.equal(setup(older, true), held);
});
