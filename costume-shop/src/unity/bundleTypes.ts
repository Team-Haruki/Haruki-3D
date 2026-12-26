// The original bundles as the pages, the three.js engines and the Unity player's bridge name them.

/** Sekai.AssetBundleElement: one row of the version's AssetBundleInfo, as the player resolved it. */
export type HarukiOriginalAssetBundleElement = {
  bundleName: string;
  cacheFileName: string;
  cacheDirectoryName: string;
  hash: string;
  category: string;
  /** Unity bundle CRC: CRC-32 of the decompressed block data. */
  crc: number;
  /** Size of the decrypted UnityFS file. */
  fileSize: number;
  dependencies: string[];
  paths: string[];
  isBuiltin: boolean;
  isRelocate: boolean;
  /** ROW (tw/kr/cn) catalogs only. */
  md5Hash?: string;
  downloadPath?: string;
};

/** Bytes handed to the player: copied once into its heap. A Response must be ok; its body is read whole. */
export type HarukiOriginalBytes = ArrayBuffer | ArrayBufferView | Blob | Response;
/** Bytes, or a URL (string or URL object) the player fetches itself. */
export type HarukiOriginalBytesSource = HarukiOriginalBytes | string | URL;
