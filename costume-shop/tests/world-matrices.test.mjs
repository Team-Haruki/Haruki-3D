import test from "node:test";
import assert from "node:assert/strict";
import * as cached from "three";
import { fixMatrix, storeTransform, updateSceneMatrixWorld, updateSkeleton } from "../src/engine/gl/sceneOrder.js";
// three.js's own code, untouched by sceneOrder.js.
const plain = await import(new URL("../node_modules/three/build/three.core.js?plain", import.meta.url));

function random(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

// The same random edits and refreshes on two copies of a graph, one per three.js.
function run(seed, steps) {
  const next = random(seed), pick = list => list[Math.floor(next() * list.length)];
  const pairs = [], stored = new Set();
  const manual = k => pairs.some(p => !p[k].matrixAutoUpdate);
  const make = () => {
    const kind = next();
    const pair = [plain, cached].map(three => {
      if (kind < .08) return new three.PerspectiveCamera(40, 1, .1, 10);
      if (kind < .2) {
        const mesh = new three.SkinnedMesh(new three.BufferGeometry(), new three.MeshBasicMaterial());
        if (kind > .17) mesh.bindMode = three.DetachedBindMode;
        return mesh;
      }
      return kind < .4 ? new three.Group() : kind < .5 ? new three.Bone() : new three.Object3D();
    });
    if (kind >= .08 && next() < .7) stored.add(storeTransform(pair[1]));
    else if (kind >= .08 && next() < .5) { stored.add(fixMatrix(pair[1])); pair[0].matrixAutoUpdate = false; }
    pairs.push(pair);
    return pair;
  };
  const scene = make();
  while (scene[0].isCamera || scene[0].isSkinnedMesh) { pairs.length = 0; scene.splice(0, 2, ...make()); }
  pairs.length = 0; pairs.push(scene);
  const within = (node, of) => { for (; node; node = node.parent) if (node === of) return true; return false; };
  for (let i = 0; i < 60; i++) { const parent = pick(pairs), child = make(); for (const k of [0, 1]) parent[k].add(child[k]); }
  const moveTo = pairs.map(() => null);
  for (let step = 0; step < steps; step++) {
    const pair = pick(pairs), what = next(), a = next() * 4 - 2, b = next(), c = next() * 2 - 1;
    const op = what < .3 ? "move" : what < .4 ? "turn" : what < .45 ? "back" : what < .5 ? "scale" : what < .54 ? "reparent" :
      what < .6 ? "manual" : what < .7 ? "position" : what < .8 ? "chain" : what < .85 ? "below" : what < .9 ? "sub" : what < .94 ? "forced" : "scene";
    const target = op === "reparent" ? pick(pairs) : null;
    if (op === "manual" && stored.has(pair[1])) continue;
    if (target && (within(target[0], pair[0]) || pair === scene)) continue;
    [plain, cached].forEach((three, k) => {
      const node = pair[k];
      if (op === "move") { if (!k) moveTo[pairs.indexOf(pair)] = node.position.clone(); node.position.set(a, b, c); }
      else if (op === "back") { const old = moveTo[pairs.indexOf(pair)]; if (old) node.position.set(old.x, old.y, old.z); }
      else if (op === "turn") { if (b < .5) node.quaternion.set(a, b, c, 1).normalize(); else node.rotation.y = a; }
      else if (op === "scale") node.scale.set(1 + a * .1, b + .5, c);
      else if (op === "reparent") target[k].add(node);
      else if (op === "manual") {
        node.matrixAutoUpdate = b > .3;
        if (!node.matrixAutoUpdate) { node.matrix.makeTranslation(a, b, c); // Without the flag three.js still takes the matrix in a scene walk that reaches it through automatic nodes.
          let quiet = true;
          for (let up = node.parent; up; up = up.parent) quiet &&= up.matrixAutoUpdate;
          if (a > 0 || !quiet || node === scene[k]) node.matrixWorldNeedsUpdate = true;
          else if (b < .1) { if (k) updateSceneMatrixWorld(scene[k]); else scene[k].updateMatrixWorld(); } }
      }
      else if (op === "position") node.getWorldPosition(new three.Vector3());
      else if (op === "chain") node.updateWorldMatrix(b > .3, false);
      else if (op === "below") node.updateWorldMatrix(b > .3, true);
      // Without force three.js leaves a matrix set by hand behind its parent; the cache does not.
      else if (op === "sub") node.updateMatrixWorld(manual(k));
      else if (op === "forced") node.updateMatrixWorld(true);
      else if (k) updateSceneMatrixWorld(scene[k], manual(k));
      else scene[k].updateMatrixWorld(manual(k));
    });
    for (const [p, q] of pairs) {
      assert.ok(p.quaternion.x === q.quaternion.x && p.rotation.x === q.rotation.x && p.rotation.y === q.rotation.y && p.scale.z === q.scale.z);
      for (const key of ["matrix", "matrixWorld", ...(op === "scene" ? ["bindMatrixInverse"] : []), ...(p.isCamera ? ["matrixWorldInverse"] : [])]) {
        if (!p[key]) continue;
        for (let i = 0; i < 16; i++) if (!Object.is(p[key].elements[i] + 0, q[key].elements[i] + 0)) {
          assert.fail(`seed ${seed} step ${step} ${op}: ${key}[${i}] of a ${p.type} is ${q[key].elements[i]}, three.js has ${p[key].elements[i]}`);
        }
      }
    }
  }
}

test("world matrices computed only on change equal three.js's own after every refresh", { timeout: 60000 }, () => {
  for (let seed = 1; seed <= 150; seed++) run(seed, 400);
});

test("the skeleton kernel writes three.js's bone matrices", () => {
  const next = random(7), bones = [plain, cached].map(three => {
    const list = Array.from({ length: 40 }, (_, i) => { const b = new three.Bone(); return three === cached && i % 5 ? storeTransform(b) : b; });
    list.forEach((b, i) => { if (i) list[(i * 7) % i].add(b); });
    return list;
  });
  const pose = () => bones[0].forEach((b, i) => {
    if (next() < .4) return;
    b.position.set(next(), next(), -next()); b.quaternion.set(next(), next(), next(), next()).normalize(); b.scale.setScalar(.5 + next());
    bones[1][i].position.set(b.position.x, b.position.y, b.position.z); bones[1][i].scale.setScalar(b.scale.x);
    bones[1][i].quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
  });
  pose();
  bones[0][0].updateMatrixWorld(); updateSceneMatrixWorld(bones[1][0]);
  const [a, b] = [plain, cached].map((three, k) => new three.Skeleton(bones[k]));
  b.computeBoneTexture();
  for (let step = 0; step < 50; step++) {
    if (step % 3) pose();
    bones[0][0].updateMatrixWorld(); updateSceneMatrixWorld(bones[1][0]);
    const version = b.boneTexture.version;
    a.update(); updateSkeleton(b);
    if (step % 3 === 0 && step) assert.equal(b.boneTexture.version, version);
    assert.equal(b.boneTexture.image.data, b.boneMatrices);
    for (let i = 0; i < a.boneMatrices.length; i++) assert.ok(a.boneMatrices[i] === b.boneMatrices[i], `step ${step} bone ${i >> 4}`);
  }
});
