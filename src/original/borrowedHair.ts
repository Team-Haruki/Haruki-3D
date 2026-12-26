// Experimental: a role wears a hairstyle of another character, recoloured with the colours of the role character's
// own default hair (hairRecolor.ts) and fitted to the role's face. A hair bundle (face/<id>/<hair>) is the whole head:
// the Face mesh (face, eyes, brows, lashes) and the Hair mesh on one atlas. Heads are close in size across characters
// of a gender, so the borrowed part is the donor's part (its hierarchy, Hair mesh, spring bones and hair controller)
// with the role's own Face mesh, face materials and eye controller put back, the Face mesh's bones rebound by path to
// the donor's hierarchy (the role's own hair bones, which the Face mesh lists without weighing on them, go to Head).
// Faces still differ by a few percent (half-width 0.051 - 0.059 m in head space, 2026-11-14), so the Hair mesh is
// pushed out where the role's face reaches farther than the donor's (fitHairToFace). The borrowed hair joins the role's part
// set as a registry entry of its own (costume3dId -<donor hair costume3dId>, packagePath under "borrowed-hair:"), its
// hair material's colour and shadow textures swapped for recoloured copies under "original:recolor/..." uris (the
// donor's own atlas is left as it is), and the role's face colour texture for a copy with the forehead's hair shadow
// redrawn from the borrowed hair's geometry (faceHairShadow.ts) under an "original:hairshadow/..." uri.

import * as THREE from "three";
import type { OriginalPartProvider } from "../unity/originalPartProvider";
import type { PartPackageSet,PartRegistryEntry,PartRuntimePackage } from "../parts/runtimePartComposer";
import { decodeTexturePayloadRgba8,originalTextureSource } from "../unity/originalTextures";
import { WorkerPool } from "../unity/workerPool";
import { blendHairTones,hairTones,rasterizeUvMask,recolorHair,type HairRecolorJob,type HairTones,type RgbaPixels } from "./hairRecolor";
import { conformFaceEdge } from "./faceConform";
import { recolorSkin,type SkinCodes } from "./skinRecolor";
import { hairCylinderMap,hairMapRows,medianColor,paintHairShadow,rasterizeUvAttribute,SIDE_FROM } from "./faceHairShadow";

const PREFIX = "borrowed-hair:";
const BODY_PREFIX = "borrowed-body:";
const RECOLORED = ["_MainTex", "_ShadowTex"] as const;
// The face outline fields: cells of 10 x 10 degrees over directions from the head's centre.
const FIELD_ROWS = 18;
const FIELD_COLUMNS = 36;
// The fitted hair's room over the role's face (a hair a little wide hides; a face poking through shows), and how far
// it moves in and out at most (metres).
const FIT_ROOM = 0.0015;
const FIT_LIMITS = [-0.004, 0.012] as const;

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

type HairMeshes = { meshes: NativeMesh[]; uris: Partial<Record<(typeof RECOLORED)[number], string>> };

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
// texture uris of its material.
function hairMeshes(part: PartRuntimePackage): HairMeshes {
  const all = ((part as { nativeMeshes?: { meshes?: NativeMesh[] } }).nativeMeshes?.meshes ?? []);
  const named = all.filter((m) => m.meshName === "Hair");
  const meshes = named.length ? named : all;
  const keys = new Set(meshes.flatMap((m) => m.submeshes.map((s) => `${m.meshName}|${s.materialKey}`)));
  const slots = ((part as { materialSlots?: MaterialSlot[] }).materialSlots ?? [])
    .filter((s) => keys.has(`${s.meshName}|${s.materialKey}`));
  const uris: HairMeshes["uris"] = {};
  for (const name of RECOLORED) {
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

// Sample the wearer's atlas on a small UV grid. Require a strong lightness split across the crown
// or a strong chromatic change down the strands, to avoid interpreting ordinary shading as a dye.
function samplePalette(image: RgbaPixels, hair: HairMeshes, face: NativeMesh | undefined) {
  const size = 128;
  const at = hairCoordinates(hair.meshes, face, size, size);
  if (!at) return null;
  const data = new Uint8Array(size * size * 4);
  const sides = [new Uint8Array(size * size), new Uint8Array(size * size)];
  const ends = [new Uint8Array(size * size), new Uint8Array(size * size)];
  for (let i = 0; i < at.mask.length; i++) {
    if (!at.mask[i]) continue;
    const x = Math.floor((i % size + 0.5) * image.width / size);
    const y = Math.floor((Math.floor(i / size) + 0.5) * image.height / size);
    const j = (y * image.width + x) * 4;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = image.data[j + c]!;
    const a = at.across(i), t = at.lengthAt(i);
    if (Math.abs(a) > 0.015 && t < 0.55) sides[a < 0 ? 0 : 1]![i] = 1;
    if (t < 0.3 || t > 0.75) ends[t < 0.3 ? 0 : 1]![i] = 1;
  }
  const sample = (mask: Uint8Array) => mask.reduce((n, v) => n + v, 0) >= 100
    ? hairTones({ width: size, height: size, data }, mask) : null;
  const [left, right] = sides.map(sample);
  const [root, tip] = ends.map(sample);
  return { left, right, root, tip };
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

// Evaluate the colour per texel even on the split's centre triangles. Both groups follow the
// same 4 mm transition at the crown instead of drawing a seam along triangle edges.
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
    const t = side === undefined ? (uv.lengthAt(i) - 0.3) / 0.6 : 0.5 + uv.across(i) / 0.004;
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

// The colour and the shadow atlas side by side, about a third of a second each, while the page goes on.
const recolouring = new WorkerPool<HairRecolorJob, Uint8Array[]>(
  () => new Worker(new URL("./hairRecolor.worker.ts", import.meta.url), { type: "module" }), recolorHair, 2, 2_000);

async function recoloredTextures(
  donorUri: string, donor: HairMeshes, palette: HairMeshes, skin: { donor: FaceSkin; role: FaceSkin },
  paletteImage: RgbaPixels, samples: ReturnType<typeof samplePalette>,
  split: ReturnType<typeof splitHair>, gradient: boolean
) {
  const donorImage = await readAtlas(donorUri);
  const { width, height } = donorImage;
  const donorMask = meshMask(width, height, donor);
  const spatial = gradient && samples?.root && samples.tip
    ? spatialPalette(samples.root, samples.tip, donorImage, donor.meshes, skin.donor.face) : null;
  const targets = split && samples?.left && samples.right
    ? split.map((sub, side) => {
      const meshes = [{ ...donor.meshes[0]!, submeshes: [sub] }];
      return spatialPalette(samples.left!, samples.right!, donorImage, meshes, skin.donor.face, side)
        ?? (side ? samples.right! : samples.left!);
    })
    : spatial && [spatial];
  // The whole atlas copy: only the borrowed Hair mesh samples it (the face keeps the role's own atlas).
  const atlases = await recolouring.run({
    donor: { width, height, data: donorImage.data },
    donorMask,
    palette: paletteImage,
    targets,
    paletteMask: targets ? null : meshMask(paletteImage.width, paletteImage.height, palette),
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

// A Head-space point's direction from the frame's centre: (row, column) in field cells, and its distance.
function direction(frame: HeadFrame, point: THREE.Vector3, offset = new THREE.Vector3()) {
  offset.subVectors(point, frame.center);
  const r = offset.length();
  const theta = Math.acos(Math.min(1, Math.max(-1, offset.dot(frame.up) / (r || 1))));
  const phi = Math.atan2(offset.dot(frame.across), offset.dot(frame.front));
  return { row: (theta / Math.PI) * FIELD_ROWS - 0.5, column: ((phi + Math.PI) / (2 * Math.PI)) * FIELD_COLUMNS - 0.5, r };
}

// A Face mesh's outline: per direction cell, the farthest vertex's distance from the centre (NaN: none there).
function faceOutline(mesh: NativeMesh, frame: HeadFrame, only?: Uint8Array | null) {
  const field = new Float32Array(FIELD_ROWS * FIELD_COLUMNS).fill(Number.NaN);
  const toHead = headSpace(mesh);
  const positions = mesh.positions;
  if (!toHead || !positions) return field;
  const v = new THREE.Vector3();
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (only && !only[i / 3]) continue;
    v.set(positions[i]!, positions[i + 1]!, positions[i + 2]!).applyMatrix4(toHead);
    const { row, column, r } = direction(frame, v);
    const cell = Math.min(FIELD_ROWS - 1, Math.max(0, Math.round(row))) * FIELD_COLUMNS + (((Math.round(column) % FIELD_COLUMNS) + FIELD_COLUMNS) % FIELD_COLUMNS);
    if (!(field[cell]! >= r)) field[cell] = r;
  }
  return field;
}

/**
 * How far the hair moves out, per direction cell: the role's face outline over the donor's where both have one, plus
 * FIT_ROOM, eased to 0 away from the face (two weighted 3 x 3 blurs) and kept within FIT_LIMITS.
 */
export function faceFitField(roleOutline: Float32Array, donorOutline: Float32Array) {
  let value = new Float32Array(roleOutline.length), weight = new Float32Array(roleOutline.length);
  for (let i = 0; i < value.length; i++) {
    if (Number.isFinite(roleOutline[i]!) && Number.isFinite(donorOutline[i]!)) {
      value[i] = roleOutline[i]! - donorOutline[i]! + FIT_ROOM;
      weight[i] = 1;
    }
  }
  const blur = (source: Float32Array) => {
    const out = new Float32Array(source.length);
    for (let row = 0; row < FIELD_ROWS; row++) {
      for (let column = 0; column < FIELD_COLUMNS; column++) {
        let sum = 0;
        for (let dr = -1; dr <= 1; dr++) {
          const r = Math.min(FIELD_ROWS - 1, Math.max(0, row + dr));
          for (let dc = -1; dc <= 1; dc++) sum += source[r * FIELD_COLUMNS + ((column + dc + FIELD_COLUMNS) % FIELD_COLUMNS)]!;
        }
        out[row * FIELD_COLUMNS + column] = sum / 9;
      }
    }
    return out;
  };
  for (let pass = 0; pass < 2; pass++) {
    value = blur(value);
    weight = blur(weight);
  }
  // Inside the face's cells the mean difference, fading to 0 over a cell or two beyond them.
  return value.map((v, i) => Math.min(FIT_LIMITS[1], Math.max(FIT_LIMITS[0], (v / (weight[i]! + 0.2)) * 1.2)));
}

function sampleField(field: Float32Array, row: number, column: number) {
  const r0 = Math.floor(row), c0 = Math.floor(column), fr = row - r0, fc = column - c0;
  const at = (r: number, c: number) => field[Math.min(FIELD_ROWS - 1, Math.max(0, r)) * FIELD_COLUMNS + (((c % FIELD_COLUMNS) + FIELD_COLUMNS) % FIELD_COLUMNS)]!;
  return (at(r0, c0) * (1 - fc) + at(r0, c0 + 1) * fc) * (1 - fr) + (at(r0 + 1, c0) * (1 - fc) + at(r0 + 1, c0 + 1) * fc) * fr;
}

/**
 * The donor's Hair mesh fitted to the role's face: each vertex moves along its direction from the head's centre by
 * how much farther the role's face reaches there than the donor's (faceFitField), so temples and brow stay under the
 * hair. `only` limits each face's outline to some vertices: the face's own skin island, not the ears, which differ by
 * a few millimetres in place and would push the hair cap off the head around them. Positions only (bones and bind
 * poses stay: the moves are millimetres).
 */
export function fitHairToFace(
  hair: NativeMesh,
  roleFace: NativeMesh,
  donorFace: NativeMesh,
  only: { role?: Uint8Array | null; donor?: Uint8Array | null } = {}
): NativeMesh {
  const toHead = headSpace(hair);
  const extents = headExtents(donorFace);
  if (!toHead || !hair.positions || !extents) return hair;
  const frame = headFrame(extents);
  const field = faceFitField(faceOutline(roleFace, frame, only.role), faceOutline(donorFace, frame, only.donor));
  const fromHead = toHead.clone().invert();
  const positions = new Float32Array(hair.positions.length);
  const v = new THREE.Vector3(), offset = new THREE.Vector3();
  for (let i = 0; i + 2 < positions.length; i += 3) {
    v.set(hair.positions[i]!, hair.positions[i + 1]!, hair.positions[i + 2]!).applyMatrix4(toHead);
    const { row, column, r } = direction(frame, v, offset);
    if (r > 0) v.addScaledVector(offset, sampleField(field, row, column) / r);
    v.applyMatrix4(fromHead);
    positions[i] = v.x; positions[i + 1] = v.y; positions[i + 2] = v.z;
  }
  return { ...hair, positions };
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

// The role's Face mesh with its outer skin edge moved onto the donor Face mesh's (faceConform.ts), in the donor
// face's head frame; the role's own mesh when either has no Head bone or skin.
function conformToDonor(face: NativeMesh, donorFace: NativeMesh, skinKeys: Set<string>, donorSkinKeys: Set<string>): NativeMesh {
  const toHead = headSpace(face);
  const positions = headPositions(face), donorPositions = headPositions(donorFace);
  const extents = headExtents(donorFace);
  if (!toHead || !positions || !donorPositions || !extents) return face;
  const triangles = (mesh: NativeMesh, keys: Set<string>) => mesh.submeshes.filter((s) => keys.has(s.materialKey)).flatMap((s) => Array.from(s.indices));
  const skin = triangles(face, skinKeys), donorSkin = triangles(donorFace, donorSkinKeys);
  if (!skin.length || !donorSkin.length) return face;
  const conformed = conformFaceEdge(positions, { positions, triangles: skin }, { positions: donorPositions, triangles: donorSkin }, headFrame(extents));
  const fromHead = toHead.clone().invert();
  const out = new Float32Array(conformed.length);
  const v = new THREE.Vector3();
  for (let i = 0; i + 2 < out.length; i += 3) {
    v.set(conformed[i]!, conformed[i + 1]!, conformed[i + 2]!).applyMatrix4(fromHead);
    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
  }
  return { ...face, positions: out };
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
  // Use the same spatial layout for colour and shadow. Each atlas supplies its own tone curves.
  const palettes = await Promise.all(RECOLORED.map(async name => {
    const from = donor.uris[name], reference = palette.uris[name];
    if (!reference) return null;
    const image = await readAtlas(reference);
    return { name, from, image, samples: samplePalette(image, palette, faceSkins.role.face) };
  }));
  const main = palettes[0]?.from ? palettes[0].samples : null;
  const split = palettes.every(p => !p || (p.samples?.left && p.samples.right))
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
      made ??= recoloredTextures(from, donor, palette, faceSkins, image, samples, split, gradient);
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
  // The role's Face mesh with its outer skin edge on the donor face's, as the hair was made to cover (faceConform.ts).
  for (let k = 0; k < faceMeshes.length; k++) {
    const mesh = faceMeshes[k]!;
    if (mesh.meshName === "Face" && donorFace) faceMeshes[k] = { ...mesh, ...conformToDonor(mesh, donorFace, roleSkinKeys, donorSkinKeys) } as typeof mesh;
  }
  const roleFace = faceMeshes.find((mesh) => mesh.meshName === "Face");
  const hairMeshList = donorMeshes
    .filter((mesh) => !isFace(mesh.meshName))
    .map((mesh) => (roleFace && donorFace
      ? fitHairToFace(mesh, roleFace, donorFace, {
        role: faceIslandVertices(roleFace, roleSkinKeys),
        donor: faceIslandVertices(donorFace, donorSkinKeys),
      })
      : mesh));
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
