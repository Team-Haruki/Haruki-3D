import type { DataTexture } from "three";

export const BONES_PER_ROW: number;
// Room in the texture for matrices, 16 numbers each. `first` stays; `matrices` moves with the texture (moved() is called then).
export type BonePlace = { readonly first: number; readonly count: number; readonly matrices: Float32Array };
export const boneAtlas: {
  readonly texture: DataTexture | null;
  take(n: number, moved: (place: BonePlace) => void): BonePlace;
  free(place: BonePlace): void;
  reserve(rows: number): void;
  // Its first n matrices are new.
  touch(place: BonePlace, n?: number): void;
};
