// TS ports of the game's light components (7.0.0) that write the character shader globals. Each class keeps the
// serialized fields of its Resources prefab (Core/Common/...; values read from the 7.0.0 APK prefabs) and its Update
// body. All vectors are Unity space; transforms are plain Unity rotations (the engine's X mirror is applied by the
// caller once, at the camera-root boundary).

import type { UnityShaderGlobals } from "../../materials/official/unityShaderGlobals";

export type UnityQuaternion = readonly [number, number, number, number]; // x, y, z, w
export type UnityVector3 = readonly [number, number, number];
export type UnityColor = { r: number; g: number; b: number; a: number };

const DEG2RAD = Math.PI / 180;

// UnityEngine.Quaternion.Euler: Z, then X, then Y (q = qy * qx * qz).
export function unityQuaternionEuler(x: number, y: number, z: number): UnityQuaternion {
  const hx = x * DEG2RAD * 0.5;
  const hy = y * DEG2RAD * 0.5;
  const hz = z * DEG2RAD * 0.5;
  const qx: UnityQuaternion = [Math.sin(hx), 0, 0, Math.cos(hx)];
  const qy: UnityQuaternion = [0, Math.sin(hy), 0, Math.cos(hy)];
  const qz: UnityQuaternion = [0, 0, Math.sin(hz), Math.cos(hz)];
  return unityQuaternionMultiply(unityQuaternionMultiply(qy, qx), qz);
}

export function unityQuaternionMultiply(a: UnityQuaternion, b: UnityQuaternion): UnityQuaternion {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
    a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function unityRotate(q: UnityQuaternion, v: UnityVector3): UnityVector3 {
  // UnityEngine.Quaternion * Vector3
  const [x, y, z, w] = q;
  const num = x * 2;
  const num2 = y * 2;
  const num3 = z * 2;
  const num4 = x * num;
  const num5 = y * num2;
  const num6 = z * num3;
  const num7 = x * num2;
  const num8 = x * num3;
  const num9 = y * num3;
  const num10 = w * num;
  const num11 = w * num2;
  const num12 = w * num3;
  return [
    (1 - (num5 + num6)) * v[0] + (num7 - num12) * v[1] + (num8 + num11) * v[2],
    (num7 + num12) * v[0] + (1 - (num4 + num6)) * v[1] + (num9 - num10) * v[2],
    (num8 - num11) * v[0] + (num9 + num10) * v[1] + (1 - (num4 + num5)) * v[2],
  ];
}

export function unityForward(q: UnityQuaternion): UnityVector3 {
  return unityRotate(q, [0, 0, 1]);
}

// UnityEngine.Mathf.GammaToLinearSpace (exact sRGB curve, as the engine's native implementation).
export function unityGammaToLinearSpace(value: number) {
  if (value <= 0.04045) {
    return value / 12.92;
  }
  if (value < 1) {
    return Math.pow((value + 0.055) / 1.055, 2.4);
  }
  return Math.pow(value, 2.2);
}

// A child transform of a rotating parent (the studio CameraRoot).
export class UnityLightTransform {
  localRotation: UnityQuaternion = [0, 0, 0, 1];
  parentRotation: UnityQuaternion = [0, 0, 0, 1];
  position: UnityVector3 = [0, 0, 0];

  get rotation(): UnityQuaternion {
    return unityQuaternionMultiply(this.parentRotation, this.localRotation);
  }

  get forward(): UnityVector3 {
    return unityForward(this.rotation);
  }

  setLocalEulerAngles(x: number, y: number, z: number) {
    this.localRotation = unityQuaternionEuler(x, y, z);
  }
}

// Sekai.Core.SekaiGlobalSettings: Core/Common/SekaiGlobalSettings prefab fog (1,1,1,1) 1..300, intensity 1, quality 500.
export class SekaiGlobalSettings {
  fogColor: UnityColor = { r: 1, g: 1, b: 1, a: 1 };
  fogStart = 1;
  fogEnd = 300;
  // Moves the fog away from a viewer's camera that stands further back than the authored one.
  fogShift = 0;
  intensity = 1;
  quality = 500;

  // Update 0x5404AA0
  update(globals: UnityShaderGlobals) {
    globals.maximumLOD = this.quality;
    if (this.fogStart >= this.fogEnd) {
      globals.setVector("_SekaiFogFactor", 1, 0, 0, 0);
    } else {
      globals.setVector(
        "_SekaiFogFactor",
        Math.fround((this.fogEnd + this.fogShift) / (this.fogEnd - this.fogStart)),
        Math.fround(1 / (this.fogEnd - this.fogStart)),
        0,
        0
      );
    }
    globals.setColor("_SekaiFogColor", this.fogColor);
    globals.setFloat("_SekaiAllLightIntensity", this.intensity);
  }
}

// Sekai.SekaiCharacterDirectionalLight; prefab values, then Initialize (called by SekaiDirectionalLight.Start).
export class SekaiCharacterDirectionalLight {
  useFaceShadowLimiter = true;
  faceShadowLimitRange = 0;
  shadowTexWeight = 0;
  useShadowFade = false;
  fade = 1;
  shadowWidth = 0;
  useHsvControl = false;
  hue = 0;
  saturation = 0.5;
  value = 0.5;
  contrast = 0.5;

  // Initialize 0x62943D0 (inlined into SekaiDirectionalLight.Start 0x6294464); does not reset fade
  initialize() {
    this.useShadowFade = false;
    this.shadowWidth = 0;
    this.useHsvControl = false;
    this.useFaceShadowLimiter = true;
    this.faceShadowLimitRange = 0;
    this.shadowTexWeight = 1;
    this.hue = 0;
    this.saturation = 0.5;
    this.value = 0.5;
    this.contrast = 0.5;
  }
}

// Sekai.SekaiDirectionalLight: Core/Common/Light/SekaiDirectionalLight prefab shadow color (1,1,1,1), threshold 0.40625.
export class SekaiDirectionalLight {
  readonly transform = new UnityLightTransform();
  readonly characterDirectionalLightData = new SekaiCharacterDirectionalLight();
  shadowColor: UnityColor = { r: 1, g: 1, b: 1, a: 1 };
  shadowThreshold = 0.40625;

  // Start 0x6294464
  start() {
    this.characterDirectionalLightData.initialize();
  }

  // Update 0x6294504
  update(globals: UnityShaderGlobals) {
    const forward = this.transform.forward;
    globals.setVector("_WorldSpaceLightPos0", forward[0], forward[1], forward[2], 0);
    globals.setVector("_SekaiDirectionalLight", forward[0], forward[1], forward[2], 0);
    globals.setColor("_SekaiShadowColor", this.shadowColor);
    globals.setFloat("_SekaiShadowThreshold", this.shadowThreshold);
    // characterDirectionalLightData.UpdateDatas (0x6294400) is empty.
  }
}

const FORMATION_CAPACITY = 12; // SekaiCharacterAmbientLight / SekaiCharacterRimLight .cctor

type Vec4 = [number, number, number, number];
const colorVector = (color: UnityColor): Vec4 => [color.r, color.g, color.b, color.a];

// Sekai.Core.SekaiCharacterAmbientLight: prefab ambient (0.5,0.5,0.5,1) intensity 1, specular (1,1,1,1),
// outline (0,0,0,1) blending 0.5. The static arrays are shared by every instance (formationId slots).
export class SekaiCharacterAmbientLight {
  static readonly intensityArray = new Array<number>(FORMATION_CAPACITY).fill(0);
  static readonly colorArray: Vec4[] = Array.from({ length: FORMATION_CAPACITY }, () => [0, 0, 0, 0]);
  static readonly specularColorArray: Vec4[] = Array.from({ length: FORMATION_CAPACITY }, () => [0, 0, 0, 0]);
  static readonly outlineColorArray: Vec4[] = Array.from({ length: FORMATION_CAPACITY }, () => [0, 0, 0, 0]);
  static readonly outlineBlendingArray = new Array<number>(FORMATION_CAPACITY).fill(0);

  ambientColor: UnityColor = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
  intensity = 1;
  specularColor: UnityColor = { r: 1, g: 1, b: 1, a: 1 };
  outlineColor: UnityColor = { r: 0, g: 0, b: 0, a: 1 };
  outlineBlending = 0.5;
  formationId = 0;

  // Update 0x5403668
  update(globals?: UnityShaderGlobals) {
    const self = SekaiCharacterAmbientLight;
    self.intensityArray[this.formationId] = this.intensity;
    self.colorArray[this.formationId] = colorVector(this.ambientColor);
    self.specularColorArray[this.formationId] = colorVector(this.specularColor);
    self.outlineColorArray[this.formationId] = colorVector(this.outlineColor);
    self.outlineBlendingArray[this.formationId] = this.outlineBlending;
    if (globals) self.publish(globals);
  }

  static publish(globals: UnityShaderGlobals) {
    const self = SekaiCharacterAmbientLight;
    globals.setFloatArray("_SekaiCharacterAmbientLightIntensityArray", self.intensityArray);
    globals.setVectorArray("_SekaiCharacterAmbientLightColorArray", self.colorArray);
    globals.setVectorArray("_SekaiCharacterSpecularColorArray", self.specularColorArray);
    globals.setVectorArray("_SekaiCharacterOutlineColorArray", self.outlineColorArray);
    globals.setFloatArray("_SekaiCharacterOutlineBlendingArray", self.outlineBlendingArray);
  }
}

// Sekai.Core.SekaiCharacterRimLight: prefab color (1,1,1,1), range 1, edge 0.001, emission 0, TransformForward,
// direction vector (-1,0,0), light influence 1, no shadow color, shadow rim (0,0,0,1), sharpness 0.5.
export class SekaiCharacterRimLight {
  static readonly lightArray: Vec4[] = Array.from({ length: FORMATION_CAPACITY }, () => [0, 0, 0, 0]);
  static readonly colorArray: Vec4[] = Array.from({ length: FORMATION_CAPACITY }, () => [0, 0, 0, 0]);
  static readonly shadowColorArray: Vec4[] = Array.from({ length: FORMATION_CAPACITY }, () => [0, 0, 0, 0]);
  static readonly factorArray: Vec4[] = Array.from({ length: FORMATION_CAPACITY }, () => [0, 0, 0, 0]);
  static readonly shadowSharpnessArray = new Array<number>(FORMATION_CAPACITY).fill(0);

  readonly transform = new UnityLightTransform();
  rimColor: UnityColor = { r: 1, g: 1, b: 1, a: 1 };
  range = 1;
  edgeSmoothness = 0.0010000000474974513;
  emission = 0;
  directionMode: 0 | 1 = 0; // TransformForward, ScreenVector
  rimDirectionVector: UnityVector3 = [-1, 0, 0];
  lightInfluence = 1;
  isUseShadowColor = false;
  shadowRimColor: UnityColor = { r: 0, g: 0, b: 0, a: 1 };
  shadowSharpness = 0.5;
  formationId = 0;
  mainCameraLocalToWorld: readonly number[] | null = null; // column-major 4x4, Unity space

  // Setup 0x5403B00
  setup(formationId: number, mainCameraLocalToWorld: readonly number[] | null, range: number) {
    this.mainCameraLocalToWorld = mainCameraLocalToWorld;
    this.formationId = formationId;
    this.range = range;
  }

  // GetRimLightDirection 0x5403B34
  private getRimLightDirection(): UnityVector3 {
    let v: UnityVector3;
    if (this.directionMode === 1) {
      const m = this.mainCameraLocalToWorld;
      if (!m) {
        throw new Error("SekaiCharacterRimLight ScreenVector needs the main camera");
      }
      const [dx, dy, dz] = [-this.rimDirectionVector[0], -this.rimDirectionVector[1], -this.rimDirectionVector[2]];
      const x = m[0] * dx + m[4] * dy + m[8] * dz;
      const y = m[1] * dx + m[5] * dy + m[9] * dz;
      const z = m[2] * dx + m[6] * dy + m[10] * dz;
      const magnitude = Math.sqrt(z * z + (x * x + y * y));
      v = magnitude <= 1e-5 ? [0, 0, 0] : [x / magnitude, y / magnitude, z / magnitude];
    } else {
      v = this.transform.forward;
    }
    const length = Math.sqrt(v[2] * v[2] + (v[0] * v[0] + v[1] * v[1]));
    if (length <= 1e-5) {
      return [0, 0, 0];
    }
    return [v[0] / length, v[1] / length, v[2] / length];
  }

  // Update 0x5403E48
  update(globals?: UnityShaderGlobals) {
    const self = SekaiCharacterRimLight;
    const direction = this.getRimLightDirection();
    self.lightArray[this.formationId] = [direction[0], direction[1], direction[2], 0];
    self.colorArray[this.formationId] = colorVector(this.rimColor);
    self.shadowColorArray[this.formationId] = colorVector(this.isUseShadowColor ? this.shadowRimColor : this.rimColor);
    self.factorArray[this.formationId] = [
      this.range,
      this.emission,
      this.edgeSmoothness,
      unityGammaToLinearSpace(this.lightInfluence),
    ];
    self.shadowSharpnessArray[this.formationId] = this.shadowSharpness;
    if (globals) self.publish(globals);
  }

  static publish(globals: UnityShaderGlobals) {
    const self = SekaiCharacterRimLight;
    globals.setVectorArray("_SekaiRimLightArray", self.lightArray);
    globals.setVectorArray("_SekaiRimLightColorArray", self.colorArray);
    globals.setVectorArray("_SekaiShadowRimLightColorArray", self.shadowColorArray);
    globals.setVectorArray("_SekaiRimLightFactor", self.factorArray);
    globals.setFloatArray("_SekaiRimLightShadowSharpnessArray", self.shadowSharpnessArray);
  }
}

// Sekai.SekaiGlobalSpotLight: prefab outer color (1,1,1,1), radius 999 / 1000. _SekaiGlobalSpotLightEnabled is only
// written by SetGlobalSpotLightEnabled (0x54334D8), so it stays 0 unless a caller enables it.
export class SekaiGlobalSpotLight {
  readonly transform = new UnityLightTransform();
  outerColor: UnityColor = { r: 1, g: 1, b: 1, a: 1 };
  radiusNear = 999;
  radiusFar = 1000;

  // Update 0x6294E60
  update(globals: UnityShaderGlobals) {
    const p = this.transform.position;
    globals.setVector("_SekaiGlobalSpotLightPos", p[0], p[1], p[2], 0);
    globals.setColor("_SekaiGlobalSpotLightColor", this.outerColor);
    globals.setFloat("_SekaiGlobalSpotLightRadiusNear", this.radiusNear * this.radiusNear);
    globals.setFloat("_SekaiGlobalSpotLightRadiusFar", this.radiusFar * this.radiusFar);
  }
}
