// Decodes the texture formats that a GPU may not read: ASTC, ETC and RGB565 (originalTextures.ts says to what). Runs in
// texture.worker.ts. The page loads it only to recolour a texture, or where there are no workers.

import astcWasmUrl from "./astc/original-astc.wasm?url";
import { decodeEtc } from "./etc";
import { ASTC_BLOCK,ETC_ALPHA,storedLevels,type OriginalTexturePayload,type TextureLevel } from "./texturePixels";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

type AstcDecoder = { decode16(data: Uint8Array, width: number, height: number, block: number): Uint16Array<ArrayBuffer> };

let decoderPromise: Promise<AstcDecoder> | null = null;

export async function loadAstcDecoder(wasmBytes?: ArrayBuffer | Uint8Array): Promise<AstcDecoder> {
  if (!decoderPromise) {
    decoderPromise = (async () => {
      const bytes = wasmBytes ?? (await (await fetch(astcWasmUrl)).arrayBuffer());
      const { instance } = (await WebAssembly.instantiate(bytes as BufferSource, {})) as unknown as WebAssembly.WebAssemblyInstantiatedSource;
      const ex = instance.exports as { memory: WebAssembly.Memory; __heap_base: WebAssembly.Global; decode_rgba16: (i: number, w: number, h: number, b: number, o: number) => number };
      return {
        decode16(data, width, height, block) {
          const base = ex.__heap_base.value as number;
          const inPtr = Math.ceil(base / 16) * 16;
          const outPtr = Math.ceil((inPtr + data.length) / 16) * 16;
          const need = outPtr + width * height * 8;
          if (need > ex.memory.buffer.byteLength) ex.memory.grow(Math.ceil((need - ex.memory.buffer.byteLength) / 65536));
          new Uint8Array(ex.memory.buffer).set(data, inPtr);
          check(ex.decode_rgba16(inPtr, width, height, block, outPtr) === 1, "ASTC decode failed (invalid or HDR block)");
          return new Uint16Array(new Uint16Array(ex.memory.buffer, outPtr, width * height * 4));
        },
      };
    })();
  }
  return decoderPromise;
}

function etcLevels(payload: OriginalTexturePayload): TextureLevel[] {
  const alpha = ETC_ALPHA[payload.format]!;
  return storedLevels(payload, 4, alpha ? 16 : 8).map(({ data, width, height }) => ({ data: decodeEtc(data, width, height, alpha), width, height }));
}

// astcenc unorm16_to_sf16 (the ASTC FP16 decode of an LDR UNORM16 value).
export function astcUnorm16ToHalf(c: number) {
  if (c === 0xffff) return 0x3c00;
  if (c < 4) return c << 8;
  const lz = Math.clz32(c) - 16;
  const mantissa = ((c * 2 ** (lz + 1)) & 0xffff) >> 6;
  return mantissa | ((14 - lz) << 10);
}

// 0, or a value of 2^-14 to 1, as a half float: its single with the mantissa truncated, like THREE.DataUtils.toHalfFloat.
export function fractionToHalf(value: number) {
  const bits = new Uint32Array(Float32Array.of(value).buffer)[0]!;
  return bits && (bits >> 13) - (112 << 10);
}

let halves: Uint16Array | undefined;
const astcHalves = () => halves ??= Uint16Array.from({ length: 65536 }, (_, c) => astcUnorm16ToHalf(c));

export type DecodedLevel = { data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>; width: number; height: number };

// In a worker: the pixels of a texture the GPU cannot read, ASTC and RGB565 as half floats, ETC as bytes.
export async function decodePixels(payload: OriginalTexturePayload): Promise<DecodedLevel[]> {
  const { width, height, data } = payload, block = ASTC_BLOCK[payload.format];
  if (payload.format in ETC_ALPHA) return etcLevels(payload);
  if (block) {
    const half = (await loadAstcDecoder()).decode16(storedLevels(payload, block, 16)[0]!.data, width, height, block), table = astcHalves();
    for (let i = 0; i < half.length; i++) half[i] = table[half[i]!]!;
    return [{ data: half, width, height }];
  }
  check(data.length >= width * height * 2, `${payload.name}: RGB565 size mismatch`);
  // Three has no UNSIGNED_SHORT_5_6_5 upload: expand to half floats (v / 31, v / 63; error below 2^-12, finer
  // than an 8-bit expansion).
  const words = new Uint16Array(data.buffer, data.byteOffset, width * height), half = new Uint16Array(words.length * 4);
  const fives = Array.from({ length: 32 }, (_, i) => fractionToHalf(i / 31)), sixes = Array.from({ length: 64 }, (_, i) => fractionToHalf(i / 63));
  const one = fractionToHalf(1);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    half[i * 4] = fives[(w >> 11) & 31]!;
    half[i * 4 + 1] = sixes[(w >> 5) & 63]!;
    half[i * 4 + 2] = fives[w & 31]!;
    half[i * 4 + 3] = one;
  }
  return [{ data: half, width, height }];
}

// A payload's pixels (its largest level) as 8-bit RGBA in its stored row order (ASTC and ETC decoded, RGB565 expanded).
export async function decodeRgba8(payload: OriginalTexturePayload): Promise<Uint8Array> {
  const { width, height, data } = payload;
  const block = ASTC_BLOCK[payload.format];
  if (payload.format in ETC_ALPHA) return etcLevels(payload)[0]!.data;
  const out = new Uint8Array(width * height * 4);
  if (block) {
    const unorm16 = (await loadAstcDecoder()).decode16(storedLevels(payload, block, 16)[0]!.data, width, height, block);
    for (let i = 0; i < out.length; i++) out[i] = unorm16[i]! >> 8;
    return out;
  }
  const words = new Uint16Array(data.slice().buffer, 0, width * height);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    out[i * 4] = Math.round((((w >> 11) & 31) * 255) / 31);
    out[i * 4 + 1] = Math.round((((w >> 5) & 63) * 255) / 63);
    out[i * 4 + 2] = Math.round(((w & 31) * 255) / 31);
    out[i * 4 + 3] = 255;
  }
  return out;
}
