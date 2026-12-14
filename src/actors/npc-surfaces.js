import * as THREE from 'three';

// Seamless 128px material tiles shared by every wardrobe instance. Authored
// procedurally so accessories never rely on network images or a canvas.
// Albedo is sRGB; normal/roughness data remain linear.
const surfaces = new Map();
const SIZE = 128, TAU = Math.PI * 2;
const byte = value => Math.round(THREE.MathUtils.clamp(value, 0, 1) * 255);
function hash2(x, y, s) {
  let h = Math.imul(x + s, 374761393) + Math.imul(y + s, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export function npcSurfaceTextures(kind = 'cloth') {
  if (surfaces.has(kind)) return surfaces.get(kind);
  const height = new Float32Array(SIZE * SIZE), albedo = new Uint8Array(SIZE * SIZE * 4);
  const normals = new Uint8Array(albedo.length), roughness = new Uint8Array(albedo.length);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x, u = x / SIZE * TAU, v = y / SIZE * TAU;
    const rnd = hash2(x, y, 71) - 0.5;
    const grain = Math.sin(u * 11 + Math.cos(v * 7)) * Math.cos(v * 13 - Math.sin(u * 5));
    const finePore = Math.sin(u * 29 + Math.cos(v * 23)) * Math.cos(v * 31 - Math.sin(u * 19));
    // Crisp twill cross-weave for garments
    const twill = Math.sin((u + v) * 24) * 0.55 + Math.sin(u * 32) * Math.sin(v * 32) * 0.45;
    // Pebble grain for full-grain leather
    const pebble = Math.sin(u * 14 + Math.sin(v * 9) * 0.8) * Math.cos(v * 14 + Math.cos(u * 11) * 0.8);
    // Anisotropic multi-frequency vertical strands for hair
    const strand = Math.sin(u * 42 + Math.sin(v * 2) * 0.7) * 0.65 + Math.sin(u * 84 + Math.cos(v * 3) * 0.4) * 0.35;

    height[i] = kind === 'skin' ? (finePore * 0.032 + grain * 0.022 + rnd * 0.018)
      : kind === 'hair' ? (strand * 0.24 + grain * 0.02)
      : kind === 'leather' ? (pebble * 0.14 + grain * 0.05 + rnd * 0.03)
      : kind === 'metal' ? (Math.sin(v * 48) * 0.038 + rnd * 0.02)
      : (twill * 0.17 + grain * 0.035 + rnd * 0.025);
    const shade = .92 + height[i] * (kind === 'hair' ? .26 : kind === 'leather' ? .14 : .12);
    const r = (kind === 'skin' ? 0.78 : kind === 'hair' ? 0.62 : 0.86) + height[i] * .28;
    albedo.set([byte(shade), byte(shade), byte(shade), 255], i * 4);
    roughness.set([byte(r), byte(r), byte(r), 255], i * 4);
  }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const at = (a, b) => height[((b + SIZE) % SIZE) * SIZE + ((a + SIZE) % SIZE)];
    const gain = kind === 'hair' ? 1.05 : kind === 'leather' ? 0.95 : 0.88;
    const n = new THREE.Vector3((at(x - 1, y) - at(x + 1, y)) * gain, (at(x, y - 1) - at(x, y + 1)) * gain, 1).normalize();
    normals.set([byte(n.x * .5 + .5), byte(n.y * .5 + .5), byte(n.z * .5 + .5), 255], (y * SIZE + x) * 4);
  }
  const texture = (data, suffix, isColor = false) => {
    const map = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
    map.name = `NPC_${kind}_${suffix}`;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true; map.anisotropy = 4;
    map.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    map.needsUpdate = true; return map;
  };
  const maps = { map: texture(albedo, 'albedo', true), normalMap: texture(normals, 'normal'), roughnessMap: texture(roughness, 'roughness') };
  surfaces.set(kind, maps); return maps;
}

export function npcSurfaceMaterial(color, kind = 'cloth', options = {}) {
  const material = new THREE.MeshStandardMaterial({ color, ...npcSurfaceTextures(kind),
    roughness: kind === 'hair' ? .56 : kind === 'leather' ? .48 : kind === 'metal' ? .36 : .88,
    metalness: kind === 'metal' ? .78 : 0, normalScale: new THREE.Vector2(.38, .38), ...options });
  material.name = `Wardrobe_${kind}`;
  material.userData.surface = kind;
  if (kind === 'cloth' || kind === 'hair') {
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        float _nv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        ${kind === 'cloth'
          ? 'float _sheen = pow(max(1.0 - _nv, 1e-4), 3.2) * 0.22; reflectedLight.indirectDiffuse += diffuseColor.rgb * _sheen;'
          : 'float _hairRim = pow(max(1.0 - _nv, 1e-4), 2.6) * 0.24; reflectedLight.indirectSpecular += mix(diffuseColor.rgb, vec3(0.95, 0.90, 0.85), 0.35) * _hairRim;'}`);
    };
    material.customProgramCacheKey = () => `wardrobe-sheen-${kind}-v1`;
  }
  return material;
}
