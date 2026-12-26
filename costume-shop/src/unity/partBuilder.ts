// A costume part (body / head / hair / head_optional) built from its original bundle, in the PartRuntimePackage
// shape the composer takes: native meshes (every enabled renderer of the prefab, full renderer bone arrays, all blend
// shapes with their Unity names), material slots with the Material's serialized properties, the SpringBone runtime
// data, character controllers and mount.
// Color variations follow ModelUtility.CreateCharacterGameObject (0x4EC5018 / 0x4EC53AC): tex_body_C / _S / _H
// (tex_acc_* for accessories) replace _MainTex / _ShadowTex / _ValueTex of the renderer's shared material.

import type { PartRegistryEntry,PartRuntimePackage } from "../parts/runtimePartComposer";
import type { RuntimeMaterialSlot } from "../runtime/runtimeTypes";
import { buildCharacterControllers,buildPartSpringBone,exportSpringBone } from "./partSpring";
import { ClassId,type OriginalBundle,type UnityGameObject } from "./unityBundle";
import { decodeMesh,type UnityMeshObject } from "./unityMesh";
import type { PPtr,SerializedObject } from "./unityFile";
import { partMesh } from "./gameResources";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export type OriginalPartType = "body" | "head" | "hair" | "head_optional";

export type BundleResolver = (cabName: string) => OriginalBundle | null;

// Texture reference handed to the official material installer (resolved by OriginalTextureSource).
export const originalTextureUri = (cab: string, pathId: bigint) => `original:${cab}:${pathId}`;

// CRC-32 (IEEE, as Unity's animation binding attribute hash and AssetStudio's SevenZip CRC).
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
// Names of properties and paths, asked for again and again.
const crcs = new Map<string, number>();
export function crc32(text: string) {
  let crc = crcs.get(text);
  if (crc === undefined) {
    if (crcs.size > 1 << 16) crcs.clear();
    crcs.set(text, crc = crcOf(text));
  }
  return crc;
}
function crcOf(text: string) {
  const bytes = new TextEncoder().encode(text);
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export type UnityMaterial = {
  m_Name: string;
  m_Shader: PPtr;
  m_ValidKeywords: string[];
  m_InvalidKeywords: string[];
  m_LightmapFlags: number;
  m_EnableInstancingVariants: boolean;
  m_DoubleSidedGI: boolean;
  m_CustomRenderQueue: number;
  stringTagMap: { first: string; second: string }[];
  disabledShaderPasses: string[];
  m_SavedProperties: {
    m_TexEnvs: { first: string; second: { m_Texture: PPtr; m_Scale: { x: number; y: number }; m_Offset: { x: number; y: number } } }[];
    m_Ints: { first: string; second: number }[];
    m_Floats: { first: string; second: number }[];
    m_Colors: { first: string; second: { r: number; g: number; b: number; a: number } }[];
  };
};

type UnityTexture2D = {
  m_Name: string;
  m_Width: number;
  m_Height: number;
  m_TextureFormat: number;
  m_MipCount: number;
  m_ColorSpace: number;
  m_TextureSettings: { m_FilterMode: number; m_Aniso: number; m_MipBias: number; m_WrapU: number; m_WrapV: number; m_WrapW: number };
};

type TextureRef = { bundle: OriginalBundle; object: SerializedObject };

function resolveTexture(bundle: OriginalBundle, pptr: PPtr, resolve: BundleResolver): TextureRef | null {
  if (pptr.m_PathID === 0n) return null;
  const owner = pptr.m_FileID === 0 ? bundle : (() => {
    const cab = bundle.externalCab(pptr.m_FileID);
    return cab ? resolve(cab) : null;
  })();
  check(owner, `${bundle.name}: texture ${pptr.m_FileID}:${pptr.m_PathID} is in a bundle that is not loaded`);
  const object = owner.object(pptr.m_PathID);
  check(object && object.classId === ClassId.Texture2D, `${owner.name}: ${pptr.m_PathID} is not a Texture2D`);
  return { bundle: owner, object };
}

// The bundle that holds a renderer's mesh or material: the part's own or another one it depends on (body 2226/ladies_m
// draws the mesh of 2226/ladies_l); null for an empty reference and for Unity's built-in resources.
export function ownerOf(bundle: OriginalBundle, pptr: PPtr | null, resolve: BundleResolver): OriginalBundle | null {
  if (!pptr || pptr.m_PathID === 0n) return null;
  if (pptr.m_FileID === 0) return bundle;
  const cab = bundle.externalCab(pptr.m_FileID);
  return cab ? resolve(cab) : null;
}

function textureProperty(name: string, pptr: PPtr, env: { m_Scale: { x: number; y: number }; m_Offset: { x: number; y: number } }, texture: TextureRef | null) {
  const t = texture?.object.read<UnityTexture2D>();
  return {
    name,
    textureName: t?.m_Name ?? null,
    textureFileId: pptr.m_FileID,
    texturePathId: Number(pptr.m_PathID),
    textureKey: pptr.m_PathID === 0n ? null : `ref:${pptr.m_FileID}:${pptr.m_PathID}`,
    scaleX: env.m_Scale.x,
    scaleY: env.m_Scale.y,
    offsetX: env.m_Offset.x,
    offsetY: env.m_Offset.y,
    colorSpace: t?.m_ColorSpace ?? 0,
    uri: texture ? originalTextureUri(texture.bundle.cabName, texture.object.pathId) : null,
    sourceWidth: t?.m_Width ?? 0,
    sourceHeight: t?.m_Height ?? 0,
    sourceMipCount: t?.m_MipCount ?? 0,
    sourceFormat: t?.m_TextureFormat ?? 0,
    filterMode: t?.m_TextureSettings.m_FilterMode ?? 0,
    anisoLevel: t?.m_TextureSettings.m_Aniso ?? 0,
    mipBias: t?.m_TextureSettings.m_MipBias ?? 0,
    wrapU: t?.m_TextureSettings.m_WrapU ?? 0,
    wrapV: t?.m_TextureSettings.m_WrapV ?? 0,
    wrapW: t?.m_TextureSettings.m_WrapW ?? 0,
  };
}

export function rawMaterial(bundle: OriginalBundle, material: UnityMaterial, resolve: BundleResolver,
  textureResolver = resolveTexture) {
  const p = material.m_SavedProperties;
  return {
    shaderFileId: material.m_Shader.m_FileID,
    shaderPathId: Number(material.m_Shader.m_PathID),
    shaderKey: `ref:${material.m_Shader.m_FileID}:${material.m_Shader.m_PathID}`,
    textureProperties: p.m_TexEnvs.map((e) =>
      textureProperty(e.first, e.second.m_Texture, e.second, textureResolver(bundle, e.second.m_Texture, resolve))
    ),
    colorProperties: p.m_Colors.map((e) => ({ name: e.first, ...e.second })),
    floatProperties: p.m_Floats.map((e) => ({ name: e.first, value: e.second })),
    intProperties: p.m_Ints.map((e) => ({ name: e.first, value: e.second })),
    validKeywords: [...material.m_ValidKeywords],
    invalidKeywords: [...material.m_InvalidKeywords],
    lightmapFlags: material.m_LightmapFlags,
    enableInstancingVariants: material.m_EnableInstancingVariants,
    doubleSidedGi: material.m_DoubleSidedGI,
    customRenderQueue: material.m_CustomRenderQueue,
    stringTags: Object.fromEntries(material.stringTagMap.map((e) => [e.first, e.second])),
    disabledShaderPasses: [...material.disabledShaderPasses],
  };
}

function classifyMaterialKind(partType: OriginalPartType, materialName: string, hasFaceShadowTex: boolean) {
  const name = materialName.toLowerCase();
  if (partType === "body") return name.includes("skin") ? "skin" : "body";
  if (partType === "head_optional") return "accessory";
  if (name.includes("eyelash")) return "eyelash";
  if (name.includes("eyebrow")) return "eyebrow";
  if (name.includes("eye_highlight") || name.includes("_ehl_")) return "eyelight";
  if (name.includes("_eye")) return "eye";
  if (name.includes("_hair_")) return "hair";
  if (name.includes("_acc_")) return "accessory";
  return hasFaceShadowTex ? "face_sdf" : "face";
}

// AssetBundle.LoadAsset<Texture2D>(name): the first container entry whose asset name is `name` (body 0029/03 stores
// tex_body_h.png and tex_body_h.tga). Spaces around a name do not count (accessory 0217/a03/01 stores "tex_acc_h .png").
export function loadTextureAsset(bundle: OriginalBundle, name: string): SerializedObject {
  const hits = bundle.assetBundle.m_Container.filter((e) => {
    const file = e.first.split("/").pop()!.replace(/\.[^.]+$/, "").trim();
    const o = bundle.local(e.second.asset);
    return o?.classId === ClassId.Texture2D && file.toLowerCase() === name.toLowerCase();
  });
  check(hits.length > 0, `${bundle.name}: no texture named ${name}`);
  return bundle.local(hits[0]!.second.asset)!;
}

export type OriginalPartInput = {
  entry: PartRegistryEntry;
  partType: OriginalPartType;
  bundle: OriginalBundle;
  colorBundle: OriginalBundle | null;
  resolveBundle: BundleResolver;
  attachNode?: string | null;
};

const RESOURCE_BY_PART: Record<OriginalPartType, string> = { body: "body", head: "face", hair: "face", head_optional: "optional" };

export function buildOriginalPart(input: OriginalPartInput): PartRuntimePackage {
  const { entry, partType, bundle } = input;
  const preferred = entry.prefabName;
  const resourceName = preferred && bundle.assetBundle.m_Container.some(e => e.first.endsWith(`/${bundle.name}/${preferred}.prefab`))
    ? preferred : RESOURCE_BY_PART[partType];
  const resource = bundle.resource(resourceName, `/${bundle.name}/${resourceName}.prefab`);
  const springPartKind = partType === "body" ? "Body" : "Head";
  const spring = exportSpringBone(bundle, resource.objects, springPartKind, bundle.name);
  const springBone = buildPartSpringBone(partType, spring);
  const meshPartKind = partType === "body" ? "Body" : partType === "head_optional" ? "Accessory" : "Head";
  const graph = spring.prefabGraph;
  const transformPathById = new Map(graph.transforms.map((t) => [t.pathId as number, t.transformPath as string]));
  const warnings: string[] = [];

  // Native meshes: every enabled renderer of the prefab.
  const meshes: Record<string, unknown>[] = [];
  // With the renderer each slot belongs to, for the color variation below.
  const materialSlots: (RuntimeMaterialSlot & { rendererPathId?: number })[] = [];
  const seenSlots = new Set<string>();
  for (const renderer of graph.renderers) {
    if (!renderer.enabled) continue;
    const object = resource.objects.find((o) => Number(o.pathId) === renderer.pathId)!;
    const r = object.read<{ m_GameObject: PPtr; m_Materials: PPtr[]; m_Mesh?: PPtr; m_Bones?: PPtr[]; m_RootBone?: PPtr }>();
    let meshPptr: PPtr | null = null;
    if (object.classId === ClassId.SkinnedMeshRenderer) {
      meshPptr = r.m_Mesh ?? null;
    } else {
      const go = bundle.read<UnityGameObject>(r.m_GameObject)!;
      const filter = go.m_Component.map((c) => bundle.local(c.component)).find((c) => c?.classId === ClassId.MeshFilter);
      meshPptr = filter ? filter.read<{ m_Mesh: PPtr }>().m_Mesh : null;
    }
    const owner = ownerOf(bundle, meshPptr, input.resolveBundle);
    const meshObject = owner?.object(meshPptr!.m_PathID) ?? partMesh(bundle, meshPptr);
    if (!meshObject) {
      warnings.push(`${meshPartKind} renderer '${renderer.transformPath}' has no mesh.`);
      continue;
    }
    const mesh = decodeMesh(meshObject.readOnce<UnityMeshObject>(), (path, offset, size) => (owner ?? bundle).stream(path, offset, size));
    // Unity skinning pairs bones[i] with bindposes[i]; bones beyond the bind pose count are unused (face/Face ships
    // 43 bones for 24 bind poses). Vertex bone indices address that common range.
    const bindPoseCount = mesh.bindPoses.length / 16;
    const allBones = r.m_Bones ?? [];
    check(allBones.length === 0 || allBones.length >= bindPoseCount, `${renderer.transformPath}: ${allBones.length} bones for ${bindPoseCount} bind poses`);
    const bones = allBones.slice(0, bindPoseCount);
    const weightedBones = new Set<number>();
    if (mesh.skinIndices && mesh.skinWeights) {
      for (let i = 0; i < mesh.skinIndices.length; i++) {
        if (mesh.skinWeights[i] === 0) continue;
        check(mesh.skinIndices[i]! < bones.length, `${renderer.transformPath}: vertex bone index ${mesh.skinIndices[i]} >= ${bones.length}`);
        weightedBones.add(mesh.skinIndices[i]!);
      }
    }
    // An empty bone slot (null PPtr) is legal in Unity while no vertex weighs on it: face/17/0097n's Face lists 27 of
    // its 46 bones as null. Its path is "" (the runtime fills the slot with a placeholder; the slot keeps the index).
    const bonePaths = bones.map((b, index) => {
      if (Number(b.m_PathID) === 0) {
        check(!weightedBones.has(index), `${renderer.transformPath}: vertices weigh on the empty bone slot ${index}`);
        return "";
      }
      const path = transformPathById.get(Number(b.m_PathID));
      check(path, `${renderer.transformPath}: bone ${b.m_PathID} is not in the prefab`);
      return path;
    });
    check(mesh.submeshes.length <= r.m_Materials.length, `${renderer.transformPath}: ${mesh.submeshes.length} sub-meshes, ${r.m_Materials.length} materials`);
    const meshName = (renderer.transformPath as string).split("/").pop()!;
    const rootBonePath = renderer.rootBonePathId !== undefined ? transformPathById.get(renderer.rootBonePathId as number) ?? null : null;
    const submeshes = mesh.submeshes.map((sub, slotIndex) => {
      const m = r.m_Materials[slotIndex]!;
      const materialOwner = ownerOf(bundle, m, input.resolveBundle);
      const material = materialOwner?.object(m.m_PathID)?.read<UnityMaterial>();
      check(materialOwner && material, `${renderer.transformPath}: material slot ${slotIndex} is empty or in no loaded bundle`);
      const materialKey = `${m.m_FileID}:${m.m_PathID}`;
      const slotKey = `${meshName}::${slotIndex}::${materialKey}`;
      if (!seenSlots.has(slotKey)) {
        seenSlots.add(slotKey);
        const raw = rawMaterial(materialOwner, material, input.resolveBundle);
        const hasFaceShadow = raw.textureProperties.some((t) => t.name === "_FaceShadowTex" && t.texturePathId !== 0);
        materialSlots.push({
          part: partType,
          meshName,
          slotIndex,
          materialKey,
          materialFileId: m.m_FileID,
          materialPathId: Number(m.m_PathID),
          materialName: material.m_Name,
          materialKind: classifyMaterialKind(partType, material.m_Name, hasFaceShadow),
          isAccessory: partType === "head_optional",
          rawMaterial: raw,
          rendererPathId: renderer.pathId,
        });
      }
      return { slotIndex, materialKey, materialFileId: m.m_FileID, materialPathId: Number(m.m_PathID), materialName: material.m_Name, start: sub.start, count: sub.count, indices: sub.indices };
    });
    const n = mesh.vertexCount;
    meshes.push({
      partKind: meshPartKind,
      meshPath: renderer.transformPath,
      meshName,
      rendererPathId: renderer.pathId,
      rendererTransformPathId: renderer.transformPathId,
      rendererTransformPath: renderer.transformPath,
      rootBonePathId: renderer.rootBonePathId ?? null,
      rootBonePath,
      bonePathIds: bones.map((b) => Number(b.m_PathID)),
      bonePaths,
      boneInverseBindMatrices: bones.length ? mesh.bindPoses : new Float32Array(0),
      submeshes,
      positions: mesh.positions,
      normals: mesh.normals ?? new Float32Array(n * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)),
      tangents: mesh.tangents ?? new Float32Array(0),
      uv0: mesh.uv[0] ?? new Float32Array(n * 2),
      uv1: mesh.uv[1] ?? new Float32Array(0),
      uv2: mesh.uv[2] ?? new Float32Array(0),
      ...(mesh.colors ? { colors: mesh.colors } : {}),
      ...(bones.length && mesh.skinIndices ? { skinIndices: mesh.skinIndices, skinWeights: mesh.skinWeights } : {}),
      morphTargets: mesh.morphs.map((m) => ({
        name: m.name,
        indices: m.indices,
        hasPositionDeltas: true,
        positionDeltas: m.positionDeltas,
        hasNormalDeltas: m.normalDeltas !== null,
        normalDeltas: m.normalDeltas ?? new Float32Array(0),
        hasTangentDeltas: m.tangentDeltas !== null,
        tangentDeltas: m.tangentDeltas ?? new Float32Array(0),
      })),
    });
  }
  check(meshes.length > 0 || partType === "head_optional", `${bundle.name}: ${resourceName} has no renderers`);

  // Color variation (ModelUtility.CreateCharacterGameObject): the first material of the part's renderer.
  if (input.colorBundle && (partType === "body" || partType === "head_optional")) {
    const prefix = partType === "body" ? "tex_body" : "tex_acc";
    const renderer = partType === "body"
      ? graph.renderers.find((r) => r.typeName === "SkinnedMeshRenderer")
      : graph.renderers.find((r) => r.typeName === "MeshRenderer");
    check(renderer, `${bundle.name}: no renderer for the color variation`);
    const slot = materialSlots.find((s) => s.rendererPathId === renderer.pathId && s.slotIndex === 0);
    check(slot, `${bundle.name}: renderer ${renderer.transformPath} has no material`);
    const cb = input.colorBundle;
    const overrides: Record<string, SerializedObject> = {
      _MainTex: loadTextureAsset(cb, `${prefix}_C`),
      _ShadowTex: loadTextureAsset(cb, `${prefix}_S`),
      _ValueTex: loadTextureAsset(cb, `${prefix}_H`),
    };
    const raw = slot.rawMaterial;
    raw.textureProperties = raw.textureProperties.map((t) => {
      const texture = overrides[t.name];
      if (!texture) return t;
      const pptr: PPtr = { m_FileID: 0, m_PathID: texture.pathId };
      return { ...textureProperty(t.name, pptr, { m_Scale: { x: t.scaleX, y: t.scaleY }, m_Offset: { x: t.offsetX, y: t.offsetY } }, { bundle: cb, object: texture }), textureKey: `ref:color:${texture.pathId}` };
    });
  }
  for (const slot of materialSlots) delete slot.rendererPathId;

  const rootNodeName = (resource.root.read<UnityGameObject>()).m_Name;
  const adjustments = partType === "head_optional" && spring.accessoryTransformAdjustments.length
    ? Object.fromEntries(spring.accessoryTransformAdjustments.map((a) => [a.faceId, { position: a.position, rotationEulerDegrees: a.rotationEulerDegrees, scale: a.scale }]))
    : null;
  const runtime = {
    version: "original-1",
    packagePath: entry.packagePath,
    part: {
      costume3dId: entry.costume3dId,
      partType,
      characterId: entry.characterId,
      unit: entry.unit ?? null,
      name: entry.name ?? null,
      modelAssetbundleName: entry.modelAssetbundleName ?? null,
      headCostume3dAssetbundleType: entry.headCostume3dAssetbundleType ?? null,
    },
    source: {
      // The composer reads the face id ("01/0016") from bundlePath for accessory transform adjustments.
      bundlePath: bundle.name,
      colorVariationBundlePath: input.colorBundle?.name ?? null,
    },
    mount: {
      mountKind: partType === "body" ? "character_root" : partType === "head_optional" ? "attach_node" : "head_origin",
      rootNodeName,
      attachNode: input.attachNode ?? null,
      ...(adjustments ? { accessoryTransformAdjustments: adjustments } : {}),
    },
    nativeMeshes: { version: "0414", coordinateSpace: "assetstudio-modelconverter-viewer-space", meshes, warnings },
    materialSlots,
    springBone: springBone as unknown as Record<string, unknown>,
    characterControllers: buildCharacterControllers(spring),
    warnings: [...springBone.warnings, ...warnings],
  } as PartRuntimePackage;
  if (partType === "body" && resourceName !== "body") {
    // The engine's assembled rig addresses the prefab root as "body". Keep the
    // authored variant's children, meshes and serialized components beneath that root.
    function normalize(value: unknown): unknown {
      if (typeof value === "string" && (value === resourceName || value.startsWith(`${resourceName}/`))) {
        return `body${value.slice(resourceName.length)}`;
      }
      if (value && typeof value === "object" && !ArrayBuffer.isView(value)) {
        const fields = value as Record<string, unknown>;
        for (const key of Object.keys(fields)) fields[key] = normalize(fields[key]);
      }
      return value;
    }
    normalize(runtime);
  }
  return runtime;
}
