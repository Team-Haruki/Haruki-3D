// CRC-32 (IEEE, as Unity's animation binding attribute hash and AssetStudio's SevenZip CRC).
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
// Names of properties and paths, asked for again and again.
const crcs = new Map<string, number>();
export function crc32(text: string) {
  let crc = crcs.get(text);
  if (crc === undefined) {
    if (crcs.size > 1 << 16) crcs.clear();
    crcs.set(text, crc = crcOf(text));
  }
  return crc;
}
function crcOf(text: string) {
  const bytes = new TextEncoder().encode(text);
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
