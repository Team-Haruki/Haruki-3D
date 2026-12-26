// Sekai.Rendering.SekaiCharacterHair (7.0.0 TypeDefIndex 26039) and CharacterModel.SetupHairShadow:
// - Setup 0xab69dd4: headTransform = the CharacterModel's head, materials = its renderer's sharedMaterials
//   (PopulateMaterials 0xab69ed8), then _HAIR_SHADOW and _LAMBERT enabled (or disabled) on every one;
// - OnUpdate 0xab69f44 (CharacterModel.Update -> characterAction): _HeadPosition = headTransform.TransformPoint(offset),
//   w 0, on every material while the head exists.
// World space is Unity's: the engine's viewer space mirrored in x.

import * as THREE from "three";
import type { OfficialMaterialState } from "./officialMaterialState";

export type SekaiCharacterHairSerialized = {
  // Unity-space local offset (SerializeField offset).
  offset: [number, number, number];
};

export class SekaiCharacterHair {
  private headTransform: (() => THREE.Object3D | null) | null = null;
  private materials: OfficialMaterialState[] = [];
  private readonly point = new THREE.Vector3();

  constructor(private readonly serialized: SekaiCharacterHairSerialized, private readonly rendererMaterials: () => OfficialMaterialState[]) {}

  setup(headTransform: () => THREE.Object3D | null, useHairShadow: boolean) {
    this.headTransform = headTransform;
    this.materials = this.rendererMaterials();
    for (const material of this.materials) {
      if (useHairShadow) {
        material.enableKeyword("_HAIR_SHADOW");
        material.enableKeyword("_LAMBERT");
      } else {
        material.disableKeyword("_HAIR_SHADOW");
        material.disableKeyword("_LAMBERT");
      }
    }
  }

  onUpdate() {
    const head = this.headTransform?.();
    if (!head) return;
    const [x, y, z] = this.serialized.offset;
    head.updateWorldMatrix(true, false);
    const p = this.point.set(-x, y, z).applyMatrix4(head.matrixWorld);
    for (const material of this.materials) material.setVector("_HeadPosition", -p.x, p.y, p.z, 0);
  }
}

// runtimeExtension.characterControllers.hair: the SekaiCharacterHair of the hair prefab.
export function readSekaiCharacterHair(runtimeExtension: unknown): (SekaiCharacterHairSerialized & { rendererTransformPathId: number }) | null {
  const extension = (runtimeExtension ?? {}) as Record<string, unknown>;
  const controllers = (extension.characterControllers ?? {}) as Record<string, unknown>;
  const hair = controllers.hair as { offset?: { x: number; y: number; z: number }; gameObject?: { transformPathId?: number } } | undefined;
  if (!hair) return null;
  const offset = hair.offset;
  const pathId = hair.gameObject?.transformPathId;
  if (!offset || typeof pathId !== "number") {
    throw new Error("characterControllers.hair has no offset / GameObject transform");
  }
  return { offset: [offset.x, offset.y, offset.z], rendererTransformPathId: pathId };
}
