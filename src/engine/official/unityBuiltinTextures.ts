// Textures the official character programs read besides the material's own: the game's BayerMatrix (Resources
// Core/VirtualLive/Avatar/BayerMatrix, set by CharacterModel.SetupDitherTexture) and Unity's default textures bound for
// a null / unset texture property. Pixel rows are stored bottom-first, as Unity uploads them (flipY false).

import * as THREE from "three";

// 7.0.0 APK Data/08cf04463e1e849379b467de5374a9e7: Texture2D "BayerMatrix", 4x4 R8 (format 63), point filter,
// repeat wrap, one mip.
const BAYER_MATRIX = new Uint8Array([165, 105, 150, 90, 45, 225, 30, 210, 135, 75, 180, 120, 15, 195, 60, 240]);

let bayerMatrix: THREE.DataTexture | null = null;

export function getBayerMatrixTexture() {
  if (!bayerMatrix) {
    const texture = new THREE.DataTexture(BAYER_MATRIX, 4, 4, THREE.RedFormat, THREE.UnsignedByteType);
    texture.name = "BayerMatrix";
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.generateMipmaps = false;
    texture.flipY = false;
    texture.unpackAlignment = 1;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    bayerMatrix = texture;
  }
  return bayerMatrix;
}

// Unity's built-in default textures for texture property defaults ("white", "black", "gray", "bump", "red").
const DEFAULT_COLORS: Record<string, [number, number, number, number]> = {
  white: [255, 255, 255, 255],
  black: [0, 0, 0, 0],
  gray: [128, 128, 128, 128],
  grey: [128, 128, 128, 128],
  bump: [128, 128, 255, 128],
  red: [255, 0, 0, 0],
};

const defaults = new Map<string, THREE.DataTexture>();
const cubeDefaults = new Map<string, THREE.CubeTexture>();

export function getUnityDefaultCube(name: string) {
  const key = name || "black";
  let cube = cubeDefaults.get(key);
  if (!cube) {
    cube = new THREE.CubeTexture(Array.from({ length: 6 }, () => getUnityDefaultTexture(key)));
    cube.generateMipmaps = false;
    cube.minFilter = THREE.LinearFilter;
    cube.needsUpdate = true;
    cubeDefaults.set(key, cube);
  }
  return cube;
}

export function getUnityDefaultTexture(name: string) {
  const key = (name || "gray").toLowerCase();
  const color = DEFAULT_COLORS[key];
  if (!color) {
    throw new Error(`unknown Unity default texture "${name}"`);
  }
  let texture = defaults.get(key);
  if (!texture) {
    texture = new THREE.DataTexture(new Uint8Array(color), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.name = `unity_default_${key}`;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    defaults.set(key, texture);
  }
  return texture;
}
