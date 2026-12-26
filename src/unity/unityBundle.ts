// One original asset bundle opened for reading: its SerializedFile, streamed resources (.resS / .resource), the
// AssetBundle object (container, preload table, dependencies) and helpers over Unity objects (PPtr resolution,
// GameObject / Transform paths, MonoScript identity). Values are the TypeTree reader's output.

import { readSerializedFile,readUnityFs,type PPtr,type SerializedFile,type SerializedObject } from "./unityFile";

export const enum ClassId {
  TextAsset = 49,
  GameObject = 1,
  Transform = 4,
  Material = 21,
  MeshRenderer = 23,
  Renderer = 25,
  Texture2D = 28,
  MeshFilter = 33,
  Mesh = 43,
  Shader = 48,
  AnimationClip = 74,
  Animator = 95,
  MonoBehaviour = 114,
  MonoScript = 115,
  SkinnedMeshRenderer = 137,
  AssetBundle = 142,
  RectTransform = 224,
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export type UnityGameObject = {
  m_Component: { component: PPtr }[];
  m_Layer: number;
  m_Name: string;
  m_Tag: number;
  m_IsActive: boolean;
};

export type UnityTransform = {
  m_GameObject: PPtr;
  m_LocalRotation: { x: number; y: number; z: number; w: number };
  m_LocalPosition: { x: number; y: number; z: number };
  m_LocalScale: { x: number; y: number; z: number };
  m_Children: PPtr[];
  m_Father: PPtr;
};

type ContainerEntry = { first: string; second: { preloadIndex: number; preloadSize: number; asset: PPtr } };

export type UnityAssetBundle = {
  m_Name: string;
  m_PreloadTable: PPtr[];
  m_Container: ContainerEntry[];
  m_Dependencies: string[];
};

export class OriginalBundle {
  readonly serialized: SerializedFile;
  private readonly streams = new Map<string, Uint8Array>();
  // Of each stream the ranges that have been read; after compact() the others are all there is.
  private readonly taken = new Map<string, [from: number, to: number][]>();
  private readonly rest = new Map<string, { from: number; bytes: Uint8Array }[]>();
  private files: ArrayBufferLike[] = [];
  private readonly pathCache = new Map<bigint, string>();
  readonly assetBundle: UnityAssetBundle;
  // Name of the SerializedFile node ("CAB-..."): external references in other bundles name it.
  readonly cabName: string;
  // Decompressed size of the bundle's files (what it holds in memory).
  readonly size: number;

  constructor(readonly name: string, bytes: Uint8Array | Map<bigint, SerializedObject>) {
    // Built-in resource files have neither an AssetBundle container nor streamed nodes.
    if (bytes instanceof Map) {
      this.cabName = name;
      this.size = 0;
      this.serialized = { objects: bytes, externals: [], unityVersion: "2022.3.62f2", targetPlatform: 13, objectTableOffset: 0, compact() {} };
      this.assetBundle = { m_Name: name, m_Container: [], m_PreloadTable: [], m_Dependencies: [] };
      return;
    }
    const fs = readUnityFs(bytes);
    this.files = [...new Set([...fs.nodes.values()].map(node => node.bytes.buffer))];
    this.size = [...fs.nodes.values()].reduce((sum, node) => sum + node.bytes.length, 0);
    let serialized: SerializedFile | null = null;
    let cabName = "";
    for (const node of fs.nodes.values()) {
      // Flag 4: serialized file; others are raw streams referenced by StreamingInfo paths "archive:/<cab>/<node>".
      if (node.flags & 4) {
        check(!serialized, `${name}: more than one SerializedFile`);
        serialized = readSerializedFile(node.bytes);
        cabName = node.path;
      } else {
        this.streams.set(node.path, node.bytes);
      }
    }
    check(serialized, `${name}: no SerializedFile`);
    this.serialized = serialized;
    this.cabName = cabName;
    const bundleObject = [...serialized.objects.values()].find((o) => o.classId === ClassId.AssetBundle);
    check(bundleObject, `${name}: no AssetBundle object`);
    this.assetBundle = bundleObject.read<UnityAssetBundle>();
  }

  get objects(): Iterable<SerializedObject> {
    return this.serialized.objects.values();
  }

  object(pathId: bigint): SerializedObject | null {
    return this.serialized.objects.get(pathId) ?? null;
  }

  // Local PPtr (file 0) -> object; external file references are resolved by the caller (bundle dependencies).
  local(pptr: PPtr | null | undefined): SerializedObject | null {
    if (!pptr || pptr.m_PathID === 0n || pptr.m_FileID !== 0) return null;
    return this.object(pptr.m_PathID);
  }

  read<T>(pptr: PPtr | null | undefined): T | null {
    return this.local(pptr)?.read<T>() ?? null;
  }

  // The files that PPtrs of this bundle can point at.
  get externalFiles(): string[] {
    return this.serialized.externals.map(({ path }) => path.split("/").pop()!.toLowerCase());
  }

  // External file of a PPtr: "archive:/CAB-x/CAB-x" -> "CAB-x" (the referenced bundle's cabName).
  externalCab(fileId: number): string | null {
    const path = fileId > 0 ? this.serialized.externals[fileId - 1]?.path ?? null : null;
    return path ? path.split("/").pop()! : null;
  }

  // StreamingInfo.path "archive:/CAB-xxxx/CAB-xxxx.resS" -> bytes of that node.
  stream(path: string, offset: number, size: number): Uint8Array {
    const node = path.split("/").pop()!;
    const piece = this.rest.get(node)?.find(({ from, bytes }) => from <= offset && offset + size <= from + bytes.length);
    if (piece) return piece.bytes.subarray(offset - piece.from, offset - piece.from + size);
    const bytes = this.streams.get(node);
    check(bytes, `${this.name}: stream ${path} ${this.rest.has(node) ? "has been let go" : "not in bundle"}`);
    check(offset + size <= bytes.length, `${this.name}: stream range ${offset}+${size} exceeds ${node}`);
    let taken = this.taken.get(node);
    if (!taken) this.taken.set(node, taken = []);
    taken.push([offset, offset + size]);
    return bytes.subarray(offset, offset + size);
  }

  // Lets go of the file once a show stands: what is left is what has been read and kept, and what nobody has asked for.
  // -> the file's memory, to be freed (freeBytes.ts) when textures do not show it any more either.
  compact(): ArrayBufferLike[] {
    this.serialized.compact();
    for (const [node, bytes] of this.streams) {
      const left: { from: number; bytes: Uint8Array }[] = [];
      let at = 0;
      for (const [from, to] of [...this.taken.get(node) ?? [], [bytes.length, bytes.length]].sort((a, b) => a[0]! - b[0]!)) {
        if (from! > at) left.push({ from: at, bytes: bytes.slice(at, from) });
        at = Math.max(at, to!);
      }
      this.rest.set(node, left);
    }
    this.streams.clear();
    return this.files.splice(0);
  }

  // AssetBundle container entry "<...>/<resource>.prefab": the asset and its preload slice (what LoadAsset loads).
  resource(resourceName: string, expectedContainerSuffix: string) {
    const exact = this.assetBundle.m_Container.filter((entry) => {
      const asset = this.local(entry.second.asset);
      if (!asset || asset.classId !== ClassId.GameObject) return false;
      if (asset.read<UnityGameObject>().m_Name.toLowerCase() !== resourceName.toLowerCase()) return false;
      const path = entry.first.replace(/\\/g, "/");
      const generated = /\/(fbx|sourceimages)\//i.test(path);
      return path.toLowerCase().endsWith(expectedContainerSuffix.toLowerCase()) && !generated;
    });
    check(exact.length === 1, `${this.name}: resource ${resourceName} matches ${exact.length} container entries ending in ${expectedContainerSuffix}`);
    const entry = exact[0]!;
    const root = this.local(entry.second.asset)!;
    const table = this.assetBundle.m_PreloadTable;
    const start = Math.max(entry.second.preloadIndex, 0);
    const end = Math.min(start + Math.max(entry.second.preloadSize, 0), table.length);
    const objects: SerializedObject[] = [];
    const seen = new Set<bigint>();
    for (let i = start; i < end; i++) {
      const o = this.local(table[i]);
      if (o && !seen.has(o.pathId)) {
        seen.add(o.pathId);
        objects.push(o);
      }
    }
    if (!seen.has(root.pathId)) objects.push(root);
    return { containerPath: entry.first, root, objects };
  }

  // Transform path: GameObject names from the root, "/"-separated (unresolvable -> "transform:<pathId>").
  transformPath(transformPathId: bigint): string {
    const cached = this.pathCache.get(transformPathId);
    if (cached !== undefined) return cached;
    const transform = this.object(transformPathId)?.read<UnityTransform>();
    const gameObject = transform ? this.read<UnityGameObject>(transform.m_GameObject) : null;
    let path: string;
    if (!transform || !gameObject) {
      path = `transform:${transformPathId}`;
    } else if (!this.local(transform.m_Father)) {
      path = gameObject.m_Name;
    } else {
      path = `${this.transformPath(transform.m_Father.m_PathID)}/${gameObject.m_Name}`;
    }
    this.pathCache.set(transformPathId, path);
    return path;
  }

  // GameObject.m_Transform: the Transform among its components.
  gameObjectTransform(gameObject: UnityGameObject): bigint | null {
    for (const c of gameObject.m_Component) {
      const o = this.local(c.component);
      if (o && (o.classId === ClassId.Transform || o.classId === ClassId.RectTransform)) return o.pathId;
    }
    return null;
  }

  // MonoBehaviour script identity (MonoScript class name / namespace).
  script(mono: { m_Script: PPtr }): { name: string; namespace: string } {
    const script = this.read<{ m_Name: string; m_ClassName: string; m_Namespace: string }>(mono.m_Script);
    if (!script) return { name: `missing-script:${mono.m_Script.m_PathID}`, namespace: "" };
    return { name: script.m_ClassName || script.m_Name, namespace: script.m_Namespace ?? "" };
  }
}
