// UnityEngine.Mesh (2022.3 serialization) decoded from its serialized fields: vertex streams / channels, index
// buffer, sub-meshes, bind poses and blend shapes. Output is in the engine's mesh space (AssetStudio ModelConverter
// viewer space, which the runtime mirrors back): X negated for positions / normals / tangents and blend-shape deltas,
// triangle winding reversed, bind poses S*B*S with S = diag(-1, 1, 1), tangent w negated.

import type { BlendShapeVertices } from "./unityFile";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

type Channel = { stream: number; offset: number; format: number; dimension: number };

// VertexFormat (2019+): Float, Float16, UNorm8, SNorm8, UNorm16, SNorm16, UInt8, SInt8, UInt16, SInt16, UInt32, SInt32.
const FORMAT_SIZE = [4, 2, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4];

export const enum VertexChannel {
  Position = 0,
  Normal = 1,
  Tangent = 2,
  Color = 3,
  TexCoord0 = 4,
  TexCoord1 = 5,
  TexCoord2 = 6,
  BlendWeight = 12,
  BlendIndices = 13,
}

function halfToFloat(h: number) {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : (s ? -1 : 1) * Infinity;
  return (s ? -1 : 1) * 2 ** (e - 15) * (1 + f / 1024);
}

export type DecodedVertexData = {
  vertexCount: number;
  channel(index: number): { dimension: number; values: Float32Array | Uint32Array } | null;
};

// Vertex data layout: each stream's stride is the end of its last channel; streams are packed one after another,
// each starting at a 16-byte boundary.
export function decodeVertexData(
  vertexData: { m_VertexCount: number; m_Channels: Channel[]; m_DataSize: Uint8Array },
  external: Uint8Array | null
): DecodedVertexData {
  const vertexCount = vertexData.m_VertexCount;
  const channels = vertexData.m_Channels;
  const bytes = external ?? vertexData.m_DataSize;
  const strides: number[] = [];
  for (const c of channels) {
    const dim = c.dimension & 0xf;
    if (!dim) continue;
    check(FORMAT_SIZE[c.format] !== undefined, `vertex format ${c.format}`);
    strides[c.stream] = Math.max(strides[c.stream] ?? 0, c.offset + dim * FORMAT_SIZE[c.format]!);
  }
  const streamOffsets: number[] = [];
  let total = 0;
  for (let s = 0; s < strides.length; s++) {
    streamOffsets[s] = total;
    total += (strides[s] ?? 0) * vertexCount;
    total = Math.ceil(total / 16) * 16;
  }
  check(bytes.length >= total - 15, `vertex data ${bytes.length} bytes, layout needs ${total}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    vertexCount,
    channel(index) {
      const c = channels[index];
      const dim = c ? c.dimension & 0xf : 0;
      if (!c || !dim) return null;
      const size = FORMAT_SIZE[c.format]!;
      const stride = strides[c.stream]!;
      const base = streamOffsets[c.stream]! + c.offset;
      check(base + stride * (vertexCount - 1) + dim * size <= bytes.length, `channel ${index} exceeds vertex data`);
      const integer = c.format >= 6;
      const out = integer ? new Uint32Array(vertexCount * dim) : new Float32Array(vertexCount * dim);
      for (let v = 0; v < vertexCount; v++) {
        for (let k = 0; k < dim; k++) {
          const at = base + v * stride + k * size;
          let value: number;
          switch (c.format) {
            case 0: value = view.getFloat32(at, true); break;
            case 1: value = halfToFloat(view.getUint16(at, true)); break;
            case 2: value = view.getUint8(at) / 255; break;
            case 3: value = Math.max(view.getInt8(at) / 127, -1); break;
            case 4: value = view.getUint16(at, true) / 65535; break;
            case 5: value = Math.max(view.getInt16(at, true) / 32767, -1); break;
            case 6: value = view.getUint8(at); break;
            case 7: value = view.getInt8(at); break;
            case 8: value = view.getUint16(at, true); break;
            case 9: value = view.getInt16(at, true); break;
            case 10: value = view.getUint32(at, true); break;
            default: value = view.getInt32(at, true); break;
          }
          out[v * dim + k] = value;
        }
      }
      return { dimension: dim, values: out };
    },
  };
}

export type UnitySubMesh = {
  firstByte: number;
  indexCount: number;
  topology: number;
  baseVertex: number;
  firstVertex: number;
  vertexCount: number;
};

export type UnityBlendShapes = {
  vertices: BlendShapeVertices;
  shapes: { firstVertex: number; vertexCount: number; hasNormals: number; hasTangents: number }[];
  channels: { name: string; nameHash: number; frameIndex: number; frameCount: number }[];
  fullWeights: ArrayLike<number>;
};

export type UnityMeshObject = {
  m_Name: string;
  m_SubMeshes: UnitySubMesh[];
  m_Shapes: UnityBlendShapes;
  m_BindPose: Record<string, number>[];
  m_MeshCompression: number;
  m_IndexFormat: number;
  m_IndexBuffer: Uint8Array;
  m_VertexData: { m_VertexCount: number; m_Channels: Channel[]; m_DataSize: Uint8Array };
  m_VariableBoneCountWeights: { m_Data: ArrayLike<number> };
  m_StreamData: { offset: bigint; size: number; path: string };
};

export type MeshSubmeshOut = { start: number; count: number; indices: Uint32Array };

export type MeshMorphOut = {
  name: string;
  indices: Uint32Array;
  positionDeltas: Float32Array;
  normalDeltas: Float32Array | null;
  tangentDeltas: Float32Array | null;
};

export type DecodedMesh = {
  name: string;
  vertexCount: number;
  positions: Float32Array;
  normals: Float32Array | null;
  tangents: Float32Array | null;
  colors: Float32Array | null;
  uv: (Float32Array | null)[]; // uv0..uv2, two components each
  texCoords?: (Float32Array | null)[]; // Unity vertex channels, padded to vec4 for stage programs
  skinIndices: Uint16Array | null; // 4 per vertex, indices into the renderer's m_Bones
  skinWeights: Float32Array | null;
  submeshes: MeshSubmeshOut[];
  bindPoses: Float32Array; // 16 per bone, mesh space
  morphs: MeshMorphOut[];
};

// Matrix4x4f is serialized e00 e01 e02 e03 e10 ... (row, column). The engine reads the array column-major like Three.
function bindPoseToMeshSpace(m: Record<string, number>, out: Float32Array, at: number) {
  const e = (r: number, c: number) => m[`e${r}${c}`]!;
  // S * B * S with S = diag(-1, 1, 1, 1): negate row 0 and column 0 (e00 twice -> unchanged).
  const sign = (r: number, c: number) => ((r === 0) !== (c === 0) ? -1 : 1);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[at + c * 4 + r] = sign(r, c) * e(r, c);
}

export function decodeMesh(mesh: UnityMeshObject, streamBytes: (path: string, offset: number, size: number) => Uint8Array,
  preserveTexCoords = false): DecodedMesh {
  check(mesh.m_MeshCompression === 0, `${mesh.m_Name}: compressed meshes are not supported`);
  check(mesh.m_VariableBoneCountWeights.m_Data.length === 0, `${mesh.m_Name}: variable bone count weights`);
  const external = mesh.m_StreamData.path
    ? streamBytes(mesh.m_StreamData.path, Number(mesh.m_StreamData.offset), mesh.m_StreamData.size)
    : null;
  const data = decodeVertexData(mesh.m_VertexData, external);
  const n = data.vertexCount;
  const mirror3 = (src: { dimension: number; values: ArrayLike<number> } | null, keepW = false) => {
    if (!src) return null;
    const dim = src.dimension;
    const out = new Float32Array(n * (keepW ? 4 : 3));
    for (let v = 0; v < n; v++) {
      out[v * (keepW ? 4 : 3)] = -src.values[v * dim]!;
      out[v * (keepW ? 4 : 3) + 1] = src.values[v * dim + 1]!;
      out[v * (keepW ? 4 : 3) + 2] = src.values[v * dim + 2]!;
      if (keepW) out[v * 4 + 3] = -src.values[v * dim + 3]!;
    }
    return out;
  };
  const position = data.channel(VertexChannel.Position);
  check(position && position.dimension >= 3, `${mesh.m_Name}: no position channel`);
  const positions = mirror3(position)!;
  const normals = mirror3(data.channel(VertexChannel.Normal));
  const tangentChannel = data.channel(VertexChannel.Tangent);
  const tangents = tangentChannel && tangentChannel.dimension === 4 ? mirror3(tangentChannel, true) : null;
  const colorChannel = data.channel(VertexChannel.Color);
  let colors: Float32Array | null = null;
  if (colorChannel) {
    colors = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) {
      for (let k = 0; k < 4; k++) {
        colors[v * 4 + k] = k < colorChannel.dimension ? colorChannel.values[v * colorChannel.dimension + k]! : 1;
      }
    }
  }
  const uv = [VertexChannel.TexCoord0, VertexChannel.TexCoord1, VertexChannel.TexCoord2].map((index) => {
    const c = data.channel(index);
    if (!c) return null;
    const out = new Float32Array(n * 2);
    for (let v = 0; v < n; v++) {
      out[v * 2] = c.values[v * c.dimension]!;
      out[v * 2 + 1] = c.dimension > 1 ? c.values[v * c.dimension + 1]! : 0;
    }
    return out;
  });
  const texCoords = preserveTexCoords ? Array.from({ length: 8 }, (_, i) => {
    const c = data.channel(VertexChannel.TexCoord0 + i);
    if (!c) return null;
    const out = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) for (let k = 0; k < c.dimension; k++) out[v * 4 + k] = c.values[v * c.dimension + k]!;
    return out;
  }) : undefined;

  // Bone weights: up to four influences per vertex (BlendIndices / BlendWeight). Without a weight channel and a
  // single index the influence weight is 1.
  const boneIndices = data.channel(VertexChannel.BlendIndices);
  const boneWeights = data.channel(VertexChannel.BlendWeight);
  let skinIndices: Uint16Array | null = null;
  let skinWeights: Float32Array | null = null;
  if (boneIndices) {
    skinIndices = new Uint16Array(n * 4);
    skinWeights = new Float32Array(n * 4);
    const di = boneIndices.dimension;
    const dw = boneWeights?.dimension ?? 0;
    check(!boneWeights || dw === di || (di === 1 && !boneWeights), `${mesh.m_Name}: bone index / weight dimensions ${di} / ${dw}`);
    for (let v = 0; v < n; v++) {
      for (let k = 0; k < di; k++) {
        skinIndices[v * 4 + k] = boneIndices.values[v * di + k]!;
        skinWeights[v * 4 + k] = boneWeights ? boneWeights.values[v * dw + k]! : 1;
      }
    }
  }

  // Index buffer.
  const indexSize = mesh.m_IndexFormat === 0 ? 2 : 4;
  const ib = mesh.m_IndexBuffer;
  const ibView = new DataView(ib.buffer, ib.byteOffset, ib.byteLength);
  const submeshes: MeshSubmeshOut[] = [];
  let cursor = 0;
  for (const sub of mesh.m_SubMeshes) {
    check(sub.topology === 0, `${mesh.m_Name}: sub-mesh topology ${sub.topology} (only triangles)`);
    check(sub.indexCount % 3 === 0, `${mesh.m_Name}: index count ${sub.indexCount}`);
    const indices = new Uint32Array(sub.indexCount);
    const first = sub.firstByte;
    check(first + sub.indexCount * indexSize <= ib.length, `${mesh.m_Name}: sub-mesh exceeds index buffer`);
    const read = (i: number) =>
      (indexSize === 2 ? ibView.getUint16(first + i * 2, true) : ibView.getUint32(first + i * 4, true)) + sub.baseVertex;
    for (let i = 0; i < sub.indexCount; i += 3) {
      // Mirrored mesh: reverse each triangle (i2, i1, i0).
      indices[i] = read(i + 2);
      indices[i + 1] = read(i + 1);
      indices[i + 2] = read(i);
    }
    for (const index of indices) check(index < n, `${mesh.m_Name}: vertex index ${index} out of range`);
    submeshes.push({ start: cursor, count: indices.length, indices });
    cursor += indices.length;
  }

  const bindPoses = new Float32Array(mesh.m_BindPose.length * 16);
  mesh.m_BindPose.forEach((m, i) => bindPoseToMeshSpace(m, bindPoses, i * 16));

  // Blend shapes: one engine morph target per channel; multi-frame channels need Unity's frame interpolation.
  const shapes = mesh.m_Shapes;
  const morphs: MeshMorphOut[] = shapes.channels.map((channel) => {
    check(channel.frameCount === 1, `${mesh.m_Name}: blend shape ${channel.name} has ${channel.frameCount} frames`);
    check(shapes.fullWeights[channel.frameIndex] === 100, `${mesh.m_Name}: blend shape ${channel.name} full weight ${shapes.fullWeights[channel.frameIndex]}`);
    const shape = shapes.shapes[channel.frameIndex]!;
    const count = shape.vertexCount;
    const indices = new Uint32Array(count);
    const positionDeltas = new Float32Array(count * 3);
    const normalDeltas = shape.hasNormals ? new Float32Array(count * 3) : null;
    const tangentDeltas = shape.hasTangents ? new Float32Array(count * 3) : null;
    for (let i = 0; i < count; i++) {
      const at = (shape.firstVertex + i) * 10, { floats, words } = shapes.vertices, index = words[at + 9]!;
      check(index < n, `${mesh.m_Name}: blend shape vertex ${index}`);
      check(i === 0 || index > indices[i - 1]!, `${mesh.m_Name}: blend shape ${channel.name} vertices not ascending`);
      indices[i] = index;
      positionDeltas[i * 3] = -floats[at]!;
      positionDeltas[i * 3 + 1] = floats[at + 1]!;
      positionDeltas[i * 3 + 2] = floats[at + 2]!;
      if (normalDeltas) {
        normalDeltas[i * 3] = -floats[at + 3]!;
        normalDeltas[i * 3 + 1] = floats[at + 4]!;
        normalDeltas[i * 3 + 2] = floats[at + 5]!;
      }
      if (tangentDeltas) {
        tangentDeltas[i * 3] = -floats[at + 6]!;
        tangentDeltas[i * 3 + 1] = floats[at + 7]!;
        tangentDeltas[i * 3 + 2] = floats[at + 8]!;
      }
    }
    return { name: channel.name, indices, positionDeltas, normalDeltas, tangentDeltas };
  });

  return {
    name: mesh.m_Name,
    vertexCount: n,
    positions,
    normals,
    tangents,
    colors,
    uv, texCoords,
    skinIndices,
    skinWeights,
    submeshes,
    bindPoses,
    morphs,
  };
}
