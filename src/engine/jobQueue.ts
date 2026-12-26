// The queue of kernelJobs.ts in the kernels' shared memory. Its counters only grow: jobs from CLAIMED to SUBMITTED wait
// for a thread, and a record is used again once the main thread has joined.

export const RECORDS = 256, RECORD = 96;
export const SUBMITTED = 0, CLAIMED = 16, SLEEPING = 32, READY = 48, CONTROL = 64;
export type HelperInit = { module: WebAssembly.Module; memory: WebAssembly.Memory; control: number; records: number; stack: number };

export const record = (records: number, job: number) => records + (job & RECORDS - 1) * RECORD;

// Runs the next waiting job. False: there is none.
export function runNext(ints: Int32Array, control: number, records: number, run: (record: number) => void): boolean {
  for (;;) {
    const job = Atomics.load(ints, control + CLAIMED);
    if (job === Atomics.load(ints, control + SUBMITTED)) return false;
    if (Atomics.compareExchange(ints, control + CLAIMED, job, job + 1 | 0) !== job) continue;
    const at = record(records, job);
    let state = 2;
    try {
      run(at);
      state = 1;
    } finally { Atomics.store(ints, at >> 2, state); }
    return true;
  }
}
