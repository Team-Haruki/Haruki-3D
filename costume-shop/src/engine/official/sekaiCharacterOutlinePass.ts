// Sekai.Rendering.SekaiCharacterOutlinePass.UpdateOutline (0xAB5A97C), run at BeforeRendering by the CostumeShop
// renderer's SekaiCharacterOutlineFeature. Settings: the feature in SceneSekaiRenderer (7.0.0 globalgamemanagers.assets
// pathId 11369): width 0.04..0.95, distance 0.45..20, FOV curve of two unweighted keys, ClampForever.

import type { UnityShaderGlobals } from "../../materials/official/unityShaderGlobals";

const SETTINGS = {
  outlineWidthMin: 0.03999999910593033,
  outlineWidthMax: 0.949999988079071,
  outlineDistanceNear: 0.44999998807907104,
  outlineDistanceFar: 20,
  // Keyframe(time, value, inTangent, outTangent); weightedMode None on both keys.
  fovCurve: [
    { time: -0.013763427734375, value: 27.81246566772461, outTangent: -0.13214513659477234 },
    { time: 100.92341613769531, value: -0.03620624542236328, inTangent: -0.5713597536087036 },
  ],
} as const;

// UnityEngine.AnimationCurve.Evaluate for two unweighted keys (cubic Hermite, tangents scaled by the key distance);
// ClampForever outside the keys.
export function evaluateOutlineFovCurve(time: number) {
  const [a, b] = SETTINGS.fovCurve;
  if (time <= a.time) return a.value;
  if (time >= b.time) return b.value;
  const dt = b.time - a.time;
  const t = (time - a.time) / dt;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * a.value +
    (t3 - 2 * t2 + t) * dt * a.outTangent +
    (-2 * t3 + 3 * t2) * b.value +
    (t3 - t2) * dt * b.inTangent
  );
}

export function updateSekaiCharacterOutline(globals: UnityShaderGlobals, fieldOfView: number) {
  const curveValue = evaluateOutlineFovCurve(fieldOfView);
  globals.setVector(
    "_SekaiOutlineWidth",
    Math.fround(SETTINGS.outlineWidthMin * 0.01),
    Math.fround(SETTINGS.outlineWidthMax * 0.01),
    0,
    0
  );
  globals.setVector(
    "_SekaiOutlineFactor",
    SETTINGS.outlineDistanceNear,
    Math.fround(1 / (SETTINGS.outlineDistanceFar - SETTINGS.outlineDistanceNear)),
    Math.fround(fieldOfView / curveValue),
    0
  );
}
