// Generated from the 7.0/7.1 resource files. Each row is file, pathID, type, name, SHA-256.
// Keep the original mesh streams so particles and prefabs use the same decoder and geometry.
import rows from "./gameBuiltins.json";
import meshes from "./gameMeshes.json";
import { ClassId,OriginalBundle } from "./unityBundle";
import type { PPtr,SerializedObject } from "./unityFile";

const resources = new Map<string, OriginalBundle>();

function decodeBytes(data: string) {
  return Uint8Array.from(atob(data), c => c.charCodeAt(0));
}

function meshFields(id: number) {
  const mesh = meshes[String(id) as keyof typeof meshes];
  return {
    ...mesh,
    m_IndexBuffer: decodeBytes(mesh.m_IndexBuffer),
    m_VertexData: { ...mesh.m_VertexData, m_DataSize: decodeBytes(mesh.m_VertexData.m_DataSize) },
    m_StreamData: { ...mesh.m_StreamData, offset: BigInt(mesh.m_StreamData.offset) },
  };
}

export function gameResource(file: string): OriginalBundle | null {
  const key = file.toLowerCase();
  const cached = resources.get(key);
  if (cached) return cached;
  if (key !== "unity default resources" && key !== "unity_builtin_extra") return null;
  const objects = new Map<bigint, SerializedObject>();
  for (const [owner, id, type, name] of rows) {
    if (owner !== key) continue;
    const pathId = BigInt(id);
    const classId = type === "Mesh" ? ClassId.Mesh : ClassId.Shader;
    if (type !== "Mesh" && type !== "Shader") throw new Error(`Unsupported built-in ${type} ${name}`);
    let fields: unknown;
    objects.set(pathId, {
      pathId, classId, typeName: type, scriptTypeIndex: -1, byteStart: 0, byteSize: 0,
      readOnce<T>() { return this.read<T>(); },
      read<T>() {
        fields ??= classId === ClassId.Mesh ? meshFields(Number(id)) : { m_Name: name, m_ParsedForm: { m_Name: name } };
        return fields as T;
      },
    });
  }
  const bundle = new OriginalBundle(key, objects);
  resources.set(key, bundle);
  return bundle;
}

// Character parts normally own their meshes, but their prefab readers also see resource PPtrs.
export function partMesh(bundle: OriginalBundle, pointer: PPtr | null) {
  if (!pointer?.m_PathID) return null;
  const file = bundle.externalCab(pointer.m_FileID);
  const object = file ? gameResource(file)?.object(pointer.m_PathID) : bundle.local(pointer);
  return object?.classId === ClassId.Mesh ? object : null;
}
