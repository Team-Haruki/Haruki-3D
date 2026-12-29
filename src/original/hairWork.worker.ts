import { runHairTask,type HairTask } from "./hairTasks";

const scope = self as unknown as { onmessage: (event: MessageEvent<HairTask>) => void; postMessage(message: unknown, transfer?: Transferable[]): void };
scope.onmessage = ({ data }) => {
  try {
    const result = runHairTask(data);
    // Recoloured atlases go over without a copy.
    scope.postMessage(result, data.name === "recolorHair" ? (result as Uint8Array[]).map(pixels => pixels.buffer as ArrayBuffer) : []);
  } catch (error) {
    scope.postMessage(String(error));
  }
};
