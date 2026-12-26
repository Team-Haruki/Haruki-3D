import * as THREE from "three";
import { TRS,isStored,kernel,slot,trs } from "./gl/nodeStore.js";
import { doubles,hold,ints } from "./kernelMemory";
import { convertUnityQuaternionToThree } from "./unityCoordinateConversion";

type JsonRecord = Record<string, unknown>;

type SpringObjectRef = {
  Name?: string | null;
  name?: string | null;
  TransformPath?: string | null;
  transformPath?: string | null;
};

type SpringExtraBoneEntry = {
  GameObject?: SpringObjectRef | null;
  gameObject?: SpringObjectRef | null;
  ReferenceBone?: SpringObjectRef | null;
  referenceBone?: SpringObjectRef | null;
  RotationOrder?: number | null;
  rotationOrder?: number | null;
  Coefficient?: number | null;
  coefficient?: number | null;
  DefaultEulerAngles?: { X?: number; Y?: number; Z?: number } | null;
  defaultEulerAngles?: { x?: number; y?: number; z?: number } | null;
  AxisX?: number | null;
  axisX?: number | null;
  AxisY?: number | null;
  axisY?: number | null;
  AxisZ?: number | null;
  axisZ?: number | null;
};

type RuntimeExtraBone = {
  node: THREE.Object3D;
  referenceNode: THREE.Object3D;
  coefficient: number;
  defaultQuaternion: THREE.Quaternion;
  axisX: boolean;
  axisY: boolean;
  axisZ: boolean;
  order: THREE.EulerOrder;
};

type NodeResolution = {
  nodeByPath: Map<string, THREE.Object3D>;
  nodeByName: Map<string, THREE.Object3D[]>;
};

const DEG2RAD = Math.PI / 180;
const ROTATION_ORDERS: THREE.EulerOrder[] = [
  "XYZ",
  "XZY",
  "YXZ",
  "YZX",
  "ZXY",
  "ZYX",
];

// The struct of src/engine/wasm/constraints.c.
const EXTRA = 64;

// ExtraBone.LateUpdate 0xab622a8 (extra_bones in constraints.c): the reference bone's Unity Quaternion.eulerAngles
// (positive degrees) in Quaternion.Euler's convention: z applied first, then x, then y, i.e. Three's "YXZ" (R = Ry * Rx * Rz).
// Done before the component's own output rotation order. Checked against Unity's own ExtraBone on Left_ArmRoll
// (Tests/PlayMode/CostumeShopMotionReference chain run): "ZXY" here gave up to 23 deg of extra roll.
// The chosen axes, turned the other way for a negative coefficient, and the default rotation blended to them by its size.
export class SekaiExtraBoneRuntime {
  private readonly from: number;

  private constructor(private readonly entries: RuntimeExtraBone[]) {
    this.from = hold(this, EXTRA * entries.length).at;
    entries.forEach(({ node, referenceNode, coefficient, defaultQuaternion, axisX, axisY, axisZ, order }, index) => {
      if (!isStored(node) || !isStored(referenceNode)) throw new Error(`${node.name}: an extra bone outside the node memory`);
      const at = this.from + EXTRA * index;
      ints.set([trs.byteOffset + slot(referenceNode) * TRS * 8, slot(node), ROTATION_ORDERS.indexOf(order),
        Number(axisX) | Number(axisY) << 1 | Number(axisZ) << 2], at >> 2);
      doubles[(at + 16) >> 3] = coefficient > 0 ? -1 : coefficient < 0 ? 1 : 0;
      doubles[(at + 24) >> 3] = THREE.MathUtils.clamp(Math.abs(coefficient), 0, 1);
      defaultQuaternion.toArray(doubles as unknown as number[], (at + 32) >> 3);
    });
  }

  static fromPjskRuntimeExtension(
    extension: unknown,
    root: THREE.Object3D
  ): SekaiExtraBoneRuntime | null {
    const entries = readExtraBoneEntries(extension);
    if (!entries.length) {
      return null;
    }

    root.updateMatrixWorld(true);
    const resolution = buildNodeResolution(root);
    const runtimeEntries: RuntimeExtraBone[] = [];

    for (const entry of entries) {
      const gameObject = entry.GameObject ?? entry.gameObject ?? null;
      const referenceBone = entry.ReferenceBone ?? entry.referenceBone ?? null;
      const node = resolveNode(
        resolution,
        readString(gameObject?.TransformPath ?? gameObject?.transformPath),
        readString(gameObject?.Name ?? gameObject?.name)
      );
      const referenceNode = resolveNode(
        resolution,
        readString(referenceBone?.TransformPath ?? referenceBone?.transformPath),
        readString(referenceBone?.Name ?? referenceBone?.name)
      );
      if (!node || !referenceNode) {
        continue;
      }

      const order = ROTATION_ORDERS[readNumber(entry.RotationOrder ?? entry.rotationOrder, 4)]
        ?? "ZXY";
      runtimeEntries.push({
        node,
        referenceNode,
        coefficient: readNumber(entry.Coefficient ?? entry.coefficient, 1),
        defaultQuaternion: readDefaultQuaternion(entry),
        axisX: readBoolean(entry.AxisX ?? entry.axisX, true),
        axisY: readBoolean(entry.AxisY ?? entry.axisY, true),
        axisZ: readBoolean(entry.AxisZ ?? entry.axisZ, true),
        order,
      });
    }

    runtimeEntries.sort((a, b) => getObjectDepth(a.referenceNode) - getObjectDepth(b.referenceNode));
    return runtimeEntries.length ? new SekaiExtraBoneRuntime(runtimeEntries) : null;
  }

  update(): void {
    kernel.extra_bones(this.from, this.from + EXTRA * this.entries.length);
  }

  getControlledTrackNodeNames(): Set<string> {
    return new Set(this.entries.map((entry) => entry.node.name).filter(Boolean));
  }
}

function readExtraBoneEntries(extension: unknown): SpringExtraBoneEntry[] {
  const payload = asRecord(extension);
  const springBone = asRecord(payload?.pjskSpringBone);
  const raw = asRecord(springBone?.raw);
  const entries: SpringExtraBoneEntry[] = [];
  for (const part of [raw?.body, raw?.head]) {
    const partRecord = asRecord(part);
    const extraBones = partRecord?.extraBones;
    if (Array.isArray(extraBones)) {
      entries.push(...extraBones.filter(isRecord) as SpringExtraBoneEntry[]);
    }
  }
  return entries;
}

function readDefaultQuaternion(entry: SpringExtraBoneEntry): THREE.Quaternion {
  const raw = asRecord(entry.DefaultEulerAngles ?? entry.defaultEulerAngles) ?? {};
  const x = readNumber(raw.X ?? raw.x, 0);
  const y = readNumber(raw.Y ?? raw.y, 0);
  const z = readNumber(raw.Z ?? raw.z, 0);
  // Initialize 0xab6226c: Quaternion.Euler(defaultEulerAngles) (z, then x, then y: Three "YXZ").
  const unityQuaternion = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(x * DEG2RAD, y * DEG2RAD, z * DEG2RAD, "YXZ")
  );
  return convertUnityQuaternionToThree(unityQuaternion);
}

function buildNodeResolution(root: THREE.Object3D): NodeResolution {
  const nodeByPath = new Map<string, THREE.Object3D>();
  const nodeByName = new Map<string, THREE.Object3D[]>();

  root.traverse((node) => {
    if (node !== root) {
      const byName = nodeByName.get(node.name) ?? [];
      byName.push(node);
      nodeByName.set(node.name, byName);
    }
    for (const path of buildNodePaths(root, node)) {
      nodeByPath.set(path, node);
    }
  });

  return { nodeByPath, nodeByName };
}

function buildNodePaths(root: THREE.Object3D, node: THREE.Object3D): string[] {
  const path = getObjectPath(node, root);
  if (!path) {
    return [];
  }
  const paths = [path];
  if (path.startsWith("body/")) {
    paths.push(`sit_body/${path.slice("body/".length)}`);
  }
  return paths;
}

function getObjectPath(node: THREE.Object3D, stopAt?: THREE.Object3D): string {
  const names: string[] = [];
  let current: THREE.Object3D | null = node;
  while (current && current !== stopAt) {
    if (current.name && !current.name.startsWith("Loaded:")) {
      names.unshift(current.name);
    }
    current = current.parent;
  }
  return names.join("/");
}

function resolveNode(
  resolution: NodeResolution,
  sourcePath?: string | null,
  sourceName?: string | null
): THREE.Object3D | null {
  for (const candidate of enumeratePathCandidates(sourcePath)) {
    const node = resolution.nodeByPath.get(candidate);
    if (node) {
      return node;
    }
  }

  if (sourceName) {
    return resolution.nodeByName.get(sourceName)?.[0] ?? null;
  }
  return null;
}

function enumeratePathCandidates(sourcePath?: string | null): string[] {
  if (!sourcePath) {
    return [];
  }
  const paths = [sourcePath];
  if (sourcePath.startsWith("sit_body/")) {
    paths.push(`body/${sourcePath.slice("sit_body/".length)}`);
  }
  return paths;
}

function getObjectDepth(node: THREE.Object3D): number {
  let depth = 0;
  let current = node.parent;
  while (current) {
    depth += 1;
    current = current.parent;
  }
  return depth;
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" ? value as JsonRecord : null;
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(asRecord(value));
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  return fallback;
}
