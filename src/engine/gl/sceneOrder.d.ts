import type { Object3D, Skeleton } from "three";

export function updateSceneMatrixWorld(root: Object3D, force?: boolean): void;
// Makes the depth-first order of a root ahead of its first walk.
export function sceneOrder(root: Object3D): unknown;
export function storeTransform<T extends Object3D>(node: T): T;
export function fixMatrix<T extends Object3D>(node: T): T;
// The nodes a dynamics Worker computes, and the numbers they travel through (per node SHARED_NUMBERS).
export const SHARED_NUMBERS: number;
export class SharedNodes {
  constructor(nodes: readonly Object3D[]);
  // The nodes' transforms (and matrices) into the shared numbers.
  write(floats: Float64Array, matrices: boolean): void;
  read(floats: Float64Array, matrices: boolean): void;
  // Brings the matrices above the nodes up to date and remembers them: matrices read later belong to them.
  begin(): void;
}
// Copies a world matrix that was set by hand into the node memory.
export function syncWorld(node: Object3D): void;
// Where a skeleton's matrices begin in the texture of all bones (boneAtlas.js).
export function firstBone(skeleton: Skeleton): number;
// Call it after writing a node's matrixWorld outside a refresh.
export function worldChanged(node: Object3D): void;
