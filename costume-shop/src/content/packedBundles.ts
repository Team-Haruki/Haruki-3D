// One set of packed files (src/engine/wasm/pack.c) for the costume page and the songs, made by tools/content/pack-library.ts.
// Every bundle of the costume catalog has one, whose name follows from its row in the catalog, so that nothing lists them. The
// faces of a character differ in little: what they have in common lies in one more file (tools/content/share-faces.ts).
import type { HarukiOriginalAssetBundleElement } from "../unity/bundleTypes";
import { bundleDownloader } from "./bundleDownload";
import { arrivingFile,joinShared,warmUnpacker } from "./unpack";

type Rows = ReadonlyMap<string, Pick<HarukiOriginalAssetBundleElement, "crc" | "fileSize">>;
const FACE = /^(live_pv\/model\/characterv2\/face\/\d+\/)\d{4}$/;

const firstFaces = new WeakMap<Rows, Map<string, string[]>>();
// The folder of a face and the two faces its shared file is made from.
export function sharedFaces(name: string, rows: Rows) {
  const folder = FACE.exec(name)?.[1];
  if (!folder) return null;
  let known = firstFaces.get(rows);
  if (!known) {
    firstFaces.set(rows, known = new Map());
    for (const face of [...rows.keys()].filter(name => FACE.test(name)).sort()) {
      const folder = FACE.exec(face)![1]!, first = known.get(folder);
      if (!first) known.set(folder, [face]);
      else if (first.length < 2) first.push(face);
    }
  }
  const faces = known.get(folder);
  return faces?.length === 2 ? { folder, faces: faces as [string, string] } : null;
}

// The file of a bundle, for most faces followed by the one it shares.
export function packedFiles(name: string, rows: Rows): [own: string, shared?: string] {
  const identity = (name: string) => `${rows.get(name)!.crc}-${rows.get(name)!.fileSize}`, common = sharedFaces(name, rows);
  if (!common) return [`${name}-${identity(name)}.hmv4`];
  const id = common.faces.map(identity).join("-");
  return [`${name}-${identity(name)}-${id}.hmv4`, `${common.folder}shared-${id}.hmv4`];
}

const UNITYFS = [0x55, 0x6e, 0x69, 0x74, 0x79, 0x46, 0x53, 0];
const isUnityFs = (bytes: Uint8Array) => UNITYFS.every((byte, i) => bytes[i] === byte);
// A face that is too different holds everything itself.
export const joinFace = (own: Uint8Array<ArrayBuffer>, shared: Uint8Array) => isUnityFs(own) ? own : joinShared(own, shared);

// The older smaller copies, <mirror>/packed/<name>-<crc>-<size>.bundle.br: the blocks unpacked and the whole file in Brotli, which
// the browser undoes. Hosts have them until all have the files above; both are read, whichever the host names.
export const brotliFile = (name: string, { crc, fileSize }: Pick<HarukiOriginalAssetBundleElement, "crc" | "fileSize">) =>
  `${name.split("/").map(encodeURIComponent).join("/")}-${crc >>> 0}-${fileSize}.bundle.br`;

export function brotliBundles(base: URL) {
  const download = bundleDownloader();
  // Once such a file could not be undone, no other is downloaded for nothing.
  let unreadable = false;
  return async (row: Pick<HarukiOriginalAssetBundleElement, "bundleName" | "crc" | "fileSize">, signal?: AbortSignal, arrived?: () => void) => {
    const url = new URL(brotliFile(row.bundleName, row), base);
    if (unreadable) throw new Error(`${url.pathname} cannot be read here`);
    const { bytes, requests } = await download(url, signal, arrived);
    let file = new Uint8Array(bytes);
    if (!isUnityFs(file)) {
      // A host that serves the file as it lies there, without naming its encoding. Not every browser can undo that itself.
      try {
        const stream = new Blob([file]).stream().pipeThrough(new DecompressionStream("brotli" as CompressionFormat));
        file = new Uint8Array(await new Response(stream).arrayBuffer());
      } catch {
        unreadable = true;
      }
      if (!isUnityFs(file)) throw new Error(`${url.pathname} is no bundle`);
    }
    return { bytes: file, size: bytes.byteLength, requests };
  };
}

// Reads bundles from such a folder.
export function packedBundles(base: URL) {
  const download = bundleDownloader(), common = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
  warmUnpacker();
  const read = async (file: string, signal?: AbortSignal) => {
    const { arrived, finish } = arrivingFile();
    return await finish(new Uint8Array((await download(new URL(file.split("/").map(encodeURIComponent).join("/"), base), signal, arrived)).bytes));
  };
  return async (name: string, rows: Rows, signal?: AbortSignal) => {
    const [own, shared] = packedFiles(name, rows);
    if (!shared) return await read(own, signal);
    // Of the last characters; whoever gives up one face does not take it from the next.
    const pending = common.get(shared) ?? read(shared);
    common.delete(shared);
    common.set(shared, pending);
    pending.catch(() => common.delete(shared));
    if (common.size > 3) common.delete(common.keys().next().value!);
    const [bytes, rest] = await Promise.all([read(own, signal), pending]);
    return joinFace(bytes, rest);
  };
}
