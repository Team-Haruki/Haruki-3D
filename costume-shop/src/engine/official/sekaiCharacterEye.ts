// Sekai.Rendering.SekaiCharacterEye (7.0.0) on the character's Face renderer, with the CharacterModel parts that set it
// up (SetupCharacterSettings 0x540D46C, BlendShapeIndexTable 0x540D880, Resources CharacterSettings/<id>). Every
// Update it reads the eye-close blend shapes of the face renderer and writes the eye materials: atlas tile offsets,
// tint, emission, eye-close flags and light influence.

import type { OfficialMaterialState } from "./officialMaterialState";
import type { UnityColor } from "./sekaiLightComponents";
import { crc32 } from "../../unity/partBuilder";
import type { AnimatorScalarProperty } from "../unityPlayableAnimator";

// Sekai.Rendering.SekaiEyeTiling
export type SekaiEyeTiling = { tileX: number; tileY: number; sample: number };

// SekaiEyeTiling.GetTileOffset 0xAB69748 (int division / remainder, then float).
export function sekaiEyeTileOffset(tiling: SekaiEyeTiling): [number, number] {
  if (tiling.tileX !== 0 && tiling.tileY !== 0) {
    const column = Math.trunc(tiling.sample % tiling.tileX);
    const row = Math.trunc(tiling.sample / tiling.tileY);
    return [Math.fround(column / tiling.tileX), Math.fround(1 - Math.fround(row / tiling.tileY))];
  }
  return [0, 0];
}

// The serialized fields of the Face prefab's SekaiCharacterEye.
export type SekaiCharacterEyeSerialized = {
  lightInfluence: number;
  lightInfluenceForEyeHighlight: number;
  tintColor: UnityColor;
  emissionColor: UnityColor;
  baseTiling: SekaiEyeTiling;
  highlightTiling: SekaiEyeTiling;
};

// Resources/CharacterSettings/<id:D2> (7.0.0 APK; identical to unity/.../Resources/CharacterSettings): blend shapes
// "<deformer>.<target>" that count as a closed eye. 14 has none; 22 only eye_close.
const DEFAULT_LEFT = ["BS_eye.eye_close", "BS_eye.eye_wink_L"];
const DEFAULT_RIGHT = ["BS_eye.eye_close", "BS_eye.eye_wink_R"];

export function characterSettingsCloseEyeBlendShapes(characterId: number): { left: string[]; right: string[] } | null {
  if (!Number.isInteger(characterId) || characterId < 1 || characterId > 31) {
    // Resources.Load returns null: SetupCharacterSettings logs the error and the eye is never set up.
    return null;
  }
  if (characterId === 14) return { left: [], right: [] };
  if (characterId === 22) return { left: ["BS_eye.eye_close"], right: ["BS_eye.eye_close"] };
  return { left: [...DEFAULT_LEFT], right: [...DEFAULT_RIGHT] };
}

// What SekaiCharacterEye reads from its SkinnedMeshRenderer.
export type SekaiEyeRenderer = {
  // SkinnedMeshRenderer.sharedMaterials: material name and shader name per slot (null for an empty slot).
  materials: ({ name: string; shader: string; state: OfficialMaterialState } | null)[];
  // Mesh.GetBlendShapeIndex (-1 when absent).
  blendShapeIndex(name: string): number;
  // SkinnedMeshRenderer.GetBlendShapeWeight (0..100).
  blendShapeWeight(index: number): number;
};

type BlendShapeIndexTable = { leftEyeClose: number[]; rightEyeClose: number[] };

const EYE_BASE_SHADER_NAME = "Sekai/Live/Character/Eye-Base";
const EYE_HIGHLIGHT_SHADER_NAME = "Sekai/Live/Character/Eye-Highlight";

export class SekaiCharacterEye {
  private lightInfluence: number;
  private lightInfluenceForEyeHighlight: number;
  // Field initializers (.ctor 0xAB69A84): 1; only Setup's characterEyeAction for MusicVideo / Gacha copies the
  // serialized values in (UpdateLightInfluenceShaderParams).
  private lightInfluenceShaderParam = 1;
  private lightInfluenceForEyeHighlightShaderParam = 1;
  private readonly tintColor: UnityColor;
  private readonly emissionColor: UnityColor;
  private readonly baseTiling: SekaiEyeTiling;
  private readonly highlightTiling: SekaiEyeTiling;
  private readonly timelineProperties = new Map<number, AnimatorScalarProperty>();
  private timelineInfluence = false;
  private leftEyeCloseBlendShapeValue = 0;
  private rightEyeCloseBlendShapeValue = 0;
  private baseMaterial: OfficialMaterialState | null = null;
  private highlightMaterial: OfficialMaterialState | null = null;
  private eyelashMaterial: OfficialMaterialState | null = null;
  private blendShapeIndexTable: BlendShapeIndexTable | null = null;
  private eyeRenderer: SekaiEyeRenderer | null = null;
  private readonly characterEyeActions: (() => void)[] = [];
  // Update stopped by a NullReferenceException (a missing eye material); Unity logs it every frame.
  updateError: string | null = null;

  constructor(serialized: SekaiCharacterEyeSerialized) {
    this.lightInfluence = serialized.lightInfluence;
    this.lightInfluenceForEyeHighlight = serialized.lightInfluenceForEyeHighlight;
    this.tintColor = serialized.tintColor;
    this.emissionColor = serialized.emissionColor;
    this.baseTiling = serialized.baseTiling;
    this.highlightTiling = serialized.highlightTiling;
    const add = (name: string, read: () => number, write: (value: number) => void) => {
      this.timelineProperties.set(crc32(name), { read, write, held: true });
    };
    add("lightInfluence", () => this.lightInfluence, v => { this.lightInfluence = v; });
    add("lightInfluenceForEyeHighlight", () => this.lightInfluenceForEyeHighlight, v => { this.lightInfluenceForEyeHighlight = v; });
    for (const name of ["tintColor", "emissionColor"] as const) {
      const color = this[name];
      for (const key of ["r", "g", "b", "a"] as const) add(`${name}.${key}`, () => color[key], v => { color[key] = v; });
    }
    for (const name of ["baseTiling", "highlightTiling"] as const) {
      const tiling = this[name];
      for (const [field, key] of [["TileX", "tileX"], ["TileY", "tileY"], ["Sample", "sample"]] as const) {
        add(`${name}.${field}`, () => tiling[key], v => { tiling[key] = Math.round(v); });
      }
    }
  }

  // CharacterModel.SetupCharacterSettings: CharacterSettings -> BlendShapeIndexTable, then SekaiCharacterEye.Setup
  // 0xAB697E0 with the current Setup3DType (MusicVideoModel's, or -1 None when no MusicVideoModel exists).
  setup(renderer: SekaiEyeRenderer, characterId: number, setup3DType: "MusicVideo" | "Gacha" | "None" | "Other") {
    const settings = characterSettingsCloseEyeBlendShapes(characterId);
    if (!settings) return;
    this.blendShapeIndexTable = {
      leftEyeClose: settings.left.map((name) => renderer.blendShapeIndex(name)),
      rightEyeClose: settings.right.map((name) => renderer.blendShapeIndex(name)),
    };
    this.eyeRenderer = renderer;
    this.getMaterials(renderer);
    this.lightInfluence = 1;
    this.lightInfluenceForEyeHighlight = 1;
    if (setup3DType === "MusicVideo" || setup3DType === "Gacha") {
      this.characterEyeActions.push(() => this.updateLightInfluenceShaderParams());
    }
  }

  // GetMaterials 0xAB69564: the fields are not cleared; eyelash = first material whose name contains "Eyelash",
  // base / highlight = last material with that shader.
  private getMaterials(renderer: SekaiEyeRenderer) {
    for (const material of renderer.materials) {
      if (!material) continue;
      if (this.eyelashMaterial === null && material.name.includes("Eyelash")) {
        this.eyelashMaterial = material.state;
      }
      if (material.shader === EYE_BASE_SHADER_NAME) {
        this.baseMaterial = material.state;
      } else if (material.shader === EYE_HIGHLIGHT_SHADER_NAME) {
        this.highlightMaterial = material.state;
      }
    }
  }

  // Update 0xAB68EB4
  update() {
    this.updateError = null;
    this.getBlendShapeValue();
    const base = this.require(this.baseMaterial, "baseMaterial");
    if (!base) return;
    base.setTextureOffset("_MainTex", ...sekaiEyeTileOffset(this.baseTiling));
    const highlight = this.require(this.highlightMaterial, "highlightMaterial");
    if (!highlight) return;
    highlight.setTextureOffset("_MainTex", ...sekaiEyeTileOffset(this.highlightTiling));
    // ApplyTintColor
    base.setColor("_TintColor", this.tintColor);
    highlight.setColor("_TintColor", this.tintColor);
    // ApplyEmissionColor
    highlight.setColor("_EmissionColor", this.emissionColor);
    // ApplyEyebrowTransparent
    const left = this.leftEyeCloseBlendShapeValue >= Math.fround(99.9) ? 1 : 0;
    const right = this.rightEyeCloseBlendShapeValue >= Math.fround(99.9) ? 1 : 0;
    base.setInt("_IsLeftEyeClose", left);
    highlight.setInt("_IsLeftEyeClose", left);
    const eyelash = this.require(this.eyelashMaterial, "eyelashMaterial");
    if (!eyelash) return;
    eyelash.setInt("_IsLeftEyeClose", left);
    base.setInt("_IsRightEyeClose", right);
    highlight.setInt("_IsRightEyeClose", right);
    eyelash.setInt("_IsRightEyeClose", right);
    for (const action of this.characterEyeActions) action();
    if (this.timelineInfluence) this.updateLightInfluenceShaderParams();
    // ApplyLightInfluence / ApplyLightInfluenceForHighlight
    base.setFloat("_LightInfluence", this.lightInfluenceShaderParam);
    highlight.setFloat("_LightInfluenceForEyeHighlight", this.lightInfluenceForEyeHighlightShaderParam);
  }

  private require(material: OfficialMaterialState | null, field: string) {
    if (!material) {
      this.updateError = `SekaiCharacterEye.Update: ${field} is null (NullReferenceException)`;
    }
    return material;
  }

  // GetBlendShapeValue 0xAB68F28: maximum weight over the table's shapes; untouched before Setup.
  private getBlendShapeValue() {
    const table = this.blendShapeIndexTable;
    const renderer = this.eyeRenderer;
    if (!table || !renderer) return;
    this.leftEyeCloseBlendShapeValue = 0;
    this.rightEyeCloseBlendShapeValue = 0;
    for (const index of table.leftEyeClose) {
      const weight = renderer.blendShapeWeight(index);
      if (this.leftEyeCloseBlendShapeValue < weight) this.leftEyeCloseBlendShapeValue = weight;
    }
    for (const index of table.rightEyeClose) {
      const weight = renderer.blendShapeWeight(index);
      if (this.rightEyeCloseBlendShapeValue < weight) this.rightEyeCloseBlendShapeValue = weight;
    }
  }

  // UpdateLightInfluenceShaderParams 0xAB697CC
  private updateLightInfluenceShaderParams() {
    this.lightInfluenceShaderParam = this.lightInfluence;
    this.lightInfluenceForEyeHighlightShaderParam = this.lightInfluenceForEyeHighlight;
  }
}
