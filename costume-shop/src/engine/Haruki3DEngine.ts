import * as THREE from "three";
import {
loadPartRuntimePackage,
loadRuntimePackage,
type RuntimePackageLoadOptions,
type RuntimePackageLoadResult,
} from "../runtime/runtimePackageLoader";
import { originalPartProviderFor,type OriginalPartProvider } from "../unity/originalPartProvider";
import type { HarukiCostumeShopContent } from "../unity/originalContent";
import type { PreviewLightState } from "../data/costumeShopLights";
import {
UnityPrefabSpringRuntime,
type SpringTimelineControl,
} from "./unityPrefabSpringRuntimeAdapter";
import { SekaiExtraBoneRuntime } from "./sekaiExtraBoneRuntime";
import { WebGLRenderer as HarukiWebGLRenderer } from "./gl/threeWebGL.js";
import {
UnityConstraintRuntime
} from "./unityConstraintRuntime";
import type { SpringRuntimeMode } from "../config/viewerConfig";
import { keepPartPackages } from "../parts/customWardrobeController";
import type { CustomPartSelection } from "../parts/runtimePartComposer";
import {
composeHeadOptionalOnlyAsset,
resolveOptionalHeadRegistryEntry,
runtimeRoleId,
} from "../parts/runtimePartComposer";
import {
isHarukiHeadOptionalRecipe,
normalizeHarukiHeadOptionalRecipe,
normalizeHarukiRenderRecipe,
type HarukiHeadOptionalRecipe,
type HarukiMotionType,
type HarukiRuntimeRenderRecipe,
} from "../kernel/renderRecipe";
import type {
RuntimeCombinedCharacterAsset,
RuntimeSkinColors,
} from "../runtime/runtimeTypes";
import {
getCostumeShopCameraPose,
resolveCameraPreset,
studioViewHeightRange,type PjskCameraProfile,
type PjskCameraPreset,
type PjskCameraPresetName,
type StudioViewerLayout
} from "../costume_shop/cameraPolicy";
import { ArchiveViewerBackground,loadArchiveViewerBackgroundTextures } from "../costume_shop/archiveViewerBackground";
import {
applyUnityCharacterModelScale,
buildUnityPartPrefabSourceGraph,
buildUnityPrefabSourceGraph,
createUnityPrefabConstraintRuntime,
installUnityRuntimeNativeMeshes,
syncUnityPrefabSourceGraph as syncUnityPrefabRuntimeGraph,type UnityPrefabSourceGraph
} from "./unityPrefabRuntime";
import { resolveCostumeShopModelScale } from "../costume_shop/heightPolicy";
import { CostumeShopRenderStudioLights } from "../costume_shop/renderStudioLights";
import {
COSTUME_SHOP_CAMERA_SETTING,
MODEL_RENDER_STUDIO_CAMERA,
ModelRenderStudioCamera,
} from "../costume_shop/modelRenderStudio";
import {
archiveCostumeViewerLayout,
type CostumeShopViewerLayout,
costumeShopViewerLayout,
UIParts3DCharacterViewer,
} from "../costume_shop/uiParts3DCharacterViewer";
import { StudioSupersampler } from "./previewSupersampler";
import {
assertHarukiPartDisplay,headOptionalCameraPose,
HeadOptionalStage,
isHeadOptionalMesh,type HarukiPartDisplay
} from "../costume_shop/headOptionalDisplay";
import { CostumeShopViewerComposite,createStudioRenderTexture } from "../costume_shop/costumeShopViewerComposite";
import { installOfficialCharacter,type OfficialCharacter } from "./official/installOfficialCharacter";
import { ensureBorrowedEntry } from "../original/borrowedHair";
import { updateSekaiCharacterOutline } from "./official/sekaiCharacterOutlinePass";
import { unityQuaternionEuler,type UnityQuaternion } from "./official/sekaiLightComponents";
import { RuntimeTextureLoader } from "./runtimeTextureLoader";
import {
resolveSekaiPreviewPixelRatio,
} from "./sekaiPreviewPostProcessor";
import { CostumeShopMotion,rendererMorphMeshes } from "./costumeShopMotion";


export type {
  PjskCameraProfile,
  PjskCameraPreset,
  PjskCameraPresetName,
  StudioViewerLayout,
  RuntimeCameraDebug,
} from "../costume_shop/cameraPolicy";
// configs.json force_update_spring_bone_frame_count (CharacterModel.Setup 0x540faf8 reads it).
const COSTUME_SHOP_FORCE_UPDATE_SPRING_BONE_FRAME = 60;
const COSTUME_SHOP_CAMERA_ROOT_AXIS = new THREE.Vector3(0, 1, 0);
const HEAD_OPTIONAL_STAGE_CENTER = new THREE.Vector3(0, 0, 0);
// SetupSkin needs colors; an accessory alone has no skin, so a role without them still loads.
const HEAD_OPTIONAL_DEFAULT_SKIN_COLORS: RuntimeSkinColors = { default: "#ffffff", shadow1: "#ffffff", shadow2: "#ffffff" };
// Unity cameras look down +Z, Three cameras down -Z.
const CAMERA_HALF_TURN = new THREE.Quaternion(0, 1, 0, 0);

type SpringRuntimeController = UnityPrefabSpringRuntime;
export type SpringTimelineControlState = SpringTimelineControl;

export type PjskPresentationMode = "interactive" | "capture";

export type HarukiCameraControls = {
  readonly target: THREE.Vector3;
  enabled?: boolean;
  readonly minPolarAngle: number;
  readonly maxPolarAngle: number;
  update(): void;
  dispose(): void;
};

export type HarukiCameraControlsFactory = (options: {
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  target: THREE.Vector3;
  onChange: (target: THREE.Vector3) => void;
}) => HarukiCameraControls;

export type PjskEngineOptions = {
  container?: HTMLElement;
  canvas?: HTMLCanvasElement;
  // Ignored: the character is lit by the CostumeShop studio rig of the official programs. Kept for callers.
  initialLight?: PreviewLightState;
  presentationMode?: PjskPresentationMode;
  // "studio" (default) or "capture"; the former "costume-viewer", "costume-shop" and "default" are read as studio
  // (resolveCameraPreset).
  cameraPreset?: PjskCameraPresetName;
  // The studio preset's viewer layout: "archive" (default) or "costume-shop".
  studioLayout?: StudioViewerLayout;
  cameraProfile?: PjskCameraProfile;
  autoRender?: boolean;
  manageResize?: boolean;
  // Keep at least a device pixel per canvas pixel, including the existing oversampling.
  preserveCanvasResolution?: boolean;
  /** setViewportSize() is given in pixels of the canvas: neither the screen's pixel ratio nor a smallest size changes it. */
  exactCanvasSize?: boolean;
  /** The canvas covers what is behind it: nothing has to be blended with the page. */
  opaqueCanvas?: boolean;
  controlsFactory?: HarukiCameraControlsFactory;
  // Canvas background: "transparent" (default: alpha 0, for compositing elsewhere) or "archive" (the background inside
  // the character archive's costume viewer panel, costume_shop/archiveViewerBackground.ts).
  background?: HarukiBackgroundMode;
};

export type HarukiBackgroundMode = "transparent" | "archive";

export type Haruki3DEngineOptions = PjskEngineOptions;

export type HarukiRuntimePackageRequest = RuntimePackageLoadOptions & {
  content: HarukiCostumeShopContent;
};

export type HarukiRenderResult = {
  selection: CustomPartSelection;
  combinedCharacter: RuntimeCombinedCharacterAsset;
};

export type HarukiHeadOptionalRenderResult = {
  recipe: HarukiHeadOptionalRecipe;
  headOptional: RuntimeCombinedCharacterAsset;
};

export type CompositionMode = "pending" | "model_combine_setup";

export type CompositionStatus = {
  mode: CompositionMode;
  missingBodyBones: string[];
  missingHeadBones: string[];
};

type CombinedCharacterImportOptions = {
  disposeBeforeLoad?: boolean;
};


type LoadedPartResult = {
  root: THREE.Group;
  prefabSourceGraph: UnityPrefabSourceGraph;
  official: OfficialCharacter;
};

// CharacterModel.SetupHeadTransform (0x540DC04): FindDeep(first SkinnedMeshRenderer's rootBone, "Head").
function findOfficialHeadTransform(root: THREE.Object3D): THREE.Object3D | null {
  let rootBone: THREE.Object3D | null = null;
  root.traverse((node) => {
    const mesh = node as THREE.SkinnedMesh;
    if (!rootBone && mesh.isSkinnedMesh && mesh.userData.pjskNativeUnityMesh) {
      rootBone = (mesh.userData.pjskUnityRootBone as THREE.Object3D | null) ?? null;
    }
  });
  return rootBone ? (rootBone as THREE.Object3D).getObjectByName("Head") ?? null : null;
}

function collectMaterialTextures(
  value: unknown,
  textures: Set<THREE.Texture>,
  seen: Set<unknown> = new Set()
) {
  if (!value || typeof value !== "object" || seen.has(value)) {
    return;
  }
  seen.add(value);
  if (value instanceof THREE.Texture) {
    textures.add(value);
    return;
  }
  if (
    value instanceof THREE.Color ||
    value instanceof THREE.Vector2 ||
    value instanceof THREE.Vector3 ||
    value instanceof THREE.Vector4 ||
    value instanceof THREE.Matrix3 ||
    value instanceof THREE.Matrix4 ||
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer
  ) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectMaterialTextures(item, textures, seen);
    }
    return;
  }
  for (const item of Object.values(value as Record<string, unknown>)) {
    collectMaterialTextures(item, textures, seen);
  }
}

function disposeMaterial(
  material: THREE.Material | THREE.Material[],
  disposeTextures = true,
  preservedMaterials: ReadonlySet<THREE.Material> = new Set(),
  disposedTextures: Set<THREE.Texture> = new Set()
) {
  const materials = Array.isArray(material) ? material : [material];
  for (const item of materials) {
    if (preservedMaterials.has(item)) {
      continue;
    }
    if (disposeTextures) {
      const textures = new Set<THREE.Texture>();
      collectMaterialTextures(item, textures);
      for (const texture of textures) {
        if (!disposedTextures.has(texture)) {
          texture.dispose();
          disposedTextures.add(texture);
        }
      }
    }
    item.dispose();
  }
}

function disposeObjectResources(
  root: THREE.Object3D,
  preservedMaterials: ReadonlySet<THREE.Material> = new Set(),
  // Textures to keep (pre-seeded as already disposed).
  disposedTextures = new Set<THREE.Texture>()
) {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) {
      return;
    }
    if (
      mesh.geometry &&
      !mesh.userData.pjskOutlineShell &&
      !disposedGeometries.has(mesh.geometry)
    ) {
      mesh.geometry.dispose();
      disposedGeometries.add(mesh.geometry);
    }
    if (mesh.material) {
      disposeMaterial(mesh.material, true, preservedMaterials, disposedTextures);
    }
  });
}

function parseRuntimeRoleId(roleId: string): { characterId: number; unit: string | null } {
  const [rawCharacterId, ...unitParts] = roleId.split(":");
  const characterId = Number(rawCharacterId);
  if (!Number.isInteger(characterId) || characterId <= 0) {
    throw new Error(`Invalid roleId ${roleId}: expected "<characterId>:<unit>".`);
  }
  const unit = unitParts.length > 0
    ? unitParts.join(":").trim() || null
    : null;
  return { characterId, unit };
}

function supersededSelectionError() {
  const error = new Error("Custom part selection was superseded by a newer request.");
  error.name = "AbortError";
  return error;
}

export class Haruki3DEngine {
  private readonly container: HTMLElement | null;
  private readonly ownsCanvas: boolean;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: HarukiCameraControls | null;
  private readonly cameraTarget = new THREE.Vector3();
  private readonly autoRender: boolean;
  private readonly preserveCanvasResolution: boolean;
  private readonly exactCanvasSize: boolean;
  private readonly manageResize: boolean;
  private readonly clock = new THREE.Clock();
  private readonly textureLoader: RuntimeTextureLoader;
  private readonly characterRoot: THREE.Group;
  private readonly bodySlot: THREE.Group;
  private readonly headSlot: THREE.Group;
  private readonly sceneReference = new THREE.Group();
  private capturePresentationEnabled: boolean | null = null;
  private backgroundMode: HarukiBackgroundMode = "transparent";
  private archiveBackground: ArchiveViewerBackground | null = null;
  private archiveBackgroundBaseUrl: string | null = null;
  // The part worker of the host content being read (one at a time).
  private originalProvider: OriginalPartProvider | null = null;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private viewportPixelRatio = 0;
  private animationFrame = 0;
  private importRevision = 0;
  private customSelectionQueue: Promise<unknown> = Promise.resolve();
  private customSelectionGeneration = 0;
  private currentCompositionStatus: CompositionStatus = {
    mode: "pending",
    missingBodyBones: [],
    missingHeadBones: [],
  };
  // Original motion bundles (CharacterModelRenderStudio motion); persists across models like the game's
  // CharacterModel / MotionController, one per store.
  private costumeShopMotion: CostumeShopMotion | null = null;
  // Viewer controls (not game behaviour): pause and time scale of the CostumeShop motion.
  private costumeShopMotionPaused = false;
  // Role whose display motion plays (normalized runtime role id); null: the displayed character's own role.
  private costumeShopMotionRoleId: string | null = null;
  // Model3dMotionType of the played motion: Costume, Result (the Live result motion) or Preview.
  private costumeShopMotionType: HarukiMotionType = "costume";
  // The two above as of the last PlayMotion: a load that was superseded or failed set them without playing anything.
  private costumeShopPlayedMotion: string | null = null;
  // Tooling (not game behaviour): called right after the CostumeShop Animator writes the hierarchy each stepped frame.
  onCostumeShopAnimatorEvaluated: (() => void) | null = null;
  private costumeShopMotionSpeed = 1;
  private currentRuntimeExtension: unknown = null;
  private currentSpringRuntime: SpringRuntimeController | null = null;
  private currentExtraBoneRuntime: SekaiExtraBoneRuntime | null = null;
  private currentConstraintRuntime: UnityConstraintRuntime | null = null;
  private currentSpringTimelineControl: SpringTimelineControlState | null = null;
  private currentPrefabSourceGraph: UnityPrefabSourceGraph | null = null;
  private readonly studioLights = new CostumeShopRenderStudioLights();
  private officialCharacter: OfficialCharacter | null = null;
  // No Update phase has run since the last rendered frame.
  private officialUpdatePending = true;
  // The current frame's Update phase already ran (importCombinedCharacter, before precompiling).
  private officialUpdateDone = false;
  private partDisplay: HarukiPartDisplay = "all";
  // What the last load put in the space: a character, or only a head accessory (kind "head_optional" recipes).
  private currentModelKind: "none" | "character" | "head_optional" = "none";
  private currentHeadOptionalAssetId: string | null = null;
  // The head accessory taken off the character ("head_optional" display); it is taken on the first frame drawn after
  // the display or the model changes, with the model in its displayed pose.
  private readonly headOptionalStage = new HeadOptionalStage();
  private headOptionalStageDirty = true;
  private cameraClipBeforePartDisplay: { near: number; far: number } | null = null;
  private springRuntimeMode: SpringRuntimeMode = "unity-prefab";
  private characterModelScaleMeters = 1.6;
  private readonly tempVectorB = new THREE.Vector3();
  private currentCameraPreset: PjskCameraPreset = "studio";
  private studioLayout: StudioViewerLayout = "archive";
  private currentCameraProfile: PjskCameraProfile | null = null;
  private cameraRootYawDegrees = 0;
  // Host view framing (not the game's gestures): on the capture poses zoom divides the camera distance; on the studio's
  // archive layout zoom out runs along the game's zoom and zoom in moves closer (setStudioZoomFromFraming); heightOffset
  // lifts target and camera.
  private viewFraming = { zoom: 1, heightOffset: 0 };
  // Camera preset "studio": the studio camera (initialized like InitializeStudio, persists across models) and the
  // studio RenderTexture shown by the viewer's RawImages; the costume-shop layout adds the viewer's input.
  private readonly studioCamera = new ModelRenderStudioCamera();
  private readonly characterViewer = new UIParts3DCharacterViewer(this.studioCamera);
  private studioRenderTexture: THREE.WebGLRenderTarget | null = null;
  private viewerComposite: CostumeShopViewerComposite | null = null;
  private viewerCompositeTexture: THREE.Texture | null = null;
  // Studio archive layout: the supersampled texture shown as the archive viewer's centred square.
  private studioSupersampler: StudioSupersampler | null = null;
  // While an image is captured: where it goes and its layout (else the canvas).
  private captureOutput: { target: THREE.WebGLRenderTarget; layout: CostumeShopViewerLayout } | null = null;
  private detachViewerInput: (() => void) | null = null;
  private readonly drawingBufferSize = new THREE.Vector2();
  private cameraDebugChangeCallback: (() => void) | null = null;
  private currentLoadedRuntimePackage: RuntimePackageLoadResult | null = null;

  constructor(
    containerOrOptions: HTMLElement | PjskEngineOptions,
    initialLight?: PreviewLightState
  ) {
    const options =
      containerOrOptions instanceof HTMLElement
        ? { container: containerOrOptions, initialLight: initialLight! }
        : containerOrOptions;
    if (!options.container && !options.canvas) {
      throw new Error("Haruki 3D engine requires a container or canvas.");
    }
    this.container = options.container ?? null;
    this.ownsCanvas = options.canvas === undefined;
    this.autoRender = options.autoRender ?? true;
    this.preserveCanvasResolution = options.preserveCanvasResolution ?? false;
    this.exactCanvasSize = options.exactCanvasSize ?? false;
    this.manageResize = options.manageResize ?? options.canvas === undefined;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog("#7f8d95", 5.5, 15);

    const viewport = options.canvas ?? options.container!;
    const viewportMinimum = this.ownsCanvas ? 320 : 1;
    const width = Math.max(viewport.clientWidth, viewportMinimum);
    const height = Math.max(viewport.clientHeight, viewportMinimum);
    // Until the preset applies below.
    const initialCameraPose = getCostumeShopCameraPose("full-body");
    this.camera = new THREE.PerspectiveCamera(initialCameraPose.fov, width / height, 0.1, 100);
    this.camera.position.copy(initialCameraPose.position);

    this.renderer = new HarukiWebGLRenderer({
      antialias: false,
      stencil: true,
      canvas: options.canvas,
      // A transparent canvas (premultiplied, like the composited RawImages) unless a background is drawn.
      alpha: !options.opaqueCanvas,
      premultipliedAlpha: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClearStencil = true;
    this.backgroundMode = options.background ?? "transparent";
    const initialPreviewRatio = resolveSekaiPreviewPixelRatio(width, height, window.devicePixelRatio);
    const initialPixelRatio = this.exactCanvasSize ? 1 : this.preserveCanvasResolution ? Math.max(initialPreviewRatio, window.devicePixelRatio || 1) : initialPreviewRatio;
    this.renderer.setPixelRatio(initialPixelRatio);
    this.renderer.setSize(width, height, this.ownsCanvas);
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.viewportPixelRatio = initialPixelRatio;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    if (this.container && this.renderer.domElement.parentElement !== this.container) {
      this.container.appendChild(this.renderer.domElement);
    }

    this.cameraTarget.copy(initialCameraPose.target);
    if (options.controlsFactory) {
      this.controls = options.controlsFactory({
        camera: this.camera,
        canvas: this.renderer.domElement,
        target: this.cameraTarget,
        onChange: (target) => {
          this.cameraTarget.copy(target);
          this.cameraDebugChangeCallback?.();
        },
      });
      this.controls.update();
    } else {
      this.controls = null;
      this.camera.lookAt(this.cameraTarget);
    }

    this.textureLoader = new RuntimeTextureLoader(this.renderer);

    this.characterRoot = new THREE.Group();
    this.bodySlot = new THREE.Group();
    this.headSlot = new THREE.Group();
    this.characterRoot.add(this.bodySlot);
    this.characterRoot.add(this.headSlot);
    this.scene.add(this.characterRoot);
    this.scene.add(this.headOptionalStage.group);
    this.setPresentationMode(options.presentationMode ?? "interactive");
    this.studioCamera.initialize(COSTUME_SHOP_CAMERA_SETTING);
    this.applyCameraPreset(options.cameraPreset ?? "studio", options.cameraProfile, options.studioLayout);

    this.handleResize = this.handleResize.bind(this);
    if (this.manageResize) {
      window.addEventListener("resize", this.handleResize);
      this.handleResize();
    }
    if (this.autoRender) {
      this.render();
    }
  }

  async importCombinedCharacter(
    characterAsset: RuntimeCombinedCharacterAsset,
    options: CombinedCharacterImportOptions = {}
  ): Promise<void> {
    const revision = ++this.importRevision;
    if (options.disposeBeforeLoad) {
      this.releaseCurrentCharacterResources();
    }
    this.applyCostumeShopCharacterHeight(
      characterAsset.characterHeightMeters
    );
    const costumeShopMotion = this.costumeShopMotionForCurrentStore();
    const requestedMotion = this.costumeShopRequestedMotion();
    const [loaded, motionBundle] = await Promise.all([
      this.loadCombinedCharacterAsset(characterAsset),
      this.loadCostumeShopMotion(costumeShopMotion),
    ]);

    if (revision !== this.importRevision) {
      loaded.official.renderer.dispose();
      return;
    }

    this.retireCharacterSlot(this.bodySlot);
    this.retireCharacterSlot(this.headSlot);
    this.resetSlotParents();
    if (this.officialCharacter) this.retiredOfficialCharacters.push(this.officialCharacter);
    this.officialCharacter = loaded.official ?? null;
    this.officialUpdatePending = true;
    this.currentModelKind = "character";
    this.currentHeadOptionalAssetId = null;
    if (this.partDisplay === "all") {
      this.restoreCameraAfterHeadOptionalStage();
    }
    this.currentRuntimeExtension = characterAsset.runtimeExtension;
    this.currentSpringRuntime = null;
    this.currentExtraBoneRuntime = null;
    this.currentConstraintRuntime = null;
    this.currentPrefabSourceGraph = null;

    this.bodySlot.add(loaded.root);
    this.currentPrefabSourceGraph = loaded.prefabSourceGraph;
    applyUnityCharacterModelScale(
      loaded.prefabSourceGraph,
      this.characterModelScaleMeters
    );
    if (loaded.prefabSourceGraph.root !== loaded.root) {
      this.bodySlot.add(loaded.prefabSourceGraph.root);
    }
    this.prepareCombinedComposition();
    this.currentConstraintRuntime = createUnityPrefabConstraintRuntime(
      loaded.prefabSourceGraph,
      this.currentRuntimeExtension,
      this.characterModelScaleMeters
    );
    this.syncUnityPrefabSourceGraph();
    this.currentExtraBoneRuntime = SekaiExtraBoneRuntime.fromPjskRuntimeExtension(
      this.currentRuntimeExtension,
      loaded.prefabSourceGraph.root
    );
    this.currentSpringRuntime = this.createSpringRuntime(loaded.prefabSourceGraph.root);
    // ChangeModelCore: MotionController.Setup, then OnChangeModel -> PlayMotion in the same frame.
    costumeShopMotion.setupModel(
      this.costumeShopAnimatorRoot(loaded.prefabSourceGraph),
      (node) => this.costumeShopRenderedMeshes(loaded.prefabSourceGraph, node)
    );
    costumeShopMotion.playMotion(
      this.currentLoadedRuntimePackage?.wardrobe?.getActiveRoleId() ?? characterAsset.id,
      motionBundle
    );
    this.costumeShopPlayedMotion = requestedMotion;
    // The new model's first Update phase runs now (it fixes the material keywords: face shadow range, eye
    // closes, hair shadow) so every program variant of its first frame compiles asynchronously here instead of
    // stalling that frame; the next stepped frame skips its Update once, keeping one Update per frame.
    if (this.officialCharacter) {
      this.updateOfficialFrame(this.officialCharacter);
      this.officialCharacter.renderer.prepare(this.camera);
      this.officialUpdateDone = true;
    }
    // compile() walks the visible draws synchronously, so every program compiles (switching the part display later
    // never stalls a frame) before the part display filter hides the other parts.
    const compiled = this.renderer.compileAsync(this.scene, this.camera);
    this.headOptionalStageDirty = true;
    this.applyPartDisplayFilter();
    await compiled;
    this.disposeRetiredCharacters();
  }

  setCharacterYawDegrees(degrees: number) {
    const yaw = THREE.MathUtils.degToRad(Number.isFinite(degrees) ? degrees : 0);
    this.characterRoot.rotation.y = yaw;
    this.characterRoot.updateMatrixWorld(true);
    this.syncOfficialModelCombineSetup();
    this.characterRoot.updateMatrixWorld(true);
    // This API is an explicit model teleport, not a view drag. Drop the old
    // spring history so a caller cannot turn a static pose into fake inertia.
    this.resetCurrentSpringRuntimeState();
  }

  /**
   * CostumeShop view drag. The game rotates CameraRoot while the assembled
   * character remains in place; rotating characterRoot here makes authored
   * spring chains lag behind and looks like static hair/skirt bones are alive.
   */
  setViewYawDegrees(degrees: number) {
    this.cameraRootYawDegrees = Number.isFinite(degrees) ? degrees : 0;
    if (this.usesStudioCamera()) {
      // Host request (not a game gesture): sets CameraRoot to the mirrored yaw.
      this.studioCamera.cameraRootRotation = [...unityQuaternionEuler(0, -this.cameraRootYawDegrees, 0)];
      if (this.isArchiveViewer()) this.setStudioZoomFromFraming();
      this.applyStudioCamera();
      this.cameraDebugChangeCallback?.();
      return;
    }
    this.applyCameraPose(getCostumeShopCameraPose(this.currentCameraProfile ?? "full-body"), this.cameraRootYawDegrees);
    this.camera.updateProjectionMatrix();
    this.syncCameraTarget();
    this.cameraDebugChangeCallback?.();
  }

  // Host zoom (0.5..3): 1 keeps the view (the capture pose's distance, the studio's initial nearest zoom), 2 is twice as
  // close; on the studio's archive layout 0.5 is the game's farthest zoom.
  setViewZoom(zoom: number) {
    return this.setViewFraming({ ...this.viewFraming, zoom });
  }

  // Slides the camera and view up or down by metres: on the studio's archive layout within the game's vertical range
  // at the current zoom (viewHeightRange), on the capture poses within -0.5..0.8. -> the framing applied.
  setViewHeightOffset(metres: number) {
    return this.setViewFraming({ ...this.viewFraming, heightOffset: metres });
  }

  /**
   * The height offsets the view allows at `zoom`, in metres from the view's starting height (the game's top limit).
   * Studio archive layout, up to the game's nearest view (zoom 1 and below): the game's own range, the camera between
   * the bottom and top limits of its zoom (ModelRenderStudio: 0.4..1.25 at the nearest, closing to 0.85 at the
   * farthest, where the view does not move). Closer than that the frame is smaller, so both limits widen by the height
   * it lost: the frame's top and bottom edges reach as far as at the game's nearest view (above the head, below the
   * feet) and no further. Capture poses: -0.5..0.8.
   */
  viewHeightRange(zoom = this.viewFraming.zoom): { min: number; max: number } {
    return this.isArchiveViewer() ? studioViewHeightRange(zoom) : { min: -0.5, max: 0.8 };
  }

  getViewFraming() {
    return { ...this.viewFraming };
  }

  private setViewFraming(framing: { zoom: number; heightOffset: number }) {
    const zoom = THREE.MathUtils.clamp(Number.isFinite(framing.zoom) ? framing.zoom : 1, 0.5, 3);
    const range = this.viewHeightRange(zoom);
    this.viewFraming = {
      zoom,
      heightOffset: THREE.MathUtils.clamp(Number.isFinite(framing.heightOffset) ? framing.heightOffset : 0, range.min, range.max),
    };
    this.setViewYawDegrees(this.cameraRootYawDegrees);
    return this.getViewFraming();
  }

  // A default / capture camera pose at yaw zero, framed (viewFraming), then turned like the game's CameraRoot: the
  // whole rig (camera and target) rotates about the vertical axis through the origin, where the character stands and
  // CameraRoot sits (ModelRenderStudioBase.Rotate), the same rotation the studio lights follow (cameraRootRotation).
  private applyCameraPose(pose: { target: THREE.Vector3; position: THREE.Vector3; fov: number }, yawDegrees: number) {
    const yaw = THREE.MathUtils.degToRad(yawDegrees);
    const offset = pose.position.clone().sub(pose.target).divideScalar(this.viewFraming.zoom);
    const target = pose.target.clone();
    target.y += this.viewFraming.heightOffset;
    const position = target.clone().add(offset).applyAxisAngle(COSTUME_SHOP_CAMERA_ROOT_AXIS, yaw);
    target.applyAxisAngle(COSTUME_SHOP_CAMERA_ROOT_AXIS, yaw);
    this.setCameraTarget(target);
    this.camera.position.copy(position);
    this.camera.fov = pose.fov;
  }

  private resetCurrentSpringRuntimeState() {
    this.currentSpringRuntime?.resetStateToCurrentPose();
  }

  private isSpringRuntimeEnabled(): boolean {
    return this.springRuntimeMode !== "off";
  }

  private createSpringRuntime(root: THREE.Object3D): SpringRuntimeController | null {
    // Runtime ownership follows the assembled character, not the UI on/off
    // toggle. This preserves the setup-time initial rotations, axes and lengths
    // exactly as CharacterModel.SetupSpringBone does in Unity.
    const runtime = UnityPrefabSpringRuntime.fromPjskRuntimeExtension(
      this.currentRuntimeExtension,
      root
    );
    if (runtime && this.currentSpringTimelineControl) {
      runtime.setTimelineControl(this.currentSpringTimelineControl);
    }
    return runtime;
  }

  setPresentationMode(mode: PjskPresentationMode) {
    this.setCapturePresentation(mode === "capture");
  }

  setCapturePresentation(enabled: boolean) {
    if (this.capturePresentationEnabled === enabled) {
      if (enabled) {
        this.handleResize();
      }
      return;
    }
    this.capturePresentationEnabled = enabled;
    if (enabled) {
      this.scene.fog = null;
      this.sceneReference.visible = false;
      this.handleResize();
      return;
    }
    this.scene.fog = new THREE.Fog("#7f8d95", 5.5, 15);
    this.sceneReference.visible = false;
  }

  private stepCharacterDynamics(delta: number, advanceAnimation: boolean) {
    const stepDelta = Math.max(0, delta);
    const costumeShopMotion = this.costumeShopMotion;
    // MV has a separate Animator graph. Only the authored face curves can write the singing mouth.
    const advance = advanceAnimation && !this.costumeShopMotionPaused;
    if (costumeShopMotion && advance) {
      const animationDelta = stepDelta * this.costumeShopMotionSpeed;
      // MonoBehaviour.Update (PlayableAnimator), then the Animator.
      costumeShopMotion.update(animationDelta);
      costumeShopMotion.evaluate(animationDelta);
      this.onCostumeShopAnimatorEvaluated?.();
    }
    this.syncOfficialModelCombineSetup();
    this.currentExtraBoneRuntime?.update();
    if (this.isSpringRuntimeEnabled()) {
      if (costumeShopMotion?.takeCalmDown()) {
        // CharacterModel.CalmDownSpringBone: FindSpringBones(true), UpdateForceProviders, then UpdateDynamics
        // force_update_spring_bone_frame_count (master: 60) times on every manager. The runtime's update is
        // UpdateDynamics plus WindVolumeOneSelf / automaticUpdates handling; across the 243 local character bundles
        // no SekaiSpringBone is inactive, every SpringManager has automaticUpdates and no wind or force provider
        // exists, so the two coincide for CostumeShop.
        this.currentSpringRuntime?.settleCurrentPose(COSTUME_SHOP_FORCE_UPDATE_SPRING_BONE_FRAME, stepDelta);
      }
      this.currentSpringRuntime?.update(stepDelta);
    } else {
      this.currentSpringRuntime?.resetPose();
    }
    if (costumeShopMotion && advance) {
      costumeShopMotion.lateUpdate();
    }
  }

  private costumeShopMotionForCurrentStore() {
    const provider = this.originalProvider;
    if (!provider) {
      throw new Error("Original motion needs the loaded content.");
    }
    this.costumeShopMotion ??= new CostumeShopMotion(provider);
    return this.costumeShopMotion;
  }

  // The part worker of a host content (shared with other kernels and listRoleParts on the same content object): a new
  // content replaces everything read from the previous one.
  private providerFor(content: HarukiCostumeShopContent) {
    if (!content || typeof content.provideBundle !== "function" || typeof content.provideMasterData !== "function") {
      throw new Error("content (assetBundleInfo, provideBundle, provideMasterData) is required to load a render recipe.");
    }
    if (this.originalProvider?.content !== content) {
      if (this.originalProvider) {
        this.releaseCurrentCharacterResources();
        this.currentLoadedRuntimePackage = null;
        this.costumeShopMotion = null;
      }
      this.originalProvider = originalPartProviderFor(content);
    }
    return this.originalProvider;
  }

  // The body prefab root carries the Animator (GetComponentInChildren<Animator> on the CharacterModel).
  private costumeShopAnimatorRoot(graph: UnityPrefabSourceGraph) {
    const root = graph.root.children.find((child) => child.name === "body");
    if (!root) {
      throw new Error("The composed character has no body prefab root.");
    }
    return root;
  }

  private costumeShopRenderedMeshes(graph: UnityPrefabSourceGraph, node: THREE.Object3D) {
    return rendererMorphMeshes(node, graph.meshCarrierBindings);
  }

  // PlayMotionCore's bundle (GetModel3DMotionBundleName, loaded): the recipe's motionType of the motion role's
  // MasterGameCharacterUnit, else of the displayed role's.
  private loadCostumeShopMotion(costumeShopMotion: CostumeShopMotion) {
    const roleId = this.costumeShopMotionRoleId ?? this.currentLoadedRuntimePackage?.wardrobe?.getActiveRoleId() ?? null;
    if (!roleId) {
      throw new Error("Original motion needs the loaded part store.");
    }
    const role = parseRuntimeRoleId(roleId);
    return costumeShopMotion.loadMotion(role.characterId, role.unit, this.costumeShopMotionType);
  }

  private costumeShopRequestedMotion() {
    return `${this.costumeShopMotionRoleId ?? ""}|${this.costumeShopMotionType}`;
  }

  // A motion-role change on the current model: PlayMotion with the new bundle (PlayMotionCore restarts FACIAL and
  // MOTION with fade 0 when the bundle differs, and calms the spring bones down).
  private async applyCostumeShopMotionRole(characterAsset: RuntimeCombinedCharacterAsset) {
    const costumeShopMotion = this.costumeShopMotion;
    if (!costumeShopMotion?.active) return;
    const requestedMotion = this.costumeShopRequestedMotion();
    const motionBundle = await this.loadCostumeShopMotion(costumeShopMotion);
    costumeShopMotion.playMotion(
      this.currentLoadedRuntimePackage?.wardrobe?.getActiveRoleId() ?? characterAsset.id,
      motionBundle
    );
    this.costumeShopPlayedMotion = requestedMotion;
  }

  private stepFrame(delta: number, advanceAnimation: boolean) {
    if (this.isShopViewer()) {
      // EventSystem.Update and EventSystemGestureListener.Update move the studio camera before the frame's other
      // Updates (the studio lights read CameraRoot).
      this.characterViewer.update(this.costumeShopViewerLayout(), this.officialCharacter !== null);
      this.applyStudioCamera();
    }
    if (this.officialCharacter && !this.officialUpdateDone) {
      this.updateOfficialFrame(this.officialCharacter);
    }
    this.officialUpdateDone = false;
    this.stepCharacterDynamics(delta, advanceAnimation);
    if (advanceAnimation) this.archiveBackground?.step(Math.max(0, delta));
  }

  // The canvas background. "archive" loads ui/archive-background/* from the content's archiveBackgroundBaseUrl (the
  // given content, else the loaded one); until it has loaded, and for "transparent", the canvas clears to alpha 0.
  async setBackgroundMode(mode: HarukiBackgroundMode, content?: HarukiCostumeShopContent) {
    this.backgroundMode = mode;
    if (mode !== "archive") return;
    const baseUrl = (content ?? this.originalProvider?.content)?.archiveBackgroundBaseUrl ?? null;
    if (!baseUrl) throw new Error("The archive background needs content.archiveBackgroundBaseUrl.");
    if (this.archiveBackground && this.archiveBackgroundBaseUrl === baseUrl) return;
    const textures = await loadArchiveViewerBackgroundTextures(new URL(baseUrl, globalThis.location?.href).toString());
    this.archiveBackground?.dispose();
    this.archiveBackground = new ArchiveViewerBackground(textures);
    this.archiveBackgroundBaseUrl = baseUrl;
  }

  private drawsArchiveBackground() {
    return this.backgroundMode === "archive" && this.archiveBackground !== null;
  }


  waitForPostProcessorReady() {
    return Promise.resolve();
  }

  setViewportSize(width: number, height: number) {
    const viewportMinimum = this.ownsCanvas ? 320 : 1;
    const nextWidth = Math.max(Math.trunc(width) || 0, viewportMinimum);
    const nextHeight = Math.max(Math.trunc(height) || 0, viewportMinimum);
    const nextPixelRatio = this.resolvePixelRatio(nextWidth, nextHeight);
    if (
      this.viewportWidth === nextWidth &&
      this.viewportHeight === nextHeight &&
      this.viewportPixelRatio === nextPixelRatio
    ) {
      return;
    }
    if (!this.usesStudioCamera()) {
      this.camera.aspect = nextWidth / nextHeight;
      this.camera.updateProjectionMatrix();
    }
    this.renderer.setPixelRatio(nextPixelRatio);
    this.renderer.setSize(nextWidth, nextHeight, this.ownsCanvas);
    this.viewportWidth = nextWidth;
    this.viewportHeight = nextHeight;
    this.viewportPixelRatio = nextPixelRatio;
  }

  /**
   * "head_optional": take the separately mounted head accessory off the character and put it in the space on its own,
   * its bounding-sphere center at the world origin, with the orientation it had on the character in the displayed
   * pose. The rest of the character is not drawn and no longer moves the accessory (its own spring bones still
   * run); the camera frames it on the current view yaw (setViewYawDegrees / the viewer drag orbit it; the CostumeShop
   * viewer's zoom does not apply). Nothing is drawn when the loaded recipe has no head accessory.
   * "all": the accessory goes back on the head and the camera preset's own framing returns. The display is kept
   * across loads.
   */
  setPartDisplay(display: HarukiPartDisplay) {
    assertHarukiPartDisplay(display);
    if (display === this.partDisplay) return;
    this.partDisplay = display;
    this.headOptionalStageDirty = true;
    if (display === "all" && this.currentModelKind !== "head_optional") {
      this.reattachHeadOptional();
      this.restoreCameraAfterHeadOptionalStage();
    }
    this.applyPartDisplayFilter();
  }

  private applyPartDisplayFilter() {
    this.officialCharacter?.renderer.setSourceFilter(
      this.partDisplay === "head_optional" ? (source) => isHeadOptionalMesh(source.mesh) : null
    );
  }

  // The camera preset's own framing and clip planes, after the head accessory framing.
  private restoreCameraAfterHeadOptionalStage() {
    const clip = this.cameraClipBeforePartDisplay;
    if (!clip) return;
    this.cameraClipBeforePartDisplay = null;
    this.camera.near = clip.near;
    this.camera.far = clip.far;
    this.applyCameraPreset(this.currentCameraPreset, this.currentCameraProfile ?? undefined);
  }

  private reattachHeadOptional() {
    if (!this.headOptionalStage.root) return;
    this.headOptionalStage.reattach();
    this.characterRoot.updateMatrixWorld(true);
    this.resetCurrentSpringRuntimeState();
  }

  private stageHeadOptional() {
    this.cameraClipBeforePartDisplay ??= { near: this.camera.near, far: this.camera.far };
    if (this.headOptionalStageDirty) {
      this.headOptionalStageDirty = false;
      if (this.headOptionalStage.detach(this.characterRoot)) {
        // The accessory jumped from the head to the origin: its spring bones start again from rest.
        this.resetCurrentSpringRuntimeState();
      }
    }
    if (!this.headOptionalStage.root) return;
    const radius = this.headOptionalStage.radius;
    const viewYawDegrees = this.usesStudioCamera()
      ? this.studioCameraState().cameraRootYawDegrees
      : this.cameraRootYawDegrees;
    const pose = headOptionalCameraPose(
      HEAD_OPTIONAL_STAGE_CENTER,
      radius,
      viewYawDegrees,
      this.camera.fov,
      this.camera.aspect,
      this.tempVectorB
    );
    // The view framing applies as on the character: zoom brings the camera closer, and the height offset (metres at
    // the character's view distance) moves the view by the same share of the frame, scaled by the two distances.
    const lift = this.viewFraming.heightOffset * (pose.distance / this.characterViewDistance());
    const distance = pose.distance / this.viewFraming.zoom;
    const target = new THREE.Vector3(0, lift, 0).add(pose.target);
    this.camera.position.copy(pose.position).sub(pose.target).divideScalar(this.viewFraming.zoom).add(target);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(target);
    this.camera.near = Math.max(0.001, (distance - radius * 2) * 0.5);
    this.camera.far = distance + radius * 4 + 1;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  renderFrame() {
    if (this.partDisplay === "head_optional" || this.currentModelKind === "head_optional") {
      this.stageHeadOptional();
    }
    if (this.officialCharacter) {
      if (this.officialUpdatePending) {
        // Rendered without a stepped frame: Unity still runs the Update phase before the first render.
        this.updateOfficialFrame(this.officialCharacter);
      }
      this.prepareOfficialFrame(this.officialCharacter);
    }
    if (this.usesStudioCamera() && this.viewerComposite) {
      this.renderStudioViewer(this.viewerComposite, this.captureOutput);
      return;
    }
    if (this.drawsArchiveBackground()) {
      this.archiveBackground!.render(this.renderer, this.costumeShopViewerLayout());
      const autoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.clearStencil();
      this.renderer.render(this.scene, this.camera);
      this.renderer.autoClear = autoClear;
      return;
    }
    this.renderer.render(this.scene, this.camera);
  }

  // The studio camera renders into its RenderTexture (clear (0, 0, 0, 0), no background), then the screen draws the
  // viewer's RawImages over its background. "costume-viewer" renders the texture supersampled and box-filters it to
  // the ModelTexture's pixels first.
  // `output`: a capture's off-screen image and its layout instead of the canvas.
  private renderStudioViewer(
    composite: CostumeShopViewerComposite,
    output: { target: THREE.WebGLRenderTarget; layout: CostumeShopViewerLayout } | null = null
  ) {
    const layout = output?.layout ?? this.viewerLayout();
    const supersampler = this.isArchiveViewer() ? this.studioSupersampler : null;
    if (supersampler) {
      supersampler.resize(layout.modelTexture.height, output ? this.renderer.capabilities.maxTextureSize : undefined);
    }
    const target = supersampler?.studioTarget ?? this.studioRenderTexture;
    if (!target) return;
    const background = this.scene.background;
    const clearColor = this.renderer.getClearColor(new THREE.Color());
    const clearAlpha = this.renderer.getClearAlpha();
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    supersampler?.downsample(this.renderer);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(clearColor, clearAlpha);
    this.scene.background = background;
    const into = output?.target ?? null;
    if (this.drawsArchiveBackground()) {
      // Centred on the character: the ModelTexture rect's centre.
      this.archiveBackground!.render(this.renderer, layout, layout.modelTexture.x + layout.modelTexture.width * 0.5, into);
      composite.render(this.renderer, layout, null, false, into);
    } else {
      composite.render(this.renderer, layout, background, true, into);
    }
    if (into) this.renderer.setRenderTarget(null);
  }

  /**
   * The archive viewer's current frame as a PNG, rendered off screen `height` pixels high (default 2048, at most the
   * GPU's texture size; the width follows the canvas): the character square supersampled as on screen, the background
   * as set (transparent stays transparent). The canvas is not touched; its next frame renders as before.
   */
  async captureImage(options: { height?: number } = {}): Promise<Blob> {
    const composite = this.viewerComposite;
    if (!this.isArchiveViewer() || !composite) throw new Error("captureImage needs the studio archive viewer");
    const maxSize = this.renderer.capabilities.maxTextureSize;
    const requested = Number.isFinite(options.height) ? Math.round(options.height!) : 2048;
    const height = THREE.MathUtils.clamp(requested, 256, Math.min(4096, maxSize));
    const canvas = this.renderer.getDrawingBufferSize(this.drawingBufferSize);
    const width = Math.min(maxSize, Math.max(1, Math.round((height * canvas.x) / Math.max(1, canvas.y))));
    const target = new THREE.WebGLRenderTarget(width, height, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: true,
      generateMipmaps: false,
      colorSpace: THREE.NoColorSpace,
    });
    const pixels = new Uint8Array(width * height * 4);
    try {
      const layout = archiveCostumeViewerLayout(width, height);
      this.captureOutput = { target, layout };
      this.renderFrame();
      this.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    } finally {
      this.captureOutput = null;
      target.dispose();
      // The canvas frame at its own size again (supersampler).
      this.renderFrame();
    }
    return encodePng(flipAndUnpremultiply(pixels, width, height), width, height);
  }

  private costumeShopViewerLayout() {
    const size = this.renderer.getDrawingBufferSize(this.drawingBufferSize);
    return costumeShopViewerLayout(size.x, size.y);
  }

  // The viewer's layout on the canvas: the archive viewer's centred square, or the CostumeShop screen's.
  private viewerLayout() {
    if (!this.isArchiveViewer()) return this.costumeShopViewerLayout();
    const size = this.renderer.getDrawingBufferSize(this.drawingBufferSize);
    return archiveCostumeViewerLayout(size.x, size.y);
  }

  // Studio archive layout: the host's zoom out (1 down to 0.5) runs along the game's own zoom, from its initial nearest view
  // (z NearZ, y at the top limit) to its farthest (z FarZ, y between the far limits: the whole character), so the
  // camera height follows as in the game; 1 and above keep the nearest view.
  private setStudioZoomFromFraming() {
    const zoom = this.viewFraming.zoom;
    const ratio = zoom >= 1 ? 0 : Math.min(1, 1 / zoom - 1);
    const studio = this.studioCamera;
    studio.zoomValue = 0;
    studio.zoom(ratio * COSTUME_SHOP_CAMERA_SETTING.zoomDuration, 1, true);
  }

  private usesStudioCamera() {
    return this.currentCameraPreset === "studio";
  }

  private isArchiveViewer() {
    return this.currentCameraPreset === "studio" && this.studioLayout === "archive";
  }

  private isShopViewer() {
    return this.currentCameraPreset === "studio" && this.studioLayout === "costume-shop";
  }

  // The character view's camera distance: the studio camera's from the CameraRoot axis, else the capture pose's.
  private characterViewDistance() {
    if (this.usesStudioCamera()) return this.studioCamera.cameraLocalPosition[2];
    const pose = getCostumeShopCameraPose(this.currentCameraProfile ?? "full-body");
    return pose.position.distanceTo(pose.target);
  }

  // Studio archive layout: the canvas buffer is its device pixels (the viewer's texture is supersampled to them); the
  // others keep the game's render height.
  private resolvePixelRatio(width: number, height: number) {
    if (this.exactCanvasSize) return 1;
    if (this.isArchiveViewer()) {
      return Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
    }
    const previewRatio = resolveSekaiPreviewPixelRatio(width, height, window.devicePixelRatio);
    return this.preserveCanvasResolution ? Math.max(previewRatio, window.devicePixelRatio || 1) : previewRatio;
  }

  private applyPixelRatio() {
    const next = this.resolvePixelRatio(this.viewportWidth, this.viewportHeight);
    if (next === this.viewportPixelRatio) return;
    this.renderer.setPixelRatio(next);
    this.renderer.setSize(this.viewportWidth, this.viewportHeight, this.ownsCanvas);
    this.viewportPixelRatio = next;
  }

  // Render camera pose from the studio (Unity space; the engine mirrors X).
  private applyStudioCamera() {
    const studio = this.studioCamera;
    const position = studio.cameraWorldPosition();
    const rotation = studio.cameraWorldRotation();
    this.camera.position.set(-position[0], position[1], position[2]);
    this.camera.quaternion.set(rotation[0], -rotation[1], -rotation[2], rotation[3]).multiply(CAMERA_HALF_TURN);
    this.camera.fov = studio.fieldOfView;
    this.camera.aspect = MODEL_RENDER_STUDIO_CAMERA.textureWidth / MODEL_RENDER_STUDIO_CAMERA.textureHeight;
    this.camera.near = MODEL_RENDER_STUDIO_CAMERA.nearClipPlane;
    this.camera.far = MODEL_RENDER_STUDIO_CAMERA.farClipPlane;
    // The level view crosses the CameraRoot axis at the camera height.
    this.cameraTarget.set(0, studio.cameraLocalPosition[1], 0);
    if (this.isArchiveViewer()) {
      // Host framing past the game's nearest view (zoom over 1, see setStudioZoomFromFraming): the camera moves on
      // towards the CameraRoot axis; the height offset lifts camera and view.
      const { zoom, heightOffset } = this.viewFraming;
      const dolly = Math.max(1, zoom);
      this.camera.position.x /= dolly;
      this.camera.position.z /= dolly;
      this.camera.position.y += heightOffset;
      this.cameraTarget.y += heightOffset;
    }
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private studioCameraState() {
    const studio = this.studioCamera;
    const [x, y, z, w] = studio.cameraRootRotation;
    return {
      cameraRootYawDegrees: -THREE.MathUtils.radToDeg(Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + x * x))),
      zoomValue: studio.zoomValue,
      zoomMoveValue: studio.zoomMoveValue,
      zoomRatio: studio.zoomDurationRatio,
      localCameraPosition: new THREE.Vector3(...studio.cameraLocalPosition),
      localCameraRotationYDegrees: 180,
    };
  }

  // Layout "costume-shop": the game's 1024 x 1024 RenderTexture and the viewer's input; "archive": the supersampled
  // texture, the host's input.
  private enterStudioViewer(layout: StudioViewerLayout) {
    let texture: THREE.Texture;
    if (layout === "archive") {
      this.studioSupersampler ??= new StudioSupersampler();
      texture = this.studioSupersampler.output.texture;
    } else {
      this.studioRenderTexture ??= createStudioRenderTexture();
      texture = this.studioRenderTexture.texture;
    }
    if (this.viewerCompositeTexture !== texture) {
      this.viewerComposite?.dispose();
      // Host choice: the archive viewer is drawn without the ShadowTexture (its 10 % tint reads heavy on the light
      // archive background); the CostumeShop viewer keeps it.
      this.viewerComposite = new CostumeShopViewerComposite(texture, layout !== "archive");
      this.viewerCompositeTexture = texture;
    }
    if (this.controls) this.controls.enabled = false;
    if (layout === "costume-shop") {
      if (!this.detachViewerInput) this.detachViewerInput = this.attachViewerInput();
    } else {
      this.detachViewerInput?.();
      this.detachViewerInput = null;
    }
  }

  private leaveCostumeShopViewer() {
    this.detachViewerInput?.();
    this.detachViewerInput = null;
    if (this.controls) this.controls.enabled = true;
    this.camera.near = 0.1;
    this.camera.far = 100;
    const size = this.renderer.getSize(this.drawingBufferSize);
    this.camera.aspect = size.x / size.y;
    this.camera.updateProjectionMatrix();
  }

  // Pointer input as Unity touches (screen pixels of the drawing buffer, origin bottom-left). Mouse: the primary button.
  private attachViewerInput() {
    const canvas = this.renderer.domElement;
    if (typeof canvas.addEventListener !== "function") return null;
    const toScreen = (event: PointerEvent): [number, number] => {
      const rect = canvas.getBoundingClientRect();
      const size = this.renderer.getDrawingBufferSize(this.drawingBufferSize);
      return [
        ((event.clientX - rect.left) * size.x) / rect.width,
        ((rect.bottom - event.clientY) * size.y) / rect.height,
      ];
    };
    const primary = (event: PointerEvent) => event.pointerType !== "mouse" || event.button === 0;
    const down = (event: PointerEvent) => {
      if (!primary(event)) return;
      canvas.setPointerCapture?.(event.pointerId);
      this.costumeShopViewerTouch("began", event.pointerId, ...toScreen(event));
    };
    const move = (event: PointerEvent) => this.costumeShopViewerTouch("moved", event.pointerId, ...toScreen(event));
    const up = (event: PointerEvent) => {
      if (!primary(event)) return;
      this.costumeShopViewerTouch("ended", event.pointerId, ...toScreen(event));
    };
    const cancel = (event: PointerEvent) => this.costumeShopViewerTouch("ended", event.pointerId, ...toScreen(event));
    const touchAction = canvas.style.touchAction;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", cancel);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.style.touchAction = touchAction;
    };
  }

  // Touch input for the CostumeShop viewer in Unity screen pixels (drawing buffer, origin bottom-left); it is processed
  // at the start of the next stepped frame.
  costumeShopViewerTouch(phase: "began" | "moved" | "ended", id: number, x: number, y: number) {
    if (phase === "began") this.characterViewer.touchBegan(id, x, y);
    else if (phase === "moved") this.characterViewer.touchMoved(id, x, y);
    else this.characterViewer.touchEnded(id, x, y);
  }

  // The Update phase of one CostumeShop frame (MonoBehaviour.Update runs before the Animator, so it reads the previous
  // frame's pose and blend shapes): the studio lights (children of CameraRoot; the engine's yaw about +Y is the
  // mirrored Unity yaw), CharacterModel.Update and SekaiCharacterEye.Update (disjoint material properties).
  private updateOfficialFrame(official: OfficialCharacter) {
    this.officialUpdatePending = false;
    this.studioLights.setCameraRoot(this.cameraRootRotation(), [0, 0, 0]);
    this.studioLights.update();
    official.model.update();
    official.eye?.update();
  }

  private cameraRootRotation(): UnityQuaternion {
    return this.usesStudioCamera()
      ? this.studioCamera.cameraRootRotation
      : unityQuaternionEuler(0, -this.cameraRootYawDegrees, 0);
  }

  // Rendering: the outline pass globals (SekaiCharacterOutlineFeature, BeforeRendering) and the feature draw order.
  private prepareOfficialFrame(official: OfficialCharacter) {
    this.camera.updateMatrixWorld();
    updateSekaiCharacterOutline(this.studioLights.globals, this.camera.fov);
    official.renderer.prepare(this.camera);
    this.officialUpdatePending = true;
  }

  stepRuntimeFrame(
    delta: number,
    options: { advanceAnimation?: boolean; elapsedTime?: number } = {}
  ) {
    this.stepFrame(delta, options.advanceAnimation ?? true);
  }

  async loadRuntimePackage(
    request: HarukiRuntimePackageRequest
  ): Promise<RuntimePackageLoadResult> {
    const previousRoleId = this.currentLoadedRuntimePackage?.wardrobe?.getActiveRoleId() ?? null;
    const nextRoleId = request.roleId ?? null;
    if (previousRoleId && nextRoleId && previousRoleId !== nextRoleId) {
      this.releaseCurrentCharacterResources();
      this.currentLoadedRuntimePackage = null;
    }
    const loaded = await loadRuntimePackage(this.providerFor(request.content), request);
    this.currentLoadedRuntimePackage = loaded;
    if (!loaded.combinedCharacter) {
      return loaded;
    }
    // CharacterModelRenderStudio: the motion starts with the model (PlayMotion in importCombinedCharacter).
    await this.importCombinedCharacter(loaded.combinedCharacter);
    return loaded;
  }

  async loadRenderRecipe(recipe: HarukiRuntimeRenderRecipe): Promise<HarukiRenderResult>;
  async loadRenderRecipe(
    recipe: HarukiHeadOptionalRecipe & { content: HarukiCostumeShopContent }
  ): Promise<HarukiHeadOptionalRenderResult>;
  async loadRenderRecipe(
    recipe: HarukiRuntimeRenderRecipe | (HarukiHeadOptionalRecipe & { content: HarukiCostumeShopContent })
  ): Promise<HarukiRenderResult | HarukiHeadOptionalRenderResult>;
  async loadRenderRecipe(
    recipe: HarukiRuntimeRenderRecipe | (HarukiHeadOptionalRecipe & { content: HarukiCostumeShopContent })
  ): Promise<HarukiRenderResult | HarukiHeadOptionalRenderResult> {
    if (isHarukiHeadOptionalRecipe(recipe)) {
      return this.enqueueCustomSelectionMutation((isLatest) =>
        this.loadHeadOptionalRecipeInternal(recipe, isLatest)
      );
    }
    return this.enqueueCustomSelectionMutation((isLatest) =>
      this.loadRenderRecipeInternal(recipe, isLatest)
    );
  }

  // Only the head accessory: the role's part registry, then that one head_optional bundle (no body, face, hair or
  // motion), put in the space on its own and framed like the "head_optional" part display.
  private async loadHeadOptionalRecipeInternal(
    recipe: HarukiHeadOptionalRecipe & { content: HarukiCostumeShopContent },
    isLatest: () => boolean
  ): Promise<HarukiHeadOptionalRenderResult> {
    const provider = this.providerFor(recipe.content);
    const normalized = normalizeHarukiHeadOptionalRecipe(recipe);
    const requestedRole = parseRuntimeRoleId(normalized.roleId);
    const nextRoleId = runtimeRoleId(requestedRole.characterId, requestedRole.unit);
    const currentPackage = this.currentLoadedRuntimePackage;
    if (
      !currentPackage?.wardrobe ||
      currentPackage.partSet?.contentId !== provider.id ||
      currentPackage.wardrobe.getActiveRoleId() !== nextRoleId
    ) {
      await this.loadRuntimePackage({ content: recipe.content, roleId: nextRoleId, deferDefaultSelection: true });
    }
    const wardrobe = this.currentLoadedRuntimePackage?.wardrobe;
    const partSet = wardrobe?.getPartPackageSet();
    if (!wardrobe || !partSet) {
      throw new Error("No custom part package is loaded.");
    }
    if (wardrobe.getActiveRoleId() !== nextRoleId) {
      wardrobe.selectRole(requestedRole.characterId, requestedRole.unit);
    }
    const entry = resolveOptionalHeadRegistryEntry(partSet, {
      characterId: requestedRole.characterId,
      unit: requestedRole.unit,
      bodyCostume3dId: 0,
      headCostume3dId: 0,
      hairCostume3dId: 0,
      headOptionalCostume3dId: normalized.headOptionalCostume3dId,
    })!;
    const runtime = await loadPartRuntimePackage(provider, partSet, entry);
    if (!isLatest()) {
      throw supersededSelectionError();
    }
    const role = partSet.role && runtimeRoleId(partSet.role.characterId, partSet.role.unit) === nextRoleId
      ? partSet.role
      : null;
    if (!role) {
      throw new Error(`The part set has no role ${nextRoleId}.`);
    }
    const headOptional = composeHeadOptionalOnlyAsset({ runtime, role });
    if (this.currentModelKind !== "head_optional" || this.currentHeadOptionalAssetId !== headOptional.id) {
      await this.importHeadOptionalOnly(headOptional);
    }
    keepPartPackages(partSet, [entry.packagePath]);
    return { recipe: normalized, headOptional };
  }

  private async importHeadOptionalOnly(asset: RuntimeCombinedCharacterAsset) {
    const revision = ++this.importRevision;
    this.applyCostumeShopCharacterHeight(asset.characterHeightMeters);
    const graph = buildUnityPartPrefabSourceGraph(asset.runtimeExtension);
    if (!graph) {
      throw new Error("The head accessory has no prefab graph.");
    }
    const nativeResult = installUnityRuntimeNativeMeshes(graph, asset.runtimeExtension);
    if (nativeResult.error) {
      throw new Error(nativeResult.error);
    }
    // The size it has on the character (CharacterModel PositionNote scale); the camera frames it either way.
    graph.root.scale.setScalar(this.characterModelScaleMeters);
    graph.root.updateMatrixWorld(true);
    const official = await installOfficialCharacter({
      root: graph.root,
      materialSlots: asset.materialSlots,
      characterId: asset.characterId,
      textureLoader: this.textureLoader,
      globals: this.studioLights.globals,
      directionalLight: this.studioLights.directional,
      headBone: () => null,
      transformByPathId: (pathId) => graph.nodeByPathId.get(pathId) ?? null,
      runtimeExtension: asset.runtimeExtension,
      skinColors: asset.skinColors ?? HEAD_OPTIONAL_DEFAULT_SKIN_COLORS,
    });
    if (revision !== this.importRevision) {
      official.renderer.dispose();
      return;
    }

    this.retireCharacterSlot(this.bodySlot);
    this.retireCharacterSlot(this.headSlot);
    this.resetSlotParents();
    if (this.officialCharacter) this.retiredOfficialCharacters.push(this.officialCharacter);
    this.officialCharacter = official;
    this.officialUpdatePending = true;
    this.currentRuntimeExtension = asset.runtimeExtension;
    this.currentSpringRuntime = null;
    this.currentExtraBoneRuntime = null;
    this.currentConstraintRuntime = null;
    // No CharacterModel hierarchy (PositionNote, constraints) to sync and no motion to play.
    this.currentPrefabSourceGraph = null;
    this.costumeShopMotion = null;
    this.currentModelKind = "head_optional";
    this.currentHeadOptionalAssetId = asset.id;
    this.bodySlot.add(graph.root);
    this.headOptionalStageDirty = true;

    this.updateOfficialFrame(official);
    official.renderer.prepare(this.camera);
    this.officialUpdateDone = true;
    const compiled = this.renderer.compileAsync(this.scene, this.camera);
    this.applyPartDisplayFilter();
    await compiled;
    this.disposeRetiredCharacters();
  }

  private enqueueCustomSelectionMutation<T>(
    operation: (isLatest: () => boolean) => Promise<T>
  ): Promise<T> {
    const generation = ++this.customSelectionGeneration;
    const isLatest = () => generation === this.customSelectionGeneration;
    const run = () => {
      if (!isLatest()) {
        throw supersededSelectionError();
      }
      return operation(isLatest);
    };
    const queued = this.customSelectionQueue.then(run, run);
    this.customSelectionQueue = queued.catch(() => undefined);
    return queued;
  }

  private async applyCustomSelection(
    selection: CustomPartSelection,
    isLatest: () => boolean = () => true
  ): Promise<RuntimeCombinedCharacterAsset> {
    const wardrobe = this.currentLoadedRuntimePackage?.wardrobe;
    if (!wardrobe) {
      throw new Error("No custom part package is loaded.");
    }
    const previousCombinedId = wardrobe.getCombinedCharacter()?.id ?? null;
    const combined = await wardrobe.setCustomSelection(selection, isLatest);
    if (!isLatest()) {
      throw supersededSelectionError();
    }
    // Without a graph the import of that selection failed after the old model was released.
    const sameResolvedSelection = previousCombinedId !== null &&
      previousCombinedId === combined.id &&
      this.currentModelKind === "character" &&
      this.currentPrefabSourceGraph !== null;
    if (!sameResolvedSelection) {
      // Match the official preview update path: preserve the outer engine, rebuild the full character graph.
      await this.importCombinedCharacter(combined, { disposeBeforeLoad: true });
    }
    return combined;
  }

  private async loadRenderRecipeInternal(
    recipe: HarukiRuntimeRenderRecipe,
    isLatest: () => boolean
  ): Promise<HarukiRenderResult> {
    const provider = this.providerFor(recipe.content);
    const normalized = normalizeHarukiRenderRecipe(recipe);
    const requestedRole = parseRuntimeRoleId(normalized.roleId);
    const nextRoleId = runtimeRoleId(requestedRole.characterId, requestedRole.unit);
    const currentPackage = this.currentLoadedRuntimePackage;
    const currentRoleId = currentPackage?.wardrobe?.getActiveRoleId() ?? null;

    if (!currentPackage?.wardrobe || currentPackage.partSet?.contentId !== provider.id || currentRoleId !== nextRoleId) {
      await this.loadRuntimePackage({
        content: recipe.content,
        roleId: nextRoleId,
        deferDefaultSelection: true,
      });
    }

    const wardrobe = this.currentLoadedRuntimePackage?.wardrobe;
    if (!wardrobe) {
      throw new Error("No custom part package is loaded.");
    }
    if (wardrobe.getActiveRoleId() !== nextRoleId) {
      wardrobe.selectRole(requestedRole.characterId, requestedRole.unit);
    }
    const motionRole = normalized.motionRoleId ? parseRuntimeRoleId(normalized.motionRoleId) : null;
    this.costumeShopMotionRoleId = motionRole ? runtimeRoleId(motionRole.characterId, motionRole.unit) : null;
    this.costumeShopMotionType = normalized.motionType;

    // Experimental: another character's hairstyle, complete head or body (original/borrowedHair.ts).
    const partSet = this.currentLoadedRuntimePackage?.partSet;
    const borrowedHair = normalized.hairFromCharacterId !== null && partSet
      ? await ensureBorrowedEntry(provider, partSet, "hair", normalized.hairFromCharacterId, normalized.hairFromCostume3dId)
      : null;
    const borrowedHead = normalized.headFromCharacterId !== null && partSet
      ? await ensureBorrowedEntry(provider, partSet, "head", normalized.headFromCharacterId, normalized.headCostume3dId)
      : null;
    const borrowedBody = normalized.bodyFromCharacterId !== null && partSet
      ? await ensureBorrowedEntry(provider, partSet, "body", normalized.bodyFromCharacterId, normalized.bodyFromCostume3dId, normalized.bodyFromUnit)
      : null;
    if (!isLatest()) {
      throw supersededSelectionError();
    }
    const selection: CustomPartSelection = {
      characterId: requestedRole.characterId,
      unit: requestedRole.unit,
      bodyCostume3dId: borrowedBody?.costume3dId ?? normalized.bodyCostume3dId,
      headCostume3dId: borrowedHead?.costume3dId ?? normalized.headCostume3dId,
      headPackagePath: borrowedHead ? null : normalized.headPackagePath,
      hairCostume3dId: borrowedHair?.costume3dId ?? normalized.hairCostume3dId,
      headOptionalCostume3dId: normalized.headOptionalCostume3dId,
    };
    const previousCombinedId = this.currentModelKind === "character"
      ? wardrobe.getCombinedCharacter()?.id ?? null
      : null;
    const combinedCharacter = await this.applyCustomSelection(selection, isLatest);
    // A rebuilt model already started the motion role's motion; a kept one switches it here.
    if (this.costumeShopRequestedMotion() !== this.costumeShopPlayedMotion && previousCombinedId === combinedCharacter.id) {
      await this.applyCostumeShopMotionRole(combinedCharacter);
    }
    return { selection, combinedCharacter };
  }

  destroy() {
    cancelAnimationFrame(this.animationFrame);
    this.releaseCurrentCharacterResources();
    if (this.officialCharacter) this.retiredOfficialCharacters.push(this.officialCharacter);
    this.officialCharacter = null;
    this.disposeRetiredCharacters();
    if (this.manageResize) {
      window.removeEventListener("resize", this.handleResize);
    }
    this.controls?.dispose();
    this.detachViewerInput?.();
    this.viewerComposite?.dispose();
    this.studioRenderTexture?.dispose();
    this.studioSupersampler?.dispose();
    this.archiveBackground?.dispose();
    this.originalProvider = null;
    this.renderer.dispose();
    if (this.ownsCanvas && this.renderer.domElement.parentElement === this.container) {
      this.renderer.domElement.remove();
    }
  }

  private setCameraTarget(target: THREE.Vector3) {
    this.cameraTarget.copy(target);
    this.controls?.target.copy(target);
  }

  private syncCameraTarget() {
    if (this.controls) {
      this.controls.update();
      this.cameraTarget.copy(this.controls.target);
      return;
    }
    this.camera.lookAt(this.cameraTarget);
  }

  private applyCostumeShopCharacterHeight(masterHeightMeters: number) {
    const nextMasterHeight = masterHeightMeters || 1.6;
    const nextModelScale = resolveCostumeShopModelScale(nextMasterHeight);
    const changed = Math.abs(nextModelScale - this.characterModelScaleMeters) >= 0.0001;
    this.characterModelScaleMeters = nextModelScale;
    this.characterRoot.scale.setScalar(1);
    if (this.currentPrefabSourceGraph) {
      applyUnityCharacterModelScale(this.currentPrefabSourceGraph, nextModelScale);
    }
    // The legacy-cloud capture framing follows the character's height; the others do not move.
    if (!changed || this.currentCameraPreset !== "capture" || this.currentCameraProfile !== "legacy-cloud") {
      return;
    }
    this.applyCameraPose(getCostumeShopCameraPose("legacy-cloud"), this.cameraRootYawDegrees);
    this.camera.updateProjectionMatrix();
    this.syncCameraTarget();
  }

  // `name` is a preset (or a former name, resolveCameraPreset); `layout` picks the studio viewer (archive by default,
  // "costume-shop" from the former preset of that name).
  applyCameraPreset(
    name: PjskCameraPresetName,
    profile: PjskCameraProfile = "full-body",
    layout?: StudioViewerLayout
  ) {
    const resolved = resolveCameraPreset(name);
    if (!resolved) throw new Error(`unknown camera preset ${String(name)}`);
    const wasStudio = this.usesStudioCamera();
    this.currentCameraPreset = resolved.preset;
    this.studioLayout = layout ?? resolved.layout;
    this.applyPixelRatio();
    if (resolved.preset === "studio") {
      this.currentCameraProfile = null;
      this.enterStudioViewer(this.studioLayout);
      if (this.isArchiveViewer()) this.setStudioZoomFromFraming();
      this.applyStudioCamera();
      this.cameraDebugChangeCallback?.();
      return;
    }
    if (wasStudio) this.leaveCostumeShopViewer();
    this.currentCameraProfile = profile;
    this.applyCameraPose(getCostumeShopCameraPose(profile), this.cameraRootYawDegrees);
    this.camera.updateProjectionMatrix();
    this.syncCameraTarget();
    this.cameraDebugChangeCallback?.();
  }

  private resetSlotParents() {
    this.bodySlot.parent?.remove(this.bodySlot);
    this.headSlot.parent?.remove(this.headSlot);
    this.characterRoot.add(this.bodySlot);
    this.characterRoot.add(this.headSlot);
  }

  // The previous character leaves the scene at once but is disposed only after the next one compiled, so programs
  // (and textures) both share stay alive in three's caches instead of being deleted and rebuilt.
  private readonly retiredCharacterObjects: THREE.Object3D[] = [];
  private readonly retiredOfficialCharacters: OfficialCharacter[] = [];

  private retireCharacterSlot(slot: THREE.Group) {
    // A taken-off accessory goes back to its character first, so it is retired and disposed with it.
    this.headOptionalStage.reattach();
    this.headOptionalStageDirty = true;
    for (const child of [...slot.children]) {
      slot.remove(child);
      this.retiredCharacterObjects.push(child);
    }
  }

  private disposeRetiredCharacters() {
    const live = new Set<THREE.Texture>();
    for (const slot of [this.bodySlot, this.headSlot]) {
      slot.traverse((node) => {
        const material = (node as THREE.Mesh).material;
        for (const item of Array.isArray(material) ? material : material ? [material] : []) collectMaterialTextures(item, live);
      });
    }
    // What only the retired characters drew leaves the GPU now rather than with the garbage collector (which does not see
    // GPU memory); a texture used again is uploaded again.
    this.officialCharacter?.renderer.collectTextures(live);
    const retired = new Set<THREE.Texture>();
    for (const official of this.retiredOfficialCharacters.splice(0)) {
      official.renderer.collectTextures(retired);
      official.renderer.dispose();
    }
    for (const texture of retired) if (!live.has(texture)) texture.dispose();
    for (const object of this.retiredCharacterObjects.splice(0)) disposeObjectResources(object, new Set(), new Set(live));
  }

  private releaseCurrentCharacterResources() {
    this.currentSpringRuntime?.resetPose();
    this.currentSpringRuntime = null;
    this.currentExtraBoneRuntime = null;
    this.currentConstraintRuntime = null;
    this.currentRuntimeExtension = null;
    this.currentPrefabSourceGraph = null;
    this.retireCharacterSlot(this.bodySlot);
    this.retireCharacterSlot(this.headSlot);
    this.resetSlotParents();
    this.renderer.renderLists.dispose();
    this.renderer.info.reset();
  }

  private prepareCombinedComposition(): CompositionStatus {
    const graph = this.currentPrefabSourceGraph;
    if (!graph) {
      throw new Error("Official model_combine_setup graph is not loaded.");
    }
    this.currentCompositionStatus = {
      mode: "model_combine_setup",
      missingBodyBones: graph.bodyAttach ? [] : ["Unity prefab body attach unresolved"],
      missingHeadBones:
        graph.headRoot && graph.headOrigin
          ? []
          : ["Unity prefab head root/origin unresolved"],
    };
    return this.currentCompositionStatus;
  }

  private async loadCombinedCharacterAsset(characterAsset: RuntimeCombinedCharacterAsset): Promise<LoadedPartResult> {
    const loaded = await this.assembleCharacter(characterAsset, this.characterModelScaleMeters, this.studioLights);
    this.currentPrefabSourceGraph = loaded.prefabSourceGraph;
    return loaded;
  }

  async assembleCharacter(
    characterAsset: RuntimeCombinedCharacterAsset,
    scale: number,
    lights: CostumeShopRenderStudioLights,
  ) {
    const extension = characterAsset.runtimeExtension;
    const graph = buildUnityPrefabSourceGraph(extension, null);
    if (!graph) throw new Error("Final runtime package must provide runtimeUnitySetup version 0414.");

    // Keeps its textures until the materials have them (runtimePartComposer.ts partTextures).
    this.assembling.add(characterAsset);
    try {
      syncUnityPrefabRuntimeGraph(graph, extension, scale);
      const nativeDiagnostics = installUnityRuntimeNativeMeshes(graph, extension);
      if (nativeDiagnostics.error) {
        const warnings = nativeDiagnostics.warnings.slice(0, 3).join(" ");
        throw new Error(`${nativeDiagnostics.error} ${warnings}`.trim());
      }

      const constraintDiagnostics = syncUnityPrefabRuntimeGraph(graph, extension, scale);
      // SetupHeadTransform finds the head once; the assembled graph keeps its nodes, so remember it once found.
      let head: THREE.Object3D | null = null;
      const official = await installOfficialCharacter({
        root: graph.root, materialSlots: characterAsset.materialSlots, characterId: characterAsset.characterId,
        textureLoader: this.textureLoader, globals: lights.globals, directionalLight: lights.directional,
        headBone: () => head ??= findOfficialHeadTransform(graph.root),
        transformByPathId: pathId => graph.nodeByPathId.get(pathId) ?? null,
        runtimeExtension: extension, skinColors: characterAsset.skinColors ?? null,
      });
      return { root: graph.root, prefabSourceGraph: graph, official, nativeDiagnostics, constraintDiagnostics };
    } catch (error) {
      disposeObjectResources(graph.root);
      throw error;
    } finally { this.assembling.delete(characterAsset); }
  }

  private readonly assembling = new Set<RuntimeCombinedCharacterAsset>();

  private handleResize() {
    const viewport = this.container ?? this.renderer.domElement;
    const width = Math.max(viewport.clientWidth, 320);
    const height = Math.max(viewport.clientHeight, 320);
    this.setViewportSize(width, height);
  }

  private render() {
    const delta = this.clock.getDelta();
    const elapsedTime = this.clock.elapsedTime;
    this.stepRuntimeFrame(delta, { advanceAnimation: true, elapsedTime });
    if (!this.usesStudioCamera()) this.controls?.update();
    this.renderFrame();
    this.animationFrame = requestAnimationFrame(() => this.render());
  }

  private syncUnityPrefabSourceGraph() {
    const graph = this.currentPrefabSourceGraph;
    if (!graph) {
      return;
    }

    syncUnityPrefabRuntimeGraph(
      graph,
      this.currentRuntimeExtension,
      this.characterModelScaleMeters,
      this.currentConstraintRuntime
    );
  }

  private syncOfficialModelCombineSetup() {
    this.syncUnityPrefabSourceGraph();
  }

}

// GL rows run bottom up and the composite's colours are premultiplied (UI/Default blends One OneMinusSrcAlpha over
// the clear); an image wants rows top down and straight alpha.
export function flipAndUnpremultiply(pixels: Uint8Array, width: number, height: number) {
  const out = new Uint8ClampedArray(new ArrayBuffer(pixels.length));
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    const from = (height - 1 - y) * row;
    const to = y * row;
    for (let i = 0; i < row; i += 4) {
      const a = pixels[from + i + 3]!;
      const k = a > 0 && a < 255 ? 255 / a : 1;
      out[to + i] = pixels[from + i]! * k;
      out[to + i + 1] = pixels[from + i + 1]! * k;
      out[to + i + 2] = pixels[from + i + 2]! * k;
      out[to + i + 3] = a;
    }
  }
  return out;
}

async function encodePng(rgba: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): Promise<Blob> {
  const image = new ImageData(rgba, width, height);
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.putImageData(image, 0, 0);
    return canvas.convertToBlob({ type: "image/png" });
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed"))), "image/png"));
}
