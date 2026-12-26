// The material side of Sekai.Core.CharacterModel (7.0.0), ported from the game for the official character shaders:
// material type and stencil / render queue (CharacterStencilDataFactory), formation (character id), skin colors,
// accessory flag, dither texture, the directional-light data hookup and the per-frame updates
// (UpdateEyelashData, UpdateCharacterMaterialParameters, SetupFaceShadowAction). All vectors are Unity space.

import type * as THREE from "three";
import type { OfficialMaterialState } from "./officialMaterialState";
import {
unityForward,
unityRotate,
type SekaiCharacterDirectionalLight,
type UnityColor,
type UnityQuaternion,
} from "./sekaiLightComponents";

export enum CharacterMaterialType {
  Face = 0,
  Eye = 1,
  Eyebrow = 2,
  Eyelash = 3,
  EyeHighlight = 4,
  Hair = 5,
  Body = 6,
  Acc = 7,
  Other = 8,
}

// MaterialData.SetMaterialType 0x541420C (current-culture ToLower, no instance-suffix removal).
export function classifyCharacterMaterial(materialName: string): CharacterMaterialType {
  const name = materialName.toLowerCase();
  if (name === "mtl_chr_00") return CharacterMaterialType.Face;
  if (name === "mtl_chr_eye_00") return CharacterMaterialType.Eye;
  if (name === "mtl_chr_eyebrow_00") return CharacterMaterialType.Eyebrow;
  if (name === "mtl_chr_eyelash_00") return CharacterMaterialType.Eyelash;
  if (name === "mtl_chr_ehl_00") return CharacterMaterialType.EyeHighlight;
  if (name === "mtl_chr_hair_00") return CharacterMaterialType.Hair;
  if (/mtl_bdy_[0-9]+/.test(name)) return CharacterMaterialType.Body;
  if (/mtl_chr_acc_[0-9]+/.test(name)) return CharacterMaterialType.Acc;
  return CharacterMaterialType.Other;
}

export type CharacterStencilData = {
  stencilRef: number;
  readMask: number;
  writeMask: number;
  comp: number; // UnityEngine.Rendering.CompareFunction
  pass: number; // UnityEngine.Rendering.StencilOp
  fail: number;
  zFail: number;
};

export type CharacterMaterialData = {
  renderQueue: number;
  baseStencil: CharacterStencilData;
  overlayStencil: CharacterStencilData;
};

// CharacterStencilDataFactory.Create 0x5255DE4
export function createCharacterStencilData(type: CharacterMaterialType, formationId: number): CharacterMaterialData {
  const result: CharacterMaterialData = {
    renderQueue: 2000,
    baseStencil: { stencilRef: 0, readMask: 255, writeMask: 255, comp: 8, pass: 2, fail: 0, zFail: 0 },
    overlayStencil: { stencilRef: 0, readMask: 255, writeMask: 255, comp: 0, pass: 0, fail: 0, zFail: 0 },
  };
  switch (type) {
    case CharacterMaterialType.Eye:
    case CharacterMaterialType.Eyebrow:
    case CharacterMaterialType.Eyelash: {
      const bit = (1 << formationId) >>> 0;
      result.renderQueue = type === CharacterMaterialType.Eye ? 2002 : 2001;
      result.baseStencil.stencilRef = 255;
      result.baseStencil.writeMask = bit;
      result.overlayStencil = { stencilRef: bit, readMask: bit, writeMask: bit, comp: 3, pass: 1, fail: 0, zFail: 0 };
      break;
    }
    case CharacterMaterialType.Hair:
      result.renderQueue = 2451;
      result.baseStencil.writeMask = ~(1 << formationId) & 255;
      break;
  }
  return result;
}

// Material.SetInt with (int)uint: the uint field reinterpreted as int (unchecked).
const asInt = (value: number) => value | 0;

export type CharacterModelRenderer = {
  gameObjectName: string; // renderer.gameObject.name
  materials: { state: OfficialMaterialState; type: CharacterMaterialType }[];
};

export type CharacterHeadTransform = {
  rotation: UnityQuaternion; // world rotation, Unity space
};

// UnityEngine.Quaternion.eulerAngles (ZXY), degrees in [0, 360).
export function unityEulerAngles(q: UnityQuaternion): [number, number, number] {
  const [x, y, z, w] = q;
  const sinX = 2 * (w * x - y * z);
  const clamp = Math.max(-1, Math.min(1, sinX));
  const ex = Math.asin(clamp);
  let ey: number;
  let ez: number;
  if (Math.abs(clamp) < 0.9999999) {
    ey = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
    ez = Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z));
  } else {
    ey = Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
    ez = 0;
  }
  const wrap = (r: number) => {
    const d = (r * 180) / Math.PI;
    return d < 0 ? d + 360 : d >= 360 ? d - 360 : d;
  };
  return [wrap(ex), wrap(ey), wrap(ez)];
}

// Unity Vector2.normalized: magnitude > 1e-5, otherwise zero.
function normalized2(x: number, y: number): [number, number] {
  const m = Math.sqrt(x * x + y * y);
  return m > 1e-5 ? [x / m, y / m] : [0, 0];
}

export class CharacterModelMaterials {
  private readonly renderers: CharacterModelRenderer[];
  private readonly face: CharacterModelRenderer | undefined;
  private readonly acc: CharacterModelRenderer | undefined;
  private rendererFormationId = 0;
  private stencilFormationId = -1;
  private directionalLightRotation: (() => UnityQuaternion) | null = null;
  private characterDirectionalLightData: SekaiCharacterDirectionalLight | null = null;
  // CharacterModel.characterAction (UnityAction, invoked last in Update).
  private characterAction: (() => void)[] = [];
  private skin: [UnityColor, UnityColor, UnityColor] | null = null;

  constructor(renderers: CharacterModelRenderer[], private readonly head: () => CharacterHeadTransform | null) {
    this.renderers = renderers;
    // RendererBufferCacheTable.Rebuild 0x540CBBC: the last renderer named Face / Acc wins (Body / Hair are tracked
    // too; the material code ported here does not read them).
    this.face = [...renderers].reverse().find((renderer) => renderer.gameObjectName === "Face");
    this.acc = [...renderers].reverse().find((renderer) => renderer.gameObjectName === "Acc");
  }

  private *allMaterials() {
    for (const renderer of this.renderers) {
      for (const entry of renderer.materials) yield entry;
    }
  }

  // SetupRenderQueueAndStencil 0x540C6D8 / SetStencil 0x540CDF4 / SetBaseStencil 0x540D224 / SetOverlayStencil 0x540D348
  setupRenderQueueAndStencil() {
    for (const { state, type } of this.allMaterials()) {
      const data = createCharacterStencilData(
        type,
        this.stencilFormationId >= 0 ? this.stencilFormationId : this.rendererFormationId
      );
      state.renderQueue = asInt(data.renderQueue);
      const b = data.baseStencil;
      state.setInt("_Stencil", asInt(b.stencilRef));
      state.setInt("_ReadMask", asInt(b.readMask));
      state.setInt("_WriteMask", asInt(b.writeMask));
      state.setInt("_StencilComp", b.comp);
      state.setInt("_StencilOp", b.pass);
      state.setInt("_StencilFail", b.fail);
      state.setInt("_StencilZFail", b.zFail);
      const o = data.overlayStencil;
      state.setInt("_EyelashStencil", asInt(o.stencilRef));
      state.setInt("_EyelashReadMask", asInt(o.readMask));
      state.setInt("_EyelashWriteMask", asInt(o.writeMask));
      state.setInt("_EyelashStencilComp", o.comp);
      state.setInt("_EyelashStencilOp", o.pass);
      state.setInt("_EyelashStencilFail", o.fail);
      state.setInt("_EyelashStencilZFail", o.zFail);
    }
  }

  // UpdateFormation 0x540F3A0 (character id, then stencil)
  setupFormation(formationId: number, stencilFormationId = -1) {
    this.rendererFormationId = formationId;
    this.stencilFormationId = stencilFormationId;
    for (const { state } of this.allMaterials()) state.setInt("_CharacterId", this.rendererFormationId);
    this.setupRenderQueueAndStencil();
  }

  // SetupDirectionalLight (CharacterModel.cs): registers SetupFaceShadowAction when characterAction is still empty.
  setupDirectionalLight(rotation: () => UnityQuaternion, data: SekaiCharacterDirectionalLight) {
    this.directionalLightRotation = rotation;
    this.characterDirectionalLightData = data;
    if (this.characterAction.length === 0) this.characterAction.push(() => this.setupFaceShadowAction());
  }

  // characterAction += action (SetupHairShadow adds SekaiCharacterHair.OnUpdate).
  addCharacterAction(action: () => void) {
    this.characterAction.push(action);
  }

  // UpdateReflection 0x541052C with IsReflectionHiding false (CostumeShop has no reflection-off clip).
  updateReflection() {
    for (const { state } of this.allMaterials()) state.setInt("_CharacterReflectionOff", 0);
  }

  // SetupDitherTexture 0x540F854: every material of every renderer gets the BayerMatrix texture.
  setupDitherTexture(texture: THREE.Texture) {
    for (const { state } of this.allMaterials()) state.setTexture("_DitherTex", texture);
  }

  // SetupAccessoryMaterial 0x540F108: HasFloat is checked.
  setupAccessoryMaterial() {
    if (!this.acc || this.acc.materials.length === 0) return;
    for (const { state } of this.acc.materials) {
      if (state.hasFloat("_IsAccessory")) state.setFloat("_IsAccessory", 1);
    }
  }

  // SetupSkin 0x540E164 / UpdateSkinColor 0x540E180
  setupSkin(defaultSkinColor: UnityColor, shadow1SkinColor: UnityColor, shadow2SkinColor: UnityColor) {
    this.skin = [defaultSkinColor, shadow1SkinColor, shadow2SkinColor];
    for (const { state } of this.allMaterials()) {
      state.setColor("_DefaultSkinColor", defaultSkinColor);
      state.setColor("_Shadow1SkinColor", shadow1SkinColor);
      state.setColor("_Shadow2SkinColor", shadow2SkinColor);
    }
  }

  // Update 0x5413600
  update() {
    this.updateEyelashData();
    this.updateCharacterMaterialParameters();
    for (const action of this.characterAction) action();
  }

  // UpdateEyelashData 0x5411AF8
  private updateEyelashData() {
    const head = this.head();
    if (!head || !this.face) return;
    const forward = unityForward(head.rotation);
    for (const { state } of this.face.materials) state.setVector("_FaceFront", forward[0], forward[1], forward[2], 0);
  }

  // UpdateCharacterMaterialParameters 0x5411FE8 / UpdateShadowParameters 0x5412460 / UpdateHsvcParameters 0x5412558
  private updateCharacterMaterialParameters() {
    const data = this.characterDirectionalLightData;
    if (!data) return;
    for (const { materials } of this.renderers) for (const { state } of materials) {
      state.setFloat("_ShadowTexWeight", data.shadowTexWeight);
      if (data.useShadowFade) {
        state.setInt("_FadeMode", data.fade);
        state.setFloat("_ShadowWidth", data.shadowWidth);
      } else {
        state.setFloat("_ShadowWidth", 0);
      }
      if (data.useHsvControl) {
        const halfAngle = Math.fround(data.hue * Math.fround(Math.PI));
        const angle = Math.fround(halfAngle + halfAngle);
        state.setFloat("_HueSinAngle", Math.sin(angle));
        state.setFloat("_HueCosAngle", Math.cos(angle));
        state.setFloat("_Saturation", data.saturation);
        state.setFloat("_Value", data.value);
        state.setFloat("_Contrast", data.contrast);
      } else {
        state.setFloat("_HueSinAngle", 0);
        state.setFloat("_HueCosAngle", 1);
        state.setFloat("_Saturation", 0.5);
        state.setFloat("_Value", 0.5);
        state.setFloat("_Contrast", 0.5);
      }
    }
  }

  // SetupFaceShadowAction 0x540E7C8
  private setupFaceShadowAction() {
    const head = this.head();
    const data = this.characterDirectionalLightData;
    if (!head || !data || !this.directionalLightRotation || !this.face) return;
    const headUp = unityRotate(head.rotation, [0, 1, 0]);
    const headHorizontal = normalized2(-headUp[0], -headUp[2]);
    const headYaw = unityEulerAngles(head.rotation)[1];
    const lightRotation = this.directionalLightRotation();
    const lightForward = unityForward(lightRotation);
    const lightHorizontal = normalized2(lightForward[0], lightForward[2]);
    const lightYaw = unityEulerAngles(lightRotation)[1];
    const yawValue = Math.fround(Math.abs(Math.abs(lightYaw - headYaw) - 180) / -180 + 1);
    const dot = headHorizontal[0] * lightHorizontal[0] + headHorizontal[1] * lightHorizontal[1];
    for (const { state } of this.face.materials) {
      if (data.useFaceShadowLimiter) state.enableKeyword("_FACE_SHADOW_RANGE_LIMIT");
      else state.disableKeyword("_FACE_SHADOW_RANGE_LIMIT");
      state.setFloat("_RangeLimit", data.faceShadowLimitRange);
      state.setVector("_HeadDotDirectionalLightValues", dot, yawValue, 0, 0);
    }
  }

  get skinColors() {
    return this.skin;
  }
}
