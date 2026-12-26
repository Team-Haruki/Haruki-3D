import { CLAIMED,READY,runNext,SLEEPING,SUBMITTED,type HelperInit } from "./jobQueue";
import { instantiate } from "./wasm/module.js";

// Milliseconds a helper looks out for another job before it sleeps: a frame has several bursts, and waking takes longer than
const PATIENCE = 0.2;

self.onmessage = ({ data: { module, memory, control, records, stack } }: MessageEvent<HelperInit>) => {
  const kernel = instantiate(module, memory), ints = new Int32Array(memory.buffer);
  kernel.__stack_pointer.value = stack;
  Atomics.add(ints, control + READY, 1);
  for (;;) {
    try { while (runNext(ints, control, records, kernel.job_run)); } catch { continue; } // the main thread reports it
    const waiting = () => Atomics.load(ints, control + SUBMITTED) !== Atomics.load(ints, control + CLAIMED);
    const until = performance.now() + PATIENCE;
    while (!waiting() && performance.now() < until);
    if (waiting()) continue;
    Atomics.add(ints, control + SLEEPING, 1);
    const seen = Atomics.load(ints, control + SUBMITTED);
    // Who wakes it takes it off the count.
    if (seen !== Atomics.load(ints, control + CLAIMED) || Atomics.wait(ints, control + SUBMITTED, seen) !== "ok") Atomics.sub(ints, control + SLEEPING, 1);
  }
};
