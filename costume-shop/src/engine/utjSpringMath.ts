import { Quaternion,Vector3,type Matrix4 } from "three";

const f = Math.fround;

export function addSpringVector(a: Vector3, b: Vector3): Vector3 {
  return a.set(f(a.x + b.x), f(a.y + b.y), f(a.z + b.z));
}

export function subtractSpringVector(a: Vector3, b: Vector3): Vector3 {
  return a.set(f(a.x - b.x), f(a.y - b.y), f(a.z - b.z));
}

export function scaleSpringVector(vector: Vector3, scale: number): Vector3 {
  return vector.set(f(vector.x * scale), f(vector.y * scale), f(vector.z * scale));
}

export function divideSpringVector(vector: Vector3, divisor: number): Vector3 {
  return vector.set(f(vector.x / divisor), f(vector.y / divisor), f(vector.z / divisor));
}

export function springVectorDot(a: Vector3, b: Vector3): number {
  return f(f(f(a.x * b.x) + f(a.y * b.y)) + f(a.z * b.z));
}

export function springVectorLength(vector: Vector3): number {
  return f(Math.sqrt(springVectorDot(vector, vector)));
}

export function normalizeSpringVector(vector: Vector3): Vector3 {
  const length = springVectorLength(vector);
  return length > f(0.00001) ? divideSpringVector(vector, length) : vector.set(0, 0, 0);
}

// Unity's managed Quaternion operators use the following product order.
export function multiplySpringQuaternions(a: Quaternion, b: Quaternion): Quaternion {
  return new Quaternion(
    f(f(f(f(a.w * b.x) + f(a.x * b.w)) + f(a.y * b.z)) - f(a.z * b.y)),
    f(f(f(f(a.w * b.y) + f(a.y * b.w)) + f(a.z * b.x)) - f(a.x * b.z)),
    f(f(f(f(a.w * b.z) + f(a.z * b.w)) + f(a.x * b.y)) - f(a.y * b.x)),
    f(f(f(f(a.w * b.w) - f(a.x * b.x)) - f(a.y * b.y)) - f(a.z * b.z)),
  );
}

export function rotateSpringVector(vector: Vector3, rotation: Quaternion): Vector3 {
  const qx = f(rotation.x), qy = f(rotation.y), qz = f(rotation.z), qw = f(rotation.w);
  const x = f(qx * 2), y = f(qy * 2), z = f(qz * 2);
  const xx = f(qx * x), yy = f(qy * y), zz = f(qz * z);
  const xy = f(qx * y), xz = f(qx * z), yz = f(qy * z);
  const wx = f(qw * x), wy = f(qw * y), wz = f(qw * z);
  const { x: vx, y: vy, z: vz } = vector;
  return vector.set(
    f(f(f(f(1 - f(yy + zz)) * vx) + f(f(xy - wz) * vy)) + f(f(xz + wy) * vz)),
    f(f(f(f(xy + wz) * vx) + f(f(1 - f(xx + zz)) * vy)) + f(f(yz - wx) * vz)),
    f(f(f(f(xz - wy) * vx) + f(f(yz + wx) * vy)) + f(f(1 - f(xx + yy)) * vz)),
  );
}

export function transformSpringVector(vector: Vector3, matrix: Matrix4, point = false): Vector3 {
  const { x, y, z } = vector;
  const e = matrix.elements;
  return vector.set(
    f(f(f(f(e[0] * x) + f(e[4] * y)) + f(e[8] * z)) + (point ? e[12] : 0)),
    f(f(f(f(e[1] * x) + f(e[5] * y)) + f(e[9] * z)) + (point ? e[13] : 0)),
    f(f(f(f(e[2] * x) + f(e[6] * y)) + f(e[10] * z)) + (point ? e[14] : 0)),
  );
}
