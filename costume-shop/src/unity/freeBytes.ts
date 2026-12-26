type Bytes = ArrayBufferLike & { transfer?(length: number): ArrayBuffer };

// Gives memory back now. A browser collects unused buffers some time later, and while a show loads that is hundreds of
// megabytes too late for a phone. Nobody may use the bytes any more: they are gone for every view of them.
export function freeBuffer(buffer: Bytes) {
  if (buffer.byteLength) buffer.transfer?.(0);
}

// The same for an array that has its memory to itself; a view of something larger stays.
export function freeBytes({ buffer, byteLength }: ArrayBufferView) {
  if (byteLength === buffer.byteLength) freeBuffer(buffer);
}
