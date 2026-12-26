// Experimental: recolours one hairstyle's texture region with another hair's colours. A character's head atlas (face,
// hair, brows and lashes in one 1024 x 1024 texture set) has its hair hand-painted per hairstyle on that hairstyle's
// UV islands, so colours, not a texture, carry over. A hair texture is painted in two flat tones, a darker one (the
// under layer and shade bands) and the main one, with a highlight above: each hair's tones are found by a two-way split
// of its lightness (hairTones), and every texel of the borrowed hair's atlas copy maps piecewise-linearly from its tones
// onto the wearer's in Lab: lightness follows the curve (strand shading and line work stay), colour comes from the wearer's
// palette at the strand's position. A gradient or two-tone borrowed hair (two hue groups, borrowedHairTones) maps each hue group from its
// own tones, so the donor's gradient is removed before applying the wearer's.

export type RgbaPixels = { width: number; height: number; data: Uint8Array };

// sRGB 8-bit -> CIE Lab (D65).
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

export function srgbToLab(r: number, g: number, b: number, out: Float32Array, at: number) {
  const R = linear[r]!, G = linear[g]!, B = linear[b]!;
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  out[at] = 116 * fy - 16;
  out[at + 1] = 500 * (fx - fy);
  out[at + 2] = 200 * (fy - fz);
}

export function labToSrgb(L: number, a: number, b: number, out: Uint8Array, at: number) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const x = inv(fx) * 0.95047, y = inv(fy), z = inv(fz) * 1.08883;
  const enc = (c: number) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  };
  out[at] = enc(3.2406 * x - 1.5372 * y - 0.4986 * z);
  out[at + 1] = enc(-0.9689 * x + 1.8758 * y + 0.0415 * z);
  out[at + 2] = enc(0.0557 * x - 0.204 * y + 1.057 * z);
}

/**
 * The texels a mesh's triangles cover in UV space (uv0, v = 0 at the first row as the texture stores it), as a mask
 * the size of the texture. `indices` are triangle vertex indices.
 */
export function rasterizeUvMask(width: number, height: number, uv: Float32Array, indices: ArrayLike<number>, mask = new Uint8Array(width * height)) {
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ax = uv[indices[t]! * 2]! * width, ay = uv[indices[t]! * 2 + 1]! * height;
    const bx = uv[indices[t + 1]! * 2]! * width, by = uv[indices[t + 1]! * 2 + 1]! * height;
    const cx = uv[indices[t + 2]! * 2]! * width, cy = uv[indices[t + 2]! * 2 + 1]! * height;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) mask[y * width + x] = 1;
      }
    }
  }
  return mask;
}

export type HairTone = { L: number; a: number; b: number };
/** A hair texture's tones: the darker tone, the main tone and the highlight, in Lab. */
export type HairTones = { dark: HairTone; main: HairTone; high: HairTone };

function labPixels(image: RgbaPixels, mask: Uint8Array) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
  const lab = new Float32Array(n * 3);
  let k = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) srgbToLab(image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!, lab, 3 * k++);
  }
  return lab;
}

/** The lightness splitting the texels into the darker and the main tone (two-means on lightness). */
function toneSplit(lab: Float32Array) {
  const n = lab.length / 3;
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = lab[i * 3]!;
  L.sort();
  let low = L[Math.floor(n * 0.2)]!, high = L[Math.min(n - 1, Math.floor(n * 0.8))]!;
  let split = (low + high) / 2;
  for (let step = 0; step < 30; step++) {
    let sumLow = 0, countLow = 0, sumHigh = 0, countHigh = 0;
    for (let i = 0; i < n; i++) {
      if (L[i]! < split) { sumLow += L[i]!; countLow++; } else { sumHigh += L[i]!; countHigh++; }
    }
    if (countLow) low = sumLow / countLow;
    if (countHigh) high = sumHigh / countHigh;
    const next = (low + high) / 2;
    if (Math.abs(next - split) < 1e-3) break;
    split = next;
  }
  return split;
}

/** The tone at lightness percentile `p` of the texels `take` picks: its lightness, and the mean colour around it. */
function toneAt(lab: Float32Array, take: (L: number) => boolean, p: number): HairTone {
  const samples = new Float32Array(lab.length / 3);
  let count = 0;
  for (let i = 0; i < lab.length; i += 3) if (take(lab[i]!)) samples[count++] = lab[i]!;
  const values = samples.subarray(0, count);
  if (values.length === 0) throw new Error("a hair tone covers no texel");
  values.sort();
  const L = values[Math.min(values.length - 1, Math.floor((p / 100) * values.length))]!;
  for (const band of [2, Infinity]) {
    let a = 0, b = 0, c = 0;
    for (let i = 0; i < lab.length; i += 3) {
      if (take(lab[i]!) && Math.abs(lab[i]! - L) <= band) { a += lab[i + 1]!; b += lab[i + 2]!; c++; }
    }
    if (c) return { L, a: a / c, b: b / c };
  }
  throw new Error("unreachable");
}

function tonesOf(lab: Float32Array): HairTones {
  const split = toneSplit(lab);
  // A small palette region may be a single flat fill.
  if (!lab.some((v, i) => i % 3 === 0 && v < split)) {
    const main = toneAt(lab, () => true, 50);
    return { dark: main, main, high: main };
  }
  return {
    dark: toneAt(lab, (L) => L < split, 50),
    main: toneAt(lab, (L) => L >= split, 50),
    high: toneAt(lab, (L) => L >= split, 99),
  };
}

/**
 * A hair texture's tones over its masked texels. Texels far from the main tone's colour (painted accessories, small
 * streaks) are left out when at least half the texels remain.
 */
export function hairTones(image: RgbaPixels, mask: Uint8Array): HairTones {
  let lab = labPixels(image, mask);
  if (lab.length === 0) throw new Error("the hair covers no texel");
  const split = toneSplit(lab);
  const main = toneAt(lab, (L) => L >= split, 50);
  const kept = new Uint32Array(lab.length / 3);
  let count = 0;
  for (let i = 0; i < lab.length; i += 3) {
    const a = lab[i + 1]!, b = lab[i + 2]!;
    if (Math.hypot(a, b) <= 12 || Math.hypot(a - main.a, b - main.b) <= 35) kept[count++] = i;
  }
  if (count >= kept.length * 0.5 && count < kept.length) {
    for (let j = 0; j < count; j++) {
      const i = kept[j]!;
      lab[3 * j] = lab[i]!; lab[3 * j + 1] = lab[i + 1]!; lab[3 * j + 2] = lab[i + 2]!;
    }
    lab = lab.subarray(0, count * 3);
  }
  return tonesOf(lab);
}

/** A borrowed hair's tones per hue group: one group, or two (a gradient or two-tone hair) with their mean colours. */
export type BorrowedHairTones = { groups: { a: number; b: number; tones: HairTones }[]; sigma: number };

// Two groups when the smaller holds at least this share of the hair and their mean colours are this far apart (Lab).
const HUE_GROUP_SHARE = 0.12;
const HUE_GROUP_DISTANCE = 12;

/**
 * The borrowed hair's tones over its masked texels, split into two hue groups (two-means on colour, started along its
 * widest colour spread) when it has two (Saki, Tsukasa, Akito, Kanade, Toya, An and Mizuki measured so, 2026-11-14).
 */
export function borrowedHairTones(image: RgbaPixels, mask: Uint8Array): BorrowedHairTones {
  const lab = labPixels(image, mask);
  const n = lab.length / 3;
  if (n === 0) throw new Error("the hair covers no texel");
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += lab[i * 3 + 1]!; mb += lab[i * 3 + 2]!; }
  ma /= n; mb /= n;
  let saa = 0, sab = 0, sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = lab[i * 3 + 1]! - ma, db = lab[i * 3 + 2]! - mb;
    saa += da * da; sab += da * db; sbb += db * db;
  }
  // The covariance's principal direction.
  const angle = 0.5 * Math.atan2(2 * sab, saa - sbb);
  const ux = Math.cos(angle), uy = Math.sin(angle);
  const projection = new Float32Array(n);
  for (let i = 0; i < n; i++) projection[i] = (lab[i * 3 + 1]! - ma) * ux + (lab[i * 3 + 2]! - mb) * uy;
  const sorted = projection.slice().sort();
  const low = sorted[Math.floor(n * 0.2)]!, high = sorted[Math.floor(n * 0.8)]!;
  const centers = [[0, 0], [0, 0]] as [number, number][];
  const assign = new Uint8Array(n);
  for (let i = 0; i < n; i++) assign[i] = projection[i]! >= (low + high) / 2 ? 1 : 0;
  for (let step = 0; step < 30; step++) {
    const sum = [[0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < n; i++) {
      const g = sum[assign[i]!]!;
      g[0]! += lab[i * 3 + 1]!; g[1]! += lab[i * 3 + 2]!; g[2]!++;
    }
    for (const k of [0, 1]) if (sum[k]![2]) centers[k] = [sum[k]![0]! / sum[k]![2]!, sum[k]![1]! / sum[k]![2]!];
    let changed = 0;
    for (let i = 0; i < n; i++) {
      const a = lab[i * 3 + 1]!, b = lab[i * 3 + 2]!;
      const k = Math.hypot(a - centers[0]![0], b - centers[0]![1]) <= Math.hypot(a - centers[1]![0], b - centers[1]![1]) ? 0 : 1;
      if (k !== assign[i]) { assign[i] = k; changed++; }
    }
    if (!changed) break;
  }
  let ones = 0;
  for (let i = 0; i < n; i++) ones += assign[i]!;
  const share = Math.min(ones, n - ones) / n;
  const distance = Math.hypot(centers[0]![0] - centers[1]![0], centers[0]![1] - centers[1]![1]);
  if (share < HUE_GROUP_SHARE || distance < HUE_GROUP_DISTANCE) {
    return { groups: [{ a: ma, b: mb, tones: tonesOf(lab) }], sigma: 1 };
  }
  const groups = [0, 1].map((k) => {
    const subset = new Float32Array((k ? ones : n - ones) * 3);
    let j = 0;
    for (let i = 0; i < n; i++) if (assign[i] === k) {
      subset[j++] = lab[i * 3]!; subset[j++] = lab[i * 3 + 1]!; subset[j++] = lab[i * 3 + 2]!;
    }
    return { a: centers[k]![0], b: centers[k]![1], tones: tonesOf(subset) };
  });
  return { groups, sigma: 0.3 * distance };
}

const lerp = (x: number, y: number, t: number) => x + (y - x) * t;

// How much the lightness curve may stretch the borrowed hair's tone steps: a hair whose highlight sits 3 above its main
// tone, mapped onto one 13 above, would blow the texture's compression noise up into stripes.
const MAX_SLOPE = 1.5;

// The wearer's tone (L, a, b) for lightness t of a texel of the borrowed hair's tones `from`: the main tone lands on
// the wearer's main tone, the darker tone and the highlight at the wearer's distances from it, stretched by at most
// MAX_SLOPE.
function mapTone(t: number, from: HairTones, to: HairTones, out: Float32Array) {
  const ys = [to.dark, to.main, to.high];
  const x = [from.dark.L, from.main.L, from.high.L];
  x[0] = Math.min(x[0]!, x[1]! - 0.5);
  x[2] = Math.max(x[2]!, x[1]! + 0.5);
  const y = [
    to.main.L - Math.min(Math.max(0.5, to.main.L - to.dark.L), (x[1]! - x[0]!) * MAX_SLOPE),
    to.main.L,
    to.main.L + Math.min(Math.max(0.5, to.high.L - to.main.L), (x[2]! - x[1]!) * MAX_SLOPE),
  ];
  if (t <= x[0]!) {
    const darkSlope = Math.min(1.6, Math.max(0.4, (y[1]! - y[0]!) / (x[1]! - x[0]!)));
    out[0] = y[0]! + (t - x[0]!) * darkSlope; out[1] = ys[0]!.a; out[2] = ys[0]!.b;
  } else if (t >= x[2]!) {
    out[0] = y[2]! + (t - x[2]!); out[1] = ys[2]!.a; out[2] = ys[2]!.b;
  } else {
    const k = t < x[1]! ? 0 : 1;
    const u = (t - x[k]!) / (x[k + 1]! - x[k]!);
    out[0] = lerp(y[k]!, y[k + 1]!, u); out[1] = lerp(ys[k]!.a, ys[k + 1]!.a, u); out[2] = lerp(ys[k]!.b, ys[k + 1]!.b, u);
  }
}

export type SkinSwap = { from: HairTone; to: HairTone };

// Hair texels this close to the borrowed atlas's skin colour (Lab) are skin painted on the hair (a hairline's gaps):
// fully the wearer's skin within SKIN_NEAR, blending out by SKIN_FAR. Not done when a hair tone is this close itself.
const SKIN_NEAR = 5;
const SKIN_FAR = 8;
const SKIN_TONE_GUARD = 10;

/** The median Lab colour (per channel) of the masked texels: a face's plain skin past its blush and bang shadow. */
export function medianTone(image: RgbaPixels, mask: Uint8Array): HairTone | null {
  const lab = labPixels(image, mask);
  const n = lab.length / 3;
  if (n === 0) return null;
  const values = new Float32Array(n);
  const median = (c: number) => {
    for (let i = 0; i < n; i++) values[i] = lab[i * 3 + c]!;
    return values.sort()[n >> 1]!;
  };
  return { L: median(0), a: median(1), b: median(2) };
}

// A position-dependent target palette, quantized so neighbouring texels can share tone curves.
export type HairPalette = { tones: HairTones[]; index: Uint8Array };

export function blendHairTones(start: HairTones, end: HairTones, index: Uint8Array): HairPalette {
  const tones = Array.from({ length: 256 }, (_, i) => {
    const mix = (x: HairTone, y: HairTone) => ({
      L: lerp(x.L, y.L, i / 255), a: lerp(x.a, y.a, i / 255), b: lerp(x.b, y.b, i / 255),
    });
    return { dark: mix(start.dark, end.dark), main: mix(start.main, end.main), high: mix(start.high, end.high) };
  });
  return { tones, index };
}

// A split dye needs two outputs, even on mirrored UVs. Share the Lab conversion and bilateral filter.
export function recolorHairAtlases(
  image: RgbaPixels, from: BorrowedHairTones | HairTones, targets: (HairTones | HairPalette)[], skin: SkinSwap | null
) {
  const outputs = targets.map(to => ({
    pixels: image.data.slice(),
    index: "index" in to ? to.index : null,
    tones: "index" in to ? to.tones : [to],
  }));
  const groups = "groups" in from ? from.groups : [{ a: 0, b: 0, tones: from }];
  const sigma = "groups" in from ? from.sigma : 1;
  const { width, height } = image;
  const near = (t: HairTone, u: HairTone) => Math.hypot(t.L - u.L, t.a - u.a, t.b - u.b) < SKIN_TONE_GUARD;
  const skinSwap = skin && !groups.some((g) => [g.tones.dark, g.tones.main, g.tones.high].some((t) => near(t, skin.from))) ? skin : null;
  const all = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) srgbToLab(image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!, all, i * 3);
  // Lightness without the texture's compression noise (a 5 x 5 bilateral filter: steps under ~3 are smoothed, strand
  // lines and tone edges stay).
  const lab = new Float32Array(3), mapped = new Float32Array(3);
  let previous = NaN;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const centre = all[i * 3]!;
      let sum = 0, weight = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const v = all[(yy * width + xx) * 3]!;
          const w = v === centre ? 1 : Math.exp(-((v - centre) ** 2) / 12.5);
          sum += w * v; weight += w;
        }
      }
      // Flat painted areas repeat exactly, including the smoothed lightness. Keep each pixel's own alpha.
      const lightness = Math.fround(sum / weight);
      const repeat = lightness === previous && centre === all[i * 3 - 3]
        && all[i * 3 + 1] === all[i * 3 - 2] && all[i * 3 + 2] === all[i * 3 - 1];
      previous = lightness;
      lab[0] = lightness; lab[1] = all[i * 3 + 1]!; lab[2] = all[i * 3 + 2]!;
      for (const { pixels: out, tones, index } of outputs) {
        const target = index ? index[i]! : 0;
        if (repeat && (!index || target === index[i - 1])) {
          for (let c = 0; c < 3; c++) out[i * 4 + c] = out[i * 4 - 4 + c]!;
          continue;
        }
        let L = 0, a = 0, b = 0, total = 0;
        for (const group of groups) {
          const d = Math.hypot(lab[1]! - group.a, lab[2]! - group.b);
          const w = groups.length === 1 ? 1 : Math.exp(-(d * d) / (2 * sigma * sigma)) + 1e-9;
          mapTone(lab[0]!, group.tones, tones[target]!, mapped);
          L += w * mapped[0]!; a += w * mapped[1]!; b += w * mapped[2]!; total += w;
        }
        let rL = L / total, rA = a / total, rB = b / total;
        if (skinSwap) {
          const d = Math.hypot(all[i * 3]! - skinSwap.from.L, all[i * 3 + 1]! - skinSwap.from.a, all[i * 3 + 2]! - skinSwap.from.b);
          const k = Math.min(1, Math.max(0, (SKIN_FAR - d) / (SKIN_FAR - SKIN_NEAR)));
          rL += (skinSwap.to.L - rL) * k; rA += (skinSwap.to.a - rA) * k; rB += (skinSwap.to.b - rB) * k;
        }
        labToSrgb(Math.min(100, Math.max(0, rL)), rA, rB, out, i * 4);
      }
    }
  }
  return outputs.map(o => o.pixels);
}

/** One atlas to recolour, with nothing but pixels and masks in it: it can go to a worker (hairRecolor.worker.ts). */
export type HairRecolorJob = {
  donor: RgbaPixels;
  donorMask: Uint8Array;
  palette: RgbaPixels;
  /** What the hair turns to; without targets, the tones of the wearer's hair (`paletteMask` in the palette). */
  targets: (HairTones | HairPalette)[] | null;
  paletteMask: Uint8Array | null;
  /** The two faces' skin. The skin painted on the hair (a hairline's gaps) takes the wearer's. */
  donorSkin: Uint8Array | null;
  paletteSkin: Uint8Array | null;
};

/** The atlas once per target. */
export function recolorHair({ donor, donorMask, palette, targets, paletteMask, donorSkin, paletteSkin }: HairRecolorJob): Uint8Array[] {
  const to = targets ?? [hairTones(palette, paletteMask!)];
  const fromSkin = donorSkin ? medianTone(donor, donorSkin) : null;
  const toSkin = paletteSkin ? medianTone(palette, paletteSkin) : null;
  return recolorHairAtlases(donor, borrowedHairTones(donor, donorMask), to, fromSkin && toSkin ? { from: fromSkin, to: toSkin } : null);
}
