// Unity's global shader property store (Shader.SetGlobal* / Shader.globalMaximumLOD) for the official programs.
// Values are kept exactly as the game passes them (Gamma color space: colors are not converted). A material uniform
// that is neither a material property nor a Unity built-in reads the global of the same name; an unset global reads 0,
// as in Unity.

import * as THREE from "three";

export type UnityGlobalValue = number | readonly number[] | Float32Array | THREE.Texture;

// The enabled global keywords, with their sorted key and a count of changes.
class KeywordSet extends Set<string> {
  revision = 0;
  private sorted: string | null = null;

  get key() {
    return this.sorted ??= [...this].sort().join(" ");
  }

  override add(keyword: string) {
    if (!this.has(keyword)) this.changed();
    return super.add(keyword);
  }

  override delete(keyword: string) {
    if (this.has(keyword)) this.changed();
    return super.delete(keyword);
  }

  override clear() {
    this.changed();
    super.clear();
  }

  private changed() {
    this.revision++;
    this.sorted = null;
  }
}

export class UnityShaderGlobals {
  maximumLOD = 2147483647; // Shader.globalMaximumLOD default (int.MaxValue)
  private readonly values = new Map<string, UnityGlobalValue>();
  readonly enabledKeywords = new KeywordSet();
  private version = 0;

  get revision() {
    return this.version;
  }

  setFloat(name: string, value: number) {
    this.set(name, value);
  }

  setInt(name: string, value: number) {
    // Shader.SetGlobalInt stores a float in Unity 2022 (SetGlobalFloat semantics); the int uniform reads it truncated.
    this.set(name, Math.trunc(value));
  }

  setVector(name: string, x: number, y: number, z: number, w: number) {
    this.set(name, [x, y, z, w]);
  }

  setColor(name: string, color: { r: number; g: number; b: number; a: number }) {
    this.set(name, [color.r, color.g, color.b, color.a]);
  }

  setFloatArray(name: string, values: readonly number[]) {
    this.set(name, Float32Array.from(values));
  }

  setVectorArray(name: string, values: readonly (readonly [number, number, number, number])[]) {
    const data = new Float32Array(values.length * 4);
    values.forEach((value, index) => data.set(value, index * 4));
    this.set(name, data);
  }

  setTexture(name: string, texture: THREE.Texture) {
    this.set(name, texture);
  }

  get(name: string): UnityGlobalValue | undefined {
    return this.values.get(name);
  }

  // Values are replaced, never changed in place. Setting the value a global already holds keeps the held object,
  // so readers can tell a changed global by identity.
  private set(name: string, value: UnityGlobalValue) {
    if (sameGlobal(this.values.get(name), value)) return;
    this.values.set(name, value);
    this.version++;
  }
}

function sameGlobal(held: UnityGlobalValue | undefined, value: UnityGlobalValue) {
  if (held === undefined) return false;
  if (typeof held === "number" || typeof value === "number") return typeof held === typeof value && Object.is(held, value);
  if (held instanceof THREE.Texture || value instanceof THREE.Texture) return held === value;
  // Arrays: the same kind (plain or Float32Array), length and values.
  if (held instanceof Float32Array !== value instanceof Float32Array || held.length !== value.length) return false;
  for (let i = 0; i < held.length; i++) if (!Object.is(held[i], value[i])) return false;
  return true;
}
