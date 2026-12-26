import { freeBytes } from "../unity/freeBytes";
import { unpackPart,type UnpackJob } from "./unpack";

const scope = self as unknown as { onmessage: (event: MessageEvent<UnpackJob>) => void; postMessage(message: unknown, transfer?: Transferable[]): void };
scope.onmessage = ({ data }) => {
  try {
    const { decoder, job } = data;
    const bytes = unpackPart(decoder, job);
    scope.postMessage(bytes, [bytes.buffer]);
    freeBytes(job instanceof Uint8Array ? job : job.bytes);
  } catch (error) {
    scope.postMessage(String(error));
  }
};
