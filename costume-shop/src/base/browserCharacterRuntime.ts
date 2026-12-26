import { isHarukiHeadOptionalRecipe,type HarukiAnyRenderRecipe } from "../kernel/renderRecipe";
import type { HarukiCostumeShopContent } from "../unity/originalContent";

// The canvas background: transparent (alpha 0) or the background inside the game's character archive costume viewer.
export type HarukiCanvasBackground = "transparent" | "archive";

export type HarukiBaseCharacterRuntime = {
  // A character recipe, or { kind: "head_optional", roleId, headOptionalCostume3dId } for a head accessory alone.
  prepare(recipe: HarukiAnyRenderRecipe): Promise<void>;
  load(recipe: HarukiAnyRenderRecipe): Promise<void>;
  play(): void;
  pause(): void;
  resize(width: number, height: number): void;
  setCharacterYawDegrees(degrees: number): void;
  setViewYawDegrees(degrees: number): void;
  // Zoom (clamped to 0.5..3; docs/api.md). -> the view framing applied (the height offset re-clamped to the zoom).
  setViewZoom(zoom: number): HarukiViewFraming;
  // Slides camera and view up or down by metres, within the range the view allows at its zoom. -> the framing applied.
  setViewHeightOffset(metres: number): HarukiViewFraming;
  setBackground(background: HarukiCanvasBackground): Promise<void>;
  // The current frame as a PNG rendered off screen `height` pixels high (default 2048; docs/api.md).
  captureImage(options?: { height?: number }): Promise<Blob>;
  destroy(): Promise<void>;
};

// The view framing in effect: zoom and the height offset in metres (docs/api.md).
export type HarukiViewFraming = { zoom: number; heightOffset: number };

export type HarukiBaseRuntimeEngine = {
  destroy(): void;
  loadRenderRecipe(recipe: HarukiAnyRenderRecipe & { content: HarukiCostumeShopContent }): Promise<unknown>;
  renderFrame(): void;
  setCharacterYawDegrees(degrees: number): void;
  setViewYawDegrees(degrees: number): void;
  setViewZoom?(zoom: number): HarukiViewFraming | void;
  setViewHeightOffset?(metres: number): HarukiViewFraming | void;
  captureImage?(options?: { height?: number }): Promise<Blob>;
  setViewportSize(width: number, height: number): void;
  stepRuntimeFrame(
    deltaSeconds: number,
    options: { advanceAnimation: boolean; elapsedTime?: number }
  ): void;
  waitForPostProcessorReady?(): Promise<void>;
  setBackgroundMode?(background: HarukiCanvasBackground, content: HarukiCostumeShopContent): Promise<void>;
};

const FIXED_FRAME_SECONDS = 1 / 60;
const MAX_FRAME_STEPS = 5;

/**
 * Shared browser lifecycle around a character engine. Presentation modules own
 * the concrete engine and its camera, lighting, and scene policy.
 */
export function createHarukiBaseCharacterRuntime(
  engine: HarukiBaseRuntimeEngine,
  content: HarukiCostumeShopContent
): HarukiBaseCharacterRuntime {
  let animationFrame = 0;
  let running = false;
  let destroyed = false;
  let loadSettled: Promise<void> = Promise.resolve();
  let destroySettled: Promise<void> | null = null;
  let prepared: { key: string; promise: Promise<void> } | null = null;
  let lastFrameMs: number | null = null;
  let accumulator = 0;
  let elapsedTime = 0;

  const assertActive = () => {
    if (destroyed) {
      throw new Error("Haruki 3D runtime has been destroyed.");
    }
  };

  const prepare = (recipe: HarukiAnyRenderRecipe) => {
    assertActive();
    const key = renderRecipeKey(recipe);
    if (prepared?.key === key) {
      return prepared.promise;
    }
    const loading = Promise.all([
      engine.waitForPostProcessorReady?.() ?? Promise.resolve(),
      engine.loadRenderRecipe({ ...recipe, content }),
    ]).then(() => undefined);
    prepared = { key, promise: loading };
    loadSettled = loading.then(() => undefined, () => undefined);
    void loading.catch(() => {
      if (prepared?.promise === loading) {
        prepared = null;
      }
    });
    return loading;
  };

  const render = (frameMs: number) => {
    if (!running || destroyed) {
      return;
    }
    if (lastFrameMs === null) {
      lastFrameMs = frameMs;
    }
    accumulator += Math.min(
      Math.max((frameMs - lastFrameMs) / 1000, 0),
      FIXED_FRAME_SECONDS * MAX_FRAME_STEPS
    );
    lastFrameMs = frameMs;

    let steps = 0;
    while (accumulator >= FIXED_FRAME_SECONDS && steps < MAX_FRAME_STEPS) {
      elapsedTime += FIXED_FRAME_SECONDS;
      engine.stepRuntimeFrame(FIXED_FRAME_SECONDS, {
        advanceAnimation: true,
        elapsedTime,
      });
      accumulator -= FIXED_FRAME_SECONDS;
      steps += 1;
    }
    engine.renderFrame();
    animationFrame = requestAnimationFrame(render);
  };

  return {
    prepare,
    async load(recipe) {
      await prepare(recipe);
      if (destroyed) {
        return;
      }
      engine.stepRuntimeFrame(0, { advanceAnimation: false, elapsedTime });
      engine.renderFrame();
    },
    play() {
      assertActive();
      if (running) {
        return;
      }
      running = true;
      lastFrameMs = null;
      accumulator = 0;
      animationFrame = requestAnimationFrame(render);
    },
    pause() {
      if (!running) {
        return;
      }
      running = false;
      cancelAnimationFrame(animationFrame);
      animationFrame = 0;
      lastFrameMs = null;
      accumulator = 0;
    },
    resize(width, height) {
      assertActive();
      engine.setViewportSize(width, height);
      engine.renderFrame();
    },
    setCharacterYawDegrees(degrees) {
      assertActive();
      engine.setCharacterYawDegrees(degrees);
      if (!running) {
        engine.renderFrame();
      }
    },
    setViewYawDegrees(degrees) {
      assertActive();
      engine.setViewYawDegrees(degrees);
      if (!running) {
        engine.renderFrame();
      }
    },
    setViewZoom(zoom) {
      assertActive();
      const framing = engine.setViewZoom?.(zoom) ?? { zoom, heightOffset: 0 };
      if (!running) {
        engine.renderFrame();
      }
      return framing;
    },
    setViewHeightOffset(metres) {
      assertActive();
      const framing = engine.setViewHeightOffset?.(metres) ?? { zoom: 1, heightOffset: metres };
      if (!running) {
        engine.renderFrame();
      }
      return framing;
    },
    async captureImage(options) {
      assertActive();
      if (!engine.captureImage) throw new Error("this engine cannot capture an image");
      return engine.captureImage(options);
    },
    async setBackground(background) {
      assertActive();
      await engine.setBackgroundMode?.(background, content);
      if (!running && !destroyed) engine.renderFrame();
    },
    destroy() {
      if (destroySettled) return destroySettled;
      destroyed = true;
      prepared = null;
      running = false;
      cancelAnimationFrame(animationFrame);
      animationFrame = 0;
      destroySettled = loadSettled.then(() => {
        engine.destroy();
      });
      return destroySettled;
    },
  };
}

function renderRecipeKey(recipe: HarukiAnyRenderRecipe) {
  if (isHarukiHeadOptionalRecipe(recipe)) {
    return ["head_optional", recipe.roleId, recipe.headOptionalCostume3dId].join("\u0000");
  }
  return [
    "character",
    recipe.roleId,
    recipe.bodyCostume3dId,
    recipe.headCostume3dId,
    recipe.headPackagePath ?? "",
    recipe.hairCostume3dId,
    recipe.headOptionalCostume3dId ?? "",
    recipe.motionRoleId ?? "",
    recipe.motionType ?? "costume",
    recipe.hairFromCharacterId ?? "",
    recipe.hairFromCostume3dId ?? "",
    recipe.headFromCharacterId ?? "",
    recipe.bodyFromCharacterId ?? "",
    recipe.bodyFromUnit ?? "",
    recipe.bodyFromCostume3dId ?? "",
  ].join("\u0000");
}
