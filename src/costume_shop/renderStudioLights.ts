// The CostumeShop studio light rig of ModelRenderStudioBase.Initialize (7.0.0 RVA 0x63D6E7C): every light is a
// Resources prefab instantiated under CameraRoot (GraphicsUtility.Create*), then
// - SekaiGlobalSettings.quality = 300 (so Shader.globalMaximumLOD = 300);
// - directional light localEulerAngles = CharacterLightConstants.DIRECTIONAL_LIGHT_ROTATION (-15, 50, 0);
// - character ambient light #0 color = CHARACTER_AMBIENT_LIGHT_COLOR (0.5, 0.5, 0.5, 1);
// - rim light Setup(0, renderCamera, CHARACTER_RIM_LIGHT_RANGE 7), color = CHARACTER_RIM_LIGHT_COLOR (0.5, 0.5, 0.5, 1),
//   localEulerAngles = CHARACTER_RIM_LIGHT_ROTATION (20, -60, 0);
// - a global spot light (left at its prefab values).
// CharacterLightConstants .cctor 0x51B9AD8 holds the constants. CameraRoot turns with the view drag, and the lights with
// it.

import {
SekaiCharacterAmbientLight,
SekaiCharacterRimLight,
SekaiDirectionalLight,
SekaiGlobalSettings,
SekaiGlobalSpotLight,
type UnityQuaternion,
type UnityVector3,
} from "../engine/official/sekaiLightComponents";
import { UnityShaderGlobals } from "../materials/official/unityShaderGlobals";

export const CHARACTER_LIGHT_CONSTANTS = {
  DIRECTIONAL_LIGHT_ROTATION: [-15, 50, 0] as const,
  CHARACTER_RIM_LIGHT_ROTATION: [20, -60, 0] as const,
  CHARACTER_RIM_LIGHT_COLOR: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
  CHARACTER_RIM_LIGHT_RANGE: 7,
  CHARACTER_AMBIENT_LIGHT_COLOR: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
};

export class CostumeShopRenderStudioLights {
  readonly globals: UnityShaderGlobals;
  readonly settings = new SekaiGlobalSettings();
  readonly directional = new SekaiDirectionalLight();
  readonly ambient = new SekaiCharacterAmbientLight();
  readonly rim = new SekaiCharacterRimLight();
  readonly spot = new SekaiGlobalSpotLight();

  constructor(globals = new UnityShaderGlobals()) {
    this.globals = globals;
    const c = CHARACTER_LIGHT_CONSTANTS;
    this.settings.quality = 300;
    this.ambient.formationId = 0; // CreateCharacterAmbientLight(0, cameraRoot)
    this.rim.setup(0, null, c.CHARACTER_RIM_LIGHT_RANGE);
    this.rim.rimColor = { ...c.CHARACTER_RIM_LIGHT_COLOR };
    this.rim.transform.setLocalEulerAngles(...c.CHARACTER_RIM_LIGHT_ROTATION);
    this.directional.transform.setLocalEulerAngles(...c.DIRECTIONAL_LIGHT_ROTATION);
    this.ambient.ambientColor = { ...c.CHARACTER_AMBIENT_LIGHT_COLOR };
    this.directional.start();
  }

  // CameraRoot pose in Unity space (the caller converts the engine camera root once). Lights sit at local origin.
  setCameraRoot(rotation: UnityQuaternion, position: UnityVector3) {
    for (const transform of [this.directional.transform, this.rim.transform, this.spot.transform]) {
      transform.parentRotation = rotation;
      transform.position = position;
    }
  }

  // One frame of the components' Update bodies.
  update() {
    this.settings.update(this.globals);
    this.directional.update(this.globals);
    this.ambient.update(this.globals);
    this.rim.update(this.globals);
    this.spot.update(this.globals);
  }
}
