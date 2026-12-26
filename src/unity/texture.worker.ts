import { decodePixels } from "./textureDecoding";
import type { OriginalTexturePayload } from "./texturePixels";

const scope = self as unknown as { onmessage: (event: MessageEvent<OriginalTexturePayload>) => void; postMessage(message: unknown, transfer?: Transferable[]): void };
scope.onmessage = ({ data }) => {
  decodePixels(data).then(levels => scope.postMessage(levels, levels.map(level => level.data.buffer)), error => scope.postMessage(String(error)));
};
