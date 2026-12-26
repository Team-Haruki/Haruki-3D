// Draws engine meshes with the official 7.0.0 character programs the way the CostumeShop studio camera does:
// SceneSekaiRenderer (pipeline renderer 0; 7.0.0 globalgamemanagers.assets pathId 11334) runs its features in order:
//   OpaqueForward      SRPDefaultUnlit, queue 0..2500,     CommonOpaque     (event 250)
//   OpaqueOutline      SekaiOutline,    queue 0..2500,     CommonOpaque     (event 250)
//   TransparentForward SRPDefaultUnlit, queue 2501..5000,  CommonTransparent (event 450)
//   Eyelash            SekaiEyelash,    queue 2001..2450,  CommonOpaque     (event 450)
// (MusicItem / reflection features draw nothing for a CostumeShop character.) Each (mesh, material slot, pass) is a
// draw item sharing the source mesh's geometry, skeleton and blend-shape weights; Three draws them in the order set
// here (renderOrder), with the uniforms filled right before each draw (onBeforeRender):
// Unity built-ins in Unity space (the engine's X mirror M = diag(-1, 1, 1) applied once), material properties, then
// globals.

import * as THREE from "three";
import {
applyOfficialPassState,
selectOfficialVariant,
createOfficialPassMaterial,
selectOfficialSubShader,
type OfficialPass,
type OfficialPassMaterial,
type UnityUniformDeclaration,
} from "../../materials/official/officialUnityMaterial";
import type { UnityGlobalValue,UnityShaderGlobals } from "../../materials/official/unityShaderGlobals";
import { packUniforms } from "../../materials/official/packedUniforms";
import { UnityDraw,type UnitySorting } from "../../unity/unityDrawSort";
import type { OfficialMaterialState,UnityTextureBinding } from "./officialMaterialState";
import { getUnityDefaultCube,getUnityDefaultTexture } from "./unityBuiltinTextures";
import { fixMatrix } from "../gl/sceneOrder.js";
import { DrawBounds,DrawFeed,limitDraw,ObjectSpace,PLACES,SortKeys,ViewSpace } from "./drawValues";

type Feature = {
  name: string;
  lightMode: string;
  queue: [number, number];
  opaqueSort: boolean;
  order?: number;
  layer?: number;
};


export const SCENE_SEKAI_RENDERER_FEATURES: readonly Feature[] = [
  { name: "OpaqueForward", lightMode: "SRPDEFAULTUNLIT", queue: [0, 2500], opaqueSort: true },
  { name: "OpaqueOutline", lightMode: "SEKAIOUTLINE", queue: [0, 2500], opaqueSort: true },
  { name: "TransparentForward", lightMode: "SRPDEFAULTUNLIT", queue: [2501, 5000], opaqueSort: false },
  { name: "Eyelash", lightMode: "SEKAIEYELASH", queue: [2001, 2450], opaqueSort: true },
];

// The uniforms that every draw fills (drawValues.ts), and the constant one of the engine: always in the packed array.
const DRAW_UNIFORMS = [...Object.keys(PLACES), "harukiUnityTangentSign"];

// The camera's values: one render call at a time.
const viewSpace = new ViewSpace();



// A pass without a LightMode tag is SRPDefaultUnlit in URP.
function passLightMode(pass: OfficialPass) {
  return (pass.tags.LIGHTMODE ?? pass.tags.LightMode ?? "SRPDefaultUnlit").toUpperCase();
}

export type OfficialRendererSource = {
  mesh: THREE.Mesh | THREE.SkinnedMesh;
  // The SkinnedMeshRenderer's rootBone (Unity draws the skinned result in its space); null for plain meshes.
  rootBone: THREE.Object3D | null;
  // submesh: the group a material draws when it is not the one at its own index.
  slots: { slotIndex: number; submesh?: number; state: OfficialMaterialState }[];
  sortCenter?: THREE.Vector3;
  // Its geometry holds world positions, in this box of the frame.
  worldBox?: THREE.Box3;
  rendererNode?: THREE.Object3D;
  rendererKind?: number;
  unitySlot?: number;
  meshKey?: [string, bigint];
  sorting?: UnitySorting;
};

type DrawItem = {
  object: THREE.Mesh;
  feature: number;
  state: OfficialMaterialState;
  pass: OfficialPass;
  passMaterial: OfficialPassMaterial;
  // The materials of its other programs: those a show switches to are made at load, and one switched from is kept.
  variants: Map<unknown, OfficialPassMaterial>;
  keywordKey: string;
  source: OfficialRendererSource;
  space: ObjectSpace;
  slotIndex: number;
  unity: UnityDraw;
  creation: number;
  // prepare(): the draw's distance sort key for the camera of the frame.
  sortDistance: number;
  // Whether its mesh was visible at the last prepare(); the others wait.
  // The material state and global keywords that prepare() last followed.
  stateRevision: number;
  keywordsRevision: number;
  // The declarations to feed on every draw while the pass material and the material state revision stay as fed;
  // the others read only material floats and colors, which change only with the revision, and keep their values.
  // Declarations that read a global keep the global value they last wrote (globals are replaced, never mutated).
  // fromState lists the material float and color declarations by name, to feed again when one of them changes.
  fed?: { material: OfficialPassMaterial; revision: number; copies: DrawFeed; textures: DynamicFeed[]; dynamic: DynamicFeed[];
    fromGlobals: UnityUniformDeclaration[]; globalValues: (UnityGlobalValue | undefined)[];
    fromState: Map<string, UnityUniformDeclaration>; globalsRevision: number };
};

const hiddenMaterial = new THREE.MeshBasicMaterial({ visible: false });

// Vertex shaders with the depth of the raster, by their text: many materials have the same one, and a keyword switches
// all of a scene in one frame.
const rasterDepths = new Map<string, string>();
function withRasterDepth(shader: string) {
  const known = rasterDepths.get(shader);
  if (known !== undefined) return known;
  // Keep the official GLES varyings intact. Only the raster depth
  // uses the reversed perspective projection, computed from eye distance.
  // The Toon programs draw a vertex nearer by its blue vertex color, up to 0.1 / (far - near) of the far distance.
  const depthBias = "u_xlat0 = in_COLOR0.z * 0.100000001;";
  // The Toon-v3 outline moves back in clip depth alone, which the eye distance does not show.
  // Billboard-Transparent floats its lights towards the camera by _FloatMeshDist, in units of the reversed depth.
  const floatMesh = /^( *)\w+\.x = _ProjectionParams\.x \* (.*_FloatMeshDist);$/m;
  const outlineOffset = /^( *)(\w+) = \((\w+) \* in_COLOR0\.zzzz\) \+ \2;$/m;
  const text =
    "uniform highp vec2 harukiReverse;\nhighp float harukiDepthBias = 0.0, harukiDepthOffset = 0.0;\n" +
    shader.replace(depthBias, `${depthBias}\n    harukiDepthBias = u_xlat0;`).replace(
      outlineOffset, "$&\n$1harukiDepthOffset = -0.5 * $3.z * in_COLOR0.z;").replace(
      floatMesh, "$&\n$1harukiDepthOffset = $2 / (_ProjectionParams.z - _ProjectionParams.y);").replace(
      "  harukiOfficialMain();",
      `  harukiOfficialMain();
  if (harukiReverse.x > 0.0 && gl_Position.w != 0.0) {
    highp float range = harukiReverse.y - harukiReverse.x;
    highp float eye = gl_Position.w - harukiDepthBias * harukiReverse.y / range;
    gl_Position.z = harukiReverse.x * (harukiReverse.y - eye) / (range * eye) * gl_Position.w + harukiDepthOffset;
  }`,
    );
  if (rasterDepths.size >= 512) rasterDepths.clear();
  rasterDepths.set(shader, text);
  return text;
}

// Blend-shape tangent deltas as a float array texture (one layer per target, one texel per vertex, row-major).
const morphTangentTextures = new WeakMap<THREE.BufferGeometry, THREE.DataArrayTexture>();
function morphTangentTexture(geometry: THREE.BufferGeometry, deltas: THREE.BufferAttribute[]) {
  let texture = morphTangentTextures.get(geometry);
  if (!texture) {
    const count = geometry.getAttribute("position").count;
    const width = Math.min(count, 4096);
    const height = Math.ceil(count / width);
    const data = new Float32Array(width * height * deltas.length * 4);
    deltas.forEach((attribute, layer) => {
      for (let v = 0; v < count; v++) {
        const o = (layer * width * height + v) * 4;
        data[o] = attribute.getX(v);
        data[o + 1] = attribute.getY(v);
        data[o + 2] = attribute.getZ(v);
      }
    });
    texture = new THREE.DataArrayTexture(data, width, height, deltas.length);
    texture.format = THREE.RGBAFormat;
    texture.type = THREE.FloatType;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    morphTangentTextures.set(geometry, texture);
  }
  return texture;
}

// The renderers in use: precompileScene uploads what they draw.
const renderersInUse = new Set<OfficialCharacterRenderer>();

export class OfficialCharacterRenderer {
  readonly root = new THREE.Group();
  private readonly items: DrawItem[] = [];
  private readonly features: Feature[];
  // Which renderers draw (null: all of them); the others keep animating but are skipped at prepare().
  private sourceFilter: ((source: OfficialRendererSource) => boolean) | null = null;
  private readonly scratch = { camera: new THREE.Vector3(), center: new THREE.Vector3() };
  private readonly spaces = new Map<OfficialRendererSource, ObjectSpace>();
  private keys = new SortKeys([]);

  constructor(
    readonly sources: OfficialRendererSource[],
    private readonly globals: UnityShaderGlobals,
  ) {
    renderersInUse.add(this);
    this.features = [...SCENE_SEKAI_RENDERER_FEATURES];
    let creation = 0;
    for (const source of sources) {
      for (const slot of source.slots) {
        const sub = selectOfficialSubShader(slot.state.table, globals.maximumLOD);
        for (const pass of sub.passes) {
          const lightMode = passLightMode(pass);
          this.features.forEach((feature, featureIndex) => {
            if (feature.lightMode !== lightMode || pass.variants.length === 0) {
              return;
            }
            this.items.push(this.createItem(source, slot, pass, featureIndex, creation++));
          });
        }
      }
      // The source mesh keeps animating (skeleton, blend shapes) but no longer draws itself.
      const material = source.mesh.material;
      source.mesh.material = Array.isArray(material) ? material.map(() => hiddenMaterial) : hiddenMaterial;
      limitDraw(source.mesh, "empty");
    }
  }

  private createItem(
    source: OfficialRendererSource,
    { slotIndex, submesh = slotIndex, state }: OfficialRendererSource["slots"][number],
    pass: OfficialPass,
    feature: number,
    creation: number
  ): DrawItem {
    const passMaterial = this.buildPassMaterial(source, state, pass);
    const geometry = source.mesh.geometry;
    // Other slots' groups get the invisible placeholder (Three skips invisible materials; compile() needs a material).
    // Three skips a geometry without groups when its material is an array.
    const material = geometry.groups.length
      ? geometry.groups.map((group) => (group.materialIndex === submesh ? passMaterial.material : hiddenMaterial))
      : passMaterial.material;
    let object: THREE.Mesh;
    if ((source.mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const skinned = source.mesh as THREE.SkinnedMesh;
      const copy = new THREE.SkinnedMesh(geometry, material);
      copy.bindMode = skinned.bindMode;
      copy.bind(skinned.skeleton, skinned.bindMatrix);
      object = copy;
    } else {
      object = new THREE.Mesh(geometry, material);
    }

    object.name = `${source.mesh.name}#${slotIndex}:${pass.name}`;
    fixMatrix(object);
    object.frustumCulled = false;
    object.morphTargetInfluences = source.mesh.morphTargetInfluences;
    object.morphTargetDictionary = source.mesh.morphTargetDictionary;
    source.mesh.add(object);
    let space = this.spaces.get(source);
    if (!space) this.spaces.set(source, space = this.createSpace(source));
    const item: DrawItem = {
      object,
      feature,
      state,
      pass,
      passMaterial,
      variants: new Map(),
      keywordKey: this.keywordKey(state),
      source,
      space,
      slotIndex,
      creation,
      unity: new UnityDraw(object, source.rendererNode ?? source.mesh, state,
        source.rendererKind ?? ((source.mesh as THREE.SkinnedMesh).isSkinnedMesh ? 1 : 0),
        source.unitySlot ?? slotIndex, this.items.filter(i => i.source === source && i.feature === feature && i.slotIndex === slotIndex).length,
        source.meshKey),
      sortDistance: 0,
      stateRevision: -1,
      keywordsRevision: -1,
    };
    object.onBeforeRender = (renderer, _scene, camera) => this.feedUniforms(renderer, camera, item);
    this.bound(item);
    return item;
  }

  // The renderer's matrices, and the center of its world bounds.
  private createSpace({ mesh, rootBone, sortCenter, sorting }: OfficialRendererSource) {
    const space = new ObjectSpace(mesh, rootBone);
    if (sortCenter) return space;
    const bounds = sorting?.m_AABB;
    if (bounds && rootBone && !sorting?.m_UpdateWhenOffscreen) {
      // Cached skinned bounds live in root-bone space (APK 0xbcf230).
      const { x, y, z } = bounds.m_Center;
      space.centerPoint(-x, y, z);
    } else {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      space.centerBox(mesh.geometry.boundingBox!);
    }
    return space;
  }

  // What tells that a renderer is not in the picture; null: nothing does.
  private readonly bounds = new Map<OfficialRendererSource, DrawBounds | null>();

  private createBounds({ mesh, worldBox, sortCenter }: OfficialRendererSource) {
    return worldBox ? DrawBounds.live(worldBox) : sortCenter ? null : DrawBounds.of(mesh);
  }

  // Lets the renderer leave the draw out where its bounds are not in the picture.
  private bound(item: DrawItem) {
    const { source, pass, passMaterial } = item;
    const { mirrored } = passMaterial, stays = !pass.grabs && (passMaterial.plain || mirrored || passLightMode(pass) === "SEKAIOUTLINE");
    let bounds = this.bounds.get(source);
    if (stays && bounds === undefined) this.bounds.set(source, bounds = this.createBounds(source));
    limitDraw(item.object, !stays || !bounds ? null : mirrored ? bounds.mirrored : bounds);
  }

  private keywordKey(state: OfficialMaterialState) {
    // Material keywords change only with the state revision; the global set is compared by its sorted key.
    const globalKeywords = this.globals.enabledKeywords.key;
    const cached = this.keywordKeys.get(state);
    if (cached && cached.revision === state.keywordRevision && cached.globalKeywords === globalKeywords) return cached.key;
    const key = [...new Set([...state.enabledKeywords, ...this.globals.enabledKeywords])].sort().join(" ");
    this.keywordKeys.set(state, { revision: state.keywordRevision, globalKeywords, key });
    return key;
  }

  private readonly keywordKeys = new WeakMap<OfficialMaterialState, { revision: number; globalKeywords: string; key: string }>();

  private buildPassMaterial(source: OfficialRendererSource, state: OfficialMaterialState, pass: OfficialPass,
    keywords = new Set([...state.enabledKeywords, ...this.globals.enabledKeywords])) {
    const geometry = source.mesh.geometry;
    const tangentDeltas = (geometry.morphAttributes as { tangent?: THREE.BufferAttribute[] }).tangent;
    const morph = geometry.morphAttributes.position?.length
      ? {
          count: geometry.morphAttributes.position.length,
          stride: 1 + (geometry.morphAttributes.normal ? 1 : 0) + (geometry.morphAttributes.color ? 1 : 0),
          normals: Boolean(geometry.morphAttributes.normal),
          tangents: Boolean(tangentDeltas?.length),
        }
      : null;
    if (geometry.morphAttributes.color) {
      throw new Error(`${source.mesh.name}: blend-shape vertex colors are not supported`);
    }
    const built = createOfficialPassMaterial(
      state.table,
      pass,
      keywords,
      { skinning: Boolean((source.mesh as THREE.SkinnedMesh).isSkinnedMesh), morphTargets: morph,
        texCoords: geometry.userData.harukiTexCoords, records: geometry.userData.harukiRecords },
      { float: (name) => state.getFloat(name), color: (name) => state.getColor(name) }
    );
    const uniforms = built.material.uniforms;
    built.material.vertexShader = withRasterDepth(built.material.vertexShader);
    if (tangentDeltas?.length && built.material.vertexShader.includes("harukiMorphTangentTexture")) {
      const texture = morphTangentTexture(geometry, tangentDeltas);
      uniforms.harukiMorphTangentTexture = { value: texture };
    }
    packUniforms(built.material, built.uniforms, DRAW_UNIFORMS);
    // Nothing but the uniforms fed here: the renderer takes its short way (setPlainProgram).
    (built.material as { harukiPlain?: boolean }).harukiPlain = true;
    return built;
  }

  setSourceFilter(filter: ((source: OfficialRendererSource) => boolean) | null) {
    this.sourceFilter = filter;
  }

  private readonly ordered: DrawItem[] = [];

  // Per frame, before rendering: rebuild variants whose keywords changed, refresh state-bound pass states and order
  // the draws like the feature list (queue, then distance from the camera to the renderer bounds center).
  prepare(camera: THREE.Camera) {
    const { features, items } = this;
    const eye = camera.getWorldPosition(this.scratch.camera), center = this.scratch.center;
    if (this.keys.count !== items.length) {
      this.keys = new SortKeys(items.map(({ space, source }) => ({ space, fudge: source.sorting?.m_SortingFudge ?? 0 })));
    }
    for (const [source, space] of this.spaces) {
      if (source.sortCenter) space.setCenter(source.sortCenter);
      space.syncNodes();
    }
    this.keys.compute(camera, eye);
    const keywordsRevision = this.globals.enabledKeywords.revision;
    for (const item of items) {
      this.follow(item, keywordsRevision);
      item.space.getCenter(center);
      const depth = (camera as THREE.OrthographicCamera).isOrthographicCamera
        ? -center.applyMatrix4(camera.matrixWorldInverse).z
        : center.distanceTo(eye);
      item.sortDistance = Math.fround(depth + (item.source.sorting?.m_SortingFudge ?? 0));
    }
    const { ordered } = this;
    ordered.length = 0;
    for (const item of this.items) ordered.push(item);
    ordered.sort((a, b) => {
      if (a.feature !== b.feature) return a.feature - b.feature;
      if (a.state.renderQueue !== b.state.renderQueue) return a.state.renderQueue - b.state.renderQueue;
      const opaque = features[a.feature].opaqueSort;
      const d = a.sortDistance - b.sortDistance;
      if (d !== 0) return opaque ? d : -d;
      return a.creation - b.creation;
    });
    ordered.forEach((item, rank) => this.place(item, rank));
  }

  // Whether the item draws, and its place in the order.
  private place(item: DrawItem, rank: number) {
    const feature = this.features[item.feature], filter = this.sourceFilter, { object } = item;
    const queue = item.state.renderQueue;
    const visible = queue >= feature.queue[0] && queue <= feature.queue[1] &&
      (filter === null || filter(item.source)) &&
      !((feature.lightMode === "SEKAIREFLECTION" || feature.lightMode === "SEKAITRANSPARENTREFLECTION") &&
        !!item.state.getFloat("_CharacterReflectionOff"));
    if (object.visible !== visible) object.visible = visible;
    object.renderOrder = item.feature * 100_000 + queue * 10 + rank / this.items.length;
  }

  private follow(item: DrawItem, keywordsRevision: number) {
    const { state } = item;
    if (item.stateRevision === state.revision && item.keywordsRevision === keywordsRevision) return;
    item.stateRevision = state.revision;
    item.keywordsRevision = keywordsRevision;
    this.followState(item);
  }

  // Another program for a draw.
  private switchVariant(item: DrawItem, variant: unknown) {
    const before = item.passMaterial, { state, pass } = item, kept = item.variants.get(variant);
    if (kept) applyOfficialPassState(kept.material, state.table, pass, { float: name => state.getFloat(name), color: name => state.getColor(name) });
    this.wear(item, kept ?? this.buildPassMaterial(item.source, state, pass));
    item.variants.set(before.variant, before);
    this.bound(item);
  }

  private wear(item: DrawItem, next: DrawItem["passMaterial"]) {
    const materials = item.object.material, replaced = item.passMaterial.material;
    if (Array.isArray(materials)) {
      for (let i = 0; i < materials.length; i++) if (materials[i] === replaced) materials[i] = next.material;
    } else {
      item.object.material = next.material;
    }
    item.passMaterial = next;
  }

  // After a change of the material or of the global keywords: the program variant, and the render state bound to
  // material values of the passes that animate it.
  private followState(item: DrawItem) {
    const key = this.keywordKey(item.state);
    if (key !== item.keywordKey) {
      item.keywordKey = key;
      const { state, pass } = item;
      let variant: unknown;
      try { variant = selectOfficialVariant(pass, new Set([...state.enabledKeywords, ...this.globals.enabledKeywords])); }
      catch { variant = null; }
      if (variant === item.passMaterial.variant) {
        // The keyword is none of this program's: only the render state is taken anew.
        applyOfficialPassState(item.passMaterial.material, state.table, pass, { float: name => state.getFloat(name), color: name => state.getColor(name) });
      } else this.switchVariant(item, variant);
    }
  }

  private feedUniforms(renderer: THREE.WebGLRenderer, camera: THREE.Camera, item: DrawItem) {
    const target = renderer.getRenderTarget();
    const { space, object } = item;
    space.refresh(renderer, object);
    (object as { harukiMirrored?: boolean }).harukiMirrored = space.mirrored;
    viewSpace.refresh(renderer, camera, target);
    const material = item.passMaterial.material;
    const uniforms = material.uniforms;
    const fed = item.fed;
    const from = fed && fed.material === item.passMaterial ? item.state.changedFrom(fed.revision) : -1;
    if (fed && from >= 0) {
      // Only values of existing floats and colors changed: their declarations keep their source.
      const { changed } = item.state;
      for (let i = from; i < changed.length; i++) {
        const declaration = fed.fromState.get(changed[i]);
        if (declaration) this.assign(uniforms[declaration.name], declaration, item.state);
      }
      fed.revision = item.state.revision;
      for (const { uniform, binding } of fed.textures) uniform.value = binding!.texture ?? getUnityDefaultTexture(binding!.defaultName);
      for (const entry of fed.dynamic) this.feedDynamic(entry);
      fed.copies.run();
      const { fromGlobals, globalValues } = fed;
      // The globals keep their values until their revision changes.
      const globalsRevision = this.globals.revision;
      const globalCount = fed.globalsRevision === globalsRevision ? 0 : fromGlobals.length;
      fed.globalsRevision = globalsRevision;
      for (let i = 0; i < globalCount; i++) {
        const declaration = fromGlobals[i];
        const global = this.globals.get(declaration.name);
        if (Object.is(global, globalValues[i])) continue;
        globalValues[i] = global;
        writeGlobal(uniforms[declaration.name], declaration, global);
      }
    } else {
      const textures: DynamicFeed[] = [], dynamic: DynamicFeed[] = [], fromGlobals: UnityUniformDeclaration[] = [];
      const globalValues: (UnityGlobalValue | undefined)[] = [];
      const fromState = new Map<string, UnityUniformDeclaration>();
      for (const declaration of item.passMaterial.uniforms) {
        if (PLACES[declaration.name]) continue;
        const source = this.assign(uniforms[declaration.name], declaration, item.state);
        if (source === FED_DYNAMIC) {
          const entry = this.dynamicFeed(declaration, uniforms[declaration.name], item.state);
          // The common ones: a texture of the material.
          (entry.kind.sampler && !entry.kind.cube && entry.binding ? textures : dynamic).push(entry);
        }
        else if (source === FED_GLOBAL) {
          fromGlobals.push(declaration);
          globalValues.push(this.globals.get(declaration.name));
        } else if (uniforms[declaration.name]) fromState.set(declaration.name, declaration);
      }
      const copies = fed?.material === item.passMaterial ? fed.copies : new DrawFeed(uniforms, space, viewSpace);
      copies.run();
      item.fed = { material: item.passMaterial, copies, revision: item.state.revision, textures, dynamic, fromGlobals, globalValues, fromState,
        globalsRevision: this.globals.revision };
    }
    material.uniformsNeedUpdate = true;
  }

  private readonly floatValue = [0];

  // A declaration fed on every draw, with the branch of feed() and assign() it takes. Which branch is fixed while the
  // material state keeps its structure (texture bindings, arrays, which floats and colors exist): changedFrom() is
  // null after any structural change, and the declarations are then fed and sorted again.
  private dynamicFeed(declaration: UnityUniformDeclaration, uniform: THREE.IUniform, state: OfficialMaterialState): DynamicFeed {
    const kind = declarationKind(declaration);
    const binding = kind.sampler ? state.getTexture(declaration.name)
      : kind.scaleOffsetOf !== null ? state.getTexture(kind.scaleOffsetOf) : null;
    return { declaration, uniform, kind, binding, array: state.getArray(declaration.name),
      globalsRevision: -1, global: undefined };
  }

  // feed() for a declaration, as dynamicFeed() classified it. Bindings are read through the
  // binding objects (scaleOffset and texture change in place); the global is read again when the globals change.
  private feedDynamic(entry: DynamicFeed) {
    const { uniform, declaration, kind } = entry;
    const binding = entry.binding;
    if (kind.sampler) {
      if (binding && !kind.cube) {
        uniform.value = binding.texture ?? getUnityDefaultTexture(binding.defaultName);
        return;
      }
      const revision = this.globals.revision;
      if (entry.globalsRevision !== revision) {
        entry.globalsRevision = revision;
        entry.global = this.globals.get(declaration.name);
      }
      const global = entry.global;
      if (kind.cube) {
        uniform.value = binding?.texture instanceof THREE.CubeTexture ? binding.texture
          : global instanceof THREE.CubeTexture ? global : getUnityDefaultCube("black");
        return;
      }
      uniform.value = global instanceof THREE.Texture ? global : getUnityDefaultTexture("gray");
      return;
    }
    if (binding) {
      write(uniform, declaration, binding.scaleOffset);
      return;
    }
    // Only an array declaration is left: floats and colors are fed from the state, the rest from globals.
    write(uniform, declaration, entry.array!);
  }

  private assign(
    uniform: THREE.IUniform | undefined,
    declaration: UnityUniformDeclaration,
    state: OfficialMaterialState
  ): number {
    if (!uniform) return FED_STATE;
    const name = declaration.name;
    const kind = declarationKind(declaration);
    if (kind.sampler) {
      const binding = state.getTexture(name);
      const global = this.globals.get(name);
      if (kind.cube) {
        uniform.value = binding?.texture instanceof THREE.CubeTexture ? binding.texture
          : global instanceof THREE.CubeTexture ? global : getUnityDefaultCube("black");
        return FED_DYNAMIC;
      }
      uniform.value = binding
        ? binding.texture ?? getUnityDefaultTexture(binding.defaultName)
        : global instanceof THREE.Texture
          ? global
          : getUnityDefaultTexture("gray");
      return FED_DYNAMIC;
    }
    if (kind.scaleOffsetOf !== null) {
      const binding = state.getTexture(kind.scaleOffsetOf);
      if (binding) {
        // Animation, monitors and water write scaleOffset in place, outside the state revision.
        write(uniform, declaration, binding.scaleOffset);
        return FED_DYNAMIC;
      }
    }
    const float = state.getFloat(name);
    if (float !== null && !declaration.arraySize) {
      this.floatValue[0] = float;
      write(uniform, declaration, this.floatValue);
      return FED_STATE;
    }
    const color = state.getColor(name);
    if (color && !declaration.arraySize) {
      write(uniform, declaration, color);
      return FED_STATE;
    }
    const array = state.getArray(name);
    if (array) {
      write(uniform, declaration, array);
      return FED_DYNAMIC;
    }
    writeGlobal(uniform, declaration, this.globals.get(name));
    return FED_GLOBAL;
  }

  // The textures its materials bind (other characters may share them: there is one per uri and sampler).
  collectTextures(into: Set<THREE.Texture>) {
    for (const item of this.items) item.state.collectTextures(into);
  }

  uses(globals: UnityShaderGlobals) { return this.globals === globals; }

  dispose() {
    renderersInUse.delete(this);
    for (const item of this.items) {
      item.object.removeFromParent();
      item.passMaterial.material.dispose();
      for (const { material } of item.variants.values()) material.dispose();
    }
    this.items.length = 0;
  }
}

// The string tests on a declaration, made once per declaration instead of once per draw.
type DeclarationKind = { sampler: boolean; cube: boolean; scaleOffsetOf: string | null; integer: boolean };
const declarationKinds = new WeakMap<UnityUniformDeclaration, DeclarationKind>();
function declarationKind(declaration: UnityUniformDeclaration): DeclarationKind {
  let kind = declarationKinds.get(declaration);
  if (!kind) {
    kind = {
      sampler: declaration.type.startsWith("sampler"),
      cube: declaration.type === "samplerCube",
      scaleOffsetOf: declaration.name.endsWith("_ST") ? declaration.name.slice(0, -3) : null,
      integer: declaration.type.startsWith("i"),
    };
    declarationKinds.set(declaration, kind);
  }
  return kind;
}

// Where a fed value came from: per-draw sources, material floats and colors (fixed until the state revision
// changes), or a global.
const FED_DYNAMIC = 0, FED_STATE = 1, FED_GLOBAL = 2;

function writeGlobal(uniform: THREE.IUniform, declaration: UnityUniformDeclaration, global: UnityGlobalValue | undefined) {
  if (global !== undefined && !(global instanceof THREE.Texture)) {
    write(uniform, declaration, typeof global === "number" ? [global] : (global as ArrayLike<number>));
  }
}

type DynamicFeed = {
  declaration: UnityUniformDeclaration; uniform: THREE.IUniform;
  kind: DeclarationKind; binding: UnityTextureBinding | null; array: Float32Array | undefined;
  globalsRevision: number; global: UnityGlobalValue | undefined;
};


function write(uniform: THREE.IUniform, declaration: UnityUniformDeclaration, data: ArrayLike<number>) {
  const value = uniform.value;
  if (typeof value === "number") {
    uniform.value = declaration.type === "int" ? Math.trunc(data[0] ?? 0) : data[0] ?? 0;
    return;
  }
  if (value instanceof Float32Array || value instanceof Int32Array) {
    const n = Math.min(value.length, data.length);
    // As Vector4.set does below with a shorter source.
    if (declaration.arraySize === null) for (let i = n; i < value.length; i++) value[i] = 0;
    // declarationKind().integer: the type starts with "i".
    if (declaration.type.charCodeAt(0) === 105) for (let i = 0; i < n; i++) value[i] = Math.trunc(data[i]);
    else for (let i = 0; i < n; i++) value[i] = data[i];
    return;
  }
  if (value instanceof THREE.Vector4) {
    value.set(data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0);
  } else if (value instanceof THREE.Vector3) {
    value.set(data[0] ?? 0, data[1] ?? 0, data[2] ?? 0);
  } else if (value instanceof THREE.Vector2) {
    value.set(data[0] ?? 0, data[1] ?? 0);
  }
}
