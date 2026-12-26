// The game's choice of a 3D model motion bundle, ported from 7.1.0 and run on the host's master rows and the
// AssetBundleInfo (src/unity/originalContent.ts):
// - AssetBundleNames.GetModel3DMotionBundleName 0x6222F9C (character: MasterGameCharacterUnit, Model3dMotionType):
//   Costume: "character/motion/costume_setting/" + GetRandomMasterGameCharacterUnit3DMotion(the unit of
//            (gameCharacterId, UnitType), costume_setting).assetbundleName;
//   Result:  string.Format("model3d/motion/result/{0:00}", character.id);
//   Preview: "character/motion/costume_setting/" + ("ladies" when MasterGameCharacter.figure is "ladies" or "girls",
//            else "mens");
//   then AssetBundleManager.ExistsBundleFile 0x6216028 (the server bundle list), else "model3d/motion/result/01".
// - MasterDataManager.GetRandomMasterGameCharacterUnit3DMotion 0x62A5E50: the rows of that unit and motion type,
//   one at UnityEngine.Random.Range(0, count); none logs an error and returns null (the caller then throws).
// PlayMotionCore plays any of them with ChangeMotionWithLoop (face / face_loop, motion / motion_loop); the Preview
// bundles have only the loops. No 7.1.0 screen calls PlayMotion with Result or Preview.

// Sekai.Model3dMotionType.
export type Model3dMotionType = "costume" | "result" | "preview";

export type MasterGameCharacter = { id: number; figure: string };
export type MasterGameCharacterUnit = { id: number; gameCharacterId: number; unit: string };
export type MasterGameCharacterUnit3dMotion = { id: number; gameCharacterUnitId: number; motionType: string; assetbundleName: string };

// The master rows GetModel3DMotionBundleName reads.
export type Model3dMotionMaster = {
  gameCharacters: MasterGameCharacter[];
  gameCharacterUnits: MasterGameCharacterUnit[];
  gameCharacterUnit3dMotions: MasterGameCharacterUnit3dMotion[];
};

export const MODEL3D_MOTION_FALLBACK_BUNDLE = "model3d/motion/result/01";
const COSTUME_SETTING = "character/motion/costume_setting/";

// MasterDataManager.GetMasterGameCharacterUnit(gameCharacterId, UnitType).
export function getMasterGameCharacterUnit(master: Model3dMotionMaster, gameCharacterId: number, unit: string | null) {
  const found = master.gameCharacterUnits.find((u) => u.gameCharacterId === gameCharacterId && u.unit === unit);
  if (!found) throw new Error(`gameCharacterUnits has no unit ${unit ?? "(none)"} of character ${gameCharacterId}`);
  return found;
}

// MasterDataManager.GetRandomMasterGameCharacterUnit3DMotion 0x62A5E50.
export function getRandomMasterGameCharacterUnit3DMotion(
  master: Model3dMotionMaster,
  unitId: number,
  motionType: string,
  random: () => number = Math.random
) {
  const motions = master.gameCharacterUnit3dMotions.filter((m) => m.motionType === motionType && m.gameCharacterUnitId === unitId);
  return motions.length ? motions[Math.floor(random() * motions.length)]! : null;
}

// AssetBundleNames.GetModel3DMotionBundleName 0x6222F9C.
export function getModel3DMotionBundleName(
  master: Model3dMotionMaster,
  character: MasterGameCharacterUnit,
  motionType: Model3dMotionType,
  existsBundleFile: (bundleName: string) => boolean,
  random: () => number = Math.random
): string {
  let name: string;
  if (motionType === "preview") {
    const gameCharacter = master.gameCharacters.find((c) => c.id === character.gameCharacterId);
    if (!gameCharacter) throw new Error(`gameCharacters has no character ${character.gameCharacterId}`);
    name = COSTUME_SETTING + (gameCharacter.figure === "ladies" || gameCharacter.figure === "girls" ? "ladies" : "mens");
  } else if (motionType === "result") {
    name = `model3d/motion/result/${String(character.id).padStart(2, "0")}`;
  } else {
    const unit = getMasterGameCharacterUnit(master, character.gameCharacterId, character.unit);
    const motion = getRandomMasterGameCharacterUnit3DMotion(master, unit.id, "costume_setting", random);
    if (!motion) throw new Error(`gameCharacterUnit ${unit.id} has no costume_setting motion`);
    name = COSTUME_SETTING + motion.assetbundleName;
  }
  return existsBundleFile(name) ? name : MODEL3D_MOTION_FALLBACK_BUNDLE;
}

// A motion a host can offer (Haruki, not a game screen): the role whose motion it is and which of its motions, as a
// recipe takes them (motionRoleId, motionType).
export type Model3dMotionEntry = {
  motionType: Model3dMotionType;
  motionRoleId: string;
  // The unit's character and unit; null for a preview loop, which is per figure.
  characterId: number | null;
  unit: string | null;
  figure: "ladies" | "mens" | null;
};

// Every motion the kernel can play from this content: each unit's CostumeShop motion (costume_setting) and Live result
// motion whose bundle the AssetBundleInfo lists, in gameCharacterUnits order, then the two preview loops, each named by
// the first unit of that figure (the bundle GetModel3DMotionBundleName picks for it).
export function listModel3dMotions(
  master: Model3dMotionMaster,
  existsBundleFile: (bundleName: string) => boolean
): Model3dMotionEntry[] {
  const units = [...master.gameCharacterUnits].sort((a, b) => a.id - b.id);
  const entries: Model3dMotionEntry[] = [];
  for (const unit of units) {
    const motionRoleId = `${unit.gameCharacterId}:${unit.unit}`;
    const own = { motionRoleId, characterId: unit.gameCharacterId, unit: unit.unit, figure: null };
    const costume = master.gameCharacterUnit3dMotions.some((m) =>
      m.gameCharacterUnitId === unit.id && m.motionType === "costume_setting" && existsBundleFile(COSTUME_SETTING + m.assetbundleName));
    if (costume) entries.push({ motionType: "costume", ...own });
    if (existsBundleFile(`model3d/motion/result/${String(unit.id).padStart(2, "0")}`)) entries.push({ motionType: "result", ...own });
  }
  const figures = new Map(master.gameCharacters.map((c) => [c.id, c.figure === "ladies" || c.figure === "girls" ? "ladies" : "mens"] as const));
  for (const figure of ["ladies", "mens"] as const) {
    const unit = units.find((u) => figures.get(u.gameCharacterId) === figure);
    if (unit && existsBundleFile(COSTUME_SETTING + figure)) {
      entries.push({ motionType: "preview", motionRoleId: `${unit.gameCharacterId}:${unit.unit}`, characterId: null, unit: null, figure });
    }
  }
  return entries;
}
