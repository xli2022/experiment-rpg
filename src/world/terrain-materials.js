import * as THREE from 'three';

// Eight metres repeats cleanly across chunks, paths and differently sized beds.
// Diffuse variation supplies detail without high-frequency specular/bump flashes.
export const TERRAIN_TILE_METRES = 8;
export const TERRAIN_TEXTURE_SIZE = 256;

const fract = value => value - Math.floor(value);
function noise(x, y, seed) {
  let hash = Math.imul(x + seed, 374761393) + Math.imul(y + seed, 668265263);
  hash = Math.imul(hash ^ hash >>> 13, 1274126177);
  return ((hash ^ hash >>> 16) >>> 0) / 4294967295;
}
function smoothNoise(x, y, cells, seed) {
  const px = x * cells, py = y * cells, ix = Math.floor(px), iy = Math.floor(py);
  const sx = fract(px) ** 2 * (3 - 2 * fract(px)), sy = fract(py) ** 2 * (3 - 2 * fract(py));
  const a = noise(ix % cells, iy % cells, seed), b = noise((ix + 1) % cells, iy % cells, seed);
  const c = noise(ix % cells, (iy + 1) % cells, seed), d = noise((ix + 1) % cells, (iy + 1) % cells, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

export function createTerrainTexture(kind, anisotropy = 4) {
  if (!['paving', 'grass', 'soil'].includes(kind)) throw new Error(`Unknown terrain surface: ${kind}`);
  const size = TERRAIN_TEXTURE_SIZE, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const grain = noise(x, y, 23) - .5;
    const broad = smoothNoise(x / size, y / size, 8, 11) - .5;
    const fine = smoothNoise(x / size, y / size, 32, 17) - .5;
    let value;
    if (kind === 'paving') {
      // Long staggered pavers, eased edges, and individually weathered faces.
      const row = Math.floor(y / 16), u = (x + row % 2 * 16) % size;
      const slab = noise(Math.floor(u / 32), row, 5) - .5;
      const edge = Math.min(y % 16, u % 32);
      value = Math.max(160, (edge === 0 ? 177 : edge === 1 ? 236 : 218)
        + slab * 26 + grain * 22 + broad * 18 + fine * 21);
    } else if (kind === 'grass') {
      value = 215 + broad * 38 + fine * 21 + grain * 9;
    } else {
      value = 213 + broad * 23 + fine * 18 + grain * 22;
    }
    const index = (y * size + x) * 4;
    data[index] = data[index + 1] = data[index + 2] = Math.min(255, Math.round(value));
    data[index + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.name = `terrain-${kind}`;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.max(1, Math.min(4, anisotropy));
  texture.needsUpdate = true;
  return texture;
}

export function createTerrainMaterials({ anisotropy = 4, vertexColors = false } = {}) {
  return Object.fromEntries(['paving', 'grass', 'soil'].map(kind => {
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff, map: createTerrainTexture(kind, anisotropy),
      vertexColors, roughness: 1, metalness: 0,
    });
    material.name = `terrain-${kind}`;
    material.userData.terrainSurface = kind;
    const wetness = { value: 0 };
    if (kind === 'paving') material.userData.wetnessUniform = wetness;
    material.onBeforeCompile = shader => {
      // Project onto the dominant plane so the sides of raised footways
      // have actual joints instead of vertical streaks.
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
        vec4 terrainWorld = vec4(transformed, 1.0);
        vec3 terrainNormal = objectNormal;
        #ifdef USE_INSTANCING
          terrainWorld = instanceMatrix * terrainWorld;
          terrainNormal = mat3(instanceMatrix) * terrainNormal;
        #endif
        terrainWorld = modelMatrix * terrainWorld;
        vec3 axis = abs(normalize(mat3(modelMatrix) * terrainNormal));
        vMapUv = axis.y > .6 ? terrainWorld.xz / ${TERRAIN_TILE_METRES.toFixed(1)}
          : (axis.x > axis.z ? terrainWorld.zy : terrainWorld.xy) / ${TERRAIN_TILE_METRES.toFixed(1)};
        #include <project_vertex>`);
      if (kind !== 'paving' || !shader.fragmentShader) return;
      shader.uniforms.uPavingWetness = wetness;
      shader.fragmentShader = 'uniform float uPavingWetness;\n' + shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          // Sample the pavers at a different scale for aggregate and damp
          // patches. Tile-local grout lines remain matte even in the rain.
          float textureValue = sampledDiffuseColor.r;
          float grains = texture2D(map, vMapUv * 5.31).r;
          float patches = texture2D(map, vMapUv * .29 + .13).r;
          float seal = smoothstep(.33, .64, textureValue) * smoothstep(.39, .75, patches);
          float damp = seal * uPavingWetness;
          diffuseColor.rgb *= (.7 + grains * .42) * (1.0 - .52 * damp);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = clamp(.79 - .28 * seal - damp * .49 + (grains - .65) * .36, .1, .9);`)
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>
          #ifndef TONE_MAPPING
            float fresnel = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
            gl_FragColor.a = 1.0 - damp * (.29 + .63 * fresnel);
          #endif`);
    };
    material.customProgramCacheKey = () => 'terrain-world-metres-v2-' + kind;
    return [kind, material];
  }));
}
