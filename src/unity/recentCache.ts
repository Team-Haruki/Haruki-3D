// Promises kept by recency, for what a content's provider built or read (src/unity/originalPartProvider.ts). Past
// `limit`, counted in what `sizeOf` gives a settled value (1 each by default), the least recently asked ones are
// dropped; the newest always stays, and a running one is never dropped. A rejected one is not kept.
export class RecentCache<V> {
  private readonly entries = new Map<string, { value: Promise<V>; size: number | null }>();
  private total = 0;

  constructor(private readonly limit: number, private readonly sizeOf: (value: V) => number = () => 1) {}

  has(key: string) {
    return this.entries.has(key);
  }

  get(key: string, create: () => Promise<V>): Promise<V> {
    const known = this.entries.get(key);
    if (known) {
      this.entries.delete(key);
      this.entries.set(key, known);
      return known.value;
    }
    const entry: { value: Promise<V>; size: number | null } = { value: create(), size: null };
    this.entries.set(key, entry);
    entry.value.then((value) => {
      if (this.entries.get(key) !== entry) return;
      entry.size = this.sizeOf(value);
      this.total += entry.size;
      this.evict(key);
    }, () => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return entry.value;
  }

  clear() {
    this.entries.clear();
    this.total = 0;
  }

  private evict(keep: string) {
    for (const [key, entry] of this.entries) {
      if (this.total <= this.limit) return;
      if (key === keep || entry.size === null) continue;
      this.entries.delete(key);
      this.total -= entry.size;
    }
  }
}

// The bytes of the binary data a value holds (typed arrays and buffers, each buffer once).
export function heldBytes(value: unknown): number {
  const buffers = new Set<ArrayBufferLike>();
  const seen = new Set<object>();
  const visit = (item: unknown) => {
    if (!item || typeof item !== "object" || seen.has(item)) return;
    seen.add(item);
    if (ArrayBuffer.isView(item)) buffers.add(item.buffer);
    else if (item instanceof ArrayBuffer) buffers.add(item);
    else for (const inner of Array.isArray(item) ? item : Object.values(item)) visit(inner);
  };
  visit(value);
  let bytes = 0;
  for (const buffer of buffers) bytes += buffer.byteLength;
  return bytes;
}
