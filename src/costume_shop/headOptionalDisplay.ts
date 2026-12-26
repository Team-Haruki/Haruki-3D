import * as THREE from "three";

// Which parts the CostumeShop kernel puts in the space: the whole character, or only the separately mounted head
// accessory (head_optional), taken off the character and placed on its own.
export type HarukiPartDisplay = "all" | "head_optional";

export const HARUKI_PART_DISPLAYS: readonly HarukiPartDisplay[] = ["all", "head_optional"];

export function assertHarukiPartDisplay(display: unknown): asserts display is HarukiPartDisplay {
  if (!HARUKI_PART_DISPLAYS.includes(display as HarukiPartDisplay)) {
    throw new Error(`part display must be one of ${HARUKI_PART_DISPLAYS.map((d) => `"${d}"`).join(", ")}.`);
  }
}

// The original part builder (src/unity/partBuilder.ts) marks every head_optional mesh with partKind "Accessory";
// accessory meshes that belong to the head/face prefab itself are "Head".
export function isHeadOptionalMesh(object: THREE.Object3D) {
  return Boolean(object.userData?.pjskNativeUnityMesh) && object.userData?.pjskPartKind === "Accessory";
}

export function collectHeadOptionalMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh && isHeadOptionalMesh(node)) meshes.push(node as THREE.Mesh);
  });
  return meshes;
}

// The head_optional prefab root ("optional", mounted under the head attach node by the composer): the subtree that
// holds the accessory's meshes, bones and spring bones. Null when a mesh or bone of the accessory lies outside it.
export function findHeadOptionalRoot(meshes: readonly THREE.Mesh[]): THREE.Object3D | null {
  let root: THREE.Object3D | null = null;
  for (let node: THREE.Object3D | null = meshes[0] ?? null; node; node = node.parent) {
    if (node.userData?.pjskTransformPath === "optional") {
      root = node;
      break;
    }
  }
  if (!root) return null;
  const inside = (object: THREE.Object3D) => {
    for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node === root) return true;
    return false;
  };
  for (const mesh of meshes) {
    if (!inside(mesh)) return null;
    for (const bone of (mesh as THREE.SkinnedMesh).skeleton?.bones ?? []) if (!inside(bone)) return null;
  }
  return root;
}

// World-space bounding sphere of the meshes as posed now (blend shapes and skinning applied).
export function measureMeshBoundingSphere(meshes: readonly THREE.Mesh[]): THREE.Sphere | null {
  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const position = mesh.geometry.getAttribute("position");
    if (!position) continue;
    for (let i = 0; i < position.count; i++) {
      box.expandByPoint(mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld));
    }
  }
  if (box.isEmpty()) return null;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  sphere.radius = Math.max(sphere.radius, 0.005);
  return sphere;
}

// Margin around the bounding sphere, for the accessory's spring bones.
const FRAME_MARGIN = 1.2;

// A level camera on the CameraRoot yaw (the same axis and sign as the CostumeShop framings: the accessory keeps the
// orientation it had on the character, which faces +Z), far enough that the sphere fits the narrower field of view.
export function headOptionalCameraPose(
  center: THREE.Vector3,
  radius: number,
  viewYawDegrees: number,
  verticalFovDegrees: number,
  aspect: number,
  position = new THREE.Vector3()
) {
  const halfVertical = THREE.MathUtils.degToRad(verticalFovDegrees) / 2;
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * (aspect > 0 ? aspect : 1));
  const distance = (radius * FRAME_MARGIN) / Math.sin(Math.min(halfVertical, halfHorizontal));
  position.set(0, 0, distance)
    .applyAxisAngle(THREE.Object3D.DEFAULT_UP, THREE.MathUtils.degToRad(Number.isFinite(viewYawDegrees) ? viewYawDegrees : 0))
    .add(center);
  return { target: center, position, distance };
}

// The accessory taken off the character: its prefab root moved under a stage group of its own (keeping the world
// orientation it had on the character) with the bounding-sphere center at the stage origin. reattach() puts it back
// under the head attach node with its original local transform.
export class HeadOptionalStage {
  readonly group = new THREE.Group();
  private detached: {
    root: THREE.Object3D;
    parent: THREE.Object3D;
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
    scale: THREE.Vector3;
  } | null = null;
  radius = 0;

  constructor() {
    this.group.name = "HeadOptionalStage";
  }

  get root() {
    return this.detached?.root ?? null;
  }

  // Takes the accessory off `character`; false when there is none to take (nothing is then on the stage).
  detach(character: THREE.Object3D): boolean {
    this.reattach();
    character.updateMatrixWorld(true);
    const meshes = collectHeadOptionalMeshes(character);
    const root = findHeadOptionalRoot(meshes);
    if (!root?.parent) return false;
    this.detached = {
      root,
      parent: root.parent,
      position: root.position.clone(),
      quaternion: root.quaternion.clone(),
      scale: root.scale.clone(),
    };
    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    this.group.scale.set(1, 1, 1);
    this.group.updateMatrixWorld(true);
    this.group.attach(root);
    this.group.updateMatrixWorld(true);
    const sphere = measureMeshBoundingSphere(meshes);
    if (sphere) {
      this.group.position.copy(sphere.center).negate();
      this.group.updateMatrixWorld(true);
    }
    this.radius = sphere?.radius ?? 0.1;
    return true;
  }

  reattach() {
    const detached = this.detached;
    if (!detached) return;
    this.detached = null;
    detached.parent.add(detached.root);
    detached.root.position.copy(detached.position);
    detached.root.quaternion.copy(detached.quaternion);
    detached.root.scale.copy(detached.scale);
    detached.root.updateMatrixWorld(true);
    this.group.position.set(0, 0, 0);
    this.radius = 0;
  }
}
