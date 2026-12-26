import type * as THREE from "three";
import type { UnityClipData } from "../unity/unityAnimationClip";
import { freeBytes } from "../unity/freeBytes";
import { memory } from "./gl/nodeStore.js";
import { doubles,floats,hold,ints,type Held } from "./kernelMemory";

// The structs of src/engine/wasm/animation.c.

const CLIP = 64, STEP = 24, INPUT = 144;
export const LAYER = 24;

const clips = new WeakMap<UnityClipData, Held>();

// A clip's keys in the kernels' memory, moved there when they are first needed: the clip's own arrays show that memory
// from then on, as long as the clip lives.
export function kernelClip(clip: UnityClipData): number {
  const known = clips.get(clip);
  if (known && known.bytes > 0) return known.at;
  const { streamed, dense } = clip;
  const discrete = Int32Array.from(dense.discrete ?? []);
  const none = new Int32Array(0); // last and out: the inputs' own
  const arrays = [streamed.keyStart, streamed.keyTimes, streamed.keyCoefficients, none, dense.samples, discrete, none];
  const held = hold(clip, arrays.reduce((bytes, array) => bytes + array.byteLength, CLIP));
  let at = held.at + CLIP;
  ints.set([streamed.curveCount, dense.curveCount, dense.frameCount, discrete.length], held.at >> 2);
  arrays.forEach((array, index) => {
    new Uint8Array(memory.buffer, at, array.byteLength).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    ints[(held.at >> 2) + 4 + index] = at;
    at += array.byteLength;
  });
  floats.set([dense.beginTime, dense.sampleRate, NaN], (held.at >> 2) + 11);
  clips.set(clip, held);
  const word = (held.at >> 2) + 4, moved = <T>(Type: new (buffer: ArrayBufferLike, at: number, length: number) => T, index: number) => new Type(memory.buffer, ints[word + index]!, arrays[index]!.length);
  [streamed.keyStart, streamed.keyTimes, streamed.keyCoefficients, dense.samples] = [moved(Uint32Array, 0), moved(Float32Array, 1), moved(Float32Array, 2), moved(Float32Array, 4)];
  arrays.forEach(freeBytes);
  return held.at;
}

export type ClipStep = { offset: number; size: number; kind: number; from: number; euler: number; root: boolean };

export function kernelSteps(owner: object, steps: readonly ClipStep[]) {
  const { at } = hold(owner, STEP * steps.length);
  steps.forEach((s, index) => ints.set([s.offset, s.size, s.kind, s.from, s.euler, Number(s.root)], (at + STEP * index) >> 2));
  return { at, count: steps.length };
}

type RootOffsets = {
  readonly inverseRootStart: THREE.Quaternion | null; readonly rotationOffset: THREE.Quaternion | null;
  readonly rootStartPosition: THREE.Vector3 | null; readonly positionOffset: THREE.Vector3 | null;
};

export function kernelInput(owner: object, clip: UnityClipData, steps: { at: number; count: number }, offsets: RootOffsets) {
  // The clip with a memory of its last sample, so that several cores can sample it.
  const { streamed, dense, constants, curveCount } = clip, keys = kernelClip(clip);
  const { at } = hold(owner, INPUT + CLIP + 4 * (streamed.curveCount + curveCount)), own = at + INPUT;
  const last = own + CLIP, out = last + 4 * streamed.curveCount;
  ints.copyWithin(own >> 2, keys >> 2, (keys + CLIP) >> 2);
  ints[(own >> 2) + 7] = last;
  ints[(own >> 2) + 10] = out;
  ints.fill(-1, last >> 2, out >> 2);
  floats.fill(0, out >> 2, (out >> 2) + curveCount);
  floats.set(constants, (out >> 2) + streamed.curveCount + dense.curveCount);
  const { inverseRootStart: inverse, rotationOffset: turn, rootStartPosition: start, positionOffset: shift } = offsets;
  ints.set([own, steps.at, steps.count,
    (inverse ? 1 : 0) | (turn ? 2 : 0) | (start ? 4 : 0) | (shift ? 8 : 0)], at >> 2);
  inverse?.toArray(doubles, (at + 32) >> 3);
  turn?.toArray(doubles, (at + 64) >> 3);
  start?.toArray(doubles, (at + 96) >> 3);
  shift?.toArray(doubles, (at + 120) >> 3);
  return at;
}
