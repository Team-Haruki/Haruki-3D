// Puts a loaded CostumeShop character on the official 7.0.0 programs: one OfficialMaterialState per exported material
// slot (shader resolved from the slot's shader reference, every texture property loaded from its own uri as raw
// bytes - Gamma project), the CharacterModel material setup of the game, and an OfficialCharacterRenderer drawing the
// SceneSekaiRenderer feature passes.

import { noteTextureCopy } from "../../unity/originalTextures";
import * as THREE from "three";
import type { RawMaterialProperties,RawMaterialTextureProperty } from "../../runtime/runtimeTypes";
import type { RuntimeMaterialSlot } from "../../runtime/runtimeTypes";
import {
selectOfficialSubShader,
type OfficialShaderTable,
} from "../../materials/official/officialUnityMaterial";
import type { UnityShaderGlobals } from "../../materials/official/unityShaderGlobals";
import type { RuntimeTextureLoader } from "../runtimeTextureLoader";
import {
CharacterModelMaterials,
classifyCharacterMaterial,
type CharacterModelRenderer,
} from "./characterModelMaterials";
import { OfficialCharacterRenderer,type OfficialRendererSource } from "./officialCharacterRenderer";
import { OfficialMaterialState } from "./officialMaterialState";
import type { SekaiDirectionalLight,UnityColor,UnityQuaternion } from "./sekaiLightComponents";
import { getBayerMatrixTexture } from "./unityBuiltinTextures";
import { SekaiCharacterEye,type SekaiCharacterEyeSerialized,type SekaiEyeTiling } from "./sekaiCharacterEye";
import { readSekaiCharacterHair,SekaiCharacterHair } from "./sekaiCharacterHair";

// Material shader references of the exported character parts (shaderKey "ref:<file>:<pathId>", the shader/live
// bundle), resolved against the 7.0.0 CDN shader/live bundle.
const SHADER_BY_PATH_ID: Record<string, string> = {
  "-1686991803859250934": "Sekai/Live/Character/Toon-v3",
  "7767892853644477195": "Sekai/Live/Character/Toon",
  "-6807573587472322990": "Sekai/Live/Accessory/Toon",
  "8569198743089531179": "Sekai/Live/Character/Eye-Base",
  "9183286861755933747": "Sekai/Live/Character/Eye-Highlight",
  // Two outfits of the tw, kr and cn servers bring a Toon-v3 of their own with an animated effect on top (Toon_v3_custom/1082
  // and /SeaWaveCloth): there is no table for those, Toon-v3 draws the outfit without the effect.
  "386020542970438533": "Sekai/Live/Character/Toon-v3",
  "-6530960266454228934": "Sekai/Live/Character/Toon-v3",
};

const TABLE_FILES: Record<string, () => Promise<{ default: unknown }>> = {
  "Sekai/Live/Character/Toon-v3": () => import("../../materials/official/generated/Sekai_Live_Character_Toon-v3.json"),
  "Sekai/Live/Character/Toon": () => import("../../materials/official/generated/Sekai_Live_Character_Toon.json"),
  "Sekai/Live/Accessory/Toon": () => import("../../materials/official/generated/Sekai_Live_Accessory_Toon.json"),
  "Sekai/Live/Character/Eye-Base": () => import("../../materials/official/generated/Sekai_Live_Character_Eye-Base.json"),
  "Sekai/Live/Character/Eye-Highlight": () =>
    import("../../materials/official/generated/Sekai_Live_Character_Eye-Highlight.json"),
};

const tables = new Map<string, Promise<OfficialShaderTable>>();

export function loadOfficialShaderTable(shader: string): Promise<OfficialShaderTable> {
  let table = tables.get(shader);
  if (!table) {
    const load = TABLE_FILES[shader];
    if (!load) {
      throw new Error(`no official table for shader ${shader}`);
    }
    table = load().then((module) => module.default as OfficialShaderTable);
    tables.set(shader, table);
  }
  return table;
}

export function resolveOfficialShaderName(raw: RawMaterialProperties): string {
  if (raw.shaderName) {
    return raw.shaderName;
  }
  const pathId = raw.shaderKey?.match(/^ref:-?\d+:(-?\d+)$/)?.[1] ?? String(raw.shaderPathId);
  const shader = SHADER_BY_PATH_ID[pathId];
  if (!shader) {
    throw new Error(`unknown character shader reference ${raw.shaderKey ?? raw.shaderPathId}`);
  }
  return shader;
}

// Texture asset sampler state (UnityEngine.Texture filterMode / anisoLevel / wrapMode); Unity's MirrorOnce has no
// WebGL sampler mode.
export function applyUnitySampler(texture: THREE.Texture,
  property: Pick<RawMaterialTextureProperty, "name" | "wrapU" | "wrapV" | "filterMode" | "anisoLevel">) {
  const wrap = (mode: number) => {
    switch (mode) {
      case 0:
        return THREE.RepeatWrapping;
      case 1:
        return THREE.ClampToEdgeWrapping;
      case 2:
        return THREE.MirroredRepeatWrapping;
      default:
        throw new Error(`texture ${property.name}: Unity wrap mode ${mode} has no WebGL sampler`);
    }
  };
  texture.wrapS = wrap(property.wrapU);
  texture.wrapT = wrap(property.wrapV);
  const mips = (texture.mipmaps?.length ?? 0) > 1;
  if (property.filterMode === 0) {
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = mips ? THREE.NearestMipmapNearestFilter : THREE.NearestFilter;
  } else {
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = !mips
      ? THREE.LinearFilter
      : property.filterMode === 2
        ? THREE.LinearMipmapLinearFilter
        : THREE.LinearMipmapNearestFilter;
  }
  texture.anisotropy = Math.max(1, property.anisoLevel || 1);
}

// The textures the drawn models use, one per uri and sampler (held weakly: a texture goes with the last model using it).
type RawTextures = { drawn: Map<string, WeakRef<THREE.Texture>>; loading: Map<string, Promise<THREE.Texture>> };
const rawTextures = new WeakMap<RuntimeTextureLoader, RawTextures>();
// A copy keeps the loader's texture alive, for the next sampler of the same uri.
const loaderTextures = new WeakMap<THREE.Texture, THREE.Texture>();

async function loadRawTexture(loader: RuntimeTextureLoader, property: RawMaterialTextureProperty) {
  if (!property.uri) {
    return null;
  }
  let cache = rawTextures.get(loader);
  if (!cache) {
    cache = { drawn: new Map(), loading: new Map() };
    rawTextures.set(loader, cache);
  }
  const { drawn, loading } = cache;
  const key = JSON.stringify([property.uri, property.wrapU, property.wrapV, property.filterMode, property.anisoLevel]);
  const known = drawn.get(key)?.deref();
  if (known) {
    return known;
  }
  let pending = loading.get(key);
  if (!pending) {
    pending = loader.loadAsync(property.uri).then((source) => {
      const texture = source.clone();
      loaderTextures.set(texture, source);
      noteTextureCopy(texture);
      // Gamma project: the program reads the stored bytes; no sRGB decode in the sampler.
      texture.colorSpace = THREE.NoColorSpace;
      texture.flipY = false;
      applyUnitySampler(texture, property);
      texture.needsUpdate = true;
      drawn.set(key, new WeakRef(texture));
      return texture;
    }).finally(() => loading.delete(key));
    loading.set(key, pending);
  }
  return pending;
}

function parseHexColor(hex: string | undefined, fallback: UnityColor): UnityColor {
  const match = hex?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!match) return fallback;
  return {
    r: parseInt(match[1], 16) / 255,
    g: parseInt(match[2], 16) / 255,
    b: parseInt(match[3], 16) / 255,
    a: 1,
  };
}

export function hasSekaiCharacterEye(runtimeExtension: unknown): boolean {
  const controllers = (runtimeExtension as { characterControllers?: Record<string, unknown> } | null)?.characterControllers;
  return Boolean(controllers?.eye ?? controllers?.Eye);
}

// The serialized SekaiCharacterEye of the Face prefab, as exported in runtimeExtension.characterControllers.eye.
export function readSekaiCharacterEyeSerialized(runtimeExtension: unknown): SekaiCharacterEyeSerialized {
  const record = (value: unknown, what: string): Record<string, unknown> => {
    if (!value || typeof value !== "object") {
      throw new Error(`runtime extension has no ${what}`);
    }
    return value as Record<string, unknown>;
  };
  const field = (source: Record<string, unknown>, name: string) =>
    source[name] ?? source[name.charAt(0).toUpperCase() + name.slice(1)];
  const number = (source: Record<string, unknown>, name: string, what: string) => {
    const value = field(source, name);
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`${what}.${name} is not a number`);
    }
    return value;
  };
  const extension = record(runtimeExtension, "runtime extension");
  const controllers = record(field(extension, "characterControllers"), "characterControllers");
  const eye = record(field(controllers, "eye"), "characterControllers.eye (SekaiCharacterEye)");
  const color = (name: string): UnityColor => {
    const value = record(field(eye, name), `SekaiCharacterEye.${name}`);
    const what = `SekaiCharacterEye.${name}`;
    return { r: number(value, "r", what), g: number(value, "g", what), b: number(value, "b", what), a: number(value, "a", what) };
  };
  const tiling = (name: string): SekaiEyeTiling => {
    const value = record(field(eye, name), `SekaiCharacterEye.${name}`);
    const what = `SekaiCharacterEye.${name}`;
    return { tileX: number(value, "tileX", what), tileY: number(value, "tileY", what), sample: number(value, "sample", what) };
  };
  return {
    lightInfluence: number(eye, "lightInfluence", "SekaiCharacterEye"),
    lightInfluenceForEyeHighlight: number(eye, "lightInfluenceForEyeHighlight", "SekaiCharacterEye"),
    tintColor: color("tintColor"),
    emissionColor: color("emissionColor"),
    baseTiling: tiling("baseTiling"),
    highlightTiling: tiling("highlightTiling"),
  };
}

export type OfficialCharacter = {
  renderer: OfficialCharacterRenderer;
  model: CharacterModelMaterials;
  eye: SekaiCharacterEye | null;
  states: OfficialMaterialState[];
};

export async function installOfficialCharacter(options: {
  root: THREE.Object3D;
  // The renderers' material slots (body first, then face / hair / accessory) and the character (SetupFace).
  materialSlots: RuntimeMaterialSlot[];
  characterId: number;
  textureLoader: RuntimeTextureLoader;
  globals: UnityShaderGlobals;
  directionalLight: SekaiDirectionalLight;
  headBone: () => THREE.Object3D | null;
  // Renderer transforms by Unity Transform path id (the prefab source graph).
  transformByPathId: (pathId: number) => THREE.Object3D | null;
  runtimeExtension: unknown;
  // gameCharacterUnits skinColorCode / skinShadowColorCode1 / 2 of the role (what the game passes to SetupSkin).
  skinColors?: { default: string; shadow1: string; shadow2: string } | null;
}): Promise<OfficialCharacter> {
  const { root, textureLoader, globals } = options;
  const slots = options.materialSlots;
  const stateByKey = new Map<string, OfficialMaterialState>();
  const states: OfficialMaterialState[] = [];
  await Promise.all(
    slots.map(async (slot) => {
      const raw = slot.rawMaterial;
      if (!raw) {
        throw new Error(`material slot ${slot.materialKey} has no raw material`);
      }
      const table = await loadOfficialShaderTable(resolveOfficialShaderName(raw));
      selectOfficialSubShader(table, globals.maximumLOD);
      const textures = new Map<string, THREE.Texture | null>();
      await Promise.all(
        raw.textureProperties.map(async (property) => {
          textures.set(property.name, await loadRawTexture(textureLoader, property));
        })
      );
      const state = new OfficialMaterialState(table, slot.materialName ?? "", raw, (name) => textures.get(name) ?? null);
      stateByKey.set(slot.materialKey, state);
      states.push(state);
    })
  );

  const sources: OfficialRendererSource[] = [];
  const modelRenderers: CharacterModelRenderer[] = [];
  const shaderOf = new Map<OfficialMaterialState, string>();
  for (const slot of slots) {
    const state = stateByKey.get(slot.materialKey);
    if (state && slot.rawMaterial) shaderOf.set(state, resolveOfficialShaderName(slot.rawMaterial));
  }
  // CharacterModel.Face: FindChildByName(gameObject, "Face", IgnoreNamespace).
  let face: { mesh: THREE.Mesh; slots: OfficialRendererSource["slots"] } | null = null;
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.userData.pjskNativeUnityMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const meshSlots: OfficialRendererSource["slots"] = [];
    const modelMaterials: CharacterModelRenderer["materials"] = [];
    materials.forEach((material, slotIndex) => {
      const key = material.userData.pjskMaterialKey;
      const state = typeof key === "string" ? stateByKey.get(key) : undefined;
      if (!state) {
        throw new Error(`mesh ${mesh.name} slot ${slotIndex}: material ${key} has no exported slot`);
      }
      meshSlots.push({ slotIndex, state });
      modelMaterials.push({ state, type: classifyCharacterMaterial(state.name) });
    });
    sources.push({ mesh, rootBone: (mesh.userData.pjskUnityRootBone as THREE.Object3D | null) ?? null, slots: meshSlots });
    if (!face && mesh.name.replace(/^.*:/, "") === "Face") {
      face = { mesh, slots: meshSlots };
    }
    // CharacterModel caches renderers by GameObject name (renderer.gameObject.name).
    modelRenderers.push({ gameObjectName: mesh.name, materials: modelMaterials });
  });

  const mirrorRotation = (object: THREE.Object3D): UnityQuaternion => {
    const q = object.getWorldQuaternion(new THREE.Quaternion());
    return [q.x, -q.y, -q.z, q.w];
  };
  const model = new CharacterModelMaterials(modelRenderers, () => {
    const head = options.headBone();
    return head ? { rotation: mirrorRotation(head) } : null;
  });
  // CharacterModel.Setup order (0x540FAF8): stencil / queue, directional light, reflection, dither texture,
  // accessory flag, skin.
  model.setupFormation(0);
  model.setupDirectionalLight(() => options.directionalLight.transform.rotation, options.directionalLight.characterDirectionalLightData);
  // SetupCharacterSettings: the Face's SekaiCharacterEye (Setup3DType -1: no MusicVideoModel in CostumeShop).
  let eye: SekaiCharacterEye | null = null;
  const faceRenderer = face as { mesh: THREE.Mesh; slots: OfficialRendererSource["slots"] } | null;
  // A face prefab without the component (Len's 23/0383a): nothing drives its eye materials, they keep their stored values.
  if (faceRenderer && hasSekaiCharacterEye(options.runtimeExtension)) {
    eye = new SekaiCharacterEye(readSekaiCharacterEyeSerialized(options.runtimeExtension));
    const faceMesh = faceRenderer.mesh;
    eye.setup(
      {
        materials: faceRenderer.slots.map(({ state }) => ({ name: state.name, shader: shaderOf.get(state) ?? "", state })),
        blendShapeIndex: (name) => faceMesh.morphTargetDictionary?.[name] ?? -1,
        // Face motion stores Unity weight / 100.
        blendShapeWeight: (index) => {
          const influences = faceMesh.morphTargetInfluences;
          return influences && index >= 0 && index < influences.length ? Math.fround(influences[index] * 100) : 0;
        },
      },
      options.characterId,
      "None"
    );
  }
  model.updateReflection();
  model.setupDitherTexture(getBayerMatrixTexture());
  model.setupAccessoryMaterial();
  const skin = options.skinColors;
  if (!skin) {
    throw new Error("installOfficialCharacter: the role's skin colors (gameCharacterUnits) are required");
  }
  const white: UnityColor = { r: 1, g: 1, b: 1, a: 1 };
  model.setupSkin(parseHexColor(skin.default, white), parseHexColor(skin.shadow1, white), parseHexColor(skin.shadow2, white));
  // CharacterModelRenderStudio.ChangeModelCore 0x63cb988 then calls SetupFormation(0) and SetupHairShadow(true)
  // 0x540DD6C: GetComponentInChildren<SekaiCharacterHair> (none: a warning, nothing set up), Setup with the
  // CharacterModel's head transform, OnUpdate appended to characterAction.
  model.setupFormation(0);
  const hairSerialized = readSekaiCharacterHair(options.runtimeExtension);
  if (hairSerialized) {
    const hairTransform = options.transformByPathId(hairSerialized.rendererTransformPathId);
    if (!hairTransform) throw new Error("SekaiCharacterHair renderer transform is not in the character");
    const hair = new SekaiCharacterHair(hairSerialized, () =>
      sources.filter((source) => source.mesh.parent === hairTransform).flatMap((source) => source.slots.map(({ state }) => state))
    );
    if (options.headBone()) hair.setup(options.headBone, true);
    model.addCharacterAction(() => hair.onUpdate());
  }
  const renderer = new OfficialCharacterRenderer(sources, globals);
  return { renderer, model, eye, states };
}
