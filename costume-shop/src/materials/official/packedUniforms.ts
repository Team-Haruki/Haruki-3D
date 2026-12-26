import * as THREE from "three";
import { memory } from "../../engine/gl/nodeStore.js";
import { hold } from "../../engine/kernelMemory";
import type { UnityUniformDeclaration } from "./officialUnityMaterial";

// The float and int uniforms of an official program as elements of one vec4 array, so that a draw uploads them with one call.
// The GLSL keeps the precision of every value: a highp one becomes the array element itself, a mediump or lowp one a
// variable of its own that main() fills from the array. Samplers and what does not fit stay as they are.
// material.uniforms still holds every value under its own name, as a view of the array.

export const PACKED = "harukiValues";

type Entry = { name: string; type: string; components: number; vectors: number; precision: string; array: boolean; ours: boolean };

const COMPONENTS: Record<string, number> = { float: 1, int: 1, vec2: 2, vec3: 3, vec4: 4, mat4: 4 };
const DECLARATION = /^[ \t]*(?:UNITY_LOCATION\(\d+\)\s+)?(?:uniform|UNITY_UNIFORM)\s+(?:(lowp|mediump|highp)\s+)?(float|int|vec[234]|mat4)\s+(\w+)(?:\s*\[(\d+)\])?\s*;[^\n]*$/gm;
const MAIN = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
const word = (name: string) => new RegExp(`\\b${name}\\b`, "g");

// WebGL2 promises 224 vectors in a fragment stage.
const MOST_VECTORS = 200;

// `ours`: the uniforms of the engine itself. They come first, so they always fit.
export function packUniforms(material: THREE.RawShaderMaterial, declarations: readonly UnityUniformDeclaration[],
  ours: readonly string[]) {
  const known = new Set([...ours, ...declarations.map(({ name }) => name)]);
  const { vertexShader, fragmentShader } = material, names = [ours.length, ...known].join("\n");
  // By the texts themselves: they are long, and mostly the same string.
  let ofVertex = plans.get(vertexShader);
  if (!ofVertex) {
    if (plans.size >= 512) plans.clear();
    plans.set(vertexShader, ofVertex = new Map());
  }
  let ofBoth = ofVertex.get(fragmentShader);
  if (!ofBoth) ofVertex.set(fragmentShader, ofBoth = new Map());
  let plan = ofBoth.get(names);
  if (!plan) {
    ofBoth.set(names, plan = planUniforms([vertexShader, fragmentShader], known, ours));
  }
  const { stages, entries, at, vectors } = plan;
  if (!vectors) return;
  [material.vertexShader, material.fragmentShader] = stages;
  // In the kernels' memory, where src/engine/wasm/draw.c fills in what differs per draw. The renderer uploads it at every
  // draw without comparing it with the last one.
  const packed = { value: null, always: true } as THREE.IUniform;
  const values = packed.value = new Float32Array(memory.buffer, hold(packed, vectors * 16).at, vectors * 4);
  material.uniforms[PACKED] = packed;
  for (const [name, { components, vectors: count }] of entries) {
    const from = at.get(name), size = (count - 1) * 4 + components;
    const value = from === undefined ? new Float32Array(size) : values.subarray(from, from + size);
    const old = material.uniforms[name]?.value;
    if (typeof old === "number") value[0] = old;
    else if (old?.toArray) old.toArray(value);
    material.uniforms[name] = { value };
  }
}

type Plan = { stages: string[]; entries: ReadonlyMap<string, Entry>; at: ReadonlyMap<string, number>; vectors: number };
// Many materials have the same program.
const plans = new Map<string, Map<string, Map<string, Plan>>>();

function planUniforms(stages: readonly string[], names: ReadonlySet<string>, ours: readonly string[]): Plan {
  const known = new Set(names);
  const entries = new Map<string, Entry>();
  for (const stage of stages) {
    for (const [, precision = "highp", type, name, size] of stage.matchAll(DECLARATION)) {
      if (!known.has(name)) continue;
      if (size && (type !== "vec4" || precision !== "highp" || new RegExp(`\\b${name}\\b(?!\\s*\\[)`).test(stage.replace(DECLARATION, "")))) {
        // An array handed on as a whole cannot become a part of another one.
        known.delete(name);
        entries.delete(name);
        continue;
      }
      const held = entries.get(name);
      if (held && held.precision !== precision) throw new Error(`uniform ${name} has two precisions`);
      entries.set(name, { name, type, components: COMPONENTS[type], vectors: type === "mat4" ? 4 : Number(size ?? 1), precision,
        array: !!size, ours: ours.includes(name) });
    }
  }
  const sorted = [...entries.values()].sort((a, b) => Number(b.ours) - Number(a.ours) ||
    b.vectors * 4 + b.components - (a.vectors * 4 + a.components) || (a.name < b.name ? -1 : 1));
  const bodies = stages.map(stage => stage.replace(DECLARATION, (line, _precision, _type, name: string) => entries.has(name) ? "" : line));
  const free: { vector: number; from: number }[] = [];
  const at = new Map<string, number>();
  let vectors = 0;
  for (const { name, components, vectors: count } of sorted) {
    if (!bodies.some(body => word(name).test(body))) continue;
    let vector = vectors, from = 0;
    const place = components < 4 ? free.find(place => place.from + components <= 4) : undefined;
    if (place) {
      ({ vector, from } = place);
      place.from += components;
    } else if (vectors + count > MOST_VECTORS) {
      entries.delete(name);
      continue;
    } else {
      vectors += count;
      if (components < 4) free.push({ vector, from: components });
    }
    at.set(name, vector * 4 + from);
  }
  if (!vectors) return { stages: [...stages], entries, at, vectors };
  const packed = stages.map(stage => {
    const locals: string[] = [], fills: string[] = [];
    let text = stage.replace(DECLARATION, (line, _precision, _type, name: string) => entries.has(name) ? "" : line);
    for (const [name, offset] of at) {
      if (!word(name).test(text)) continue;
      const { type, components, array, precision } = entries.get(name)!;
      const vector = offset >> 2, from = offset & 3;
      const element = (index: number | string) => `${PACKED}[${index}]`;
      const value = type === "mat4" ? `mat4(${[0, 1, 2, 3].map(i => element(vector + i)).join(", ")})`
        : element(vector) + (components < 4 ? `.${"xyzw".slice(from, from + components)}` : "");
      if (array) {
        text = replaceElements(text, name, index => element(/^\s*\d+\s*$/.test(index) ? vector + Number(index) : `${vector} + int(${index})`));
      } else if (precision === "highp" && type !== "mat4" && type !== "int") {
        text = text.replace(word(name), value);
      } else {
        locals.push(`${precision} ${type} ${name};\n`);
        fills.push(`\n  ${name} = ${type === "int" ? `int(${value})` : value};`);
      }
    }
    if (fills.length) text = text.replace(MAIN, main => main + fills.join(""));
    return (word(PACKED).test(text) ? `uniform highp vec4 ${PACKED}[${vectors}];\n` : "") + locals.join("") + text;
  });
  return { stages: packed, entries, at, vectors };
}

// name[index] with whatever stands between the brackets.
function replaceElements(text: string, name: string, place: (index: string) => string): string {
  const start = new RegExp(`\\b${name}\\s*\\[`, "g");
  let result = "", from = 0;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    let end = start.lastIndex;
    for (let depth = 1; depth > 0; end++) depth += text[end] === "[" ? 1 : text[end] === "]" ? -1 : 0;
    result += text.slice(from, match.index) + place(replaceElements(text.slice(start.lastIndex, end - 1), name, place));
    from = start.lastIndex = end;
  }
  return result + text.slice(from);
}
