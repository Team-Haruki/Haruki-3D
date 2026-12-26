import {
createHarukiBaseCharacterRuntime,
type HarukiBaseCharacterRuntime,
type HarukiCanvasBackground,
type HarukiBaseRuntimeEngine,
} from "../base/browserCharacterRuntime";
import { previewLightDefaults,type PreviewLightState } from "../data/costumeShopLights";
import type { HarukiCostumeShopContent } from "../unity/originalContent";
import { CostumeShopEngine } from "./CostumeShopEngine";
import { assertHarukiPartDisplay,type HarukiPartDisplay } from "./headOptionalDisplay";

export type CostumeShopKernelOptions = {
  canvas: HTMLCanvasElement;
  // The game's AssetBundleInfo, original bundles and master rows, supplied by the host (docs/api.md).
  content: HarukiCostumeShopContent;
  initialLight?: PreviewLightState;
  // Canvas background (default transparent); "archive" is the background inside the game's character archive costume viewer.
  background?: HarukiCanvasBackground;
};

export type CostumeShopKernel = HarukiBaseCharacterRuntime & {
  /**
   * "head_optional": only the recipe's head accessory (headOptionalCostume3dId), taken off the character and placed
   * in the space on its own, framed by the camera; "all" (the default): the whole character. Kept across loads; set
   * it before load() so the full character is never shown.
   */
  setPartDisplay(display: HarukiPartDisplay): void;
};

export type CostumeShopRuntimeEngine = HarukiBaseRuntimeEngine & {
  setPartDisplay?(display: HarukiPartDisplay): void;
};

export function createCostumeShopKernel(
  options: CostumeShopKernelOptions
): CostumeShopKernel {
  const content = options.content;
  if (!content || typeof content.provideBundle !== "function" || typeof content.provideMasterData !== "function") {
    throw new Error("content (assetBundleInfo, provideBundle, provideMasterData) is required to create the CostumeShop kernel.");
  }

  const engine = new CostumeShopEngine({
    canvas: options.canvas,
    initialLight: { ...(options.initialLight ?? previewLightDefaults) },
    autoRender: false,
    manageResize: false,
    // The character archive's costume viewer: the game's studio camera, its texture a centred square, supersampled.
    cameraPreset: "studio",
    studioLayout: "archive",
  });
  const kernel = createCostumeShopKernelRuntime(engine, content);
  if (options.background && options.background !== "transparent") {
    kernel.setBackground(options.background).catch((error) => console.error("Haruki 3D background:", error));
  }
  return kernel;
}

export function createCostumeShopKernelRuntime(
  engine: CostumeShopRuntimeEngine,
  content: HarukiCostumeShopContent
): CostumeShopKernel {
  const runtime = createHarukiBaseCharacterRuntime(engine, content);
  let running = false;
  let destroyed = false;
  return {
    ...runtime,
    // Older CostumeShop hosts used this name for horizontal view drag. Keep
    // their API stable while applying the official CameraRoot behaviour.
    setCharacterYawDegrees: runtime.setViewYawDegrees,
    play() {
      runtime.play();
      running = true;
    },
    pause() {
      runtime.pause();
      running = false;
    },
    setPartDisplay(display) {
      if (destroyed) {
        throw new Error("Haruki 3D runtime has been destroyed.");
      }
      assertHarukiPartDisplay(display);
      if (!engine.setPartDisplay) {
        throw new Error("This runtime engine cannot change the part display.");
      }
      engine.setPartDisplay(display);
      if (!running) {
        engine.renderFrame();
      }
    },
    destroy() {
      destroyed = true;
      running = false;
      return runtime.destroy();
    },
  };
}

// Backward-compatible names. The default package entry remains CostumeShop.
export const createHaruki3DKernel = createCostumeShopKernel;
export const createHaruki3DKernelRuntime = createCostumeShopKernelRuntime;
export type Haruki3DKernel = CostumeShopKernel;
export type Haruki3DKernelOptions = CostumeShopKernelOptions;
