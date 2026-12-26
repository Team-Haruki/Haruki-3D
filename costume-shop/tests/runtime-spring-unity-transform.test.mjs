import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { computeUtjLocalRotation } from "../src/engine/utjSpringBoneRuntime.ts";
import { UnityPrefabSpringRuntime } from "../src/engine/unityPrefabSpringRuntimeAdapter.ts";
import { checkLocalSphereCollisionAndReact } from "../src/engine/utjSpringBoneRuntime.ts";

// Unity 2022.3.62f2 Transform.rotation oracle, nonuniform parent scale (2,1,.5).
// Unlike matrix decomposition, Unity composes the hierarchy's local quaternions.
const UNITY_ROTATION = [0.11964727193117142, 0.25785890221595766, 0.1324305683374405, 0.9495553970336914];
const vector = value => new THREE.Vector3(value.x, value.y, value.z);

test("SpringBone preserves Unity FromToRotation's near-parallel identity branch", () => {
  // Unity 2022.3.62f2 API sweep: 0.07 degrees is identity; 0.09 is not.
  const cases = [
    { target: [0.9999992251396179, 0.0012217301409691572, 0], rotation: [0, 0, 0, 1] },
    { target: [0.9999987483024597, 0.00157079566270113, 0], rotation: [0, 0, 0.0007853981805965304, 0.9999997019767761] },
  ];
  for (const row of cases) {
    const actual = computeUtjLocalRotation(new THREE.Vector3(), new THREE.Vector3(...row.target),
      new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Vector3(1, 0, 0));
    const expected = new THREE.Quaternion(...row.rotation).normalize();
    assert.ok(actual.toArray().every((value, i) => Math.abs(value - expected.toArray()[i]) < 1e-7));
  }
});

test("SpringBone retains both native cutoff branches after float32 normalization", () => {
  // Unity parses float32 arguments and normalizes them again inside the API.
  // Rounding just the unnormalized dot product chooses the wrong branch.
  const from = new THREE.Vector3(.9823489909004899, .1718866516019779, .07379321837302918);
  const to = new THREE.Vector3(.9825313747844168, .1714027388004474, .0724789534689161);
  const actual = computeUtjLocalRotation(new THREE.Vector3(), to,
    new THREE.Quaternion(), new THREE.Quaternion(), from);
  assert.deepEqual(actual.toArray(), [0, 0, 0, 1]);
  const other = computeUtjLocalRotation(new THREE.Vector3(),
    new THREE.Vector3(.9966714358464652, .05255198556864512, -.06232445571794574),
    new THREE.Quaternion(), new THREE.Quaternion(),
    new THREE.Vector3(.9966529478898056, .05161222858626568, -.06339620905795057));
  const expected = new THREE.Quaternion(.000057446202845312655, -.0005346686812117696,
    .0004678295226767659, .9999997615814209).normalize();
  assert.ok(other.clone().normalize().angleTo(expected) < 1e-6, "the other side of the cutoff must still rotate");
});

function fixture() {
  const root = new THREE.Group();
  root.scale.set(2, 1, .5);
  const parent = new THREE.Group();
  parent.name = "parent";
  parent.quaternion.set(.1196472663, .2578588953, .1324305474, .9495554075).normalize();
  root.add(parent);
  const bone = new THREE.Group(); bone.name = "spring"; parent.add(bone);
  const tail = new THREE.Group(); tail.name = "tail"; tail.position.set(.1, .03, 0); bone.add(tail);
  const setup = {
    version: "0414",
    prefabGraphs: [{ transforms: [
      { pathId: 1, name: "spring", transformPath: "parent/spring", childPathIds: [2] },
      { pathId: 2, name: "tail", transformPath: "parent/spring/tail", parentPathId: 1, childPathIds: [] },
    ] }],
    managers: [{ pathId: 100, automaticUpdates: true, simulationFrameRate: 60, dynamicRatio: 1,
      enableAngleLimits: true, enableLengthLimits: false, enableCollision: false,
      rawGravity: { x: 0, y: 0, z: 0 }, bonePathIds: [10] }],
    bones: [{ pathId: 10, nodeName: "spring", nodePath: "parent/spring", pivotNodeName: "parent", pivotNodePath: "parent", rawStiffnessForce: 0,
      rawDragForce: .4, rawSpringForce: { x: 0, y: 0, z: 0 }, hitRadius: .01,
      rawAngleLimits: { y: { active: true, min: -30, max: 30 } } }],
  };
  return { root, parent, bone, tail, setup };
}
function step({ root, setup }) {
  const runtime = UnityPrefabSpringRuntime.fromPjskRuntimeExtension({ pjskSpringBone: { runtimeUnitySetup: setup } }, root);
  assert.ok(runtime);
  runtime.setTraceBoneFilters(["spring"]);
  runtime.update(1 / 60);
  return runtime.getTraceSnapshot().events[0];
}
