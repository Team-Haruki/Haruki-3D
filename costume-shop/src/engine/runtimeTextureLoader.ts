import * as THREE from "three";
import { originalTextureCapabilities, originalTextureSource } from "../unity/originalTextures";

export class RuntimeTextureLoader {
  private readonly imageLoader = new THREE.TextureLoader();

  constructor(renderer: THREE.WebGLRenderer) {
    // The bundles' textures: ASTC is uploaded compressed when the context supports it.
    originalTextureSource(originalTextureCapabilities(renderer));
  }

  loadAsync(url: string): Promise<THREE.Texture> {
    return url.startsWith("original:") ? originalTextureSource().loadAsync(url) : this.imageLoader.loadAsync(url);
  }
}
