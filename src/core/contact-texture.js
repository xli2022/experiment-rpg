import * as THREE from 'three';

const TEXTURE_SIZE = 32;

export function softShadowTexture() {
  const data = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * 4);
  for (let z = 0; z < TEXTURE_SIZE; z++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      const dx = (x + .5) / TEXTURE_SIZE * 2 - 1;
      const dz = (z + .5) / TEXTURE_SIZE * 2 - 1;
      const falloff = Math.max(0, 1 - dx * dx - dz * dz);
      const offset = (z * TEXTURE_SIZE + x) * 4;
      data[offset + 3] = Math.round(255 * falloff * falloff);
    }
  }
  const texture = new THREE.DataTexture(data, TEXTURE_SIZE, TEXTURE_SIZE);
  texture.name = 'Soft contact shadow';
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
