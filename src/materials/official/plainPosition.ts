// Whether a vertex program of buildUnityVertexStage puts every vertex where the matrices alone say: position times
// unity_ObjectToWorld times unity_MatrixVP, perhaps times a switch that is 0 or 1. Only then do the bounds of a mesh tell
// that nothing of it is in the picture. What gl_Position is made from is followed backwards; anything unexpected means no.

const ALLOWED = new Set(["in_POSITION0", "hlslcc_mtx4x4unity_ObjectToWorld", "hlslcc_mtx4x4unity_MatrixVP"]);
const ASSIGNMENT = /^\s*(?:(?:highp|mediump|lowp)\s+)?(?:\w+\s+)?(\w+)(?:\.(\w+))?\s*=(?!=)([^]*)$/;

// The same, but mirrored at the ground (y = 0) in between: the reflection passes of the characters. They go from the world
// back into the object's space with y negated and out again, and _CharacterReflectionOff (0 or 1) takes them away.
const O2W = "hlslcc_mtx4x4unity_ObjectToWorld", W2O = "hlslcc_mtx4x4unity_WorldToObject";

export function mirroredPosition(shader: string): boolean {
  const mirror = new RegExp([
    String.raw`(\w+)\.xyz = \(-(\w+)\.yyy\) \* ${W2O}\[1\]\.xyz;`,
    String.raw`\2\.xyw = ${W2O}\[0\]\.xyz \* \2\.xxx \+ \1\.xyz;`,
    String.raw`\2\.xyz = ${W2O}\[2\]\.xyz \* \2\.zzz \+ \2\.xyw;`,
    String.raw`\2\.xyz = \2\.xyz \+ ${W2O}\[3\]\.xyz;`,
    String.raw`\1\.xyz = \2\.yyy \* ${O2W}\[1\]\.xyz;`,
    String.raw`\2\.xyw = ${O2W}\[0\]\.xyz \* \2\.xxx \+ \1\.xyz;`,
    String.raw`\2\.xyz = ${O2W}\[2\]\.xyz \* \2\.zzz \+ \2\.xyw;`,
    String.raw`\2\.xyz = \2\.xyz \+ ${O2W}\[3\]\.xyz;`].join(String.raw`\s*`));
  if (!mirror.test(shader)) return false;
  const off = /(\w+) = \(-_CharacterReflectionOff\) \+ 1;\s*(\w+) = float\(\1\);\s*(\w+) = (\w+) \* vec4\(\2\);/;
  return plainPosition(shader.replace(mirror, "").replace(off, "$3 = $4;"));
}

export function plainPosition(shader: string): boolean {
  const from = shader.indexOf("void harukiOfficialMain()"), to = shader.indexOf("// ---- Haruki skinning pre-pass", from);
  if (from < 0 || to < 0) return false;
  const statements = shader.slice(shader.indexOf("{", from) + 1, to).split(";");
  const written = statements.filter(statement => /\bgl_Position\b[.\w]*\s*[-+*/]?=/.test(statement));
  if (written.length !== 1) return false;
  const last = statements.indexOf(written[0]);
  if (statements.slice(0, last + 1).some(statement => /[{}#]|\b(?:if|for|while|return|discard)\b/.test(statement))) return false;

  // A component that is set to 0 or 1.
  const isSwitch = (value: string, before: number): boolean => {
    const text = value.trim();
    if (/^(?:float\()?[01]\.0\)?$/.test(text)) return true;
    const variable = /^(\w+)(?:\.([xyzw]))?$/.exec(text);
    if (variable) for (let i = before - 1; i >= 0; i--) {
      const match = ASSIGNMENT.exec(statements[i]);
      if (match?.[1] !== variable[1] || variable[2] && match[2] && !match[2].includes(variable[2])) continue;
      const choice = /^\s*\(?[\w.]+\)?\s*\?([^?:]*):([^?:]*)$/.exec(match[3]);
      return match[2] === variable[2] && !!choice && isSwitch(choice[1], i) && isSwitch(choice[2], i);
    }
    return false;
  };

  const wanted = new Set(["gl_Position"]), met = new Set<string>();
  for (let i = last; i >= 0; i--) {
    const match = ASSIGNMENT.exec(statements[i]);
    if (!match) {
      if (/=/.test(statements[i])) return false;
      continue;
    }
    const [, name, part] = match;
    let value = match[3];
    if (!wanted.has(name)) continue;
    if (!part) wanted.delete(name);
    const switched = i === last && !part && /^\s*(\w+\.)([xyzw])\2{3}\s*\*\s*(\w+)\s*$/.exec(value);
    if (switched && isSwitch(switched[1] + switched[2], i)) value = switched[3];
    // Sums and products of matrix rows and coordinates, without numbers and functions.
    const terms = value.replace(/\[\s*[0-3]\s*\]/g, "").replace(/\.[xyzw]+\b/g, "");
    if (!/^[\s\w+*]*$/.test(terms)) return false;
    for (const term of terms.split(/[\s+*]+/)) {
      if (!term) continue;
      if (/^u_xlat\w*$/.test(term)) wanted.add(term);
      else if (ALLOWED.has(term)) met.add(term);
      else return false;
    }
  }
  return !wanted.has("gl_Position") && met.size === ALLOWED.size;
}
