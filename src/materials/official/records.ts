// Vertices that the graphics card makes from records in the texture of all bones (src/engine/gl/boneAtlas.js, 1024 texels wide):
// one instance per particle, or per strip of a ribbon. The kernel writes the records (src/engine/wasm/particles.c).
export type Records = "particles" | "ribbon";

const TEXEL = `uniform highp sampler2D boneTexture;
uniform highp float harukiFirstBone;
highp vec4 harukiTexel(const in highp int at) { return texelFetch(boneTexture, ivec2(at & 1023, at >> 10), 0); }`;

// The mesh of a particle comes in attributes (particleDraw.ts); particles_write placed it, a quad (six texels) corner by corner.
// uvs: the texture coordinates that the program reads, and their places in the list of the mesh.
function particles(uvs: readonly { channel: number; place: number }[], normals: boolean) {
  return `${TEXEL}
in highp vec3 corner;
in highp vec4 cornerColor;
// Of the whole particle.
highp float harukiOpacity;
${normals ? "in highp vec3 cornerNormal;" : ""}
${uvs.map(({ channel }) => `in highp vec4 cornerUv${channel};`).join("\n")}
void harukiMakeVertex() {
  highp int base = int(harukiFirstBone) * 4;
  // Texels of a particle; the texture coordinates that show a frame of the sheet; those with a custom value.
  highp vec4 head = harukiTexel(base);
  highp int at = base + 1 + int(head.x) * gl_InstanceID;
  bool quad = head.x == 6.0;
  highp vec4 point = vec4(corner, 1.0), sheet = harukiTexel(at + 4), turned = harukiTexel(at + 5);
  highp vec4 x = harukiTexel(at), y = harukiTexel(at + 1), z = harukiTexel(at + 2);
  if (quad) position = gl_VertexID == 0 ? x.xyz : gl_VertexID == 1 ? y.xyz : gl_VertexID == 2 ? z.xyz : vec3(x.w, y.w, z.w);
  else position = vec3(dot(x, point), dot(y, point), dot(z, point)) + harukiTexel(at + 8).xyz;
  color = harukiTexel(at + 3);
  harukiOpacity = color.w;
  color *= cornerColor;
${normals ? `  // All of a quad's are the same.
  normal = turned.xyz;
  if (!quad) {
    normal = vec3(dot(turned.xyz, cornerNormal), dot(harukiTexel(at + 6).xyz, cornerNormal), dot(harukiTexel(at + 7).xyz, cornerNormal));
    highp float size = dot(normal, normal);
    if (size > 0.0) normal /= sqrt(size);
  }` : ""}
${uvs.map(({ channel, place }) => `  harukiUv${channel} = cornerUv${channel};
  if ((int(head.y) >> ${place} & 1) == 1) harukiUv${channel}.xy = quad
    ? vec2(cornerUv${channel}.x > 0.5 ? sheet.z : sheet.x, cornerUv${channel}.y > 0.5 ? sheet.w : sheet.y)
    : sheet.xy + cornerUv${channel}.xy * sheet.zw;
  if ((int(head.z) >> ${place} & 1) == 1) harukiUv${channel}.z = turned.w;`).join("\n")}
}`;
}

// A ribbon has no attributes: two vertices per sample, the points of its strips from trails_tables, trails_head and trails_fold. This
// is trails_write (trailSides, trailJoint, the colors as bytes) in single precision. A side is smoothed with the one before it,
// by half at most, so of those further back than SMOOTHED nothing is left.
const SMOOTHED = 16;

const RIBBON = `${TEXEL}
highp float harukiSlope(const in highp vec2 side) {
  if (side.y == 0.0) return side.x == 0.0 ? 0.0 : side.x > 0.0 ? -1e5 : 1e5;
  return clamp(-side.x / side.y, -1e5, 1e5);
}
highp float harukiAwayFromZero(const in highp float x) { return x < 0.0 ? min(x, -0.01) : max(x, 0.01); }
// widthOverTrail: its cubic pieces from the texel \`at\` on.
highp float harukiWidth(const in highp int at, const in highp int pieces, const in highp float x) {
  highp vec4 piece = vec4(0.0);
  highp int i = 0;
  for (; i < pieces; i++) {
    piece = harukiTexel(at + 2 * i);
    if (x < piece.y) break;
  }
  if (piece.z == 0.0) return piece.w;
  highp vec3 bent = harukiTexel(at + 2 * i + 1).xyz;
  highp float t = (x - piece.x) * piece.z;
  return ((bent.z * t + bent.y) * t + bent.x) * t + piece.w;
}
void harukiMakeVertex() {
  highp int base = int(harukiFirstBone) * 4;
  highp vec4 viewX = harukiTexel(base), viewY = harukiTexel(base + 1), viewZ = harukiTexel(base + 2);
  highp int strip = base + int(viewY.w) + 3 * gl_InstanceID;
  highp vec4 way = harukiTexel(strip), across = harukiTexel(strip + 1), own = harukiTexel(strip + 2);
  // The strips of a draw have different lengths: what is beyond the end falls together with it.
  highp int first = base + int(way.x), n = int(way.y), i = max(min(gl_VertexID >> 1, n - 1), 0);
  highp float width = across.x;

  // The sides here and at the next sample.
  highp vec2 here = vec2(0.0), ahead = vec2(0.0), previous = vec2(0.0);
  highp int from = max(i - ${SMOOTHED}, 0), last = min(i + 2, n - 1);
  for (highp int m = from; m <= last; m++) {
    highp vec3 point = harukiTexel(first + 2 * m).xyz;
    highp vec4 before = harukiTexel(first + 2 * m + 1);
    highp vec3 axis = vec3(dot(viewX.xyz, before.xyz), dot(viewY.xyz, before.xyz), dot(viewZ.xyz, before.xyz));
    highp vec2 side = vec2(-axis.y, axis.x);
    if (viewX.w == 0.0) {
      highp vec3 eye = vec3(harukiAwayFromZero(dot(viewX.xyz, point)), harukiAwayFromZero(dot(viewY.xyz, point)),
        harukiAwayFromZero(dot(viewZ.xyz, point)));
      side = vec2(axis.y * eye.z - axis.z * eye.y, axis.z * eye.x - axis.x * eye.z);
    }
    highp float size = dot(side, side);
    if (size > 0.0) side /= sqrt(size);
    if (m > from && before.w < 2.0 * width) {
      highp float amount = 0.5 * (1.0 - max(before.w / width - 1.0, 0.0));
      highp vec2 smoothed = previous + (side - previous) * amount;
      side += (previous - side) * amount;
      highp vec2 squares = vec2(dot(smoothed, smoothed), dot(side, side));
      if (squares.x > 1e-30) previous = smoothed / sqrt(squares.x);
      if (squares.y > 1e-30) side /= sqrt(squares.y);
      if (m == i + 1) here = previous;
      if (m == i + 2) ahead = previous;
    }
    if (m == i) here = side;
    if (m == i + 1) ahead = side;
    previous = side;
  }
  if (i + 1 >= n) ahead = here;

  // Where the edges of the two pieces that meet here cross.
  highp vec2 joined = ahead;
  if (i > 0 && i < n - 1) {
    joined = here;
    highp float a = harukiSlope(ahead), b = harukiSlope(here);
    if (abs(a - b) >= 1e-5) {
      highp vec2 apart = here - ahead, sum = here + ahead;
      highp float square = dot(sum, sum), amount = min(min(dot(apart, apart) * 50.0, square * 50.0), 1.0);
      // By the slopes the rounding grows with them: a hundred times where a side is nearly level. Of two sides of length one
      // the crossing lies on their sum.
      highp vec2 crossing = sum * (2.0 / max(square, 1e-30));
      if (max(abs(a), abs(b)) >= 1e5 || min(dot(here, here), dot(ahead, ahead)) < 0.5) {
        highp float intercept = b * here.x - here.y, x = (a * ahead.x - ahead.y - intercept) / (b - a);
        crossing = vec2(-x, -(b * x + intercept));
      }
      joined += (crossing - joined) * amount;
    }
    highp float longest = max(3.0 * min(harukiTexel(first + 2 * max(i - 1, 1) + 1).w / (2.0 * width), 1.0), 1.0);
    highp float size = dot(joined, joined);
    if (size > longest * longest) joined *= longest / sqrt(size);
  }

  highp vec4 point = harukiTexel(first + 2 * i), tables = harukiTexel(base + 6), scale = harukiTexel(base + 7);
  highp int mode = int(tables.w), at = base + 8;
  highp float progress = min(mode == 2 || mode == 3 ? float(i) / float(max(n - 1, 1)) : point.w / way.z, 1.0);

  highp vec4 bytes = own;
  if (tables.x > 0.0) {
    highp vec4 piece = vec4(0.0);
    highp int k = 0;
    for (; k < int(tables.x) - 1; k++) {
      piece = harukiTexel(at + 5 * k);
      if (progress <= piece.y) break;
    }
    piece = harukiTexel(at + 5 * k);
    highp float since = progress - piece.x;
    highp vec4 low = harukiTexel(at + 5 * k + 1) + harukiTexel(at + 5 * k + 2) * since;
    highp vec4 high = harukiTexel(at + 5 * k + 3) + harukiTexel(at + 5 * k + 4) * since;
    highp vec4 along = floor(clamp(mix(low, high, across.w), 0.0, 255.0) + 0.5);
    bytes = floor(along * (own + 1.0) / 256.0);
    at += 5 * int(tables.x);
  }
  color = bytes / 255.0;

  highp float reach = across.y;
  if (tables.y > 0.0) {
    highp float wide = harukiWidth(at, int(tables.y), progress);
    if (tables.z > 0.0) wide = mix(harukiWidth(at + 2 * int(tables.y), int(tables.z), progress), wide, across.z);
    reach *= wide;
  }
  joined *= (gl_VertexID & 1) == 0 ? -reach : reach;
  highp vec4 right = harukiTexel(base + 3), up = harukiTexel(base + 4), eye = harukiTexel(base + 5);
  position = eye.xyz + (point.xyz + right.xyz * joined.x + up.xyz * joined.y);
  normal = vec3(right.w, up.w, eye.w);
  highp float u = mode == 1 ? point.w : mode == 3 ? float(i) : mode == 4 ? point.w - way.w : progress;
  harukiUv0 = vec4(u * scale.x, (gl_VertexID & 1) == 0 ? 0.5 + scale.y : 0.5 - scale.y, 0.0, 0.0);
}`;

// Declares harukiMakeVertex(), which sets position, normal, color and harukiUv….
export function makeVertex(records: Records, uvs: readonly { channel: number; place: number }[], normals: boolean) {
  return records === "ribbon" ? RIBBON : particles(uvs, normals);
}
