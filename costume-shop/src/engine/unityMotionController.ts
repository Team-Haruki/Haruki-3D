// Sekai.Core.Model.MotionController (7.0.0 TypeDefIndex 15599) as CostumeShop runs it: Setup() with the default
// SetupDescription (breath + lip sync clips; no blink, no eye move), ChangeMotion / SetLoopMotion / OnFinishMotion,
// and LateUpdate 0x5490f60, whose lip sync step plays lipsync_n_01 every frame while no voice analyzer is set.
// Blink (UpdateAutoBlink / UpdateBlink) and eye move (UpdateMoveEye) are set up only by Setup(desc) with
// isSetupBlinkAnimation / isSetupEyeMove, which CostumeShop does not use; their LateUpdate steps return at once.
// Clips come from already loaded bundles (LoadMotionClip 0x5490368 loads synchronously from the cached bundle).

import type { UnityClipData } from "../unity/unityAnimationClip";
import {
InputPlayableUseType,
PlayableAnimator,
PlayableAnimatorLoopType,
type UnityAnimatorTarget,
} from "./unityPlayableAnimator";

export const enum PLAYABLE_LAYER {
  BREATH = 0,
  MOTION = 1,
  MOTION_OVERRIDE = 2,
  FACIAL = 3,
  LIPSYNC = 4,
  BLINK = 5,
}
const LAYER_COUNT = 6;
const RECYCLE_SLOT = 24;

export const enum ChangeMotionResult {
  Success = 0,
  Failure = 1,
  BlinkEndWait = 2,
}

const enum LIPSYNC {
  A = 0,
  U = 1,
  E = 2,
  O = 3,
  N = 4,
}

// AssetBundleNames.GetModel3DCommonMotionBundleName("default")
export const COMMON_MOTION_BUNDLE = "model3d/motion/common/default";

export type MotionClipResolver = (bundleName: string, motionName: string) => UnityClipData | null;

export class UnityMotionController {
  private playableAnimator: PlayableAnimator | null = null;
  private readonly loopAnimationNameDict = new Map<PLAYABLE_LAYER, string | null>([
    [PLAYABLE_LAYER.MOTION, null],
    [PLAYABLE_LAYER.FACIAL, null],
  ]);
  private readonly currentMotionAssetBundleNameDict = new Map<PLAYABLE_LAYER, string>();
  private readonly lipsyncMotionDict = new Map<LIPSYNC, UnityClipData>();
  private analyzer: (() => number) | null = null;
  // Time.deltaTime of the frame being run (blender updates inside LateUpdate use it).
  private deltaTime = 0;

  constructor(private readonly loadClip: MotionClipResolver) {}

  get animator() {
    return this.playableAnimator;
  }

  private load(bundleName: string, motionName: string) {
    return this.loadClip(bundleName, motionName);
  }

  // Setup 0x548f3bc / 0x548f3dc with the default description.
  setup(target: UnityAnimatorTarget) {
    if (!this.playableAnimator) {
      const animator = new PlayableAnimator();
      this.playableAnimator = animator;
      animator.initialize(LAYER_COUNT, InputPlayableUseType.Recycle, RECYCLE_SLOT);
      animator.finalizeSetup(target, false);
      animator.registerAnimationFinishCallBack(PLAYABLE_LAYER.MOTION, (n, l) => this.onFinishMotion(PLAYABLE_LAYER.MOTION, n, l));
      animator.registerAnimationFinishCallBack(PLAYABLE_LAYER.FACIAL, (n, l) => this.onFinishMotion(PLAYABLE_LAYER.FACIAL, n, l));
      this.setupBreath();
      this.setupLipSync();
    } else {
      this.playableAnimator.finalizeSetup(target, true);
    }
  }

  // 0x548f72c
  private setupBreath() {
    const clip = this.load(COMMON_MOTION_BUNDLE, "breath_loop");
    if (!clip) throw new Error(`${COMMON_MOTION_BUNDLE}/breath_loop is missing`);
    const animator = this.playableAnimator!;
    animator.registerAnimationClip(PLAYABLE_LAYER.BREATH, clip, clip.name, true);
    animator.changeAnimation(PLAYABLE_LAYER.BREATH, clip.name, 0, PlayableAnimatorLoopType.FollowAnimationClip, 0, true)!
      .update(this.deltaTime);
  }

  // 0x548f884
  private setupLipSync() {
    const names: [LIPSYNC, string][] = [
      [LIPSYNC.A, "lipsync_a_01"],
      [LIPSYNC.U, "lipsync_u_01"],
      [LIPSYNC.E, "lipsync_e_01"],
      [LIPSYNC.O, "lipsync_o_01"],
      [LIPSYNC.N, "lipsync_n_01"],
    ];
    for (const [key, name] of names) {
      const clip = this.load(COMMON_MOTION_BUNDLE, name);
      if (!clip) throw new Error(`${COMMON_MOTION_BUNDLE}/${name} is missing`);
      this.lipsyncMotionDict.set(key, clip);
    }
    for (const [key] of names) {
      const clip = this.lipsyncMotionDict.get(key)!;
      this.playableAnimator!.registerAnimationClip(PLAYABLE_LAYER.LIPSYNC, clip, clip.name, true);
    }
  }

  // 0x54905a4
  changeMotionWithLoop(layer: PLAYABLE_LAYER, bundleName: string, motionName: string, loopMotionName: string,
    fadeTime = 0, startTime = 0) {
    this.setLoopMotion(layer, bundleName, loopMotionName, fadeTime);
    if (this.changeMotion(layer, bundleName, motionName, fadeTime, startTime) === ChangeMotionResult.Failure) {
      this.changeMotion(layer, bundleName, loopMotionName, fadeTime, startTime);
    }
  }

  // 0x549063c
  setLoopMotion(layer: PLAYABLE_LAYER, bundleName: string, motionName: string, _fadeTime = 0) {
    const name = `${bundleName}/${motionName}`;
    const animator = this.playableAnimator!;
    if (!animator.existsAnimation(name)) {
      const clip = this.load(bundleName, motionName);
      if (!clip) {
        this.loopAnimationNameDict.set(layer, null);
        return false;
      }
      animator.registerAnimationClip(layer, clip, name, false);
    }
    this.loopAnimationNameDict.set(layer, name);
    return true;
  }

  // 0x5490790 (no blink is ever playing in CostumeShop: BlinkEndWait cannot occur)
  changeMotion(layer: PLAYABLE_LAYER, bundleName: string, motionName: string, fadeTime = 0, startTime = 0) {
    const name = `${bundleName}/${motionName}`;
    const animator = this.playableAnimator!;
    if (!animator.existsAnimation(name)) {
      const clip = this.load(bundleName, motionName);
      if (!clip) return ChangeMotionResult.Failure;
      animator.registerAnimationClip(layer, clip, name, false);
    }
    animator.changeAnimation(layer, name, fadeTime, PlayableAnimatorLoopType.FollowAnimationClip, startTime, true)!
      .update(this.deltaTime);
    this.currentMotionAssetBundleNameDict.set(layer, bundleName);
    return ChangeMotionResult.Success;
  }

  // 0x5490ab8
  getCurrentMotionBundleName(layer: PLAYABLE_LAYER) {
    return this.currentMotionAssetBundleNameDict.get(layer) ?? "";
  }

  // 0x5490bbc (BLINK branch unreachable: SetupBlink never registers its callback here)
  private onFinishMotion(layer: PLAYABLE_LAYER, _motionName: string, _loopCount: number) {
    const animator = this.playableAnimator!;
    if (animator.getCurrentAnimationClip(layer)!.isLooping) return;
    const name = this.loopAnimationNameDict.get(layer);
    if (!name) return;
    if (animator.existsAnimation(name)) {
      animator.changeAnimation(layer, name, 2, PlayableAnimatorLoopType.FollowAnimationClip, 0, true)!.update(this.deltaTime);
    }
  }

  // Frame phases: MonoBehaviour.Update (PlayableAnimator 0x5dc0e5c), the Animator, then LateUpdate.
  update(deltaTime: number) {
    this.deltaTime = deltaTime;
    this.playableAnimator?.update(deltaTime);
  }

  evaluateAnimator(deltaTime: number) {
    this.playableAnimator?.graph.update(deltaTime);
  }

  lateUpdate() {
    this.updateLipSync();
  }

  // 0x5490f88: without an analyzer every comparison is false and lipsync_n_01 is (re)started each frame.
  private updateLipSync() {
    const rms = this.analyzer ? this.analyzer() : null;
    const key = rms !== null && rms > 0.3 ? LIPSYNC.A
      : rms !== null && rms > 0.24 ? LIPSYNC.O
        : rms !== null && rms > 0.17 ? LIPSYNC.U
          : rms !== null && rms > 0.1 ? LIPSYNC.E
            : LIPSYNC.N;
    this.playableAnimator!.changeAnimation(PLAYABLE_LAYER.LIPSYNC, this.lipsyncMotionDict.get(key)!.name, 0.1,
      PlayableAnimatorLoopType.FollowAnimationClip, 0, true)!.update(this.deltaTime);
  }
}
