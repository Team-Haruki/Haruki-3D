// Texture2D objects of original bundles as Three textures, referenced by "original:<cab>:<pathId>" uris from the
// part builder. Pixel data stays in Unity's order (first row = v 0, uploaded with flipY false) and in the stored
// format where WebGL2 has it: ASTC as compressed data when WEBGL_compressed_texture_astc is available (Unity on the
// device samples it in hardware), otherwise decoded by the bundled decoder to the specification's UNORM16 values C
// and converted like the specification's default (FP16) decode mode, which is what a GPU without
// EXT_texture_compression_astc_decode_mode returns when sampling: FP16 of C / 65536 with the mantissa truncated,
// 0xFFFF -> 1.0 (astcenc unorm16_to_sf16); uploaded as RGBA16F. RGB565 expanded to half floats, the uncompressed formats to
// RGBA. ETC is decoded where the device has none. The decoders are in textureDecoding.ts, which runs in a worker. Mip
// levels: all that are stored are uploaded, but of decoded ASTC and of RGB565 only the largest. The project is Gamma, so
// the sRGB flag of the texture is not applied (NoColorSpace).

import * as THREE from "three";
import { heldBytes,RecentCache } from "./recentCache";
import type { DecodedLevel } from "./textureDecoding";
import { ASTC_BLOCK,PLAIN,plainLevels,storedLevels,type OriginalTexturePayload } from "./texturePixels";
import { WorkerPool } from "./workerPool";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const THREE_ASTC: Record<number, THREE.CompressedPixelFormat> = {
  4: THREE.RGBA_ASTC_4x4_Format,
  5: THREE.RGBA_ASTC_5x5_Format,
  6: THREE.RGBA_ASTC_6x6_Format,
  8: THREE.RGBA_ASTC_8x8_Format,
  10: THREE.RGBA_ASTC_10x10_Format,
  12: THREE.RGBA_ASTC_12x12_Format,
};
// Which of them WebGL 2 can have.
const ETC = new Map<number, [THREE.CompressedPixelFormat, number]>([
  [34, [THREE.RGB_ETC2_Format, 8]], // ETC1 blocks are a subset of ETC2 RGB.
  [45, [THREE.RGB_ETC2_Format, 8]],
  [47, [THREE.RGBA_ETC2_EAC_Format, 16]],
]);

export type OriginalTextureCapabilities = { nativeAstc: boolean; nativeEtc?: boolean };

const decoders = new WorkerPool<OriginalTexturePayload, DecodedLevel[]>(
  () => new Worker(new URL("./texture.worker.ts", import.meta.url), { type: "module" }),
  async payload => (await import("./textureDecoding")).decodePixels(payload), 8);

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
  return await (await import("./textureDecoding")).decodeRgba8(payload);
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
