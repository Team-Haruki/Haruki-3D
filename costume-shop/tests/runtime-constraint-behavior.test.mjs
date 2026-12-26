import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { storeTransform } from "../src/engine/gl/sceneOrder.js";
import { applyUnityRuntimeConstraints } from "../src/engine/unityConstraintRuntime.ts";

// Engine nodes are Unity transforms mirrored in x.
function node(name, parent, unityPosition) {
  const n = storeTransform(new THREE.Object3D());
  n.name = name;
  n.position.set(-unityPosition[0], unityPosition[1], unityPosition[2]);
  parent?.add(n);
  return n;
}

test("PositionConstraint: weighted source midpoint in the parent space + translation offset, blended from rest by weight", () => {
  const root = node("body", null, [0, 0, 0]);
  const hip = node("Hip", root, [0, 1, 0]);
  // Engine +90 deg about z = Unity -90 deg about z (the mirror negates the y / z quaternion parts).
  hip.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  const left = node("Left_Knee", root, [0.1, 0.5, 0.1]);
  const right = node("Right_Knee", root, [-0.1, 0.5, 0.3]);
  const collider = node("CL_ThighSphereCollider", hip, [0.15, 0, 0]);
  const nodeByPath = new Map([["body/Hip", hip], ["body/Left_Knee", left], ["body/Right_Knee", right], ["body/Hip/CL_ThighSphereCollider", collider]]);
  const debug = applyUnityRuntimeConstraints({ root, nodeByPath }, {
    constraints: [{
      type: "position",
      ownerPath: "body/Hip/CL_ThighSphereCollider",
      ownerName: "CL_ThighSphereCollider",
      enabled: true,
      active: true,
      weight: 0.5,
      translationAxis: 7,
      translationAtRest: { x: 0.15, y: 0, z: 0 },
      translationOffset: { x: -0.1, y: 0, z: 0 },
      sources: [
        { sourcePath: "body/Left_Knee", sourceName: "Left_Knee", weight: 1 },
        { sourcePath: "body/Right_Knee", sourceName: "Right_Knee", weight: 1 },
      ],
    }],
  }, 1);
  assert.equal(debug.constraints[0].status, "applied");
  // Unity: midpoint (0, 0.5, 0.2), relative to Hip (0, -0.5, 0.2); in Hip space (-90 deg about z) (0.5, 0, 0.2);
  // + offset (-0.1, 0, 0) = (0.4, 0, 0.2); lerp from rest (0.15, 0, 0) by 0.5 = (0.275, 0, 0.1).
  const unity = [-collider.position.x, collider.position.y, collider.position.z];
  [0.275, 0, 0.1].forEach((v, i) => assert.ok(Math.abs(unity[i] - v) < 1e-6, `${i}: ${unity[i]} vs ${v}`));
});
