// A part's prefab graph and SpringBone runtime data read from the original bundle: the port of the exporter's
// SpringBoneExporter (prefab graph, SpringManager / SpringBone / colliders / ExtraBone / hair / eye / FUnit /
// accessory transform data / constraints), the collider + collider-group half of VrmSpringBoneCandidateBuilder and
// PartPackageExporter.BuildSinglePartRuntimeSetup. The output is the part-runtime-core `springBone` and
// `characterControllers` objects the composer and the spring adapter read. MonoBehaviour `raw` objects are the
// TypeTree values in AssetStudio ToType form (see toRaw).

import { ClassId,type OriginalBundle,type UnityGameObject,type UnityTransform } from "./unityBundle";
import type { PPtr,SerializedObject } from "./unityFile";
import { partMesh } from "./gameResources";

type Json = Record<string, unknown>;
type Vec3 = { x: number; y: number; z: number };

// ---- raw TypeTree values -> AssetStudio ToType JSON ----

export function toRaw(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>);
  if (Array.isArray(value)) return value.map(toRaw);
  if (value && typeof value === "object") {
    const out: Json = {};
    for (const [k, v] of Object.entries(value)) out[k] = toRaw(v);
    return out;
  }
  return value;
}

// JsonObject lookup: exact key, then the first case-insensitive match.
function prop(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
  const o = obj as Json;
  if (key in o) return o[key];
  const lower = key.toLowerCase();
  for (const k of Object.keys(o)) if (k.toLowerCase() === lower) return o[k];
  return undefined;
}

function isObject(v: unknown): v is Json {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

// SpringBoneExporter / VrmSpringBoneCandidateBuilder readers (System.Text.Json kinds).
const readFloat = (obj: unknown, key: string): number | null => {
  const v = prop(obj, key);
  return typeof v === "number" ? Math.fround(v) : null;
};
const readInt = (obj: unknown, key: string): number | null => {
  const v = prop(obj, key);
  return typeof v === "number" && v >= -2147483648 && v <= 2147483647 ? Math.trunc(v) : null;
};
const readLong = (obj: unknown, key: string): number | null => {
  const v = prop(obj, key);
  return typeof v === "number" && Number.isInteger(v) ? v : null;
};
const readBool = (obj: unknown, key: string): boolean | null => {
  const v = prop(obj, key);
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isInteger(v) ? v !== 0 : Math.abs(v) > 0.00001;
  return null;
};
const readString = (obj: unknown, key: string): string | null => {
  const v = prop(obj, key);
  return typeof v === "string" && v.trim() ? v : null;
};
const readVector3 = (obj: unknown, key: string): Vec3 | null => {
  const v = prop(obj, key);
  return isObject(v) ? vector3(v) : null;
};
function vector3(v: Json): Vec3 | null {
  const x = readFloat(v, "x") ?? readFloat(v, "X");
  const y = readFloat(v, "y") ?? readFloat(v, "Y");
  const z = readFloat(v, "z") ?? readFloat(v, "Z");
  return x !== null && y !== null && z !== null ? { x, y, z } : null;
}
const readArray = (obj: unknown, key: string): unknown[] | null => {
  const v = prop(obj, key);
  return Array.isArray(v) ? v : null;
};

// PartPackageExporter readers: value.ToString() then bool / float TryParse (JsonObject indexer: exact key).
// A serialized bool: the original-bundle reader yields Unity's UInt8 as 0 / 1 (exporter data used "True" / "False").
// Reading only the strings sent every original flag to its fallback (e.g. SpringBone angle limits with active 0 stayed
// on; collideWithGround 1 stayed off).
function csBool(v: unknown): boolean | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v;
  if (typeof v === "number" || typeof v === "bigint") return Number(v) === 1 ? true : Number(v) === 0 ? false : null;
  const s = String(v).trim().toLowerCase();
  return s === "true" ? true : s === "false" ? false : null;
}
const ppBool = (obj: Json, key: string, fallback: boolean) => csBool(obj[key]) ?? fallback;
const ppFloat = (obj: Json, key: string, fallback: number) => {
  const v = obj[key];
  return typeof v === "number" ? Math.fround(v) : fallback;
};
const ppNullableFloat = (obj: Json, key: string): number | null => {
  const v = obj[key];
  return typeof v === "number" ? Math.fround(v) : null;
};
const ppVector = (obj: Json, key: string): Vec3 | null => {
  const v = obj[key];
  if (!isObject(v)) return null;
  return {
    x: ppFloat(v, "x", ppFloat(v, "X", 0)),
    y: ppFloat(v, "y", ppFloat(v, "Y", 0)),
    z: ppFloat(v, "z", ppFloat(v, "Z", 0)),
  };
};

// String.CompareOrdinal with null first; LINQ OrderBy is stable.
function ordinal(a: string | null | undefined, b: string | null | undefined) {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  return a < b ? -1 : 1;
}
function byKeys<T>(items: T[], ...keys: ((item: T) => string | number | bigint | null | undefined)[]) {
  return [...items].sort((x, y) => {
    for (const key of keys) {
      const a = key(x);
      const b = key(y);
      const c = typeof a === "string" || typeof b === "string" || a === null || b === null || a === undefined || b === undefined
        ? ordinal(a as string | null, b as string | null)
        : a < b ? -1 : a > b ? 1 : 0;
      if (c) return c;
    }
    return 0;
  });
}

const firstSegment = (path: string | null | undefined) => {
  if (!path || !path.trim()) return null;
  const i = path.indexOf("/");
  return i < 0 ? path : path.slice(0, i);
};

// Drop null / undefined properties (the exporter writes with WhenWritingNull).
function compact<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined) delete o[k];
  return o;
}

// ---- object references ----

type ObjectRef = {
  fileId: number;
  pathId: number;
  name?: string | null;
  transformPath?: string | null;
  transformPathId?: number | null;
  activeSelf?: boolean | null;
  activeInHierarchy?: boolean | null;
};

type MonoEntry = {
  object: SerializedObject;
  pathId: number;
  scriptName: string;
  scriptNamespace: string;
  raw: Json;
};

const UNITY_CONSTRAINTS: Record<number, string> = {
  1818360609: "RotationConstraint",
  1773428102: "ParentConstraint",
  895512359: "AimConstraint",
  1818360608: "PositionConstraint",
};
const CONSTRAINT_TYPE_NAMES = ["RotationConstraint", "ParentConstraint", "AimConstraint", "PositionConstraint"];
const RENDERER_CLASSES: Record<number, string> = { [ClassId.MeshRenderer]: "MeshRenderer", [ClassId.SkinnedMeshRenderer]: "SkinnedMeshRenderer" };

const SPRING_SCRIPT_NAMES = new Set([
  "SpringManager", "SpringBone", "SpringSphereCollider", "SpringCapsuleCollider", "SpringPanelCollider",
  "SpringBonePivot", "ExtraBone", "ForceVolume", "WindVolume", "WindVolumeOneSelf", "SekaiCharacterHair",
  "SekaiCharacterEye", "CharacterAccessoryTransformController", "CharacterAccessoryTransformData",
].map((s) => s.toLowerCase()));

class PartContext {
  readonly refs = new Map<number, ObjectRef>();
  private readonly activeSelf = new Map<bigint, boolean | null>();

  constructor(readonly bundle: OriginalBundle, readonly objects: SerializedObject[]) {
    for (const o of objects) {
      if (o.classId !== ClassId.GameObject) continue;
      const go = o.read<UnityGameObject>();
      const t = bundle.gameObjectTransform(go);
      const path = t === null ? null : bundle.transformPath(t);
      const self = this.goActiveSelf(o.pathId);
      const hier = this.goActiveInHierarchy(o.pathId, new Set());
      this.refs.set(Number(o.pathId), { fileId: 0, pathId: Number(o.pathId), name: go.m_Name, transformPath: path, activeSelf: self, activeInHierarchy: hier });
      if (t !== null) {
        this.refs.set(Number(t), { fileId: 0, pathId: Number(t), name: go.m_Name, transformPath: path, activeSelf: self, activeInHierarchy: hier });
      }
    }
    for (const o of objects) {
      if (o.classId === ClassId.MonoBehaviour) {
        const mono = o.read<{ m_GameObject: PPtr; m_Script: PPtr }>();
        const go = this.gameObjectRef(mono.m_GameObject);
        this.refs.set(Number(o.pathId), { fileId: 0, pathId: Number(o.pathId), name: go?.name ?? bundle.script(mono).name, transformPath: go?.transformPath, activeSelf: go?.activeSelf, activeInHierarchy: go?.activeInHierarchy });
      } else if (RENDERER_CLASSES[o.classId]) {
        const r = o.read<{ m_GameObject: PPtr }>();
        const go = this.gameObjectRef(r.m_GameObject);
        this.refs.set(Number(o.pathId), { fileId: 0, pathId: Number(o.pathId), name: go?.name ?? RENDERER_CLASSES[o.classId], transformPath: go?.transformPath, activeSelf: go?.activeSelf, activeInHierarchy: go?.activeInHierarchy });
      }
    }
  }

  goActiveSelf(pathId: bigint): boolean | null {
    if (!this.activeSelf.has(pathId)) {
      const go = this.bundle.object(pathId)?.read<UnityGameObject>();
      this.activeSelf.set(pathId, go ? Boolean(go.m_IsActive) : null);
    }
    return this.activeSelf.get(pathId)!;
  }

  goActiveInHierarchy(pathId: bigint, visited: Set<bigint>): boolean | null {
    if (visited.has(pathId)) return null;
    visited.add(pathId);
    const self = this.goActiveSelf(pathId);
    if (self === false) return false;
    const go = this.bundle.object(pathId)?.read<UnityGameObject>();
    const t = go ? this.bundle.gameObjectTransform(go) : null;
    const transform = t === null ? null : this.bundle.object(t)?.read<UnityTransform>();
    const father = transform ? this.bundle.read<UnityTransform>(transform.m_Father) : null;
    const parent = father ? this.bundle.local(father.m_GameObject) : null;
    if (!parent) return self;
    const parentActive = this.goActiveInHierarchy(parent.pathId, visited);
    if (parentActive === false) return false;
    if (self === null || parentActive === null) return null;
    return true;
  }

  // ResolveGameObject(PPtr<GameObject>): name, path, transform id and activity of the target.
  gameObjectRef(pptr: PPtr | null | undefined): ObjectRef | null {
    if (!pptr || pptr.m_PathID === 0n) return null;
    const o = this.bundle.local(pptr);
    if (!o) return { fileId: pptr.m_FileID, pathId: Number(pptr.m_PathID), name: null, transformPath: null };
    const go = o.read<UnityGameObject>();
    const t = this.bundle.gameObjectTransform(go);
    return {
      fileId: pptr.m_FileID,
      pathId: Number(pptr.m_PathID),
      name: go.m_Name,
      transformPath: t === null ? null : this.bundle.transformPath(t),
      transformPathId: t === null ? null : Number(t),
      activeSelf: this.goActiveSelf(o.pathId),
      activeInHierarchy: this.goActiveInHierarchy(o.pathId, new Set()),
    };
  }

  // ResolveObjectRef(raw PPtr JSON) against the reference index.
  objectRef(node: unknown): ObjectRef | null {
    if (!isObject(node)) return null;
    const fileId = readInt(node, "m_FileID") ?? 0;
    const pathId = readLong(node, "m_PathID") ?? 0;
    if (pathId === 0) return null;
    const ref = this.refs.get(pathId);
    return ref ? { ...ref, fileId, pathId } : { fileId, pathId, name: null, transformPath: null };
  }
}

const refOut = (r: ObjectRef | null | undefined) => (r ? compact({ ...r }) : null);

function objectReferenceFields(raw: Json) {
  const fields: { fieldPath: string; references: { fileId: number; pathId: number }[] }[] = [];
  const collect = (node: unknown, out: { fileId: number; pathId: number }[]) => {
    if (Array.isArray(node)) {
      for (const item of node) collect(item, out);
    } else if (isObject(node)) {
      const fileId = readInt(node, "m_FileID");
      const pathId = readLong(node, "m_PathID");
      if (fileId !== null && pathId !== null) {
        out.push({ fileId, pathId });
        return;
      }
      for (const v of Object.values(node)) collect(v, out);
    }
  };
  for (const [key, value] of Object.entries(raw)) {
    const references: { fileId: number; pathId: number }[] = [];
    collect(value, references);
    if (!references.length) continue;
    const seen = new Set<string>();
    fields.push({
      fieldPath: key,
      references: references.filter((r) => {
        const k = `${r.fileId}:${r.pathId}`;
        if (r.pathId === 0 || seen.has(k)) return false;
        seen.add(k);
        return true;
      }),
    });
  }
  return fields;
}

// ---- SpringBoneExporter ----

export type SpringExport = ReturnType<typeof exportSpringBone>;

export function exportSpringBone(bundle: OriginalBundle, objects: SerializedObject[], partKind: string, bundlePath: string) {
  const ctx = new PartContext(bundle, objects);
  const rendererObjects = objects.filter((o) => RENDERER_CLASSES[o.classId]);
  const rendererRaw = new Map(rendererObjects.map((o) => [Number(o.pathId), toRaw(o.read()) as Json]));
  const rendererEnabled = new Map(rendererObjects.map((o) => [Number(o.pathId), readBool(rendererRaw.get(Number(o.pathId)), "m_Enabled")]));
  const allMonos: MonoEntry[] = objects
    .filter((o) => o.classId === ClassId.MonoBehaviour)
    .map((o) => {
      const value = o.read<{ m_Script: PPtr }>();
      const script = bundle.script(value);
      return { object: o, pathId: Number(o.pathId), scriptName: script.name, scriptNamespace: script.namespace, raw: toRaw(value) as Json };
    });
  const isScript = (m: MonoEntry, name: string) => m.scriptName.toLowerCase() === name.toLowerCase();
  const boneIds = new Set<number>();
  for (const m of allMonos.filter((m) => isScript(m, "SpringManager"))) {
    for (const v of readArray(m.raw, "springBones") ?? []) {
      const ref = ctx.objectRef(v);
      if (ref) boneIds.add(ref.pathId);
    }
  }
  const monos = allMonos.filter((m) => SPRING_SCRIPT_NAMES.has(m.scriptName.toLowerCase()));
  const monoById = new Map(allMonos.map((m) => [m.pathId, m]));
  const warnings: string[] = [];
  for (const m of monos) {
    if (!Object.keys(m.raw).length) warnings.push(`MonoBehaviour ${m.scriptName}:${m.pathId} has no readable typetree payload.`);
  }
  const goOf = (m: MonoEntry) => ctx.gameObjectRef((m.object.read() as { m_GameObject: PPtr }).m_GameObject);
  const monoEntry = (m: MonoEntry) => ({ pathId: m.pathId, scriptName: m.scriptName, gameObject: goOf(m), raw: m.raw });

  const managers = monos.filter((m) => isScript(m, "SpringManager")).map(monoEntry);
  // SpringManager.Awake rebuilds its list with FindSpringBones(true).
  // Keep components omitted from serialized lists for the runtime hierarchy walk.
  for (const m of allMonos) {
    if (isScript(m, "SpringBone") || isScript(m, "SekaiSpringBone")) boneIds.add(m.pathId);
  }
  const bones = [...boneIds]
    .map((id) => monoById.get(id))
    .filter((m): m is MonoEntry => !!m)
    .map((m) => ({
      pathId: m.pathId,
      scriptName: m.scriptName,
      gameObject: goOf(m),
      pivotNode: ctx.objectRef(prop(m.raw, "pivotNode")),
      radius: readFloat(m.raw, "radius"),
      stiffnessForce: readFloat(m.raw, "stiffnessForce"),
      dragForce: readFloat(m.raw, "dragForce"),
      windInfluence: readFloat(m.raw, "windInfluence"),
      springForce: readVector3(m.raw, "springForce"),
      lengthLimitTargets: (readArray(m.raw, "lengthLimitTargets") ?? []).map((v) => ctx.objectRef(v)).filter((r): r is ObjectRef => !!r),
      colliders: ["colliders", "sphereColliders", "capsuleColliders", "panelColliders"]
        .flatMap((k) => readArray(m.raw, k) ?? [])
        .map((v) => ctx.objectRef(v))
        .filter((r): r is ObjectRef => !!r),
      raw: m.raw,
    }));
  for (const id of boneIds) {
    if (!monoById.has(id)) warnings.push(`SpringManager referenced missing spring bone MonoBehaviour PathID ${id}.`);
  }
  const colliderEntry = (m: MonoEntry) => {
    const linked = prop(m.raw, "linkedRenderer");
    const linkedId = isObject(linked) ? readLong(linked, "m_PathID") : null;
    const linkedEnabled = linkedId !== null && rendererEnabled.has(linkedId) ? rendererEnabled.get(linkedId)! : null;
    return {
      pathId: m.pathId,
      scriptName: m.scriptName,
      gameObject: goOf(m),
      linkedRenderer: ctx.objectRef(linked),
      linkedRendererEnabled: linkedEnabled,
      radius: readFloat(m.raw, "radius"),
      height: readFloat(m.raw, "height") ?? readFloat(m.raw, "length"),
      center: readVector3(m.raw, "center") ?? readVector3(m.raw, "offset"),
      direction: readVector3(m.raw, "direction"),
      raw: m.raw,
    };
  };
  const sphereColliders = monos.filter((m) => isScript(m, "SpringSphereCollider")).map(colliderEntry);
  const capsuleColliders = monos.filter((m) => isScript(m, "SpringCapsuleCollider")).map(colliderEntry);
  const panelColliders = monos.filter((m) => isScript(m, "SpringPanelCollider")).map(colliderEntry);
  const forceProviders = allMonos
    .filter((m) => isScript(m, "ForceVolume") || isScript(m, "WindVolume") || isScript(m, "WindVolumeOneSelf"))
    .map(monoEntry);
  const springBonePivots = monos.filter((m) => isScript(m, "SpringBonePivot")).map(monoEntry);
  const extraBones = monos.filter((m) => isScript(m, "ExtraBone")).map((m) => ({
    pathId: m.pathId,
    scriptName: m.scriptName,
    gameObject: goOf(m),
    referenceBone: ctx.objectRef(prop(m.raw, "referenceBone")),
    rotationOrder: readInt(m.raw, "rotationOrder"),
    coefficient: readFloat(m.raw, "coefficient"),
    defaultEulerAngles: readVector3(m.raw, "defaultEulerAngles"),
    axisX: readInt(m.raw, "axisX"),
    axisY: readInt(m.raw, "axisY"),
    axisZ: readInt(m.raw, "axisZ"),
    raw: m.raw,
  }));
  const accessoryTransformAdjustments = buildAccessoryTransformAdjustments(allMonos);
  const funit = buildFUnitSummary(allMonos);
  const hairMono = monos.find((m) => isScript(m, "SekaiCharacterHair"));
  const characterHair = hairMono
    ? {
        pathId: hairMono.pathId,
        scriptName: hairMono.scriptName,
        gameObject: goOf(hairMono),
        headTransform: ctx.objectRef(prop(hairMono.raw, "headTransform")),
        offset: readVector3(hairMono.raw, "offset"),
        raw: hairMono.raw,
      }
    : null;
  const eyeMono = monos.find((m) => isScript(m, "SekaiCharacterEye"));
  const tiling = (raw: Json, key: string) => {
    const t = prop(raw, key);
    if (!isObject(t)) return null;
    const tileX = readInt(t, "TileX");
    const tileY = readInt(t, "TileY");
    const sample = readInt(t, "Sample");
    return tileX !== null && tileY !== null && sample !== null ? { tileX, tileY, sample } : null;
  };
  const color = (raw: Json, key: string) => {
    const c = prop(raw, key);
    if (!isObject(c)) return null;
    const r = readFloat(c, "r") ?? readFloat(c, "R");
    const g = readFloat(c, "g") ?? readFloat(c, "G");
    const b = readFloat(c, "b") ?? readFloat(c, "B");
    const a = readFloat(c, "a") ?? readFloat(c, "A");
    return r !== null && g !== null && b !== null && a !== null ? { r, g, b, a } : null;
  };
  const characterEye = eyeMono
    ? {
        pathId: eyeMono.pathId,
        scriptName: eyeMono.scriptName,
        gameObject: goOf(eyeMono),
        lightInfluence: readFloat(eyeMono.raw, "lightInfluence"),
        lightInfluenceForEyeHighlight: readFloat(eyeMono.raw, "lightInfluenceForEyeHighlight"),
        tintColor: color(eyeMono.raw, "tintColor"),
        emissionColor: color(eyeMono.raw, "emissionColor"),
        baseTiling: tiling(eyeMono.raw, "baseTiling"),
        highlightTiling: tiling(eyeMono.raw, "highlightTiling"),
        leftEyeCloseBlendShapeValue: readFloat(eyeMono.raw, "leftEyeCloseBlendShapeValue"),
        rightEyeCloseBlendShapeValue: readFloat(eyeMono.raw, "rightEyeCloseBlendShapeValue"),
        raw: eyeMono.raw,
      }
    : null;
  if (!monos.length) warnings.push("No SpringManager/SpringBone/Spring*Collider MonoBehaviours found.");
  if (!managers.length && bones.length) warnings.push("SpringBone entries were found, but SpringManager was not found.");

  return {
    version: 1,
    bundlePath,
    partKind,
    prefabGraph: buildPrefabGraph(ctx, partKind, bundlePath, allMonos, rendererRaw),
    managers,
    bones,
    sphereColliders,
    capsuleColliders,
    panelColliders,
    forceProviders,
    springBonePivots,
    extraBones,
    accessoryTransformAdjustments,
    funit,
    characterHair,
    characterEye,
    warnings,
  };
}

function buildPrefabGraph(ctx: PartContext, partKind: string, bundlePath: string, monos: MonoEntry[], rendererRaw: Map<number, Json>) {
  const { bundle, objects } = ctx;
  const gameObjects = byKeys(
    objects.filter((o) => o.classId === ClassId.GameObject).map((o) => {
      const go = o.read<UnityGameObject>();
      const t = bundle.gameObjectTransform(go);
      return { o, go, t, path: t === null ? go.m_Name : bundle.transformPath(t) };
    }),
    (e) => e.path,
    (e) => e.o.pathId
  ).map((e) => compact({
    pathId: Number(e.o.pathId),
    name: e.go.m_Name,
    activeSelf: ctx.goActiveSelf(e.o.pathId),
    activeInHierarchy: ctx.goActiveInHierarchy(e.o.pathId, new Set()),
    transformPathId: e.t === null ? null : Number(e.t),
    transformPath: e.t === null ? null : bundle.transformPath(e.t),
    componentPathIds: e.go.m_Component.map((c) => Number(c.component.m_PathID)).filter((id) => id !== 0),
  }));
  const transforms = byKeys(
    objects.filter((o) => o.classId === ClassId.Transform).map((o) => ({ o, t: o.read<UnityTransform>(), path: bundle.transformPath(o.pathId) })),
    (e) => e.path,
    (e) => e.o.pathId
  ).map((e) => {
    const go = bundle.read<UnityGameObject>(e.t.m_GameObject);
    return compact({
      pathId: Number(e.o.pathId),
      gameObjectPathId: e.t.m_GameObject.m_PathID === 0n ? null : Number(e.t.m_GameObject.m_PathID),
      name: go?.m_Name ?? null,
      transformPath: e.path,
      poseRoot: firstSegment(e.path),
      parentPathId: e.t.m_Father.m_PathID === 0n ? null : Number(e.t.m_Father.m_PathID),
      childPathIds: e.t.m_Children.map((c) => Number(c.m_PathID)).filter((id) => id !== 0),
      localPosition: { ...e.t.m_LocalPosition },
      localRotation: { ...e.t.m_LocalRotation },
      localScale: { ...e.t.m_LocalScale },
    });
  });
  const renderers = byKeys(
    objects.filter((o) => RENDERER_CLASSES[o.classId]).map((o) => {
      const r = o.read<{ m_GameObject: PPtr; m_Materials: PPtr[]; m_Mesh?: PPtr; m_Bones?: PPtr[]; m_RootBone?: PPtr }>();
      return { o, r, go: ctx.gameObjectRef(r.m_GameObject) };
    }),
    (e) => e.go?.transformPath,
    (e) => e.o.pathId
  ).map((e) => {
    const skinned = e.o.classId === ClassId.SkinnedMeshRenderer;
    let meshPptr: PPtr | null = null;
    if (skinned) {
      meshPptr = e.r.m_Mesh ?? null;
    } else {
      const goObj = ctx.bundle.read<UnityGameObject>(e.r.m_GameObject);
      const filter = goObj?.m_Component.map((c) => ctx.bundle.local(c.component)).find((c) => c?.classId === ClassId.MeshFilter);
      meshPptr = filter ? filter.read<{ m_Mesh: PPtr }>().m_Mesh : null;
    }
    const mesh = partMesh(ctx.bundle, meshPptr)?.read<{ m_Name: string }>();
    const raw = rendererRaw.get(Number(e.o.pathId));
    return compact({
      pathId: Number(e.o.pathId),
      typeName: RENDERER_CLASSES[e.o.classId]!,
      gameObjectPathId: e.r.m_GameObject.m_PathID === 0n ? null : Number(e.r.m_GameObject.m_PathID),
      transformPathId: e.go?.transformPathId ?? null,
      name: e.go?.name ?? null,
      transformPath: e.go?.transformPath ?? null,
      poseRoot: firstSegment(e.go?.transformPath),
      activeSelf: e.go?.activeSelf ?? null,
      activeInHierarchy: e.go?.activeInHierarchy ?? null,
      enabled: readBool(raw, "m_Enabled") ?? false,
      meshPathId: meshPptr && meshPptr.m_PathID !== 0n ? Number(meshPptr.m_PathID) : null,
      meshName: mesh?.m_Name ?? null,
      skinnedMeshBones: skinned ? (e.r.m_Bones ?? []).map((b) => Number(b.m_PathID)).filter((id) => id !== 0) : [],
      rootBonePathId: raw ? ctx.objectRef(prop(raw, "m_RootBone"))?.pathId ?? null : null,
      materialFileIds: e.r.m_Materials.map((m) => m.m_FileID),
      materialPathIds: e.r.m_Materials.map((m) => Number(m.m_PathID)),
    });
  });
  const animators = byKeys(
    objects.filter((o) => o.classId === ClassId.Animator).map((o) => {
      const a = o.read<{ m_GameObject: PPtr; m_Enabled: number; m_HasTransformHierarchy: boolean; m_Avatar: PPtr; m_Controller: PPtr }>();
      return { o, a, go: ctx.gameObjectRef(a.m_GameObject) };
    }),
    (e) => e.go?.transformPath,
    (e) => e.o.pathId
  ).map((e) => compact({
    pathId: Number(e.o.pathId),
    gameObjectPathId: e.a.m_GameObject.m_PathID === 0n ? null : Number(e.a.m_GameObject.m_PathID),
    name: e.go?.name ?? null,
    transformPath: e.go?.transformPath ?? null,
    poseRoot: firstSegment(e.go?.transformPath),
    enabled: Number(e.a.m_Enabled) !== 0,
    hasTransformHierarchy: Boolean(e.a.m_HasTransformHierarchy),
    avatarPathId: e.a.m_Avatar.m_PathID === 0n ? null : Number(e.a.m_Avatar.m_PathID),
    controllerPathId: e.a.m_Controller.m_PathID === 0n ? null : Number(e.a.m_Controller.m_PathID),
  }));
  const monoGraph = byKeys(
    monos.map((m) => ({ m, go: ctx.gameObjectRef((m.object.read() as { m_GameObject: PPtr }).m_GameObject) })),
    (e) => e.go?.transformPath,
    (e) => e.m.scriptName,
    (e) => e.m.object.pathId
  ).map((e) => {
    const goPptr = (e.m.object.read() as { m_GameObject: PPtr }).m_GameObject;
    return compact({
      pathId: e.m.pathId,
      scriptName: e.m.scriptName,
      gameObjectPathId: goPptr.m_PathID === 0n ? null : Number(goPptr.m_PathID),
      name: e.go?.name ?? null,
      transformPath: e.go?.transformPath ?? null,
      poseRoot: firstSegment(e.go?.transformPath),
      enabled: readBool(e.m.raw, "m_Enabled"),
      objectReferenceFields: objectReferenceFields(e.m.raw),
    });
  });
  const constraintObjects = objects.filter((o) => UNITY_CONSTRAINTS[o.classId]).map((o) => {
    const raw = toRaw(o.read()) as Json;
    return { o, raw, owner: ctx.objectRef(prop(raw, "m_GameObject")), typeName: UNITY_CONSTRAINTS[o.classId]! };
  });
  // Keep the hierarchy order, and on one transform the file order, in which an instantiated prefab registers its
  // constraints. A character that is switched on again registers them in component order (UnityConstraintRuntime).
  const componentIndex = (o: SerializedObject) => {
    const owner = ctx.bundle.local((o.read() as { m_GameObject: PPtr }).m_GameObject);
    return owner?.read<{ m_Component: { component: PPtr }[] }>().m_Component.findIndex(({ component }) => component.m_PathID === o.pathId) ?? -1;
  };
  const constraints = byKeys(constraintObjects, (e) => e.owner?.transformPath, (e) => e.o.pathId)
    .map((e) => ({ ...buildPrefabConstraint(ctx, e.o, e.raw, e.owner, e.typeName), componentIndex: componentIndex(e.o) }));
  const rootTransformPathIds = transforms.filter((t) => t.parentPathId === undefined).map((t) => t.pathId);
  return {
    version: 1,
    partKind,
    bundlePath,
    gameObjects,
    transforms,
    renderers,
    animators,
    monoBehaviours: monoGraph,
    constraints,
    constraintCapability: { requestedTypes: CONSTRAINT_TYPE_NAMES, supportedTypes: CONSTRAINT_TYPE_NAMES, missingTypes: [] as string[] },
    rootTransformPathIds,
  };
}

function affectAxes(raw: Json, prefix: string): number | null {
  const x = readBool(raw, `${prefix}X`);
  const y = readBool(raw, `${prefix}Y`);
  const z = readBool(raw, `${prefix}Z`);
  if (x === null && y === null && z === null) return null;
  return (x ? 1 : 0) | (y ? 2 : 0) | (z ? 4 : 0);
}

function buildPrefabConstraint(ctx: PartContext, o: SerializedObject, raw: Json, owner: ObjectRef | null, typeName: string) {
  const worldUp = ctx.objectRef(prop(raw, "m_WorldUpObject") ?? prop(raw, "worldUpObject") ?? prop(raw, "WorldUpObject"));
  const unwrap = (v: unknown): unknown[] | null => {
    if (Array.isArray(v)) return v;
    if (!isObject(v)) return null;
    for (const k of ["data", "Array", "items"]) if (prop(v, k) !== undefined) return unwrap(prop(v, k));
    return null;
  };
  const firstArray = (...keys: string[]) => {
    for (const k of keys) {
      const v = prop(raw, k);
      if (v === undefined) continue;
      const a = unwrap(v);
      if (a) return a;
    }
    return null;
  };
  const sourceNodes = firstArray("m_Sources", "sources", "Sources") ?? [];
  const offsets = firstArray("m_TranslationOffsets", "translationOffsets", "TranslationOffsets");
  const rotationOffsets = firstArray("m_RotationOffsets", "rotationOffsets", "RotationOffsets");
  const at = (a: unknown[] | null, i: number) => (a && isObject(a[i]) ? vector3(a[i] as Json) : null);
  const sources = sourceNodes.flatMap((node, i) => {
    if (!isObject(node)) return [];
    const t = ctx.objectRef(prop(node, "sourceTransform") ?? prop(node, "m_SourceTransform") ?? prop(node, "transform") ?? prop(node, "Transform"));
    return [compact({
      sourcePathId: t?.pathId ?? null,
      sourceName: t?.name ?? null,
      sourcePath: t?.transformPath ?? null,
      weight: readFloat(node, "weight") ?? readFloat(node, "m_Weight") ?? 1,
      translationOffset: readVector3(node, "translationOffset") ?? readVector3(node, "m_TranslationOffset") ?? readVector3(node, "offset") ?? readVector3(node, "m_Offset") ?? at(offsets, i),
      rotationOffset: readVector3(node, "rotationOffset") ?? readVector3(node, "m_RotationOffset") ?? at(rotationOffsets, i),
    })];
  });
  const type = typeName === "RotationConstraint" ? "rotation"
    : typeName === "ParentConstraint" ? "parent"
      : typeName === "PositionConstraint" ? "position" : "aim";
  return compact({
    pathId: Number(o.pathId),
    type,
    typeName,
    gameObjectPathId: owner?.pathId ?? null,
    ownerName: owner?.name ?? null,
    ownerPath: owner?.transformPath ?? null,
    poseRoot: firstSegment(owner?.transformPath),
    enabled: readBool(raw, "m_Enabled"),
    active: readBool(raw, "m_ConstraintActive") ?? readBool(raw, "constraintActive") ?? readBool(raw, "m_Active"),
    weight: readFloat(raw, "m_Weight") ?? readFloat(raw, "weight") ?? 1,
    locked: readBool(raw, "m_Locked") ?? readBool(raw, "locked"),
    // Unity 2022 serializes the axes as m_AffectTranslationX/Y/Z and m_AffectRotationX/Y/Z (UnityEngine.Animations.Axis
    // bits X 1, Y 2, Z 4) and the world-up mode as m_UpType.
    translationAxis: affectAxes(raw, "m_AffectTranslation") ?? readInt(raw, "m_TranslationAxes") ?? readInt(raw, "m_TranslationAxis") ?? readInt(raw, "translationAxis"),
    rotationAxis: affectAxes(raw, "m_AffectRotation") ?? readInt(raw, "m_RotationAxes") ?? readInt(raw, "m_RotationAxis") ?? readInt(raw, "m_Axes") ?? readInt(raw, "rotationAxis"),
    translationAtRest: readVector3(raw, "m_TranslationAtRest") ?? readVector3(raw, "translationAtRest"),
    rotationAtRest: readVector3(raw, "m_RotationAtRest") ?? readVector3(raw, "rotationAtRest"),
    translationOffset: readVector3(raw, "m_TranslationOffset") ?? readVector3(raw, "translationOffset"),
    rotationOffset: readVector3(raw, "m_RotationOffset") ?? readVector3(raw, "rotationOffset"),
    aimVector: readVector3(raw, "m_AimVector") ?? readVector3(raw, "aimVector"),
    upVector: readVector3(raw, "m_UpVector") ?? readVector3(raw, "upVector"),
    worldUpVector: readVector3(raw, "m_WorldUpVector") ?? readVector3(raw, "worldUpVector"),
    worldUpType: readInt(raw, "m_UpType") ?? readInt(raw, "m_WorldUpType") ?? readInt(raw, "worldUpType"),
    worldUpObjectPathId: worldUp?.pathId ?? null,
    worldUpObjectName: worldUp?.name ?? null,
    worldUpObjectPath: worldUp?.transformPath ?? null,
    sources,
    objectReferenceFields: objectReferenceFields(raw),
  });
}

function buildFUnitSummary(monos: MonoEntry[]) {
  const entries = monos.filter((m) => m.scriptNamespace === "FUnit" || m.scriptNamespace.startsWith("FUnit."));
  const scripts = [...new Set(entries.map((m) => (m.scriptNamespace.trim() ? `${m.scriptNamespace}.${m.scriptName}` : m.scriptName)))].sort(ordinal);
  const count = (name: string) => entries.filter((m) => m.scriptName.toLowerCase() === name.toLowerCase()).length;
  return {
    present: entries.length > 0,
    scriptCount: entries.length,
    springManagerCount: count("SpringManager"),
    springBoneCount: count("SpringBone"),
    sphereColliderCount: count("SpringSphereCollider"),
    capsuleColliderCount: count("SpringCapsuleCollider"),
    panelColliderCount: count("SpringPanelCollider"),
    detectedScripts: scripts,
    policy: "metadata_only; do not merge with UTJ/Sekai SpringBone runtime",
  };
}

type AccessoryAdjustment = { faceId: string; position: Vec3; rotationEulerDegrees: Vec3; scale: Vec3 };

function buildAccessoryTransformAdjustments(monos: MonoEntry[]): AccessoryAdjustment[] {
  const dataIds = new Set<number>();
  for (const m of monos.filter((m) => m.scriptName.toLowerCase() === "characteraccessorytransformcontroller")) {
    const ref = prop(m.raw, "_characterAccessoryTransformData") ?? prop(m.raw, "characterAccessoryTransformData");
    const id = isObject(ref) ? readLong(ref, "m_PathID") : null;
    if (id !== null) dataIds.add(id);
  }
  const data = monos.filter((m) => m.scriptName.toLowerCase() === "characteraccessorytransformdata" && (!dataIds.size || dataIds.has(m.pathId)));
  const byFace = new Map<string, AccessoryAdjustment>();
  for (const m of data) {
    const root = prop(m.raw, "_faceIdAccessoryTransformDict") ?? prop(m.raw, "faceIdAccessoryTransformDict") ?? prop(m.raw, "FaceIdAccessoryTransformDict") ?? m.raw;
    const out: AccessoryAdjustment[] = [];
    collectAccessory(root, null, out);
    for (const a of out) if (!byFace.has(a.faceId)) byFace.set(a.faceId, a);
  }
  return [...byFace.values()].sort((a, b) => ordinal(a.faceId, b.faceId));
}

function hasVector(obj: Json, key: string) {
  return isObject(prop(obj, key));
}

function readAccessory(node: unknown, faceId: string | null): AccessoryAdjustment | null {
  if (!faceId || !faceId.trim() || !isObject(node)) return null;
  if (!["pos", "position", "rot", "rotation", "rotationEulerDegrees", "scale"].some((k) => hasVector(node, k))) return null;
  return {
    faceId,
    position: readVector3(node, "pos") ?? readVector3(node, "position") ?? { x: 0, y: 0, z: 0 },
    rotationEulerDegrees: readVector3(node, "rot") ?? readVector3(node, "rotation") ?? readVector3(node, "rotationEulerDegrees") ?? { x: 0, y: 0, z: 0 },
    scale: readVector3(node, "scale") ?? { x: 1, y: 1, z: 1 },
  };
}

function looksLikeFaceId(key: string) {
  const parts = key.split("/");
  return parts.length === 2 && parts.every((p) => p.trim());
}

function collectAccessory(node: unknown, faceId: string | null, out: AccessoryAdjustment[]) {
  if (Array.isArray(node)) {
    for (const item of node) collectAccessory(item, faceId, out);
    return;
  }
  if (!isObject(node)) return;
  const current = readString(node, "key") ?? readString(node, "Key") ?? readString(node, "faceId") ?? readString(node, "FaceId") ?? faceId;
  const value = prop(node, "value") ?? prop(node, "Value");
  if (value !== undefined && value !== null) {
    const a = readAccessory(value, current);
    if (a) out.push(a);
    collectAccessory(value, current, out);
    return;
  }
  const direct = readAccessory(node, current);
  if (direct) {
    out.push(direct);
    return;
  }
  const keys = readArray(node, "keys") ?? readArray(node, "Keys") ?? readArray(node, "_keys") ?? readArray(node, "m_keys");
  const values = readArray(node, "values") ?? readArray(node, "Values") ?? readArray(node, "_values") ?? readArray(node, "m_values");
  if (keys && values) {
    for (let i = 0; i < Math.min(keys.length, values.length); i++) {
      const k = typeof keys[i] === "string" && (keys[i] as string).trim() ? (keys[i] as string) : null;
      const a = readAccessory(values[i], k);
      if (a) out.push(a);
    }
    return;
  }
  for (const [k, v] of Object.entries(node)) {
    const pairFace = looksLikeFaceId(k) ? k : current;
    const a = readAccessory(v, pairFace);
    if (a) {
      out.push(a);
      continue;
    }
    collectAccessory(v, pairFace, out);
  }
}

// ---- VrmSpringBoneCandidateBuilder: colliders + collider groups ----

const DEFAULT_COLLIDER_RADIUS = 0.01;
const DEFAULT_CAPSULE_HEIGHT = 0.05;
const COLLIDER_FLAG_BINDINGS = [
  { mask: 0x01, prefix: "CL_Hip" },
  { mask: 0x02, prefix: "CL_Chest" },
  { mask: 0x04, prefix: "CL_Left_Arm" },
  { mask: 0x08, prefix: "CL_Right_Arm" },
  { mask: 0x10, prefix: "CL_Left_Elbow" },
  { mask: 0x20, prefix: "CL_Right_Elbow" },
];

type ColliderEntry = SpringExport["sphereColliders"][number];
type BoneEntry = SpringExport["bones"][number];

const objectName = (ref: ObjectRef | null | undefined, prefix: string, pathId: number) =>
  ref?.name && ref.name.trim() ? ref.name : `${prefix}:${pathId}`;
const vecArray = (v: Vec3 | null | undefined) => (v ? [v.x, v.y, v.z] : [0, 0, 0]);
const isSameOrDescendant = (path: string | null | undefined, root: string) => !!path && path.trim() !== "" && (path === root || path.startsWith(`${root}/`));
const pathDepth = (path: string | null | undefined) => (!path || !path.trim() ? Number.MAX_SAFE_INTEGER : path.split("/").length - 1);
const parentPath = (path: string) => {
  const i = path.lastIndexOf("/");
  return i <= 0 ? null : path.slice(0, i);
};

function buildCandidate(part: SpringExport) {
  // Built as the exporter does for a single part: the other part is empty.
  const warnings: string[] = [];
  const colliders: Json[] = [];
  const indexByPathId = new Map<number, number>();
  const add = (c: ColliderEntry, shape: Json) => {
    if (indexByPathId.has(c.pathId)) return;
    const index = colliders.length;
    colliders.push(compact({
      index,
      partKind: part.partKind,
      name: `${part.partKind}:${objectName(c.gameObject, c.scriptName, c.pathId)}`,
      sourcePathId: c.pathId,
      scriptName: c.scriptName,
      enabled: (readBool(c.raw, "m_Enabled") ?? true) && c.linkedRendererEnabled !== false,
      linkedRenderer: c.linkedRenderer ? compact({ pathId: c.linkedRenderer.pathId, name: c.linkedRenderer.name, path: c.linkedRenderer.transformPath }) : null,
      linkedRendererEnabled: c.linkedRendererEnabled,
      nodeName: c.gameObject?.name ?? null,
      nodePath: c.gameObject?.transformPath ?? null,
      poseRoot: firstSegment(c.gameObject?.transformPath),
      shape,
    }));
    indexByPathId.set(c.pathId, index);
  };
  for (const c of part.sphereColliders) add(c, { sphere: { offset: vecArray(c.center), radius: Math.max(0, c.radius ?? DEFAULT_COLLIDER_RADIUS) } });
  for (const c of part.capsuleColliders) {
    const height = Math.max(0, c.height ?? DEFAULT_CAPSULE_HEIGHT);
    add(c, { capsule: { offset: vecArray(c.center), radius: Math.max(0, c.radius ?? DEFAULT_COLLIDER_RADIUS), tail: [0, Math.fround(height), 0] } });
  }
  for (const c of part.panelColliders) {
    add(c, { panel: { width: Math.max(0, readFloat(c.raw, "width") ?? c.radius ?? 0), height: Math.max(0, readFloat(c.raw, "height") ?? c.height ?? 0) } });
    warnings.push(`${part.partKind}: SpringPanelCollider ${objectName(c.gameObject, c.scriptName, c.pathId)} was preserved for PJSK runtime; VRMC_springBone has no direct panel collider shape.`);
  }

  const groups: Json[] = [];
  const bonesById = new Map(part.bones.map((b) => [b.pathId, b]));
  const colliderPathIds = (raw: Json) =>
    ["colliders", "sphereColliders", "capsuleColliders", "panelColliders"].flatMap((k) =>
      (readArray(raw, k) ?? []).flatMap((item) => {
        if (!isObject(item)) return [];
        const id = readLong(item, "m_PathID") ?? 0;
        return id !== 0 ? [id] : [];
      })
    );
  for (const manager of part.managers) {
    const managerPath = manager.gameObject?.transformPath;
    let managerBones: BoneEntry[];
    if (managerPath && managerPath.trim()) {
      managerBones = byKeys(
        part.bones.filter((b) => isSameOrDescendant(b.gameObject?.transformPath, managerPath)),
        (b) => pathDepth(b.gameObject?.transformPath),
        (b) => b.gameObject?.transformPath
      );
      if (!managerBones.length) {
        warnings.push(`${part.partKind}: SpringManager ${manager.pathId} has no SpringBone under ${managerPath}; runtime FindSpringBones(true) would return none.`);
      }
    } else {
      warnings.push(`${part.partKind}: SpringManager ${manager.pathId} has no transform path; falling back to serialized springBones.`);
      managerBones = (readArray(manager.raw, "springBones") ?? []).flatMap((item) => {
        const id = isObject(item) ? readLong(item, "m_PathID") ?? 0 : 0;
        if (id === 0) return [];
        const b = bonesById.get(id);
        if (!b) warnings.push(`${part.partKind}: SpringManager ${manager.pathId} references missing SpringBone PathID ${id}.`);
        return b ? [b] : [];
      });
    }
    for (const chain of buildChains(managerBones)) {
      for (const bone of chain.bones) {
        const ids = colliderPathIds(bone.raw);
        const indexes: number[] = [];
        for (const id of ids) {
          const index = indexByPathId.get(id);
          if (index !== undefined) indexes.push(index);
          else warnings.push(`${part.partKind}: SpringBone ${objectName(bone.gameObject, bone.scriptName, bone.pathId)} references unsupported or missing collider PathID ${id}.`);
        }
        if (indexes.length) {
          groups.push(compact({
            index: groups.length,
            name: `${part.partKind}:${objectName(bone.gameObject, bone.scriptName, bone.pathId)}:colliders`,
            partKind: part.partKind,
            sourceSpringBonePathId: bone.pathId,
            colliders: indexes,
            sourceColliderPathIds: ids,
            sourceKind: "direct",
            defaultRoot: firstSegment(bone.gameObject?.transformPath),
          }));
        }
      }
      if (!chain.bones.length) continue;
      for (const bone of chain.bones) {
        const flag = readInt(bone.raw, "colliderFlag") ?? 0;
        if (flag === 0) continue;
        // Single-part build: the body part used for colliderFlag groups of a head is empty, so heads find nothing.
        const source = part.partKind.toLowerCase() === "head" ? null : part;
        const matched = COLLIDER_FLAG_BINDINGS.filter((b) => (flag & b.mask) !== 0);
        const sourceColliders = source
          ? [...source.capsuleColliders, ...source.sphereColliders]
              .filter((c) => c.gameObject?.activeInHierarchy !== false)
              .filter((c) => matched.some((b) => (c.gameObject?.name ?? "").toLowerCase().startsWith(b.prefix.toLowerCase())))
          : [];
        const withIndex = sourceColliders
          .map((c) => ({ c, index: indexByPathId.get(c.pathId) }))
          .filter((e): e is { c: ColliderEntry; index: number } => e.index !== undefined);
        const byRoot = new Map<string, number[]>();
        for (const e of withIndex) {
          const root = firstSegment(e.c.gameObject?.transformPath) ?? "unknown";
          const list = byRoot.get(root) ?? [];
          if (!list.includes(e.index)) list.push(e.index);
          byRoot.set(root, list);
        }
        const poseRoot = firstSegment(bone.gameObject?.transformPath);
        const defaultRoot = poseRoot === "body" || poseRoot === "sit_body" || poseRoot === "guitar_body"
          ? poseRoot
          : part.partKind.toLowerCase() === "head" || poseRoot === "face" ? "body" : null;
        const indexes = defaultRoot && byRoot.get(defaultRoot)?.length
          ? [...byRoot.get(defaultRoot)!]
          : [...new Set(withIndex.map((e) => e.index))];
        if (!indexes.length) {
          warnings.push(`${part.partKind}: Spring chain ${chain.rootName} has colliderFlag ${flag}, but no body colliders matched runtime CL_* prefixes [${matched.map((b) => b.prefix).join(", ")}].`);
          continue;
        }
        groups.push(compact({
          index: groups.length,
          name: `${part.partKind}:${chain.rootName}:${objectName(bone.gameObject, bone.scriptName, bone.pathId)}:colliderFlag:${flag}:runtime_body`,
          partKind: (source ?? part).partKind,
          sourceSpringBonePathId: bone.pathId,
          colliders: indexes,
          sourceColliderPathIds: sourceColliders.map((c) => c.pathId),
          sourceKind: "colliderFlag",
          colliderFlag: flag,
          matchedPrefixes: matched.map((b) => b.prefix),
          collidersByRoot: byRoot.size ? Object.fromEntries(byRoot) : null,
          defaultRoot,
        }));
      }
    }
  }
  return { colliders, groups, warnings };
}

function buildChains(bones: BoneEntry[]) {
  if (!bones.length) return [] as { rootName: string; bones: BoneEntry[] }[];
  const order = new Map(bones.map((b, i) => [b.pathId, i]));
  const orderChain = (list: BoneEntry[]) =>
    byKeys(list, (b) => pathDepth(b.gameObject?.transformPath), (b) => order.get(b.pathId) ?? Number.MAX_SAFE_INTEGER);
  const nodePaths = new Set(
    bones.flatMap((b) => [b.pivotNode?.transformPath, b.gameObject?.transformPath]).filter((p): p is string => !!p && !!p.trim())
  );
  const rootPaths = byKeys(
    [...nodePaths].filter((p) => {
      const parent = parentPath(p);
      return parent === null || !nodePaths.has(parent);
    }),
    (p) => pathDepth(p),
    (p) => p
  );
  if (!rootPaths.length) return [{ rootName: "unresolved", bones: orderChain(bones) }];
  const assigned = new Set<number>();
  const chains: { rootName: string; bones: BoneEntry[] }[] = [];
  for (const root of rootPaths) {
    const chainBones = bones.filter(
      (b) => !assigned.has(b.pathId) && (isSameOrDescendant(b.gameObject?.transformPath, root) || isSameOrDescendant(b.pivotNode?.transformPath, root))
    );
    if (!chainBones.length) continue;
    for (const b of chainBones) assigned.add(b.pathId);
    chains.push({ rootName: root.split("/").pop()!, bones: orderChain(chainBones) });
  }
  const leftovers = bones.filter((b) => !assigned.has(b.pathId));
  if (leftovers.length) chains.push({ rootName: "unresolved", bones: orderChain(leftovers) });
  return chains;
}

// ---- PartPackageExporter: single-part runtime setup ----

function axisLimit(raw: Json, key: string) {
  const axis = raw[key];
  if (!isObject(axis)) return null;
  const optionalBool = (name: string) => csBool(axis[name]);
  return compact({
    active: optionalBool("active") ?? optionalBool("enabled") ?? optionalBool("Active") ?? optionalBool("Enabled") ?? optionalBool("m_Enabled") ?? true,
    min: ppNullableFloat(axis, "min"),
    max: ppNullableFloat(axis, "max"),
  });
}

function forceProvidersFor(part: SpringExport, manager: SpringExport["managers"][number]) {
  const ids = (raw: Json, key: string) =>
    (readArray(raw, key) ?? []).flatMap((item) => {
      const id = isObject(item) ? readLong(item, "m_PathID") : null;
      return id !== null && id !== 0 ? [id] : [];
    });
  return part.forceProviders
    .filter((p) => {
      const managerPathId = [
        ...ids(p.raw, "springManager"), ...ids(p.raw, "springManagers"), ...ids(p.raw, "SpringManager"),
        ...ids(p.raw, "<SpringManager>k__BackingField"), ...ids(p.raw, "_SpringManager_k__BackingField"),
      ][0] ?? 0;
      return managerPathId === manager.pathId ||
        (managerPathId === 0 && firstSegment(p.gameObject?.transformPath) === firstSegment(manager.gameObject?.transformPath));
    })
    .map((p) => compact({
      sourcePathId: p.pathId,
      scriptName: p.scriptName,
      nodeName: p.gameObject?.name ?? null,
      nodePath: p.gameObject?.transformPath ?? null,
      activeSelf: p.gameObject?.activeSelf ?? null,
      activeInHierarchy: p.gameObject?.activeInHierarchy ?? null,
      springManagerPathId: manager.pathId,
      raw: p.raw,
    }));
}

const COLLIDER_FLAG_PREFIXES = ["CL_Hip", "CL_Chest", "CL_Left_Arm", "CL_Right_Arm", "CL_Left_Elbow", "CL_Right_Elbow"];

export function buildPartSpringBone(partType: string, spring: SpringExport) {
  const partKind = partType === "body" ? "Body" : "Head";
  const candidate = buildCandidate(spring);
  const managers = spring.managers.map((m) => compact({
    partKind,
    pathId: m.pathId,
    nodeName: m.gameObject?.name ?? null,
    nodePath: m.gameObject?.transformPath ?? null,
    poseRoot: firstSegment(m.gameObject?.transformPath),
    activeSelf: m.gameObject?.activeSelf ?? null,
    activeInHierarchy: m.gameObject?.activeInHierarchy ?? null,
    enabled: ppBool(m.raw, "m_Enabled", true),
    automaticUpdates: ppBool(m.raw, "automaticUpdates", true),
    enableLengthLimits: ppBool(m.raw, "enableLengthLimits", true),
    enableAngleLimits: ppBool(m.raw, "enableAngleLimits", true),
    enableCollision: ppBool(m.raw, "enableCollision", true),
    collideWithGround: ppBool(m.raw, "collideWithGround", false),
    groundHeight: ppFloat(m.raw, "groundHeight", 0),
    isSumOfForcesOnBone: ppBool(m.raw, "isSumOfForcesOnBone", true),
    isPaused: ppBool(m.raw, "isPaused", false),
    dynamicRatio: ppFloat(m.raw, "dynamicRatio", 1),
    simulationFrameRate: Math.trunc(ppFloat(m.raw, "simulationFrameRate", 60)),
    slowMotionScale: ppFloat(m.raw, "slowMotionScale", 1),
    bounce: ppFloat(m.raw, "bounce", 0),
    friction: ppFloat(m.raw, "friction", 0),
    animatedBoneNames: [] as string[],
    rawGravity: ppVector(m.raw, "gravity"),
    forceProviders: forceProvidersFor(spring, m),
    bonePathIds: spring.bones
      .filter((b) => {
        const managerRef = b.raw["m_manager"];
        const id = isObject(managerRef) ? Number(String(managerRef["m_PathID"])) : NaN;
        return Number.isFinite(id) && id === m.pathId;
      })
      .map((b) => b.pathId),
  }));
  const bones = spring.bones.map((b) => {
    const gravity = ppVector(b.raw, "gravityDir");
    return compact({
      partKind,
      pathId: b.pathId,
      nodeName: b.gameObject?.name ?? null,
      nodePath: b.gameObject?.transformPath ?? null,
      poseRoot: firstSegment(b.gameObject?.transformPath),
      activeSelf: b.gameObject?.activeSelf ?? null,
      activeInHierarchy: b.gameObject?.activeInHierarchy ?? null,
      enabled: ppBool(b.raw, "m_Enabled", true),
      pivotNodePath: b.pivotNode?.transformPath ?? null,
      pivotNodeName: b.pivotNode?.name ?? null,
      pivotSourcePathId: b.pivotNode?.pathId ?? null,
      hitRadius: b.radius ?? 0,
      stiffness: b.stiffnessForce ?? 0,
      dragForce: b.dragForce ?? 0,
      gravityPower: ppFloat(b.raw, "gravityPower", 0),
      gravityDir: gravity ? [gravity.x, gravity.y, gravity.z] : [0, -1, 0],
      rawStiffnessForce: b.stiffnessForce,
      rawDragForce: b.dragForce,
      rawSpringForce: b.springForce,
      rawWindInfluence: b.windInfluence,
      rawAngularStiffness: ppNullableFloat(b.raw, "angularStiffness"),
      rawSpringConstant: ppNullableFloat(b.raw, "SpringConstant") ?? ppNullableFloat(b.raw, "springConstant"),
      lengthLimitTargets: b.lengthLimitTargets.map((t) => compact({ name: t.name ?? null, path: t.transformPath ?? null, pathId: t.pathId })),
      rawAngleLimits: compact({ y: axisLimit(b.raw, "yAngleLimits"), z: axisLimit(b.raw, "zAngleLimits") }),
      directColliderPathIds: b.colliders.map((c) => c.pathId),
      colliderFlag: Math.trunc(ppFloat(b.raw, "colliderFlag", 0)),
    });
  });
  const colliders = candidate.colliders.filter((c) => String(c.partKind).toLowerCase() === partKind.toLowerCase()).map((c) => compact({
    partKind: c.partKind,
    index: c.index,
    pathId: c.sourcePathId,
    scriptName: c.scriptName,
    nodeName: c.nodeName,
    nodePath: c.nodePath,
    poseRoot: c.poseRoot,
    enabled: c.enabled,
    linkedRenderer: c.linkedRenderer,
    linkedRendererEnabled: c.linkedRendererEnabled,
    shape: c.shape,
  }));
  const deferred = partKind === "Head"
    ? bones.filter((b) => (b.colliderFlag as number) > 0).map((b) => {
        const flag = b.colliderFlag as number;
        const prefixes = COLLIDER_FLAG_PREFIXES.filter((_, i) => (flag & (1 << i)) !== 0);
        return compact({
          sourceKind: "deferred_body_colliderFlag",
          partKind,
          sourceSpringBonePathId: b.pathId,
          colliderFlag: flag,
          matchedPrefixes: prefixes,
          collidersByRoot: prefixes.length ? { body: [] as number[] } : null,
          defaultRoot: "body",
          sourceColliderPathIds: [] as number[],
          colliders: [] as number[],
        });
      })
    : [];
  const colliderBindings = [
    ...candidate.groups.filter((g) => String(g.partKind).toLowerCase() === partKind.toLowerCase()).map((g) => compact({
      sourceKind: (g.sourceKind as string) ?? "direct",
      partKind: g.partKind,
      sourceSpringBonePathId: g.sourceSpringBonePathId,
      colliderFlag: g.colliderFlag ?? null,
      matchedPrefixes: g.matchedPrefixes ?? null,
      collidersByRoot: g.collidersByRoot ?? null,
      defaultRoot: g.defaultRoot ?? null,
      sourceColliderPathIds: g.sourceColliderPathIds,
      colliders: g.colliders,
    })),
    ...deferred,
  ];
  const activeRoots = [...new Set(spring.prefabGraph.transforms.map((t) => firstSegment(t.transformPath as string)).filter((r): r is string => !!r))].sort(ordinal);
  const defaultRoot = activeRoots[0] ?? (partType === "body" ? "body" : "face");
  const constraints = spring.prefabGraph.constraints.map((c) => buildRuntimeConstraint(spring.prefabGraph.partKind, c));
  const constraintWarnings = constraints.length
    ? [...new Set(constraints.filter((c) => c.status !== "resolved").map((c) => `Constraint ${c.type} at ${c.ownerPath ?? c.ownerName ?? String(c.pathId)} is ${c.status}: ${c.reason}`))]
    : [`No Unity constraint components were found in this package. AssetStudio supports [${[...CONSTRAINT_TYPE_NAMES].sort(ordinal).join(", ")}]; missing [].`];
  return {
    partKind,
    prefabGraph: spring.prefabGraph,
    managers,
    bones,
    extraBones: spring.extraBones.map((e) => compact({ ...e, gameObject: refOut(e.gameObject), referenceBone: refOut(e.referenceBone) })),
    colliders,
    colliderBindings,
    managerColliderCaches: managers.map((m) => compact({
      managerPathId: m.pathId,
      partKind: m.partKind,
      sourcePoseRoot: m.poseRoot ?? null,
      runtimeRoot: (m.poseRoot as string | undefined) ?? "unknown",
      managerNodeName: m.nodeName ?? null,
      managerNodePath: m.nodePath ?? null,
      springBonePathIds: m.bonePathIds,
      sphereColliderIndexes: colliders.filter((c) => isObject(c.shape) && "sphere" in (c.shape as Json)).map((c) => c.index),
      capsuleColliderIndexes: colliders.filter((c) => isObject(c.shape) && "capsule" in (c.shape as Json)).map((c) => c.index),
      panelColliderIndexes: colliders.filter((c) => isObject(c.shape) && "panel" in (c.shape as Json)).map((c) => c.index),
      reason: "single-part package cache; viewer composer must re-filter after body collider merge",
    })),
    activeRootProfile: { defaultBodyRoot: defaultRoot, activeRoots: activeRoots.length ? activeRoots : [defaultRoot], inactiveRoots: [] as string[] },
    funit: spring.funit,
    constraintSetup: { version: "0414", sourceKind: "single_part_runtime_package", constraints, warnings: constraintWarnings },
    warnings: [...new Set([...spring.warnings, ...candidate.warnings])],
  };
}

function buildRuntimeConstraint(partKind: string, c: Json) {
  const sources = (c.sources as Json[]).map((s) => compact({
    sourcePathId: s.sourcePathId, sourceName: s.sourceName, sourcePath: s.sourcePath, weight: s.weight,
    translationOffset: s.translationOffset, rotationOffset: s.rotationOffset,
  }));
  const resolvedSource = sources.length > 0 && sources.every((s) => (typeof s.sourcePath === "string" && s.sourcePath.trim()) || (typeof s.sourceName === "string" && s.sourceName.trim()));
  const hasOwner = (typeof c.ownerPath === "string" && c.ownerPath.trim()) || (typeof c.ownerName === "string" && c.ownerName.trim());
  const status = hasOwner && resolvedSource ? "resolved" : "unresolved_source";
  return compact({
    partKind,
    type: c.type, pathId: c.pathId, componentIndex: c.componentIndex, ownerPath: c.ownerPath, ownerName: c.ownerName, enabled: c.enabled, active: c.active,
    weight: c.weight, locked: c.locked, translationAxis: c.translationAxis, rotationAxis: c.rotationAxis,
    translationAtRest: c.translationAtRest, rotationAtRest: c.rotationAtRest, translationOffset: c.translationOffset,
    rotationOffset: c.rotationOffset, aimVector: c.aimVector, upVector: c.upVector, worldUpVector: c.worldUpVector,
    worldUpType: c.worldUpType, worldUpObjectPathId: c.worldUpObjectPathId, worldUpObjectName: c.worldUpObjectName,
    worldUpObjectPath: c.worldUpObjectPath, sources, status,
    reason: status === "resolved"
      ? "Constraint source transforms were exported by the AssetStudio runtime payload."
      : "Constraint component was detected, but owner/source transform path or name is incomplete in the normalized payload.",
  }) as Json & { status: string; type: string; ownerPath?: string; ownerName?: string; pathId: number; reason: string };
}

export function buildCharacterControllers(spring: SpringExport) {
  const ctrl: Json = {};
  if (spring.characterHair) {
    const h = spring.characterHair;
    ctrl.hair = compact({ pathId: h.pathId, scriptName: h.scriptName, gameObject: refOut(h.gameObject), headTransform: refOut(h.headTransform), offset: h.offset, raw: h.raw });
  }
  if (spring.characterEye) {
    const e = spring.characterEye;
    ctrl.eye = compact({ ...e, gameObject: refOut(e.gameObject) });
  }
  return ctrl;
}
