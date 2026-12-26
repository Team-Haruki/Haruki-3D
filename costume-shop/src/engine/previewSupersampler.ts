import * as THREE from "three";

// The "costume-viewer" studio texture, supersampled: the studio camera renders into a square target SUPERSAMPLE times
// the ModelTexture's device pixels (the game's is a fixed 1024 x 1024 RenderTexture that its RawImage scales
// bilinearly), which a box filter brings down to exactly those pixels; the viewer's RawImages then draw it 1:1. Camera,
// field of view and framing are the game's, and the outline is a world-space hull, so the picture keeps the game's
// proportions and only resamples better.

const SUPERSAMPLE = 2;
const MAX_TARGET_EDGE = 2048;

export type StudioSupersamplePlan = {
  // The square ModelTexture in device pixels, and the supersampled studio target.
  side: number;
  targetSide: number;
  // Target texels per output pixel (2, less when MAX_TARGET_EDGE caps the target).
  footprint: number;
};

/** The studio target for a ModelTexture `side` device pixels square (the target at most `maxEdge`). */
export function planStudioSupersample(side: number, maxEdge = MAX_TARGET_EDGE): StudioSupersamplePlan {
  const out = Math.max(1, Math.round(side));
  const targetSide = Math.max(1, Math.min(maxEdge, out * SUPERSAMPLE));
  return { side: out, targetSide, footprint: targetSide / out };
}

const VERTEX = /* glsl */ `
in vec2 position;
out vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

// Four bilinear taps a quarter footprint from the output pixel's centre: for a footprint of 2 each tap lands on one
// texel and the four average its 2 x 2 block (an exact box filter); a smaller footprint blends neighbours in
// proportion. The studio texture is premultiplied (clear (0, 0, 0, 0), UI/Default blends One OneMinusSrcAlpha), so
// averaging it is exact.
const FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D source;
uniform vec2 texel;
uniform float footprint;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 d = texel * footprint * 0.25;
  outColor = 0.25 * (
    texture(source, vUv + vec2(-d.x, -d.y)) +
    texture(source, vUv + vec2(d.x, -d.y)) +
    texture(source, vUv + vec2(-d.x, d.y)) +
    texture(source, vUv + vec2(d.x, d.y)));
}`;

function squareTarget(depth: boolean) {
  return new THREE.WebGLRenderTarget(1, 1, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: depth,
    stencilBuffer: depth,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    // Bilinear like the game's RenderTexture; clamped (the game's repeats, but its edges are the clear colour either way).
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    colorSpace: THREE.NoColorSpace,
  });
}

export class StudioSupersampler {
  // The studio camera renders here (with depth and stencil, like the game's RenderTexture).
  readonly studioTarget = squareTarget(true);
  // The ModelTexture's pixels, for the RawImages.
  readonly output = squareTarget(false);
  private plan: StudioSupersamplePlan | null = null;
  private readonly material: THREE.RawShaderMaterial;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor() {
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        source: { value: this.studioTarget.texture },
        texel: { value: new THREE.Vector2(1, 1) },
        footprint: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const quad = new THREE.Mesh(geometry, this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** Sizes both targets for a ModelTexture `side` device pixels square (the studio target at most `maxEdge`). */
  resize(side: number, maxEdge?: number): StudioSupersamplePlan {
    const plan = planStudioSupersample(side, maxEdge);
    if (this.plan?.targetSide !== plan.targetSide) this.studioTarget.setSize(plan.targetSide, plan.targetSide);
    if (this.plan?.side !== plan.side) this.output.setSize(plan.side, plan.side);
    this.plan = plan;
    (this.material.uniforms.texel.value as THREE.Vector2).set(1 / plan.targetSide, 1 / plan.targetSide);
    this.material.uniforms.footprint.value = plan.footprint;
    return plan;
  }

  /** Box-filters the studio target down into `output`. */
  downsample(renderer: THREE.WebGLRenderer) {
    const autoClear = renderer.autoClear;
    renderer.setRenderTarget(this.output);
    renderer.autoClear = true;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.studioTarget.dispose();
    this.output.dispose();
    this.material.dispose();
    for (const child of this.scene.children) (child as THREE.Mesh).geometry.dispose();
  }
}
