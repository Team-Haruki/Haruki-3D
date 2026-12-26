import { isShared,kernel,memory,moduleForHelpers } from "./gl/nodeStore.js";
import { CLAIMED,CONTROL,READY,record,RECORD,RECORDS,runNext,SLEEPING,SUBMITTED,type HelperInit } from "./jobQueue";
import { holdForever,ints } from "./kernelMemory";

// Kernel calls that helpers (kernelJobs.worker.ts) run while the main thread goes on; at finishJobs it takes what is left.
// They compute the same on any thread. Without shared memory, and until the helpers are there, a job runs at once.

export const enum Job { Springs, Particles, Trails, Animator, Step, Systems, Ribbons }

const STACK = 65536, HELPERS = 2;
const records = holdForever(RECORDS * RECORD), control = holdForever(CONTROL * 4) >> 2;
const run = (at: number) => { kernel.job_run(at); };
let submitted = 0;
type Done = (result: number, box: number) => void;
const pending: Done[] = [];
const atFinish: (() => void)[] = [];

let started = !isShared;
function start() {
  started = true;
  // One core stays for the browser. A third helper would save the main thread a tenth of a millisecond and cost two.
  const count = Math.min(HELPERS, navigator.hardwareConcurrency - 1);
  try {
    const module = moduleForHelpers();
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL("./kernelJobs.worker.ts", import.meta.url), { type: "module", name: "kernel" });
      const init: HelperInit = { module, memory, control, records, stack: holdForever(STACK) + STACK };
      worker.postMessage(init);
    }
  } catch (error) { console.warn("Kernel jobs stay on the main thread:", error); }
}

const failed = () => { throw new Error("A kernel job failed."); };

export function nextJob() {
  if (pending.length === RECORDS) drain();
  return record(records, submitted) + 16;
}

// `done` gets the result and where the box is (six doubles), here or in finishJobs. small: not worth another thread.
export function runJob(kind: Job, done: Done, small = false) {
  if (!started) start();
  const at = record(records, submitted), i = at >> 2;
  ints[i + 1] = kind;
  if (small || !isShared || Atomics.load(ints, control + READY) === 0) {
    run(at);
    done(ints[i + 2], at + 48);
    return;
  }
  Atomics.store(ints, i, 0);
  pending.push(done);
  submitted = submitted + 1 | 0;
  Atomics.store(ints, control + SUBMITTED, submitted);
  // The main thread takes the last one itself.
  if ((submitted - Atomics.load(ints, control + CLAIMED) | 0) > 1) wake(1);
}

function wake(count: number) {
  if (Atomics.load(ints, control + SLEEPING) > 0) Atomics.sub(ints, control + SLEEPING, Atomics.notify(ints, control + SUBMITTED, count));
}

function drain() {
  if (pending.length === 0) return;
  while (runNext(ints, control, records, run));
  const first = submitted - pending.length | 0;
  for (let k = 0; k < pending.length; k++) {
    const at = record(records, first + k | 0);
    let state;
    while ((state = Atomics.load(ints, at >> 2)) === 0);
    if (state !== 1) failed();
    pending[k](ints[(at >> 2) + 2], at + 48);
  }
  pending.length = 0;
}

const waiting: (() => void)[] = [];

// Every job has run and its `done` was called.
export function finishJobs() {
  drain();
  for (let i = 0; i < waiting.length; i++) waiting[i]();
  waiting.length = 0;
  for (const call of atFinish) call();
}

