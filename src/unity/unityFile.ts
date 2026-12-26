// Original Unity asset bundles read directly in the browser: UnityFS (version 8; block compression none / LZ4 /
// LZ4HC) and SerializedFile 22 with embedded TypeTrees. Each TypeTree is compiled once into a reader; arrays of
// scalars come back as typed arrays, TypelessData as a view into the file, 64-bit integers as bigint.

const utf8 = new TextDecoder("utf-8", { fatal: true });

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export class Cursor {
  readonly view: DataView;
  offset = 0;
  // Raw data as a view of the file, for values that nobody keeps.
  views = false;
  constructor(readonly bytes: Uint8Array, public little = false) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  ensure(count: number) {
    check(count >= 0 && this.offset + count <= this.bytes.length, "truncated Unity data");
  }
  take(count: number) {
    this.ensure(count);
    const value = this.bytes.subarray(this.offset, this.offset + count);
    this.offset += count;
    return value;
  }
  u8() { this.ensure(1); return this.bytes[this.offset++]!; }
  i8() { this.ensure(1); return this.view.getInt8(this.offset++); }
  u16() { this.ensure(2); const v = this.view.getUint16(this.offset, this.little); this.offset += 2; return v; }
  i16() { this.ensure(2); const v = this.view.getInt16(this.offset, this.little); this.offset += 2; return v; }
  u32() { this.ensure(4); const v = this.view.getUint32(this.offset, this.little); this.offset += 4; return v; }
  i32() { this.ensure(4); const v = this.view.getInt32(this.offset, this.little); this.offset += 4; return v; }
  i64() { this.ensure(8); const v = this.view.getBigInt64(this.offset, this.little); this.offset += 8; return v; }
  u64() { this.ensure(8); const v = this.view.getBigUint64(this.offset, this.little); this.offset += 8; return v; }
  f32() { this.ensure(4); const v = this.view.getFloat32(this.offset, this.little); this.offset += 4; return v; }
  f64() { this.ensure(8); const v = this.view.getFloat64(this.offset, this.little); this.offset += 8; return v; }
  align(n = 4) {
    const pad = (n - (this.offset % n)) % n;
    this.ensure(pad);
    this.offset += pad;
  }
  cstring() {
    const end = this.bytes.indexOf(0, this.offset);
    check(end >= 0, "unterminated Unity string");
    const value = utf8.decode(this.bytes.subarray(this.offset, end));
    this.offset = end + 1;
    return value;
  }
  count(max = 0x7fffffff) {
    const n = this.i32();
    check(n >= 0 && n <= max, `invalid Unity array length ${n}`);
    return n;
  }
}

function safeNumber(value: bigint, what: string) {
  check(value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER), `${what} out of range`);
  return Number(value);
}

// LZ4 block format (UnityFS compression 2 / 3).
export function decompressLz4(source: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let ip = 0;
  let op = 0;
  const end = source.length;
  while (ip < end) {
    const token = source[ip++]!;
    let literals = token >>> 4;
    if (literals === 15) {
      let b: number;
      do { b = source[ip++]!; literals += b; } while (b === 255);
    }
    check(ip + literals <= end && op + literals <= size, "LZ4 literal run out of range");
    out.set(source.subarray(ip, ip + literals), op);
    ip += literals;
    op += literals;
    if (ip >= end) break;
    const distance = source[ip]! | (source[ip + 1]! << 8);
    ip += 2;
    check(distance > 0 && distance <= op, "invalid LZ4 match distance");
    let length = token & 15;
    if (length === 15) {
      let b: number;
      do { b = source[ip++]!; length += b; } while (b === 255);
    }
    length += 4;
    check(op + length <= size, "LZ4 match out of range");
    let from = op - distance;
    if (distance >= length) {
      out.copyWithin(op, from, from + length);
      op += length;
    } else {
      // Overlapping match: the copied bytes repeat.
      for (let i = 0; i < length; i++) out[op++] = out[from++]!;
    }
  }
  check(op === size, "LZ4 output size mismatch");
  return out;
}

function decompressBlock(source: Uint8Array, size: number, flags: number) {
  const kind = flags & 0x3f;
  if (kind === 0) {
    check(source.length === size, "uncompressed UnityFS block size mismatch");
    return source;
  }
  check(kind === 2 || kind === 3, `unsupported UnityFS block compression ${kind}`);
  return decompressLz4(source, size);
}

export type UnityFsNode = { path: string; flags: number; bytes: Uint8Array };

export type UnityFs = {
  unityVersion: string;
  unityRevision: string;
  nodes: Map<string, UnityFsNode>;
};

export function readUnityFs(bytes: Uint8Array): UnityFs {
  const r = new Cursor(bytes);
  check(r.cstring() === "UnityFS", "not a UnityFS bundle");
  const version = r.u32();
  check(version === 8, `unsupported UnityFS version ${version}`);
  const unityVersion = r.cstring();
  const unityRevision = r.cstring();
  check(safeNumber(r.i64(), "UnityFS size") === bytes.length, "UnityFS size mismatch");
  const compressedInfoSize = r.u32();
  const infoSize = r.u32();
  const flags = r.u32();
  r.align(16);
  const headerEnd = r.offset;
  const infoAtEnd = (flags & 0x80) !== 0;
  const infoOffset = infoAtEnd ? bytes.length - compressedInfoSize : headerEnd;
  const info = new Cursor(decompressBlock(bytes.subarray(infoOffset, infoOffset + compressedInfoSize), infoSize, flags));
  info.take(16); // uncompressed data hash
  const blocks = Array.from({ length: info.count(1 << 20) }, () => ({ size: info.u32(), compressed: info.u32(), flags: info.u16() }));
  const entries = Array.from({ length: info.count(1 << 16) }, () => ({
    offset: safeNumber(info.i64(), "node offset"),
    size: safeNumber(info.i64(), "node size"),
    flags: info.u32(),
    path: info.cstring(),
  }));
  let dataOffset = infoAtEnd ? headerEnd : infoOffset + compressedInfoSize;
  if (flags & 0x200) dataOffset = Math.ceil(dataOffset / 16) * 16;
  const total = blocks.reduce((sum, b) => sum + b.size, 0);
  let data: Uint8Array;
  if (blocks.every((b) => (b.flags & 0x3f) === 0)) {
    // Uncompressed storage (the recompressed at-rest form): the block region is the data.
    data = bytes.subarray(dataOffset, dataOffset + total);
    check(data.length === total, "truncated UnityFS data");
  } else {
    data = new Uint8Array(total);
    let written = 0;
    for (const block of blocks) {
      data.set(decompressBlock(bytes.subarray(dataOffset, dataOffset + block.compressed), block.size, block.flags), written);
      dataOffset += block.compressed;
      written += block.size;
    }
  }
  const nodes = new Map<string, UnityFsNode>();
  for (const e of entries) {
    check(e.offset + e.size <= data.length && !nodes.has(e.path), `invalid UnityFS node ${e.path}`);
    nodes.set(e.path, { path: e.path, flags: e.flags, bytes: data.subarray(e.offset, e.offset + e.size) });
  }
  return { unityVersion, unityRevision, nodes };
}

// ---- SerializedFile ----

type TypeNode = {
  type: string;
  name: string;
  byteSize: number;
  metaFlags: number;
  children: TypeNode[];
};

const COMMON_STRINGS = new TextEncoder().encode([
  "AABB", "AnimationClip", "AnimationCurve", "AnimationState", "Array", "Base", "BitField", "bitset", "bool", "char",
  "ColorRGBA", "Component", "data", "deque", "double", "dynamic_array", "FastPropertyName", "first", "float", "Font",
  "GameObject", "Generic Mono", "GradientNEW", "GUID", "GUIStyle", "int", "list", "long long", "map", "Matrix4x4f",
  "MdFour", "MonoBehaviour", "MonoScript", "m_ByteSize", "m_Curve", "m_EditorClassIdentifier", "m_EditorHideFlags",
  "m_Enabled", "m_ExtensionPtr", "m_GameObject", "m_Index", "m_IsArray", "m_IsStatic", "m_MetaFlag", "m_Name",
  "m_ObjectHideFlags", "m_PrefabInternal", "m_PrefabParentObject", "m_Script", "m_StaticEditorFlags", "m_Type",
  "m_Version", "Object", "pair", "PPtr<Component>", "PPtr<GameObject>", "PPtr<Material>", "PPtr<MonoBehaviour>",
  "PPtr<MonoScript>", "PPtr<Object>", "PPtr<Prefab>", "PPtr<Sprite>", "PPtr<TextAsset>", "PPtr<Texture>",
  "PPtr<Texture2D>", "PPtr<Transform>", "Prefab", "Quaternionf", "Rectf", "RectInt", "RectOffset", "second", "set",
  "short", "size", "SInt16", "SInt32", "SInt64", "SInt8", "staticvector", "string", "TextAsset", "TextMesh",
  "Texture", "Texture2D", "Transform", "TypelessData", "UInt16", "UInt32", "UInt64", "UInt8", "unsigned int",
  "unsigned long long", "unsigned short", "vector", "Vector2f", "Vector3f", "Vector4f", "m_ScriptingClassIdentifier",
  "Gradient", "Type*", "int2_storage", "int3_storage", "BoundsInt", "m_CorrespondingSourceObject",
  "m_PrefabInstance", "m_PrefabAsset", "FileSize", "Hash128", "RenderingLayerMask", "fixed_array", "EntityId", "",
].join("\0"));

type ValueReader = (r: Cursor) => unknown;

const ALIGN = 0x4000;

type Scalar = { size: number; read: (r: Cursor) => number | bigint; array: (bytes: Uint8Array, n: number, little: boolean, view: boolean) => ArrayLike<number> | bigint[] };

function typedArray<T extends ArrayLike<number>>(
  ctor: { new (buffer: ArrayBuffer, offset: number, length: number): T; BYTES_PER_ELEMENT: number },
  get: (view: DataView, offset: number, little: boolean) => number
) {
  return (bytes: Uint8Array, n: number, little: boolean, view: boolean): ArrayLike<number> => {
    const size = ctor.BYTES_PER_ELEMENT;
    if (view && little && bytes.byteOffset % size === 0) return new ctor(bytes.buffer as ArrayBuffer, bytes.byteOffset, n);
    if (little) {
      // Copy into a fresh, aligned buffer (the file view is not aligned for the element type).
      const copy = new ArrayBuffer(n * size);
      new Uint8Array(copy).set(bytes.subarray(0, n * size));
      return new ctor(copy, 0, n);
    }
    const data = new DataView(bytes.buffer, bytes.byteOffset, n * size);
    return Array.from({ length: n }, (_, i) => get(data, i * size, false));
  };
}

const SCALARS: Record<string, Scalar> = (() => {
  const u8: Scalar = { size: 1, read: (r) => r.u8(), array: (b, n) => b.slice(0, n) };
  // TypeTree "bool" reads as a boolean (as AssetStudio's ToType does); arrays of bool stay plain arrays.
  const bool: Scalar = {
    size: 1,
    read: (r) => (r.u8() !== 0) as unknown as number,
    array: (b, n) => Array.from(b.subarray(0, n), (v) => v !== 0) as unknown as number[],
  };
  const i8: Scalar = { size: 1, read: (r) => r.i8(), array: (b, n) => new Int8Array(b.slice(0, n).buffer) };
  const u16: Scalar = { size: 2, read: (r) => r.u16(), array: typedArray(Uint16Array, (v, o, l) => v.getUint16(o, l)) };
  const i16: Scalar = { size: 2, read: (r) => r.i16(), array: typedArray(Int16Array, (v, o, l) => v.getInt16(o, l)) };
  const u32: Scalar = { size: 4, read: (r) => r.u32(), array: typedArray(Uint32Array, (v, o, l) => v.getUint32(o, l)) };
  const i32: Scalar = { size: 4, read: (r) => r.i32(), array: typedArray(Int32Array, (v, o, l) => v.getInt32(o, l)) };
  const f32: Scalar = { size: 4, read: (r) => r.f32(), array: typedArray(Float32Array, (v, o, l) => v.getFloat32(o, l)) };
  const f64: Scalar = { size: 8, read: (r) => r.f64(), array: typedArray(Float64Array, (v, o, l) => v.getFloat64(o, l)) };
  const big = (signed: boolean): Scalar => ({
    size: 8,
    read: (r) => (signed ? r.i64() : r.u64()),
    array: (b, n, little) => {
      const view = new DataView(b.buffer, b.byteOffset, n * 8);
      return Array.from({ length: n }, (_, i) => (signed ? view.getBigInt64(i * 8, little) : view.getBigUint64(i * 8, little)));
    },
  });
  return {
    UInt8: u8, char: u8, bool, SInt8: i8,
    UInt16: u16, "unsigned short": u16, SInt16: i16, short: i16,
    UInt32: u32, "unsigned int": u32, "Type*": u32, SInt32: i32, int: i32,
    float: f32, double: f64,
    UInt64: big(false), "unsigned long long": big(false), FileSize: big(false),
    SInt64: big(true), "long long": big(true),
  };
})();

function compile(node: TypeNode): ValueReader {
  const align = (node.metaFlags & ALIGN) !== 0;
  const wrap = (read: ValueReader, alignAfter: boolean): ValueReader =>
    alignAfter ? (r) => { const v = read(r); r.align(); return v; } : read;
  const scalar = SCALARS[node.type];
  if (scalar && node.children.length === 0) return wrap(scalar.read, align);
  if (node.type === "string") {
    return (r) => {
      const n = r.count();
      const v = utf8.decode(r.take(n));
      r.align();
      return v;
    };
  }
  if (node.type === "TypelessData") {
    return wrap((r) => { const data = r.take(r.count()); return r.views ? data : data.slice(); }, align);
  }
  const first = node.children[0];
  if (first && first.type === "Array") {
    check(first.children.length === 2, `invalid TypeTree array ${node.name}`);
    const element = first.children[1]!;
    const alignAfter = align || (first.metaFlags & ALIGN) !== 0;
    const elementScalar = SCALARS[element.type];
    if (elementScalar && element.children.length === 0 && (element.metaFlags & ALIGN) === 0) {
      return wrap((r) => {
        const n = r.count();
        const bytes = r.take(n * elementScalar.size);
        return elementScalar.array(bytes, n, r.little, r.views);
      }, alignAfter);
    }
    // Up to half a million of them in a cast's faces: an object each would take twenty times the memory of the file.
    if (element.type === "BlendShapeVertex" && element.byteSize === 40) {
      return wrap((r): BlendShapeVertices => {
        check(r.little, "big-endian blend shapes");
        const { buffer } = r.take(r.count() * 40).slice();
        return { floats: new Float32Array(buffer), words: new Uint32Array(buffer) };
      }, alignAfter);
    }
    const readElement = compile(element);
    return wrap((r) => {
      const n = r.count();
      if (element.byteSize > 0) r.ensure(n * element.byteSize);
      const out = new Array(n);
      for (let i = 0; i < n; i++) out[i] = readElement(r);
      return out;
    }, alignAfter);
  }
  if (node.children.length === 0) {
    // Empty serialized classes, such as CharacterReflectionOffBehaviour, occupy no bytes.
    if (node.byteSize === 0) return wrap(() => ({}), align);
    // A leaf type the reader does not know (e.g. a generic MonoBehaviour field): fail only if an object using it is
    // actually read, so bundles that also hold such scripts still open for their clips, meshes and textures.
    return () => {
      throw new Error(`unsupported TypeTree leaf ${node.type} ${node.name}`);
    };
  }
  const fields = node.children.map((child) => [child.name, compile(child)] as const);
  return wrap((r) => {
    const out: Record<string, unknown> = {};
    for (const [name, read] of fields) out[name] = read(r);
    return out;
  }, align);
}

// BlendShapeVertex rows of ten words: vertex, normal and tangent (x, y, z each) as floats, then the vertex's index.
export type BlendShapeVertices = { floats: Float32Array; words: Uint32Array };

type SerializedType = { classId: number; typeName: string; scriptTypeIndex: number; read: ValueReader };

export type PPtr = { m_FileID: number; m_PathID: bigint };

export type SerializedObject = {
  pathId: bigint;
  classId: number;
  typeName: string; // TypeTree root type (the Unity class name)
  scriptTypeIndex: number;
  byteStart: number;
  byteSize: number;
  // The same value every time.
  read<T = Record<string, unknown>>(): T;
  // For large ones whose reader keeps what it makes of them: the value is not kept, and may show the file's own bytes.
  readOnce<T = Record<string, unknown>>(): T;
};

export type SerializedExternal = { path: string; type: number };

export type SerializedFile = {
  unityVersion: string;
  targetPlatform: number;
  objects: Map<bigint, SerializedObject>;
  externals: SerializedExternal[];
  objectTableOffset: number;
  // Lets the file go. What has been read stays, so does what nobody has read yet; what was read once is gone.
  compact(): void;
};

function readTypeTree(r: Cursor): TypeNode {
  const count = r.count(1 << 20);
  const stringSize = r.count(1 << 26);
  check(count > 0, "missing embedded TypeTree");
  const rows = new Array<{ level: number; typeOffset: number; nameOffset: number; byteSize: number; metaFlags: number }>(count);
  for (let i = 0; i < count; i++) {
    r.u16(); // version
    const level = r.u8();
    r.u8(); // typeFlags
    const typeOffset = r.u32();
    const nameOffset = r.u32();
    const byteSize = r.i32();
    r.i32(); // index
    const metaFlags = r.i32();
    const refHash = r.u64();
    check(refHash === 0n, "managed-reference TypeTrees are not supported");
    rows[i] = { level, typeOffset, nameOffset, byteSize, metaFlags };
  }
  const strings = r.take(stringSize);
  const name = (offset: number) => {
    const local = (offset & 0x80000000) === 0;
    const buffer = local ? strings : COMMON_STRINGS;
    const start = local ? offset : offset & 0x7fffffff;
    const end = buffer.indexOf(0, start);
    return utf8.decode(buffer.subarray(start, end < 0 ? buffer.length : end));
  };
  const stack: TypeNode[] = [];
  let root: TypeNode | null = null;
  for (const row of rows) {
    const node: TypeNode = { type: name(row.typeOffset), name: name(row.nameOffset), byteSize: row.byteSize, metaFlags: row.metaFlags, children: [] };
    check(row.level <= stack.length, "invalid TypeTree nesting");
    stack.length = row.level;
    if (row.level === 0) root = node;
    else stack[row.level - 1]!.children.push(node);
    stack.push(node);
  }
  return root!;
}

// The bundles describe the same types again and again: one reader for each description, made when an object needs it.
type KnownType = { tree: Uint8Array; typeName: string; read: ValueReader };
const knownTypes = new Map<string, KnownType[]>();

function skipTypeTree(r: Cursor) {
  const count = r.count(1 << 20), stringSize = r.count(1 << 26);
  check(count > 0, "missing embedded TypeTree");
  r.take(count * 32 + stringSize);
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);

// In a function of its own: the reader must not hold on to the file that brought the description.
function newType(tree: Uint8Array, little: boolean): KnownType {
  const typeTree = () => readTypeTree(new Cursor(tree, little));
  let compiled: ValueReader | undefined;
  return { tree, typeName: typeTree().type, read: r => (compiled ??= compile(typeTree()))(r) };
}

function knownType(key: string, bytes: Uint8Array, little: boolean): KnownType {
  let same = knownTypes.get(key);
  if (!same) knownTypes.set(key, same = []);
  let known: KnownType | undefined;
  for (const type of same) if (sameBytes(type.tree, bytes)) known = type;
  if (!known) {
    known = newType(bytes.slice(), little);
    same.push(known);
  }
  return known;
}

export function readSerializedFile(bytes: Uint8Array): SerializedFile {
  const r = new Cursor(bytes);
  r.u32(); r.u32();
  const version = r.u32();
  r.u32();
  check(version === 22, `unsupported SerializedFile version ${version}`);
  const endian = r.u8();
  r.take(3);
  const metadataSize = r.u32();
  const fileSize = safeNumber(r.i64(), "file size");
  const dataOffset = safeNumber(r.i64(), "data offset");
  r.i64();
  check(fileSize === bytes.length, "SerializedFile size mismatch");
  r.little = endian === 0;
  const unityVersion = r.cstring();
  const targetPlatform = r.i32();
  check(r.u8() === 1, "SerializedFile without TypeTrees");
  const types: SerializedType[] = [];
  for (let n = r.count(1 << 16); n > 0; n--) {
    const classId = r.i32();
    r.u8(); // stripped
    const scriptTypeIndex = r.i16();
    if (classId === 114) r.take(16); // script id
    const hash = r.take(16).join(), from = r.offset; // old type hash
    skipTypeTree(r);
    const { typeName, read } = knownType(`${classId}:${r.little}:${hash}`, bytes.subarray(from, r.offset), r.little);
    r.take(r.count(1 << 20) * 4); // type dependencies
    types.push({ classId, typeName, scriptTypeIndex, read });
  }
  const objects = new Map<bigint, SerializedObject>(), compacts: (() => void)[] = [];
  const objectTableOffset = r.offset;
  const little = r.little;
  for (let n = r.count(1 << 24); n > 0; n--) {
    r.align();
    const pathId = r.i64();
    const byteStart = safeNumber(r.i64(), "object offset") + dataOffset;
    const byteSize = r.u32();
    const type = types[r.i32()];
    check(type && byteStart + byteSize <= fileSize && !objects.has(pathId), `invalid object entry ${pathId}`);
    let cached: unknown, spent = false;
    let own: Uint8Array | null = bytes.subarray(byteStart, byteStart + byteSize);
    const make = (views: boolean) => {
      check(own, `object ${pathId} (class ${type.classId}) has been let go`);
      const cursor = new Cursor(own, little);
      cursor.views = views;
      const value = type.read(cursor);
      check(cursor.offset === byteSize, `object ${pathId} (class ${type.classId}): ${byteSize - cursor.offset} bytes unread`);
      return value;
    };
    compacts.push(() => { own = own && cached === undefined && !spent ? own.slice() : null; });
    objects.set(pathId, {
      pathId,
      classId: type.classId,
      typeName: type.typeName,
      scriptTypeIndex: type.scriptTypeIndex,
      byteStart,
      byteSize,
      read<T>() {
        return (cached ??= make(false)) as T;
      },
      readOnce<T>() {
        if (cached !== undefined) return cached as T;
        const value = make(true);
        spent = true;
        return value as T;
      },
    });
  }
  for (let n = r.count(1 << 20); n > 0; n--) { r.i32(); r.align(); r.i64(); } // script types
  const externals: SerializedExternal[] = [];
  for (let n = r.count(1 << 16); n > 0; n--) {
    r.cstring();
    r.take(16);
    const type = r.i32();
    externals.push({ type, path: r.cstring() });
  }
  check(r.count(1 << 16) === 0, "SerializedFile reference types are not supported");
  r.cstring(); // user information
  check(r.offset === 48 + metadataSize, "SerializedFile metadata size mismatch");
  return { unityVersion, targetPlatform, objects, externals, objectTableOffset, compact: () => { for (const compact of compacts.splice(0)) compact(); } };
}
