import { freeBytes } from "../unity/freeBytes";
import { WorkerPool } from "../unity/workerPool";

// Reads the content files of src/engine/wasm/pack.c.

type Unpacker = { memory: WebAssembly.Memory; clear(): void; take(bytes: number): number;
  unpacked_size(file: number, bytes: number): number; unpack(file: number, bytes: number, start: number, startBytes: number): number;
  unpack_group(from: number, bytes: number, parts: number, count: number, size: number): number };

// start: what all files may repeat (typeTrees.ts).
export type Decoder = { module: WebAssembly.Module; plain: boolean; start: Uint8Array };

// The decoder; the other build is for browsers without SIMD.
export async function unpacker(): Promise<Decoder> {
  const bytesOf = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0)), compile = (text: string) => WebAssembly.compile(bytesOf(text));
  const [{ module, plain }, start] = await Promise.all([import("../engine/wasm/unpackWasm").then(async ({ unpackWasm }) => ({ module: await compile(unpackWasm), plain: false }))
    .catch(() => import("../engine/wasm/unpackWasmPlain").then(async ({ unpackWasmPlain }) => ({ module: await compile(unpackWasmPlain), plain: true }))),
  import("../engine/wasm/typeTrees").then(({ typeTrees }) => bytesOf(typeTrees))]);
  return { module, plain, start: unpackPart({ module, plain, start: new Uint8Array(0) }, start) };
}

// The memory of the last job serves the next one: fresh memory costs more than many jobs themselves.
let last: { unpacker: Unpacker; plain: boolean } | undefined;
const KEPT = 24 << 20;
function run({ module, plain }: Decoder, work: (unpacker: Unpacker, put: (bytes: Uint8Array) => number) => [at: number, size: number]) {
  const unpacker = last?.plain === plain ? last.unpacker : new WebAssembly.Instance(module).exports as unknown as Unpacker;
  last = undefined; // not after an error
  unpacker.clear();
  const [at, size] = work(unpacker, bytes => {
    const at = unpacker.take(bytes.length);
    new Uint8Array(unpacker.memory.buffer).set(bytes, at);
    return at;
  });
  if (!at) throw new Error("Damaged content file");
  // The room for the groups is empty: untouched memory costs nothing until they come.
  const from = new Uint32Array(unpacker.memory.buffer, at, size >> 2), result = new Uint8Array(size), PAGE = 1 << 14;
  for (let i = 0; i < size; i += PAGE) {
    const end = Math.min(i + PAGE, size);
    let k = i >> 2;
    while (k < end >> 2 && !from[k]) k++;
    if (k < end >> 2 || end & 3) result.set(new Uint8Array(unpacker.memory.buffer, at + i, end - i), i);
  }
  if (unpacker.memory.buffer.byteLength <= KEPT) last = { unpacker, plain };
  return result;
}

export const isPacked = (bytes: Uint8Array) => bytes.length > 24 && bytes[0] === 0x48 && bytes[1] === 0x4d && bytes[2] === 0x56 && bytes[3] === 0x34;

// Curves or textures that are read together, for a worker: `parts` are rows of four words, `size` the bytes they give.
export type GroupJob = { bytes: Uint8Array; parts: Uint32Array; size: number };
type Group = GroupJob & { places: [offset: number, bytes: number][] };

type Contents = { rest: number; groups: Omit<Group, "bytes">[] };

const wordsOf = (file: Uint8Array) => {
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  return (at: number) => at + 4 <= file.length ? view.getUint32(at, true) : NaN;
};

// What the start of a file says: how long it is without its groups, and what those hold. Null: more has to arrive.
function contents(file: Uint8Array, arrived = file.length): Contents | null {
  if (arrived < Math.min(file.length, 24)) return null;
  if (!isPacked(file)) throw new Error("Damaged content file");
  const word = wordsOf(file), count = word(8);
  if (arrived < Math.min(file.length, 24 + count * 16)) return null;
  const rest = 24 + count * 16 + word(12) + word(20);
  if (!(rest <= file.length)) throw new Error("Damaged content file");
  const tables: number[][] = [], places: Group["places"][] = [], sizes: number[] = [];
  for (let i = 0; i < count; i++) {
    const [offset, a, b, group] = [0, 4, 8, 12].map(field => word(24 + i * 16 + field)) as [number, number, number, number];
    if (b < 0x80000000 && b >= 0x40000000) continue;
    const bytes = a * 4 * (b && b < 0x80000000 ? b : 1);
    if (group >= count) throw new Error("Damaged content file");
    sizes[group] ??= 0;
    (tables[group] ??= []).push(sizes[group], a, b, 0);
    (places[group] ??= []).push([offset, bytes]);
    sizes[group] += bytes;
  }
  return { rest, groups: Array.from(tables, (table, i) => {
    if (!table) throw new Error("Damaged content file");
    return { parts: new Uint32Array(table), size: sizes[i]!, places: places[i]! };
  }) };
}

// The end of the group whose size stands at `at`.
function groupEnd(file: Uint8Array, at: number) {
  const end = at + 4 + wordsOf(file)(at);
  if (!(end <= file.length)) throw new Error("Damaged content file");
  return end;
}

function join(data: Uint8Array<ArrayBuffer>, groups: Contents["groups"], results: readonly Uint8Array[]) {
  groups.forEach(({ places }, i) => {
    let from = 0;
    for (const [offset, bytes] of places) data.set(results[i]!.subarray(from, from += bytes), offset);
  });
  return data;
}

// A file without its groups, or the parts of a group one after the other.
export const unpackPart = (decoder: Decoder, job: Uint8Array | GroupJob) => run(decoder, (unpacker, put) => {
  if (job instanceof Uint8Array) {
    const at = put(job), size = unpacker.unpacked_size(at, job.length);
    return [size && unpacker.unpack(at, job.length, put(decoder.start), decoder.start.length), size];
  }
  const { bytes, parts, size } = job;
  return [unpacker.unpack_group(put(bytes), bytes.length, put(new Uint8Array(parts.buffer, parts.byteOffset, parts.byteLength)), parts.length / 4, size), size];
});

// A file from its own bytes and those it shares with others (tools/content/share-faces.ts).
export function joinShared(own: Uint8Array<ArrayBuffer>, shared: Uint8Array): Uint8Array<ArrayBuffer> {
  const [count, size] = new Uint32Array(own.buffer, own.byteOffset, 2), pieces = new Uint32Array(own.buffer, own.byteOffset + 8, count * 3);
  const file = new Uint8Array(size);
  let at = 0, next = 8 + count * 12;
  const copyOwn = (end: number) => {
    file.set(own.subarray(next, next += end - at), at);
    at = end;
  };
  for (let i = 0; i < count * 3; i += 3) {
    const from = pieces[i + 1] * 4, bytes = pieces[i + 2] * 4;
    copyOwn(pieces[i] * 4);
    file.set(shared.subarray(from, from + bytes), at);
    at += bytes;
  }
  copyOwn(size);
  if (next !== own.length) throw new Error("Damaged content file");
  return file;
}

export type UnpackJob = { decoder: Decoder; job: Uint8Array | GroupJob };
const pool = new WorkerPool<UnpackJob, Uint8Array<ArrayBuffer> | null>(
  () => new Worker(new URL("./unpack.worker.ts", import.meta.url), { type: "module" }), work => unpackPart(work.decoder, work.job), 15, 1000, result => !!result && result.length > KEPT,
  work => {
    if (work.job instanceof Uint8Array) {
      const job = work.job.slice();
      return [{ ...work, job }, [job.buffer]];
    }
    const bytes = work.job.bytes.slice();
    return [{ ...work, job: { ...work.job, bytes } }, [bytes.buffer]];
  });
const none = new Uint8Array(0);
let compiled: ReturnType<typeof unpacker> | undefined;

// Gets ready while the first files are on their way.
export function warmUnpacker() {
  compiled ??= unpacker();
  pool.warm();
}

// Unpacks a file in workers while it arrives: each group once it is complete, side by side. `later`: when nothing
// else is to be unpacked.
export function arrivingFile(later = false) {
  let file: Uint8Array | undefined, found: Contents | null = null, at = 0, rest: Promise<Uint8Array<ArrayBuffer>> | undefined;
  let groups: Promise<void>[] = [];
  const start = (job: Uint8Array | GroupJob) => {
    const result = (compiled ??= unpacker()).then(({ module, plain, start }) => pool.run({ decoder: { module, plain, start: job instanceof Uint8Array ? start : none }, job }, later) as Promise<Uint8Array<ArrayBuffer>>);
    result.catch(() => {}); // finish() tells
    return result;
  };
  const take = (bytes: Uint8Array, arrived: number) => {
    if (bytes.buffer !== file?.buffer) { // the first bytes, or the file from its start again
      file = bytes;
      [found, rest, groups] = [null, undefined, []];
    }
    found ??= contents(bytes, arrived);
    if (!found?.groups.length || arrived < found.rest) return;
    if (!rest) {
      rest = start(bytes.subarray(0, found.rest));
      at = found.rest;
    }
    while (groups.length < found.groups.length && arrived >= at + 4) {
      const end = groupEnd(bytes, at), { parts, size } = found.groups[groups.length]!;
      if (arrived < end) break;
      // What is unpacked goes to its place at once: the parts and the whole do not lie side by side.
      const whole = rest, group = found.groups[groups.length]!;
      const placed = start({ bytes: bytes.subarray(at + 4, end), parts, size }).then(async result => {
        join(await whole, [group], [result]);
        freeBytes(result);
      });
      placed.catch(() => {}); // finish() tells
      groups.push(placed);
      at = end;
    }
  };
  return {
    // `bytes`: room for the whole file, of which the first ones are there.
    arrived(bytes: Uint8Array, count: number) {
      try { take(bytes, count); } catch { /* finish() tells */ }
    },
    async finish(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
      take(bytes, bytes.length);
      if (rest) {
        if (groups.length < found!.groups.length) throw new Error("Damaged content file");
        const whole = rest;
        await Promise.all(groups);
        return await whole;
      }
      const decoder = await (compiled ??= unpacker());
      // Small ones are here sooner than a worker answers.
      if (wordsOf(bytes)(4) < 1 << 18) {
        try { return unpackPart(decoder, bytes); } catch { /* Not every browser lets this thread do it. */ }
      }
      return await pool.run({ decoder, job: bytes }, later) as Uint8Array<ArrayBuffer>;
    },
  };
}

