import * as THREE from "three";
import { COSTUME_SHOP_CAMERA_SETTING as COSTUME_SHOP_CAMERA } from "./modelRenderStudio";

const LEGACY_CLOUD_CAPTURE_CENTER_Y = 0.46;
const LEGACY_CLOUD_CAPTURE_DISTANCE = 2.74;
const CAPTURE_LATERAL_SHIFT_SCALE = -0.0245;
const FULL_BODY_CAPTURE_CENTER_Y = 0.765;

// "studio": the game's ModelRenderStudio camera (fov 25, level view; ModelRenderStudioConfig.costumeViewer and
// .costumeShop are the same setting), its RenderTexture shown by a viewer layout:
// - "archive" (default): the character archive's costume viewer, the texture a centred square as high as the canvas,
//   supersampled to the canvas's device pixels, without its ShadowTexture; the host drives yaw and framing.
// - "costume-shop": the CostumeShop screen's viewer (left of centre, its ShadowTexture) with the game's gestures.
// "capture": the capture service's product framings (profiles).
export type PjskCameraPreset = "studio" | "capture";
export type StudioViewerLayout = "archive" | "costume-shop";
// What a host may pass: a preset, or a former name that resolveCameraPreset maps onto one.
export type PjskCameraPresetName = PjskCameraPreset | "default" | "costume-shop" | "costume-viewer";

/**
 * A preset name as hosts and older configs give it: "studio" / "capture", the former "costume-viewer" (studio,
 * archive), "costume-shop" (studio, costume-shop) and "default" (the removed hand-fitted framing: studio, archive).
 * Anything else is null.
 */
export function resolveCameraPreset(
  name: unknown
): { preset: PjskCameraPreset; layout: StudioViewerLayout } | null {
  switch (name) {
    case "studio":
    case "default":
    case "costume-viewer":
      return { preset: "studio", layout: "archive" };
    case "costume-shop":
      return { preset: "studio", layout: "costume-shop" };
    case "capture":
      return { preset: "capture", layout: "archive" };
    default:
      return null;
  }
}

/**
 * The studio archive viewer's height offsets at host `zoom` (setViewZoom), in metres from its starting height (the
 * game's top limit). Up to the game's nearest view (zoom 1 and below) the game's own range: the camera between the
 * bottom and top limits of its zoom (0.4..1.25 at the nearest, closing to 0.85 at the farthest, where the view does
 * not move). Closer than that the frame is smaller, so both limits widen by the height it lost: the frame's top and
 * bottom edges reach as far as at the game's nearest view (above the head, below the feet) and no further.
 */
export function studioViewHeightRange(zoom: number): { min: number; max: number } {
  const ratio = zoom >= 1 ? 0 : Math.min(1, 1 / zoom - 1);
  const bottom = THREE.MathUtils.lerp(COSTUME_SHOP_CAMERA.bottomLowerLimitPosition, COSTUME_SHOP_CAMERA.bottomUpperLimitPosition, ratio);
  const top = THREE.MathUtils.lerp(COSTUME_SHOP_CAMERA.topLowerLimitPosition, COSTUME_SHOP_CAMERA.topUpperLimitPosition, ratio);
  // Half the frame's height on the CameraRoot axis at the nearest view, and the part of it a closer view loses.
  const halfHeight = COSTUME_SHOP_CAMERA.nearZ * Math.tan(THREE.MathUtils.degToRad(COSTUME_SHOP_CAMERA.fov / 2));
  const widen = zoom > 1 ? halfHeight * (1 - 1 / zoom) : 0;
  return { min: bottom - widen - top, max: widen };
}

/**
 * The height in metres the studio archive viewer's square frame shows at the character (on the CameraRoot axis) at
 * host `zoom`: the game's zoom below 1 (its camera from NearZ back to FarZ), a closer camera above. A host turns a
 * drag into setViewHeightOffset metres with it (this height over the square's pixels).
 */
export function studioViewFrameHeight(zoom: number): number {
  const ratio = zoom >= 1 ? 0 : Math.min(1, 1 / zoom - 1);
  const distance = THREE.MathUtils.lerp(COSTUME_SHOP_CAMERA.nearZ, COSTUME_SHOP_CAMERA.farZ, ratio) / Math.max(1, zoom);
  return 2 * distance * Math.tan(THREE.MathUtils.degToRad(COSTUME_SHOP_CAMERA.fov / 2));
}

export type PjskCameraProfile = "official-default" | "full-body" | "legacy-cloud";

export type RuntimeCameraDebug = {
  preset: PjskCameraPreset;
  profile: PjskCameraProfile | null;
  characterRootYawDegrees: number;
  costumeShopState: {
    cameraRootYawDegrees: number;
    zoomValue: number;
    zoomMoveValue: number;
    zoomRatio: number;
    localCameraPosition: { x: number; y: number; z: number };
    localCameraRotationYDegrees: number;
  } | null;
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  offset: { x: number; y: number; z: number };
  distance: number;
  polarDegrees: number;
  azimuthDegrees: number;
  fovDegrees: number;
  aspect: number;
  zoom: number;
  minPolarDegrees: number;
  maxPolarDegrees: number;
  masterCharacterHeightMeters: number;
  characterModelScaleMeters: number;
};

type CostumeShopCameraPose = {
  target: THREE.Vector3;
  position: THREE.Vector3;
  fov: number;
  costumeShopState: {
    cameraRootYawDegrees: number;
    zoomValue: number;
    zoomMoveValue: number;
    zoomRatio: number;
    localCameraPosition: THREE.Vector3;
    localCameraRotationYDegrees: number;
  } | null;
};

export function getCostumeShopCameraPose(
  profile: PjskCameraProfile,
  cameraRootYawDegrees = 0
): CostumeShopCameraPose {
  const finiteCameraRootYawDegrees = Number.isFinite(cameraRootYawDegrees)
    ? cameraRootYawDegrees
    : 0;
  if (profile === "legacy-cloud") {
    const target = new THREE.Vector3(0, LEGACY_CLOUD_CAPTURE_CENTER_Y, 0);
    const offset = new THREE.Vector3(0, 0, LEGACY_CLOUD_CAPTURE_DISTANCE)
      .applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        THREE.MathUtils.degToRad(finiteCameraRootYawDegrees)
      );
    return {
      target,
      position: target.clone().add(offset),
      fov: COSTUME_SHOP_CAMERA.fov,
      costumeShopState: null,
    };
  }
  const state = profile === "official-default"
    ? {
        cameraRootYawDegrees: finiteCameraRootYawDegrees,
        zoomValue: 0,
        zoomMoveValue: 1,
      }
    : {
        cameraRootYawDegrees: finiteCameraRootYawDegrees,
        zoomValue: COSTUME_SHOP_CAMERA.zoomDuration,
        zoomMoveValue: 0,
      };
  const zoomValue = THREE.MathUtils.clamp(
    state.zoomValue,
    0,
    COSTUME_SHOP_CAMERA.zoomDuration
  );
  const zoomRatio = COSTUME_SHOP_CAMERA.zoomDuration > 0
    ? zoomValue / COSTUME_SHOP_CAMERA.zoomDuration
    : 0;
  const bottomY = THREE.MathUtils.lerp(
    COSTUME_SHOP_CAMERA.bottomLowerLimitPosition,
    COSTUME_SHOP_CAMERA.bottomUpperLimitPosition,
    zoomRatio
  );
  const topY = THREE.MathUtils.lerp(
    COSTUME_SHOP_CAMERA.topLowerLimitPosition,
    COSTUME_SHOP_CAMERA.topUpperLimitPosition,
    zoomRatio
  );
  const zoomMoveValue = THREE.MathUtils.clamp(state.zoomMoveValue, 0, 1);
  const y = profile === "full-body"
    ? FULL_BODY_CAPTURE_CENTER_Y
    : THREE.MathUtils.lerp(bottomY, topY, zoomMoveValue);
  const z = THREE.MathUtils.lerp(
    COSTUME_SHOP_CAMERA.nearZ,
    COSTUME_SHOP_CAMERA.farZ,
    zoomRatio
  );
  const rotationY = THREE.MathUtils.degToRad(state.cameraRootYawDegrees);
  const localCameraPosition = new THREE.Vector3(0, y, z);
  return {
    target: new THREE.Vector3(0, y, 0),
    position: localCameraPosition.clone()
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), rotationY),
    fov: COSTUME_SHOP_CAMERA.fov,
    costumeShopState: {
      cameraRootYawDegrees: state.cameraRootYawDegrees,
      zoomValue,
      zoomMoveValue,
      zoomRatio,
      localCameraPosition,
      localCameraRotationYDegrees: 180,
    },
  };
}

export function shiftCameraPoseRight(
  position: THREE.Vector3,
  target: THREE.Vector3,
  amount: number,
  characterModelScale: number
) {
  const forward = target.clone().sub(position).normalize();
  const right = new THREE.Vector3()
    .crossVectors(forward, new THREE.Vector3(0, 1, 0))
    .normalize();
  const shift = right.multiplyScalar(
    CAPTURE_LATERAL_SHIFT_SCALE * amount * characterModelScale
  );
  return {
    target: target.clone().add(shift),
    position: position.clone().add(shift),
  };
}
