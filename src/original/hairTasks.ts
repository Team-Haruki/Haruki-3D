// What takes long about a borrowed hair, a tenth to a third of a second each, by name (hairWork.ts does it in workers).

import { findHairOrnaments } from "./hairOrnaments";
import { hairTones,recolorHair,type HairTones,type RgbaPixels } from "./hairRecolor";

const tasks = {
  recolorHair,
  findHairOrnaments,
  /** The tones of several parts of one hair. */
  hairTonesOf: (parts: { image: RgbaPixels; classes: Uint8Array }[]): (HairTones | null)[] => parts.map(({ image, classes }) => hairTones(image, classes)),
};
export type HairTasks = typeof tasks;
export type HairTask = { [K in keyof HairTasks]: { name: K; args: Parameters<HairTasks[K]> } }[keyof HairTasks];

export const runHairTask = ({ name, args }: HairTask): unknown => (tasks[name] as (...args: unknown[]) => unknown)(...args);
