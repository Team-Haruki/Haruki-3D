import { recolorHair,type HairRecolorJob } from "./hairRecolor";

const scope = self as unknown as { onmessage: (event: MessageEvent<HairRecolorJob>) => void; postMessage(message: unknown, transfer?: Transferable[]): void };
scope.onmessage = ({ data }) => {
  try {
    const atlases = recolorHair(data);
    scope.postMessage(atlases, atlases.map(pixels => pixels.buffer as ArrayBuffer));
  } catch (error) {
    scope.postMessage(String(error));
  }
};
