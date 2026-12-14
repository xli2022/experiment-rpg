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
 * Weathered urban asphalt with aggregate grain, normal relief, tire-wear polish,
 * and dynamic rain puddle reflections driven by `userData.wetnessUniform`.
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
      const grit = hash2(x, y, 307);
      const joint = (x % 256 === 0 || y === 0) ? 1 : 0;
      const height = broad * .3 + mid * .35 + grit * .23 - joint * .12;
      heights[y * size + x] = height;
      const base = 39 + broad * 38 + mid * 26 + (grit - .5) * 42 - joint * 14;
      const at = (y * size + x) * 4;
      diffuse[at] = Math.max(34, Math.min(114, Math.round(base * 0.94)));
      diffuse[at + 1] = Math.max(36, Math.min(118, Math.round(base * 0.99)));
      diffuse[at + 2] = Math.max(40, Math.min(126, Math.round(base * 1.06)));
      diffuse[at + 3] = 255;
      const rough = Math.max(165, Math.min(250, Math.round(218 - mid * 24 + (grit - 0.5) * 26)));
      roughness[at] = roughness[at + 1] = roughness[at + 2] = rough;
      roughness[at + 3] = 255;
    }
  }
  const map = makeDataTexture(diffuse, size, size, { srgb: true, name: 'road-albedo' });
  const roughnessMap = makeDataTexture(roughness, size, size, { srgb: false, name: 'road-roughness' });
  const normalMap = normalMapFromHeight(heights, size, 1.45, 'road-normal');
  const uWetness = { value: 0.0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, roughnessMap, normalMap,
    normalScale: new THREE.Vector2(.36, .36), roughness: 1, metalness: 0, envMapIntensity: 1.15,
  });
  material.name = 'vertical-road';
  material.userData.wetnessUniform = uWetness;
  patchWorldProjection(material, 9.0, { worldVarying: 'vRoadWorld' });
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.uWetness = uWetness;
    shader.vertexShader = 'varying vec2 vLane;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vLane = vec2(0.0);
      #ifdef USE_INSTANCING
        float roadWidth = length(instanceMatrix[0].xyz);
        vLane = vec2(position.x * roadWidth, roadWidth);
      #endif
      #include <project_vertex>`);
    shader.fragmentShader = `varying vec3 vRoadWorld;
      varying vec2 vLane;
      uniform float uWetness;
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
      ${shader.fragmentShader}`
      .replace('#include <map_fragment>', `#include <map_fragment>
        float n1 = roadNoise(vRoadWorld.xz * .36);
        float n2 = roadNoise(vRoadWorld.xz * 1.17 + 7.3);
        float grit = texture2D(map, vMapUv * 3.7).r;
        float wet = n1 * .45 + n2 * .25 + sampledDiffuseColor.g * 2.4 + grit * 1.35;
        float roadPuddle = smoothstep(.59, .83, wet) * uWetness;
        float rut = abs(abs(abs(vLane.x) - min(3.15, vLane.y * .25)) - .77);
        float tyre = 1.0 - smoothstep(.11, .44, rut + n2 * .13);
        float gutter = smoothstep(-.64, -.05, abs(vLane.x) - .5 * vLane.y);
        diffuseColor.rgb *= (.72 + grit * 3.6 + n1 * .32) *
          (1.0 - tyre * .18 - gutter * .44 - roadPuddle * .45 - uWetness * .12);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (uWetness > 0.005) {
          roughnessFactor = mix(roughnessFactor - tyre * .12, .27, uWetness * .72);
          roughnessFactor = mix(roughnessFactor, .07, sqrt(roadPuddle));
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uWetness > 0.005) {
          normal = normalize(mix(normal, nonPerturbedNormal, roadPuddle * .85));
        }`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        #ifndef TONE_MAPPING
          float fresnel = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
          gl_FragColor.a = 1.0 - (.23 * uWetness + roadPuddle) * (.22 + .58 * fresnel);
        #endif`);
  };
  material.customProgramCacheKey = () => `${prevKey}|road-wetness-v2`;
  return material;
}

/** Crisp painted road markings with subtle mineral texture so paint feels grounded. */
export function createRoadPaintMaterial() {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const grain = 224 + Math.round((hash2(x, y, 503) - 0.5) * 28);
    const at = (y * size + x) * 4;
    data[at] = data[at + 1] = data[at + 2] = grain; data[at + 3] = 255;
  }
  const map = makeDataTexture(data, size, size, { srgb: true, name: 'road-paint' });
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, map, roughness: 0.76, metalness: 0.0 });
  material.name = 'vertical-paint';
  return material;
}

/** Architectural concrete / stone material with world-space projection. */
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
      const fine = hash2(x, y, 641);
      const panelJoint = (x % 128 < 2 || y % 64 < 2) ? 1 : 0;
      heights[y * size + x] = broad * 0.6 + fine * 0.25 - panelJoint * 0.35;
      const vLum = Math.max(178, Math.min(252, Math.round(226 + (broad - 0.5) * 30 + (fine - 0.5) * 14 - panelJoint * 22)));
      const at = (y * size + x) * 4;
      diffuse[at] = vLum; diffuse[at + 1] = vLum; diffuse[at + 2] = Math.min(255, vLum + 2); diffuse[at + 3] = 255;
      const r = Math.max(185, Math.min(248, Math.round(220 - broad * 22 + panelJoint * 14)));
      roughness[at] = roughness[at + 1] = roughness[at + 2] = r; roughness[at + 3] = 255;
    }
  }
  const map = makeDataTexture(diffuse, size, size, { srgb: true, name: 'concrete-albedo' });
  const roughnessMap = makeDataTexture(roughness, size, size, { srgb: false, name: 'concrete-roughness' });
  const normalMap = normalMapFromHeight(heights, size, 1.1, 'concrete-normal');
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, roughnessMap, normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45), roughness: 1.0, metalness: 0.04, envMapIntensity: 0.9,
    vertexColors: true,
  });
  material.name = 'vertical-stone';
  return patchWorldProjection(material, 6.0);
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
    const r = Math.round(78 + brush * 48);
    roughness[at] = roughness[at + 1] = roughness[at + 2] = r; roughness[at + 3] = 255;
  }
  const roughnessMap = makeDataTexture(roughness, size, size, { srgb: false, name: 'metal-roughness' });
  const normalMap = normalMapFromHeight(heights, size, 0.7, 'metal-normal');
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughnessMap, normalMap,
    normalScale: new THREE.Vector2(.07, .13), roughness: 1.0, metalness: 0.74, envMapIntensity: 1.15,
    vertexColors: true,
  });
  material.name = 'vertical-metal';
  return patchWorldProjection(material, 1.2, { includeRoughness: true });
}

/** Reflective architectural glass for canopies, skylights, and kiosk glazing. */
export function createGlassMaterial() {
  const material = new THREE.MeshStandardMaterial({
    color: 0x3b5d70, emissive: 0x0b1f2b, emissiveIntensity: 0.25,
    roughness: 0.09, metalness: 0.36, envMapIntensity: 1.45,
  });
  material.name = 'vertical-glass';
  return material;
}

/** High-res 1024x1024 4-quadrant botanical PBR foliage atlas (oak/maple/palm/conifer). */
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
      // 5-lobed palmate maple contour (lobes at 0, ±1.05, ±2.05)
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
  // Base sits at palmBaseY=996 (Three v~0.97) and tip at palmTipY=532 (Three v~0.52).
  const palmBaseY = 996, palmTipY = 532, palmSpan = palmBaseY - palmTipY;
  // Core webbed rachis strip prevents thin wireframe dropout at oblique/distant mips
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
  // 32 wide overlapping curved pinnate leaflets per side, guaranteed strictly inside y in [520, 1004]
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
  const normalMap = normalMapFromHeight(heights, size, 1.45, 'foliage-leaf-normal');
  const uTime = { value: 0.0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    alphaTest: 0.36, transparent: false, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide,
    roughness: 0.64, metalness: 0.0, envMapIntensity: 0.86, vertexColors: true,
  });
  material.name = 'vertical-foliage';
  material.userData.timeUniform = uTime;
  material.onBeforeCompile = shader => {
    shader.uniforms.uFoliageTime = uTime;
    shader.vertexShader = `uniform float uFoliageTime;\nvarying vec3 vFoliageWorldPos;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', `
        vec4 _foliageW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          _foliageW = instanceMatrix * _foliageW;
          float gust = sin(uFoliageTime * 1.45 + instanceMatrix[3][0] * 0.28 + position.y * 0.85);
          float flutter = cos(uFoliageTime * 2.85 + instanceMatrix[3][2] * 0.42 + position.x * 2.2);
          float hWeight = clamp(position.y / 6.0, 0.0, 1.2);
          transformed.x += (gust * 0.045 + flutter * 0.016) * hWeight;
          transformed.z += (flutter * 0.038 + gust * 0.014) * hWeight;
        #endif
        vFoliageWorldPos = (modelMatrix * _foliageW).xyz;
        #include <project_vertex>`);
    shader.fragmentShader = `varying vec3 vFoliageWorldPos;\n${shader.fragmentShader}`
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // Warm sunlit leaf subsurface scatter translucency + dappled micro-tonality
        float dapple = 0.94 + 0.06 * sin(vFoliageWorldPos.x * 1.9 + vFoliageWorldPos.z * 2.3);
        reflectedLight.directDiffuse *= dapple;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.11, 0.14, 0.05);`);
  };
  material.customProgramCacheKey = () => 'vertical-foliage-atlas-v2';
  return material;
}

/** 512x512 deeply furrowed bark PBR material with vertex-color root/crotch AO. */
export function createBarkMaterial() {
  const size = 512;
  const diffuse = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const ridge = tileNoise(u * 4, v * 0.5, 16, 907);
    const fissure = smoothstepBark(0.32, 0.62, tileNoise(u * 6 + 0.17, v * 0.8, 12, 911));
    const lenticel = tileNoise(u * 12, v * 4, 8, 923) * 0.16;
    const grain = hash2(x, y, 919);
    const h = ridge * 0.52 + fissure * 0.34 + grain * 0.14;
    heights[y * size + x] = h;
    const base = 134 + fissure * 56 + ridge * 38 + lenticel * 18 + (grain - 0.5) * 14;
    const at = (y * size + x) * 4;
    diffuse[at] = Math.min(255, Math.round(base * 1.04));
    diffuse[at + 1] = Math.min(255, Math.round(base * 0.95));
    diffuse[at + 2] = Math.min(255, Math.round(base * 0.86));
    diffuse[at + 3] = 255;
  }
  function smoothstepBark(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }
  const map = makeDataTexture(diffuse, size, size, { srgb: true, anisotropy: 4, name: 'bark-albedo' });
  const normalMap = normalMapFromHeight(heights, size, 1.9, 'bark-normal');
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map, normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15), roughness: 0.92, metalness: 0.0,
    vertexColors: true, envMapIntensity: 0.65,
  });
  material.name = 'vertical-bark';
  return material;
}

/** Animated rippling coastal water material for Blackwater Bay. */
export function createWaterMaterial() {
  const size = 256;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const swellA = Math.sin((u * 3 + v * 2) * Math.PI * 2) * 0.25;
    const swellB = Math.cos((u * 2 - v * 5) * Math.PI * 2) * 0.2;
    const ripple = fbmTile(u, v, 8, 3, 1013) * 0.65;
    heights[y * size + x] = swellA + swellB + ripple;
  }
  const normalMap = normalMapFromHeight(heights, size, 1.4, 'water-normal');
  const uTime = { value: 0.0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0x0b2a3b, normalMap, normalScale: new THREE.Vector2(0.48, 0.48),
    roughness: 0.08, metalness: 0.22, envMapIntensity: 1.5,
  });
  material.name = 'blackwater-bay';
  material.userData.timeUniform = uTime;
  material.onBeforeCompile = shader => {
    shader.uniforms.uWaterTime = uTime;
    shader.vertexShader = `varying vec3 vWaterWorld;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', `
        vec4 _waterWorld = modelMatrix * vec4(transformed, 1.0);
        vWaterWorld = _waterWorld.xyz;
        #include <project_vertex>`);
    shader.fragmentShader = `varying vec3 vWaterWorld; uniform float uWaterTime;\n${shader.fragmentShader}`
      .replace('#include <normal_fragment_maps>', `
        vec2 wUv1 = vWaterWorld.xz * 0.032 + vec2(uWaterTime * 0.022, uWaterTime * 0.015);
        vec2 wUv2 = vWaterWorld.xz * 0.055 + vec2(-uWaterTime * 0.018, uWaterTime * 0.024);
        vec3 wN1 = texture2D(normalMap, wUv1).xyz * 2.0 - 1.0;
        vec3 wN2 = texture2D(normalMap, wUv2).xyz * 2.0 - 1.0;
        vec3 mapN = normalize(vec3((wN1.xy + wN2.xy) * normalScale, 1.0));
        normal = normalize(tbn * mapN);`);
  };
  material.customProgramCacheKey = () => 'blackwater-bay-water-v1';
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
