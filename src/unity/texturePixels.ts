// The stored pixels of a Texture2D and their formats. Free of three.js and of the decoders: the page and the workers share it.

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

// UnityEngine.TextureFormat
export const ASTC_BLOCK: Record<number, number> = { 48: 4, 49: 5, 50: 6, 51: 8, 52: 10, 53: 12 };
export const RGB565 = 7;
// Uncompressed formats: the bytes of a pixel, and which of them are red, green, blue and alpha (-1: full).
export const PLAIN: Record<number, [stride: number, channels: number[]]> = {
  1: [1, [-1, -1, -1, 0]],  // Alpha8
  3: [3, [0, 1, 2, -1]],    // RGB24
  4: [4, [0, 1, 2, 3]],     // RGBA32
  5: [4, [1, 2, 3, 0]],     // ARGB32
  14: [4, [2, 1, 0, 3]],    // BGRA32
};
// ETC_RGB4, ETC2_RGB and ETC2_RGBA8 -> whether the block has alpha.
export const ETC_ALPHA: Record<number, boolean> = { 34: false, 45: false, 47: true };

// The stored pixels of one Texture2D, as the bundle has them: a view.
export type OriginalTexturePayload = { name: string; width: number; height: number; format: number; data: Uint8Array; mipCount?: number };

export type TextureLevel = { data: Uint8Array<ArrayBuffer>; width: number; height: number };

// The stored levels of a texture in square blocks, the largest first.
export function storedLevels(payload: OriginalTexturePayload, block: number, blockBytes: number): TextureLevel[] {
  let at = 0;
  return Array.from({ length: payload.mipCount ?? 1 }, (_, i) => {
    const width = Math.max(1, payload.width >> i), height = Math.max(1, payload.height >> i);
    const start = at;
    at += Math.ceil(width / block) * Math.ceil(height / block) * blockBytes;
    check(at <= payload.data.length, `${payload.name}: truncated mip ${i}`);
    return { data: payload.data.subarray(start, at) as Uint8Array<ArrayBuffer>, width, height };
  });
}

// The stored levels of an uncompressed texture as RGBA (WebGL has no RGB upload in Three).
export function plainLevels(payload: OriginalTexturePayload): TextureLevel[] {
  const [stride, channels] = PLAIN[payload.format]!;
  return storedLevels(payload, 1, stride).map(({ data, width, height }) => {
    const rgba = new Uint8Array(width * height * 4).fill(255);
    channels.forEach((from, to) => {
      if (from >= 0) for (let i = 0; i < width * height; i++) rgba[i * 4 + to] = data[i * stride + from]!;
    });
    return { data: rgba, width, height };
  });
}
