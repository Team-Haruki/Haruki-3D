export type RuntimeNumericArray = number[] | Float32Array | Uint16Array | Uint32Array;

export type RuntimeSkinColors = {
  default: string;
  shadow1: string;
  shadow2: string;
};

// A Material's serialized properties, as src/unity/partBuilder.ts reads them from the bundle.
export type RawMaterialTextureProperty = {
  name: string;
  textureName?: string | null;
  textureFileId: number;
  texturePathId: number;
  textureKey?: string | null;
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
  colorSpace: number;
  uri?: string | null;
  sourceWidth: number;
  sourceHeight: number;
  sourceMipCount: number;
  sourceFormat: number;
  filterMode: number;
  anisoLevel: number;
  mipBias: number;
  wrapU: number;
  wrapV: number;
  wrapW: number;
};

export type RawMaterialColorProperty = {
  name: string;
  r: number;
  g: number;
  b: number;
  a: number;
};

export type RawMaterialScalarProperty = {
  name: string;
  value: number;
};

export type RawMaterialProperties = {
  shaderName?: string | null;
  shaderFileId: number;
  shaderPathId: number;
  shaderKey?: string | null;
  textureProperties: RawMaterialTextureProperty[];
  colorProperties: RawMaterialColorProperty[];
  floatProperties: RawMaterialScalarProperty[];
  intProperties: RawMaterialScalarProperty[];
  validKeywords: string[];
  invalidKeywords: string[];
  lightmapFlags: number;
  enableInstancingVariants: boolean;
  doubleSidedGi: boolean;
  customRenderQueue: number;
  stringTags: Record<string, string>;
  disabledShaderPasses: string[];
};

// A material slot of a part's renderer, as src/unity/partBuilder.ts reads it from the bundle.
export type RuntimeMaterialSlot = {
  part: string;
  meshName: string;
  slotIndex: number;
  materialKey: string;
  materialFileId: number;
  materialPathId: number;
  materialName: string;
  materialKind: string;
  isAccessory: boolean;
  rawMaterial: RawMaterialProperties;
};

// What the engine reads of the composed parts (src/parts/runtimePartComposer.ts): the merged prefab graphs and
// SpringBone / constraint setup, the renderers' meshes and the head / hair parts' character controllers.
export type RuntimeExtension = {
  characterControllers: Record<string, unknown>;
  nativeMeshes: Record<string, unknown>;
  pjskSpringBone: { raw: unknown; runtimeUnitySetup: unknown };
};

// A composed model: a character of the selected parts, or a head accessory on its own.
export type RuntimeCombinedCharacterAsset = {
  id: string;
  displayName: string;
  characterId: number;
  characterHeightMeters: number;
  // gameCharacterUnits skin colors of the role.
  skinColors?: RuntimeSkinColors;
  materialSlots: RuntimeMaterialSlot[];
  runtimeExtension: RuntimeExtension;
};
