import * as THREE from "three";
import { allocate,memory,release } from "./gl/nodeStore.js";

// Structs and vectors in the memory of the C kernels (src/engine/wasm).

export const doubles = new Float64Array(memory.buffer);
export const floats = new Float32Array(memory.buffer);
export const ints = new Int32Array(memory.buffer);

const number = (k: number): PropertyDescriptor & ThisType<{ _at: number }> => ({
  get() { return doubles[this._at + k]; },
  set(value) { doubles[this._at + k] = value; },
});

// Views of vectors in the kernels' memory. `owner` holds the memory.
type View = { _owner: object; _at: number };
const vectorView = Object.create(THREE.Vector3.prototype, { x: number(0), y: number(1), z: number(2), constructor: { value: THREE.Vector3 } });
const quaternionView = Object.create(THREE.Quaternion.prototype, { _x: number(0), _y: number(1), _z: number(2), _w: number(3),
  constructor: { value: THREE.Quaternion } });

export function viewVector(owner: object, bytes: number, value?: THREE.Vector3): THREE.Vector3 {
  const view = Object.create(vectorView) as THREE.Vector3 & View;
  view._owner = owner;
  view._at = bytes >> 3;
  return value ? view.copy(value) : view;
}

export function viewQuaternion(owner: object, bytes: number, value?: THREE.Quaternion): THREE.Quaternion {
  const view = Object.create(quaternionView) as THREE.Quaternion & View & { _onChangeCallback(): void };
  view._owner = owner;
  view._at = bytes >> 3;
  view._onChangeCallback = () => {};
  return value ? view.copy(value) : view;
}

export type Held = { at: number; bytes: number };
const memoryGone = new FinalizationRegistry<Held>(letGo);

// Memory that lives as long as `owner`, or until letGo.
export function hold(owner: object, bytes: number): Held {
  const held = { at: allocate(bytes), bytes };
  doubles.fill(0, held.at >> 3, (held.at + bytes + 7) >> 3);
  memoryGone.register(owner, held);
  return held;
}

// Memory for as long as the page lives. (An owner that nothing else refers to would be collected, and its memory with it.)
export function holdForever(bytes: number): number {
  const at = allocate(bytes);
  doubles.fill(0, at >> 3, (at + bytes + 7) >> 3);
  return at;
}

export function letGo(held: Held) {
  if (held.bytes > 0) release(held.at, held.bytes);
  held.bytes = 0;
}

