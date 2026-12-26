import * as THREE from "three";
import {
addSpringVector,divideSpringVector,multiplySpringQuaternions,normalizeSpringVector,rotateSpringVector,
scaleSpringVector,springVectorDot,springVectorLength,subtractSpringVector,transformSpringVector,
} from "./utjSpringMath";

const f = Math.fround;

export enum UtjColliderStatus {
  NoCollision = 0,
  HeadIsEmbedded = 1,
  TailCollision = 2,
}

export type UtjSpringBoneState = {
  currTipPos: THREE.Vector3;
  prevTipPos: THREE.Vector3;
  hitNormal: THREE.Vector3;
  cachedPosition: THREE.Vector3;
  cachedMovement: THREE.Vector3;
};

export type UtjSpringBoneUpdateInput = {
  headPosition: THREE.Vector3;
  parentRotation: THREE.Quaternion;
  initialLocalRotation: THREE.Quaternion;
  boneAxis: THREE.Vector3;
  lengthFallbackDirection?: THREE.Vector3;
  springLength: number;
  stiffnessForce: number;
  dragForce: number;
  springForce: THREE.Vector3;
  externalForce: THREE.Vector3;
  deltaTime: number;
};

export type UtjSpringBoneCollisionInput = {
  headPosition: THREE.Vector3;
  springLength: number;
  tailRadius: number;
  colliders: readonly UtjCollider[];
  bounce: number;
  friction: number;
  onColliderCheck?: (collider: UtjCollider, trace: UtjColliderCheckTrace) => void;
  onCollision?: (collider: UtjCollider, result: UtjCollisionResult) => void;
};

export type UtjGroundCollisionInput = {
  headPosition: THREE.Vector3;
  springLength: number;
  tailRadius: number;
  groundHeight: number;
  lengthFallbackDirection: THREE.Vector3;
  bounce: number;
  friction: number;
};

export type UtjSphereCollisionOptions = {
  headEmbeddedFallback?: false | THREE.Vector3;
  noIntersectionStatus?: UtjColliderStatus.NoCollision | UtjColliderStatus.TailCollision;
};

export type UtjSphereCollider = {
  kind: "sphere";
  enabled?: boolean;
  debugName?: string;
  debugPath?: string;
  debugSourcePathId?: number;
  radius: number;
  localOffset: THREE.Vector3;
  localToWorldMatrix: THREE.Matrix4;
  worldToLocalMatrix: THREE.Matrix4;
  worldToLocalRadiusScale: number;
  localToWorldNormalMatrix: THREE.Matrix4;
  lossyScaleX: number;
};

export type UtjCapsuleCollider = {
  kind: "capsule";
  enabled?: boolean;
  debugName?: string;
  debugPath?: string;
  debugSourcePathId?: number;
  start: THREE.Vector3;
  end: THREE.Vector3;
  radius: number;
};

export type UtjLocalCapsuleCollider = {
  kind: "capsuleLocal";
  enabled?: boolean;
  debugName?: string;
  debugPath?: string;
  debugSourcePathId?: number;
  localStart: THREE.Vector3;
  localEnd: THREE.Vector3;
  radius: number;
  localToWorldMatrix: THREE.Matrix4;
  worldToLocalMatrix: THREE.Matrix4;
  worldToLocalRadiusScale: number;
  localToWorldNormalMatrix: THREE.Matrix4;
  lossyScaleX: number;
};

export type UtjPanelCollider = {
  kind: "panel";
  enabled?: boolean;
  debugName?: string;
  debugPath?: string;
  debugSourcePathId?: number;
  width: number;
  height: number;
  localToWorldMatrix: THREE.Matrix4;
  worldToLocalMatrix: THREE.Matrix4;
  worldToLocalRadiusScale: number;
  worldToLocalLengthScale: number;
  localToWorldNormalMatrix: THREE.Matrix4;
};

export type UtjCollider =
  | UtjSphereCollider
  | UtjCapsuleCollider
  | UtjLocalCapsuleCollider
  | UtjPanelCollider;

export type UtjCollisionResult = {
  status: UtjColliderStatus;
  tailPosition: THREE.Vector3;
  hitNormal: THREE.Vector3;
};

export type UtjColliderTraceDetails = {
  kind: UtjCollider["kind"];
  localHeadPosition?: THREE.Vector3;
  localTailPositionBefore?: THREE.Vector3;
  localTailPositionAfter?: THREE.Vector3;
  localTailRadius?: number;
  localSphereOrigin?: THREE.Vector3;
  localSphereRadius?: number;
  localCapsuleStart?: THREE.Vector3;
  localCapsuleEnd?: THREE.Vector3;
  capsuleRadius?: number;
  panelWidth?: number;
  panelHeight?: number;
};

export type UtjColliderCheckTrace = {
  status: UtjColliderStatus;
  beforeTailPosition: THREE.Vector3;
  afterTailPosition: THREE.Vector3;
  hitNormal: THREE.Vector3;
  details: UtjColliderTraceDetails;
};

export type UtjAngleLimit = {
  active: boolean;
  min: number;
  max: number;
};

export type UtjConstrainVectorInput = {
  basisSide: THREE.Vector3;
  basisUp: THREE.Vector3;
  basisForward: THREE.Vector3;
  springStrength: number;
  deltaTime: number;
  limit: UtjAngleLimit;
  vector: THREE.Vector3;
};

export type UtjLengthLimitTarget = {
  position: THREE.Vector3;
  initialLength: number;
};

export type UtjApplyLengthLimitsInput = {
  currTipPos: THREE.Vector3;
  springConstant: number;
  deltaTime: number;
  targets: readonly UtjLengthLimitTarget[];
};

const EPSILON = 0.00001;
const SPRING_LENGTH_EPSILON = 0.001;
const FALLBACK_AXIS = new THREE.Vector3(1, 0, 0);

// State setup
export function createUtjSpringBoneState(
  headPosition: THREE.Vector3,
  tipPosition: THREE.Vector3
): UtjSpringBoneState {
  return {
    currTipPos: tipPosition.clone(),
    prevTipPos: tipPosition.clone(),
    hitNormal: new THREE.Vector3(0, 0, 0),
    cachedPosition: headPosition.clone(),
    cachedMovement: new THREE.Vector3(0, 0, 0),
  };
}

// UpdateSpring / integration
export function computeAnimatedTipPosition(
  input: Pick<
    UtjSpringBoneUpdateInput,
    "headPosition" | "parentRotation" | "initialLocalRotation" | "boneAxis" | "springLength"
  >
): THREE.Vector3 {
  const rotation = multiplySpringQuaternions(input.parentRotation, input.initialLocalRotation);
  const axis = rotateSpringVector(input.boneAxis.clone(), rotation);
  return addSpringVector(input.headPosition.clone(), scaleSpringVector(axis, f(input.springLength)));
}

// UTJ.SpringBone.UpdateSpring
export function updateUtjSpring(state: UtjSpringBoneState, input: UtjSpringBoneUpdateInput): void {
  const { currTipPos, prevTipPos } = state;
  const previousTip = currTipPos.clone();
  const animatedTip = computeAnimatedTipPosition(input);
  const stiffness = scaleSpringVector(subtractSpringVector(animatedTip, currTipPos), f(input.stiffnessForce));
  const force = addSpringVector(addSpringVector(stiffness, input.externalForce), input.springForce);
  const dt = f(input.deltaTime);
  const acceleration = scaleSpringVector(force, f(f(dt * dt) * 0.5));
  const velocity = scaleSpringVector(subtractSpringVector(currTipPos.clone(), prevTipPos), f(1 - f(input.dragForce)));

  addSpringVector(currTipPos, addSpringVector(acceleration, velocity));
  prevTipPos.copy(previousTip);
  const head = input.headPosition;
  const direction = subtractSpringVector(currTipPos, head);
  const length = springVectorLength(direction);
  if (length <= f(SPRING_LENGTH_EPSILON)) direction.copy(input.lengthFallbackDirection ?? input.boneAxis);
  else scaleSpringVector(direction, f(1 / length));
  addSpringVector(scaleSpringVector(currTipPos, f(input.springLength)), head);
}

export function cacheUtjSpringBonePosition(
  state: UtjSpringBoneState,
  headPosition: THREE.Vector3
): void {
  const head = springRoundVector(headPosition.clone());
  springRoundVector(state.cachedMovement.copy(head).sub(state.cachedPosition));
  state.cachedPosition.copy(head);
}

// Length limits
export function fixBoneLength(
  result: THREE.Vector3,
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  minLength: number,
  maxLength: number,
  fallbackDirection = FALLBACK_AXIS
): void {
  const direction = subtractSpringVector(tailPosition.clone(), headPosition);
  const distance = springVectorLength(direction);
  if (distance <= f(SPRING_LENGTH_EPSILON)) {
    direction.copy(fallbackDirection);
    result.copy(addSpringVector(scaleSpringVector(direction, minLength), headPosition));
    return;
  }

  const clampedLength = THREE.MathUtils.clamp(distance, minLength, maxLength);
  result.copy(addSpringVector(scaleSpringVector(direction, f(clampedLength / distance)), headPosition));
}

export function applyUtjLengthLimits(input: UtjApplyLengthLimitsInput): void {
  if (input.targets.length === 0) return;

  const dt = f(input.deltaTime);
  const stiffness = f(f(f(input.springConstant) * dt) * dt);
  const movement = new THREE.Vector3();
  for (const target of input.targets) {
    const targetToTip = subtractSpringVector(input.currTipPos.clone(), target.position);
    const distance = springVectorLength(targetToTip);
    const over = f(distance - target.initialLength);
    scaleSpringVector(targetToTip, f(1 / distance));
    subtractSpringVector(movement, scaleSpringVector(targetToTip, f(stiffness * over)));
  }
  addSpringVector(input.currTipPos, movement);
}

// Collision dispatch and velocity response
// UTJ.SpringBone.CheckForCollision RVA 0x0a59e454
export function checkUtjCollisions(
  state: UtjSpringBoneState,
  input: UtjSpringBoneCollisionInput
): UtjColliderStatus {
  let finalStatus = UtjColliderStatus.NoCollision;
  let finalHitNormal: THREE.Vector3 | null = null;
  const preCollisionTip = state.currTipPos.clone();

  for (const collider of sortedCollidersForUtj(input.colliders)) {
    if (collider.enabled === false) {
      continue;
    }

    const result = checkColliderCollisionAndReact(
      collider,
      input.headPosition,
      state.currTipPos,
      input.tailRadius,
      input.springLength
    );
    input.onColliderCheck?.(collider, {
      status: result.status,
      beforeTailPosition: state.currTipPos.clone(),
      afterTailPosition: result.tailPosition.clone(),
      hitNormal: result.hitNormal.clone(),
      details: buildColliderTraceDetails(
        collider,
        input.headPosition,
        state.currTipPos,
        result.tailPosition,
        input.tailRadius
      ),
    });

    if (result.status === UtjColliderStatus.NoCollision) {
      continue;
    }

    state.currTipPos.copy(result.tailPosition);
    state.hitNormal.copy(result.hitNormal);
    finalHitNormal = result.hitNormal;
    finalStatus = result.status;
    input.onCollision?.(collider, result);
  }

  if (finalHitNormal) {
    // Native CheckForCollision (6.7.0 RVA 0xA614734) reflects the saved
    // pre-push velocity. Its later excess-speed comparison uses pushed curr.
    applyUtjCollisionVelocityResponse(
      state,
      finalHitNormal,
      input.bounce,
      input.friction,
      preCollisionTip
    );
  }

  return finalStatus;
}

function buildColliderTraceDetails(
  collider: UtjCollider,
  headPosition: THREE.Vector3,
  beforeTailPosition: THREE.Vector3,
  afterTailPosition: THREE.Vector3,
  tailRadius: number
): UtjColliderTraceDetails {
  if (collider.kind === "sphere") {
    return {
      kind: collider.kind,
      localHeadPosition: headPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailPositionBefore: beforeTailPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailPositionAfter: afterTailPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailRadius: tailRadius,
      localSphereOrigin: collider.localOffset.clone(),
      localSphereRadius: Math.abs(collider.lossyScaleX) * collider.radius,
    };
  }

  if (collider.kind === "capsuleLocal") {
    return {
      kind: collider.kind,
      localHeadPosition: headPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailPositionBefore: beforeTailPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailPositionAfter: afterTailPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailRadius: tailRadius,
      localCapsuleStart: collider.localStart.clone(),
      localCapsuleEnd: collider.localEnd.clone(),
      capsuleRadius: collider.radius,
    };
  }

  if (collider.kind === "panel") {
    return {
      kind: collider.kind,
      localHeadPosition: headPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailPositionBefore: beforeTailPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailPositionAfter: afterTailPosition.clone().applyMatrix4(collider.worldToLocalMatrix),
      localTailRadius: tailRadius,
      panelWidth: collider.width,
      panelHeight: collider.height,
    };
  }

  return {
    kind: collider.kind,
    localHeadPosition: headPosition.clone(),
    localTailPositionBefore: beforeTailPosition.clone(),
    localTailPositionAfter: afterTailPosition.clone(),
    localTailRadius: tailRadius,
    localCapsuleStart: collider.start.clone(),
    localCapsuleEnd: collider.end.clone(),
    capsuleRadius: collider.radius,
  };
}

// Ground and panel colliders
export function checkUtjGroundCollision(
  state: UtjSpringBoneState,
  input: UtjGroundCollisionInput
): boolean {
  const localHead = input.headPosition.clone();
  localHead.y = f(localHead.y - f(input.groundHeight));
  const localTail = state.currTipPos.clone();
  localTail.y = f(localTail.y - f(input.groundHeight));
  const currentLength = springVectorLength(subtractSpringVector(state.currTipPos.clone(), input.headPosition));
  const status = checkCollisionWithAlignedPlaneAndReact(
    localHead,
    currentLength,
    localTail,
    input.tailRadius,
    1
  );
  if (status === UtjColliderStatus.NoCollision) {
    return false;
  }

  localTail.y = f(localTail.y + f(input.groundHeight));
  fixBoneLength(
    state.currTipPos,
    input.headPosition,
    localTail,
    f(input.springLength * 0.5),
    input.springLength,
    input.lengthFallbackDirection
  );
  state.prevTipPos.copy(state.currTipPos);
  state.hitNormal.set(0, 1, 0);
  return true;
}

function checkColliderCollisionAndReact(
  collider: UtjCollider,
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  tailRadius: number,
  springLength: number
): UtjCollisionResult {
  if (collider.kind === "sphere") {
    return checkLocalSphereCollisionAndReact(
      headPosition,
      tailPosition,
      tailRadius,
      collider
    );
  }

  if (collider.kind === "capsule") {
    return checkCapsuleCollisionAndReact(
      headPosition,
      tailPosition,
      tailRadius,
      collider.start,
      collider.end,
      collider.radius
    );
  }

  if (collider.kind === "panel") {
    return checkPanelCollisionAndReact(
      headPosition,
      tailPosition,
      tailRadius,
      springLength,
      collider
    );
  }

  return checkLocalCapsuleCollisionAndReact(
    headPosition,
    tailPosition,
    tailRadius,
    collider
  );
}

export function checkPanelCollisionAndReact(
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  tailRadius: number,
  springLength: number,
  collider: UtjPanelCollider
): UtjCollisionResult {
  const localTail = transformSpringVector(tailPosition.clone(), collider.worldToLocalMatrix, true);
  // SpringPanelCollider.CheckForCollisionAndReact 0xa94d6f8: InverseTransformDirection(tailRadius / length, 0, 0)
  // .magnitude, which ignores scale: both stay as passed.
  const localTailRadius = tailRadius;
  if (localTail.z >= localTailRadius) {
    return noCollision(tailPosition);
  }

  const halfWidth = f(collider.width * 0.5);
  const halfHeight = f(collider.height * 0.5);
  if (Math.abs(localTail.x) >= f(halfWidth + localTailRadius)) {
    return noCollision(tailPosition);
  }
  if (Math.abs(localTail.y) >= f(halfHeight + localTailRadius)) {
    return noCollision(tailPosition);
  }

  const localHead = transformSpringVector(headPosition.clone(), collider.worldToLocalMatrix, true);
  const localLength = springLength;
  let status = UtjColliderStatus.NoCollision;
  const localResult = localTail.clone();

  if (localTail.z > 0 || localHead.z > 0) {
    if (Math.abs(localTail.y) <= halfHeight && Math.abs(localTail.x) <= halfWidth) {
      status = checkCollisionWithAlignedPlaneAndReact(
        localHead,
        localLength,
        localResult,
        localTailRadius,
        2
      );
      if (status === UtjColliderStatus.NoCollision) {
        return noCollision(tailPosition);
      }
    } else if (Math.abs(localTail.y) > halfHeight) {
      const edgeY = localTail.y >= 0 ? halfHeight : -halfHeight;
      const normal = normalizeSpringVector(new THREE.Vector3(0, f(localTail.y - edgeY), localTail.z));
      addSpringVector(localResult.set(localTail.x, edgeY, 0), scaleSpringVector(normal, localTailRadius));
      status = UtjColliderStatus.TailCollision;
    } else {
      const edgeX = localTail.x >= 0 ? halfWidth : -halfWidth;
      const normal = normalizeSpringVector(new THREE.Vector3(f(localTail.x - edgeX), 0, localTail.z));
      addSpringVector(localResult.set(edgeX, localTail.y, 0), scaleSpringVector(normal, localTailRadius));
      status = UtjColliderStatus.TailCollision;
    }
  } else if (Math.abs(localHead.y) <= halfHeight) {
    if (Math.abs(localHead.x) <= halfWidth) {
      status = UtjColliderStatus.HeadIsEmbedded;
      localResult.set(localHead.x, localHead.y, localTailRadius);
    } else {
      status = UtjColliderStatus.TailCollision;
      localResult.set(localTail.x < 0 ? -halfWidth : halfWidth, localTail.y, localTail.z);
    }
  } else {
    status = UtjColliderStatus.TailCollision;
    localResult.set(localTail.x, localTail.y >= 0 ? halfHeight : -halfHeight, localTail.z);
  }

  return {
    status,
    tailPosition: transformSpringVector(localResult, collider.localToWorldMatrix, true),
    hitNormal: normalizeSpringVector(transformSpringVector(new THREE.Vector3(0, 0, 1), collider.localToWorldNormalMatrix)),
  };
}

export function checkCollisionWithAlignedPlaneAndReact(
  localHeadPosition: THREE.Vector3,
  localLength: number,
  localTailPosition: THREE.Vector3,
  localTailRadius: number,
  upAxis: 0 | 1 | 2
): UtjColliderStatus {
  const up = getAxis(localTailPosition, upAxis);
  if (up >= localTailRadius) {
    return UtjColliderStatus.NoCollision;
  }

  const headUp = getAxis(localHeadPosition, upAxis);
  const top = f(headUp + localLength);
  if (top <= localTailRadius) {
    localTailPosition.copy(localHeadPosition);
    setAxis(localTailPosition, upAxis, top);
    return UtjColliderStatus.HeadIsEmbedded;
  }

  const sideA = (upAxis + 1) % 3 as 0 | 1 | 2;
  const sideB = (upAxis + 2) % 3 as 0 | 1 | 2;
  const a = f(getAxis(localTailPosition, sideA) - getAxis(localHeadPosition, sideA));
  const b = f(getAxis(localTailPosition, sideB) - getAxis(localHeadPosition, sideB));
  const sideLength = f(Math.sqrt(f(f(a * a) + f(b * b))));
  if (sideLength > 0.001) {
    const height = f(headUp - localTailRadius);
    const sideScale = f(f(Math.sqrt(f(f(localLength * localLength) - f(height * height)))) / sideLength);
    setAxis(localTailPosition, sideA, f(getAxis(localHeadPosition, sideA) + f(a * sideScale)));
    setAxis(localTailPosition, sideB, f(getAxis(localHeadPosition, sideB) + f(b * sideScale)));
    setAxis(localTailPosition, upAxis, localTailRadius);
  } else {
    localTailPosition.copy(localHeadPosition);
  }
  return UtjColliderStatus.TailCollision;
}

// Sphere colliders
export function checkSphereCollisionAndReact(
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  tailRadius: number,
  sphereCenter: THREE.Vector3,
  sphereRadius: number,
  headEmbeddedRadius = sphereRadius,
  options: UtjSphereCollisionOptions = {}
): UtjCollisionResult {
  const radiusB = f(tailRadius + sphereRadius);
  const centerToTail = subtractSpringVector(tailPosition.clone(), sphereCenter);
  if (springVectorDot(centerToTail, centerToTail) >= f(radiusB * radiusB)) {
    return noCollision(tailPosition);
  }

  const centerToHead = subtractSpringVector(headPosition.clone(), sphereCenter);
  const headDistanceSq = springVectorDot(centerToHead, centerToHead);
  if (headDistanceSq <= f(headEmbeddedRadius * headEmbeddedRadius)) {
    const normal = options.headEmbeddedFallback === false
      ? divideSpringVector(centerToTail.clone(), springVectorLength(centerToTail))
      : options.headEmbeddedFallback instanceof THREE.Vector3
      ? normalizeSpringVector(centerToTail.clone())
      : normalizeOrFallback(
        centerToTail,
        headPosition.clone().sub(sphereCenter).lengthSq() <= EPSILON * EPSILON
          ? new THREE.Vector3(0, 1, 0)
          : headPosition.clone().sub(sphereCenter)
      );
    return {
      status: UtjColliderStatus.HeadIsEmbedded,
      tailPosition: addSpringVector(sphereCenter.clone(), scaleSpringVector(normal.clone(), radiusB)),
      hitNormal: normal,
    };
  }

  const radiusA = springVectorLength(subtractSpringVector(tailPosition.clone(), headPosition));
  const intersection = computeSphereIntersectionCircle(
    headPosition,
    radiusA,
    sphereCenter,
    radiusB
  );
  if (!intersection) {
    if (options.noIntersectionStatus === UtjColliderStatus.TailCollision) {
      return {
        status: UtjColliderStatus.TailCollision,
        tailPosition: tailPosition.clone(),
        hitNormal: normalizeSpringVector(centerToTail.clone()),
      };
    }
    return noCollision(tailPosition);
  }

  const newTailPosition = computeNewTailPosition(intersection, tailPosition);
  return {
    status: UtjColliderStatus.TailCollision,
    tailPosition: newTailPosition,
    hitNormal: normalizeSpringVector(subtractSpringVector(newTailPosition.clone(), sphereCenter)),
  };
}

export function checkLocalSphereCollisionAndReact(
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  tailRadius: number,
  collider: UtjSphereCollider
): UtjCollisionResult {
  const localHead = transformSpringVector(headPosition.clone(), collider.worldToLocalMatrix, true);
  const localTail = transformSpringVector(tailPosition.clone(), collider.worldToLocalMatrix, true);
  // The normal transform of world radius along X uses the local-to-world transpose.
  const e = collider.localToWorldMatrix.elements;
  const radiusVector = new THREE.Vector3(f(e[0] * tailRadius), f(e[4] * tailRadius), f(e[8] * tailRadius));
  const localTailRadius = springVectorLength(scaleSpringVector(divideNormal(radiusVector), tailRadius));
  const localSphereRadius = f(collider.lossyScaleX * collider.radius);
  const localResult = checkSphereCollisionAndReact(
    localHead,
    localTail,
    localTailRadius,
    collider.localOffset,
    localSphereRadius,
    localSphereRadius,
    {
      headEmbeddedFallback: false,
      noIntersectionStatus: UtjColliderStatus.TailCollision,
    }
  );

  if (localResult.status === UtjColliderStatus.NoCollision) {
    return noCollision(tailPosition);
  }

  return {
    status: localResult.status,
    tailPosition: transformSpringVector(localResult.tailPosition.clone(), collider.localToWorldMatrix, true),
    hitNormal: divideNormal(transformSpringVector(
      divideNormal(subtractSpringVector(localResult.tailPosition, collider.localOffset)), collider.localToWorldNormalMatrix)),
  };
}

// Capsule colliders
export function checkCapsuleCollisionAndReact(
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  tailRadius: number,
  capsuleStart: THREE.Vector3,
  capsuleEnd: THREE.Vector3,
  capsuleRadius: number
): UtjCollisionResult {
  const segment = capsuleEnd.clone().sub(capsuleStart);
  const segmentLengthSq = segment.lengthSq();
  if (segmentLengthSq <= EPSILON * EPSILON) {
    return checkSphereCollisionAndReact(
      headPosition,
      tailPosition,
      tailRadius,
      capsuleStart,
      capsuleRadius
    );
  }

  const t = THREE.MathUtils.clamp(
    tailPosition.clone().sub(capsuleStart).dot(segment) / segmentLengthSq,
    0,
    1
  );
  const closest = capsuleStart.clone().addScaledVector(segment, t);
  const radiusB = tailRadius + capsuleRadius;
  const closestToTail = tailPosition.clone().sub(closest);
  if (closestToTail.lengthSq() >= radiusB * radiusB) {
    return noCollision(tailPosition);
  }

  if (t <= EPSILON) {
    return checkSphereCollisionAndReact(
      headPosition,
      tailPosition,
      tailRadius,
      capsuleStart,
      capsuleRadius
    );
  }
  if (t >= 1.0 - EPSILON) {
    return checkSphereCollisionAndReact(
      headPosition,
      tailPosition,
      tailRadius,
      capsuleEnd,
      capsuleRadius
    );
  }

  const normal = normalizeOrFallback(closestToTail, headPosition.clone().sub(closest));
  const headAxisT = THREE.MathUtils.clamp(
    headPosition.clone().sub(capsuleStart).dot(segment) / segmentLengthSq,
    0,
    1
  );
  const closestToHead = capsuleStart.clone().addScaledVector(segment, headAxisT);
  const headInside = headPosition.distanceToSquared(closestToHead) <= capsuleRadius * capsuleRadius;

  return {
    status: headInside ? UtjColliderStatus.HeadIsEmbedded : UtjColliderStatus.TailCollision,
    tailPosition: closest.addScaledVector(normal, radiusB),
    hitNormal: normal,
  };
}

export function checkLocalCapsuleCollisionAndReact(
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  tailRadius: number,
  collider: UtjLocalCapsuleCollider
): UtjCollisionResult {
  const localHead = transformSpringVector(headPosition.clone(), collider.worldToLocalMatrix, true);
  const localTail = transformSpringVector(tailPosition.clone(), collider.worldToLocalMatrix, true);
  // SpringCapsuleCollider.CheckForCollisionAndReact 0xa94cbf8 / CheckForCylinderCollisionAndReact 0xa94d454: the
  // world tail (mover) radius is added to the raw capsule radius in local space, and the head-embedded test uses
  // cachedLossyScale.x * radius. Game behaviour, kept.
  const localResult = checkLocalYAxisCapsuleCollisionAndReact(
    localHead,
    localTail,
    tailRadius,
    collider.localStart,
    collider.localEnd,
    collider.radius,
    collider.lossyScaleX
  );

  if (localResult.status === UtjColliderStatus.NoCollision) {
    return noCollision(tailPosition);
  }

  const worldTailPosition = transformSpringVector(localResult.tailPosition, collider.localToWorldMatrix, true);
  const worldHitNormal = divideNormal(transformSpringVector(localResult.hitNormal, collider.localToWorldNormalMatrix));
  return {
    status: localResult.status,
    tailPosition: worldTailPosition,
    hitNormal: worldHitNormal,
  };
}

export function checkLocalYAxisCapsuleCollisionAndReact(
  localHeadPosition: THREE.Vector3,
  localTailPosition: THREE.Vector3,
  localTailRadius: number,
  localStart: THREE.Vector3,
  localEnd: THREE.Vector3,
  capsuleRadius: number,
  lossyScaleX = 1.0
): UtjCollisionResult {
  if (capsuleRadius <= 0.0001) {
    return noCollision(localTailPosition);
  }

  const lowerCap = localStart.y <= localEnd.y ? localStart : localEnd;
  const upperCap = localStart.y <= localEnd.y ? localEnd : localStart;
  const minY = lowerCap.y;
  const maxY = upperCap.y;

  if (localTailPosition.y <= minY || localTailPosition.y >= maxY) {
    const capCenter = localTailPosition.y < maxY ? lowerCap : upperCap;
    return checkSphereCollisionAndReact(
      localHeadPosition,
      localTailPosition,
      localTailRadius,
      capCenter,
      capsuleRadius,
      Math.abs(lossyScaleX) * capsuleRadius,
      {
        headEmbeddedFallback: new THREE.Vector3(0, 0, 0),
        noIntersectionStatus: UtjColliderStatus.TailCollision,
      }
    );
  }

  return checkLocalCylinderCollisionAndReact(
    localHeadPosition,
    localTailPosition,
    localTailRadius,
    capsuleRadius,
    lossyScaleX
  );
}

export function checkLocalCylinderCollisionAndReact(
  localHeadPosition: THREE.Vector3,
  localTailPosition: THREE.Vector3,
  localTailRadius: number,
  capsuleRadius: number,
  lossyScaleX = 1.0
): UtjCollisionResult {
  const radiusB = f(capsuleRadius + localTailRadius);
  const xzLengthSq = f(f(localTailPosition.x * localTailPosition.x) + f(localTailPosition.z * localTailPosition.z));
  if (xzLengthSq > f(radiusB * radiusB)) {
    return noCollision(localTailPosition);
  }

  const xzLength = f(Math.sqrt(xzLengthSq));
  const normalX = xzLength > f(EPSILON) ? f(localTailPosition.x / xzLength) : 0;
  const normalZ = xzLength > f(EPSILON) ? f(localTailPosition.z / xzLength) : 0;
  const tailPosition = new THREE.Vector3(
    f(radiusB * normalX),
    localTailPosition.y,
    f(radiusB * normalZ)
  );
  const hitNormal = new THREE.Vector3(normalX, 0, normalZ);
  const headXzLengthSq = f(f(localHeadPosition.x * localHeadPosition.x) + f(localHeadPosition.z * localHeadPosition.z));
  const headStatus = headXzLengthSq <= f(lossyScaleX * f(capsuleRadius * f(lossyScaleX * capsuleRadius)))
    ? UtjColliderStatus.HeadIsEmbedded
    : UtjColliderStatus.TailCollision;
  return {
    status: headStatus,
    tailPosition,
    hitNormal,
  };
}

// Shared sphere/capsule solver helpers
export type UtjSphereIntersectionCircle = {
  origin: THREE.Vector3;
  upVector: THREE.Vector3;
  radius: number;
};

export function computeSphereIntersectionCircle(
  originA: THREE.Vector3,
  radiusA: number,
  originB: THREE.Vector3,
  radiusB: number
): UtjSphereIntersectionCircle | null {
  const between = subtractSpringVector(originB.clone(), originA);
  const distanceSq = springVectorDot(between, between);
  const distance = f(Math.sqrt(distanceSq));
  if (!(distance > 0)) return null;

  const upVector = scaleSpringVector(between, f(1 / distance));
  const radiusASq = f(radiusA * radiusA);
  const numerator = f(radiusASq + f(distanceSq - f(radiusB * radiusB)));
  const halfOverDistance = f(0.5 / distance);
  const radicand = f(f(radiusASq * f(distanceSq * 4)) - f(numerator * numerator));
  return {
    origin: addSpringVector(originA.clone(), scaleSpringVector(upVector.clone(), f(numerator * halfOverDistance))),
    upVector,
    radius: f(halfOverDistance * f(Math.sqrt(radicand))),
  };
}

export function computeNewTailPosition(
  intersection: UtjSphereIntersectionCircle,
  tailPosition: THREE.Vector3
): THREE.Vector3 {
  const projection = springVectorDot(subtractSpringVector(tailPosition.clone(), intersection.origin), intersection.upVector);
  const projected = addSpringVector(intersection.origin.clone(), scaleSpringVector(intersection.upVector.clone(), projection));
  const radial = subtractSpringVector(tailPosition.clone(), projected);
  return addSpringVector(intersection.origin.clone(),
    scaleSpringVector(divideSpringVector(radial, springVectorLength(radial)), intersection.radius));
}


export function applyUtjCollisionVelocityResponse(
  state: UtjSpringBoneState,
  hitNormal: THREE.Vector3,
  bounce: number,
  friction: number,
  preCollisionTip = state.currTipPos
): void {
  const velocity = subtractSpringVector(preCollisionTip.clone(), state.prevTipPos);
  const reflected = addSpringVector(velocity, scaleSpringVector(hitNormal.clone(), f(springVectorDot(velocity, hitNormal) * -2)));
  const normalVelocity = scaleSpringVector(hitNormal.clone(), springVectorDot(hitNormal, reflected));
  const tangentVelocity = subtractSpringVector(reflected, normalVelocity);
  const bounceVelocity = addSpringVector(scaleSpringVector(normalVelocity, f(bounce)),
    scaleSpringVector(tangentVelocity, f(1 - f(friction))));
  const speedSquared = springVectorDot(bounceVelocity, bounceVelocity);
  if (speedSquared <= f(0.0001)) {
    state.prevTipPos.copy(state.currTipPos);
    return;
  }

  const oldSpeed = springVectorLength(subtractSpringVector(state.currTipPos.clone(), state.prevTipPos));
  subtractSpringVector(state.prevTipPos.copy(state.currTipPos), bounceVelocity);
  const speed = f(Math.sqrt(speedSquared));
  const extra = Math.max(f(speed - oldSpeed), 0);
  if (speed > f(0.00001)) {
    addSpringVector(state.currTipPos, scaleSpringVector(divideSpringVector(bounceVelocity, speed), extra));
  }
}

// Angle limits
// UTJ.SpringBone.ApplyAngleLimits RVA 0x0a59e91c
export function constrainUtjAngleLimit(input: UtjConstrainVectorInput): boolean {
  if (!input.limit.active) {
    return false;
  }

  const { vector, basisUp, basisSide, basisForward, limit } = input;
  const upComponent = scaleSpringVector(basisUp.clone(), springVectorDot(basisUp, vector));
  const projected = subtractSpringVector(vector.clone(), upComponent);
  const length = springVectorLength(projected);
  const sideDot = springVectorDot(basisSide, scaleSpringVector(projected, f(1 / length)));
  const angle = f(f(Math.asin(THREE.MathUtils.clamp(sideDot, -1, 1))) * f(180 / Math.PI));
  const dt = f(input.deltaTime);
  const relaxedAngle = f(angle - f(f(f(angle * f(input.springStrength)) * dt) * dt));
  const clampedAngle = THREE.MathUtils.clamp(relaxedAngle, limit.min, limit.max);
  const bound = clampedAngle < 0 ? limit.min : limit.max;
  const rawRatio = f(clampedAngle / bound);
  const ratio = Math.abs(bound) > f(0.0001) && rawRatio >= 0 ? Math.min(rawRatio, 1) : 0;
  const finalAngle = f(bound * ratio);
  const radians = f(finalAngle * f(Math.PI / 180));
  const limited = addSpringVector(scaleSpringVector(basisSide.clone(), f(Math.sin(radians))),
    scaleSpringVector(basisForward.clone(), f(Math.cos(radians))));
  vector.copy(addSpringVector(upComponent, scaleSpringVector(limited, length)));
  return finalAngle !== relaxedAngle;
}

// ComputeRotation
// UTJ.SpringBone.ComputeRotation overloads RVA 0x0a59eb24 / 0x0a59ed20
export function computeUtjLocalRotation(
  headPosition: THREE.Vector3,
  tailPosition: THREE.Vector3,
  parentRotation: THREE.Quaternion,
  initialLocalRotation: THREE.Quaternion,
  boneAxis: THREE.Vector3
): THREE.Quaternion {
  const baseRotation = multiplySpringQuaternions(parentRotation, initialLocalRotation);
  const localDirection = rotateSpringVector(subtractSpringVector(tailPosition.clone(), headPosition), baseRotation.invert());
  divideSpringVector(localDirection, springVectorLength(localDirection));
  return multiplySpringQuaternions(initialLocalRotation, springFromToRotation(boneAxis, localDirection));
}

// Shared math helpers
function springRoundVector(v: THREE.Vector3): THREE.Vector3 {
  return v.set(f(v.x), f(v.y), f(v.z));
}

function springFromToRotation(from: THREE.Vector3, to: THREE.Vector3): THREE.Quaternion {
  const f = Math.fround;
  const a = springNormalizeFloat32(from.clone());
  const b = springNormalizeFloat32(to.clone());
  const dot = springVectorDot(a, b);
  if (a.lengthSq() === 0 || b.lengthSq() === 0 || dot > 1 - 0.000001) {
    return new THREE.Quaternion();
  }

  // Native FromToRotation constructs a float32 rotation matrix, then converts
  // and normalizes it. A direct shortest-arc quaternion has different rounding.
  const matrix = new Array<number>(9);
  if (dot < -1 + 0.000001) {
    let u = new THREE.Vector3(0, a.z, -a.y);
    if (springVectorDot(u, u) < 0.000001) u.set(-a.z, 0, a.x);
    const inverseLength = f(1 / f(Math.sqrt(springVectorDot(u, u))));
    springRoundVector(u.multiplyScalar(inverseLength));
    const w = springCrossFloat32(u, a);
    const av = a.toArray(), uv = u.toArray(), wv = w.toArray();
    for (let column = 0; column < 3; column++) {
      for (let row = 0; row < 3; row++) {
        matrix[column * 3 + row] = f(f(f(wv[row] * wv[column]) - f(av[row] * av[column]))
          - f(uv[row] * uv[column]));
      }
    }
  } else {
    const v = springCrossFloat32(a, b);
    const h = f(f(1 - dot) / springVectorDot(v, v));
    const hx = f(v.x * h), hy = f(v.y * h), hz = f(v.z * h);
    const xy = f(v.y * hx), xz = f(v.z * hx), yz = f(hy * v.z);
    matrix[0] = f(dot + f(v.x * hx));
    matrix[1] = f(v.z + xy);
    matrix[2] = f(xz - v.y);
    matrix[3] = f(xy - v.z);
    matrix[4] = f(dot + f(hy * v.y));
    matrix[5] = f(v.x + yz);
    matrix[6] = f(v.y + xz);
    matrix[7] = f(yz - v.x);
    matrix[8] = f(dot + f(v.z * hz));
  }

  const q = [0, 0, 0, 0];
  const trace = f(f(matrix[0] + matrix[4]) + matrix[8]);
  if (trace > 0) {
    const root = f(Math.sqrt(f(trace + 1))), inverse = f(0.5 / root);
    q[3] = f(root * 0.5);
    q[0] = f(f(matrix[5] - matrix[7]) * inverse);
    q[1] = f(f(matrix[6] - matrix[2]) * inverse);
    q[2] = f(f(matrix[1] - matrix[3]) * inverse);
  } else {
    let i = matrix[4] > matrix[0] ? 1 : 0;
    if (matrix[8] > matrix[i * 4]) i = 2;
    const j = (i + 1) % 3, k = (j + 1) % 3;
    const root = f(Math.sqrt(f(f(f(matrix[i * 4] - matrix[j * 4]) - matrix[k * 4]) + 1)));
    const inverse = f(0.5 / root);
    q[i] = f(root * 0.5);
    q[3] = f(f(matrix[j * 3 + k] - matrix[k * 3 + j]) * inverse);
    q[j] = f(f(matrix[i * 3 + j] + matrix[j * 3 + i]) * inverse);
    q[k] = f(f(matrix[i * 3 + k] + matrix[k * 3 + i]) * inverse);
  }
  const length = f(Math.sqrt(f(f(f(f(q[0] * q[0]) + f(q[1] * q[1])) + f(q[2] * q[2])) + f(q[3] * q[3]))));
  return new THREE.Quaternion(f(q[0] / length), f(q[1] / length), f(q[2] / length), f(q[3] / length));
}

function springCrossFloat32(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3 {
  const f = Math.fround;
  return new THREE.Vector3(f(f(a.y * b.z) - f(a.z * b.y)),
    f(f(a.z * b.x) - f(a.x * b.z)), f(f(a.x * b.y) - f(a.y * b.x)));
}

function springNormalizeFloat32(value: THREE.Vector3): THREE.Vector3 {
  const f = Math.fround;
  value.set(f(value.x), f(value.y), f(value.z));
  const length = f(Math.sqrt(springVectorDot(value, value)));
  return length >= Math.fround(0.00001)
    ? value.set(f(value.x / length), f(value.y / length), f(value.z / length))
    : value.set(0, 0, 0);
}

function divideNormal(vector: THREE.Vector3): THREE.Vector3 {
  return divideSpringVector(vector, springVectorLength(vector));
}

function noCollision(tailPosition: THREE.Vector3): UtjCollisionResult {
  return {
    status: UtjColliderStatus.NoCollision,
    tailPosition: tailPosition.clone(),
    hitNormal: new THREE.Vector3(0, 0, 0),
  };
}

function sortedCollidersForUtj(colliders: readonly UtjCollider[]): UtjCollider[] {
  return [...colliders].sort((a, b) => colliderOrder(a) - colliderOrder(b));
}

function colliderOrder(collider: UtjCollider): number {
  if (collider.kind === "capsule" || collider.kind === "capsuleLocal") {
    return 0;
  }
  if (collider.kind === "sphere") {
    return 1;
  }
  return 2;
}

function normalizeOrFallback(vector: THREE.Vector3, fallback: THREE.Vector3): THREE.Vector3 {
  if (vector.lengthSq() <= EPSILON * EPSILON) {
    vector.copy(fallback);
  }
  if (vector.lengthSq() <= EPSILON * EPSILON) {
    vector.copy(FALLBACK_AXIS);
  }
  return vector.normalize();
}

function getAxis(vector: THREE.Vector3, axis: 0 | 1 | 2): number {
  if (axis === 0) {
    return vector.x;
  }
  return axis === 1 ? vector.y : vector.z;
}

function setAxis(vector: THREE.Vector3, axis: 0 | 1 | 2, value: number): void {
  if (axis === 0) {
    vector.x = value;
  } else if (axis === 1) {
    vector.y = value;
  } else {
    vector.z = value;
  }
}
