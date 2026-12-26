import { copyMaterialIds } from "../../unity/unityDrawSort";
// The engine-side equivalent of a Unity Material for the official character shaders: the material's serialized
// properties (RawMaterialProperties from the exported package) over the shader's property defaults, the enabled
// keywords, the render queue, and Material.Set* / EnableKeyword writes made by the game code (CharacterModel).
// Colors are stored as the game holds them (Gamma project: no conversion).

import * as THREE from "three";
import type { RawMaterialProperties } from "../../runtime/runtimeTypes";
import type { OfficialShaderTable } from "../../materials/official/officialUnityMaterial";

export type UnityTextureBinding = {
  texture: THREE.Texture | null;
  scaleOffset: [number, number, number, number]; // <name>_ST (scale x, y, offset x, y)
  // The shader property's default texture ("white", "black", "gray", "bump", ...): what Unity binds when the
  // material's texture is null.
  defaultName: string;
};


export class OfficialMaterialState {
  readonly table: OfficialShaderTable;
  readonly name: string;
  renderQueue: number;
  private readonly floats = new Map<string, number>();
  private readonly colors = new Map<string, [number, number, number, number]>();
  private readonly textures = new Map<string, UnityTextureBinding>();
  private readonly arrays = new Map<string, Float32Array>();
  private readonly keywords = new Set<string>();
  private version = 0;
  // Value changes of existing float and color properties since revision changesFrom: changes[i] is the name changed
  // at revision changesFrom + i + 1. Any other change (a new property, texture, array or keyword) restarts the log.
  private changes: string[] = [];
  private changesFrom = 0;
  // Whether anyone has asked for the revision since the last change.
  private asked = true;
  private keywordVersion = 0;

  constructor(
    table: OfficialShaderTable,
    name: string,
    raw: RawMaterialProperties | null | undefined,
    resolveTexture: (property: string) => THREE.Texture | null
  ) {
    this.table = table;
    this.name = name;
    // Material.renderQueue: the material's custom queue, else the shader's (Queue tag; Geometry 2000 when absent).
    this.renderQueue = raw && raw.customRenderQueue >= 0 ? raw.customRenderQueue : shaderRenderQueue(table);
    for (const property of table.properties) {
      if (Array.isArray(property.default)) {
        this.colors.set(property.name, property.default.slice(0, 4) as [number, number, number, number]);
      } else if (typeof property.default === "number") {
        this.floats.set(property.name, property.default);
      } else {
        this.textures.set(property.name, { texture: null, scaleOffset: [1, 1, 0, 0], defaultName: property.default.name });
      }
    }
    for (const entry of raw?.floatProperties ?? []) this.floats.set(entry.name, entry.value);
    for (const entry of raw?.intProperties ?? []) this.floats.set(entry.name, entry.value);
    for (const entry of raw?.colorProperties ?? []) this.colors.set(entry.name, [entry.r, entry.g, entry.b, entry.a]);
    for (const entry of raw?.textureProperties ?? []) {
      this.textures.set(entry.name, {
        texture: resolveTexture(entry.name),
        scaleOffset: [entry.scaleX, entry.scaleY, entry.offsetX, entry.offsetY],
        defaultName: this.textures.get(entry.name)?.defaultName ?? "gray",
      });
    }
    // Enabled keywords: Unity keeps keywords outside the shader's keyword space in m_InvalidKeywords; both are enabled
    // material keywords (variant selection only looks at the pass keyword space).
    for (const keyword of [...(raw?.validKeywords ?? []), ...(raw?.invalidKeywords ?? [])]) this.keywords.add(keyword);
  }

  get revision() {
    this.asked = true;
    return this.version;
  }

  // Changes with the enabled keywords alone.
  get keywordRevision() {
    return this.keywordVersion;
  }

  get enabledKeywords(): ReadonlySet<string> {
    return this.keywords;
  }

  // Material.HasFloat / HasProperty: declared by the shader (or serialized on the material).
  hasFloat(name: string) {
    return this.floats.has(name);
  }

  getFloat(name: string): number | null {
    return this.floats.get(name) ?? null;
  }

  getColor(name: string): [number, number, number, number] | null {
    return this.colors.get(name) ?? null;
  }

  getTexture(name: string): UnityTextureBinding | null {
    return this.textures.get(name) ?? null;
  }

  collectTextures(into: Set<THREE.Texture>) {
    for (const { texture } of this.textures.values()) if (texture) into.add(texture);
  }


  // The revision counts changes of stored values: setting a property to the value it holds keeps it.
  setFloat(name: string, value: number) {
    const stored = Math.fround(value);
    const held = this.floats.get(name);
    if (held !== undefined && Object.is(held, stored)) return;
    this.floats.set(name, stored);
    if (held !== undefined) this.valueChanged(name);
    else this.structureChanged();
  }

  setInt(name: string, value: number) {
    // Material.SetInt stores a float property in Unity 2022.
    this.setFloat(name, Math.trunc(value));
  }

  setColor(name: string, color: { r: number; g: number; b: number; a: number }) {
    this.setVector(name, color.r, color.g, color.b, color.a);
  }

  setVector(name: string, x: number, y: number, z: number, w: number) {
    const held = this.colors.get(name);
    if (!held) {
      this.colors.set(name, [x, y, z, w]);
      this.structureChanged();
      return;
    }
    if (Object.is(held[0], x) && Object.is(held[1], y) && Object.is(held[2], z) && Object.is(held[3], w)) return;
    // In place: nobody keeps what getColor() gives.
    held[0] = x;
    held[1] = y;
    held[2] = z;
    held[3] = w;
    this.valueChanged(name);
  }

  // One number of a color the material has.
  setComponent(name: string, index: number, value: number) {
    const held = this.colors.get(name)!;
    if (Object.is(held[index], value)) return;
    held[index] = value;
    this.valueChanged(name);
  }

  // The float and color names changed after `revision` are changed[changedFrom(revision)] and those behind it; -1 when
  // something else changed (or the log is gone).
  changedFrom(revision: number) {
    return revision < this.changesFrom || revision > this.version ? -1 : revision - this.changesFrom;
  }

  get changed(): readonly string[] {
    return this.changes;
  }

  private valueChanged(name: string) {
    // Whoever looks will find the last change, which is of the same value.
    if (!this.asked && this.changes.length && this.changes[this.changes.length - 1] === name) return;
    this.asked = false;
    this.version++;
    if (this.changes.length >= 256) this.structureChanged(false);
    else this.changes.push(name);
  }

  private structureChanged(bump = true) {
    if (bump) this.version++;
    this.changes.length = 0;
    this.changesFrom = this.version;
  }

  getArray(name: string) {
    return this.arrays.get(name);
  }

  setTexture(name: string, texture: THREE.Texture | null) {
    const existing = this.textures.get(name);
    this.textures.set(name, {
      texture,
      scaleOffset: existing ? existing.scaleOffset : [1, 1, 0, 0],
      defaultName: existing?.defaultName ?? "gray",
    });
    this.structureChanged();
  }

  // Material.SetTextureOffset: the offset half of <name>_ST.
  setTextureOffset(name: string, x: number, y: number) {
    const existing = this.textures.get(name);
    if (!existing) {
      throw new Error(`${this.name}: no texture property ${name}`);
    }
    // In place, as animation writes it: the renderer reads scaleOffset at every draw.
    const scaleOffset = existing.scaleOffset;
    if (Object.is(scaleOffset[2], x) && Object.is(scaleOffset[3], y)) return;
    scaleOffset[2] = x;
    scaleOffset[3] = y;
    this.valueChanged(`${name}_ST`);
  }

  clone(table = this.table, shared = false) {
    const copy = new OfficialMaterialState(table, this.name, null, () => null);
    if (table === this.table) copy.renderQueue = this.renderQueue;
    for (const [key, value] of this.floats) copy.floats.set(key, value);
    for (const [key, value] of this.colors) copy.colors.set(key, [...value]);
    for (const [key, value] of this.textures) copy.textures.set(key, { ...value, scaleOffset: [...value.scaleOffset] });
    for (const key of this.keywords) copy.keywords.add(key);
    copyMaterialIds(this, copy, shared);
    return copy;
  }

  enableKeyword(keyword: string) {
    if (!this.keywords.has(keyword)) {
      this.keywords.add(keyword);
      this.keywordVersion++;
      this.structureChanged();
    }
  }

  disableKeyword(keyword: string) {
    if (this.keywords.delete(keyword)) {
      this.keywordVersion++;
      this.structureChanged();
    }
  }
}

function shaderRenderQueue(table: OfficialShaderTable) {
  const queue = table.subShaders[0]?.tags.QUEUE ?? table.subShaders[0]?.tags.Queue;
  if (!queue) {
    return 2000;
  }
  const match = /^(Background|Geometry|AlphaTest|Transparent|Overlay)([+-]\d+)?$/i.exec(queue);
  if (!match) {
    throw new Error(`${table.shader}: unknown Queue tag ${queue}`);
  }
  const base = { background: 1000, geometry: 2000, alphatest: 2450, transparent: 3000, overlay: 4000 }[
    match[1].toLowerCase() as "background"
  ];
  return base + (match[2] ? Number(match[2]) : 0);
}
