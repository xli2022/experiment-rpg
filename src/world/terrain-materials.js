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
      // Long staggered granite/concrete pavers with recessed mortar joints, beveled edges & weathered faces.
      const row = Math.floor(y / 16), u = (x + row % 2 * 16) % size;
      const slab = noise(Math.floor(u / 32), row, 5) - .5;
      const edgeY = Math.min(y % 16, 15 - (y % 16));
      const edgeX = Math.min(u % 32, 31 - (u % 32));
      const edge = Math.min(edgeY, edgeX);
      const bevel = edge === 0 ? 164 : edge === 1 ? 238 : 219;
      value = Math.max(160, bevel + slab * 30 + grain * 24 + broad * 18 + fine * 22);
    } else if (kind === 'grass') {
      const tuft = smoothNoise(x / size, y / size, 64, 41) - .5;
      value = Math.max(162, 214 + broad * 38 + fine * 24 + tuft * 18 + grain * 12);
    } else {
      const pebble = smoothNoise(x / size, y / size, 48, 53) - .5;
      value = Math.max(162, 212 + broad * 26 + fine * 20 + pebble * 18 + grain * 22);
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
    const rain = { value: 0 };
    const time = { value: 0 };
    if (kind === 'paving') {
      material.userData.wetnessUniform = wetness;
      material.userData.rainUniform = rain;
      material.userData.timeUniform = time;
    }
    material.onBeforeCompile = shader => {
      // Project onto the dominant plane so the sides of raised footways
      // have actual joints instead of vertical streaks.
      shader.vertexShader = 'varying vec3 vTerrainWorld;\nvarying vec3 vTerrainNormal;\n' + shader.vertexShader
        .replace('#include <project_vertex>', `
          vec4 terrainWorld = vec4(transformed, 1.0);
          vec3 terrainNormal = objectNormal;
          #ifdef USE_INSTANCING
            terrainWorld = instanceMatrix * terrainWorld;
            terrainNormal = mat3(instanceMatrix) * terrainNormal;
          #endif
          terrainWorld = modelMatrix * terrainWorld;
          vec3 worldNorm = normalize(mat3(modelMatrix) * terrainNormal);
          vec3 axis = abs(worldNorm);
          vMapUv = axis.y > .6 ? terrainWorld.xz / ${TERRAIN_TILE_METRES.toFixed(1)}
            : (axis.x > axis.z ? terrainWorld.zy : terrainWorld.xy) / ${TERRAIN_TILE_METRES.toFixed(1)};
          vTerrainWorld = terrainWorld.xyz;
          vTerrainNormal = worldNorm;
          #include <project_vertex>`);
      if (!shader.fragmentShader) return;
      if (kind === 'paving') {
        shader.uniforms.uPavingWetness = wetness;
        shader.uniforms.uPavingRain = rain;
        shader.uniforms.uPavingTime = time;
        shader.fragmentShader = `
          varying vec3 vTerrainWorld;
          varying vec3 vTerrainNormal;
          uniform float uPavingWetness, uPavingRain, uPavingTime;
          float pavHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }
          float pavNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(pavHash(i), pavHash(i + vec2(1.0, 0.0)), f.x),
              mix(pavHash(i + vec2(0.0, 1.0)), pavHash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }
          vec2 pavRainRipple(vec2 wp, float t) {
            vec2 cell = floor(wp * 1.45), f = fract(wp * 1.45) - 0.5;
            float h = pavHash(cell);
            float phase = fract(t * (0.72 + h * 0.45) + h * 7.13);
            vec2 center = (vec2(pavHash(cell + 13.7), pavHash(cell + 41.3)) - 0.5) * 0.48;
            vec2 d = f - center;
            float dist = length(d);
            float ring = sin((dist - phase * 0.46) * 44.0) * exp(-abs(dist - phase * 0.46) * 16.0);
            float env = (1.0 - phase) * smoothstep(0.0, 0.08, phase) * step(dist, 0.48);
            return (dist > 0.002 ? d / dist : vec2(0.0)) * ring * env;
          }
        ` + shader.fragmentShader
          .replace('#include <map_fragment>', `#include <map_fragment>
            // Multi-scale stone mineral variation, world-space patina, grout AO & capillary wet rims.
            float textureValue = sampledDiffuseColor.r;
            float grains = texture2D(map, vMapUv * 5.31).r;
            float patches = texture2D(map, vMapUv * .29 + .13).r;
            float macroPatina = pavNoise(vTerrainWorld.xz * 0.055) * 0.65 + pavNoise(vTerrainWorld.xz * 0.17 + 4.3) * 0.35;
            vec2 paverGrid = vec2(vMapUv.x * 8.0, vMapUv.y * 16.0);
            paverGrid.x += mod(floor(paverGrid.y), 2.0) * 0.5;
            vec2 paverCell = floor(paverGrid);
            vec2 paverF = fract(paverGrid);
            float paverTone = pavHash(paverCell) - 0.5;
            // Subtle warm/cool granite mineral tint variation per stone slab
            vec3 slabTint = vec3(1.0 + paverTone * 0.08, 1.0 + paverTone * 0.05, 1.0 - paverTone * 0.05);
            vec2 jointDist = min(paverF, 1.0 - paverF);
            float jointMask = 1.0 - smoothstep(0.012, 0.042, min(jointDist.x * 2.0, jointDist.y));
            float lawn = 0.0, yard = 0.0;
            #ifdef CITY_PAVING
              vec2 groundUv = (vTerrainWorld.xz - uCityOrigin) / CITY_PAVING;
              float edgeFade = 1.0 - smoothstep(0.35, 0.49, max(abs(groundUv.x), abs(groundUv.y)));
              vec2 cover = textureLod(uCityShade, groundUv + 0.5, 1.0).ba;
              float paved = smoothstep(0.17, 0.76, cover.x + (pavNoise(vTerrainWorld.xz * .74) - .5) * .41);
              lawn = (1.0 - paved) * edgeFade;
              yard = cover.y * edgeFade * paved;
              // Open ground beyond the streets and building aprons. Use the
              // same grass as the tree beds, broken up with drier patches.
              vec2 grassUv = vMapUv + vec2(macroPatina, pavNoise(vTerrainWorld.xz * .12)) * .62;
              float turf = texture2D(uCityGrass, grassUv * 1.6).r;
              float aggregate = texture2D(uCityGrass, grassUv * 5.7).r;
              vec3 sod = mix(vec3(.071, .142, .067), vec3(.31, .285, .125),
                smoothstep(.28, .84, macroPatina + .35 * (turf - .6)));
              diffuseColor.rgb = mix(diffuseColor.rgb, sod * turf * (0.84 + aggregate * .47), lawn);
              // Large saw-cut concrete pours at freight sheds.
              vec2 joints = abs(fract(vTerrainWorld.xz / 5.0) - .5);
              float cut = smoothstep(.489, .5, max(joints.x, joints.y));
              vec3 slab = vec3(.156,.153,.141) * (.62 + macroPatina * .48 + aggregate * .28 - .23 * cut);
              diffuseColor.rgb = mix(diffuseColor.rgb, slab, yard);
              jointMask *= 1.0 - lawn - yard;
              grains = mix(grains, aggregate, lawn + yard);
              patches = mix(patches, turf, lawn + yard);
              textureValue = mix(textureValue, turf, lawn + yard);
              slabTint = mix(slabTint, vec3(1.0), lawn + yard);
            #endif
            float seal = smoothstep(.34, .65, textureValue) * smoothstep(.36, .74, patches);
            float puddleNoise = pavNoise(vTerrainWorld.xz * 0.19 + 2.1) * 0.6 + patches * 0.4;
            float puddle = smoothstep(0.46, 0.72, puddleNoise) * smoothstep(0.32, 0.92, uPavingWetness) * (1.0 - jointMask * 0.75) * (1.0 - lawn);
            float dampRim = smoothstep(0.35, 0.52, puddleNoise) * uPavingWetness * (1.0 - lawn);
            float damp = clamp(seal * uPavingWetness * 0.78 + puddle * 0.65, 0.0, 1.0) * (1.0 - lawn);
            diffuseColor.rgb *= slabTint * (0.72 + grains * 0.36 + (macroPatina - 0.5) * 0.14)
              * (1.0 - jointMask * 0.24) * (1.0 - 0.26 * dampRim - 0.32 * puddle);`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            float dryRough = clamp(0.84 - 0.16 * seal + (grains - 0.6) * 0.26 + jointMask * 0.16, 0.55, 0.96);
            float wetRough = clamp(0.48 - 0.22 * dampRim - 0.38 * puddle + jointMask * 0.28, 0.06, 0.92);
            roughnessFactor = mix(dryRough, wetRough, smoothstep(0.05, 0.9, uPavingWetness) * (1.0 - lawn));`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            // Analytic stone-paver bevels, per-slab micro-tilt & raindrop puddle ripples (no extra normalMap texture!)
            vec2 uvFoot = fwidth(vMapUv);
            float bumpFade = 1.0 - smoothstep(0.02, 0.16, max(uvFoot.x, uvFoot.y));
            if (bumpFade > 0.01 && abs(vTerrainNormal.y) > 0.6) {
              vec2 bevelGrad = vec2(
                1.0 - smoothstep(0.01, 0.06, paverF.x) - smoothstep(0.94, 0.99, paverF.x),
                1.0 - smoothstep(0.015, 0.08, paverF.y) - smoothstep(0.92, 0.985, paverF.y)
              ) * 0.18 * (1.0 - yard - lawn);
              // Individual stone pavers settle at tiny micro-angles so reflections break organically across tiles
              vec2 slabTilt = (vec2(pavHash(paverCell + 19.3), pavHash(paverCell + 73.1)) - 0.5) * 0.045;
              float microH = texture2D(map, vMapUv * 4.5).r;
              vec2 grainGrad = vec2(dFdx(microH), dFdy(microH)) * 1.6;
              vec2 pert = (bevelGrad + (slabTilt + grainGrad) * (1.0 - lawn - yard)) * (1.0 - puddle * 0.85);
              if (uPavingRain > 0.05 && puddle > 0.05) {
                float pRipDist = 1.0 - smoothstep(8.0, 24.0, length(cameraPosition - vTerrainWorld));
                if (pRipDist > 0.01) {
                  vec2 rip = pavRainRipple(vTerrainWorld.xz, uPavingTime) + pavRainRipple(vTerrainWorld.xz * 1.37 + 9.4, uPavingTime * 1.15);
                  pert += rip * 0.11 * uPavingRain * puddle * pRipDist;
                }
              }
              vec3 worldPert = normalize(vec3(pert.x * bumpFade, 1.0, pert.y * bumpFade));
              vec3 viewPert = normalize((viewMatrix * vec4(worldPert, 0.0)).xyz);
              normal = normalize(mix(normal, viewPert, 0.55 * bumpFade));
            }`)
          .replace('#include <opaque_fragment>', `#include <opaque_fragment>
            #ifndef TONE_MAPPING
              float fresnel = pow(max(1.0 - saturate(dot(normal, normalize(vViewPosition))), 1e-4), 3.2);
              float ssrWeight = clamp(damp * 0.42 + puddle * 0.72, 0.0, 1.0);
              gl_FragColor.a = 1.0 - ssrWeight * (.16 + .68 * fresnel) * smoothstep(0.08, 0.85, uPavingWetness);
            #endif`);
      } else if (kind === 'grass' || kind === 'soil') {
        if (kind === 'grass') {
          // Feather the planted area into the surrounding terrain. Leave
          // the more irregular boundary in the grass texture itself.
          shader.vertexShader = 'varying vec2 vBed;\n' + shader.vertexShader
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBed = position.xz;');
          shader.fragmentShader = 'varying vec2 vBed;\n' + shader.fragmentShader
            .replace('#include <color_fragment>', `#include <color_fragment>
              float edge = length(vBed) + .23 * (fineDetail - .68);
              diffuseColor.a *= .88 * (1.0 - smoothstep(.10, .49, edge));`);
        }
        shader.fragmentShader = `
          varying vec3 vTerrainWorld;
          varying vec3 vTerrainNormal;
        ` + shader.fragmentShader
          .replace('#include <map_fragment>', `#include <map_fragment>
            float fineDetail = texture2D(map, vMapUv * 3.8).r;
            float macroPatch = texture2D(map, vMapUv * 0.23 + 0.17).r;
            ${kind === 'grass'
              ? 'vec3 mossTint = mix(vec3(0.84, 0.94, 0.78), vec3(1.12, 1.05, 0.86), smoothstep(0.72, 0.94, macroPatch)); diffuseColor.rgb *= mossTint * (0.76 + fineDetail * 0.34);'
              : 'diffuseColor.rgb *= (0.74 + fineDetail * 0.36) * (0.86 + macroPatch * 0.22);'}`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            float tH = texture2D(map, vMapUv * 3.2).r;
            vec3 tGrad = vec3(dFdx(tH), 0.0, dFdy(tH)) * 1.4;
            normal = normalize(normal + tGrad);`);
      }
    };
    material.customProgramCacheKey = () => 'terrain-world-metres-v3-' + kind;
    return [kind, material];
  }));
}
