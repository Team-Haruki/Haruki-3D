import type { Object3D } from "three";

export function sceneGraphVersion(): number;
// Object3D.remove and add for children that take each other's place again and again.
export function swapChildren(parent: Object3D, leaving: readonly Object3D[], coming: readonly Object3D[]): void;
