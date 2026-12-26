// CostumeShop character scale (7.0.0), from the master character height (cm; callers pass metres = cm / 100):
// CharacterModelRenderStudio.ChangeModelCore 0x63cb988 heightRate = ((height - 160) * 0.5 + 160) / height, then
// ModelUtility.CreateCharacterModel 0x505b200 passes height * heightRate * 0.01 to CombineCharacterModel, and
// CharacterModel.Setup 0x540faf8 sets PositionNote.localScale = Vector3.one * that (ConstraintSetup gets the same value).
// float32 like the player.

const f = Math.fround;
const FALLBACK_HEIGHT_METERS = 1.6;

function heightCentimeters(masterHeightMeters: number) {
  const meters = Number.isFinite(masterHeightMeters) && masterHeightMeters > 0 ? masterHeightMeters : FALLBACK_HEIGHT_METERS;
  return f(meters * 100);
}

export function resolveCostumeShopHeightRate(masterHeightMeters: number) {
  const height = heightCentimeters(masterHeightMeters);
  return f(f(f(f(height - 160) * 0.5) + 160) / height);
}

export function resolveCostumeShopModelScale(masterHeightMeters: number) {
  const height = heightCentimeters(masterHeightMeters);
  return f(f(height * resolveCostumeShopHeightRate(masterHeightMeters)) * 0.01);
}
