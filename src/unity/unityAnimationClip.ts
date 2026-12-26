// Built (post-import) AnimationClips of original bundles and their evaluation as Unity's runtime does it:
// m_MuscleClip.m_Clip holds a streamed clip (per key: frame time + cubic coefficients, value
// ((a * t + b) * t + c) * t + d with t = time - key time; the first frame sits at -FLT_MAX, the last at +Inf), a dense
// clip (uniform samples, linear between frames) and constants, in that curve order. m_ClipBindingConstant
// .genericBindings name the bound property of each curve group (Transform position / rotation / scale / Euler,
// SkinnedMeshRenderer blend shape weight). Arithmetic is float32 like the player's.

import { ClassId,type OriginalBundle } from "./unityBundle";
import type { PPtr } from "./unityFile";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const f = Math.fround;

// UnityEngine class ids and Transform binding attributes used by built clip bindings.
export const enum UnityBindingType {
  Transform = 4,
  SkinnedMeshRenderer = 137,
}
export const enum UnityTransformAttribute {
  Position = 1,
  Rotation = 2,
  Scale = 3,
  EulerAngles = 4,
}
// GenericBinding.customType for SkinnedMeshRenderer blend shape weights (attribute = CRC32 of the channel name).
export const UNITY_BLEND_SHAPE_CUSTOM_TYPE = 20;

export type UnityClipBinding = {
  path: number; // CRC32 of the transform path relative to the Animator
  attribute: number;
  typeID: number;
  customType: number;
  offset: number; // first curve of this binding
  dimension: number;
  script?: string;
  discrete?: boolean;
  referencePaths?: (string | null | undefined)[];
};

// Transferable form (worker -> main thread).
export type UnityClipData = {
  name: string;
  startTime: number;
  stopTime: number;
  isLooping: boolean; // m_MuscleClip.m_LoopTime (AnimationClip.isLooping)
  bindings: UnityClipBinding[];
  curveCount: number;
  streamed: { curveCount: number; keyStart: Uint32Array; keyTimes: Float32Array; keyCoefficients: Float32Array };
  dense: {
    curveCount: number; frameCount: number; sampleRate: number; beginTime: number;
    samples: Float32Array; discrete?: number[];
  };
  constants: Float32Array;
};

type GenericBinding = {
  path: number;
  attribute: number;
  typeID: number;
  customType: number;
  isPPtrCurve: number;
  isIntCurve: number;
  isSerializeReferenceCurve: number;
  script?: PPtr;
};

type UnityAnimationClipObject = {
  m_Name: string;
  m_Legacy: boolean;
  m_Compressed: boolean;
  m_Events: unknown[];
  m_MuscleClip: {
    m_StartTime: number;
    m_StopTime: number;
    m_LoopTime: boolean;
    m_LoopBlend: boolean;
    m_Mirror: boolean;
    m_CycleOffset: number;
    m_Clip: {
      data: {
        m_StreamedClip: { data: Uint32Array; curveCount: number; discreteCurveCount: number };
        m_DenseClip: { m_FrameCount: number; m_CurveCount: number; m_SampleRate: number; m_BeginTime: number; m_SampleArray: Float32Array };
        m_ConstantClip: { data: Float32Array };
      };
    };
  };
  m_ClipBindingConstant: { genericBindings: GenericBinding[]; pptrCurveMapping: PPtr[] };
};

export function bindingDimension(typeID: number, attribute: number) {
  if (typeID !== UnityBindingType.Transform) return 1;
  return attribute === UnityTransformAttribute.Rotation ? 4
    : attribute === UnityTransformAttribute.Position || attribute === UnityTransformAttribute.Scale || attribute === UnityTransformAttribute.EulerAngles ? 3
      : 1;
}

export function decodeUnityClip(raw: UnityAnimationClipObject, generic?: OriginalBundle): UnityClipData {
  const name = raw.m_Name;
  const muscle = raw.m_MuscleClip;
  check(!raw.m_Legacy && !raw.m_Compressed, `${name}: legacy / compressed clips are not built clips`);
  check(generic || raw.m_Events.length === 0, `${name}: animation events are not supported`);
  check(generic || raw.m_ClipBindingConstant.pptrCurveMapping.length === 0, `${name}: object reference curves are not supported`);
  // Only the playback features these clips use; others change the sampled time or pose.
  check(!muscle.m_LoopBlend && !muscle.m_Mirror && muscle.m_CycleOffset === 0, `${name}: loop pose / mirror / cycle offset are not supported`);
  const data = muscle.m_Clip.data;
  const stream = data.m_StreamedClip;
  const dense = data.m_DenseClip;
  const constants = data.m_ConstantClip.data;
  check(generic || stream.discreteCurveCount === 0, `${name}: discrete streamed curves are not supported`);
  check(dense.m_SampleArray.length === dense.m_FrameCount * dense.m_CurveCount, `${name}: truncated dense clip`);

  const bindings: UnityClipBinding[] = [];
  let offset = 0;
  for (const g of raw.m_ClipBindingConstant.genericBindings) {
    check((generic || (!g.isPPtrCurve && !g.isIntCurve)) && !g.isSerializeReferenceCurve, `${name}: object / integer curves are not supported`);
    const supported =
      (g.typeID === UnityBindingType.Transform && g.customType === 0 && g.attribute >= 1 && g.attribute <= 3) ||
      // localEulerAnglesRaw: customType is the curve group's RotationOrder (0..5).
      (g.typeID === UnityBindingType.Transform && g.attribute === UnityTransformAttribute.EulerAngles && g.customType >= 0 && g.customType <= 5) ||
      (g.typeID === UnityBindingType.SkinnedMeshRenderer && g.customType === UNITY_BLEND_SHAPE_CUSTOM_TYPE);
    check(generic || supported, `${name}: unsupported binding type ${g.typeID} / custom ${g.customType} / attribute ${g.attribute}`);
    const dimension = bindingDimension(g.typeID, g.attribute);
    const script = generic && g.script?.m_PathID ? generic.script({ m_Script: g.script }).name : undefined;
    bindings.push({ path: g.path >>> 0, attribute: g.attribute >>> 0, typeID: g.typeID, customType: g.customType, offset, dimension, script,
      discrete: !!(g.isIntCurve || g.isPPtrCurve),
      referencePaths: g.isPPtrCurve ? raw.m_ClipBindingConstant.pptrCurveMapping.map(ptr => {
        if (!ptr.m_PathID) return null;
        if (!ptr.m_FileID && generic?.object(ptr.m_PathID)?.classId === ClassId.Transform) {
          return generic.transformPath(ptr.m_PathID);
        }
        return undefined;
      }) : undefined });
    offset += dimension;
  }
  const streamedCount = stream.curveCount + stream.discreteCurveCount;
  const curveCount = streamedCount + dense.m_CurveCount + constants.length;
  check(offset === curveCount, `${name}: bindings cover ${offset} curves, the clip has ${curveCount}`);

  // Streamed frames: f32 time, u32 key count, keys { i32 curve, f32 coefficients[4] }.
  const words = stream.data;
  const view = new DataView(words.buffer, words.byteOffset, words.byteLength);
  const keyStart = new Uint32Array(streamedCount + 1), next = new Uint32Array(streamedCount);
  const intCurves = new Set(bindings.filter(binding => binding.discrete).map(binding => binding.offset));
  let p = 0;
  let previous = -Infinity;
  while (p < view.byteLength) {
    const time = view.getFloat32(p, true);
    const count = view.getUint32(p + 4, true);
    p += 8;
    check(time >= previous, `${name}: streamed frames out of order`);
    previous = time;
    for (let i = 0; i < count; i++, p += 20) {
      const curve = view.getInt32(p, true);
      check(curve >= 0 && curve < streamedCount, `${name}: streamed key for curve ${curve}`);
      next[curve]!++;
    }
  }
  check(p === view.byteLength, `${name}: truncated streamed clip`);
  let keys = 0;
  for (let c = 0; c < streamedCount; c++) {
    keyStart[c] = keys;
    check(next[c]! > 0, `${name}: streamed curve ${c} has no keys`);
    keys += next[c]!;
    next[c] = keyStart[c]!;
  }
  keyStart[streamedCount] = keys;
  const keyTimes = new Float32Array(keys);
  const keyCoefficients = new Float32Array(keys * 4);
  for (p = 0; p < view.byteLength;) {
    const time = view.getFloat32(p, true), count = view.getUint32(p + 4, true);
    p += 8;
    for (let i = 0; i < count; i++, p += 20) {
      const curve = view.getInt32(p, true), k = next[curve]!++;
      keyTimes[k] = time;
      for (let j = 0; j < 4; j++) keyCoefficients[k * 4 + j] = view.getFloat32(p + 4 + j * 4, true);
      if (intCurves.has(curve)) {
        keyCoefficients.fill(0, k * 4, k * 4 + 3);
        keyCoefficients[k * 4 + 3] = view.getInt32(p + 16, true);
      }
    }
  }

  // Unity stores integer samples as signed words in the float buffers, just
  // as it does the value word of a streamed discrete key.
  const decodedDense = dense.m_SampleArray.slice();
  const decodedConstants = constants.slice();
  const denseWords = new Int32Array(dense.m_SampleArray.buffer, dense.m_SampleArray.byteOffset, dense.m_SampleArray.length);
  const constantWords = new Int32Array(constants.buffer, constants.byteOffset, constants.length);
  const denseDiscrete: number[] = [];
  for (const curve of intCurves) {
    const index = curve - streamedCount;
    if (index < 0) continue;
    if (index < dense.m_CurveCount) {
      denseDiscrete.push(index);
      for (let sample = index; sample < denseWords.length; sample += dense.m_CurveCount) {
        decodedDense[sample] = denseWords[sample];
      }
    } else {
      const constant = index - dense.m_CurveCount;
      decodedConstants[constant] = constantWords[constant];
    }
  }

  return {
    name,
    startTime: muscle.m_StartTime,
    stopTime: muscle.m_StopTime,
    isLooping: muscle.m_LoopTime,
    bindings,
    curveCount,
    streamed: { curveCount: streamedCount, keyStart, keyTimes, keyCoefficients },
    dense: {
      curveCount: dense.m_CurveCount,
      frameCount: dense.m_FrameCount,
      sampleRate: dense.m_SampleRate,
      beginTime: dense.m_BeginTime,
      samples: decodedDense,
      discrete: denseDiscrete.length ? denseDiscrete : undefined,
    },
    constants: decodedConstants,
  };
}

// AnimationClip.length
export function unityClipLength(clip: UnityClipData) {
  return f(clip.stopTime - clip.startTime);
}

// Samples every curve of the clip at clip time `time` (seconds, already wrapped / clamped by the caller) into `out`
// (curve order). The streamed key in effect is the last one whose frame time is <= time, or the first one.
// Playback samples in src/engine/wasm/animation.c.
export function sampleUnityClip(clip: UnityClipData, time: number, out: Float32Array) {
  const t = f(time);
  const { streamed, dense, constants } = clip;
  const { keyStart, keyTimes, keyCoefficients } = streamed;
  for (let c = 0; c < streamed.curveCount; c++) {
    let lo = keyStart[c]!, hi = keyStart[c + 1]! - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (keyTimes[mid]! <= t) lo = mid;
      else hi = mid - 1;
    }
    const k = lo * 4;
    const dt = f(t - keyTimes[lo]!);
    out[c] = f(f(f(f(f(f(keyCoefficients[k]! * dt) + keyCoefficients[k + 1]!) * dt) + keyCoefficients[k + 2]!) * dt) + keyCoefficients[k + 3]!);
  }
  const base = streamed.curveCount;
  if (dense.curveCount > 0) {
    const index = f(f(t - dense.beginTime) * dense.sampleRate);
    const floor = Math.floor(index);
    const u = f(index - floor);
    const last = dense.frameCount - 1;
    const lhs = Math.min(Math.max(floor, 0), last) * dense.curveCount;
    const rhs = Math.min(Math.max(floor + 1, 0), last) * dense.curveCount;
    for (let i = 0; i < dense.curveCount; i++) {
      const a = dense.samples[lhs + i]!;
      out[base + i] = f(a + f(f(dense.samples[rhs + i]! - a) * u));
    }
    for (const i of dense.discrete ?? []) out[base + i] = dense.samples[lhs + i]!;
  }
  out.set(constants, base + dense.curveCount);
  return out;
}

