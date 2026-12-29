// Ornaments modelled into a Hair mesh and painted on its atlas (An's little stars, hair ties, clips): on a borrowed
// hair they keep their own colours, only the hair is dyed. (A complete head's Acc meshes have materials of their own.)
//
// The mesh does not name them, their shape does (313 hairs, 2026-12-29). A piece is what triangles join over position
// and UV. An ornament's is small, of a colour the hair has none of, and either has a hole through it (a tie, a buckle)
// or is no part of a larger mesh (a star, a ring). A streak or an under layer in another dye is a strand: open at its
// root only and joined to the rest. Some clips also have a value of their own in the value texture.

import { eachUvTexel, rasterizeUvMask, srgbToLab, type RgbaPixels } from "./hairRecolor";

type HairShape = { positions?: ArrayLike<number>; uv0: Float32Array; submeshes: { indices: ArrayLike<number> }[] };
/** Per mesh the triangles (vertex indices) of its ornaments and those of its hair. */
export type HairParts = { uv0: Float32Array; ornaments: number[]; hair: number[] }[];

// An ornament's longest side (metres): Kanade's buckle has 51 mm, the shortest dyed strand with a hole in it 146.
const ORNAMENT_SIZE = 0.06;
// Vertices this close are one (metres, and in UV).
const WELD = 2e-5;
const WELD_UV = 1 / 4096;
// The value texture's blue on clips (148 is painted; hair has 0 and 128, skin 255).
const CLIP_VALUE = [138, 192] as const;
// Colours are cells of Lab this wide. A texel's colour is the hair's when at least this share of the hair's texels lies
// within 6 of it (NEAR); likewise an ornament's own, for the pieces joined to it. Of an ornament's texels at least half
// have a colour the hair has none of, of a tie made of hair at most 43 % (the same with 5 to 7 and 1 or 2 %).
const CELL = 2;
const NEAR: number[] = [];
for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) for (let z = -3; z <= 3; z++) if (x * x + y * y + z * z <= 9) NEAR.push((x * 256 + y) * 256 + z);
const HAIR_SHARE = 0.015;
const FOREIGN = 0.46;
const OWN_SHARE = 0.02;
// The ornaments' mask reaches this many texels past them where no hair lies, or their edges would mix with the dye.
const MARGIN = 3;

type Piece = { mesh: number; triangles: number[]; points: Set<number>; small: boolean; shaped: boolean; texels: number[] };

function sets(n: number) {
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  return { find, join: (a: number, b: number) => { parent[find(a)] = find(b); } };
}

// Every vertex's number after welding those of the same key.
function weld(count: number, key: (i: number) => string) {
  const ids = new Map<string, number>();
  return Int32Array.from({ length: count }, (_, i) => {
    const k = key(i);
    if (!ids.has(k)) ids.set(k, ids.size);
    return ids.get(k)!;
  });
}

function longestSide(positions: ArrayLike<number>, vertices: number[]) {
  let side = 0;
  for (let c = 0; c < 3; c++) {
    let low = Infinity, high = -Infinity;
    for (const i of vertices) {
      low = Math.min(low, positions[i * 3 + c]!);
      high = Math.max(high, positions[i * 3 + c]!);
    }
    side = Math.max(side, high - low);
  }
  return side;
}

// Whether a hole goes through a surface: its Euler characteristic is 0 or less (a strand's is 1), also where a tie
// narrows to a point.
function hasHole(triangles: number[], place: Int32Array) {
  const points = new Set<number>(), edges = new Set<string>(), faces = new Set<string>();
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [place[triangles[t]!]!, place[triangles[t + 1]!]!, place[triangles[t + 2]!]!].sort((p, q) => p - q) as [number, number, number];
    if (a === b || b === c) continue;
    points.add(a).add(b).add(c);
    edges.add(`${a},${b}`).add(`${b},${c}`).add(`${a},${c}`);
    faces.add(`${a},${b},${c}`);
  }
  return points.size - edges.size + faces.size <= 0;
}

function piecesOf(shape: HairShape, mesh: number, width: number, height: number): Piece[] {
  const { positions, uv0 } = shape;
  if (!positions) return [];
  const count = uv0.length / 2, all = shape.submeshes.flatMap((s) => Array.from(s.indices));
  const place = weld(count, (i) => [0, 1, 2].map((c) => Math.round(positions[i * 3 + c]! / WELD)).join());
  const spot = weld(count, (i) => `${place[i]},${Math.round(uv0[i * 2]! / WELD_UV)},${Math.round(uv0[i * 2 + 1]! / WELD_UV)}`);
  const group = (at: Int32Array) => {
    const joined = sets(count), groups = new Map<number, number[]>();
    for (let t = 0; t + 2 < all.length; t += 3) for (const k of [1, 2]) joined.join(at[all[t]!]!, at[all[t + k]!]!);
    for (let t = 0; t + 2 < all.length; t += 3) {
      const id = joined.find(at[all[t]!]!);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(all[t]!, all[t + 1]!, all[t + 2]!);
    }
    return groups;
  };
  // Every welded point's whole mesh is small or not.
  const apart = new Set<number>(), seen = new Int32Array(width * height);
  for (const triangles of group(place).values()) if (longestSide(positions, triangles) <= ORNAMENT_SIZE) for (const i of triangles) apart.add(place[i]!);
  return Array.from(group(spot).values(), (triangles, k) => {
    const small = longestSide(positions, triangles) <= ORNAMENT_SIZE;
    const texels: number[] = [];
    for (let t = 0; t < triangles.length; t += 3) {
      eachUvTexel(width, height, uv0, triangles[t]!, triangles[t + 1]!, triangles[t + 2]!, (i) => {
        if (seen[i] !== k + 1) { seen[i] = k + 1; texels.push(i); }
      });
    }
    return {
      mesh, triangles, small, texels,
      points: new Set(triangles.map((i) => place[i]!)),
      shaped: small && (apart.has(place[triangles[0]!]!) || hasHole(triangles, place)),
    };
  });
}

// Which colours take a share of these texels: a test per texel.
function coloursOf(cellAt: Int32Array, texels: Iterable<number>, share: number) {
  const counts = new Map<number, number>();
  let all = 0;
  for (const i of texels) { counts.set(cellAt[i]!, (counts.get(cellAt[i]!) ?? 0) + 1); all++; }
  const known = new Map<number, boolean>();
  return (texel: number) => {
    const cell = cellAt[texel]!;
    let own = known.get(cell);
    if (own === undefined) {
      let n = 0;
      for (const near of NEAR) n += counts.get(cell + near) ?? 0;
      known.set(cell, own = n > 0 && n >= all * share);
    }
    return own;
  };
}

/** Tells a hair's ornaments from its hair, on its colour atlas (`_MainTex`) and value texture. */
export function findHairOrnaments(image: RgbaPixels, value: RgbaPixels | null, shapes: HairShape[]): HairParts {
  const { width, height } = image;
  const pieces = shapes.flatMap((shape, mesh) => piecesOf(shape, mesh, width, height));
  const lab = new Float32Array(3), cellAt = new Int32Array(width * height), cells = new Map<number, number>();
  for (const { texels } of pieces) {
    for (const i of texels) {
      if (cellAt[i]) continue;
      const r = image.data[i * 4]!, g = image.data[i * 4 + 1]!, b = image.data[i * 4 + 2]!, rgb = (r * 256 + g) * 256 + b;
      let cell = cells.get(rgb);
      if (cell === undefined) {
        srgbToLab(r, g, b, lab, 0);
        cell = 0;
        for (const c of lab) cell = cell * 256 + Math.round(c / CELL) + 128;
        cells.set(rgb, cell);
      }
      cellAt[i] = cell;
    }
  }
  const share = ({ texels }: Piece, test: (texel: number) => boolean) => {
    let n = 0;
    for (const i of texels) if (test(i)) n++;
    return n / Math.max(1, texels.length);
  };
  const values = value && value.width === width && value.height === height ? value.data : null;
  const isClip = (i: number) => !!values && values[i * 4 + 2]! > CLIP_VALUE[0] && values[i * 4 + 2]! < CLIP_VALUE[1];
  const clips = new Set(pieces.filter((piece) => share(piece, isClip) > 0.5));
  // The hair's colours come from what cannot be an ornament.
  const plain = new Set<number>();
  for (const piece of pieces) if (!piece.shaped && !clips.has(piece)) for (const i of piece.texels) plain.add(i);
  const ofHair = coloursOf(cellAt, plain, HAIR_SHARE);
  const foreign = new Set(plain.size ? pieces.filter((piece) => piece.small && piece.texels.length && 1 - share(piece, ofHair) > FOREIGN) : []);
  const ornaments = new Set(pieces.filter((piece) => clips.has(piece) || (piece.shaped && foreign.has(piece))));
  // The rest of an ornament of several pieces: what joins one in the same colours.
  for (const ornament of ornaments) {
    const ofOrnament = coloursOf(cellAt, ornament.texels, OWN_SHARE);
    for (const piece of pieces) {
      if (ornaments.has(piece) || piece.mesh !== ornament.mesh || !foreign.has(piece)) continue;
      if (!Array.from(piece.points).some((p) => ornament.points.has(p))) continue;
      if (share(piece, ofOrnament) > 0.5) ornaments.add(piece);
    }
  }
  return shapes.map(({ uv0 }, mesh) => {
    const of = (ornament: boolean) => pieces.filter((piece) => piece.mesh === mesh && ornaments.has(piece) === ornament).flatMap((piece) => piece.triangles);
    return { uv0, ornaments: of(true), hair: of(false) };
  });
}

/** The ornaments' texels in an atlas of this size, with a margin; null when the hair has none. */
export function ornamentMask(parts: HairParts, width: number, height: number): Uint8Array | null {
  if (parts.every((part) => !part.ornaments.length)) return null;
  const hair = new Uint8Array(width * height), mask = new Uint8Array(width * height);
  for (const part of parts) {
    rasterizeUvMask(width, height, part.uv0, part.hair, hair);
    rasterizeUvMask(width, height, part.uv0, part.ornaments, mask);
  }
  for (let step = 1; step <= MARGIN; step++) {
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] !== step) continue;
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j >= 0 && j < mask.length && !mask[j] && !hair[j]) mask[j] = step + 1;
      }
    }
  }
  return mask;
}
