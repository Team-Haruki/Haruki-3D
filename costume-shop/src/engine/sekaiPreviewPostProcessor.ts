export const sekaiPreviewPostProcessDefaults = {
  // CostumeShop renders the character into a fixed 1024 x 1024 RenderTexture (ModelRenderStudio) whatever the screen,
  // and the UI scales that texture to the viewer (bilinear RawImage). The outline is a world-space hull, so its pixel
  // width follows this height: about 1.9 px for a full-body view at 1024, 1.3 px at a 690 px canvas, where its thin
  // strokes break up and read grey.
  maxOutputSize: 1024,
  enabled: false,
} as const;

// The widest backing buffer, for a canvas much wider than tall.
const MAX_BACKING_EDGE = 2048;

/**
 * The canvas pixel ratio of the game's render height: the backing buffer is 1024 pixels high (the CostumeShop
 * RenderTexture), as wide as the canvas aspect asks, up to 2048; the browser then scales it to the canvas like the
 * game's RawImage. The device pixel ratio does not enter, as in the game.
 */
export function resolveSekaiPreviewPixelRatio(
  width: number,
  height: number,
  _requestedPixelRatio?: number
) {
  const safeWidth = Math.max(1, Number.isFinite(width) ? width : 1);
  const safeHeight = Math.max(1, Number.isFinite(height) ? height : 1);
  return Math.min(
    sekaiPreviewPostProcessDefaults.maxOutputSize / safeHeight,
    MAX_BACKING_EDGE / Math.max(safeWidth, safeHeight)
  );
}

