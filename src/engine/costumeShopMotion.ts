// The motion side of Sekai.CharacterModelRenderStudio (CostumeShop), on clips read from the original motion bundles:
// - ChangeModelCore 0x63cb988: after the model is (re)built, MotionController.Setup(); the CharacterModel and its
//   MotionController persist across models (UpdateCharacterModel 0x505c830 rebuilds the children only), so a second
//   Setup only adds an empty output (PlayableAnimator.FinalizeSetup reSetup) and the running layers continue;
// - ScreenLayerCostumeShop.OnChangeModel 0x650e924 -> PlayMotion(character, Costume, resetSpringBone: true,
//   forceUpdate: character changed); PlayMotionCore 0x63cbf9c restarts FACIAL (face / face_loop) and MOTION
//   (motion / motion_loop) with fade 0 unless forceUpdate is false and the MOTION bundle is unchanged, and on
//   resetSpringBone runs CharacterModel.CalmDownSpringBone through DOVirtual.DelayedCall(0);
// - PlayMotionCore names the bundle with GetModel3DMotionBundleName (Costume / Result / Preview,
//   src/unity/model3dMotion.ts, run by the part worker on the store's master rows and bundle index) and loads it;
//   a bundle without motion / face (Preview) starts on its loops, as ChangeMotionWithLoop does when the intro clip
//   does not load.

import type * as THREE from "three";
import type { UnityClipData } from "../unity/unityAnimationClip";
import type { OriginalPartProvider } from "../unity/originalPartProvider";
import type { Model3dMotionType } from "../unity/model3dMotion";
import { UnityAnimatorTarget } from "./unityPlayableAnimator";
import { COMMON_MOTION_BUNDLE,PLAYABLE_LAYER,UnityMotionController } from "./unityMotionController";

// The meshes a renderer GameObject node draws, for the Animator's blend-shape bindings (SkinnedMeshRenderer of that
// node): original-bundle parts add the renderer's mesh to the node itself (unityPrefabRuntime, userData
// pjskNativeUnityMesh; the official draw items under it share its morph influences); carrier bindings map a node
// to separately built meshes. Without the first rule the Face renderer resolved no mesh, so no FACIAL / LIPSYNC
// blend shape was ever bound (the face did not animate).
export function rendererMorphMeshes(
  node: THREE.Object3D,
  carrierBindings: readonly { source: THREE.Object3D; target: THREE.Object3D }[] = []
) {
  const meshes: THREE.Mesh[] = [];
  for (const child of node.children) {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && child.userData.pjskNativeUnityMesh && mesh.morphTargetDictionary) meshes.push(mesh);
  }
  for (const binding of carrierBindings) {
    if (binding.source !== node) continue;
    binding.target.traverse((child) => {
      if ((child as THREE.Mesh).isMesh && (child as THREE.Mesh).morphTargetDictionary) meshes.push(child as THREE.Mesh);
    });
  }
  return meshes;
}

export type CostumeShopMotionSnapshot = {
  motionBundle: string | null;
  motionClip: string | null;
  motionTime: number;
  motionLength: number;
  facialClip: string | null;
  facialTime: number;
  lipSyncClip: string | null;
};

// Motion bundles whose clips stay read, besides the common one: the playing one and the last few before it (the
// animator registers what it plays under its own names).
const KEPT_MOTION_BUNDLES = 4;

export class CostumeShopMotion {
  private controller: UnityMotionController | null = null;
  private readonly clips = new Map<string, Map<string, UnityClipData>>();
  private prevCharacter: string | null = null;
  private calmDownPending = false;

  constructor(private readonly provider: OriginalPartProvider) {}

  private resolve = (bundleName: string, motionName: string) => this.clips.get(bundleName)?.get(motionName) ?? null;

  async preload(bundleNames: readonly string[]) {
    const wanted = [COMMON_MOTION_BUNDLE, ...bundleNames].filter((name) => !this.clips.has(name));
    const loaded = wanted.length ? await this.provider.clips(wanted) : {};
    for (const name of wanted) {
      const clips = loaded[name];
      // A missing bundle resolves no clip: LoadMotionClip returns null and ChangeMotion fails.
      this.clips.set(name, new Map((clips ?? []).map((clip) => [clip.name, clip])));
    }
    // The asked bundles become the most recent; past the kept ones the oldest go.
    for (const name of [...bundleNames, COMMON_MOTION_BUNDLE]) {
      const clips = this.clips.get(name);
      if (!clips) continue;
      this.clips.delete(name);
      this.clips.set(name, clips);
    }
    const names = [...this.clips.keys()];
    for (const name of names.slice(0, Math.max(0, names.length - KEPT_MOTION_BUNDLES - 1))) this.clips.delete(name);
  }

  // PlayMotionCore's bundle: GetModel3DMotionBundleName of the MasterGameCharacterUnit, loaded.
  async loadMotion(gameCharacterId: number, unit: string | null, motionType: Model3dMotionType) {
    const bundleName = await this.provider.model3DMotionBundleName(gameCharacterId, unit, motionType);
    await this.preload([bundleName]);
    return bundleName;
  }

  // ChangeModelCore: MotionController.Setup on the rebuilt model. `root` is the Animator's GameObject.
  setupModel(root: THREE.Object3D, renderedMeshes: (node: THREE.Object3D) => THREE.Mesh[]) {
    const target = new UnityAnimatorTarget(root, renderedMeshes);
    this.controller ??= new UnityMotionController(this.resolve);
    this.controller.setup(target);
  }

  // OnChangeModel + PlayMotion / PlayMotionCore. `character` identifies the MasterGameCharacterUnit.
  playMotion(character: string, motionBundle: string) {
    const controller = this.controller;
    if (!controller) return;
    const forceUpdate = this.prevCharacter !== character;
    this.prevCharacter = character;
    if (!forceUpdate && controller.getCurrentMotionBundleName(PLAYABLE_LAYER.MOTION) === motionBundle) return;
    controller.changeMotionWithLoop(PLAYABLE_LAYER.FACIAL, motionBundle, "face", "face_loop", 0, 0);
    controller.changeMotionWithLoop(PLAYABLE_LAYER.MOTION, motionBundle, "motion", "motion_loop", 0, 0);
    this.calmDownPending = true;
  }

  // CalmDownSpringBone requested by the last PlayMotion (DOVirtual.DelayedCall(0): the next tween update).
  takeCalmDown() {
    const pending = this.calmDownPending;
    this.calmDownPending = false;
    return pending;
  }

  get active() {
    return this.controller !== null;
  }

  // MonoBehaviour.Update phase (PlayableAnimator.Update).
  update(deltaTime: number) {
    this.controller?.update(deltaTime);
  }

  // Animator phase.
  evaluate(deltaTime: number) {
    this.controller?.evaluateAnimator(deltaTime);
  }

  // LateUpdate phase (MotionController.LateUpdate).
  lateUpdate() {
    this.controller?.lateUpdate();
  }

  snapshot(): CostumeShopMotionSnapshot {
    const animator = this.controller?.animator;
    if (!animator) {
      return { motionBundle: null, motionClip: null, motionTime: 0, motionLength: 0, facialClip: null, facialTime: 0, lipSyncClip: null };
    }
    const motion = animator.blender(PLAYABLE_LAYER.MOTION);
    const facial = animator.blender(PLAYABLE_LAYER.FACIAL);
    const clip = motion.currentAnimationClip;
    return {
      motionBundle: this.controller!.getCurrentMotionBundleName(PLAYABLE_LAYER.MOTION) || null,
      motionClip: clip?.name ?? null,
      motionTime: motion.currentTime,
      motionLength: clip ? clip.stopTime - clip.startTime : 0,
      facialClip: facial.currentAnimationClip?.name ?? null,
      facialTime: facial.currentTime,
      lipSyncClip: animator.getCurrentAnimationName(PLAYABLE_LAYER.LIPSYNC) || null,
    };
  }
}
