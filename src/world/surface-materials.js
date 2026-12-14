import * as THREE from 'three';

const fract = value => value - Math.floor(value);

function hash2(x, y, seed) {
  let h = Math.imul(x + seed, 374761393) + Math.imul(y + seed, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function tileNoise(x, y, cells, seed) {
  const px = x * cells, py = y * cells;
  const ix = Math.floor(px), iy = Math.floor(py);
  const fx = fract(px), fy = fract(py);
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % cells) + cells) % cells, x1 = (x0 + 1) % cells;
  const y0 = ((iy % cells) + cells) % cells, y1 = (y0 + 1) % cells;
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function fbmTile(u, v, baseCells, octaves, seed) {
  let sum = 0, amp = 0.5, norm = 0, cells = baseCells;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, cells, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    cells *= 2;
  }
  return sum / norm;
}

function makeDataTexture(data, width, height, { srgb = false, repeat = true, anisotropy = 4, name = '' } = {}) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.name = name;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function normalMapFromHeight(heights, size, strength = 2.0, name = '') {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size, yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size, xp = (x + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const at = (y * size + x) * 4;
      data[at] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      data[at + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      data[at + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      data[at + 3] = 255;
    }
  }
  return makeDataTexture(data, size, size, { srgb: false, name });
}

function patchWorldProjection(material, scale, { includeNormal = true, includeRoughness = true, includeMetalness = false, worldVarying = null } = {}) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.() ?? '';
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    if (worldVarying) {
      shader.vertexShader = `varying vec3 ${worldVarying};\n${shader.vertexShader}`;
    }
    const uvSets = ['#ifdef USE_MAP\n  vMapUv = _worldUv;\n#endif'];
    if (includeNormal) uvSets.push('#ifdef USE_NORMALMAP\n  vNormalMapUv = _worldUv;\n#endif');
    if (includeRoughness) uvSets.push('#ifdef USE_ROUGHNESSMAP\n  vRoughnessMapUv = _worldUv;\n#endif');
    if (includeMetalness) uvSets.push('#ifdef USE_METALNESSMAP\n  vMetalnessMapUv = _worldUv;\n#endif');
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      vec4 _surfWorld = vec4(transformed, 1.0);
      vec3 _surfNormal = objectNormal;
      #ifdef USE_INSTANCING
        _surfWorld = instanceMatrix * _surfWorld;
        _surfNormal = mat3(instanceMatrix) * _surfNormal;
      #endif
      _surfWorld = modelMatrix * _surfWorld;
      _surfNormal = normalize(mat3(modelMatrix) * _surfNormal);
      vec3 _absN = abs(_surfNormal);
      vec2 _worldUv = (_absN.y > 0.6 ? _surfWorld.xz : (_absN.x > _absN.z ? _surfWorld.zy : _surfWorld.xy)) / ${scale.toFixed(1)};
      ${uvSets.join('\n      ')}
      ${worldVarying ? `${worldVarying} = _surfWorld.xyz;` : ''}
      #include <project_vertex>`);
  };
  material.customProgramCacheKey = () => `${prevKey}|world-proj-${scale}`;
  return material;
}

/**
 * Weathered urban asphalt with aggregate grain, tar-sealed cracks, tire-wear polish,
 * capillary puddle darkening, and animated raindrop ripples driven by `userData.wetnessUniform`.
 */
export function createRoadMaterial() {
  const size = 512;
  const diffuse = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const broad = fbmTile(u, v, 4, 3, 101);
      const mid = fbmTile(u, v, 16, 2, 211);
      const pebble = tileNoise(u, v, 64, 389);
      const grit = hash2(x, y, 307);
      const crackField = Math.abs(fbmTile(u + 0.17, v + 0.31, 4, 3, 457) - 0.5);
      const tarCrack = crackField < 0.0065 ? (1.0 - crackField / 0.0065) * 0.65 : 0.0;
      const joint = (x % 256 === 0 || y === 0) ? 1 : 0;
      const height = broad * .28 + mid * .30 + pebble * .24 + grit * .18 - joint * .10 - tarCrack * .05;
      heights[y * size + x] = height;
      const base = 37 + broad * 36 + mid * 24 + (pebble - 0.5) * 24 + (grit - .5) * 44 - joint * 14 - tarCrack * 20;
      const at = (y * size + x) * 4;
      diffuse[at] = Math.max(20, Math.min(116, Math.round(base * 0.94)));
      diffuse[at + 1] = Math.max(22, Math.min(120, Math.round(base * 0.99)));
      diffuse[at + 2] = Math.max(26, Math.min(128, Math.round(base * 1.06)));
      diffuse[at + 3] = 255;
      // Keep tar repair seams matte-satin (never mirror white in daylight!)
      const rough = Math.max(172, Math.min(252, Math.round(224 - mid * 22 + (grit - 0.5) * 28 - tarCrack * 22)));
      roughness[at] = roughness[at + 1] = roughness[at + 2] = rough;
      roughness[at + 3] = 255;
    }
  }
  const map = makeDataTexture(diffuse, size, size, { srgb: true, name: 'road-albedo' });
  const roughnessMap = makeDataTexture(roughness, size, size, { srgb: false, name: 'road-roughness' });
  const normalMap = normalMapFromHeight(heights, size, 1.65, 'road-normal');
  const uWetness = { value: 0.0 };
  const uRain = { value: 0.0 };
  const uTime = { value: 0.0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, roughnessMap, normalMap,
    normalScale: new THREE.Vector2(.46, .46), roughness: 1, metalness: 0, envMapIntensity: 1.15,
  });
  material.name = 'vertical-road';
  material.userData.wetnessUniform = uWetness;
  material.userData.rainUniform = uRain;
  material.userData.timeUniform = uTime;
  patchWorldProjection(material, 9.0, { worldVarying: 'vRoadWorld' });
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.uWetness = uWetness;
    shader.uniforms.uRoadRain = uRain;
    shader.uniforms.uRoadTime = uTime;
    shader.vertexShader = 'varying vec2 vLane;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vLane = vec2(0.0);
      #ifdef USE_INSTANCING
        float roadWidth = length(instanceMatrix[0].xyz);
        vLane = vec2(position.x * roadWidth, roadWidth);
      #endif
      #include <project_vertex>`);
    shader.fragmentShader = `varying vec3 vRoadWorld;
      varying vec2 vLane;
      uniform float uWetness, uRoadRain, uRoadTime;
      float roadHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float roadNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(roadHash(i), roadHash(i + vec2(1.0, 0.0)), f.x),
          mix(roadHash(i + vec2(0.0, 1.0)), roadHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      vec2 roadRainRipple(vec2 wp, float t) {
        vec2 cell = floor(wp * 1.65), f = fract(wp * 1.65) - 0.5;
        float h = roadHash(cell);
        float phase = fract(t * (0.78 + h * 0.48) + h * 6.28);
        vec2 center = (vec2(roadHash(cell + 17.3), roadHash(cell + 53.1)) - 0.5) * 0.48;
        vec2 d = f - center;
        float dist = length(d);
        float wave = sin((dist - phase * 0.46) * 48.0) * exp(-abs(dist - phase * 0.46) * 16.0);
        float env = (1.0 - phase) * smoothstep(0.0, 0.08, phase) * step(dist, 0.48);
        return (dist > 0.002 ? d / dist : vec2(0.0)) * wave * env;
      }
      ${shader.fragmentShader}`
      .replace('#include <map_fragment>', `#include <map_fragment>
        float n1 = roadNoise(vRoadWorld.xz * .28);
        float n2 = roadNoise(vRoadWorld.xz * 1.17 + 7.3);
        float macroWear = roadNoise(vRoadWorld.xz * 0.065 + 3.1);
        float grit = texture2D(map, vMapUv * 3.7).r;
        float wetField = n1 * .46 + n2 * .22 + sampledDiffuseColor.g * 2.2 + grit * 1.25;
        float rut = abs(abs(abs(vLane.x) - min(3.15, vLane.y * .25)) - .77);
        float tyre = 1.0 - smoothstep(.11, .48, rut + n2 * .14);
        float gutter = smoothstep(-.68, -.05, abs(vLane.x) - .5 * vLane.y);
        // Puddles collect more in wheel ruts & along storm gutters
        float puddleBias = tyre * 0.10 + gutter * 0.16;
        float roadPuddle = smoothstep(.58, .82, wetField + puddleBias) * smoothstep(.24, .92, uWetness);
        float dampRim = smoothstep(.46, .62, wetField + puddleBias) * uWetness;
        diffuseColor.rgb *= (.70 + grit * 3.4 + (macroWear - 0.5) * 0.24 + n1 * .24) *
          (1.0 - tyre * .16 - gutter * .40 - dampRim * .28 - roadPuddle * .34 - uWetness * .08);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Dry asphalt stays convincingly rough with polished tyre tracks; rain turns puddles mirror-smooth
        roughnessFactor = clamp(roughnessFactor - tyre * 0.14 + (macroWear - 0.5) * 0.10, 0.54, 0.96);
        if (uWetness > 0.005) {
          float wetBase = mix(roughnessFactor, 0.26, uWetness * 0.72);
          roughnessFactor = mix(wetBase, 0.055, sqrt(roadPuddle));
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uWetness > 0.005) {
          normal = normalize(mix(normal, nonPerturbedNormal, roadPuddle * .88));
          if (uRoadRain > 0.05 && roadPuddle > 0.04) {
            float ripDist = 1.0 - smoothstep(10.0, 28.0, length(cameraPosition - vRoadWorld));
            if (ripDist > 0.01) {
              vec2 r1 = roadRainRipple(vRoadWorld.xz, uRoadTime);
              vec2 r2 = roadRainRipple(vRoadWorld.xz * 1.43 + 11.7, uRoadTime * 1.18 + 0.37);
              vec2 rip = (r1 + r2) * 0.14 * uRoadRain * roadPuddle * ripDist;
              vec3 ripWorld = normalize(vec3(rip.x, 1.0, rip.y));
              vec3 ripView = normalize((viewMatrix * vec4(ripWorld, 0.0)).xyz);
              normal = normalize(mix(normal, ripView, 0.55 * roadPuddle * ripDist));
            }
          }
        }`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        #ifndef TONE_MAPPING
          float fresnel = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
          float ssrRoad = clamp(.16 * smoothstep(.2, .9, uWetness) + roadPuddle * .92, 0.0, 1.0);
          gl_FragColor.a = 1.0 - ssrRoad * (.20 + .64 * fresnel);
        #endif`);
  };
  material.customProgramCacheKey = () => `${prevKey}|road-wetness-v3`;
  return material;
}

/** Weathered thermoplastic road markings with asphalt mineral wear peeking through. */
export function createRoadPaintMaterial() {
  const size = 128, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const wear = fbmTile(x / size, y / size, 6, 3, 509);
    const grain = hash2(x, y, 503);
    const lum = Math.max(152, Math.min(242, Math.round(212 + (wear - 0.5) * 44 + (grain - 0.5) * 28)));
    const at = (y * size + x) * 4;
    data[at] = lum; data[at + 1] = lum; data[at + 2] = Math.max(148, lum - 4); data[at + 3] = 255;
  }
  const map = makeDataTexture(data, size, size, { srgb: true, name: 'road-paint' });
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, map, roughness: 0.78, metalness: 0.0 });
  material.name = 'vertical-paint';
  return material;
}

/** Architectural board-formed & precast concrete/stone with world-space weathering & rain darkening. */
export function createConcreteMaterial() {
  const size = 256;
  const diffuse = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const broad = fbmTile(u, v, 4, 3, 613);
      const mid = fbmTile(u, v, 16, 2, 659);
      const fine = hash2(x, y, 641);
      const panelJoint = (x % 128 < 2 || y % 64 < 2) ? 1 : 0;
      const tieHole = (Math.hypot((x % 128) - 64, (y % 64) - 32) < 2.2) ? 1 : 0;
      heights[y * size + x] = broad * 0.55 + mid * 0.25 + fine * 0.20 - panelJoint * 0.38 - tieHole * 0.42;
      const vLum = Math.max(158, Math.min(252, Math.round(224 + (broad - 0.5) * 34 + (mid - 0.5) * 18 + (fine - 0.5) * 16 - panelJoint * 26 - tieHole * 36)));
      const at = (y * size + x) * 4;
      diffuse[at] = vLum; diffuse[at + 1] = vLum; diffuse[at + 2] = Math.min(255, vLum + 2); diffuse[at + 3] = 255;
      const r = Math.max(178, Math.min(250, Math.round(222 - broad * 26 + panelJoint * 18)));
      roughness[at] = roughness[at + 1] = roughness[at + 2] = r; roughness[at + 3] = 255;
    }
  }
  const map = makeDataTexture(diffuse, size, size, { srgb: true, name: 'concrete-albedo' });
  const roughnessMap = makeDataTexture(roughness, size, size, { srgb: false, name: 'concrete-roughness' });
  const normalMap = normalMapFromHeight(heights, size, 1.25, 'concrete-normal');
  const uWetness = { value: 0.0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, roughnessMap, normalMap,
    normalScale: new THREE.Vector2(0.52, 0.52), roughness: 1.0, metalness: 0.04, envMapIntensity: 0.9,
    vertexColors: true,
  });
  material.name = 'vertical-stone';
  material.userData.wetnessUniform = uWetness;
  patchWorldProjection(material, 6.0, { worldVarying: 'vConcWorld' });
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.uConcWet = uWetness;
    shader.fragmentShader = 'varying vec3 vConcWorld; uniform float uConcWet;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float wStain = 0.90 + 0.14 * sin(vConcWorld.x * 0.22 + sin(vConcWorld.z * 0.19) * 2.0);
        diffuseColor.rgb *= wStain * (1.0 - 0.16 * uConcWet);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.62, uConcWet * 0.65);`);
  };
  material.customProgramCacheKey = () => `${prevKey}|conc-wet-v2`;
  return material;
}

/** Anodized brushed architectural metal for lampposts, railings, ribs, and trims. */
export function createMetalMaterial() {
  const size = 128;
  const roughness = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const brush = tileNoise(x / size, y / size, 8, 701) * 0.3 + hash2(x, Math.floor(y / 2), 709) * 0.7;
    heights[y * size + x] = brush;
    const at = (y * size + x) * 4;
    const r = Math.round(72 + brush * 52);
    roughness[at] = roughness[at + 1] = roughness[at + 2] = r; roughness[at + 3] = 255;
  }
  const roughnessMap = makeDataTexture(roughness, size, size, { srgb: false, name: 'metal-roughness' });
  const normalMap = normalMapFromHeight(heights, size, 0.8, 'metal-normal');
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughnessMap, normalMap,
    normalScale: new THREE.Vector2(.09, .16), roughness: 1.0, metalness: 0.78, envMapIntensity: 1.25,
    vertexColors: true,
  });
  material.name = 'vertical-metal';
  return patchWorldProjection(material, 1.2, { includeRoughness: true });
}

/** Reflective architectural glass for canopies, skylights, and kiosk glazing. */
export function createGlassMaterial() {
  const material = new THREE.MeshStandardMaterial({
    color: 0x3b5d70, emissive: 0x0b1f2b, emissiveIntensity: 0.22,
    roughness: 0.07, metalness: 0.38, envMapIntensity: 1.6,
  });
  material.name = 'vertical-glass';
  return material;
}

/** High-res 1024x1024 4-quadrant botanical PBR foliage atlas with physically-driven sun SSS & rain gloss. */
export function createFoliageMaterial() {
  const size = 1024;
  const half = 512;
  const diffuse = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);

  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  // Pre-fill each 512x512 quadrant with its neutral foliage midtone at alpha=0
  // so hardware mipmaps never bleed dark borders across alpha-cutout edges.
  const qFill = [
    [146, 178, 126], // Q0 Oak / Broadleaf (top-left in DataTexture -> Blender u<0.5, v>0.5)
    [194, 188, 178], // Q1 Maple (neutral bright base so crimson/amber/green tints stay vivid)
    [136, 172, 114], // Q2 Palm frond (bottom-left -> Blender u<0.5, v<0.5)
    [118, 152, 116], // Q3 Conifer / Pine / Cypress needles (bottom-right -> Blender u>0.5, v<0.5)
  ];
  for (let y = 0; y < size; y++) {
    const qy = y >= half ? 2 : 0;
    for (let x = 0; x < size; x++) {
      const q = qy + (x >= half ? 1 : 0);
      const idx = y * size + x, at = idx * 4;
      diffuse[at] = qFill[q][0];
      diffuse[at + 1] = qFill[q][1];
      diffuse[at + 2] = qFill[q][2];
      diffuse[at + 3] = 0;
      heights[idx] = 0.25;
    }
  }

  function setPixelClipped(qx, qy, x, y, r, g, b, a, h) {
    const px = Math.round(x), py = Math.round(y);
    const minX = qx * half + 2, maxX = (qx + 1) * half - 3;
    const minY = qy * half + 2, maxY = (qy + 1) * half - 3;
    if (px < minX || px > maxX || py < minY || py > maxY) return;
    const idx = py * size + px, at = idx * 4;
    if (a >= diffuse[at + 3]) {
      diffuse[at] = Math.max(0, Math.min(255, r));
      diffuse[at + 1] = Math.max(0, Math.min(255, g));
      diffuse[at + 2] = Math.max(0, Math.min(255, b));
      diffuse[at + 3] = Math.max(0, Math.min(255, a));
      heights[idx] = h;
    }
  }

  function drawTwigLine(qx, qy, x0, y0, x1, y1, radius, col) {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.4) + 1;
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const cx = x0 + (x1 - x0) * f, cy = y0 + (y1 - y0) * f;
      const r = radius * (1.0 - f * 0.45);
      const ir = Math.ceil(r + 1);
      for (let oy = -ir; oy <= ir; oy++) for (let ox = -ir; ox <= ir; ox++) {
        if (Math.hypot(ox, oy) > r) continue;
        setPixelClipped(qx, qy, cx + ox, cy + oy, col[0], col[1], col[2], 255, 0.35);
      }
    }
  }

  function paintSimpleLeaf(qx, qy, cx, cy, angle, len, wid, shade, neutral) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const pad = Math.ceil(Math.max(len, wid) + 2);
    for (let dy = -pad; dy <= pad; dy++) for (let dx = -pad; dx <= pad; dx++) {
      const u = (dx * ca + dy * sa) / len;
      const v = (-dx * sa + dy * ca) / wid;
      if (u < -0.95 || u > 1.0) continue;
      const profile = Math.sin(Math.max(0, Math.min(1, (u + 0.95) / 1.95)) * Math.PI);
      const serration = 1.0 + 0.085 * Math.sin(u * 26.0);
      const halfW = Math.pow(profile, 0.72) * serration;
      const dist = Math.abs(v) / Math.max(0.02, halfW);
      if (dist > 1.0) continue;
      const x = Math.round(cx + dx), y = Math.round(cy + dy);
      const vein = Math.exp(-Math.abs(v) * 16.0) * 0.14;
      const tipWarm = Math.max(0, u) * 0.14;
      const grain = (hash2(x, y, 829) - 0.5) * 0.06;
      const lum = Math.max(0.45, Math.min(1.12, shade + vein + tipWarm - smoothstep(0.65, 1.0, dist) * 0.12 + grain));
      const base = neutral ? [216, 212, 206] : [178 + tipWarm * 90, 212 + tipWarm * 60, 152 + tipWarm * 35];
      const a = dist < 0.88 ? 255 : Math.round((1.0 - (dist - 0.88) / 0.12) * 255);
      setPixelClipped(qx, qy, x, y, Math.round(base[0] * lum), Math.round(base[1] * lum), Math.round(base[2] * lum), a,
        0.48 + (1.0 - dist * dist) * 0.38 + vein * 0.5);
    }
  }

  function paintMapleLeaf(qx, qy, cx, cy, angle, radius, shade) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const pad = Math.ceil(radius + 2);
    for (let dy = -pad; dy <= pad; dy++) for (let dx = -pad; dx <= pad; dx++) {
      const lx = (dx * ca + dy * sa) / radius;
      const ly = (-dx * sa + dy * ca) / radius;
      const r = Math.hypot(lx, ly);
      if (r > 1.05 || r < 1e-4) continue;
      const theta = Math.atan2(ly, lx);
      const lobeEnv = lx < -0.58 ? 0.18 : 0.54 + 0.44 * Math.pow(Math.max(0, Math.cos(theta * 2.5)), 1.6);
      const edgeSerr = 1.0 + 0.06 * Math.sin(theta * 25.0);
      const maxR = lobeEnv * edgeSerr;
      if (r > maxR) continue;
      const dist = r / maxR;
      const x = Math.round(cx + dx), y = Math.round(cy + dy);
      const vein = Math.exp(-Math.abs(Math.sin(theta * 2.5)) * 8.0) * 0.12;
      const lum = Math.max(0.50, Math.min(1.12, shade + vein - smoothstep(0.68, 1.0, dist) * 0.12 + (hash2(x, y, 853) - 0.5) * 0.05));
      const a = dist < 0.88 ? 255 : Math.round((1.0 - (dist - 0.88) / 0.12) * 255);
      setPixelClipped(qx, qy, x, y, Math.round(224 * lum), Math.round(216 * lum), Math.round(208 * lum), a, 0.50 + (1.0 - dist) * 0.36);
    }
  }

  let seed = 1337;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  // Q0 (0, 0): Dense fine serrated oak/elm compound leaf cluster (185 crisp leaves)
  drawTwigLine(0, 0, 256, 492, 256, 68, 4.6, [104, 86, 66]);
  for (let b = 0; b < 6; b++) {
    const by = 414 - b * 58, dir = b % 2 ? 1 : -1;
    drawTwigLine(0, 0, 256, by, 256 + dir * (142 - b * 10), by - 78, 2.4, [106, 88, 68]);
  }
  for (let i = 0; i < 185; i++) {
    const layer = i / 185;
    const ang = i * 2.399963 + (rnd() - 0.5) * 0.4;
    const rad = (0.03 + Math.sqrt(layer) * 0.43) * half;
    const cx = 256 + Math.cos(ang) * rad, cy = 248 + Math.sin(ang) * rad * 0.94;
    const len = 24 + (1.0 - layer * 0.32) * 15, wid = len * (0.48 + rnd() * 0.14);
    paintSimpleLeaf(0, 0, cx, cy, ang + (rnd() - 0.5) * 0.55, len, wid, 0.62 + layer * 0.36 + (rnd() - 0.5) * 0.1, false);
  }

  // Q1 (1, 0): Delicate palmate Japanese maple leaf sprays (130 crisp 5-lobed leaves)
  drawTwigLine(1, 0, 768, 490, 768, 80, 3.8, [118, 72, 68]);
  for (let b = 0; b < 6; b++) {
    const by = 418 - b * 54, dir = b % 2 ? 1 : -1;
    drawTwigLine(1, 0, 768, by, 768 + dir * (146 - b * 10), by - 72, 2.0, [122, 76, 70]);
  }
  for (let i = 0; i < 130; i++) {
    const layer = i / 130;
    const ang = i * 2.399963 + (rnd() - 0.5) * 0.45;
    const rad = (0.03 + Math.sqrt(layer) * 0.43) * half;
    const cx = 768 + Math.cos(ang) * rad, cy = 248 + Math.sin(ang) * rad * 0.94;
    const rLeaf = 25 + (1.0 - layer * 0.28) * 15;
    paintMapleLeaf(1, 0, cx, cy, ang + (rnd() - 0.5) * 0.6, rLeaf, 0.66 + layer * 0.34 + (rnd() - 0.5) * 0.08);
  }

  // Q2 (0, 1): Lush mipmap-safe feathered pinnate palm frond (x: 0..512, y: 512..1024)
  const palmBaseY = 996, palmTipY = 532, palmSpan = palmBaseY - palmTipY;
  for (let s = 0; s <= 180; s++) {
    const t = s / 180;
    const ry = palmBaseY - t * palmSpan;
    const coreHalfW = (t < 0.08 ? 8 + t * 140 : 19 * (1.0 - t * 0.72));
    const iw = Math.ceil(coreHalfW);
    for (let ox = -iw; ox <= iw; ox++) {
      const dist = Math.abs(ox) / Math.max(1.0, coreHalfW);
      const isStalk = Math.abs(ox) <= 4.5 - t * 2.2;
      const lum = isStalk ? 0.96 - dist * 0.1 : 0.78 + (1.0 - dist) * 0.14;
      setPixelClipped(0, 1, 256 + ox, ry,
        Math.round((isStalk ? 156 : 148) * lum),
        Math.round((isStalk ? 182 : 194) * lum),
        Math.round((isStalk ? 104 : 112) * lum),
        dist < 0.85 ? 255 : Math.round((1.0 - (dist - 0.85) / 0.15) * 255),
        isStalk ? 0.78 : 0.58);
    }
  }
  for (let p = 0; p < 32; p++) {
    const t = 0.04 + (p / 31) * 0.92;
    const ry = palmBaseY - t * palmSpan;
    const widthEnv = Math.sin(Math.pow(t, 0.70) * Math.PI) * 0.90 + (1.0 - t) * 0.16;
    const maxHeadroom = Math.max(12, ry - 524);
    const bladeLen = Math.min(220 * widthEnv + 24, maxHeadroom * 2.2);
    for (const side of [-1, 1]) {
      const steps = 110;
      const sweepY = -(0.10 + t * 0.14);
      const angSin = Math.max(0.45, Math.abs(Math.sin(1.24 - t * 0.42)));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        const curve = f * f * -14;
        const lx = 256 + side * (5 + f * bladeLen * angSin);
        const ly = ry + f * bladeLen * sweepY + curve;
        const halfThick = (11.8 - t * 3.8) * Math.sin(Math.min(1.0, f * 0.88 + 0.14) * Math.PI) * (1.0 - f * 0.52);
        const lum = 0.74 + f * 0.28 + (p % 2 ? 0.04 : -0.04);
        const ih = Math.ceil(halfThick + 1);
        for (let oy = -ih; oy <= ih; oy++) {
          const d = Math.abs(oy) / Math.max(0.5, halfThick);
          if (d > 1.0) continue;
          const rib = Math.exp(-d * 3.6) * 0.15;
          const edgeAO = d > 0.75 ? -0.10 : 0.0;
          const l = lum + rib + edgeAO;
          setPixelClipped(0, 1, lx, ly + oy,
            Math.round(162 * l), Math.round(206 * l), Math.round(118 * l),
            d < 0.82 ? 255 : Math.round((1.0 - (d - 0.82) / 0.18) * 255),
            0.55 + (1.0 - d) * 0.34);
        }
      }
    }
  }

  // Q3 (1, 1): Lush mipmap-solid conifer cypress/pine needle-fan sprays (380 overlapping shoots)
  drawTwigLine(1, 1, 768, 1002, 768, 552, 4.4, [108, 80, 62]);
  for (let b = 0; b < 8; b++) {
    const by = 965 - b * 48, dir = b % 2 ? 1 : -1;
    drawTwigLine(1, 1, 768, by, 768 + dir * (142 - b * 8), by - 64, 2.4, [110, 82, 64]);
  }
  for (let f = 0; f < 380; f++) {
    const layer = f / 380;
    const ang = f * 2.399963 + (rnd() - 0.5) * 0.35;
    const rad = (0.03 + Math.sqrt(layer) * 0.43) * half;
    const bx = 768 + Math.cos(ang) * rad, by = 768 + Math.sin(ang) * rad * 0.94;
    const fanBase = ang + (rnd() - 0.5) * 0.9;
    const shade = 0.64 + layer * 0.36;
    for (let n = -3; n <= 3; n++) {
      const na = fanBase + n * 0.22;
      const nLen = 25 + rnd() * 14;
      for (let s = 0; s <= 16; s++) {
        const u = s / 16;
        const nx = bx + Math.cos(na) * u * nLen, ny = by + Math.sin(na) * u * nLen;
        const lum = shade * (0.82 + u * 0.26);
        for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
          if (Math.hypot(ox, oy) > 1.75) continue;
          setPixelClipped(1, 1, nx + ox, ny + oy, Math.round(138 * lum), Math.round(176 * lum), Math.round(134 * lum), 255, 0.52 + u * 0.24);
        }
      }
    }
  }

  const map = makeDataTexture(diffuse, size, size, { srgb: true, repeat: false, anisotropy: 8, name: 'foliage-leaf-atlas' });
  const normalMap = normalMapFromHeight(heights, size, 1.55, 'foliage-leaf-normal');
  const uTime = { value: 0.0 };
  const uSunDir = { value: new THREE.Vector3(-45, 85, 25).normalize() };
  const uSunColor = { value: new THREE.Vector3(1.0, 0.93, 0.80) };
  const uSunPower = { value: 1.0 };
  const uWetness = { value: 0.0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, normalMap,
    normalScale: new THREE.Vector2(0.92, 0.92),
    alphaTest: 0.36, transparent: false, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide,
    roughness: 0.58, metalness: 0.0, envMapIntensity: 0.88, vertexColors: true,
  });
  material.name = 'vertical-foliage';
  material.userData.timeUniform = uTime;
  material.userData.sunDirUniform = uSunDir;
  material.userData.sunColorUniform = uSunColor;
  material.userData.sunPowerUniform = uSunPower;
  material.userData.wetnessUniform = uWetness;
  material.onBeforeCompile = shader => {
    shader.uniforms.uFoliageTime = uTime;
    shader.uniforms.uFoliageSunDir = uSunDir;
    shader.uniforms.uFoliageSunColor = uSunColor;
    shader.uniforms.uFoliageSunPower = uSunPower;
    shader.uniforms.uFoliageWetness = uWetness;
    shader.vertexShader = `uniform float uFoliageTime;\nvarying vec3 vFoliageWorldPos;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', `
        vec4 _foliageW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          _foliageW = instanceMatrix * _foliageW;
          // Travelling coastal wind gusts + high-frequency leaf flutter
          float windWave = sin(uFoliageTime * 1.15 + instanceMatrix[3][0] * 0.065 + instanceMatrix[3][2] * 0.045);
          float gust = sin(uFoliageTime * 1.55 + instanceMatrix[3][0] * 0.28 + position.y * 0.82) * (0.65 + 0.45 * windWave);
          float flutter = cos(uFoliageTime * 3.1 + instanceMatrix[3][2] * 0.44 + position.x * 2.4);
          float hWeight = clamp(position.y / 5.8, 0.0, 1.25);
          transformed.x += (gust * 0.052 + flutter * 0.018) * hWeight;
          transformed.z += (flutter * 0.042 + gust * 0.016) * hWeight;
          transformed.y += flutter * 0.008 * hWeight;
        #endif
        vFoliageWorldPos = (modelMatrix * _foliageW).xyz;
        #include <project_vertex>`);
    shader.fragmentShader = `varying vec3 vFoliageWorldPos;
      uniform vec3 uFoliageSunDir, uFoliageSunColor;
      uniform float uFoliageSunPower, uFoliageWetness;\n${shader.fragmentShader}`
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Rain makes waxy leaf cuticles catch streetlights & moonlight
        roughnessFactor = mix(roughnessFactor, 0.24, uFoliageWetness * 0.72);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // Physically-driven sun-backlit leaf subsurface scattering (zero fake glow at night!)
        vec3 leafView = normalize(cameraPosition - vFoliageWorldPos);
        vec3 leafSun = normalize(uFoliageSunDir);
        float dapple = 0.91 + 0.09 * sin(vFoliageWorldPos.x * 1.9 + vFoliageWorldPos.z * 2.3)
          * cos(vFoliageWorldPos.y * 1.5 - vFoliageWorldPos.x * 0.8);
        reflectedLight.directDiffuse *= dapple;
        float viewTrans = pow(max(dot(-leafView, leafSun), 1e-4), 3.0);
        float wrapTrans = 0.28 + 0.72 * viewTrans;
        vec3 sssTint = diffuseColor.rgb * vec3(1.18, 1.32, 0.48);
        reflectedLight.indirectDiffuse += sssTint * uFoliageSunColor * uFoliageSunPower * wrapTrans * 0.28;`);
  };
  material.customProgramCacheKey = () => 'vertical-foliage-atlas-v3';
  return material;
}

/** 512x512 deeply furrowed bark PBR material with vertex-color root/crotch AO & rain darkening. */
export function createBarkMaterial() {
  const size = 512;
  const diffuse = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  function smoothstepBark(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const ridge = tileNoise(u * 4, v * 0.5, 16, 907);
    const fissure = smoothstepBark(0.30, 0.64, tileNoise(u * 6 + 0.17, v * 0.8, 12, 911));
    const lenticel = tileNoise(u * 12, v * 4, 8, 923) * 0.18;
    const lichen = smoothstepBark(0.74, 0.88, fbmTile(u, v, 6, 3, 947));
    const grain = hash2(x, y, 919);
    const h = ridge * 0.50 + fissure * 0.36 + grain * 0.14;
    heights[y * size + x] = h;
    const base = 128 + fissure * 58 + ridge * 40 + lenticel * 18 + (grain - 0.5) * 16;
    const at = (y * size + x) * 4;
    diffuse[at] = Math.min(255, Math.round(base * (1.04 - lichen * 0.12)));
    diffuse[at + 1] = Math.min(255, Math.round(base * (0.95 + lichen * 0.14)));
    diffuse[at + 2] = Math.min(255, Math.round(base * (0.85 - lichen * 0.04)));
    diffuse[at + 3] = 255;
  }
  const map = makeDataTexture(diffuse, size, size, { srgb: true, anisotropy: 4, name: 'bark-albedo' });
  const normalMap = normalMapFromHeight(heights, size, 2.1, 'bark-normal');
  const uWetness = { value: 0.0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25), roughness: 0.92, metalness: 0.0,
    vertexColors: true, envMapIntensity: 0.65,
  });
  material.name = 'vertical-bark';
  material.userData.wetnessUniform = uWetness;
  material.onBeforeCompile = shader => {
    shader.uniforms.uBarkWet = uWetness;
    shader.fragmentShader = 'uniform float uBarkWet;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= (1.0 - 0.32 * uBarkWet);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.52, uBarkWet * 0.65);');
  };
  material.customProgramCacheKey = () => 'vertical-bark-v2';
  return material;
}

/**
 * Photorealistic Blackwater Bay coastal water:
 * - Isotropic multi-octave non-tiling animated swells & micro-ripples
 * - Analytic shoreline distance (Beer-Lambert turquoise shallows -> deep Atlantic slate-indigo)
 * - Animated surging coastal surf & lacy seafoam along quays and beaches
 * - Crisp Schlick Fresnel sky reflections + sunlit specular glitter path
 */
export function createWaterMaterial() {
  const size = 256;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    // Purely isotropic multi-octave FBM prevents repeating diagonal stripe bands across the bay!
    const swell = fbmTile(u, v, 4, 3, 1013) * 0.55;
    const chop = fbmTile(u + 0.37, v + 0.61, 12, 3, 1031) * 0.35;
    const ripple = tileNoise(u, v, 32, 1049) * 0.15;
    heights[y * size + x] = swell + chop + ripple;
  }
  const normalMap = normalMapFromHeight(heights, size, 1.85, 'water-normal');
  const uTime = { value: 0.0 };
  const uSunDir = { value: new THREE.Vector3(-45, 85, 25).normalize() };
  const uSunColor = { value: new THREE.Vector3(1.0, 0.93, 0.80) };
  const uSunPower = { value: 1.0 };
  const uHorizon = { value: new THREE.Vector3(0.92, 1.24, 1.62) };
  const uZenith = { value: new THREE.Vector3(0.022, 0.145, 0.56) };
  const material = new THREE.MeshStandardMaterial({
    color: 0x0a293a, normalMap, normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.06, metalness: 0.12, envMapIntensity: 1.55,
  });
  material.name = 'blackwater-bay';
  material.userData.timeUniform = uTime;
  material.userData.sunDirUniform = uSunDir;
  material.userData.sunColorUniform = uSunColor;
  material.userData.sunPowerUniform = uSunPower;
  material.userData.horizonUniform = uHorizon;
  material.userData.zenithUniform = uZenith;
  material.onBeforeCompile = shader => {
    shader.uniforms.uWaterTime = uTime;
    shader.uniforms.uWaterSunDir = uSunDir;
    shader.uniforms.uWaterSunColor = uSunColor;
    shader.uniforms.uWaterSunPower = uSunPower;
    shader.uniforms.uWaterHorizon = uHorizon;
    shader.uniforms.uWaterZenith = uZenith;
    shader.vertexShader = `varying vec3 vWaterWorld;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', `
        vec4 _waterWorld = modelMatrix * vec4(transformed, 1.0);
        vWaterWorld = _waterWorld.xyz;
        #include <project_vertex>`);
    shader.fragmentShader = `varying vec3 vWaterWorld;
      uniform float uWaterTime, uWaterSunPower;
      uniform vec3 uWaterSunDir, uWaterSunColor, uWaterHorizon, uWaterZenith;
      float wHash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float wNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
          mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      ${shader.fragmentShader}`
      .replace('#include <map_fragment>', `#include <map_fragment>
        // Exact analytic distance from Blackwater Bay coastline (matches authored-plan.js coastX * 0.5)
        float inlet = (vWaterWorld.z - 700.0) / 350.0;
        float coastLine = 2310.0 + 110.0 * sin(vWaterWorld.z * 0.002) - 130.0 * exp(-inlet * inlet);
        float shoreDist = max(0.0, vWaterWorld.x - coastLine);
        float wCamDist = length(cameraPosition - vWaterWorld);

        // Beer-Lambert depth absorption: translucent turquoise-teal shallows -> rich deep bay navy
        float shallow = exp(-shoreDist * 0.045);
        vec3 deepWater = vec3(0.006, 0.026, 0.054);
        vec3 midWater = vec3(0.012, 0.074, 0.112);
        vec3 shallowWater = vec3(0.042, 0.205, 0.215);
        vec3 waterBody = mix(deepWater, midWater, exp(-shoreDist * 0.011));
        waterBody = mix(waterBody, shallowWater, shallow * 0.82);

        // Animated coastal surf bands & organic cellular seafoam lapping against the quay/shoreline
        float foamNoise1 = wNoise(vWaterWorld.xz * 0.32 + vec2(-uWaterTime * 0.18, uWaterTime * 0.08));
        float foamNoise2 = wNoise(vWaterWorld.xz * 0.95 + vec2(uWaterTime * 0.12, -uWaterTime * 0.15));
        float foamNoise3 = wNoise(vWaterWorld.xz * 2.4 - vec2(uWaterTime * 0.09, uWaterTime * 0.11));
        float lacyFoam = foamNoise1 * 0.45 + foamNoise2 * 0.35 + foamNoise3 * 0.20;
        float surgePhase = shoreDist * 0.58 - uWaterTime * 0.90 + foamNoise1 * 2.4;
        float surfWave = pow(max(0.001, sin(surgePhase)), 6.0) * (1.0 - smoothstep(0.3, 9.5, shoreDist));
        float shoreEdge = 1.0 - smoothstep(0.0, 2.4, shoreDist + (lacyFoam - 0.5) * 1.9);
        float waterFoam = clamp((shoreEdge * 0.85 + surfWave * 0.65) * smoothstep(0.38, 0.70, lacyFoam), 0.0, 0.88);
        // Subtle distant open-water micro-whitecaps
        float whitecap = smoothstep(0.78, 0.93, foamNoise1 * 0.5 + foamNoise2 * 0.5) * 0.10 * (1.0 - smoothstep(35.0, 180.0, wCamDist));
        waterFoam = clamp(waterFoam + whitecap, 0.0, 0.88);
        diffuseColor.rgb = mix(waterBody, vec3(0.74, 0.82, 0.86), waterFoam);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.045, 0.68, waterFoam);`)
      .replace('#include <normal_fragment_maps>', `
        // 3 rotated non-harmonic wave layers + distance attenuation for clean artifact-free horizon
        mat2 rotA = mat2(0.80, -0.60, 0.60, 0.80);
        mat2 rotB = mat2(0.48, 0.88, -0.88, 0.48);
        vec2 wUv1 = vWaterWorld.xz * 0.015 + vec2(-uWaterTime * 0.014, uWaterTime * 0.009);
        vec2 wUv2 = (rotA * vWaterWorld.xz) * 0.036 + vec2(uWaterTime * 0.019, -uWaterTime * 0.013);
        vec2 wUv3 = (rotB * vWaterWorld.xz) * 0.105 + vec2(-uWaterTime * 0.028, -uWaterTime * 0.022);
        vec3 wN1 = texture2D(normalMap, wUv1).xyz * 2.0 - 1.0;
        vec3 wN2 = texture2D(normalMap, wUv2).xyz * 2.0 - 1.0;
        vec3 wN3 = texture2D(normalMap, wUv3).xyz * 2.0 - 1.0;
        float distAtten = 1.0 - smoothstep(55.0, 420.0, length(cameraPosition - vWaterWorld)) * 0.62;
        float fineAtten = 1.0 - smoothstep(24.0, 150.0, length(cameraPosition - vWaterWorld));
        vec2 waveSlope = (wN1.xy * 0.68 + wN2.xy * 0.50 + wN3.xy * 0.36 * fineAtten) * normalScale * distAtten * (1.0 - waterFoam * 0.7);
        vec3 mapN = normalize(vec3(waveSlope, 1.0));
        normal = normalize(tbn * mapN);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // Physically-based Schlick Fresnel sky/horizon reflection + sparkling sun-path glitter
        vec3 wView = normalize(cameraPosition - vWaterWorld);
        vec3 wWorldN = normalize(vec3(waveSlope.x * 1.65, 1.0, waveSlope.y * 1.65));
        float wNdotV = clamp(dot(wWorldN, wView), 0.0, 1.0);
        float wFresnel = 0.025 + 0.975 * pow(max(1.0 - wNdotV, 1e-4), 4.8);
        vec3 wRefl = reflect(-wView, wWorldN);
        float wSkyT = smoothstep(-0.02, 0.42, max(wRefl.y, 0.0));
        vec3 wSkyCol = mix(uWaterHorizon * 0.56, uWaterZenith * 1.05 + uWaterHorizon * 0.12, wSkyT);
        // Sparkling sun/moon path glitter on oriented wave facets
        vec3 wSun = normalize(uWaterSunDir);
        vec3 wHalf = normalize(wSun + wView);
        float wHdotN = max(dot(wWorldN, wHalf), 1e-4);
        float wGlint = pow(wHdotN, 360.0) * 4.2 + pow(wHdotN, 48.0) * 0.28;
        vec3 glitter = uWaterSunColor * wGlint * (0.25 + 0.95 * uWaterSunPower) * (1.0 - waterFoam);
        reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular * 0.72, wSkyCol, wFresnel * 0.78 * (1.0 - waterFoam * 0.85));
        reflectedLight.directSpecular += glitter;
        // Softly blend extreme-distance bay water into the coastal marine horizon haze
        float farHorizon = smoothstep(260.0, 560.0, length(cameraPosition - vWaterWorld));
        reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, uWaterHorizon * 0.58, farHorizon * 0.45);`);
  };
  material.customProgramCacheKey = () => 'blackwater-bay-water-v2';
  return material;
}

/** Soft additive radial falloff decal for streetlamp ground light pools. */
export function createLampPoolMaterial() {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + 0.5) / size * 2 - 1, dy = (y + 0.5) / size * 2 - 1;
    const r = Math.min(1, Math.hypot(dx, dy));
    const falloff = Math.pow(Math.max(0, 1 - r), 2.1);
    const at = (y * size + x) * 4;
    data[at] = 255; data[at + 1] = 232; data[at + 2] = 188;
    data[at + 3] = Math.round(falloff * 255);
  }
  const map = makeDataTexture(data, size, size, { srgb: true, repeat: false, anisotropy: 1, name: 'lamp-pool' });
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff, map, transparent: true, opacity: 0.0,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2,
  });
  material.name = 'vertical-lamp-pool';
  return material;
}

/** Soft volumetric atmospheric halo for streetlights at dusk and in night rain mist. */
export function createLampHaloMaterial() {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + 0.5) / size * 2 - 1, dy = (y + 0.5) / size * 2 - 1;
    const r = Math.min(1, Math.hypot(dx, dy));
    const core = Math.exp(-r * r * 9.0) * 0.55;
    const mist = Math.pow(Math.max(0, 1 - r), 2.6) * 0.45;
    const at = (y * size + x) * 4;
    data[at] = 255; data[at + 1] = 228; data[at + 2] = 178;
    data[at + 3] = Math.min(255, Math.round((core + mist) * 255));
  }
  const map = makeDataTexture(data, size, size, { srgb: true, repeat: false, anisotropy: 1, name: 'lamp-halo' });
  const material = new THREE.MeshBasicMaterial({
    color: 0xffdca4, map, transparent: true, opacity: 0.0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  material.name = 'vertical-lamp-halo';
  return material;
}
