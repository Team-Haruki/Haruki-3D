import { WorkerPool } from "../unity/workerPool";
import { runHairTask,type HairTask,type HairTasks } from "./hairTasks";

// The colour and the shadow atlas side by side, the donor's ornaments beside them, while the page goes on.
const pool = new WorkerPool<HairTask, unknown>(() => new Worker(new URL("./hairWork.worker.ts", import.meta.url), { type: "module" }), runHairTask, 3, 2_000);

/** Does a task of a borrowed hair in a worker, or here where there are none. */
export const hairWork = <K extends keyof HairTasks>(name: K, ...args: Parameters<HairTasks[K]>) => pool.run({ name, args } as HairTask) as Promise<ReturnType<HairTasks[K]>>;
