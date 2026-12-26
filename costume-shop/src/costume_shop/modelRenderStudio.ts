// Camera of Sekai.ModelRenderStudioBase (7.0.0, base of CharacterModelRenderStudio) as the CostumeShop
// UIParts3DCharacterViewer drives it: Initialize 0x63d6e7c, Zoom 0x63d7284, CalculateCameraZoom 0x63d77a8,
// MoveVertical 0x63d75b4, CalculateCameraMovePosition 0x63d75cc, Rotate 0x63d76c0. Values are Unity's (left-handed,
// float32): CameraRoot local rotation and the render camera's local position under it.
//
// Studio prefab (Resources CharacterModelRenderStudio): CharacterModelRenderStudio, CameraRoot and Stage at the origin
// with identity rotation; Camera under CameraRoot at (0, 1.35, 1.17), rotation (0, 1, 0, -1.8725e-7), near 0.01, far
// 100, clear solid (0, 0, 0, 0). The constructor sets _zoomMoveValue 1 and a 1024 x 1024 texture (CostumeShop does not
// call SetTextureSizeRefToParent); Initialize renders into RenderTexture(1024, 1024, depth 24), so the camera aspect
// is 1. The camera never looks at a target: its rotation stays the prefab's, the view is level.

const f = Math.fround;

// ARM fminnm / fmaxnm (Mathf.Min / Max / Clamp01 as il2cpp compiles them): a NaN operand yields the other one.
function fminf(a: number, b: number) {
  return Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b);
}
function fmaxf(a: number, b: number) {
  return Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.max(a, b);
}
// Mathf.Clamp01 inlined: v < 0 ? 0 : fminnm(v, 1).
function clamp01(v: number) {
  return v < 0 ? 0 : fminf(v, 1);
}

// ModelRenderStudioConfig.PerspectiveCameraData.
export type PerspectiveCameraSettingData = {
  zoomDuration: number;
  bottomLowerLimitPosition: number;
  bottomUpperLimitPosition: number;
  topLowerLimitPosition: number;
  topUpperLimitPosition: number;
  nearZ: number;
  farZ: number;
  fov: number;
};

// ModelRenderStudioConfig.GetCameraSettings(3): the costumeShop entry of the Resources ModelRenderStudioConfig.
export const COSTUME_SHOP_CAMERA_SETTING: Readonly<PerspectiveCameraSettingData> = {
  zoomDuration: f(0.35),
  bottomLowerLimitPosition: f(0.4),
  bottomUpperLimitPosition: f(0.85),
  topLowerLimitPosition: f(1.25),
  topUpperLimitPosition: f(0.85),
  nearZ: f(2.3),
  farZ: f(4.5),
  fov: 25,
};

export const MODEL_RENDER_STUDIO_CAMERA = {
  localPosition: [0, f(1.35), f(1.17)] as const,
  localRotation: [0, 1, 0, f(-1.8725350514614547e-7)] as const,
  nearClipPlane: f(0.01),
  farClipPlane: 100,
  textureWidth: 1024,
  textureHeight: 1024,
} as const;

type Vector3 = [number, number, number];
type Quaternion = [number, number, number, number];

// Quaternion * Quaternion (UnityEngine.Quaternion.operator*), float32.
function multiply(a: Readonly<Quaternion>, b: Readonly<Quaternion>): Quaternion {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    f(f(f(f(aw * bx) + f(ax * bw)) + f(ay * bz)) - f(az * by)),
    f(f(f(f(aw * by) + f(ay * bw)) + f(az * bx)) - f(ax * bz)),
    f(f(f(f(aw * bz) + f(az * bw)) + f(ax * by)) - f(ay * bx)),
    f(f(f(f(aw * bw) - f(ax * bx)) - f(ay * by)) - f(az * bz)),
  ];
}

// q * v
function rotate(q: Readonly<Quaternion>, v: Readonly<Vector3>): Vector3 {
  const [x, y, z, w] = q;
  const tx = f(2 * f(f(y * v[2]) - f(z * v[1])));
  const ty = f(2 * f(f(z * v[0]) - f(x * v[2])));
  const tz = f(2 * f(f(x * v[1]) - f(y * v[0])));
  return [
    f(f(v[0] + f(w * tx)) + f(f(y * tz) - f(z * ty))),
    f(f(v[1] + f(w * ty)) + f(f(z * tx) - f(x * tz))),
    f(f(v[2] + f(w * tz)) + f(f(x * ty) - f(y * tx))),
  ];
}

const DEG2RAD = f(Math.PI / 180);

export class ModelRenderStudioCamera {
  // _zoomValue, _zoomMoveValue (.ctor: 1), _moveValue, <ZoomDurationRatio>k__BackingField
  zoomValue = 0;
  zoomMoveValue = 1;
  moveValue = 0;
  zoomDurationRatio = 0;
  cameraSetting: Readonly<PerspectiveCameraSettingData> | null = null;
  fieldOfView = 50;
  readonly cameraLocalPosition: Vector3 = [...MODEL_RENDER_STUDIO_CAMERA.localPosition];
  readonly cameraLocalRotation: Quaternion = [...MODEL_RENDER_STUDIO_CAMERA.localRotation];
  cameraRootRotation: Quaternion = [0, 0, 0, 1];

  // Initialize (camera part): perspective with the setting's fov, y = TopLowerLimitPosition, then Zoom(0, _zoomMoveValue,
  // true).
  initialize(data: Readonly<PerspectiveCameraSettingData>) {
    this.cameraSetting = data;
    this.fieldOfView = data.fov;
    this.cameraLocalPosition[1] = data.topLowerLimitPosition;
    this.zoom(0, this.zoomMoveValue, true);
  }

  zoom(zoomValue: number, moveValue: number, isSetUp: boolean) {
    const setting = this.requireSetting();
    const accumulated = f(this.zoomValue + zoomValue);
    this.zoomValue = accumulated;
    const clamped = f(setting.zoomDuration * clamp01(f(accumulated / setting.zoomDuration)));
    this.zoomValue = clamped;
    if (!(clamped >= 0 || isSetUp)) return;
    this.zoomMoveValue = moveValue;
    this.calculateCameraZoom(moveValue, clamped);
    const ratio = clamp01(f(this.zoomValue / setting.zoomDuration));
    this.cameraLocalPosition[2] = f(setting.nearZ + f(f(setting.farZ - setting.nearZ) * fmaxf(ratio, 0)));
  }

  calculateCameraZoom(moveValue: number, zoomValue: number) {
    const setting = this.requireSetting();
    const ratio = clamp01(f(zoomValue / setting.zoomDuration));
    this.zoomDurationRatio = ratio;
    const r = fmaxf(ratio, 0);
    const bottom = f(setting.bottomLowerLimitPosition +
      f(f(setting.bottomUpperLimitPosition - setting.bottomLowerLimitPosition) * r));
    const range = f(f(setting.topLowerLimitPosition +
      f(f(setting.topUpperLimitPosition - setting.topLowerLimitPosition) * r)) - bottom);
    const move = moveValue >= 0 ? fminf(moveValue, 1) : 0;
    this.cameraLocalPosition[1] = f(bottom + f(move * range));
  }

  moveVertical(y: number) {
    if (this.zoomDurationRatio < 1) this.calculateCameraMovePosition(y);
  }

  calculateCameraMovePosition(moveValue: number) {
    const y = this.cameraLocalPosition[1];
    this.moveValue = y;
    const setting = this.requireSetting();
    const ratio = this.zoomDurationRatio < 0 ? 0 : fminf(this.zoomDurationRatio, 1);
    const bottom = f(setting.bottomLowerLimitPosition +
      f(f(setting.bottomUpperLimitPosition - setting.bottomLowerLimitPosition) * ratio));
    const top = f(setting.topLowerLimitPosition +
      f(f(setting.topUpperLimitPosition - setting.topLowerLimitPosition) * ratio));
    const moved = f(y + moveValue);
    const lower = moved < bottom ? bottom : moved;
    const next = lower <= top ? lower : top;
    this.moveValue = next;
    let zoomMoveValue = 0;
    if (bottom !== top) {
      const t = f(f(next - bottom) / f(top - bottom));
      if (t >= 0) zoomMoveValue = fminf(t, 1);
    }
    this.zoomMoveValue = zoomMoveValue;
    this.cameraLocalPosition[1] = next;
  }

  // cameraRoot.Rotate(Vector3.up, -x) while a model is shown (Space.Self: local rotation * AngleAxis(-x, up)).
  rotate(x: number, _y: number, hasModel: boolean) {
    if (!hasModel) return;
    const half = f(f(f(-x) * DEG2RAD) * 0.5);
    this.cameraRootRotation = multiply(this.cameraRootRotation, [0, f(Math.sin(half)), 0, f(Math.cos(half))]);
  }

  // Render camera world pose (the studio root sits at the origin with identity rotation).
  cameraWorldPosition(): Vector3 {
    return rotate(this.cameraRootRotation, this.cameraLocalPosition);
  }

  cameraWorldRotation(): Quaternion {
    return multiply(this.cameraRootRotation, this.cameraLocalRotation);
  }

  private requireSetting() {
    if (!this.cameraSetting) throw new Error("ModelRenderStudio camera is not initialized");
    return this.cameraSetting;
  }
}
