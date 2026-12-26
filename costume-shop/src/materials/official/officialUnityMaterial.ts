// One Three RawShaderMaterial per (official pass, keyword variant, mesh), running the official 7.0.0 GLES3 program.
//
// Unity semantics reproduced here:
// - variant: the program whose keyword set equals the enabled keywords (material + global) inside the pass keyword
//   space, with the Android tie-break for Uber-Transparent below;
// - render state: the pass m_State values, property-bound ones read from the material (shader default otherwise);
// - uniforms: material properties by name (shader property defaults when the material lacks one), Unity built-ins per
//   camera and per renderer, everything else from the global shader property store (Shader.SetGlobal*).
// The project is Gamma color space (ProjectSettings m_ActiveColorSpace 0): colors and textures reach the shader as
// stored, so textures must be NoColorSpace and nothing converts the output.

import { mirroredPosition,plainPosition } from "./plainPosition";
import * as THREE from "three";
import { buildUnityFragmentStage,buildUnityVertexStage,type UnityVertexStageOptions } from "./unityGlesProgram";

export type OfficialStateValue = { value: number; property: string | null };
export type OfficialBlendState = Record<
  "srcBlend" | "destBlend" | "srcBlendAlpha" | "destBlendAlpha" | "blendOp" | "blendOpAlpha" | "colMask",
  OfficialStateValue
>;
export type OfficialStencilState = Record<"pass" | "fail" | "zFail" | "comp", OfficialStateValue>;
export type OfficialPassState = Record<
  | "zClip" | "zTest" | "zWrite" | "culling" | "conservative" | "offsetFactor" | "offsetUnits" | "alphaToMask"
  | "stencilRef" | "stencilReadMask" | "stencilWriteMask",
  OfficialStateValue
> & {
  blend: OfficialBlendState[];
  separateBlend: boolean;
  stencilOp: OfficialStencilState;
  stencilOpFront: OfficialStencilState;
  stencilOpBack: OfficialStencilState;
};
export type OfficialVariant = { keywords: string[]; program: string; shaderRequirements: number };
export type OfficialPass = {
  owner: string;
  name: string;
  tags: Record<string, string>;
  state: OfficialPassState;
  keywordSpace: string[];
  variants: OfficialVariant[];
  grabs?: { texture: string; once: boolean }[];
};
export type OfficialProperty = {
  name: string;
  type: number;
  default: number | number[] | { name: string; dimension: number };
  flags: number;
};
export type OfficialSubShader = {
  lod: number;
  tags: Record<string, string>;
  passes: OfficialPass[];
};
export type OfficialShaderTable = {
  shader: string;
  properties: OfficialProperty[];
  subShaders: OfficialSubShader[];
  programs: Record<string, { vertex: string; fragment: string }>;
};

// Unity runs the first SubShader whose LOD is within the shader's maximumLOD (Shader.globalMaximumLOD here; the
// CostumeShop studio's SekaiGlobalSettings sets it to its quality, 300; MV sets 500). Unity also skips a SubShader
// with a pass the device API has no program for: the official Toon-v3 and Toon-CollaboE Outline passes ship Vulkan
// programs only, so a GLES3 device falls back to their LOD 100 SubShader. Here every SubShader is selectable because
// those Outline passes take the decompiled Vulkan programs (tools/shaders/gen-official-character-shaders.py).
export function selectOfficialSubShader(table: OfficialShaderTable, maximumLOD: number): OfficialSubShader {
  const sub = table.subShaders.find((entry) => entry.lod <= maximumLOD);
  if (!sub) {
    throw new Error(`${table.shader}: no SubShader within LOD ${maximumLOD}`);
  }
  return sub;
}

export function findOfficialPass(sub: OfficialSubShader, name: string): OfficialPass {
  const matches = sub.passes.filter((pass) => pass.name.toUpperCase() === name.toUpperCase());
  if (matches.length !== 1) {
    throw new Error(`SubShader LOD ${sub.lod}: ${matches.length} passes named ${name}`);
  }
  return matches[0];
}

export function selectOfficialVariant(pass: OfficialPass, enabledKeywords: Iterable<string>): OfficialVariant {
  const space = new Set(pass.keywordSpace);
  const wanted = [...new Set(enabledKeywords)].filter((keyword) => space.has(keyword)).sort();
  const key = wanted.join(" ");
  const variant = pass.variants.find((entry) => entry.keywords.join(" ") === key);
  // Android scores both singletons equally. BRIGHTNESS precedes COLORMAP in the shipped GLES3 pass.
  if (!variant && pass.owner === "Sekai/Live/Particle/Uber-Transparent" && key === "BRIGHTNESS COLORMAP") {
    const first = pass.variants.find((entry) => entry.keywords.join(" ") === "BRIGHTNESS");
    if (first) return first;
  }
  if (!variant) {
    throw new Error(`${pass.owner}/${pass.name}: no official variant for [${key}]`);
  }
  return variant;
}

export type UnityUniformDeclaration = {
  name: string;
  type: string;
  arraySize: number | null;
};

const UNIFORM_DECLARATION =
  /^\s*(?:UNITY_LOCATION\(\d+\)\s+)?(?:uniform|UNITY_UNIFORM)\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)(?:\[(\d+)\])?\s*;/gm;

export function readUnityUniforms(...stages: string[]): UnityUniformDeclaration[] {
  const byName = new Map<string, UnityUniformDeclaration>();
  for (const stage of stages) {
    for (const match of stage.matchAll(UNIFORM_DECLARATION)) {
      const name = match[2];
      if (name.startsWith("Xhlslcc_Unused") || name.startsWith("harukiUnity") || name === "harukiHasVertexColor") {
        continue;
      }
      // Fed by three.js, or once when the material is built: no property of the game's material.
      if (/^(bindMatrix|bindMatrixInverse|boneTexture|morphTarget\w*|harukiMorphTangentTexture)$/.test(name)) {
        continue;
      }
      const declaration = { type: match[1], name, arraySize: match[3] ? Number(match[3]) : null };
      const existing = byName.get(name);
      if (existing && (existing.type !== declaration.type || existing.arraySize !== declaration.arraySize)) {
        throw new Error(`uniform ${name} declared differently in the two stages`);
      }
      byName.set(name, declaration);
    }
  }
  return [...byName.values()];
}

const COMPONENTS: Record<string, number> = { float: 1, int: 1, vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4 };

function zeroUniformValue(declaration: UnityUniformDeclaration): unknown {
  if (declaration.type.startsWith("sampler")) {
    return null;
  }
  const components = COMPONENTS[declaration.type];
  if (components === undefined) {
    throw new Error(`unsupported official uniform type ${declaration.type} ${declaration.name}`);
  }
  if (declaration.arraySize !== null) {
    return declaration.type.startsWith("i")
      ? new Int32Array(declaration.arraySize * components)
      : new Float32Array(declaration.arraySize * components);
  }
  switch (declaration.type) {
    case "float":
    case "int":
      return 0;
    case "vec2":
      return new THREE.Vector2();
    case "vec3":
      return new THREE.Vector3();
    case "vec4":
      return new THREE.Vector4();
    default:
      return new Int32Array(components);
  }
}

// UnityEngine.Rendering.BlendMode -> Three blend factors.
const BLEND_FACTOR: (THREE.BlendingDstFactor | THREE.BlendingSrcFactor)[] = [
  THREE.ZeroFactor,
  THREE.OneFactor,
  THREE.DstColorFactor,
  THREE.SrcColorFactor,
  THREE.OneMinusDstColorFactor,
  THREE.SrcAlphaFactor,
  THREE.OneMinusSrcColorFactor,
  THREE.DstAlphaFactor,
  THREE.OneMinusDstAlphaFactor,
  THREE.SrcAlphaSaturateFactor,
  THREE.OneMinusSrcAlphaFactor,
];
// UnityEngine.Rendering.BlendOp (the ones WebGL2 has).
const BLEND_EQUATION: THREE.BlendingEquation[] = [
  THREE.AddEquation,
  THREE.SubtractEquation,
  THREE.ReverseSubtractEquation,
  THREE.MinEquation,
  THREE.MaxEquation,
];
// UnityEngine.Rendering.CompareFunction: 0 Disabled, 1 Never ... 8 Always.
const DEPTH_FUNC: THREE.DepthModes[] = [
  THREE.AlwaysDepth,
  THREE.NeverDepth,
  THREE.LessDepth,
  THREE.EqualDepth,
  THREE.LessEqualDepth,
  THREE.GreaterDepth,
  THREE.NotEqualDepth,
  THREE.GreaterEqualDepth,
  THREE.AlwaysDepth,
];
const STENCIL_FUNC: THREE.StencilFunc[] = [
  THREE.AlwaysStencilFunc,
  THREE.NeverStencilFunc,
  THREE.LessStencilFunc,
  THREE.EqualStencilFunc,
  THREE.LessEqualStencilFunc,
  THREE.GreaterStencilFunc,
  THREE.NotEqualStencilFunc,
  THREE.GreaterEqualStencilFunc,
  THREE.AlwaysStencilFunc,
];
// UnityEngine.Rendering.StencilOp.
const STENCIL_OP: THREE.StencilOp[] = [
  THREE.KeepStencilOp,
  THREE.ZeroStencilOp,
  THREE.ReplaceStencilOp,
  THREE.IncrementStencilOp,
  THREE.DecrementStencilOp,
  THREE.InvertStencilOp,
  THREE.IncrementWrapStencilOp,
  THREE.DecrementWrapStencilOp,
];

export type OfficialMaterialPropertySource = {
  float(name: string): number | null;
  color(name: string): [number, number, number, number] | null;
};

function stateValue(
  value: OfficialStateValue,
  table: OfficialShaderTable,
  properties: OfficialMaterialPropertySource
): number {
  if (!value.property) {
    return value.value;
  }
  const fromMaterial = properties.float(value.property);
  if (fromMaterial !== null) {
    return fromMaterial;
  }
  const declared = table.properties.find((entry) => entry.name === value.property);
  if (declared && typeof declared.default === "number") {
    return declared.default;
  }
  // MV world-space Dust trails use the same GUI depth convention as mv/text.ts (LEqual).
  if (table.shader === "Sekai/RankLive/UI/AlphaClip" && value.property === "unity_GUIZTestMode") return 4;
  // The mobile TMP pass serializes the culling value without a Properties entry.
  if (table.shader === "TextMeshPro/Mobile/Distance Field" && value.property === "_CullMode") return value.value;
  throw new Error(`${table.shader}: state property ${value.property} has no value`);
}

function lookup<T>(values: readonly T[], index: number, what: string): T {
  const value = values[Math.trunc(index)];
  if (value === undefined) {
    throw new Error(`unsupported ${what} ${index}`);
  }
  return value;
}

export function applyOfficialPassState(
  material: THREE.Material,
  table: OfficialShaderTable,
  pass: OfficialPass,
  properties: OfficialMaterialPropertySource
) {
  const state = pass.state;
  const read = (value: OfficialStateValue) => stateValue(value, table, properties);
  // Culling: Unity's face orientation is preserved by the engine's mirror (screen positions are the engine's), so
  // Unity Back culls what Three calls back faces.
  const cull = read(state.culling);
  material.side = cull === 0 ? THREE.DoubleSide : cull === 1 ? THREE.BackSide : THREE.FrontSide;
  const zTest = read(state.zTest);
  material.depthTest = zTest !== 0;
  material.depthFunc = lookup(DEPTH_FUNC, zTest, "ZTest");
  material.depthWrite = read(state.zWrite) !== 0;
  const offsetFactor = read(state.offsetFactor);
  const offsetUnits = read(state.offsetUnits);
  material.polygonOffset = offsetFactor !== 0 || offsetUnits !== 0;
  material.polygonOffsetFactor = offsetFactor;
  material.polygonOffsetUnits = offsetUnits;
  material.alphaToCoverage = read(state.alphaToMask) !== 0;
  const blend = state.blend[0];
  const src = read(blend.srcBlend);
  const dst = read(blend.destBlend);
  const srcAlpha = read(blend.srcBlendAlpha);
  const dstAlpha = read(blend.destBlendAlpha);
  const op = read(blend.blendOp);
  const opAlpha = read(blend.blendOpAlpha);
  if (src === 1 && dst === 0 && srcAlpha === 1 && dstAlpha === 0 && op === 0 && opAlpha === 0) {
    material.blending = THREE.NoBlending;
  } else {
    material.blending = THREE.CustomBlending;
    material.blendSrc = lookup(BLEND_FACTOR, src, "blend factor") as THREE.BlendingSrcFactor;
    material.blendDst = lookup(BLEND_FACTOR, dst, "blend factor") as THREE.BlendingDstFactor;
    material.blendSrcAlpha = lookup(BLEND_FACTOR, srcAlpha, "blend factor") as THREE.BlendingSrcFactor;
    material.blendDstAlpha = lookup(BLEND_FACTOR, dstAlpha, "blend factor") as THREE.BlendingDstFactor;
    material.blendEquation = lookup(BLEND_EQUATION, op, "BlendOp");
    material.blendEquationAlpha = lookup(BLEND_EQUATION, opAlpha, "BlendOp");
  }
  material.premultipliedAlpha = false;
  const mask = read(blend.colMask);
  material.colorWrite = mask !== 0;
  if (mask === 14) {
    // ColorMask RGB: Three has no per-channel mask; blending alpha as 0 * src + 1 * dst keeps it exactly.
    if (material.blending === THREE.NoBlending) {
      material.blending = THREE.CustomBlending;
      material.blendSrc = THREE.OneFactor;
      material.blendDst = THREE.ZeroFactor;
      material.blendEquation = THREE.AddEquation;
    }
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    material.blendEquationAlpha = THREE.AddEquation;
  } else if (mask !== 0 && mask !== 15) {
    throw new Error(`${pass.owner}/${pass.name}: partial ColorMask ${mask} needs a per-channel mask`);
  }
  const comp = read(state.stencilOp.comp);
  // Unity clamps property-driven stencil values to the 8-bit range. CharacterStencilDataFactory gives formation 8 and
  // above the bit 1 << id (256, 512, ...): Unity draws those as 255, WebGL would mask them to 0 (a test that always passes).
  const byte = (value: number) => Math.min(255, Math.max(0, value));
  const ref = byte(read(state.stencilRef));
  const readMask = byte(read(state.stencilReadMask));
  const writeMask = byte(read(state.stencilWriteMask));
  const sPass = read(state.stencilOp.pass);
  const sFail = read(state.stencilOp.fail);
  const sZFail = read(state.stencilOp.zFail);
  const stencilUsed = !(comp === 8 && sPass === 0 && sFail === 0 && sZFail === 0) && comp !== 0;
  material.stencilWrite = stencilUsed;
  material.stencilFunc = lookup(STENCIL_FUNC, comp, "stencil Comp");
  material.stencilRef = ref;
  material.stencilFuncMask = readMask;
  material.stencilWriteMask = writeMask;
  material.stencilZPass = lookup(STENCIL_OP, sPass, "stencil Pass");
  material.stencilFail = lookup(STENCIL_OP, sFail, "stencil Fail");
  material.stencilZFail = lookup(STENCIL_OP, sZFail, "stencil ZFail");
}

export type OfficialPassMaterial = {
  material: THREE.RawShaderMaterial;
  pass: OfficialPass;
  variant: OfficialVariant;
  uniforms: UnityUniformDeclaration[];
  // Its vertices stay where the matrices put them (plainPosition.ts).
  plain: boolean;
  // The matrices, and the ground as a mirror.
  mirrored: boolean;
};

// The two stages of a program for each kind of vertices it draws.
const stageTexts = new WeakMap<object, Map<string, Pick<OfficialPassMaterial, "uniforms" | "plain" | "mirrored"> & { vertexShader: string; fragmentShader: string }>>();

export function createOfficialPassMaterial(
  table: OfficialShaderTable,
  pass: OfficialPass,
  enabledKeywords: Iterable<string>,
  vertexOptions: UnityVertexStageOptions,
  properties: OfficialMaterialPropertySource
): OfficialPassMaterial {
  const variant = selectOfficialVariant(pass, enabledKeywords);
  const program = table.programs[variant.program];
  if (!program) {
    throw new Error(`${pass.owner}/${pass.name}: program ${variant.program} missing from the table`);
  }
  let forms = stageTexts.get(program);
  if (!forms) stageTexts.set(program, forms = new Map());
  const form = JSON.stringify(vertexOptions);
  let texts = forms.get(form);
  if (!texts) {
    const vertexShader = buildUnityVertexStage(program.vertex, vertexOptions), fragmentShader = buildUnityFragmentStage(program.fragment);
    forms.set(form, texts = { vertexShader, fragmentShader, uniforms: readUnityUniforms(vertexShader, fragmentShader), plain: plainPosition(vertexShader),
      mirrored: mirroredPosition(vertexShader) });
  }
  const { vertexShader, fragmentShader, uniforms, plain, mirrored } = texts;
  const uniformValues: Record<string, THREE.IUniform> = {
    harukiUnityObjectFromMesh: { value: new THREE.Matrix4() },
    // Engine meshes store tangent w negated (ModelConverter viewer space); Unity's w is restored here.
    harukiUnityTangentSign: { value: -1 },
    harukiHasVertexColor: { value: 0 },
  };
  for (const declaration of uniforms) {
    uniformValues[declaration.name] = { value: zeroUniformValue(declaration) };
  }
  const material = new THREE.RawShaderMaterial({
    name: `${pass.owner}/${pass.name}`,
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: uniformValues,
  });
  applyOfficialPassState(material, table, pass, properties);
  return { material, pass, variant, uniforms, plain, mirrored };
}
