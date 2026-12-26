import { loadingCores } from "./cores";

type Work<Job, Result> = { job: Job; later: boolean; resolve(result: Result | Promise<Result>): void; reject(error: Error): void };

// Runs work in a few workers, which end some time after there is nothing left to do. A worker answers a job with its
// result, or with the text of an error.
export class WorkerPool<Job, Result> {
  private readonly waiting: Work<Job, Result>[] = [];
  private readonly behind: Work<Job, Result>[] = [];
  private working = 0; // on what can wait
  private readonly idle = new Map<Worker, ReturnType<typeof setTimeout>>();
  private workers = 0;

  // `here` does the same on this thread, for places without workers. At most `most` workers, and one core stays free.
  constructor(private readonly create: () => Worker, private readonly here: (job: Job) => Result | Promise<Result>,
    private readonly most = 4, private readonly rest = 10_000,
    // After such a result the worker ends: what it took for that is given back at once, not some time later.
    private readonly spent: (result: Result) => boolean = () => false,
    // What a worker gets for a job, and the buffers that go over to it.
    private readonly pack: (job: Job) => [message: unknown, transfer: Transferable[]] = job => [job, []]) {}

  private get limit() {
    return Math.min(this.most, Math.max(1, loadingCores() - 1));
  }

  // Starts the workers before there is work.
  warm() {
    if (typeof Worker === "undefined" || typeof document === "undefined") return;
    while (this.workers < this.limit) {
      this.workers++;
      this.start(this.create());
    }
  }

  // `later`: after everything else, and with all but a few of the workers, so that some are free for what comes next.
  async run(job: Job, later = false): Promise<Result> {
    if (typeof Worker === "undefined" || typeof document === "undefined") return this.here(job);
    return await new Promise<Result>((resolve, reject) => {
      (later ? this.behind : this.waiting).push({ job, later, resolve, reject });
      this.next();
    });
  }

  private next() {
    const [ready] = this.idle;
    if (ready) {
      clearTimeout(ready[1]);
      this.idle.delete(ready[0]);
      this.start(ready[0]);
    } else if (this.workers < this.limit) {
      this.workers++;
      this.start(this.create());
    }
  }

  private take() {
    return this.waiting.shift() ?? (this.working < Math.max(1, this.limit - (this.limit >> 2)) ? this.behind.shift() : undefined);
  }

  private start(worker: Worker) {
    const next = this.take();
    if (!next) {
      const end = () => {
        clearTimeout(this.idle.get(worker));
        this.idle.delete(worker);
        worker.terminate();
        this.workers--;
      };
      this.idle.set(worker, setTimeout(end, this.rest));
      // Its script did not load: it must not get work.
      worker.onerror = event => {
        event.preventDefault();
        end();
      };
      return;
    }
    if (next.later) this.working++;
    worker.onmessage = ({ data }: MessageEvent<Result | string>) => {
      if (next.later) this.working--;
      if (typeof data === "string") next.reject(new Error(data));
      else {
        const spent = this.spent(data);
        next.resolve(data);
        if (spent) {
          worker.terminate();
          this.workers--;
          if (this.waiting.length || this.behind.length) this.next();
          return;
        }
      }
      this.start(worker);
    };
    // Its script did not load: this thread does the work.
    worker.onerror = event => {
      event.preventDefault();
      worker.terminate();
      this.workers--;
      if (next.later) this.working--;
      new Promise<Result>(done => done(this.here(next.job))).then(next.resolve, next.reject);
      if (this.waiting.length || this.behind.length) this.next();
    };
    worker.postMessage(...this.pack(next.job));
  }
}
