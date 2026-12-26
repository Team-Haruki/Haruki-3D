// ETC1 / ETC2 RGB blocks and the EAC alpha block of ETC2 RGBA8, decoded to 8-bit RGBA (Khronos Data Format, ETC2).
// A few accessories store their textures this way; desktop GPUs rarely offer ETC to WebGL.
const MODIFIERS = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]] as const;
const DISTANCES = [3, 6, 11, 16, 23, 32, 41, 64] as const;
const ALPHA_MODIFIERS = [
  [-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12], [-2, -4, -6, -13, 1, 3, 5, 12],
  [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10], [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10],
  [-2, -6, -8, -10, 1, 5, 7, 9], [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
  [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8], [-3, -5, -7, -9, 2, 4, 6, 8],
] as const;

type Rgb = readonly [number, number, number];
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const add = (c: Rgb, d: number): Rgb => [clamp(c[0] + d), clamp(c[1] + d), clamp(c[2] + d)];
const from4 = (r: number, g: number, b: number): Rgb => [r * 17, g * 17, b * 17];
const from5 = (r: number, g: number, b: number): Rgb => [(r << 3) | (r >> 2), (g << 3) | (g >> 2), (b << 3) | (b >> 2)];
const from676 = (r: number, g: number, b: number): Rgb => [(r << 2) | (r >> 4), (g << 1) | (g >> 6), (b << 2) | (b >> 4)];
const signed3 = (v: number) => (v & 4 ? (v & 7) - 8 : v & 7);

// The colour of each pixel of a block, by its position (x, y) and its two index bits.
function colorBlock(hi: number, lo: number): (x: number, y: number, index: number) => Rgb {
  const flipped = (hi & 1) !== 0;
  const halves = (a: Rgb, b: Rgb) => {
    const paints = ([[a, (hi >> 5) & 7], [b, (hi >> 2) & 7]] as const).map(([base, table]) => {
      const [small, large] = MODIFIERS[table]!;
      return [small, large, -small, -large].map((d) => add(base, d));
    });
    return (x: number, y: number, index: number) => paints[(flipped ? y : x) >> 1]![index]!;
  };
  if (!(hi & 2)) {
    return halves(
      from4((hi >> 28) & 15, (hi >> 20) & 15, (hi >> 12) & 15),
      from4((hi >> 24) & 15, (hi >> 16) & 15, (hi >> 8) & 15)
    );
  }
  const r = (hi >> 27) & 31, g = (hi >> 19) & 31, b = (hi >> 11) & 31;
  const r2 = r + signed3(hi >> 24), g2 = g + signed3(hi >> 16), b2 = b + signed3(hi >> 8);
  // A second colour out of range marks the modes ETC2 added: T, H and planar.
  if (r2 < 0 || r2 > 31) {
    const one = from4((((hi >> 27) & 3) << 2) | ((hi >> 24) & 3), (hi >> 20) & 15, (hi >> 16) & 15);
    const two = from4((hi >> 12) & 15, (hi >> 8) & 15, (hi >> 4) & 15);
    const d = DISTANCES[(((hi >> 2) & 3) << 1) | (hi & 1)]!;
    const paints = [one, add(two, d), two, add(two, -d)];
    return (_x, _y, index) => paints[index]!;
  }
  if (g2 < 0 || g2 > 31) {
    const one = from4((hi >> 27) & 15, (((hi >> 24) & 7) << 1) | ((hi >> 20) & 1), (((hi >> 19) & 1) << 3) | ((hi >> 15) & 7));
    const two = from4((hi >> 11) & 15, (hi >> 7) & 15, (hi >> 3) & 15);
    const order = (c: Rgb) => (c[0] << 16) | (c[1] << 8) | c[2];
    const d = DISTANCES[(((hi >> 2) & 1) << 2) | ((hi & 1) << 1) | (order(one) >= order(two) ? 1 : 0)]!;
    const paints = [add(one, d), add(one, -d), add(two, d), add(two, -d)];
    return (_x, _y, index) => paints[index]!;
  }
  if (b2 < 0 || b2 > 31) {
    const o = from676((hi >> 25) & 63, (((hi >> 24) & 1) << 6) | ((hi >> 17) & 63), (((hi >> 16) & 1) << 5) | (((hi >> 11) & 3) << 3) | ((hi >> 7) & 7));
    const h = from676((((hi >> 2) & 31) << 1) | (hi & 1), (lo >> 25) & 127, (lo >> 19) & 63);
    const v = from676((lo >> 13) & 63, (lo >> 6) & 127, lo & 63);
    const at = (x: number, y: number, c: 0 | 1 | 2) => clamp((x * (h[c] - o[c]) + y * (v[c] - o[c]) + 4 * o[c] + 2) >> 2);
    return (x, y) => [at(x, y, 0), at(x, y, 1), at(x, y, 2)];
  }
  return halves(from5(r, g, b), from5(r2, g2, b2));
}

// One level: rows of 4 x 4 blocks, 8 bytes each, or 16 with the alpha block first.
export function decodeEtc(data: Uint8Array, width: number, height: number, alpha: boolean): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(width * height * 4).fill(255);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 0;
  for (let top = 0; top < height; top += 4) {
    for (let left = 0; left < width; left += 4) {
      const alphaAt = at;
      if (alpha) at += 8;
      const lo = view.getUint32(at + 4);
      const color = colorBlock(view.getUint32(at), lo);
      at += 8;
      // Both blocks number their pixels down the columns.
      for (let i = 0; i < 16; i++) {
        const x = i >> 2, y = i & 3;
        if (left + x >= width || top + y >= height) continue;
        const pixel = ((top + y) * width + left + x) * 4;
        out.set(color(x, y, (((lo >> (16 + i)) & 1) << 1) | ((lo >> i) & 1)), pixel);
        if (alpha) {
          const half = alphaAt + (i < 8 ? 2 : 5); // 24 bits hold the indices of eight pixels
          const bits = (data[half]! << 16) | (data[half + 1]! << 8) | data[half + 2]!;
          const table = data[alphaAt + 1]!;
          out[pixel + 3] = clamp(data[alphaAt]! + ALPHA_MODIFIERS[table & 15]![(bits >> (21 - (i & 7) * 3)) & 7]! * (table >> 4));
        }
      }
    }
  }
  return out;
}
