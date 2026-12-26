// Texture2D objects of original bundles as Three textures, referenced by "original:<cab>:<pathId>" uris from the
// part builder. Pixel data stays in Unity's order (first row = v 0, uploaded with flipY false) and in the stored
// format where WebGL2 has it: ASTC as compressed data when WEBGL_compressed_texture_astc is available (Unity on the
// device samples it in hardware), otherwise decoded by the bundled decoder to the specification's UNORM16 values C
// and converted like the specification's default (FP16) decode mode, which is what a GPU without
// EXT_texture_compression_astc_decode_mode returns when sampling: FP16 of C / 65536 with the mantissa truncated,
// 0xFFFF -> 1.0 (astcenc unorm16_to_sf16); uploaded as RGBA16F. RGB565 expanded to half floats, the uncompressed formats to
// RGBA. ETC is decoded here where the device has none (./etc.ts). Mip levels: all that are stored are uploaded, but of decoded ASTC and
// of RGB565 only the largest. The project is Gamma, so the sRGB flag of the texture is not applied (NoColorSpace).

import * as THREE from "three";
import astcWasmUrl from "./astc/original-astc.wasm?url";
import { decodeEtc } from "./etc";
import { heldBytes,RecentCache } from "./recentCache";
import { ClassId,type OriginalBundle } from "./unityBundle";
import { WorkerPool } from "./workerPool";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

type UnityTexture2D = {
  m_Name: string;
  m_Width: number;
  m_Height: number;
  m_TextureFormat: number;
  m_MipCount: number;
  "image data": Uint8Array;
  m_StreamData: { offset: bigint; size: number; path: string };
};

// UnityEngine.TextureFormat
const ASTC_BLOCK: Record<number, number> = { 48: 4, 49: 5, 50: 6, 51: 8, 52: 10, 53: 12 };
const THREE_ASTC: Record<number, THREE.CompressedPixelFormat> = {
  4: THREE.RGBA_ASTC_4x4_Format,
  5: THREE.RGBA_ASTC_5x5_Format,
  6: THREE.RGBA_ASTC_6x6_Format,
  8: THREE.RGBA_ASTC_8x8_Format,
  10: THREE.RGBA_ASTC_10x10_Format,
  12: THREE.RGBA_ASTC_12x12_Format,
};
const RGB565 = 7;
// Uncompressed formats: the bytes of a pixel, and which of them are red, green, blue and alpha (-1: full).
const PLAIN: Record<number, [stride: number, channels: number[]]> = {
  1: [1, [-1, -1, -1, 0]],  // Alpha8
  3: [3, [0, 1, 2, -1]],    // RGB24
  4: [4, [0, 1, 2, 3]],     // RGBA32
  5: [4, [1, 2, 3, 0]],     // ARGB32
  14: [4, [2, 1, 0, 3]],    // BGRA32
};
const ETC = new Map<number, [THREE.CompressedPixelFormat, number]>([
  [34, [THREE.RGB_ETC2_Format, 8]], // ETC1 blocks are a subset of ETC2 RGB.
  [45, [THREE.RGB_ETC2_Format, 8]],
  [47, [THREE.RGBA_ETC2_EAC_Format, 16]],
]);
// ETC_RGB4, ETC2_RGB and ETC2_RGBA8 -> whether the block has alpha.
const ETC_ALPHA: Record<number, boolean> = { 34: false, 45: false, 47: true };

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

// The stored pixels of one Texture2D, as the bundle has them: a view.
export type OriginalTexturePayload = { name: string; width: number; height: number; format: number; data: Uint8Array; mipCount?: number };

export function extractTexturePayload(bundle: OriginalBundle, pathId: bigint): OriginalTexturePayload {
  const object = bundle.object(pathId);
  check(object && object.classId === ClassId.Texture2D, `${bundle.name}: ${pathId} is not a Texture2D`);
  const t = object.readOnce<UnityTexture2D>();
  const data = t.m_StreamData.path
    ? bundle.stream(t.m_StreamData.path, Number(t.m_StreamData.offset), t.m_StreamData.size)
    : t["image data"];
  check(ASTC_BLOCK[t.m_TextureFormat] || t.m_TextureFormat in ETC_ALPHA || t.m_TextureFormat === RGB565
    || t.m_TextureFormat in PLAIN, `${t.m_Name}: texture format ${t.m_TextureFormat} is not supported`);
  return { name: t.m_Name, width: t.m_Width, height: t.m_Height, format: t.m_TextureFormat, data, mipCount: t.m_MipCount };
}

type TextureLevel = { data: Uint8Array<ArrayBuffer>; width: number; height: number };

// The stored levels of a texture in square blocks, the largest first.
function storedLevels(payload: OriginalTexturePayload, block: number, blockBytes: number): TextureLevel[] {
  let at = 0;
  return Array.from({ length: payload.mipCount ?? 1 }, (_, i) => {
    const width = Math.max(1, payload.width >> i), height = Math.max(1, payload.height >> i);
    const start = at;
    at += Math.ceil(width / block) * Math.ceil(height / block) * blockBytes;
    check(at <= payload.data.length, `${payload.name}: truncated mip ${i}`);
    return { data: payload.data.subarray(start, at) as Uint8Array<ArrayBuffer>, width, height };
  });
}

function etcLevels(payload: OriginalTexturePayload): TextureLevel[] {
  const alpha = ETC_ALPHA[payload.format]!;
  return storedLevels(payload, 4, alpha ? 16 : 8).map(({ data, width, height }) => ({ data: decodeEtc(data, width, height, alpha), width, height }));
}

export type OriginalTextureCapabilities = { nativeAstc: boolean; nativeEtc?: boolean };

// astcenc unorm16_to_sf16 (the ASTC FP16 decode of an LDR UNORM16 value).
export function astcUnorm16ToHalf(c: number) {
  if (c === 0xffff) return 0x3c00;
  if (c < 4) return c << 8;
  const lz = Math.clz32(c) - 16;
  const mantissa = ((c * 2 ** (lz + 1)) & 0xffff) >> 6;
  return mantissa | ((14 - lz) << 10);
}

// The stored levels of an uncompressed texture as RGBA (WebGL has no RGB upload in Three).
function plainLevels(payload: OriginalTexturePayload): TextureLevel[] {
  const [stride, channels] = PLAIN[payload.format]!;
  return storedLevels(payload, 1, stride).map(({ data, width, height }) => {
    const rgba = new Uint8Array(width * height * 4).fill(255);
    channels.forEach((from, to) => {
      if (from >= 0) for (let i = 0; i < width * height; i++) rgba[i * 4 + to] = data[i * stride + from]!;
    });
    return { data: rgba, width, height };
  });
}

let halves: Uint16Array | undefined;
const astcHalves = () => halves ??= Uint16Array.from({ length: 65536 }, (_, c) => astcUnorm16ToHalf(c));

type DecodedLevel = { data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>; width: number; height: number };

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
  const fives = Array.from({ length: 32 }, (_, i) => THREE.DataUtils.toHalfFloat(i / 31)), sixes = Array.from({ length: 64 }, (_, i) => THREE.DataUtils.toHalfFloat(i / 63));
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    half[i * 4] = fives[(w >> 11) & 31]!;
    half[i * 4 + 1] = sixes[(w >> 5) & 63]!;
    half[i * 4 + 2] = fives[w & 31]!;
    half[i * 4 + 3] = one;
  }
  return [{ data: half, width, height }];
}

const decoders = new WorkerPool<OriginalTexturePayload, DecodedLevel[]>(
  () => new Worker(new URL("./texture.worker.ts", import.meta.url), { type: "module" }), decodePixels, 8);

// The compressed textures made here, and copies of them with another sampler: they show the bytes of a payload.
const compressed = new Map<WeakRef<THREE.Texture>, WeakRef<OriginalTexturePayload> | null>();

export function noteTextureCopy(texture: THREE.Texture) {
  if ((texture as THREE.CompressedTexture).isCompressedTexture) compressed.set(new WeakRef(texture), null);
}

// Main thread: payload -> Three texture.
export async function createOriginalTexture(payload: OriginalTexturePayload, caps: OriginalTextureCapabilities): Promise<THREE.Texture> {
  const { width, height } = payload;
  const block = ASTC_BLOCK[payload.format];
  const etc = ETC.get(payload.format);
  let texture: THREE.Texture;
  if (etc && caps.nativeEtc || block && caps.nativeAstc) {
    const [format, stride] = etc ?? [THREE_ASTC[block]!, 16];
    const levels = storedLevels(payload, block || 4, stride);
    texture = new THREE.CompressedTexture(levels as unknown as ImageData[], width, height, format);
    if (levels.length > 1) texture.minFilter = THREE.LinearMipmapLinearFilter;
    compressed.set(new WeakRef(texture), new WeakRef(payload));
  } else {
    // Most desktop GPUs have neither ASTC nor ETC in WebGL.
    const plain = payload.format in PLAIN, levels = plain ? plainLevels(payload) : await decoders.run({ ...payload, data: payload.data.slice() });
    texture = new THREE.DataTexture(levels[0]!.data, width, height, THREE.RGBAFormat, plain || etc ? THREE.UnsignedByteType : THREE.HalfFloatType);
    if (levels.length > 1) {
      texture.mipmaps = levels as unknown as ImageData[];
      texture.minFilter = THREE.LinearMipmapLinearFilter;
    }
  }
  texture.name = payload.name;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// A payload's pixels (its largest level) as 8-bit RGBA in its stored row order (ASTC and ETC decoded, RGB565 expanded).
export async function decodeTexturePayloadRgba8(payload: OriginalTexturePayload): Promise<Uint8Array> {
  if (payload.format in PLAIN) return plainLevels(payload)[0]!.data;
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

const DECODED_TEXTURE_BYTES = 192 * 1024 * 1024;

// A texture made here rather than delivered with a part (a recoloured copy, borrowedHair.ts).
export type DefinedTexture = { bytes: number; create: () => Promise<THREE.Texture>; texture: Promise<THREE.Texture> | null };

// The textures behind the "original:" uris: the payloads handed over by the part worker and the textures defined here.
// It holds them weakly. A part package keeps what its materials name (PartRuntimePackage.textures), a texture lives as
// long as a model draws it, so both go with the parts the provider drops (originalPartProvider.ts).
export class OriginalTextureSource {
  private readonly payloads = new Map<string, WeakRef<OriginalTexturePayload>>();
  private readonly defined = new Map<string, WeakRef<DefinedTexture>>();
  private readonly textures = new Map<string, WeakRef<THREE.Texture>>();
  private readonly loading = new Map<string, Promise<THREE.Texture>>();
  // Without ASTC support a texture is decoded on the page, slowly and to several times its size: the recent ones are kept.
  private readonly decoded = new RecentCache<THREE.Texture>(DECODED_TEXTURE_BYTES, (texture) => heldBytes(texture.image));

  constructor(private readonly caps: OriginalTextureCapabilities) {}

  // -> the payloads to keep with the part: the ones other parts already registered under the same uris, else these.
  register(payloads: Record<string, OriginalTexturePayload>): Record<string, OriginalTexturePayload> {
    return Object.fromEntries(Object.entries(payloads).map(([uri, payload]) => {
      const known = this.payload(uri);
      if (!known) this.payloads.set(uri, new WeakRef(payload));
      return [uri, known ?? payload];
    }));
  }

  has(uri: string) {
    return this.payload(uri) !== null || Boolean(this.defined.get(uri)?.deref());
  }

  // A delivered payload some part still holds (null when there is none).
  payload(uri: string): OriginalTexturePayload | null {
    return this.payloads.get(uri)?.deref() ?? null;
  }

  // Defines a texture under its own uri, made when it is first loaded. -> the definition to keep with the part.
  define(uri: string, bytes: number, create: () => Promise<THREE.Texture>): DefinedTexture {
    const known = this.defined.get(uri)?.deref();
    if (known) return known;
    const definition: DefinedTexture = { bytes, create, texture: null };
    this.defined.set(uri, new WeakRef(definition));
    return definition;
  }

  loadAsync(uri: string): Promise<THREE.Texture> {
    const definition = this.defined.get(uri)?.deref();
    if (definition) {
      if (!definition.texture) {
        const made = definition.create();
        definition.texture = made;
        // A failed one is made again on the next load.
        made.catch(() => { definition.texture = null; });
      }
      return definition.texture;
    }
    return this.caps.nativeAstc ? this.delivered(uri) : this.decoded.get(uri, () => this.delivered(uri));
  }

  private delivered(uri: string): Promise<THREE.Texture> {
    const texture = this.textures.get(uri)?.deref();
    if (texture) return Promise.resolve(texture);
    let pending = this.loading.get(uri);
    if (!pending) {
      const payload = this.payload(uri);
      check(payload, `original texture ${uri} was not delivered with its part`);
      pending = createOriginalTexture(payload, this.caps);
      this.loading.set(uri, pending);
      pending.then((made) => this.textures.set(uri, new WeakRef(made)), () => {}).finally(() => this.loading.delete(uri));
    }
    return pending;
  }
}

// One registry per page: the part provider registers payloads, RuntimeTextureLoader resolves "original:" uris.
let sharedSource: OriginalTextureSource | null = null;

export function originalTextureSource(caps?: OriginalTextureCapabilities): OriginalTextureSource {
  sharedSource ??= new OriginalTextureSource(caps ?? { nativeAstc: false });
  return sharedSource;
}

export function originalTextureCapabilities(renderer: THREE.WebGLRenderer): OriginalTextureCapabilities {
  return {
    nativeAstc: renderer.extensions.has("WEBGL_compressed_texture_astc"),
    nativeEtc: renderer.extensions.has("WEBGL_compressed_texture_etc"),
  };
}
