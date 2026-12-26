// Experimental (borrowed body, borrowedHair.ts): a character's own outfits paint its bare skin (neck, arms, legs)
// in its own skin colours on the outfit's textures (the skin there is not drawn from the role's skin colours, as
// shared outfits' is), so another character's default outfit shows the lender's skin tone against the wearer's face
// (Mafuyu's shadow #efafbb under Haruka's #f4b6cd, 2026-11-14). Texels near the lender's skin colours (the polyline
// default -> shadow1 -> shadow2 of its gameCharacterUnits codes, in Lab) take the wearer's at the same place on its
// polyline, keeping their small offset from it; within SKIN_NEAR fully, fading out by SKIN_FAR.

import { labToSrgb,srgbToLab,type RgbaPixels } from "./hairRecolor";

const SKIN_NEAR = 5;
const SKIN_FAR = 9;

export type SkinCodes = { default: string; shadow1: string; shadow2: string };

function labOfHex(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace(/^#/, "").slice(0, 6), 16);
  const out = new Float32Array(3);
  srgbToLab((value >> 16) & 255, (value >> 8) & 255, value & 255, out, 0);
  return [out[0]!, out[1]!, out[2]!];
}

/** The image with its skin texels moved from the `from` skin colours onto the `to` ones. Other texels stay. */
export function recolorSkin(image: RgbaPixels, from: SkinCodes, to: SkinCodes): Uint8Array {
  const a = [from.default, from.shadow1, from.shadow2].map(labOfHex);
  const b = [to.default, to.shadow1, to.shadow2].map(labOfHex);
  const out = image.data.slice();
  const lab = new Float32Array(3);
  const mapped = new Uint8Array(3);
  for (let i = 0; i < image.width * image.height; i++) {
    srgbToLab(image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!, lab, 0);
    // The nearest point of the lender's polyline: segment k, share u.
    let best = Infinity, bestK = 0, bestU = 0;
    for (let k = 0; k < 2; k++) {
      const p = a[k]!, q = a[k + 1]!;
      const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const length = d[0]! * d[0]! + d[1]! * d[1]! + d[2]! * d[2]! || 1;
      const u = Math.min(1, Math.max(0, ((lab[0]! - p[0]) * d[0]! + (lab[1]! - p[1]) * d[1]! + (lab[2]! - p[2]) * d[2]!) / length));
      const distance = Math.hypot(lab[0]! - (p[0] + u * d[0]!), lab[1]! - (p[1] + u * d[1]!), lab[2]! - (p[2] + u * d[2]!));
      if (distance < best) { best = distance; bestK = k; bestU = u; }
    }
    if (best >= SKIN_FAR) continue;
    const weight = Math.min(1, (SKIN_FAR - best) / (SKIN_FAR - SKIN_NEAR));
    const p = a[bestK]!, q = a[bestK + 1]!, P = b[bestK]!, Q = b[bestK + 1]!;
    const shift = [0, 1, 2].map((c) => (P[c]! + bestU * (Q[c]! - P[c]!)) - (p[c]! + bestU * (q[c]! - p[c]!)));
    labToSrgb(lab[0]! + shift[0]!, lab[1]! + shift[1]!, lab[2]! + shift[2]!, mapped, 0);
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(image.data[i * 4 + c]! + weight * (mapped[c]! - image.data[i * 4 + c]!));
  }
  return out;
}
