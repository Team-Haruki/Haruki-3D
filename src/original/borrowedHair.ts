// Experimental: a role wears a hairstyle of another character, recoloured with the colours of the role character's
// own default hair (hairRecolor.ts) and fitted to the role's face. A hair bundle (face/<id>/<hair>) is the whole head:
// the Face mesh (face, eyes, brows, lashes) and the Hair mesh on one atlas. Heads are close in size across characters
// of a gender, so the borrowed part is the donor's part (its hierarchy, Hair mesh, spring bones and hair controller)
// with the role's own Face mesh, face materials and eye controller put back, the Face mesh's bones rebound by path to
// the donor's hierarchy (the role's own hair bones, which the Face mesh lists without weighing on them, go to Head).
// Faces still differ by a few percent (half-width 0.051 - 0.059 m in head space, 2026-11-14), so the role's face takes
// the donor face's outer edge, the donor's ears and the donor's skin where it has none itself, and the Hair mesh follows
// the role's face where the two lie apart (joinFaceAndHair). The borrowed hair joins the role's part set as a registry
// entry of its own (costume3dId -<donor hair costume3dId>, packagePath under "borrowed-hair:"), its hair material's colour and shadow textures swapped for recoloured copies under "original:recolor/..." uris (the
// donor's own atlas is left as it is), and the role's face colour texture for a copy with the forehead's hair shadow
// redrawn from the borrowed hair's geometry (faceHairShadow.ts) under an "original:hairshadow/..." uri.

import * as THREE from "three";
import type { OriginalPartProvider } from "../unity/originalPartProvider";
import type { PartPackageSet,PartRegistryEntry,PartRuntimePackage } from "../parts/runtimePartComposer";
import { decodeTexturePayloadRgba8,originalTextureSource } from "../unity/originalTextures";
import { ornamentMask,type HairParts } from "./hairOrnaments";
import { blendHairTones,hairClasses,rasterizeUvMask,type HairTones,type RgbaPixels } from "./hairRecolor";
import { hairWork } from "./hairWork";
import { conformFaceEdge,nearestOnSkin,outerEdge,splitEars,uncoveredSkin,unturnedTriangles,type HeadSkin } from "./faceConform";
import { recolorSkin,type SkinCodes } from "./skinRecolor";
import { hairCylinderMap,hairMapRows,medianColor,paintHairShadow,rasterizeUvAttribute,SIDE_FROM } from "./faceHairShadow";

const PREFIX = "borrowed-hair:";
const BODY_PREFIX = "borrowed-body:";
const RECOLORED = ["_MainTex", "_ShadowTex"] as const;
// How far around a point of the role's face that lies off the donor's the hair follows it, and how much at most
// (metres).
const FIT_SPREAD = 0.008;
const FIT_LIMIT = 0.012;
// Along the donor face's outer edge, where the wearer's skin is the donor's, the hair stays: up to the first distance,
// free from the second (metres).
const FIT_EDGE = [0.006, 0.015] as const;

type BorrowedSource = {
  source: PartRegistryEntry;
  palette: PartRegistryEntry;
  roleCharacterId: number;
  // A body's skin colours: the lender's (painted on its own outfit) and the role's.
  skin?: { from: SkinCodes; to: SkinCodes } | null;
};
const sources = new WeakMap<PartPackageSet, Map<string, BorrowedSource>>();

export const isBorrowedHairPackagePath = (packagePath: string) => packagePath.startsWith(PREFIX);
export const isBorrowedBodyPackagePath = (packagePath: string) => packagePath.startsWith(BODY_PREFIX);


function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

/**
 * The part set's registry entry for a hair of `donorCharacterId` (`donorHairCostume3dId`, a hair of the donor's own
 * role; null: its default hair) on the set's role, added on first use. The donor hair's head-type variants come
 * along, each under its own borrowed path.
 */
export type BorrowedPartType = "hair" | "head" | "body";

/** The registry costume3dId of a borrowed part (negative: no master row has it). */
export const borrowedCostumeId = (donorCostume3dId: number) => -donorCostume3dId;

/**
 * The part set's registry entry for a part of `donorCharacterId` on the set's role, added on first use: a hair
 * (`costume3dId` null: its default), a complete head (a head_and_hair head: its hair and accessories, as a hair) or a
 * body (null: its default outfit, the preset body of `donorUnit` or its own unit; else that body of the unit; in the
 * donor's figure: the game ships a character's own outfits in its figure only).
 * Hairs and heads are rebuilt on the role's face (buildBorrowedHairPackage); a body is the donor's as it is. A hair's
 * head-type variants come along, each under its own borrowed path.
 */
export async function ensureBorrowedEntry(
  provider: OriginalPartProvider,
  partSet: PartPackageSet,
  partType: BorrowedPartType,
  donorCharacterId: number,
  donorCostume3dId: number | null = null,
  donorUnit: string | null = null
): Promise<PartRegistryEntry> {
  const role = partSet.role;
  check(role, "a borrowed part needs the part set's role");
  check(donorCharacterId !== role.characterId, "a character cannot borrow its own parts");
  const donor = await provider.roleIndex(donorCharacterId, donorUnit ?? await provider.characterUnit(donorCharacterId));
  const id = donorCostume3dId ?? (partType === "hair" ? donor.role.hairCostume3dId : partType === "body" ? donor.role.bodyCostume3dId : null);
  check(id != null, `character ${donorCharacterId}: a borrowed head needs its costume3dId`);
  const costume3dId = borrowedCostumeId(id);
  const existing = partSet.registry.find((e) => e.partType === partType && e.costume3dId === costume3dId);
  if (existing) return existing;

  const source = donor.registry.find((e) => e.partType === partType && e.costume3dId === id);
  check(source?.bundlePath, `character ${donorCharacterId} has no ${partType} ${id}`);
  if (partType === "head") {
    check(source.headCostume3dAssetbundleType?.toLowerCase() === "head_and_hair", `head ${id} of character ${donorCharacterId} is not a complete head (head_and_hair)`);
  }
  const palette = partSet.registry.find((e) => e.partType === "hair" && e.costume3dId === role.hairCostume3dId);
  check(palette?.bundlePath, `role ${role.characterId} has no default hair bundle`);

  const map = sources.get(partSet) ?? new Map<string, BorrowedSource>();
  sources.set(partSet, map);
  const prefix = partType === "body" ? BODY_PREFIX : PREFIX;
  const borrowedPath = (packagePath: string) => `${prefix}${role.characterId}:${donorCharacterId}:${packagePath}`;
  const skin = partType === "body" && donor.role.skinColors && role.skinColors
    ? { from: donor.role.skinColors, to: role.skinColors }
    : null;
  map.set(borrowedPath(source.packagePath), { source, palette, roleCharacterId: role.characterId, skin });
  const variants = source.headTypeVariants
    ? Object.fromEntries(Object.entries(source.headTypeVariants).flatMap(([type, variant]) => {
      if (!variant) return [];
      map.set(borrowedPath(variant.packagePath), {
        source: { ...source, bundlePath: variant.bundlePath, packagePath: variant.packagePath },
        palette,
        roleCharacterId: role.characterId,
      });
      return [[type, { bundlePath: variant.bundlePath, packagePath: borrowedPath(variant.packagePath) }]];
    }))
    : null;
  const entry: PartRegistryEntry = {
    ...source,
    characterId: role.characterId,
    unit: role.unit,
    costume3dId,
    packagePath: borrowedPath(source.packagePath),
    headTypeVariants: variants,
  };
  // A new array: the role index's registry is shared with listRoleParts and must not list the borrowed part.
  partSet.registry = [...partSet.registry, entry];
  return entry;
}

/**
 * A borrowed body: the donor's part under the borrowed entry's ids, its colour and shadow textures' skin moved from the
 * lender's skin colours to the role's (skinRecolor.ts) under "original:skin/..." uris.
 */
export async function buildBorrowedBodyPackage(
  provider: OriginalPartProvider,
  partSet: PartPackageSet,
  entry: PartRegistryEntry
): Promise<PartRuntimePackage> {
  const borrowed = sources.get(partSet)?.get(entry.packagePath);
  check(borrowed, `no source for borrowed body ${entry.packagePath}`);
  const part = await provider.build(borrowed.source);
  const skin = borrowed.skin;
  const slots = ((part as { materialSlots?: MaterialSlot[] }).materialSlots ?? []);
  const replaced = new Map<string, string>();
  const textures: unknown[] = [part.textures];
  const materialSlots = !skin ? slots : slots.map((slot) => ({
    ...slot,
    rawMaterial: {
      ...slot.rawMaterial,
      textureProperties: slot.rawMaterial.textureProperties.map((t) => {
        if (!t.uri || !RECOLORED.includes(t.name as (typeof RECOLORED)[number])) return t;
        let uri = replaced.get(t.uri);
        if (!uri) {
          const from = t.uri;
          uri = `original:skin/${borrowed.roleCharacterId}/${from.slice("original:".length)}`;
          const payload = originalTextureSource().payload(from);
          check(payload, `borrowed body texture ${from} was not delivered`);
          textures.push(originalTextureSource().define(uri, payload.width * payload.height * 4, async () => {
            const pixels = recolorSkin({ width: payload.width, height: payload.height, data: await decodeTexturePayloadRgba8(payload) }, skin.from, skin.to);
            return dataTexture(pixels, payload.width, payload.height, `${payload.name} (skin)`);
          }));
          replaced.set(from, uri);
        }
        return { ...t, uri, textureKey: `${t.textureKey ?? ""}#skin/${borrowed.roleCharacterId}` };
      }),
    },
  }));
  return {
    ...part,
    textures,
    materialSlots,
    packagePath: entry.packagePath,
    part: { ...part.part, costume3dId: entry.costume3dId, characterId: entry.characterId, unit: entry.unit ?? null },
  } as unknown as PartRuntimePackage;
}

// The hair's painted tones per texel (hairRecolor.ts).
const VALUE = "_ValueTex" as const;
type HairMeshes = { meshes: NativeMesh[]; uris: Partial<Record<(typeof RECOLORED)[number] | typeof VALUE, string>> };

type NativeMesh = {
  meshName: string;
  uv0: Float32Array;
  positions?: ArrayLike<number>;
  normals?: ArrayLike<number>;
  boneInverseBindMatrices?: ArrayLike<number>;
  morphTargets?: { positionDeltas?: ArrayLike<number>; normalDeltas?: ArrayLike<number> }[];
  submeshes: { materialKey: string; indices: ArrayLike<number> }[];
  bonePaths?: string[];
  bonePathIds?: number[];
  rendererTransformPath?: string | null;
  rendererTransformPathId?: number | null;
  rootBonePath?: string | null;
  rootBonePathId?: number | null;
};
type GraphTransform = { pathId: number; transformPath: string };
type MaterialSlot = {
  slotIndex: number;
  meshName: string;
  materialName?: string;
  materialKey: string;
  rawMaterial: { textureProperties: { name: string; uri: string | null; textureKey: string | null }[] };
};

// The Hair mesh of a hair part (every mesh when none is named so): its UVs and triangles, and the colour / shadow
// texture uris of its material, and its value texture's.
function hairMeshes(part: PartRuntimePackage): HairMeshes {
  const all = ((part as { nativeMeshes?: { meshes?: NativeMesh[] } }).nativeMeshes?.meshes ?? []);
  const named = all.filter((m) => m.meshName === "Hair");
  const meshes = named.length ? named : all;
  const keys = new Set(meshes.flatMap((m) => m.submeshes.map((s) => `${m.meshName}|${s.materialKey}`)));
  const slots = ((part as { materialSlots?: MaterialSlot[] }).materialSlots ?? [])
    .filter((s) => keys.has(`${s.meshName}|${s.materialKey}`));
  const uris: HairMeshes["uris"] = {};
  for (const name of [...RECOLORED, VALUE] as const) {
    const uri = slots.flatMap((s) => s.rawMaterial.textureProperties).find((t) => t.name === name && t.uri)?.uri;
    if (uri) uris[name] = uri;
  }
  return { meshes, uris };
}

function meshMask(width: number, height: number, hair: HairMeshes) {
  const mask = new Uint8Array(width * height);
  for (const mesh of hair.meshes) {
    for (const { indices } of mesh.submeshes) rasterizeUvMask(width, height, mesh.uv0, indices, mask);
  }
  return mask;
}

// The skin texels of a Face mesh's own skin island (largest UV island of its skin submeshes) in an atlas of this size.
function skinIslandMask(face: NativeMesh | undefined, skinKeys: Set<string>, width: number, height: number) {
  if (!face) return null;
  const mask = new Uint8Array(width * height);
  for (const submesh of face.submeshes) if (skinKeys.has(submesh.materialKey)) rasterizeUvMask(width, height, face.uv0, submesh.indices, mask);
  return largestIsland(mask, width, height);
}

type FaceSkin = { face: NativeMesh | undefined; keys: Set<string> };

// Interpolate lateral position and crown-to-tip distance on the actual hair UVs. Normalize height
// independently on each hairstyle, so a long hairstyle's tip colour also reaches a bob's ends.
function hairCoordinates(meshes: NativeMesh[], face: NativeMesh | undefined, width: number, height: number) {
  const extents = face && headExtents(face);
  if (!extents) return null;
  const frame = headFrame(extents);
  const mask = new Uint8Array(width * height), xyz = new Float32Array(mask.length * 3);
  const v = new THREE.Vector3();
  let low = Infinity, high = -Infinity;
  for (const mesh of meshes) {
    const positions = headPositions(mesh);
    if (!positions) return null;
    for (let i = 0; i < positions.length; i += 3) {
      v.fromArray(positions, i);
      positions[i] = v.dot(frame.across);
      const h = positions[i + 1] = v.dot(frame.up);
      low = Math.min(low, h); high = Math.max(high, h);
    }
    for (const s of mesh.submeshes) rasterizeUvAttribute(width, height, mesh.uv0, s.indices, positions, xyz, mask);
  }
  if (!(high > low)) return null;
  return { mask, across: (i: number) => xyz[i * 3]!, lengthAt: (i: number) => (high - xyz[i * 3 + 1]!) / (high - low) };
}

// The wearer's tones over the whole hair and on its parts: left and right of the crown, the roots and the tips (at a
// quarter of the atlas's texels). Parts of too few texels are null.
async function samplePalette(image: RgbaPixels, value: RgbaPixels | null, hair: HairMeshes, face: NativeMesh | undefined) {
  const classes = hairClasses(image, meshMask(image.width, image.height, hair), value);
  const size = 256;
  const at = hairCoordinates(hair.meshes, face, size, size);
  const data = new Uint8Array(size * size * 4);
  const parts = Array.from({ length: 4 }, () => new Uint8Array(size * size));
  for (let i = 0; at && i < at.mask.length; i++) {
    if (!at.mask[i]) continue;
    const x = Math.floor((i % size + 0.5) * image.width / size);
    const y = Math.floor((Math.floor(i / size) + 0.5) * image.height / size);
    const j = y * image.width + x;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = image.data[j * 4 + c]!;
    const a = at.across(i), t = at.lengthAt(i);
    if (Math.abs(a) > 0.015 && t < 0.55) parts[a < 0 ? 0 : 1]![i] = classes[j]!;
    if (t < 0.3 || t > 0.75) parts[t < 0.3 ? 2 : 3]![i] = classes[j]!;
  }
  const enough = parts.map((part) => part.reduce((n, v) => n + (v ? 1 : 0), 0) >= 400);
  const small = { width: size, height: size, data };
  const [all, ...found] = await hairWork("hairTonesOf", [{ image, classes }, ...parts.filter((_, k) => enough[k]).map((part) => ({ image: small, classes: part }))]);
  check(all, "the wearer's hair covers no texel");
  const [left, right, root, tip] = enough.map((some) => (some ? found.shift()! : null));
  return { all, left: left!, right: right!, root: root!, tip: tip! };
}

// A split colour needs separate material groups because mirrored strands can share the same UVs.
// Classify triangles by their centre in the bind pose, keeping the original vertex and bone arrays.
function splitHair(mesh: NativeMesh, face: NativeMesh | undefined) {
  const extents = face && headExtents(face);
  const positions = headPositions(mesh);
  if (!extents || !positions || mesh.submeshes.length !== 1) return null;
  const { across } = headFrame(extents);
  const sub = mesh.submeshes[0]!;
  const v = new THREE.Vector3();
  const side = (i: number) => v.fromArray(positions, sub.indices[i]! * 3).dot(across);
  const left: number[] = [], right: number[] = [];
  for (let i = 0; i < sub.indices.length; i += 3) {
    const group = side(i) + side(i + 1) + side(i + 2) < 0 ? left : right;
    group.push(sub.indices[i]!, sub.indices[i + 1]!, sub.indices[i + 2]!);
  }
  if (!left.length || !right.length) return null;
  return [left, right].map((indices, slotIndex) => ({
    ...sub, indices: new Uint32Array(indices), slotIndex, start: slotIndex ? left.length : 0, count: indices.length,
    materialKey: slotIndex ? sub.materialKey + "#right" : sub.materialKey,
  }));
}

// How wide a split dye's two colours run into each other at the crown (metres): about two texels.
const SPLIT_WIDTH = 0.0012;

// Evaluate the colour per texel even on the split's centre triangles. Both groups follow the
// same transition at the crown instead of drawing a seam along triangle edges.
function spatialPalette(
  start: HairTones, end: HairTones, donor: RgbaPixels, meshes: NativeMesh[],
  donorFace: NativeMesh | undefined, side?: number
) {
  const { width, height } = donor;
  const uv = hairCoordinates(meshes, donorFace, width, height);
  if (!uv) return null;
  const index = new Uint8Array(width * height);
  if (side === 1) index.fill(255);
  for (let i = 0; i < index.length; i++) {
    if (!uv.mask[i]) continue;
    const t = side === undefined ? (uv.lengthAt(i) - 0.3) / 0.6 : 0.5 + uv.across(i) / SPLIT_WIDTH;
    index[i] = Math.round(255 * Math.min(1, Math.max(0, t)));
  }
  // Extend the palette one texel for bilinear samples just outside an island.
  for (let i = 0; i < index.length; i++) {
    if (uv.mask[i]) continue;
    const x = i % width;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const j = i + dy * width + dx;
        if (x + dx >= 0 && x + dx < width && uv.mask[j]) index[i] = index[j]!;
      }
    }
  }
  return blendHairTones(start, end, index);
}

async function readAtlas(uri: string) {
  const payload = originalTextureSource().payload(uri);
  check(payload, `borrowed hair texture ${uri} was not delivered`);
  const { width, height, name } = payload;
  return { width, height, name, data: await decodeTexturePayloadRgba8(payload) };
}

async function recoloredTextures(
  donorUri: string, donor: HairMeshes, skin: { donor: FaceSkin; role: FaceSkin },
  paletteImage: RgbaPixels, samples: Awaited<ReturnType<typeof samplePalette>>, donorValue: RgbaPixels | null,
  split: ReturnType<typeof splitHair>, gradient: boolean, partsOf: () => Promise<HairParts>
) {
  const [donorImage, parts] = await Promise.all([readAtlas(donorUri), partsOf()]);
  const { width, height } = donorImage;
  const spatial = gradient && samples.root && samples.tip
    ? spatialPalette(samples.root, samples.tip, donorImage, donor.meshes, skin.donor.face) : null;
  const targets = split && samples.left && samples.right
    ? split.map((sub, side) => {
      const meshes = [{ ...donor.meshes[0]!, submeshes: [sub] }];
      return spatialPalette(samples.left!, samples.right!, donorImage, meshes, skin.donor.face, side)
        ?? (side ? samples.right! : samples.left!);
    })
    : [spatial ?? samples.all];
  // The whole atlas copy: only the borrowed Hair mesh samples it (the face keeps the role's own atlas).
  const atlases = await hairWork("recolorHair", {
    donor: { width, height, data: donorImage.data },
    donorValue,
    donorMask: meshMask(width, height, donor),
    // Ornaments painted on the atlas are no hair: they neither count for its tones nor take the dye.
    ornaments: ornamentMask(parts, width, height),
    targets,
    palette: paletteImage,
    // Each atlas's own face skin colour.
    donorSkin: skinIslandMask(skin.donor.face, skin.donor.keys, width, height),
    paletteSkin: skinIslandMask(skin.role.face, skin.role.keys, paletteImage.width, paletteImage.height),
  });
  return atlases.map(pixels => dataTexture(pixels, width, height, `${donorImage.name} (recoloured)`));
}

function dataTexture(pixels: Uint8Array, width: number, height: number, name: string) {
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = name;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// The mesh's mesh-space -> Head-space matrix (its Head bone's inverse bind pose), or null when it has no Head bone.
function headSpace(mesh: NativeMesh) {
  const index = (mesh.bonePaths ?? []).findIndex((path) => path === "Head" || path.endsWith("/Head"));
  const values = mesh.boneInverseBindMatrices;
  if (index < 0 || !values || values.length < (index + 1) * 16) return null;
  return new THREE.Matrix4().fromArray(Array.from({ length: 16 }, (_, k) => values[index * 16 + k]!));
}

// The mesh's vertex extent per Head-space axis ([0.5 %, 99.5 %] percentiles).
function headExtents(mesh: NativeMesh) {
  const toHead = headSpace(mesh);
  const positions = mesh.positions;
  if (!toHead || !positions || positions.length < 3) return null;
  const axes: number[][] = [[], [], []];
  const v = new THREE.Vector3();
  for (let i = 0; i + 2 < positions.length; i += 3) {
    v.set(positions[i]!, positions[i + 1]!, positions[i + 2]!).applyMatrix4(toHead);
    axes[0]!.push(v.x); axes[1]!.push(v.y); axes[2]!.push(v.z);
  }
  return axes.map((values) => {
    values.sort((p, q) => p - q);
    return [values[Math.floor(values.length * 0.005)]!, values[Math.floor(values.length * 0.995)]!] as const;
  });
}

type HeadFrame = { center: THREE.Vector3; up: THREE.Vector3; across: THREE.Vector3; front: THREE.Vector3 };

// The head's frame in Head space from a Face mesh's extents: across is the axis the face is symmetric on, up the longer
// of the other two (towards the side the face reaches farther, the brow), front the third (towards the nose); the
// centre sits across at 0, up halfway to the brow, front at the Head bone.
function headFrame(extents: readonly (readonly [number, number])[]): HeadFrame {
  const symmetry = (k: number) => Math.abs(extents[k]![0] + extents[k]![1]) / (extents[k]![1] - extents[k]![0]);
  const across = [0, 1, 2].reduce((best, k) => (symmetry(k) < symmetry(best) ? k : best), 0);
  const [p, q] = [0, 1, 2].filter((k) => k !== across);
  const extent = (k: number) => extents[k]![1] - extents[k]![0];
  const up = extent(p!) >= extent(q!) ? p! : q!;
  const depth = up === p ? q! : p!;
  const toward = (k: number) => (Math.abs(extents[k]![0]) > Math.abs(extents[k]![1]) ? -1 : 1);
  const axis = (k: number, sign: number) => new THREE.Vector3().setComponent(k, sign);
  const top = toward(up) < 0 ? extents[up]![0] : extents[up]![1];
  return {
    center: axis(up, 1).multiplyScalar(top / 2),
    up: axis(up, toward(up)),
    across: axis(across, 1),
    front: axis(depth, toward(depth)),
  };
}

/**
 * Hair fitted to the wearer's face (Head-space positions): where the face lies outside the donor's skin, the hair over it
 * moves out from the head's centre as far (Gaussian over FIT_SPREAD, at most FIT_LIMIT), so temples and brow stay under
 * the hair; where it lies inside (a narrower face), the hair moves in as far, or its underside shows at the temples from
 * below. At the donor's outer edge the hair stays as it lies on the donor's own skin, which the face takes there: moved
 * out it stands off the nape and the ears (2026-12-29). `only` limits the face's points (its own skin island, not the ears).
 */
export function fitHairToFace(hair: Float32Array, face: HeadSkin, donor: HeadSkin, center: THREE.Vector3, only: Uint8Array | null = null): Float32Array {
  const nearest = nearestOnSkin(donor);
  const v = new THREE.Vector3();
  const pushes: { p: THREE.Vector3; push: number }[] = [];
  // Its vertices and its edges' middles: between vertices a centimetre apart a narrow temple sinks by another millimetre.
  const samples = new Map<string, THREE.Vector3>();
  for (const t of eachTriangle(face.triangles)) {
    if (only && t.some((i) => !only[i])) continue;
    for (const [a, b] of [[t[0]!, t[0]!], [t[1]!, t[1]!], [t[2]!, t[2]!], [t[0]!, t[1]!], [t[1]!, t[2]!], [t[2]!, t[0]!]] as const) {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!samples.has(key)) samples.set(key, new THREE.Vector3().fromArray(face.positions, a * 3).add(v.fromArray(face.positions, b * 3)).multiplyScalar(0.5));
    }
  }
  for (const p of samples.values()) {
    const hit = nearest(p);
    // Past the donor's edge there is no donor skin to compare with.
    if (!hit || hit.corners.length < 3) continue;
    const push = Math.max(-FIT_LIMIT, Math.min(FIT_LIMIT, v.subVectors(p, hit.point).dot(hit.normal)));
    // The hair lies on the donor's skin: how near it is to a place of a lower face is measured from there.
    if (Math.abs(push) > 1e-4) pushes.push({ p: push > 0 ? p : hit.point, push });
  }
  const out = hair.slice();
  if (!pushes.length) return out;
  const edge = outerEdge(donor).map((i) => new THREE.Vector3().fromArray(donor.positions, i * 3));
  for (let i = 0; i + 2 < out.length; i += 3) {
    v.fromArray(hair, i);
    let outward = 0, inward = 0;
    for (const { p, push } of pushes) {
      const d2 = p.distanceToSquared(v);
      if (d2 >= 16 * FIT_SPREAD * FIT_SPREAD) continue;
      // Hair lying on lower skin follows it wholly, or its edge stands off the temple.
      const d = push > 0 ? Math.sqrt(d2) : Math.max(0, Math.sqrt(d2) - FIT_SPREAD);
      const share = push * Math.exp(-(d * d) / (2 * FIT_SPREAD * FIT_SPREAD));
      outward = Math.max(outward, share);
      inward = Math.min(inward, share);
    }
    let move = outward + inward;
    if (!move) continue;
    const toEdge = Math.sqrt(Math.min(...edge.map((p) => p.distanceToSquared(v))));
    move *= Math.min(1, Math.max(0, (toEdge - FIT_EDGE[0]) / (FIT_EDGE[1] - FIT_EDGE[0])));
    const r = v.distanceTo(center);
    if (r > 0) v.sub(center).multiplyScalar((r + move) / r).add(center);
    v.toArray(out, i);
  }
  return out;
}

// The skin's material: mtl_chr_00 (not the eye, highlight, brow or lash materials, mtl_chr_eye_00 and so on).
const isSkinMaterial = (slot: MaterialSlot) => /^mtl_chr_\d+/.test(slot.materialName ?? "");

// The face's eye material (mtl_chr_eye_00): the forehead starts above it.
const isEyeMaterial = (slot: MaterialSlot) => /^mtl_chr_eye_/i.test(slot.materialName ?? "");

// The largest 4-connected island of a mask (the face itself among the skin's islands: not the ear, the eyelids or the
// small pieces, which keep their painting).
function largestIsland(mask: Uint8Array, width: number, height: number) {
  const label = new Int32Array(mask.length).fill(-1);
  let best = -1, bestSize = 0, next = 0;
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start] !== -1) continue;
    const id = next++;
    let size = 0;
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % width, y = (i - x) / width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
        if (j >= 0 && mask[j] && label[j] === -1) { label[j] = id; stack.push(j); }
      }
    }
    if (size > bestSize) { bestSize = size; best = id; }
  }
  const island = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) if (label[i] === best) island[i] = 1;
  return island;
}

// The vertices of a face's own skin island (not the ear or the small islands): the skin submeshes' vertices whose UV
// lies within the bounding box of their largest UV island (on a 256 x 256 grid).
function faceIslandVertices(face: NativeMesh, skinKeys: Set<string>) {
  const size = 256;
  const skin = face.submeshes.filter((s) => skinKeys.has(s.materialKey));
  if (skin.length === 0) return null;
  const mask = new Uint8Array(size * size);
  for (const submesh of skin) rasterizeUvMask(size, size, face.uv0, submesh.indices, mask);
  const island = largestIsland(mask, size, size);
  let x0 = size, x1 = -1, y0 = size, y1 = -1;
  for (let i = 0; i < island.length; i++) {
    if (!island[i]) continue;
    const x = i % size, y = (i - x) / size;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  const only = new Uint8Array(face.uv0.length / 2);
  for (const submesh of skin) {
    for (const k of Array.from(submesh.indices)) {
      const u = face.uv0[k * 2]! * size, v = face.uv0[k * 2 + 1]! * size;
      if (u >= x0 - 1 && u <= x1 + 2 && v >= y0 - 1 && v <= y1 + 2) only[k] = 1;
    }
  }
  return only;
}

// The ears lie on the same small patch of every character's head atlas (uv0; 2026-12-29).
const EAR_PATCH = { u: [0.19, 0.28], v: [0.87, 1] } as const;

function earVertices(face: NativeMesh, skinKeys: Set<string>) {
  const ears = new Uint8Array(face.uv0.length / 2);
  for (const submesh of face.submeshes) {
    if (!skinKeys.has(submesh.materialKey)) continue;
    for (const k of Array.from(submesh.indices)) {
      const u = face.uv0[k * 2]!, v = face.uv0[k * 2 + 1]!;
      if (u >= EAR_PATCH.u[0] && u <= EAR_PATCH.u[1] && v >= EAR_PATCH.v[0] && v <= EAR_PATCH.v[1]) ears[k] = 1;
    }
  }
  return ears;
}

// A mesh's Head-space positions back in its own space.
function fromHeadPositions(mesh: NativeMesh, positions: Float32Array) {
  const fromHead = headSpace(mesh)!.invert();
  const out = new Float32Array(positions.length);
  const v = new THREE.Vector3();
  for (let i = 0; i + 2 < out.length; i += 3) v.fromArray(positions, i).applyMatrix4(fromHead).toArray(out, i);
  return out;
}

/**
 * The role's Face mesh with the skin of the donor's that it does not cover (faceConform.ts) added to its own skin
 * material: every character's face lies alike on its atlas (2026-12-29), so the added skin's own UVs find the role's
 * skin there; the donor's ears (`ears`) take the place of the role's in the same way. Vertex data the role's mesh has
 * and the donor's lacks is 0; bones go by path (Head when the role's face lists none such); the blend shapes do not move
 * it.
 */
function withDonorSkin(face: NativeMesh, donorFace: NativeMesh, skinKeys: Set<string>, filler: { positions: Float32Array; triangles: number[]; ears: number[]; around: number[] }): NativeMesh {
  const target = face.submeshes.filter((s) => skinKeys.has(s.materialKey)).sort((a, b) => b.indices.length - a.indices.length)[0];
  if (!target) return face;
  const used = [...new Set([...filler.triangles, ...filler.ears])];
  const base = face.uv0.length / 2;
  const added = new Map(used.map((i, k) => [i, base + k]));
  // Both sides are skin: between the two faces' surfaces a strip can stand so that its back shows. The back's normals
  // point its way, or its outline would cover the front. An ear is closed, as on the donor; the role's own skin around
  // it (`around`) can stand off the donor's lobe and gets a back too.
  const front = [...filler.triangles, ...filler.ears].map((i) => added.get(i)!);
  const rim = [...new Set(filler.around)];
  const rimBack = new Map(rim.map((i, k) => [i, base + used.length * 2 + k]));
  const back = [...filler.triangles.map((i) => added.get(i)! + used.length), ...filler.around.map((i) => rimBack.get(i)!)].reverse();
  const turn = headSpace(face)!.invert().multiply(headSpace(donorFace)!);
  const v = new THREE.Vector3();
  const positions = fromHeadPositions(face, filler.positions);
  const bones = (donorFace.bonePaths ?? []).map((path) => {
    const own = (face.bonePaths ?? []).indexOf(path);
    return own >= 0 ? own : (face.bonePaths ?? []).findIndex((p) => p === "Head" || p.endsWith("/Head"));
  });
  const grown: Record<string, unknown> = {};
  const count = donorFace.uv0.length / 2;
  for (const name of ["positions", "normals", "tangents", "uv0", "uv1", "uv2", "colors", "skinIndices", "skinWeights"] as const) {
    const own = (face as Record<string, unknown>)[name] as Float32Array | Uint16Array | undefined;
    if (!own?.length) continue;
    const size = own.length / base;
    const source = name === "positions" ? positions : ((donorFace as Record<string, unknown>)[name] as ArrayLike<number> | undefined);
    const out = new (own.constructor as Float32ArrayConstructor)(own.length + (used.length * 2 + rim.length) * size);
    out.set(own);
    const turned = name === "normals" || name === "tangents";
    rim.forEach((i, k) => {
      const at = own.length + (used.length * 2 + k) * size;
      for (let c = 0; c < size; c++) out[at + c] = turned && c < 3 ? -own[i * size + c]! : own[i * size + c]!;
    });
    if (source && source.length === count * size) {
      [...used, ...used].forEach((i, k) => {
        const at = own.length + k * size;
        for (let c = 0; c < size; c++) out[at + c] = name === "skinIndices" ? bones[source[i * size + c]!] ?? 0 : source[i * size + c]!;
        if (!turned) return;
        v.fromArray(out, at).transformDirection(turn);
        if (k >= used.length) v.negate();
        v.toArray(out, at);
      });
    }
    grown[name] = out;
  }
  let start = 0;
  const submeshes = face.submeshes.map((sub) => {
    const indices = sub !== target ? sub.indices
      : Uint32Array.from([...Array.from(sub.indices), ...front, ...back]);
    const placed = { ...sub, indices, start, count: indices.length };
    start += indices.length;
    return placed;
  });
  return { ...face, ...grown, submeshes };
}

// A list of vertex indices by triangle, and a key per triangle.
const eachTriangle = (triangles: ArrayLike<number>) =>
  Array.from({ length: Math.floor(triangles.length / 3) }, (_, t) => [triangles[t * 3]!, triangles[t * 3 + 1]!, triangles[t * 3 + 2]!]);
const triangleKeys = (triangles: ArrayLike<number>) => eachTriangle(triangles).map((t) => t.join());

/**
 * The role's Face mesh joined to the donor's Hair mesh as the donor's own face is: its outer skin edge on the donor's,
 * the donor's ears, the skin it lacks filled in with the donor's; the hair follows the role's face where the two lie apart. All as
 * they are when either face has no Head bone or skin.
 */
function joinFaceAndHair(face: NativeMesh, donorFace: NativeMesh, skinKeys: Set<string>, donorSkinKeys: Set<string>) {
  const apart = { face, fitted: (mesh: NativeMesh) => mesh };
  const positions = headPositions(face), donorPositions = headPositions(donorFace);
  const extents = headExtents(donorFace);
  if (!positions || !donorPositions || !extents) return apart;
  const triangles = (mesh: NativeMesh, keys: Set<string>) => mesh.submeshes.filter((s) => keys.has(s.materialKey)).flatMap((s) => Array.from(s.indices));
  const skin = triangles(face, skinKeys);
  const donorSkin: HeadSkin = { positions: donorPositions, triangles: triangles(donorFace, donorSkinKeys) };
  if (!skin.length || !donorSkin.triangles.length) return apart;
  const frame = headFrame(extents);
  const only = faceIslandVertices(face, skinKeys);
  const ears = { face: earVertices(face, skinKeys), donor: earVertices(donorFace, donorSkinKeys) };
  const moved = conformFaceEdge(positions, { positions, triangles: skin }, donorSkin, frame, {
    face: { island: only, ears: ears.face },
    donor: { island: faceIslandVertices(donorFace, donorSkinKeys), ears: ears.donor },
  });
  // The hair is cut out around the donor's ears, whose outline no other ear has: they replace the role's.
  const donorEars = splitEars(donorSkin, ears.donor, frame);
  const ownSkin = { positions: moved, triangles: unturnedTriangles(positions, moved, skin) };
  const ownEars = donorEars.ears.length ? splitEars(ownSkin, ears.face, frame) : null;
  const own = ownEars?.others ?? ownSkin.triangles;
  const conformed: HeadSkin = { positions: moved, triangles: own };
  const kept = new Set(triangleKeys(own));
  const submeshes = face.submeshes.map((s) => {
    if (!skinKeys.has(s.materialKey)) return s;
    const keys = triangleKeys(s.indices);
    return { ...s, indices: Uint32Array.from(s.indices).filter((_, k) => kept.has(keys[Math.floor(k / 3)]!)) };
  });
  // The donor's skin around its ears comes with them, under the role's: it closes the joint.
  const lacking = uncoveredSkin(conformed, donorSkin, { positions, triangles: skin });
  for (const i of [...donorEars.ears, ...donorEars.joint]) for (let c = i * 3; c < i * 3 + 3; c++) lacking.positions[c] = donorPositions[c]!;
  const earKeys = new Set(triangleKeys(donorEars.ears));
  const filled = new Map([...eachTriangle(lacking.triangles), ...eachTriangle(donorEars.around)].map((t) => [t.join(), t]));
  const filler = { positions: lacking.positions, triangles: [...filled].flatMap(([key, t]) => (earKeys.has(key) ? [] : t)), ears: donorEars.ears, around: ownEars?.around ?? [] };
  return {
    face: withDonorSkin({ ...face, submeshes, positions: fromHeadPositions(face, moved) }, donorFace, skinKeys, filler),
    fitted: (mesh: NativeMesh): NativeMesh => {
      const hair = headPositions(mesh);
      return hair ? { ...mesh, positions: fromHeadPositions(mesh, fitHairToFace(hair, conformed, donorSkin, frame.center, only)) } : mesh;
    },
  };
}

// A mesh's vertices in Head space.
function headPositions(mesh: NativeMesh) {
  const toHead = headSpace(mesh);
  const positions = mesh.positions;
  if (!toHead || !positions) return null;
  const out = new Float32Array(positions.length);
  const v = new THREE.Vector3();
  for (let i = 0; i + 2 < positions.length; i += 3) {
    v.set(positions[i]!, positions[i + 1]!, positions[i + 2]!).applyMatrix4(toHead);
    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
  }
  return out;
}

/**
 * The role's face colour texture with its hair shadow redrawn under the borrowed (fitted) Hair mesh
 * (faceHairShadow.ts) over the forehead (the skin above the eyes' top) and the sides (SIDE_FROM around from the
 * front) of the face's own skin island (the ear and the small islands keep their painting); the skin colour is the
 * front skin's below the eyes.
 */
async function hairShadowTexture(
  colorPayload: RgbaPixels & { name: string },
  shadowPayload: RgbaPixels,
  face: NativeMesh,
  hair: NativeMesh[],
  keys: { skin: Set<string>; eye: Set<string> }
) {
  const { width, height, name, data: color } = colorPayload;
  const shadow = shadowPayload.data;
  const extents = headExtents(face);
  const facePositions = headPositions(face);
  if (!extents || !facePositions || shadowPayload.width !== width || shadowPayload.height !== height) {
    return dataTexture(color, width, height, name);
  }
  const frame = headFrame(extents);
  const heightOf = (positions: Float32Array, k: number) =>
    new THREE.Vector3(positions[k * 3]!, positions[k * 3 + 1]!, positions[k * 3 + 2]!).sub(frame.center).dot(frame.up);
  const eyeVertices = face.submeshes.filter((s) => keys.eye.has(s.materialKey)).flatMap((s) => Array.from(s.indices));
  if (eyeVertices.length === 0) return dataTexture(color, width, height, name);
  const eyeTop = Math.max(...eyeVertices.map((k) => heightOf(facePositions, k)));
  const faceAt = new Float32Array(width * height * 3), skin = new Uint8Array(width * height);
  for (const submesh of face.submeshes) {
    if (keys.skin.has(submesh.materialKey)) rasterizeUvAttribute(width, height, face.uv0, submesh.indices, facePositions, faceAt, skin);
  }
  const region = new Uint8Array(width * height), cheeks = new Uint8Array(width * height);
  const faceIsland = largestIsland(skin, width, height);
  let top = eyeTop, bottom = eyeTop;
  const v = new THREE.Vector3();
  for (let i = 0; i < skin.length; i++) {
    if (!faceIsland[i]) continue;
    v.set(faceAt[i * 3]!, faceAt[i * 3 + 1]!, faceAt[i * 3 + 2]!).sub(frame.center);
    const h = v.dot(frame.up);
    const angle = Math.abs(Math.atan2(v.dot(frame.across), v.dot(frame.front)));
    if (h >= eyeTop || angle >= SIDE_FROM) {
      region[i] = 1;
      top = Math.max(top, h);
      bottom = Math.min(bottom, h);
    } else if (h < eyeTop - 0.01 && angle < SIDE_FROM - 0.2) {
      cheeks[i] = 1;
    }
  }
  const h0 = bottom - 0.01, rows = hairMapRows(h0, top + 0.03);
  const hairMap = new Float32Array(rows * 720);
  for (const mesh of hair) {
    const positions = headPositions(mesh);
    if (!positions) continue;
    const map = hairCylinderMap(frame, positions, mesh.submeshes.flatMap((s) => Array.from(s.indices)), h0, rows);
    for (let i = 0; i < map.length; i++) if (map[i]! > hairMap[i]!) hairMap[i] = map[i]!;
  }
  const image = (data: Uint8Array): RgbaPixels => ({ width, height, data });
  const pixels = paintHairShadow({
    color: image(color),
    shadow: image(shadow),
    skin: medianColor(image(color), cheeks),
    frame,
    faceAt,
    region,
    hairMap,
    h0,
    rows,
  });
  return dataTexture(pixels, width, height, `${name} (hair shadow)`);
}

/** The borrowed hair part of a "borrowed-hair:" registry entry: the donor's part, its hair textures recoloured. */
export async function buildBorrowedHairPackage(
  provider: OriginalPartProvider,
  partSet: PartPackageSet,
  entry: PartRegistryEntry
): Promise<PartRuntimePackage> {
  const borrowed = sources.get(partSet)?.get(entry.packagePath);
  check(borrowed, `no source for borrowed hair ${entry.packagePath}`);
  const [donorPart, palettePart] = await Promise.all([provider.build(borrowed.source), provider.build(borrowed.palette)]);
  const donor = hairMeshes(donorPart);
  const palette = hairMeshes(palettePart);
  const replaced = new Map<string, string>();
  const textures: unknown[] = [donorPart.textures, palettePart.textures];
  const rgbaBytes = (uri: string) => {
    const payload = originalTextureSource().payload(uri);
    return payload ? payload.width * payload.height * 4 : 0;
  };
  const faceOf = (part: PartRuntimePackage) => ((part as { nativeMeshes?: { meshes?: NativeMesh[] } }).nativeMeshes?.meshes ?? []).find((mesh) => mesh.meshName === "Face");
  const skinKeysOf = (part: PartRuntimePackage) => new Set(((part as { materialSlots?: MaterialSlot[] }).materialSlots ?? [])
    .filter((slot) => slot.meshName === "Face" && isSkinMaterial(slot)).map((slot) => slot.materialKey));
  const faceSkins = {
    donor: { face: faceOf(donorPart), keys: skinKeysOf(donorPart) },
    role: { face: faceOf(palettePart), keys: skinKeysOf(palettePart) },
  };
  const valueOf = async (hair: HairMeshes) => (hair.uris[VALUE] ? readAtlas(hair.uris[VALUE]) : null);
  const readingValue = valueOf(donor), paletteValue = valueOf(palette);
  // The ornaments are found once, on the colour atlas, for both textures: while the role's colours are looked up.
  const findOrnaments = async () => {
    const atlas = await readAtlas(donor.uris._MainTex ?? donor.uris._ShadowTex!);
    // Copies of what it needs: the mesh's arrays may be views of a whole bundle.
    const shapes = donor.meshes.map(({ positions, uv0, submeshes }) => ({
      positions: positions && Float32Array.from(positions), uv0: uv0.slice(), submeshes: submeshes.map(({ indices }) => ({ indices: Uint32Array.from(indices) })),
    }));
    return await hairWork("findHairOrnaments", atlas, await readingValue, shapes);
  };
  let ornaments: Promise<HairParts> | null = RECOLORED.some((name) => donor.uris[name] && palette.uris[name]) ? findOrnaments() : null;
  ornaments?.catch(() => { ornaments = null; });
  const partsOf = () => ornaments ??= findOrnaments();
  // Use the same spatial layout for colour and shadow. Each atlas supplies its own tone curves.
  const [donorValue, ...palettes] = await Promise.all([readingValue, ...RECOLORED.map(async name => {
    const from = donor.uris[name], reference = palette.uris[name];
    if (!reference) return null;
    const image = await readAtlas(reference);
    return { name, from, image, samples: await samplePalette(image, await paletteValue, palette, faceSkins.role.face) };
  })]);
  const main = palettes[0]?.from ? palettes[0].samples : null;
  const split = palettes.every(p => !p || (p.samples.left && p.samples.right))
    && main?.left && main.right && Math.abs(main.left.main.L - main.right.main.L) > 24
    && donor.meshes.length === 1 && donor.meshes[0]!.meshName === "Hair"
    ? splitHair(donor.meshes[0]!, faceSkins.donor.face) : null;
  const gradient = !split && !!main?.root && !!main.tip
    && Math.hypot(main.root.main.a - main.tip.main.a, main.root.main.b - main.tip.main.b) > 24;
  for (const item of palettes) {
    if (!item?.from) continue;
    const { from, image, samples } = item;
    // The colours come from the role's own default hair (Miku's units have their own) and from this donor's.
    const uri = `original:recolor/${borrowed.roleCharacterId}/${palette.uris[item.name]!.slice("original:".length)}/${entry.packagePath}/${from.slice("original:".length)}`;
    const source = originalTextureSource();
    // Both sides of a split hair come out of one pass, made when the first of them is drawn.
    let made: ReturnType<typeof recoloredTextures> | null = null;
    const side = (index: number) => async () => {
      made ??= recoloredTextures(from, donor, faceSkins, image, samples, donorValue, split, gradient, partsOf);
      try {
        return (await made)[index]!;
      } catch (error) {
        made = null;
        throw error;
      }
    };
    textures.push(source.define(uri, rgbaBytes(from), side(0)));
    if (split) textures.push(source.define(uri + "#right", rgbaBytes(from), side(1)));
    replaced.set(from, uri);
  }
  // The donor's own part: its Hair mesh, recoloured, and its other meshes but the face (a complete head's accessories,
  // Acc, as they are); the role brings its face.
  const isHair = (meshName: string) => meshName === "Hair";
  const isFace = (meshName: string) => meshName === "Face";
  const hairSlots = ((donorPart as { materialSlots?: MaterialSlot[] }).materialSlots ?? [])
    .filter((slot) => !isFace(slot.meshName))
    .map((slot) => !isHair(slot.meshName) ? slot : ({
      ...slot,
      rawMaterial: {
        ...slot.rawMaterial,
        textureProperties: slot.rawMaterial.textureProperties.map((t) => {
          const uri = t.uri ? replaced.get(t.uri) : undefined;
          return uri ? { ...t, uri, textureKey: uri } : t;
        }),
      },
    }));
  if (split) {
    const slot = hairSlots.find(s => isHair(s.meshName) && s.materialKey === split[0]!.materialKey);
    check(slot, "missing split hair material");
    const uris = new Set(replaced.values());
    hairSlots.push({
      ...slot, slotIndex: 1, materialKey: split[1]!.materialKey,
      rawMaterial: {
        ...slot.rawMaterial,
        textureProperties: slot.rawMaterial.textureProperties.map(t => t.uri && uris.has(t.uri)
          ? { ...t, uri: t.uri + "#right", textureKey: t.textureKey + "#right" } : t),
      },
    });
  }
  const roleFaceSlots = ((palettePart as { materialSlots?: MaterialSlot[] }).materialSlots ?? []).filter((slot) => isFace(slot.meshName));
  // The role's Face mesh in the donor's hierarchy: bones, renderer node and root bone by path.
  const transforms = ((donorPart as { springBone?: { prefabGraph?: { transforms?: GraphTransform[] } } }).springBone?.prefabGraph?.transforms ?? []);
  const idByPath = new Map(transforms.filter((t) => t.transformPath).map((t) => [t.transformPath, t.pathId]));
  const headPath = transforms.map((t) => t.transformPath).find((path) => path?.endsWith("/Head"));
  check(headPath, "the donor's hierarchy has no Head");
  const rebound = (path: string) => (idByPath.has(path) ? path : headPath);
  const donorMeshes = ((donorPart as { nativeMeshes?: { meshes?: NativeMesh[] } }).nativeMeshes?.meshes ?? []);
  const faceMeshes = ((palettePart as { nativeMeshes?: { meshes?: NativeMesh[] } }).nativeMeshes?.meshes ?? [])
    .filter((mesh) => isFace(mesh.meshName))
    .map((mesh) => {
      const transformPath = mesh.rendererTransformPath ?? null;
      check(transformPath && idByPath.has(transformPath), `the donor's hierarchy has no ${transformPath ?? "renderer node"} for the role's ${mesh.meshName}`);
      const bonePaths = (mesh.bonePaths ?? []).map((path) => (path === "" ? "" : rebound(path)));
      return {
        ...mesh,
        rendererTransformPathId: idByPath.get(transformPath)!,
        bonePaths,
        bonePathIds: bonePaths.map((path) => (path === "" ? 0 : idByPath.get(path)!)),
        rootBonePath: mesh.rootBonePath ? rebound(mesh.rootBonePath) : mesh.rootBonePath ?? null,
        rootBonePathId: mesh.rootBonePath ? idByPath.get(rebound(mesh.rootBonePath))! : mesh.rootBonePathId ?? null,
      };
    });
  const donorNative = (donorPart as { nativeMeshes?: Record<string, unknown> }).nativeMeshes ?? {};
  const donorFace = donorMeshes.find((mesh) => mesh.meshName === "Face");
  const roleSkinKeys = new Set(roleFaceSlots.filter(isSkinMaterial).map((slot) => slot.materialKey));
  const donorSkinKeys = new Set(((donorPart as { materialSlots?: MaterialSlot[] }).materialSlots ?? [])
    .filter((slot) => slot.meshName === "Face" && isSkinMaterial(slot)).map((slot) => slot.materialKey));
  const faceIndex = faceMeshes.findIndex((mesh) => mesh.meshName === "Face");
  const joined = faceIndex >= 0 && donorFace ? joinFaceAndHair(faceMeshes[faceIndex]!, donorFace, roleSkinKeys, donorSkinKeys) : null;
  if (joined) faceMeshes[faceIndex] = joined.face as (typeof faceMeshes)[number];
  const roleFace = joined?.face ?? faceMeshes[faceIndex];
  const hairMeshList = donorMeshes
    .filter((mesh) => !isFace(mesh.meshName))
    .map((mesh) => joined?.fitted(mesh) ?? mesh);
  if (split) {
    const index = hairMeshList.findIndex(mesh => isHair(mesh.meshName));
    hairMeshList[index] = { ...hairMeshList[index]!, submeshes: split };
  }
  // The role's face colour texture with the forehead's hair shadow under the borrowed hair.
  const atlas = { color: palette.uris._MainTex, shadow: palette.uris._ShadowTex };
  const keys = {
    skin: new Set(roleFaceSlots.filter(isSkinMaterial).map((slot) => slot.materialKey)),
    eye: new Set(roleFaceSlots.filter(isEyeMaterial).map((slot) => slot.materialKey)),
  };
  let shadowUri: string | null = null;
  if (atlas.color && atlas.shadow && roleFace && keys.skin.size && keys.eye.size) {
    // The default atlases decide the shadow too: Miku's units have their own.
    shadowUri = `original:hairshadow/${borrowed.roleCharacterId}/${entry.packagePath}/${atlas.color.slice("original:".length)}`;
    // Reuse the decoded default atlases from the palette pass for this build only.
    const color = palettes[0]!.image, shadow = palettes[1]!.image;
    textures.push(originalTextureSource().define(shadowUri, rgbaBytes(atlas.color), () => hairShadowTexture(color, shadow, roleFace, hairMeshList, keys)));
  }
  const faceSlots = roleFaceSlots.map((slot) => (!shadowUri ? slot : {
    ...slot,
    rawMaterial: {
      ...slot.rawMaterial,
      textureProperties: slot.rawMaterial.textureProperties.map((t) => (t.uri === atlas.color
        ? { ...t, uri: shadowUri, textureKey: shadowUri }
        : t)),
    },
  }));
  const controllers = {
    ...((donorPart as { characterControllers?: Record<string, unknown> }).characterControllers ?? {}),
    eye: (palettePart as { characterControllers?: Record<string, unknown> }).characterControllers?.eye,
  };
  return {
    ...donorPart,
    textures,
    packagePath: entry.packagePath,
    part: { ...donorPart.part, costume3dId: entry.costume3dId, characterId: entry.characterId, unit: entry.unit ?? null },
    nativeMeshes: { ...donorNative, meshes: [...faceMeshes, ...hairMeshList] },
    materialSlots: [...faceSlots, ...hairSlots],
    characterControllers: controllers,
  } as unknown as PartRuntimePackage;
}
