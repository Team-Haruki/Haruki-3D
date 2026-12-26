export type BundleProgress = { received: number; total: number | null; active: number };

type BundleBytes = { bytes: ArrayBuffer; encoding: string; requests: number };
type ByteProgress = (received: number, total: number | null) => void;
// The first `count` bytes of a file have arrived. When a download starts over, `bytes` is another array.
type Arrived = (bytes: Uint8Array<ArrayBuffer>, count: number) => void;

async function download(url: URL, signal?: AbortSignal, arrived?: Arrived, progress?: ByteProgress): Promise<BundleBytes> {
  let received = 0;
  let total: number | null = null;
  let validator: string | undefined;
  let encoding = "";
  let buffer: Uint8Array<ArrayBuffer> | undefined;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let stalled = 0, requests = 0;

  for (;;) {
    signal?.throwIfAborted();
    const offset = validator ? received : 0;
    try {
      const headers = validator && offset ? { Range: `bytes=${offset}-`, "If-Range": validator } : undefined;
      requests++;
      const response = await fetch(url, { headers, signal });
      const etag = response.headers.get("ETag");
      encoding = response.headers.get("Content-Encoding")?.toLowerCase() ?? "";
      const identity = !encoding || encoding === "identity";
      let stop: number | null;

      if (response.status === 206) {
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range") ?? "");
        const [start, end, size] = range?.slice(1).map(Number) ?? [];
        if (!offset || !identity || etag !== validator || start !== offset || !Number.isSafeInteger(end)
          || !Number.isSafeInteger(size) || end < start || end >= size || (total !== null && total !== size)) {
          await response.body?.cancel();
          throw new Error(`${url.pathname}: invalid resume response at byte ${offset}`);
        }
        total = size;
        stop = end + 1;
      } else if (response.status === 200) {
        // A full response may replace the old entity or come from a host that ignored Range.
        received = 0;
        chunks.length = 0;
        const length = Number(response.headers.get("Content-Length") ?? NaN);
        total = identity && Number.isSafeInteger(length) && length >= 0 ? length : null;
        buffer = total === null ? undefined : new Uint8Array(total);
        const rangeable = response.headers.get("Accept-Ranges")?.toLowerCase() === "bytes";
        validator = identity && rangeable && etag && /^"[^"]*"$/.test(etag) ? etag : undefined;
        stop = total;
      } else {
        await response.body?.cancel();
        const message = `${url.pathname}: HTTP ${response.status}`;
        if (response.status === 408 || response.status >= 500) throw new TypeError(message);
        throw new Error(message);
      }

      progress?.(received, total);
      const reader = response.body?.getReader();
      if (!reader) throw new Error(`${url.pathname}: no response body`);
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (stop !== null && received + value.byteLength > stop) throw new Error(`${url.pathname}: response exceeds its byte range`);
          if (buffer) buffer.set(value, received);
          else chunks.push(value);
          received += value.byteLength;
          // Without a length there is no whole to show, only that something came.
          arrived?.(buffer ?? new Uint8Array(0), received);
          progress?.(received, total);
        }
      } catch (error) {
        void reader.cancel().catch(() => {});
        throw error;
      } finally {
        reader.releaseLock();
      }
      if (stop !== null && received !== stop) throw new TypeError(`${url.pathname}: response ended at byte ${received}`);
      if (total === null || received === total) break;
      stalled = 0;
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof TypeError || (error instanceof DOMException && error.name === "NetworkError"))) throw error;
      if (total !== null && received === total) break;
      stalled = validator && received > offset ? 0 : stalled + 1;
      // A line may be gone for half a minute.
      if (stalled > 10) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.min(125 * 2 ** stalled, 4000)));
    }
  }
  return { bytes: buffer?.buffer ?? await new Blob(chunks).arrayBuffer(), encoding, requests };
}

export function bundleDownloader(onProgress?: (progress: BundleProgress) => void) {
  if (!onProgress) return download;
  const transfers: { received: number; total: number | null }[] = [];
  let active = 0;
  const publish = () => {
    let received = 0;
    let total: number | null = 0;
    for (const transfer of transfers) {
      received += transfer.received;
      total = total === null || transfer.total === null ? null : total + transfer.total;
    }
    onProgress({ received, total, active });
  };
  return async (url: URL, signal?: AbortSignal, arrived?: Arrived) => {
    const transfer: (typeof transfers)[number] = { received: 0, total: null };
    transfers.push(transfer);
    active++;
    publish();
    try {
      return await download(url, signal, arrived, (received, total) => {
        transfer.received = received;
        transfer.total = total;
        publish();
      });
    } finally {
      transfer.total = transfer.received;
      active--;
      publish();
    }
  };
}
