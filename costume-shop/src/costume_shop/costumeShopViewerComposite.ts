// The CostumeShop viewer on screen: the studio camera renders into its RenderTexture (1024 x 1024 ARGB32, depth 24,
// clear (0, 0, 0, 0)), and the viewer's two RawImages draw that texture with the default UI material (UI/Default, the
// official GLES3 program, Blend One OneMinusSrcAlpha): ShadowTexture (tinted, +35 canvas units) first, ModelTexture
// over it. Neither RawImage has a mask, so the variant without UNITY_UI_CLIP_RECT / UNITY_UI_ALPHACLIP runs.
// A script-created RenderTexture samples bilinear, repeat, without mipmaps.

import * as THREE from "three";
import {
applyOfficialPassState,
findOfficialPass,
selectOfficialSubShader,
selectOfficialVariant,
type OfficialShaderTable,
} from "../materials/official/officialUnityMaterial";
import { prepareUnityGlesStage } from "../materials/official/unityGlesProgram";
import uiDefault from "../materials/official/generated/UI_Default.json";
import { MODEL_RENDER_STUDIO_CAMERA } from "./modelRenderStudio";
import { COSTUME_SHOP_VIEWER_LAYOUT,type CostumeShopViewerLayout,type ScreenRect } from "./uiParts3DCharacterViewer";

// Color -> Color32 (the canvas mesh vertex color): round(clamp01(c) * 255).
function color32(color: readonly number[]) {
  return color.map((c) => Math.round(Math.min(Math.max(c, 0), 1) * 255));
}

export function createStudioRenderTexture() {
  const target = new THREE.WebGLRenderTarget(MODEL_RENDER_STUDIO_CAMERA.textureWidth, MODEL_RENDER_STUDIO_CAMERA.textureHeight, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: true,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    colorSpace: THREE.NoColorSpace,
  });
  return target;
}

type RawImage = { mesh: THREE.Mesh; positions: THREE.BufferAttribute; material: THREE.RawShaderMaterial };

export class CostumeShopViewerComposite {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  private readonly shadow: RawImage;
  private readonly model: RawImage;
  private readonly matrixVP = new THREE.Matrix4();

  // shadow false leaves the ShadowTexture out (the game draws it whenever UIParts3DViewerBase.visibleShadow is on).
  constructor(texture: THREE.Texture, shadow = true) {
    const table = uiDefault as unknown as OfficialShaderTable;
    // Shader.globalMaximumLOD 300 (SekaiGlobalSettings); UI/Default has one LOD 0 SubShader.
    const pass = findOfficialPass(selectOfficialSubShader(table, 300), "Default");
    const program = table.programs[selectOfficialVariant(pass, []).program];
    if (!program) throw new Error("UI/Default: program missing from the table");
    const create = (color: readonly number[], order: number): RawImage => {
      const material = new THREE.RawShaderMaterial({
        name: "UI/Default",
        glslVersion: THREE.GLSL3,
        vertexShader: prepareUnityGlesStage(program.vertex),
        fragmentShader: prepareUnityGlesStage(program.fragment),
        uniforms: {
          _ScreenParams: { value: new THREE.Vector4() },
          hlslcc_mtx4x4unity_ObjectToWorld: { value: new THREE.Matrix4().elements },
          hlslcc_mtx4x4glstate_matrix_projection: { value: this.matrixVP.elements },
          hlslcc_mtx4x4unity_MatrixVP: { value: this.matrixVP.elements },
          _Color: { value: new THREE.Vector4(1, 1, 1, 1) },
          _ClipRect: { value: new THREE.Vector4(-32767, -32767, 32767, 32767) },
          _MainTex_ST: { value: new THREE.Vector4(1, 1, 0, 0) },
          _UIMaskSoftnessX: { value: 0 },
          _UIMaskSoftnessY: { value: 0 },
          _TextureSampleAdd: { value: new THREE.Vector4(0, 0, 0, 0) },
          _MainTex: { value: texture },
        },
      });
      // unity_GUIZTestMode only matters against UI depth; the composite has none (Always).
      applyOfficialPassState(material, table, pass, {
        float: (name) => (name === "unity_GUIZTestMode" ? 8 : null),
        color: () => null,
      });
      // Canvas quad: bottom-left, top-left, top-right, bottom-right; triangles 0 1 2, 2 3 0.
      const geometry = new THREE.BufferGeometry();
      const positions = new THREE.BufferAttribute(new Float32Array(12), 3);
      geometry.setAttribute("in_POSITION0", positions);
      const c = color32(color);
      geometry.setAttribute("in_COLOR0", new THREE.BufferAttribute(new Uint8Array([...c, ...c, ...c, ...c]), 4, true));
      geometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 1, 1, 0]), 2));
      geometry.setIndex([0, 1, 2, 2, 3, 0]);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.scene.add(mesh);
      return { mesh, positions, material };
    };
    this.shadow = create(COSTUME_SHOP_VIEWER_LAYOUT.shadowColor, 0);
    this.shadow.mesh.visible = shadow;
    this.model = create(COSTUME_SHOP_VIEWER_LAYOUT.modelColor, 1);
  }

  // Draws the RawImages over the screen background (a Color / Texture, or null for a cleared screen); clear false keeps
  // what is already on the screen (a background drawn first).
  // target: where to draw (the screen by default; an off-screen image for a capture).
  render(
    renderer: THREE.WebGLRenderer,
    layout: CostumeShopViewerLayout,
    background: THREE.Scene["background"],
    clear = true,
    target: THREE.WebGLRenderTarget | null = null
  ) {
    const { screenWidth: width, screenHeight: height } = layout;
    this.matrixVP.makeOrthographic(0, width, height, 0, -1, 1);
    for (const [image, rect] of [[this.shadow, layout.shadowTexture], [this.model, layout.modelTexture]] as const) {
      setQuad(image.positions, rect);
      (image.material.uniforms._ScreenParams!.value as THREE.Vector4).set(width, height, 1 + 1 / width, 1 + 1 / height);
      image.material.uniformsNeedUpdate = true;
    }
    this.scene.background = background;
    renderer.setRenderTarget(target);
    const autoClear = renderer.autoClear;
    renderer.autoClear = clear;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }

  dispose() {
    for (const image of [this.shadow, this.model]) {
      image.mesh.geometry.dispose();
      image.material.dispose();
    }
  }
}

function setQuad(positions: THREE.BufferAttribute, rect: ScreenRect) {
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.width;
  const y1 = rect.y + rect.height;
  (positions.array as Float32Array).set([x0, y0, 0, x0, y1, 0, x1, y1, 0, x1, y0, 0]);
  positions.needsUpdate = true;
}
