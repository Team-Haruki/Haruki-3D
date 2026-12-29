// Experimental: recolours one hairstyle's texture region with another hair's colours. A character's head atlas (face,
// hair, brows and lashes in one 1024 x 1024 texture set) has its hair hand-painted per hairstyle on that hairstyle's
// UV islands, so colours, not a texture, carry over. A hair is painted in two flat tones, a darker one (the under layer
// and shade bands) and the main one, with strand lines and highlights on them. The value texture (_ValueTex, blue)
// tells the two apart: 0 on the darker tone, 0.5 on the main one, with hardly anything between (26 default hairs,
// 2026-12-29). So the hair's own flat colours are known per texel, its dyes included (hairBases): a gradient, a
// streak, a second half, a painted ribbon. Each texel's lightness relative to them moves onto the wearer's two tones
// (hairTones); the colour comes from the wearer's alone.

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

/** Visits the texels the triangle of the vertices a, b, c covers in UV space (v = 0 at the first row, as stored). */
export function eachUvTexel(width: number, height: number, uv: ArrayLike<number>, a: number, b: number, c: number, visit: (texel: number) => void) {
  const ax = uv[a * 2]! * width, ay = uv[a * 2 + 1]! * height;
  const bx = uv[b * 2]! * width, by = uv[b * 2 + 1]! * height;
  const cx = uv[c * 2]! * width, cy = uv[c * 2 + 1]! * height;
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (area === 0) return;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
      const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
      if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) visit(y * width + x);
    }
  }
}

/** The texels a mesh's triangles cover in UV space, as a mask the size of the texture. `indices` are vertex indices. */
export function rasterizeUvMask(width: number, height: number, uv: Float32Array, indices: ArrayLike<number>, mask = new Uint8Array(width * height)) {
  for (let t = 0; t + 2 < indices.length; t += 3) {
    eachUvTexel(width, height, uv, indices[t]!, indices[t + 1]!, indices[t + 2]!, (i) => { mask[i] = 1; });
  }
  return mask;
}

export type HairTone = { L: number; a: number; b: number };
/** A hair texture's tones: the darker tone, the main tone and the highlight, in Lab. */
export type HairTones = { dark: HairTone; main: HairTone; high: HairTone };

// Colours come again and again on painted hair: the last one of each of these many slots is kept.
const LAB_SLOTS = 1 << 14;

// The Lab colour of a texel, written at `at`.
function labReader({ data }: RgbaPixels) {
  const keys = new Int32Array(LAB_SLOTS).fill(-1), known = new Float32Array(LAB_SLOTS * 3);
  return (i: number, out: Float32Array, at: number) => {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!, key = (r << 16) | (g << 8) | b;
    const slot = (Math.imul(key, 0x9e3779b1) >>> 18) * 3;
    if (keys[slot / 3] !== key) {
      keys[slot / 3] = key;
      srgbToLab(r, g, b, known, slot);
    }
    out[at] = known[slot]!; out[at + 1] = known[slot + 1]!; out[at + 2] = known[slot + 2]!;
  };
}

function labPixels(image: RgbaPixels, mask: Uint8Array) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
  const lab = new Float32Array(n * 3);
  const read = labReader(image);
  let k = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) read(i, lab, 3 * k++);
  return lab;
}

/** A texel's painted tone: none (not hair), the darker tone or the main one. */
export const HAIR_TONE = { none: 0, dark: 1, main: 2 } as const;

// The value texture's blue from which a texel is the main tone's (0 and 128 are painted), and from which it is skin's.
const MAIN_VALUE = 64;
const SKIN_VALUE = 192;

/**
 * The masked texels' tones after the value texture. Without one (null, or not of the image's size) they are split in
 * two by lightness.
 */
export function hairClasses(image: RgbaPixels, mask: Uint8Array, value: RgbaPixels | null): Uint8Array {
  const classes = new Uint8Array(mask.length);
  if (value && value.width === image.width && value.height === image.height) {
    for (let i = 0; i < mask.length; i++) {
      const v = value.data[i * 4 + 2]!;
      if (mask[i] && v < SKIN_VALUE) classes[i] = v < MAIN_VALUE ? HAIR_TONE.dark : HAIR_TONE.main;
    }
    if (classes.includes(HAIR_TONE.main)) return classes;
  }
  const lab = labPixels(image, mask);
  const split = lab.length ? toneSplit(lab) : 0;
  for (let i = 0, k = 0; i < mask.length; i++) if (mask[i]) classes[i] = lab[3 * k++]! < split ? HAIR_TONE.dark : HAIR_TONE.main;
  return classes;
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

// The colour painted most: the fullest cell of a Lab histogram with its neighbours, then the mean of what lies near it.
const CELL = 4;
const FLAT_RADIUS = 5;

function flatTone(lab: Float32Array): HairTone | null {
  if (!lab.length) return null;
  const cells = new Map<number, number>();
  const cell = (L: number, a: number, b: number) => (L + 8) * 65536 + (a + 128) * 256 + b + 128;
  const at = (i: number) => [Math.round(lab[i]! / CELL), Math.round(lab[i + 1]! / CELL), Math.round(lab[i + 2]! / CELL)] as const;
  for (let i = 0; i < lab.length; i += 3) {
    const k = cell(...at(i));
    cells.set(k, (cells.get(k) ?? 0) + 1);
  }
  let best = -1, centre = { L: 0, a: 0, b: 0 };
  for (const k of cells.keys()) {
    const L = Math.floor(k / 65536) - 8, a = Math.floor((k % 65536) / 256) - 128, b = (k % 256) - 128;
    let n = 0;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) n += cells.get(cell(L + x, a + y, b + z)) ?? 0;
    n += cells.get(k)!;
    if (n > best) { best = n; centre = { L: L * CELL, a: a * CELL, b: b * CELL }; }
  }
  for (let step = 0; step < 8; step++) {
    let L = 0, a = 0, b = 0, n = 0;
    for (let i = 0; i < lab.length; i += 3) {
      if (distance(lab[i]! - centre.L, lab[i + 1]! - centre.a, lab[i + 2]! - centre.b) > FLAT_RADIUS) continue;
      L += lab[i]!; a += lab[i + 1]!; b += lab[i + 2]!; n++;
    }
    if (!n) break;
    const moved = distance(L / n - centre.L, a / n - centre.a, b / n - centre.b);
    centre = { L: L / n, a: a / n, b: b / n };
    if (moved < 0.02) break;
  }
  return centre;
}

// Highlights: the main tone's texels of about its hue, the lightness few of them pass.
const HIGH_HUE = 16;
const HIGH_SHARE = 0.97;

/** A hair's two flat tones (the colours painted most on each) and its highlight, or null when it has no texel. */
export function hairTones(image: RgbaPixels, classes: Uint8Array): HairTones | null {
  const of = (tone: number) => labPixels(image, classes.map((c) => (c === tone ? 1 : 0)));
  const mainLab = of(HAIR_TONE.main);
  const painted = { main: flatTone(mainLab), dark: flatTone(of(HAIR_TONE.dark)) };
  const main = painted.main ?? painted.dark, dark = painted.dark ?? painted.main;
  if (!main || !dark) return null;
  const ofHue = (i: number) => mainLab[i]! >= main.L && distance(mainLab[i + 1]! - main.a, mainLab[i + 2]! - main.b) <= HIGH_HUE;
  let above = 0;
  const lights = new Float32Array(mainLab.length / 3);
  for (let i = 0; i < mainLab.length; i += 3) if (ofHue(i)) lights[above++] = mainLab[i]!;
  if (!above) return { dark, main, high: main };
  const least = lights.subarray(0, above).sort()[Math.min(above - 1, Math.floor(above * HIGH_SHARE))]!;
  const high = { L: 0, a: 0, b: 0 };
  let n = 0;
  for (let i = 0; i < mainLab.length; i += 3) {
    if (mainLab[i]! < least || !ofHue(i)) continue;
    high.L += mainLab[i]!; high.a += mainLab[i + 1]!; high.b += mainLab[i + 2]!; n++;
  }
  return { dark, main, high: { L: high.L / n, a: high.a / n, b: high.b / n } };
}

/**
 * The lightness of a hair's own two flat tones under every texel of its atlas: one pair for the whole hair, or, on a
 * hair with dyes of its own, one per texel.
 */
export type HairBases = { tones: HairTones; dark: Float32Array | null; main: Float32Array | null };

// A flat colour this far (Lab, lightness at half weight) from the tone's own is another dye from the second on; what
// lies nearer (a soft highlight, a deeper shade) stays as painted.
const DYE = [6, 14] as const;
// A hair has dyes when they cover this share of its flat texels.
const DYE_SHARE = 0.01;
// Neighbours two texels away differ by less than this on a flat area.
const FLAT_STEP = 3;

/** `near`: the texels that need one (all without it). */
export function hairBases(image: RgbaPixels, classes: Uint8Array, near: Uint8Array | null = null): HairBases | null {
  const tones = hairTones(image, classes);
  if (!tones) return null;
  const { width, height } = image;
  const lab = new Float32Array(classes.length * 3), read = labReader(image);
  for (let i = 0; i < classes.length; i++) if (classes[i]) read(i, lab, i * 3);
  const around = [-2 * width - 2, -2 * width, -2 * width + 2, -2, 2, 2 * width - 2, 2 * width, 2 * width + 2];
  const isFlat = (i: number, tone: number) => {
    for (const d of around) {
      if (classes[i + d] !== tone) return false;
      for (let c = 0; c < 3; c++) if (Math.abs(lab[(i + d) * 3 + c]! - lab[i * 3 + c]!) >= FLAT_STEP) return false;
    }
    return true;
  };
  // Each tone's flat texels and their dye's lightness (the tone's own where the colour is its own).
  let flat = 0, dyed = 0;
  const find = (tone: number, own: HairTone) => {
    const base = new Float32Array(classes.length).fill(Number.NaN);
    for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      if (classes[i] !== tone) continue;
      if (!isFlat(i, tone)) continue;
      const far = distance((lab[i * 3]! - own.L) / 2, lab[i * 3 + 1]! - own.a, lab[i * 3 + 2]! - own.b);
      const s = Math.min(1, Math.max(0, (far - DYE[0]) / (DYE[1] - DYE[0])));
      base[i] = lerp(own.L, lab[i * 3]!, s * s * (3 - 2 * s));
      flat++;
      if (s > 0.5) dyed++;
    }
    return base;
  };
  const dark = find(HAIR_TONE.dark, tones.dark), main = find(HAIR_TONE.main, tones.main);
  if (dyed < flat * DYE_SHARE) return { tones, dark: null, main: null };
  const steps = stepCosts(lab, width);
  return { tones, dark: spread(dark, steps, width, tones.dark.L, near), main: spread(main, steps, width, tones.main.L, near) };
}

// Every texel without a value (NaN) takes the one it reaches with the least change of colour on the way (a shortest path
// over the texels, each step costing 1 and the colour's difference): a thin strand of a dye goes with that dye's area,
// not with the other dye it crosses.
const STEP_MAX = 32;

// What the step from each texel to the next one, and to the one below, costs.
function stepCosts(lab: Float32Array, width: number) {
  const n = lab.length / 3;
  const cost = (i: number, j: number) => 1 + Math.min(STEP_MAX,
    Math.round(distance(lab[i * 3]! - lab[j * 3]!, lab[i * 3 + 1]! - lab[j * 3 + 1]!, lab[i * 3 + 2]! - lab[j * 3 + 2]!)));
  const right = new Uint8Array(n), down = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if ((i + 1) % width) right[i] = cost(i, i + 1);
    if (i + width < n) down[i] = cost(i, i + width);
  }
  return { right, down };
}

function spread(values: Float32Array, { right, down }: ReturnType<typeof stepCosts>, width: number, none: number, near: Uint8Array | null) {
  const n = values.length, cost = new Uint32Array(n).fill(0xffffffff);
  let left = 0, wanted = 0;
  // Buckets of texels by cost modulo the largest step plus one.
  const buckets: number[][] = Array.from({ length: STEP_MAX + 2 }, () => []);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(values[i]!)) {
      if (!near || near[i]) wanted++;
      continue;
    }
    cost[i] = 0;
    // One amid others has nothing to give.
    const x = i % width;
    if ((x > 0 && Number.isNaN(values[i - 1]!)) || (x < width - 1 && Number.isNaN(values[i + 1]!))
      || (i >= width && Number.isNaN(values[i - width]!)) || (i + width < n && Number.isNaN(values[i + width]!))) {
      buckets[0]!.push(i);
      left++;
    }
  }
  if (!left) return wanted ? values.fill(none) : values;
  let c = 0;
  const reach = (i: number, j: number, step: number) => {
    const next = c + step;
    if (next >= cost[j]!) return;
    cost[j] = next; values[j] = values[i]!;
    buckets[next % buckets.length]!.push(j);
    left++;
  };
  // Until every texel that needs a value has its last one.
  for (; left > 0 && wanted > 0; c++) {
    const bucket = buckets[c % buckets.length]!;
    for (let k = 0; k < bucket.length; k++) {
      const i = bucket[k]!;
      left--;
      if (cost[i] !== c) continue;
      if (c && (!near || near[i])) wanted--;
      const x = i % width;
      if (x > 0) reach(i, i - 1, right[i - 1]!);
      if (x < width - 1) reach(i, i + 1, right[i]!);
      if (i >= width) reach(i, i - width, down[i - width]!);
      if (i + width < n) reach(i, i + width, down[i]!);
    }
    bucket.length = 0;
  }
  return values;
}

// Math.hypot is several times slower, and this runs per texel.
const distance = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);
const lerp = (x: number, y: number, t: number) => x + (y - x) * t;

// The two tones lie at least this far apart in lightness, or noise would jump from one to the other.
const MIN_STEP = 5;
// What lies past the two tones (a line, a highlight) is stretched with the wearer's step between them, within these.
const DETAIL_GAIN = [0.6, 1.25] as const;
// The highlight's least distance from the main tone (a hair painted without one).
const MIN_HIGH = 3;

// The wearer's tone for lightness L of a texel of a hair whose own flat tones there have lightness `dark` and `main`:
// its flat areas become the wearer's flat colours, the edge between them runs smoothly (level at both ends, so the
// texture's compression noise does not grow with the wearer's step), lines below and highlights above keep their distance.
function mapTone(L: number, dark: number, main: number, to: HairTones, out: Float32Array) {
  const step = Math.max(MIN_STEP, main - dark), low = main - step;
  const gain = Math.min(DETAIL_GAIN[1], Math.max(DETAIL_GAIN[0], (to.main.L - to.dark.L) / step));
  if (L <= low) {
    out[0] = to.dark.L + (L - low) * gain; out[1] = to.dark.a; out[2] = to.dark.b;
  } else if (L >= main) {
    // No brighter than the wearer's own highlights: a thin strand of another dye would shine out.
    const room = Math.max(MIN_HIGH, to.high.L - to.main.L), more = Math.min(room, (L - main) * gain), u = more / room;
    out[0] = to.main.L + more; out[1] = lerp(to.main.a, to.high.a, u); out[2] = lerp(to.main.b, to.high.b, u);
  } else {
    const t = (L - low) / step, u = t * t * (3 - 2 * t);
    out[0] = lerp(to.dark.L, to.main.L, u); out[1] = lerp(to.dark.a, to.main.a, u); out[2] = lerp(to.dark.b, to.main.b, u);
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

// The noise filter's weight per lightness difference, in 1/32 steps up to 16 (beyond, nothing).
const NOISE_WEIGHT = Float64Array.from({ length: 513 }, (_, k) => (k < 512 ? Math.exp(-((k / 32) ** 2) / 12.5) : 0));

/**
 * The image recoloured, one output per target: every texel's lightness, relative to the hair's own flat tones there
 * (`from`), moves onto the target's tones (mapTone). The colour comes from the target alone. Alpha stays. A split dye
 * needs two outputs, even on mirrored UVs; they share the Lab conversion and the noise filter. Texels outside `near`
 * stay as they are.
 */
export function recolorHairAtlases(image: RgbaPixels, from: HairBases, targets: (HairTones | HairPalette)[], skin: SkinSwap | null = null, near: Uint8Array | null = null) {
  const outputs = targets.map((to) => ({
    pixels: image.data.slice(),
    index: "index" in to ? to.index : null,
    tones: "index" in to ? to.tones : [to],
  }));
  const { width, height } = image;
  const alike = (t: HairTone, u: HairTone) => distance(t.L - u.L, t.a - u.a, t.b - u.b) < SKIN_TONE_GUARD;
  const skinSwap = skin && ![from.tones.dark, from.tones.main, from.tones.high].some((t) => alike(t, skin.from)) ? skin : null;
  const all = new Float32Array(width * height * 3);
  const read = labReader(image);
  for (let i = 0; i < width * height; i++) read(i, all, i * 3);
  // Lightness without the texture's compression noise (a 5 x 5 bilateral filter: steps under ~3 are smoothed, strand
  // lines and tone edges stay).
  const mapped = new Float32Array(3);
  let previous = NaN, previousDark = NaN, previousMain = NaN;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (near && !near[i]) { previous = NaN; continue; }
      const centre = all[i * 3]!;
      let sum = 0, weight = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const v = all[(yy * width + xx) * 3]!;
          const w = NOISE_WEIGHT[Math.min(NOISE_WEIGHT.length - 1, Math.round(Math.abs(v - centre) * 32))]!;
          sum += w * v; weight += w;
        }
      }
      const lightness = Math.fround(sum / weight);
      const dark = from.dark ? from.dark[i]! : from.tones.dark.L, main = from.main ? from.main[i]! : from.tones.main.L;
      // Flat painted areas repeat exactly, including the smoothed lightness. Keep each pixel's own alpha.
      const repeat = lightness === previous && dark === previousDark && main === previousMain && centre === all[i * 3 - 3]
        && all[i * 3 + 1] === all[i * 3 - 2] && all[i * 3 + 2] === all[i * 3 - 1];
      previous = lightness; previousDark = dark; previousMain = main;
      for (const { pixels: out, tones, index } of outputs) {
        const target = index ? index[i]! : 0;
        if (repeat && (!index || target === index[i - 1])) {
          for (let c = 0; c < 3; c++) out[i * 4 + c] = out[i * 4 - 4 + c]!;
          continue;
        }
        mapTone(lightness, dark, main, tones[target]!, mapped);
        if (skinSwap) {
          const d = distance(all[i * 3]! - skinSwap.from.L, all[i * 3 + 1]! - skinSwap.from.a, all[i * 3 + 2]! - skinSwap.from.b);
          const k = Math.min(1, Math.max(0, (SKIN_FAR - d) / (SKIN_FAR - SKIN_NEAR)));
          mapped[0]! += (skinSwap.to.L - mapped[0]!) * k; mapped[1]! += (skinSwap.to.a - mapped[1]!) * k; mapped[2]! += (skinSwap.to.b - mapped[2]!) * k;
        }
        labToSrgb(Math.min(100, Math.max(0, mapped[0]!)), mapped[1]!, mapped[2]!, out, i * 4);
      }
    }
  }
  return outputs.map((o) => o.pixels);
}

// Hair samples this many texels past its UVs' at most (a few hairs' reach 2 texels over the atlas's border).
const REACH = 4;

/** The texels a hair may sample: those of its mask, around them and along the atlas's border. */
export function texelsNear(mask: Uint8Array, width: number, height: number): Uint8Array {
  const rows = new Uint8Array(mask.length), near = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width;
    rows.fill(1, i - Math.min(x, REACH), i + Math.min(width - 1 - x, REACH) + 1);
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (x < REACH || y < REACH || x >= width - REACH || y >= height - REACH) near[i] = 1;
      if (rows[i]) for (let k = Math.max(0, y - REACH); k <= Math.min(height - 1, y + REACH); k++) near[k * width + x] = 1;
    }
  }
  return near;
}

/** One atlas to recolour, with nothing but pixels and masks in it: it can go to a worker (hairWork.ts). */
export type HairRecolorJob = {
  donor: RgbaPixels;
  donorValue: RgbaPixels | null;
  /** The texels of the donor's hair, and those of its ornaments, which stay as painted. */
  donorMask: Uint8Array;
  ornaments: Uint8Array | null;
  /** What the hair turns to: the wearer's tones. */
  targets: (HairTones | HairPalette)[];
  palette: RgbaPixels;
  /** The two faces' skin. The skin painted on the hair (a hairline's gaps) takes the wearer's. */
  donorSkin: Uint8Array | null;
  paletteSkin: Uint8Array | null;
};

/** The atlas once per target. */
export function recolorHair({ donor, donorValue, donorMask, ornaments, targets, palette, donorSkin, paletteSkin }: HairRecolorJob): Uint8Array[] {
  const hair = ornaments ? donorMask.map((v, i) => (ornaments[i] ? 0 : v)) : donorMask;
  const near = texelsNear(donorMask, donor.width, donor.height);
  const from = hairBases(donor, hairClasses(donor, hair, donorValue), near);
  if (!from) throw new Error("the borrowed hair covers no texel");
  const fromSkin = donorSkin ? medianTone(donor, donorSkin) : null;
  const toSkin = paletteSkin ? medianTone(palette, paletteSkin) : null;
  const atlases = recolorHairAtlases(donor, from, targets, fromSkin && toSkin ? { from: fromSkin, to: toSkin } : null, near);
  if (ornaments) {
    for (const pixels of atlases) {
      for (let i = 0; i < ornaments.length; i++) if (ornaments[i]) for (let c = 0; c < 3; c++) pixels[i * 4 + c] = donor.data[i * 4 + c]!;
    }
  }
  return atlases;
}
