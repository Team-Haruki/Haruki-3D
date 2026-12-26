// The CostumeShop lights (captured CostumeShopController / scene light values) and the preview light state.

export type Vec3 = {
  x: number;
  y: number;
  z: number;
};

export type PreviewLightState = {
  x: number;
  y: number;
  z: number;
  intensity: number;
  ambient: number;
  shadowThreshold: number;
  shadowWeight: number;
  characterAmbient: number;
  rimColorAlpha: number;
  rimRange: number;
  rimEdgeSmoothness: number;
  rimEmission: number;
  rimLightInfluence: number;
  rimShadowSharpness: number;
};

// These are the captured CostumeShop world forwards at CameraRoot yaw zero,
// converted into the viewer's mirrored-X basis. They deliberately remain the
// captured values instead of being reconstructed from serialized Euler angles.
// A host that rotates CameraRoot must rotate the camera and both directions by
// the same yaw.
export const sekaiCostumeShopDirectionalLightRotationDegrees: Vec3 = {
  x: -15,
  y: 50,
  z: 0,
};

export const sekaiCostumeShopDirectionalLightDirection: Vec3 = {
  x: -0.7127446532249451,
  y: 0.258819043636322,
  z: 0.6519262194633484,
};

export const sekaiCostumeShopRimLightDirection: Vec3 = {
  x: 0.833125114440918,
  y: -0.3420201539993286,
  z: 0.43465474247932434,
};

export const sekaiCostumeShopControllerDefaults = {
  ambientColor: { r: 0.5, g: 0.5, b: 0.5 },
  ambientIntensity: 1,
  specularColor: { r: 1, g: 1, b: 1 },
  specularIntensity: 1,
  rimColor: { r: 0.5, g: 0.5, b: 0.5 },
  rimColorAlpha: 1,
  rimRange: 7,
  rimEdgeSmoothness: 0.0010000000474974513,
  rimEmission: 0,
  rimLightInfluence: 1,
  shadowRimColor: { r: 0, g: 0, b: 0 },
  rimShadowSharpness: 0.5,
} as const;

export const previewLightDirectionFit: Vec3 =
  sekaiCostumeShopDirectionalLightDirection;

export const previewShadowThresholdFit = 0.40625;

export const previewLightDefaults: PreviewLightState = {
  x: previewLightDirectionFit.x,
  y: previewLightDirectionFit.y,
  z: previewLightDirectionFit.z,
  intensity: 1,
  ambient: 0,
  shadowThreshold: previewShadowThresholdFit,
  shadowWeight: 1,
  characterAmbient: sekaiCostumeShopControllerDefaults.ambientIntensity,
  rimColorAlpha: sekaiCostumeShopControllerDefaults.rimColorAlpha,
  rimRange: sekaiCostumeShopControllerDefaults.rimRange,
  rimEdgeSmoothness: sekaiCostumeShopControllerDefaults.rimEdgeSmoothness,
  rimEmission: sekaiCostumeShopControllerDefaults.rimEmission,
  rimLightInfluence: sekaiCostumeShopControllerDefaults.rimLightInfluence,
  rimShadowSharpness: sekaiCostumeShopControllerDefaults.rimShadowSharpness,
};
