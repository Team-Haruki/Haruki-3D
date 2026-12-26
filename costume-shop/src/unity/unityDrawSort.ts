// Android 2022.3.62f2 ELF addresses, RND3 evidence.txt. Counters describe
// the last allocation, not the next one. Keep 64-bit path IDs intact.
import type { Camera,Object3D,Vector3 } from "three";
import type { OriginalBundle } from "./unityBundle";
import type { OfficialMaterialState } from "../engine/official/officialMaterialState";

export class UnityIds {
  readonly shaders = new Map<string, ShaderInfo & { file: string }>();
  private files = new Map<string, Map<bigint, number>>();
  private range?: { file: string; base: number; max: bigint };

  constructor(public runtime = 0, public serialized = 0) {}

  // 4cb83c, 4cb85c
  create(count = 1) {
    return this.runtime -= 2 * Math.max(count, 1);
  }

  private advance(n: number) {
    if (n > 0x7fffffff - this.serialized) throw new RangeError("Unity instance ID overflow");
    return this.serialized += n;
  }

  // 709264..7092c0. Only one stream can be in range mode at a time.
  reserve(file: string, max: bigint) {
    if (max < 0n || max > BigInt((0x7fffffff - this.serialized - 2) >> 1)) throw new RangeError("Invalid file range");
    this.range = { file, base: this.advance(2), max };
    this.advance(Number(max) * 2);
  }

  // 70617c..706238. Forgetting a file never rewinds either allocator.
  resolve(file: string | null, path: bigint) {
    if (!file || !path) return 0;
    let ids = this.files.get(file);
    if (!ids) this.files.set(file, ids = new Map());
    const old = ids.get(path);
    if (old !== undefined) return old;
    const r = this.range;
    const id = r?.file === file && path >= 0n && path <= r.max ? r.base + 2 * Number(path) : this.advance(2);
    ids.set(path, id);
    return id;
  }

  // CAB path IDs are sparse signed 64-bit hashes. The AssetBundle
  // deserializes its PPtrs (including externals) before prefab cloning.
  open(bundle: BundleIndex) {
    this.resolve(bundle.file, bundle.path);
    for (const shader of bundle.shaders) this.shaders.set(shader.name, { ...shader, file: bundle.file });
    for (const [file, path] of bundle.refs) {
      // Built-in resource PPtrs already have mappings at the MV checkpoint.
      if (file !== "unity_builtin_extra" && file !== "unity default resources") this.resolve(file, path);
    }
  }
}

// Only the preload identities need to cross the character worker boundary.
type ShaderInfo = { name: string; path: bigint; space?: string[] };
export type BundleIndex = { shaders: ShaderInfo[]; name: string; file: string; path: bigint; refs: [string | null, bigint][] };
export function indexBundle(bundle: OriginalBundle): BundleIndex {
  const { m_PreloadTable, m_Container } = bundle.assetBundle;
  const refs: BundleIndex["refs"] = [];
  const add = (p: typeof m_PreloadTable[number]) => {
    if (p.m_PathID) refs.push([p.m_FileID ? bundle.externalCab(p.m_FileID) : bundle.cabName, p.m_PathID]);
  };
  m_PreloadTable.forEach(add);
  for (const entry of m_Container) add(entry.second.asset);
  let path = 0n;
  const shaders: ShaderInfo[] = [];
  for (const o of bundle.objects) {
    if (o.classId === 142) path = o.pathId;
    if (o.classId === 48 && bundle.name.startsWith("shader/")) {
      const form = o.read<{ m_ParsedForm?: { m_Name: string; m_KeywordNames?: string[] } }>().m_ParsedForm;
      if (form?.m_Name) shaders.push({ name: form.m_Name, path: o.pathId, space: form.m_KeywordNames });
    }
  }
  return { shaders, name: bundle.name, file: bundle.cabName, path, refs };
}

let loading = false, generation = 0;
type Identity = number | [file: string, path: bigint];
const value = (id: Identity) => typeof id === "number" ? id : loading ? 0 : unityIds.resolve(...id);

// XXH32, specialized to whole little-endian 64-bit keyword words (5970e4).
const P1 = 0x9e3779b1, P2 = 0x85ebca77, P3 = 0xc2b2ae3d, P4 = 0x27d4eb2f, P5 = 0x165667b1;
const mul = Math.imul, rot = (x: number, n: number) => (x << n) | (x >>> (32 - n));
export function keywordHash(space: readonly string[], enabled: ReadonlySet<string>) {
  const words = new Uint32Array(Math.ceil(space.length / 64) * 2);
  space.forEach((name, i) => { if (enabled.has(name)) words[i >>> 5] |= 1 << (i & 31); });
  const seed = 0x8f37154b;
  let i = 0, h = seed + P5;
  if (words.length >= 4) {
    const lanes = [seed + P1 + P2, seed + P2, seed, seed - P1];
    while (i + 4 <= words.length) {
      for (let j = 0; j < 4; j++) lanes[j] = mul(rot(lanes[j] + mul(words[i++], P2), 13), P1);
    }
    h = rot(lanes[0], 1) + rot(lanes[1], 7) + rot(lanes[2], 12) + rot(lanes[3], 18);
  }
  h += words.byteLength;
  while (i < words.length) h = mul(rot(h + mul(words[i++], P3), 17), P4);
  h = mul(h ^ (h >>> 15), P2);
  h = mul(h ^ (h >>> 13), P3);
  return (h ^ (h >>> 16)) >>> 0;
}

// 593e80. Command mode is independent of per-draw SRP compatibility.
export function stateWord(shader: number, material: number, hash: number, srp: boolean, sheet = 0, instancing = false) {
  return (srp ? shader << 24 | hash & 0xffff00 | material & 255
    : (shader ^ hash) << 24 | (material & 255) << 16 | (instancing ? 0 : sheet & 65535)) >>> 0;
}

export type UnitySorting = {
  m_AABB?: { m_Center: { x: number; y: number; z: number } };
  m_UpdateWhenOffscreen?: boolean;
  m_SortingLayer?: number; m_SortingLayerID?: number; m_SortingOrder?: number; m_SortingFudge?: number;
  m_LightmapIndex?: number; m_LightmapIndexDynamic?: number;
  m_StaticBatchInfo?: { firstSubMesh: number; subMeshCount: number };
  m_LODFadeMode?: number;
  m_CanvasOrder?: number;
};
function layerOrder(s?: UnitySorting) {
  const layer = s?.m_SortingLayerID === 3946633851 ? 1 : s?.m_SortingLayer ?? 0;
  return (layer << 16 | (Math.round(s?.m_SortingOrder ?? 0) + 32768) & 65535) >>> 0;
}

// SortingGroup replaces the renderer position and cancels its offset
// for back-to-front sorting (593aec..593b30). Group position is animated.
const groupRoots = new WeakMap<Object3D, { id: number; layer: number }>();
function findGroup(owner: Object3D) {
  for (let root: Object3D | null = owner; root; root = root.parent) {
    const group = groupRoots.get(root);
    if (group) return { ...group, root, center: root.position.clone() };
  }
}

type MaterialIds = { shader: Identity; material: Identity; space: string[] };
const materials = new WeakMap<OfficialMaterialState, MaterialIds>();
const nodes = new WeakMap<object, { index: number; renderer: number }>();
// A draw's mesh carries its sort record.
type DrawnObject = Object3D & { harukiSort?: UnityDraw };
let nextNode = 0;
// Fresh Windows export at EnterDesktopShow.
export const unityIds = new UnityIds(-552, 32900);
const options = { srp: true, opaque: 59, startupObjects: 3, waterObjects: 7 };
export function bindMaterial(state: OfficialMaterialState, material: Identity, shader: Identity, space?: string[]) {
  materials.set(state, { material, shader, space: space ??
    [...new Set(state.table.subShaders.flatMap(sub => sub.passes.flatMap(pass => pass.keywordSpace)))] });
}
export function bindRenderer(owner: object, renderer: number) {
  nodes.set(owner, { index: nextNode++, renderer });
}

// 594784..594844. A negative offset can move the key through zero.
const f = Math.fround;
const bits = new Float32Array(1), raw = new Uint32Array(bits.buffer);
function distance(center: Vector3, eye: Vector3, camera: Camera, offset: number) {
  const x = f(center.x), y = f(center.y), z = f(center.z);
  if ("isOrthographicCamera" in camera) {
    const m = camera.matrixWorldInverse.elements;
    return f(f(f(f(f(x * f(m[2])) + f(y * f(m[6]))) + f(z * f(m[10]))) + f(m[14])) - offset);
  }
  const dx = f(x - f(eye.x)), dy = f(y - f(eye.y)), dz = f(z - f(eye.z));
  const d2 = f(f(f(dx * dx) + f(dy * dy)) + f(dz * dz));
  if (!offset) return -d2;
  const d = f(f(Math.sqrt(d2)) + f(offset));
  return f(-d * Math.abs(d));
}

export class UnityDraw {
  pass = 0; layer = 0; queue = 0; depth = 0; bucket = 0; group = 0xffffffff;
  canvas = 0; compatible = 0; lod = 0; batch = 0; first = 0; lightmap = 0;
  key = 0; meshSlot = 0; flags = 23; hash = 0;
  readonly node;
  private readonly sortingGroup;
  readonly ids = { material: 0, shader: 0, space: [] as string[] };
  private readonly identity: MaterialIds;
  private generation = -1;
  mesh = 0;
  private lastKeywords?: string;

  constructor(object: Object3D, owner: Object3D, readonly state: OfficialMaterialState,
    readonly kind: number, readonly slot: number, readonly ordinal: number, private readonly resource: Identity = 0) {
    if (!nodes.has(owner)) bindRenderer(owner, unityIds.create());
    this.node = nodes.get(owner)!;
    this.sortingGroup = findGroup(owner);
    if (!materials.has(state)) bindMaterial(state, unityIds.create(), ["shaders/" + state.table.shader, 1n]);
    this.identity = materials.get(state)!;
    (object as DrawnObject).harukiSort = this;
  }

  prepare(opaque: boolean, camera: Camera, eye: Vector3, center: Vector3, s: UnitySorting | undefined, keywords: string) {
    this.follow(opaque, camera, eye, distance(center, eye, camera, s?.m_SortingFudge ?? 0), s, keywords);
  }

  // `depth`: distance() of the renderer's own center.
  follow(opaque: boolean, camera: Camera, eye: Vector3, depth: number, s: UnitySorting | undefined, keywords: string) {
    this.flags = opaque ? options.opaque : 23;
    const group = opaque ? undefined : this.sortingGroup;
    const layer = layerOrder(s);
    this.layer = group?.layer ?? layer;
    this.queue = this.state.renderQueue;
    this.depth = group ? distance(group.center.setFromMatrixPosition(group.root.matrixWorld), eye, camera, 0) : depth;
    bits[0] = this.depth;
    this.bucket = raw[0] >>> 24;
    this.group = group ? ((group.id << 12 | layer & 4095) >>> 0) : 0xffffffff;
    if (this.generation !== generation) {
      this.generation = generation;
      // Of the serialized sorting fields only the order is animated.
      this.lod = s?.m_LODFadeMode ?? 0;
      this.canvas = s?.m_CanvasOrder ?? 0;
      this.first = s?.m_StaticBatchInfo?.firstSubMesh ?? 0;
      this.batch = Number(!!s?.m_StaticBatchInfo?.subMeshCount);
      this.lightmap = (((s?.m_LightmapIndexDynamic ?? -1) << 16) | ((s?.m_LightmapIndex ?? -1) & 65535)) >>> 0;
      this.ids.material = value(this.identity.material);
      // Character materials cross the worker boundary by shader name.
      // Their bit indices still come from the serialized shader, not from
      // the subset of variants that survived GLES program extraction.
      const shader = unityIds.shaders.get(this.state.table.shader);
      this.ids.shader = shader ? value([shader.file, shader.path]) : value(this.identity.shader);
      this.ids.space = shader?.space ?? this.identity.space;
      this.mesh = value(this.resource);
      this.lastKeywords = undefined;
      this.meshSlot = (this.mesh << 16 | (this.first + this.slot) & 65535) >>> 0;
    }
    if (keywords !== this.lastKeywords) {
      this.lastKeywords = keywords;
      this.hash = keywordHash(this.ids.space, this.state.enabledKeywords);
      this.key = stateWord(this.ids.shader, this.ids.material, this.hash, options.srp);
    }
  }
}

// Prefab-local JS state copies can still represent the same shared material.
export function copyMaterialIds(source: OfficialMaterialState, copy: OfficialMaterialState, shared: boolean) {
  const ids = materials.get(source);
  if (ids && source.table === copy.table) materials.set(copy, { ...ids, material: shared ? ids.material : unityIds.create() });
}

