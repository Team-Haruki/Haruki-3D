// Official 7.0.0 GLES3 programs (HLSLcc GLSL ES 3.00) run unchanged on WebGL2. Two of HLSLcc's own switches are turned
// off: uniform buffers (members become plain uniforms Three can set by name) and explicit uniform locations /
// bindings (GLSL ES 3.10 qualifiers WebGL2 rejects). The program body is not touched.
//
// Vertex stage: Unity feeds the official program skinned / blend-shaped vertices from a separate skinning pre-pass. Here
// that pre-pass is a prelude: the official `in` attributes become globals of the same type and precision, the official
// main() is renamed, and a new main() runs Three's own skinning and morph chunks, moves the result into the renderer's
// Unity object space (harukiUnityObjectFromMesh, which includes the engine's X mirror) and calls the official main.

import * as THREE from "three";
import { makeVertex,type Records } from "./records";

const UNIFORM_BUFFERS = "#define HLSLCC_ENABLE_UNIFORM_BUFFERS 1";
const UNIFORM_LOCATION = "#define UNITY_SUPPORTS_UNIFORM_LOCATION 1";

// Three writes the `#version 300 es` line itself (glslVersion GLSL3) ahead of its SHADER_NAME defines, so the program's
// own first line is dropped; it must be exactly that directive.
export function prepareUnityGlesStage(source: string): string {
  const version = /^#version 300 es\n/;
  if (!version.test(source)) {
    throw new Error("official program does not start with #version 300 es");
  }
  return source
    .replace(version, "")
    .split(UNIFORM_BUFFERS)
    .join("#define HLSLCC_ENABLE_UNIFORM_BUFFERS 0")
    .split(UNIFORM_LOCATION)
    .join("#define UNITY_SUPPORTS_UNIFORM_LOCATION 0");
}

export type UnityVertexStageOptions = {
  skinning: boolean;
  texCoords?: readonly number[];
  // The program makes the vertices itself (records.ts).
  records?: Records;
  morphTargets: {
    count: number;
    stride: number;
    normals: boolean;
    // Blend-shape tangent deltas (Unity applies them before skinning); read from harukiMorphTangentTexture.
    tangents?: boolean;
  } | null;
};

export type UnityVertexInput = {
  name: string;
  precision: string;
  type: string;
};

const ATTRIBUTE_LINE = /^in\s+(lowp|mediump|highp)\s+(float|vec2|vec3|vec4|uvec4|ivec4)\s+(in_\w+)\s*;\s*$/gm;

export function readUnityVertexInputs(source: string): UnityVertexInput[] {
  return [...source.matchAll(ATTRIBUTE_LINE)].map((m) => ({ precision: m[1], type: m[2], name: m[3] }));
}

// Static meshes with two UV sets supply UV1 to a missing TEXCOORD2 (the reflection mask).
// With only one UV set, Unity reuses UV0.
function unityTexCoord(channel: number, available: readonly number[]): number {
  if (available.includes(channel)) return channel;
  if (channel === 2 && available.includes(1)) return 1;
  return available.includes(0) ? 0 : -1;
}

// Unity's vertex channel for each HLSLcc input, read from the matching Three attribute.
function unityInputValue(input: UnityVertexInput, texCoords?: readonly number[]): string {
  const channel = /^in_TEXCOORD(\d)$/.exec(input.name);
  if (channel && texCoords) {
    const index = unityTexCoord(Number(channel[1]), texCoords);
    if (index < 0) return `${input.type}(0.0)`;
    const swizzle = input.type === "vec4" ? "" : input.type === "vec3" ? ".xyz" : input.type === "vec2" ? ".xy" : ".x";
    return `harukiUv${index}${swizzle}`;
  }
  switch (input.name) {
    case "in_POSITION0":
      // Mobile/Particles/* declare a vec3 position input.
      return input.type === "vec3" ? "(harukiUnityObjectFromMesh * vec4(transformed, 1.0)).xyz" : "harukiUnityObjectFromMesh * vec4(transformed, 1.0)";
    case "in_NORMAL0":
      return "mat3(harukiUnityObjectFromMesh) * objectNormal";
    case "in_TANGENT0":
      return "vec4(mat3(harukiUnityObjectFromMesh) * objectTangent, tangent.w * harukiUnityTangentSign)";
    case "in_COLOR0":
      return "harukiVertexColor()";
    case "in_TEXCOORD0":
      return input.type === "vec2" ? "uv" : "vec4(uv, 0.0, 0.0)";
    case "in_TEXCOORD1":
      return input.type === "vec2" ? "uv1" : "vec4(uv1, 0.0, 0.0)";
    case "in_TEXCOORD2":
      return input.type === "vec2" ? "uv2" : "vec4(uv2, 0.0, 0.0)";
    default:
      throw new Error(`unmapped official vertex input ${input.name}`);
  }
}

// Three's skinning_pars_vertex over the texture of all bones (src/engine/gl/boneAtlas.js, 1024 texels wide).
const BONES = `uniform mat4 bindMatrix;
uniform mat4 bindMatrixInverse;
uniform highp sampler2D boneTexture;
uniform highp float harukiFirstBone;
mat4 getBoneMatrix(const in float i) {
  highp int j = (int(harukiFirstBone) + int(i)) * 4;
  highp ivec2 at = ivec2(j & 1023, j >> 10);
  return mat4(texelFetch(boneTexture, at, 0), texelFetch(boneTexture, at + ivec2(1, 0), 0),
    texelFetch(boneTexture, at + ivec2(2, 0), 0), texelFetch(boneTexture, at + ivec2(3, 0), 0));
}`;

export function buildUnityVertexStage(source: string, options: UnityVertexStageOptions): string {
  const prepared = prepareUnityGlesStage(source);
  const inputs = readUnityVertexInputs(prepared);
  if (!inputs.some((input) => input.name === "in_POSITION0")) {
    throw new Error("official vertex stage without in_POSITION0");
  }
  const mains = prepared.match(/^void main\(\)$/gm) ?? [];
  if (mains.length !== 1) {
    throw new Error(`official vertex stage has ${mains.length} main()`);
  }
  const body = prepared
    .replace(ATTRIBUTE_LINE, (_line, precision: string, type: string, name: string) => `${precision} ${type} ${name};`)
    .replace(/^void main\(\)$/m, "void harukiOfficialMain()");
  const uses = (name: string) => inputs.some((input) => input.name === name);
  const morph = options.morphTargets, given = options.records ? "" : "in ";
  // A ribbon sets them all.
  const ribbon = options.records === "ribbon", normals = ribbon || uses("in_NORMAL0") || uses("in_TANGENT0");
  const texCoords = (options.texCoords ?? []).filter(i => inputs.some(input => {
    const channel = /^in_TEXCOORD(\d)$/.exec(input.name);
    return channel && unityTexCoord(Number(channel[1]), options.texCoords!) === i;
  }) || ribbon && i === 0);
  const defines = [
    options.skinning ? "#define USE_SKINNING" : "",
    morph ? "#define USE_MORPHTARGETS" : "",
    morph && morph.normals ? "#define USE_MORPHNORMALS" : "",
    uses("in_TANGENT0") ? "#define USE_TANGENT" : "",
    morph ? `#define MORPHTARGETS_COUNT ${morph.count}` : "",
    morph ? `#define MORPHTARGETS_TEXTURE_STRIDE ${morph.stride}` : "",
  ].filter(Boolean);
  const chunk = THREE.ShaderChunk;
  const prelude = [
    "",
    "// ---- Haruki skinning pre-pass (Three chunks) ----",
    ...defines,
    morph ? "precision highp sampler2DArray;" : "",
    morph?.tangents && uses("in_TANGENT0") ? "uniform highp sampler2DArray harukiMorphTangentTexture;\nivec2 harukiMorphTangentTextureSize;" : "",
    "uniform highp mat4 harukiUnityObjectFromMesh;",
    "uniform highp float harukiUnityTangentSign;",
    "uniform highp float harukiHasVertexColor;",
    `${given}highp vec3 position;`,
    ...texCoords.map(i => `${given}highp vec4 harukiUv${i};`),
    normals ? `${given}highp vec3 normal;` : "",
    uses("in_TANGENT0") ? "in highp vec4 tangent;" : "",
    !options.texCoords && uses("in_TEXCOORD0") ? "in highp vec2 uv;" : "",
    !options.texCoords && uses("in_TEXCOORD1") ? "in highp vec2 uv1;" : "",
    !options.texCoords && uses("in_TEXCOORD2") ? "in highp vec2 uv2;" : "",
    options.records || uses("in_COLOR0") ? `${given}highp vec4 color;` : "",
    options.records ? makeVertex(options.records, texCoords.map(channel => ({ channel, place: options.texCoords!.indexOf(channel) })), normals) : "",
    options.skinning ? "in highp vec4 skinIndex;\nin highp vec4 skinWeight;" : "",
    // The size comes from the texture itself, the weights are vectors that packUniforms can take.
    morph ? chunk.morphtarget_pars_vertex.replace("uniform ivec2 morphTargetsTextureSize;", "ivec2 morphTargetsTextureSize;")
      .replace(/uniform float morphTargetInfluences\[ MORPHTARGETS_COUNT \];/,
        `uniform highp vec4 harukiMorphInfluences[${Math.ceil(morph.count / 4)}];`) : "",
    options.skinning ? BONES : "",
    uses("in_COLOR0")
      // Unity's default for a missing color channel is opaque white.
      ? options.records ? "highp vec4 harukiVertexColor() { return color; }"
        : "highp vec4 harukiVertexColor() { return harukiHasVertexColor > 0.5 ? color : vec4(1.0); }"
      : "",
    "void main()",
    "{",
    options.records ? "  harukiMakeVertex();" : "",
    morph ? "  morphTargetsTextureSize = textureSize(morphTargetsTexture, 0).xy;" : "",
    morph?.tangents && uses("in_TANGENT0") ? "  harukiMorphTangentTextureSize = textureSize(harukiMorphTangentTexture, 0).xy;" : "",
    "  vec3 transformed = vec3(position);",
    "  vec3 objectNormal = vec3(0.0, 1.0, 0.0);",
    uses("in_NORMAL0") || uses("in_TANGENT0") ? "  objectNormal = vec3(normal);" : "",
    uses("in_TANGENT0") ? "  vec3 objectTangent = vec3(tangent.xyz);" : "",
    morph ? chunk.morphnormal_vertex : "",
    morph?.tangents && uses("in_TANGENT0")
      ? [
          "  for (int i = 0; i < MORPHTARGETS_COUNT; i++) {",
          "    if (morphTargetInfluences[i] != 0.0) {",
          "      int y = gl_VertexID / harukiMorphTangentTextureSize.x;",
          "      int x = gl_VertexID - y * harukiMorphTangentTextureSize.x;",
          "      objectTangent += texelFetch(harukiMorphTangentTexture, ivec3(x, y, i), 0).xyz * morphTargetInfluences[i];",
          "    }",
          "  }",
        ].join("\n")
      : "",
    morph ? chunk.morphtarget_vertex : "",
    options.skinning ? chunk.skinbase_vertex : "",
    options.skinning ? chunk.skinnormal_vertex : "",
    options.skinning ? chunk.skinning_vertex : "",
    ...inputs.map((input) => `  ${input.name} = ${unityInputValue(input, options.texCoords)};`),
    "  harukiOfficialMain();",
    "}",
    "",
  ].filter((line) => line !== "");
  const weight = "harukiMorphInfluences[i >> 2][i & 3]";
  return `${body}\n${prelude.join("\n").replace(/morphTargetInfluences\[\s*i\s*\]/g, weight)}\n`;
}

export function buildUnityFragmentStage(source: string): string {
  return prepareUnityGlesStage(source);
}
