import assert from "node:assert/strict";
import test from "node:test";

import { WorkerPool } from "../src/unity/workerPool.ts";

// Workers that answer when the test says so.
const setUp = (t, most) => {
  const before = { Worker: globalThis.Worker, document: globalThis.document }, cores = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => { Object.assign(globalThis, before); Object.defineProperty(globalThis, "navigator", cores ?? { value: undefined, configurable: true }); });
  Object.defineProperty(globalThis, "navigator", { value: { hardwareConcurrency: 16 }, configurable: true });
  globalThis.document = {};
  const workers = [];
  globalThis.Worker = class { constructor() { workers.push(this); } postMessage(job) { this.job = job; } terminate() { this.ended = true; } };
  const answer = (job) => { const worker = workers.find((w) => w.job === job); worker.job = undefined; worker.onmessage({ data: { did: job } }); };
  return { workers, answer, pool: new WorkerPool(() => new Worker(), (job) => ({ here: job }), most), busy: () => workers.flatMap((w) => w.job ?? []).sort() };
};

test("work that can wait comes last and leaves some of the workers free", async (t) => {
  const { pool, answer, busy } = setUp(t, 4);
  const late = ["l1", "l2", "l3", "l4"].map((job) => pool.run(job, true));
  assert.deepEqual(busy(), ["l1", "l2", "l3"]);
  const soon = ["a", "b", "c"].map((job) => pool.run(job));
  assert.deepEqual(busy(), ["a", "l1", "l2", "l3"]);
  answer("l1");
  assert.deepEqual(busy(), ["a", "b", "l2", "l3"]);
  answer("a");
  assert.deepEqual(busy(), ["b", "c", "l2", "l3"]);
  answer("b");
  assert.deepEqual(busy(), ["c", "l2", "l3", "l4"]);
  for (const job of ["c", "l2", "l3", "l4"]) answer(job);
  assert.deepEqual(await Promise.all([...late, ...soon]), ["l1", "l2", "l3", "l4", "a", "b", "c"].map((did) => ({ did })));
});

test("a warm worker whose script did not load gets no work", async (t) => {
  const { pool, workers, answer, busy } = setUp(t, 2);
  pool.warm();
  assert.equal(workers.length, 2);
  workers[0].onerror({ preventDefault() {} });
  assert.ok(workers[0].ended);
  const done = [pool.run("a"), pool.run("b")];
  assert.deepEqual(busy(), ["a", "b"]);
  assert.equal(workers[0].job, undefined);
  answer("a");
  workers.find((w) => w.job === "b").onerror({ preventDefault() {} });
  assert.deepEqual(await Promise.all(done), [{ did: "a" }, { here: "b" }]);
});
