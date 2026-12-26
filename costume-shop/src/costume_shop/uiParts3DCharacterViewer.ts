// The CostumeShop 3D viewer as the screen shows and drives it (7.0.0): ScreenLayerCostumeShop's UIParts3DCharacterViewer
// (OnBoot: Initialize(viewerType 3 = costumeShop, isResizeScreenContentSize false)), its EventSystemGestureListener and
// the Unity touch input feeding them. Coordinates are Unity screen pixels (origin bottom-left) unless named canvas.
//
// Layout (prefab ScreenLayerCostumeShop, root canvas ScreenCanvasScaler ScaleWithScreenSize 1920 x 1080, match width
// or height chosen by ScreenManager.SetUpScreenResolution): the viewer stretches over the screen content at anchored x
// -583; under it ShadowTexture then ModelTexture (siblings in that order), both RawImages of the studio RenderTexture,
// anchors (0.5, 0)-(0.5, 1), pivot (0.5, 0), AspectRatioFitter HeightControlsWidth ratio 1, ShadowTexture anchored at
// x +35 and tinted (0.2667, 0.2667, 0.4, 0.102). The TapCollider (EventSystemGestureHandler) stretches over
// ModelTexture; UIParts3DViewerBase.OnPointerDown moves it under the screen's extension collider parent with sizeDelta
// = contentSize, OnPointerUp moves it back with sizeDelta = ModelTexture.sizeDelta (height, 0): from the first release
// on, the collider is twice as wide as the model texture (kept).
//
// Gestures (EventSystemGestureListener.Update 0x62765a4, serialized singleDragThreshold 10): one pointer whose
// |‖pressPosition‖ - ‖position‖| exceeds the threshold (a difference of lengths, kept) raises OnDrag every frame; two
// pointers raise OnPinchScale with DeltaScale = distance - previous distance. UIParts3DViewerBase (all gestures
// enabled, _isFixedPinchPosition false, _pinchSpeed 0.001): OnDrag 0x4d10b08 rotates by delta.x * -0.33 and moves by
// delta.y * -0.001, OnPinchScale 0x4d10960 / UpdatePinch 0x4d10a0c zoom by DeltaScale * -0.001, recentring on the
// pinch (UpdatePinchCenter / CalculatePinchCenterY) when a spread starts a new touch count.

import type { ModelRenderStudioCamera } from "./modelRenderStudio";

const f = Math.fround;

function fminf(a: number, b: number) {
  return Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b);
}
function clamp01(v: number) {
  return v < 0 ? 0 : fminf(v, 1);
}

// ScreenManagerConstants.BASE_SCREEN_SIZE, the CanvasScaler reference resolution.
export const BASE_SCREEN_SIZE = [1920, 1080] as const;
export const COSTUME_SHOP_VIEWER_LAYOUT = {
  viewerAnchoredX: -583,
  shadowAnchoredX: 35,
  // CustomRawImage colors as the canvas mesh stores them (Color32).
  shadowColor: [0.26666668, 0.26666668, 0.4, 0.10196079] as const,
  modelColor: [1, 1, 1, 1] as const,
} as const;
const SINGLE_DRAG_THRESHOLD = 10;
const PINCH_SPEED = f(0.001);

export type ScreenRect = { x: number; y: number; width: number; height: number };

export type CostumeShopViewerLayout = {
  screenWidth: number;
  screenHeight: number;
  // CanvasScaler.scaleFactor and ScreenManager.contentSize (canvas units).
  scaleFactor: number;
  contentWidth: number;
  contentHeight: number;
  modelTexture: ScreenRect;
  shadowTexture: ScreenRect;
};

// ScreenManager.SetUpScreenResolution 0x4b74ebc (match 1 when the screen is wider than 16:9) and
// CanvasScaler.HandleScaleWithScreenSize (Mathf.Pow(2, Mathf.Lerp(log2 w / 1920, log2 h / 1080, match))).
export function costumeShopViewerLayout(screenWidth: number, screenHeight: number): CostumeShopViewerLayout {
  const [baseWidth, baseHeight] = BASE_SCREEN_SIZE;
  const match = f(screenHeight / screenWidth) >= f(baseHeight / baseWidth) ? 0 : 1;
  const logWidth = f(Math.log2(f(screenWidth / baseWidth)));
  const logHeight = f(Math.log2(f(screenHeight / baseHeight)));
  const scaleFactor = f(2 ** f(logWidth + f(f(logHeight - logWidth) * match)));
  const contentWidth = f(screenWidth / scaleFactor);
  const contentHeight = f(screenHeight / scaleFactor);
  // ModelTexture: height = content height, width = height (AspectRatioFitter), pivot at the bottom centre of the
  // viewer (content centre + viewerAnchoredX).
  const side = contentHeight;
  const centre = f(f(contentWidth * 0.5) + COSTUME_SHOP_VIEWER_LAYOUT.viewerAnchoredX);
  const rect = (offsetX: number): ScreenRect => ({
    x: f(f(f(centre + offsetX) - f(side * 0.5)) * scaleFactor),
    y: 0,
    width: f(side * scaleFactor),
    height: f(side * scaleFactor),
  });
  return {
    screenWidth,
    screenHeight,
    scaleFactor,
    contentWidth,
    contentHeight,
    modelTexture: rect(0),
    shadowTexture: rect(COSTUME_SHOP_VIEWER_LAYOUT.shadowAnchoredX),
  };
}

// The character archive's costume viewer (Resources characterarchive/costume/costumeviewerpage, viewerType 0 =
// CostumeViewer, ModelRenderStudioConfig.costumeViewer: the same camera setting as the CostumeShop's): CostumeViewer
// 759.55 x 647.28 canvas units; under UIParts3DCharacterViewer/content, ShadowTexture then ModelTexture, anchors
// (0.5, 0)-(0.5, 1), pivot (0.5, 0), AspectRatioFitter HeightControlsWidth ratio 1, ModelTexture at x 0 and ShadowTexture
// at x +35: the studio texture is a square as high as the viewer, centred, its shadow 35 units to the right.
export const ARCHIVE_COSTUME_VIEWER_LAYOUT = {
  viewerSize: [759.55, 647.28] as const,
  shadowAnchoredX: 35,
} as const;

/**
 * The archive viewer on a canvas of `screenWidth` x `screenHeight` pixels (origin bottom-left): the viewer fills the
 * canvas height, so the square ModelTexture is the canvas height and centred, and one canvas unit is that height over
 * 647.28.
 */
export function archiveCostumeViewerLayout(screenWidth: number, screenHeight: number): CostumeShopViewerLayout {
  const side = screenHeight;
  const scaleFactor = side / ARCHIVE_COSTUME_VIEWER_LAYOUT.viewerSize[1];
  // On the pixel grid, so a texture as many pixels as the square maps 1:1 (the game's sub-pixel placement only shifts
  // its bilinear RawImage by under a pixel).
  const left = Math.round((screenWidth - side) * 0.5);
  const rect = (offsetX: number): ScreenRect => ({
    x: left + offsetX * scaleFactor,
    y: 0,
    width: side,
    height: side,
  });
  return {
    screenWidth,
    screenHeight,
    scaleFactor,
    contentWidth: screenWidth / scaleFactor,
    contentHeight: ARCHIVE_COSTUME_VIEWER_LAYOUT.viewerSize[1],
    modelTexture: rect(0),
    shadowTexture: rect(ARCHIVE_COSTUME_VIEWER_LAYOUT.shadowAnchoredX),
  };
}

type Vector2 = [number, number];

// The PointerEventData fields the listener reads.
type PointerEventData = {
  pointerId: number;
  position: Vector2;
  delta: Vector2;
  pressPosition: Vector2;
  // The press reached the TapCollider (pointerPress); its release is sent there too.
  pressedCollider: boolean;
};

type TouchState = { id: number; x: number; y: number; began: boolean; ended: boolean };

// PointerGestureData
type PointerGestureData = {
  pointerCount: number;
  prevPointerCount: number;
  distance: number;
  prevDistance: number;
  deltaScale: number;
  screenPosition: [Vector2, Vector2];
  dragDelta: [Vector2, Vector2];
};

export class UIParts3DCharacterViewer {
  // EventSystemGestureListener
  private readonly pointerList: PointerEventData[] = [];
  private readonly gestureData: PointerGestureData = {
    pointerCount: 0,
    prevPointerCount: 0,
    distance: 0,
    prevDistance: 0,
    deltaScale: 0,
    screenPosition: [[0, 0], [0, 0]],
    dragDelta: [[0, 0], [0, 0]],
  };
  // UIParts3DViewerBase
  private currentPinchCenter = 0;
  private prevTouchCount = 0;
  private isZoomIncontinuous = false;
  // TapCollider: on the model texture, extended while pressed, twice as wide after the first release.
  private colliderState: "model" | "extended" | "released" = "model";
  // Touches (Input.touches) since the last frame, in arrival order, and the module's pointer data per touch.
  private readonly touches = new Map<number, TouchState>();
  private readonly pointerData = new Map<number, PointerEventData>();

  constructor(private readonly studio: ModelRenderStudioCamera) {}

  // Platform touch input (Unity screen pixels). A touch that begins and ends between two frames still presses.
  touchBegan(id: number, x: number, y: number) {
    this.touches.set(id, { id, x, y, began: true, ended: false });
  }

  touchMoved(id: number, x: number, y: number) {
    const touch = this.touches.get(id);
    if (!touch || touch.ended) return;
    touch.x = x;
    touch.y = y;
  }

  touchEnded(id: number, x: number, y: number) {
    const touch = this.touches.get(id);
    if (!touch || touch.ended) return;
    touch.x = x;
    touch.y = y;
    touch.ended = true;
  }

  // One frame: EventSystem.Update (StandaloneInputModule.ProcessTouchEvents) then EventSystemGestureListener.Update.
  update(layout: CostumeShopViewerLayout, hasModel: boolean) {
    for (const touch of [...this.touches.values()]) {
      const created = !this.pointerData.has(touch.id);
      const data = this.pointerData.get(touch.id) ?? {
        pointerId: touch.id,
        position: [touch.x, touch.y] as Vector2,
        delta: [0, 0] as Vector2,
        pressPosition: [0, 0] as Vector2,
        pressedCollider: false,
      };
      this.pointerData.set(touch.id, data);
      const pressed = created || touch.began;
      data.delta = pressed ? [0, 0] : [f(touch.x - data.position[0]), f(touch.y - data.position[1])];
      data.position = [touch.x, touch.y];
      if (pressed) {
        data.pressPosition = [touch.x, touch.y];
        if (this.colliderContains(layout, touch.x, touch.y)) {
          data.pressedCollider = true;
          this.onPointerDown();
          this.listenerPointerDown(data);
        }
      }
      touch.began = false;
      if (touch.ended) {
        if (data.pressedCollider) {
          this.onPointerUp();
          this.listenerPointerUp(data);
        }
        this.pointerData.delete(touch.id);
        this.touches.delete(touch.id);
      }
    }
    this.listenerUpdate(hasModel, layout.screenHeight);
  }

  get snapshot() {
    return {
      touchCount: this.pointerList.length,
      collider: this.colliderState,
      isZoomIncontinuous: this.isZoomIncontinuous,
      currentPinchCenter: this.currentPinchCenter,
    };
  }

  private colliderContains(layout: CostumeShopViewerLayout, x: number, y: number) {
    if (this.colliderState === "extended") return true;
    const rect = layout.modelTexture;
    const extra = this.colliderState === "released" ? f(rect.width * 0.5) : 0;
    return x >= rect.x - extra && x <= rect.x + rect.width + extra && y >= rect.y && y <= rect.y + rect.height;
  }

  // UIParts3DViewerBase.OnPointerDown 0x4d106ac / OnPointerUp 0x4d10804 (TapCollider persistent calls, before the
  // listener's runtime ones).
  private onPointerDown() {
    this.colliderState = "extended";
  }

  private onPointerUp() {
    this.colliderState = "released";
  }

  // EventSystemGestureListener.UpdatePointerInfo 0x6275f70 (OnPointerDown): at most two pointers.
  private listenerPointerDown(data: PointerEventData) {
    if (this.pointerList.length <= 1 && !this.pointerList.includes(data)) this.pointerList.push(data);
  }

  // OnPointerUp 0x6276100
  private listenerPointerUp(data: PointerEventData) {
    const index = this.pointerList.indexOf(data);
    if (index >= 0) this.pointerList.splice(index, 1);
    if (this.pointerList.length <= 1) this.onPinchScaleEnd();
  }

  private listenerUpdate(hasModel: boolean, screenHeight: number) {
    const g = this.gestureData;
    g.prevDistance = g.distance;
    g.prevPointerCount = g.pointerCount;
    g.pointerCount = Math.min(this.pointerList.length, 2);
    for (let i = 0; i < g.pointerCount; i++) {
      g.screenPosition[i] = [...this.pointerList[i]!.position];
      g.dragDelta[i] = [...this.pointerList[i]!.delta];
    }
    const size = this.pointerList.length;
    // isDragging / isPrevFrameDragging only feed onDragEnd, which has no listener in CostumeShop.
    if (size >= 2) {
      const a = this.pointerList[0]!.position;
      const b = this.pointerList[1]!.position;
      const dx = f(a[0] - b[0]);
      const dy = f(a[1] - b[1]);
      const distance = f(Math.sqrt(f(f(dx * dx) + f(dy * dy))));
      g.distance = distance;
      if (g.prevPointerCount < 2) g.prevDistance = distance;
      g.deltaScale = f(distance - g.prevDistance);
      this.onPinchScale(screenHeight);
    } else if (size === 1) {
      g.deltaScale = 0;
      g.distance = 0;
      const data = this.pointerList[0]!;
      const press = f(Math.sqrt(f(f(data.pressPosition[0] * data.pressPosition[0]) + f(data.pressPosition[1] * data.pressPosition[1]))));
      const position = f(Math.sqrt(f(f(data.position[0] * data.position[0]) + f(data.position[1] * data.position[1]))));
      if (Math.abs(f(press - position)) > SINGLE_DRAG_THRESHOLD) {
        this.onDrag(hasModel);
      }
    }
  }

  // UIParts3DViewerBase.OnDrag 0x4d10b08
  private onDrag(hasModel: boolean) {
    const g = this.gestureData;
    if (g.pointerCount > 1) return;
    const [x, y] = g.dragDelta[0];
    this.studio.rotate(f(x * f(-0.33)), 0, hasModel);
    this.studio.moveVertical(f(y * f(-0.001)));
  }

  // OnPinchScale 0x4d10960
  private onPinchScale(screenHeight: number) {
    const delta = this.gestureData.deltaScale;
    if (Math.abs(delta) > 0.1) this.updatePinch(-delta, screenHeight);
  }

  // UpdatePinch 0x4d10a0c
  private updatePinch(zoomValue: number, screenHeight: number) {
    const touchCount = this.pointerList.length;
    if (zoomValue < 0 && touchCount !== this.prevTouchCount && this.studio.zoomDurationRatio > 0) {
      this.isZoomIncontinuous = true;
      this.updatePinchCenter();
    } else if (zoomValue > 0 && this.studio.zoomDurationRatio < 1) {
      this.isZoomIncontinuous = false;
    }
    const moveValue = this.isZoomIncontinuous ? this.calculatePinchCenterY(screenHeight) : this.studio.zoomMoveValue;
    this.studio.zoom(f(PINCH_SPEED * zoomValue), moveValue, false);
    this.prevTouchCount = this.pointerList.length;
  }

  // UpdatePinchCenter 0x4d10c78
  private updatePinchCenter() {
    const [a, b] = this.gestureData.screenPosition;
    this.currentPinchCenter = f(a[1] + f(f(b[1] - a[1]) * 0.5));
  }

  // CalculatePinchCenterY 0x4d10cc4
  private calculatePinchCenterY(screenHeight: number) {
    const zoomMoveValue = this.studio.zoomMoveValue;
    const t = clamp01(f(this.currentPinchCenter / screenHeight));
    const w = clamp01(f(this.studio.zoomDurationRatio * 0.5));
    return clamp01(f(zoomMoveValue + f(f(t - zoomMoveValue) * w)));
  }

  // OnPinchScaleEnd 0x4d10d4c
  private onPinchScaleEnd() {
    this.prevTouchCount = 0;
  }
}
