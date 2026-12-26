// The background inside the character archive's costume viewer panel (Resources characterarchive/costume/
// costumeviewerpage, 7.1.0): CostumeViewer (759.55 x 647.28, Mask) / BG (white "fill" CustomImage, Mask) /
// LoadingSekaiBG. SekaiBG.Initialize is only called by ScreenLayerLiveLoadingBase, so the prefab state is what shows.
// Drawn in hierarchy order over the white BG:
// - background: CustomRawImage bg_sekai (no material: UI/Default), 2338 x 1440 centred in the panel.
// - fx_live_transition_v2_03_a/root/pt_outside: UIParticle (Coffee 3.x; scale3D 100, ignoreCanvasScaler) baking
//   m_Particles [tri_02, flare] in that order (root's own system has playOnAwake off and is not in the list).
//   UIParticleUpdater.ModifyScale 0x66A7390 sets pt_outside's localScale to 1 / root canvas scale and BakeMesh 0x66A75DC
//   bakes a local-space child system, translates it by its position in pt_outside (InverseTransformPoint) and scales the
//   whole mesh by scale3D * root canvas scale: one particle unit, and one unit of child offset, is 100 canvas units.
//   - tri_02 (material mat_sekai_v2_02, Sekai/Particles/UI-Default, tex_sekai_v2_02): looping, duration 6, prewarm,
//     local space; lifetime random 6..7, speed random 0.5..2.2, size random 1..5, 3D start rotation random +-2pi per
//     axis; emission 8 / s (the t = 0 burst has count 0); cone, angle 90 (radial in the emitter plane), radius 2.1,
//     radiusThickness 0.76, rotation X -180; size over lifetime curve; rotation over lifetime per axis random
//     +-0.61087 (X, Y) and +-pi/2 (Z) rad / s; colour over lifetime alpha 0 -> 1 (0.0941) -> 1 (0.8323) -> 0; texture
//     sheet 2 x 2, start frame random 0..0.9999 (normalised); velocity over lifetime only along Z (invisible to the
//     orthographic UI camera); renderer aligned to the view.
//   - flare (mat_transition_01_add, Sekai/Particles/UI/Additive, tex_transition_01): looping, duration 5, prewarm,
//     one particle per loop (burst of 1 at t = 0, lifetime 5, speed 0); size 15 times the size curve times 2; colour
//     (0.16078, 0.22817, 0.91373) with alpha 0 -> 1 (0.1765) -> 1 (0.3618) -> 0; sheet 2 x 2 start frame 0.5 (frame 2,
//     the soft glow); renderer aligned to the local axes; the RectTransform sits at (0, -3.42) in pt_outside, so the
//     glow is centred 342 canvas units below the panel centre.
// Host choices (not game data): the panel maps to the canvas by height, centred on the character (the canvas is wider
// than the panel's mask, which bg_sekai still covers); the simulation runs from a seed (Unity's random sequence and
// its exact radius-thickness sampling are not reproduced: areas are sampled uniformly), and 3D billboard rotations use
// Unity's Euler order (Z, X, Y) with Z clockwise like 2D particle rotation (every axis is symmetric random, so the
// sign is not observable).

import * as THREE from "three";
import {
applyOfficialPassState,
selectOfficialSubShader,
selectOfficialVariant,
type OfficialPass,
type OfficialShaderTable,
} from "../materials/official/officialUnityMaterial";
import { prepareUnityGlesStage } from "../materials/official/unityGlesProgram";
import uiDefault from "../materials/official/generated/UI_Default.json";
import particlesUiDefault from "../materials/official/generated/Sekai_Particles_UI-Default.json";
import particlesUiAdditive from "../materials/official/generated/Sekai_Particles_UI_Additive.json";
import type { CostumeShopViewerLayout } from "./uiParts3DCharacterViewer";

// [time, value, inSlope, outSlope] (unweighted keys).
type CurveKey = readonly [number, number, number, number];

const ALPHA_KEY = 1 / 65535;

export const ARCHIVE_VIEWER_BACKGROUND = {
  panelSize: [759.5499877929688, 647.280029296875] as const,
  backgroundSize: [2338, 1440] as const,
  particleScale: 100,
  tri: {
    duration: 6,
    rate: 8,
    lifetime: [6, 7] as const,
    speed: [0.5, 2.200000047683716] as const,
    size: [1, 5] as const,
    startRotation: [-6.283185005187988, 6.283185005187988] as const,
    angularVelocityXY: [-0.6108652353286743, 0.6108652353286743] as const,
    angularVelocityZ: [-1.570796251296997, 1.570796251296997] as const,
    radius: 2.0999999046325684,
    radiusThickness: 0.7599999904632568,
    sizeCurve: [[0, 0.1817779541015625, 0, 0], [1, 1, 0.3526337146759033, 0.3526337146759033]] as readonly CurveKey[],
    alphaKeys: [[0, 0], [6168 * ALPHA_KEY, 1], [54548 * ALPHA_KEY, 1], [1, 0]] as const,
    frameRange: [0, 0.9998999834060669] as const,
    tiles: [2, 2] as const,
  },
  flare: {
    duration: 5,
    lifetime: 5,
    size: 15,
    sizeMultiplier: 2,
    offset: [0, -3.4200000762939453] as const,
    sizeCurve: [
      [0, 0.6434060335159302, 0, 0],
      [0.617828369140625, 0.8837184906005859, 0.7115257382392883, 0.7115257382392883],
      [1, 1, 0, 0],
    ] as readonly CurveKey[],
    color: [0.16078431904315948, 0.22817322611808777, 0.9137254953384399] as const,
    alphaKeys: [[0, 0], [11565 * ALPHA_KEY, 1], [23708 * ALPHA_KEY, 1], [1, 0]] as const,
    startFrame: 0.5,
    tiles: [2, 2] as const,
  },
} as const;

const STEP = 1 / 60;

// AnimationCurve.Evaluate for unweighted keys (cubic Hermite), clamped outside the key range.
export function evaluateCurve(keys: readonly CurveKey[], time: number) {
  const first = keys[0]!;
  const last = keys[keys.length - 1]!;
  if (time <= first[0]) return first[1];
  if (time >= last[0]) return last[1];
  let i = 0;
  while (time > keys[i + 1]![0]) i++;
  const [t0, v0, , out0] = keys[i]!;
  const [t1, v1, in1] = keys[i + 1]!;
  const dt = t1 - t0;
  const s = (time - t0) / dt;
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * dt * out0 + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * dt * in1;
}

// Gradient (blend mode) alpha.
export function evaluateAlpha(keys: readonly (readonly [number, number])[], time: number) {
  if (time <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, a1] = keys[i]!;
    if (time <= t1) {
      const [t0, a0] = keys[i - 1]!;
      return a0 + ((a1 - a0) * (time - t0)) / (t1 - t0);
    }
  }
  return keys[keys.length - 1]![1];
}

function frameOf(normalized: number, tiles: readonly [number, number]) {
  return Math.min(Math.floor(normalized * tiles[0] * tiles[1]), tiles[0] * tiles[1] - 1);
}

type TriParticle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  startSize: number;
  lifetime: number;
  age: number;
  rotation: [number, number, number];
  angularVelocity: [number, number, number];
  frame: number;
};

// Mulberry32: the host's seeded random (Unity's own random sequence is not reproduced).
function createRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// pt_outside's two systems in their local space (particle units, Y up).
export class ArchiveViewerParticles {
  readonly tri: TriParticle[] = [];
  flareAge = 0;
  private emission = 0;
  private readonly random: () => number;

  constructor(seed = 1) {
    this.random = createRandom(seed);
  }

  private between(range: readonly [number, number]) {
    return range[0] + (range[1] - range[0]) * this.random();
  }

  step(deltaTime: number) {
    const c = ARCHIVE_VIEWER_BACKGROUND.tri;
    // Ageing and removal (dead particles swap with the last, as the particle buffer does).
    for (let i = 0; i < this.tri.length;) {
      const p = this.tri[i]!;
      p.age += deltaTime;
      if (p.age >= p.lifetime) {
        this.tri[i] = this.tri[this.tri.length - 1]!;
        this.tri.pop();
        continue;
      }
      p.x += p.vx * deltaTime;
      p.y += p.vy * deltaTime;
      for (let axis = 0; axis < 3; axis++) p.rotation[axis] += p.angularVelocity[axis]! * deltaTime;
      i++;
    }
    // Emission over time; a particle born inside the step moves for the rest of it.
    this.emission += c.rate * deltaTime;
    while (this.emission >= 1) {
      this.emission -= 1;
      const age = this.emission / c.rate;
      // Cone base point (annulus radius * [1 - thickness, 1], uniform in area) and its radial direction; the shape's
      // X -180 rotation mirrors Y.
      const inner = 1 - c.radiusThickness;
      const r = c.radius * Math.sqrt(inner * inner + (1 - inner * inner) * this.random());
      const angle = this.random() * Math.PI * 2;
      const dx = Math.cos(angle);
      const dy = -Math.sin(angle);
      const speed = this.between(c.speed);
      this.tri.push({
        x: dx * (r + speed * age),
        y: dy * (r + speed * age),
        vx: dx * speed,
        vy: dy * speed,
        startSize: this.between(c.size),
        lifetime: this.between(c.lifetime),
        age,
        rotation: [this.between(c.startRotation), this.between(c.startRotation), this.between(c.startRotation)],
        angularVelocity: [this.between(c.angularVelocityXY), this.between(c.angularVelocityXY), this.between(c.angularVelocityZ)],
        frame: frameOf(this.between(c.frameRange), c.tiles),
      });
    }
    // flare: one particle per loop, born at the loop start and living the whole loop.
    this.flareAge = (this.flareAge + deltaTime) % ARCHIVE_VIEWER_BACKGROUND.flare.duration;
  }

  // Prewarm: one loop of tri_02 before the first frame; the flare starts its loop at play.
  prewarm() {
    for (let t = 0; t < ARCHIVE_VIEWER_BACKGROUND.tri.duration; t += STEP) this.step(STEP);
    this.flareAge = 0;
  }
}

function officialMaterial(table: OfficialShaderTable, pass: OfficialPass, uniforms: Record<string, THREE.IUniform>) {
  const program = table.programs[selectOfficialVariant(pass, []).program];
  if (!program) throw new Error(`${table.shader}: program missing from the table`);
  const material = new THREE.RawShaderMaterial({
    name: table.shader,
    glslVersion: THREE.GLSL3,
    vertexShader: prepareUnityGlesStage(program.vertex),
    fragmentShader: prepareUnityGlesStage(program.fragment),
    uniforms,
  });
  applyOfficialPassState(material, table, pass, {
    float: (name) => (name === "unity_GUIZTestMode" ? 8 : name === "_ColorMask" ? 15 : null),
    color: () => null,
  });
  return material;
}

function firstPass(table: OfficialShaderTable, index = 0) {
  return selectOfficialSubShader(table, 300).passes[index]!;
}

function quadIndex(count: number) {
  const index: number[] = [];
  for (let i = 0; i < count; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 3, i * 4);
  return index;
}

// Sheet frame 0 is the top-left tile; rows run downwards. Returns the bottom-left UV of the tile.
function tileOrigin(frame: number, tiles: readonly [number, number]) {
  return [(frame % tiles[0]) / tiles[0], 1 - (Math.floor(frame / tiles[0]) + 1) / tiles[1]] as const;
}

const CORNERS = [[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5]] as const;

export type ArchiveViewerBackgroundTextures = { background: THREE.Texture; triangles: THREE.Texture; flare: THREE.Texture };

// Loads ui/archive-background/* from a runtime store (tools/content/extract-archive-background.py), with the import
// settings: bg_sekai clamp, no mipmaps; tex_sekai_v2_02 repeat with mipmaps; tex_transition_01 clamp, no mipmaps; all
// bilinear; raw values (gamma project).
export async function loadArchiveViewerBackgroundTextures(baseUrl: string): Promise<ArchiveViewerBackgroundTextures> {
  const loader = new THREE.TextureLoader();
  const load = async (name: string, wrap: THREE.Wrapping, mipmaps: boolean) => {
    const texture = await loader.loadAsync(new URL(`ui/archive-background/${name}`, baseUrl).toString());
    texture.colorSpace = THREE.NoColorSpace;
    texture.generateMipmaps = mipmaps;
    texture.minFilter = mipmaps ? THREE.LinearMipmapNearestFilter : THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = wrap;
    texture.needsUpdate = true;
    return texture;
  };
  const [background, triangles, flare] = await Promise.all([
    load("bg_sekai.png", THREE.ClampToEdgeWrapping, false),
    load("tex_sekai_v2_02.png", THREE.RepeatWrapping, true),
    load("tex_transition_01.png", THREE.ClampToEdgeWrapping, false),
  ]);
  return { background, triangles, flare };
}

export class ArchiveViewerBackground {
  readonly simulation: ArchiveViewerParticles;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  private readonly matrixVP = new THREE.Matrix4();
  private readonly screenParams = new THREE.Vector4();
  private readonly backgroundMesh: THREE.Mesh;
  private readonly backgroundPositions: THREE.BufferAttribute;
  private readonly triMesh: THREE.Mesh;
  private triPositions: THREE.BufferAttribute;
  private triColors: THREE.BufferAttribute;
  private triUVs: THREE.BufferAttribute;
  private readonly flareMesh: THREE.Mesh;
  private readonly flarePositions: THREE.BufferAttribute;
  private readonly flareColors: THREE.BufferAttribute;
  private readonly opaqueMesh: THREE.Mesh;
  private capacity: number;
  // BG: the white "fill" image under LoadingSekaiBG.
  underlayColor = new THREE.Color(1, 1, 1);

  constructor(private readonly textures: ArchiveViewerBackgroundTextures, seed = 1) {
    this.simulation = new ArchiveViewerParticles(seed);
    this.simulation.prewarm();
    const identity = () => ({ value: new THREE.Matrix4().elements });
    const clipRect = () => ({ value: new THREE.Vector4(-32767, -32767, 32767, 32767) });

    // background: RawImage quad.
    const backgroundGeometry = new THREE.BufferGeometry();
    this.backgroundPositions = new THREE.BufferAttribute(new Float32Array(12), 3);
    backgroundGeometry.setAttribute("in_POSITION0", this.backgroundPositions);
    backgroundGeometry.setAttribute("in_COLOR0", new THREE.BufferAttribute(new Uint8Array(16).fill(255), 4, true));
    backgroundGeometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 1, 1, 0]), 2));
    backgroundGeometry.setIndex(quadIndex(1));
    this.backgroundMesh = new THREE.Mesh(backgroundGeometry, officialMaterial(uiDefault as unknown as OfficialShaderTable, firstPass(uiDefault as unknown as OfficialShaderTable), {
      hlslcc_mtx4x4unity_ObjectToWorld: identity(),
      hlslcc_mtx4x4unity_MatrixVP: { value: this.matrixVP.elements },
      hlslcc_mtx4x4glstate_matrix_projection: { value: this.matrixVP.elements },
      _ScreenParams: { value: this.screenParams },
      _UIMaskSoftnessX: { value: 0 },
      _UIMaskSoftnessY: { value: 0 },
      _Color: { value: new THREE.Vector4(1, 1, 1, 1) },
      _TextureSampleAdd: { value: new THREE.Vector4(0, 0, 0, 0) },
      _MainTex_ST: { value: new THREE.Vector4(1, 1, 0, 0) },
      _ClipRect: clipRect(),
      _MainTex: { value: textures.background },
    }));

    // tri_02 (grown on demand).
    this.capacity = 64;
    const triGeometry = new THREE.BufferGeometry();
    this.triPositions = new THREE.BufferAttribute(new Float32Array(this.capacity * 12), 3);
    this.triColors = new THREE.BufferAttribute(new Uint8Array(this.capacity * 16), 4, true);
    this.triUVs = new THREE.BufferAttribute(new Float32Array(this.capacity * 8), 2);
    this.triMesh = new THREE.Mesh(triGeometry, officialMaterial(particlesUiDefault as unknown as OfficialShaderTable, firstPass(particlesUiDefault as unknown as OfficialShaderTable), {
      hlslcc_mtx4x4unity_ObjectToWorld: identity(),
      hlslcc_mtx4x4unity_MatrixVP: { value: this.matrixVP.elements },
      _Color: { value: new THREE.Vector4(1, 1, 1, 1) },
      _MainTex_ST: { value: new THREE.Vector4(1, 1, 0, 0) },
      _ClipRect: clipRect(),
      _MainTex: { value: textures.triangles },
    }));
    this.setTriAttributes();

    // flare. Pass 1 (LightMode SekaiUI) writes SV_Target0 only; pass 0 is the same program with two extra MRT outputs.
    const flareGeometry = new THREE.BufferGeometry();
    this.flarePositions = new THREE.BufferAttribute(new Float32Array(12), 3);
    this.flareColors = new THREE.BufferAttribute(new Uint8Array(16), 4, true);
    const [u0, v0] = tileOrigin(frameOf(ARCHIVE_VIEWER_BACKGROUND.flare.startFrame, ARCHIVE_VIEWER_BACKGROUND.flare.tiles), ARCHIVE_VIEWER_BACKGROUND.flare.tiles);
    const [tilesX, tilesY] = ARCHIVE_VIEWER_BACKGROUND.flare.tiles;
    flareGeometry.setAttribute("in_POSITION0", this.flarePositions);
    flareGeometry.setAttribute("in_COLOR0", this.flareColors);
    flareGeometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(new Float32Array(
      CORNERS.flatMap(([sx, sy]) => [u0 + (sx + 0.5) / tilesX, v0 + (sy + 0.5) / tilesY, 0]),
    ), 3));
    flareGeometry.setIndex(quadIndex(1));
    const additive = particlesUiAdditive as unknown as OfficialShaderTable;
    this.flareMesh = new THREE.Mesh(flareGeometry, officialMaterial(additive, firstPass(additive, 1), {
      hlslcc_mtx4x4unity_ObjectToWorld: identity(),
      hlslcc_mtx4x4unity_MatrixVP: { value: this.matrixVP.elements },
      _MainTex_ST: { value: new THREE.Vector4(1, 1, 0, 0) },
      _GlobalMipBias: { value: new THREE.Vector2(0, 0) },
      _MainTex: { value: textures.flare },
    }));

    // The game's screen has no alpha: the official programs blend alpha like colour, so after the background the
    // canvas alpha is set to 1 (colour kept) and later layers composite over an opaque screen.
    this.opaqueMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: "in vec3 position; void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: "precision mediump float; out vec4 color; void main() { color = vec4(0.0, 0.0, 0.0, 1.0); }",
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.ZeroFactor,
      depthTest: false,
      depthWrite: false,
    }));
    [this.backgroundMesh, this.triMesh, this.flareMesh, this.opaqueMesh].forEach((mesh, order) => {
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    });
  }

  private setTriAttributes() {
    const geometry = this.triMesh.geometry;
    geometry.setAttribute("in_POSITION0", this.triPositions);
    geometry.setAttribute("in_COLOR0", this.triColors);
    geometry.setAttribute("in_TEXCOORD0", this.triUVs);
    geometry.setIndex(quadIndex(this.capacity));
  }

  private ensureCapacity(count: number) {
    if (count <= this.capacity) return;
    while (this.capacity < count) this.capacity *= 2;
    const geometry = this.triMesh.geometry;
    geometry.dispose();
    this.triPositions = new THREE.BufferAttribute(new Float32Array(this.capacity * 12), 3);
    this.triColors = new THREE.BufferAttribute(new Uint8Array(this.capacity * 16), 4, true);
    this.triUVs = new THREE.BufferAttribute(new Float32Array(this.capacity * 8), 2);
    this.setTriAttributes();
  }

  step(deltaTime: number) {
    if (deltaTime > 0) this.simulation.step(deltaTime);
  }

  // Screen pixels (origin bottom left). centreX: the panel centre on screen (the character), default the screen centre.
  private layout(layout: CostumeShopViewerLayout, centreX: number) {
    const c = ARCHIVE_VIEWER_BACKGROUND;
    const pixelsPerUnit = layout.screenHeight / c.panelSize[1];
    const cy = layout.screenHeight * 0.5;

    const halfW = c.backgroundSize[0] * 0.5 * pixelsPerUnit;
    const halfH = c.backgroundSize[1] * 0.5 * pixelsPerUnit;
    (this.backgroundPositions.array as Float32Array).set(CORNERS.flatMap(([sx, sy]) => [centreX + sx * 2 * halfW, cy + sy * 2 * halfH, 0]));
    this.backgroundPositions.needsUpdate = true;

    const unit = c.particleScale * pixelsPerUnit;
    const tri = this.simulation.tri;
    this.ensureCapacity(tri.length);
    const positions = this.triPositions.array as Float32Array;
    const colors = this.triColors.array as Uint8Array;
    const uvs = this.triUVs.array as Float32Array;
    const [tilesX, tilesY] = c.tri.tiles;
    for (let i = 0; i < tri.length; i++) {
      const p = tri[i]!;
      const t = p.age / p.lifetime;
      const size = p.startSize * evaluateCurve(c.tri.sizeCurve, t) * unit;
      const px = centreX + p.x * unit;
      const py = cy + p.y * unit;
      // Euler Z, X, Y (Z clockwise on screen); the orthographic view drops the depth.
      const [rx, ry, rz] = p.rotation;
      const cz = Math.cos(-rz), sz = Math.sin(-rz), cx = Math.cos(rx), sx = Math.sin(rx), cyaw = Math.cos(ry), syaw = Math.sin(ry);
      const alpha = Math.round(evaluateAlpha(c.tri.alphaKeys, t) * 255);
      const [u0, v0] = tileOrigin(p.frame, c.tri.tiles);
      for (let k = 0; k < 4; k++) {
        const [qx, qy] = CORNERS[k]!;
        const zx = qx * cz - qy * sz;
        const zy = qx * sz + qy * cz;
        const xy = zy * cx;
        const xz = zy * sx;
        const yx = zx * cyaw + xz * syaw;
        const v = i * 4 + k;
        positions[v * 3] = px + yx * size;
        positions[v * 3 + 1] = py + xy * size;
        positions[v * 3 + 2] = 0;
        colors.set([255, 255, 255, alpha], v * 4);
        uvs[v * 2] = u0 + (qx + 0.5) / tilesX;
        uvs[v * 2 + 1] = v0 + (qy + 0.5) / tilesY;
      }
    }
    this.triMesh.geometry.setDrawRange(0, tri.length * 6);
    this.triPositions.needsUpdate = true;
    this.triColors.needsUpdate = true;
    this.triUVs.needsUpdate = true;

    const f = c.flare;
    const ft = this.simulation.flareAge / f.lifetime;
    const flareSize = f.size * f.sizeMultiplier * evaluateCurve(f.sizeCurve, ft) * unit;
    const fx = centreX + f.offset[0] * unit;
    const fy = cy + f.offset[1] * unit;
    (this.flarePositions.array as Float32Array).set(CORNERS.flatMap(([qx, qy]) => [fx + qx * flareSize, fy + qy * flareSize, 0]));
    this.flarePositions.needsUpdate = true;
    const flareColor = [...f.color.map((channel) => Math.round(channel * 255)), Math.round(evaluateAlpha(f.alphaKeys, ft) * 255)];
    for (let k = 0; k < 4; k++) (this.flareColors.array as Uint8Array).set(flareColor, k * 4);
    this.flareColors.needsUpdate = true;
  }

  // Clears the bound framebuffer to the underlay colour and draws the background over it.
  // target: where to draw (the screen by default; an off-screen image for a capture).
  render(
    renderer: THREE.WebGLRenderer,
    layout: CostumeShopViewerLayout,
    centreX = layout.screenWidth * 0.5,
    target: THREE.WebGLRenderTarget | null = null
  ) {
    this.matrixVP.makeOrthographic(0, layout.screenWidth, layout.screenHeight, 0, -1, 1);
    this.screenParams.set(layout.screenWidth, layout.screenHeight, 1 + 1 / layout.screenWidth, 1 + 1 / layout.screenHeight);
    this.layout(layout, centreX);
    const clearColor = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(target);
    renderer.setClearColor(this.underlayColor, 1);
    renderer.clear(true, true, true);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
    renderer.setClearColor(clearColor, clearAlpha);
  }

  dispose() {
    for (const mesh of [this.backgroundMesh, this.triMesh, this.flareMesh, this.opaqueMesh]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    for (const texture of Object.values(this.textures)) texture.dispose();
  }
}
