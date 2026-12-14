import * as THREE from 'three';
import { BAY_PATTERNS, FACADE_BAY, FACADE_PANES, FACADE_PIXELS, FACADE_STOREY, MIN_WINDOW_STOREY, WINDOW_HEAD_GAP } from './facade-grid.js';

const TILE = 512, GUTTER = 16, INNER = TILE - GUTTER * 2, WIDTH = TILE * 4, HEIGHT = TILE * 4;
const BAY = 120; // 4x4 bays of 120x120 px inside 480x480 INNER tile (2x pixel density)
export const FACADE_STYLES = [
  'curtain-wall',
  'limestone',
  'brick',
  'ribbon-windows',
  'metal-grid',
  'stucco',
  'cyber-ribbed',
  'neo-tiled',
];

export function facadeUV(style, windowLighting = 'dark') {
  const tile = style + (windowLighting === 'lit' ? 8 : 0);
  return [(tile % 4 * TILE + GUTTER) / WIDTH, (Math.floor(tile / 4) * TILE + GUTTER) / HEIGHT, INNER / WIDTH, INNER / HEIGHT];
}

function tileHash(x, y, salt = 0) {
  let n = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ salt;
  n = Math.imul(n ^ (n >>> 13), 3266489917);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function facadePixel(style, x, y, lit) {
  const bx = x % BAY, by = y % BAY;
  const grain = (tileHash(x, y, 17) - 0.5) * 9.0;
  const fine = (tileHash(Math.floor(x / 2), Math.floor(y / 2), 91) - 0.5) * 7.0;
  const macro = (tileHash(Math.floor(x / 10), Math.floor(y / 10), 419) - 0.5) * 8.0;
  const noise = grain + fine;
  const [px0, px1, py0, py1] = FACADE_PANES[style].map(v => v * 2);
  // Panes come from the shared table, so interiors and breakage match them exactly.
  const window = bx >= px0 && bx < px1 && by >= py0 && by < py1;
  let color, frame = false, ao = 255, rough = 216, metal = 10, height = 0.65;

  if (style === 0) {
    // Architectural glass curtain wall: bright neutral anodized spandrel + sleek aluminum mullions (takes building tint cleanly)
    const spandrel = by < 30;
    const spandrelRecess = spandrel && by > 3 && by < 26 && bx > 5 && bx < 115;
    const microRib = spandrelRecess && (by % 6 === 0);
    const panelCap = by === 29 || by === 30 || by === 0 || by === 1;
    color = spandrel
      ? [136 + (microRib ? 10 : 0) + fine * 0.25, 148 + (microRib ? 10 : 0) + fine * 0.25, 156 + (microRib ? 11 : 0) + fine * 0.25]
      : [164 + noise * 0.3, 182 + noise * 0.3, 192 + noise * 0.3];
    if (panelCap) { ao = 196; height = 0.44; }
    else height = spandrel ? (spandrelRecess ? 0.50 : 0.72) : 0.48;
    frame = bx < 5 || bx > 116 || Math.abs(by - 30) <= 1 || by > 117;
    rough = spandrel ? 86 : 68;
    metal = spandrel ? 162 : 142;
  } else if (style === 1) {
    // Dressed Portland/travertine limestone ashlar with refined hairline joints & carved stone sills
    const courseH = 30;
    const courseIdx = Math.floor(y / courseH);
    const courseSeam = (y % courseH) === 0;
    const vertSeam = ((x + (courseIdx % 2) * 30) % 60) === 0;
    const blockTint = (tileHash(Math.floor((x + (courseIdx % 2) * 30) / 60), courseIdx, 103) - 0.5) * 15;
    const vein = Math.sin(y * 0.45 + tileHash(Math.floor(x / 6), courseIdx, 317) * 6.28) * 3.5;
    const pit = tileHash(x, y, 521) > 0.965 ? -13 : 0;
    color = [
      214 + noise * 0.45 + macro * 0.35 + blockTint + vein + pit,
      208 + noise * 0.45 + macro * 0.35 + blockTint + vein + pit,
      194 + noise * 0.42 + macro * 0.35 + blockTint + vein * 0.8 + pit,
    ];
    if (courseSeam || vertSeam) {
      color = [176, 171, 160]; ao = 204; height = 0.48;
    } else {
      height = 0.72 + noise * 0.008 + pit * 0.008;
    }
    const sill = bx >= 36 && bx <= 88 && by >= 17 && by < 24;
    const lintel = bx >= 36 && bx <= 88 && by >= 102 && by <= 112;
    const keystone = lintel && bx >= 56 && bx <= 66;
    frame = (bx >= 36 && bx <= 87 && by >= 18 && by <= 108 && !window);
    if (sill) { color = [226, 221, 208]; ao = 250; height = 0.96; }
    else if (lintel) { color = keystone ? [224, 219, 206] : [206, 200, 188]; ao = keystone ? 242 : 196; height = keystone ? 0.96 : 0.90; }
    rough = 216; metal = 4;
  } else if (style === 2) {
    // Authentic fine-scale running-bond brickwork (realistic ~27cm x 15cm brick scale) + carved stone lintel & sill
    const courseH = 5, brickW = 12;
    const rowIdx = Math.floor(y / courseH);
    const mortarH = (y % courseH) === 0;
    const mortarV = ((x + (rowIdx % 2) * 6) % brickW) === 0;
    const brickIdX = Math.floor((x + (rowIdx % 2) * 6) / brickW);
    const brickVar = (tileHash(brickIdX, rowIdx, 211) - 0.5) * 34;
    const brickWarm = (tileHash(brickIdX, rowIdx, 733) - 0.5) * 14;
    if (mortarH || mortarV) {
      color = [170 + grain * 0.4, 162 + grain * 0.4, 150 + grain * 0.4];
      ao = 198;
      height = 0.46;
    } else {
      color = [
        186 + brickVar + brickWarm + noise * 0.45 + macro * 0.3,
        134 + brickVar * 0.72 + noise * 0.38 + macro * 0.25,
        110 + brickVar * 0.55 - brickWarm * 0.35 + noise * 0.32 + macro * 0.22,
      ];
      ao = 250;
      height = 0.78 + brickVar * 0.0025 + grain * 0.004;
    }
    const sill = bx >= 26 && bx <= 92 && by >= 23 && by < 30;
    const lintel = bx >= 26 && bx <= 92 && by >= 96 && by <= 105;
    frame = bx >= 26 && bx <= 91 && by >= 24 && by <= 102 && !window;
    if (sill) { color = [212, 206, 194]; ao = 248; height = 0.94; }
    else if (lintel) { color = [194, 188, 176]; ao = 204; height = 0.90; }
    rough = 232; metal = 0;
  } else if (style === 3) {
    // Modernist smooth precast architectural concrete with recessed ribbon glazing & sun-baffle spandrels
    const cornice = by < 22 || by > 108;
    const seam = bx === 0 || by === 22 || by === 108;
    const panelTone = (tileHash(Math.floor(x / 60), Math.floor(y / 60), 509) - 0.5) * 10;
    const tieHole = (Math.hypot((bx % 60) - 30, by - 11) < 1.8) || (Math.hypot((bx % 60) - 30, by - 114) < 1.8);
    color = cornice
      ? [178 + noise * 0.38 + macro * 0.3 + panelTone, 182 + noise * 0.38 + macro * 0.3 + panelTone, 176 + noise * 0.38 + macro * 0.3 + panelTone]
      : [212 + noise * 0.4 + macro * 0.3 + panelTone, 212 + noise * 0.4 + macro * 0.3 + panelTone, 204 + noise * 0.4 + macro * 0.3 + panelTone];
    if (seam) { ao = 196; color = [156, 160, 156]; height = 0.50; }
    else if (tieHole) { ao = 166; color = [132, 136, 134]; height = 0.40; }
    else height = cornice ? 0.78 : 0.66 + grain * 0.005;
    frame = by >= 34 && by < 38 || by >= 92 && by <= 96 || bx < 4;
    rough = cornice ? 154 : 182;
    metal = cornice ? 26 : 12;
  } else if (style === 4) {
    // Refined large-format brushed architectural metal composite panels (neutral bright aluminum base takes any tint)
    const panelV = (bx % 60) === 0, panelH = (by % 40) === 0;
    const panelShade = (tileHash(Math.floor(x / 60), Math.floor(y / 40), 331) - 0.5) * 14;
    const brush = (tileHash(x, Math.floor(y / 3), 607) - 0.5) * 5;
    color = (panelV || panelH)
      ? [144, 150, 154]
      : [188 + panelShade + brush, 192 + panelShade + brush, 194 + panelShade + brush];
    ao = (panelV || panelH) ? 200 : 248;
    frame = bx >= 13 && bx <= 110 && by >= 11 && by <= 105 && !window && (bx < 16 || bx > 107 || by < 14 || by > 102);
    rough = 96 + (panelV || panelH ? 42 : 0);
    metal = 166;
    height = (panelV || panelH) ? 0.48 : 0.74;
  } else if (style === 5) {
    // Warm hand-troweled mineral stucco / Venetian plaster with subtle stringcourse & stone trim
    const plasterWave = Math.sin(x * 0.09 + y * 0.06) * 4.5 + Math.cos(x * 0.05 - y * 0.11) * 3.5;
    color = [
      222 + noise * 0.42 + macro * 0.45 + plasterWave,
      214 + noise * 0.42 + macro * 0.45 + plasterWave,
      198 + noise * 0.40 + macro * 0.45 + plasterWave * 0.9,
    ];
    const ledge = by >= 108 && by <= 115;
    if (ledge) { color = [196, 192, 180]; ao = 212; height = 0.86; }
    else height = 0.70 + noise * 0.010;
    const sill = bx >= 38 && bx <= 86 && by >= 30 && by < 36;
    const lintel = bx >= 38 && bx <= 86 && by >= 92 && by <= 99;
    frame = bx >= 38 && bx <= 86 && by >= 31 && by <= 97 && !window;
    if (sill) { color = [228, 222, 208]; ao = 248; height = 0.94; }
    else if (lintel) { color = [206, 200, 186]; ao = 204; height = 0.88; }
    rough = 226; metal = 2;
  } else if (style === 6) {
    // Contemporary ribbed high-rise curtain wall (neutral architectural titanium/bronze base takes diverse tower palettes)
    const fin = bx < 9 || bx > 111;
    const spandrel = by < 16 || by > 112;
    const rib = spandrel && (by % 4 === 0);
    color = fin ? [134, 140, 146] : spandrel ? [108 + (rib ? 12 : 0), 116 + (rib ? 12 : 0), 122 + (rib ? 12 : 0)] : [146, 160, 168];
    frame = fin || spandrel;
    rough = fin ? 84 : 78;
    metal = 168;
    height = fin ? 0.94 : (spandrel ? (rib ? 0.68 : 0.56) : 0.50);
  } else {
    // Contemporary large-format architectural terracotta / glazed ceramic rainscreen cladding
    const tileV = (x % 40) === 0, tileH = (y % 24) === 0;
    const tileTint = (tileHash(Math.floor(x / 40), Math.floor(y / 24), 467) - 0.5) * 14;
    const subtleFlute = (y % 6 === 0) ? -4 : 0;
    color = (tileV || tileH)
      ? [154, 152, 146]
      : [198 + tileTint + grain * 0.25 + subtleFlute, 196 + tileTint + grain * 0.25 + subtleFlute, 190 + tileTint + grain * 0.25 + subtleFlute];
    ao = (tileV || tileH) ? 202 : 250;
    frame = bx >= 24 && bx <= 95 && by >= 24 && by <= 99 && !window;
    rough = (tileV || tileH) ? 196 : 118;
    metal = 14;
    height = (tileV || tileH) ? 0.48 : 0.78;
  }

  if (frame) {
    const darkMetal = style === 0 || style === 4 || style === 6;
    color = darkMetal ? [116, 124, 130] : (style === 7 ? [146, 148, 148] : [184, 180, 172]);
    ao = 216;
    rough = darkMetal ? 82 : 148;
    metal = darkMetal ? 162 : 34;
    height = 0.88;
  }
  if (window) {
    // Clean glass base in atlas; crisp anti-aliased mullions & 3D recessed reveals are evaluated per-building in shader.
    color = lit ? [204, 210, 198] : [58 + Math.floor(by / 11), 84 + Math.floor(by / 9), 98 + Math.floor(by / 8)];
    const edge = Math.min(bx - px0, px1 - 1 - bx, by - py0, py1 - 1 - by);
    ao = edge < 4 ? 176 : 255;
    rough = 16;
    metal = (style === 0 || style === 6) ? 136 : 74;
    height = 0.08;
  }
  return { color, emission: window && lit ? [154, 146, 108] : [0, 0, 0], orm: [ao, rough, metal], height };
}

// Compile the same jamb coordinates used by window openings into the shader.
// Re-map just the horizontal stretches of wall, glass and wall in each bay.
const paneGridGLSL = `
  const vec4 atlasPanes[${FACADE_PANES.length}] = vec4[](
    ${FACADE_PANES.map(([l, r, b, t]) => `vec4(${l}, ${b}, ${r}, ${t}) / ${FACADE_PIXELS}.0`).join(',\n    ')}
  );
  vec2 facadeJambs(int pattern, int col, vec2 original) {
    ${BAY_PATTERNS.map((sequence, index) => !sequence.length ? '' : `
    if (pattern == ${index}) {
      const vec2 jambs[${sequence.length}] = vec2[](${sequence.map(([l, r]) => `vec2(${l}, ${r})`).join(', ')});
      return jambs[col % ${sequence.length}] / ${FACADE_PIXELS}.0;
    }`).join('')}
    return original;
  }
  float atlasCoord(float x, vec2 opening, vec2 tile) {
    if (x < opening.x) return x * tile.x / opening.x;
    if (x < opening.y) return mix(tile.x, tile.y, (x - opening.x) / (opening.y - opening.x));
    return 1.0 - (1.0 - x) * (1.0 - tile.y) / max(1.0 - opening.y, 0.001);
  }
`;

const windowHashGLSL = `
  uint buildingWindowHash(uint n) {
    n = (n ^ (n >> 16u)) * 0x85ebca6bu;
    n = (n ^ (n >> 13u)) * 0xc2b2ae35u;
    return n ^ (n >> 16u);
  }
`;

export const INTERIOR_CLIP_DOORS = 4;
export function interiorClipUniforms() {
  return {
    interiorDoorCenter: { value: Array.from({ length: INTERIOR_CLIP_DOORS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    interiorDoorHalf: { value: Array.from({ length: INTERIOR_CLIP_DOORS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    interiorCavity: { value: new THREE.Vector4(0, 0, 0, 0) },
    interiorCavityRange: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
}

export function patchInteriorClip(material, uniforms) {
  const previous = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `varying vec3 vInteriorClip;\n${shader.vertexShader}`.replace('#include <project_vertex>', `#include <project_vertex>
      vec4 interiorClipWorld = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        interiorClipWorld = instanceMatrix * interiorClipWorld;
      #endif
      vInteriorClip = (modelMatrix * interiorClipWorld).xyz;`);
    shader.fragmentShader = `varying vec3 vInteriorClip;
      uniform vec4 interiorDoorCenter[${INTERIOR_CLIP_DOORS}];
      uniform vec4 interiorDoorHalf[${INTERIOR_CLIP_DOORS}];
      uniform vec4 interiorCavity;
      uniform vec4 interiorCavityRange;
      ${shader.fragmentShader}`.replace('void main() {', `void main() {
      for (int i = 0; i < ${INTERIOR_CLIP_DOORS}; i++) {
        vec4 door = interiorDoorCenter[i], size = interiorDoorHalf[i];
        if (size.w < .5) continue;
        vec3 d = vInteriorClip - door.xyz;
        float c = cos(door.w), s = sin(door.w);
        vec2 local = vec2(d.x * c - d.z * s, d.x * s + d.z * c);
        if (abs(local.x) < size.x && abs(d.y) < size.y && abs(local.y) < size.z) discard;
      }
      if (interiorCavity.w > .5 && vInteriorClip.y > interiorCavityRange.x && vInteriorClip.y < interiorCavityRange.y) {
        vec2 d = vInteriorClip.xz - interiorCavity.xy;
        float c = cos(interiorCavity.z), s = sin(interiorCavity.z);
        vec2 local = vec2(d.x * c - d.y * s, d.x * s + d.y * c);
        bool inside = true;
        if (interiorCavity.w < 1.5) inside = abs(local.x) < interiorCavityRange.z && abs(local.y) < interiorCavityRange.w;
        else if (interiorCavity.w < 2.5) {
          for (int k = 0; k < 6; k++) {
            float a = .5235988 + float(k) * 1.0471976;
            if (dot(local, vec2(cos(a), sin(a))) > interiorCavityRange.z) inside = false;
          }
        } else inside = length(local) < interiorCavityRange.z;
        if (inside) discard;
      }`);
  };
  material.customProgramCacheKey = () => `${key}|interior-clip-v1`;
  return material;
}

export function createFacadeMaterial() {
  const diffuse = new Uint8Array(WIDTH * HEIGHT * 4);
  const emission = new Uint8Array(diffuse.length);
  const orm = new Uint8Array(diffuse.length);
  const normal = new Uint8Array(diffuse.length);

  const styleHeights = Array.from({ length: FACADE_STYLES.length }, (_, style) => {
    const h = new Float32Array(INNER * INNER);
    for (let y = 0; y < INNER; y++) for (let x = 0; x < INNER; x++) {
      h[y * INNER + x] = facadePixel(style, x, y, false).height;
    }
    return h;
  });

  for (let tile = 0; tile < 16; tile++) {
    const style = tile % 8 % FACADE_STYLES.length, lit = tile >= 8;
    const hMap = styleHeights[style];
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const px = (x - GUTTER + INNER) % INNER, py = (y - GUTTER + INNER) % INNER;
      const pixel = facadePixel(style, px, py, lit);
      const at = ((Math.floor(tile / 4) * TILE + y) * WIDTH + tile % 4 * TILE + x) * 4;
      diffuse.set([...pixel.color, 255], at);
      emission.set([...pixel.emission, 255], at);
      orm.set([...pixel.orm, 255], at);
      const xm = (px - 1 + INNER) % INNER, xp = (px + 1) % INNER;
      const ym = (py - 1 + INNER) % INNER, yp = (py + 1) % INNER;
      const dx = (hMap[py * INNER + xp] - hMap[py * INNER + xm]) * 2.2;
      const dy = (hMap[yp * INNER + px] - hMap[ym * INNER + px]) * 2.2;
      const inv = 1 / Math.hypot(dx, dy, 1);
      normal[at] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      normal[at + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      normal[at + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[at + 3] = 255;
    }
  }
  const texture = (data, name, srgb = true) => {
    const map = new THREE.DataTexture(data, WIDTH, HEIGHT);
    map.name = name;
    map.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  };
  const ormMap = texture(orm, 'building-facade-orm', false);
  const normalMap = texture(normal, 'building-facade-normal', false);
  const uWindowGlow = { value: 0.28 };
  const uSkyHorizon = { value: new THREE.Vector3(0.92, 1.24, 1.62) };
  const uSkyZenith = { value: new THREE.Vector3(0.022, 0.145, 0.56) };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: texture(diffuse, 'building-facade-atlas', true),
    emissiveMap: texture(emission, 'building-window-lights', true),
    emissive: 0xffffff,
    emissiveIntensity: 0.34,
    roughnessMap: ormMap,
    metalnessMap: ormMap,
    normalMap,
    normalScale: new THREE.Vector2(0.88, 0.88),
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 1.45,
  });
  material.userData.windowGlowUniform = uWindowGlow;
  material.userData.skyHorizonUniform = uSkyHorizon;
  material.userData.skyZenithUniform = uSkyZenith;
  material.onBeforeCompile = shader => {
    shader.uniforms.uWindowGlow = uWindowGlow;
    shader.uniforms.uFacadeHorizon = uSkyHorizon;
    shader.uniforms.uFacadeZenith = uSkyZenith;
    shader.vertexShader = `attribute vec4 instanceUvRect;
      attribute float instanceWindowSeed;
      attribute vec4 instanceFacadeGrid;
      attribute vec2 facadeSpan;
      attribute float facadeFace;
      varying vec4 vFacadeRect;
      varying float vFacadeLocalY;
      varying float vFacadeWallH;
      varying float vFacadeWallW;
      varying float vFacadeAlong;
      varying vec3 vFacadeWorld;
      varying vec3 vFacadeWorldNorm;
      flat varying vec3 vBay;
      flat varying uint vBuildingSeed;
      flat varying uint vWindowSeed;
      flat varying uint vWindowFace;
      ${windowHashGLSL}
      ${shader.vertexShader}`
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vFacadeRect = instanceUvRect;
        vFacadeLocalY = position.y + 0.5;
        vFacadeWallH = 14.4;
        vFacadeWallW = 10.8;
        vFacadeAlong = uv.x * 10.8;
        #ifdef USE_INSTANCING
          float frontage = dot(facadeSpan, vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz)));
          float wallHeight = length(instanceMatrix[1].xyz);
          vFacadeWallH = wallHeight;
          vFacadeWallW = frontage;
          vFacadeAlong = uv.x * frontage;
          vFacadeLocalY *= wallHeight;
          float columns = facadeSpan.y > 0.5 ? instanceFacadeGrid.y : instanceFacadeGrid.x;
          if (columns < 1.0) columns = frontage / ${FACADE_BAY};
          vBay = vec3(frontage / columns, instanceFacadeGrid.zw);
          vMapUv *= vec2(columns, wallHeight / ${FACADE_STOREY}) * 0.25;
          vBuildingSeed = uint(instanceWindowSeed);
          uvec3 origin = uvec3(ivec3(round(instanceMatrix[3].xyz * 100.0)));
          vWindowSeed = buildingWindowHash(uint(instanceWindowSeed) ^ buildingWindowHash(origin.x)
            ^ buildingWindowHash(origin.y + 0x9e3779b9u) ^ buildingWindowHash(origin.z + 0x7f4a7c15u));
          vWindowFace = uint(facadeFace);
        #endif`)
      .replace('#include <project_vertex>', `
        vec4 _facadeWorld = vec4(transformed, 1.0);
        vec3 _facadeNorm = objectNormal;
        #ifdef USE_INSTANCING
          _facadeWorld = instanceMatrix * _facadeWorld;
          _facadeNorm = mat3(instanceMatrix) * _facadeNorm;
        #endif
        _facadeWorld = modelMatrix * _facadeWorld;
        vFacadeWorld = _facadeWorld.xyz;
        vFacadeWorldNorm = normalize(mat3(modelMatrix) * _facadeNorm);
        #include <project_vertex>`);

    shader.fragmentShader = `varying vec4 vFacadeRect;
      varying float vFacadeLocalY;
      varying float vFacadeWallH;
      varying float vFacadeWallW;
      varying float vFacadeAlong;
      varying vec3 vFacadeWorld;
      varying vec3 vFacadeWorldNorm;
      flat varying vec3 vBay;
      flat varying uint vBuildingSeed;
      flat varying uint vWindowSeed;
      flat varying uint vWindowFace;
      uniform float uWindowGlow;
      uniform vec3 uFacadeHorizon;
      uniform vec3 uFacadeZenith;
      ${windowHashGLSL}
      float facadeHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float facadeNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(facadeHash(i), facadeHash(i + vec2(1.0, 0.0)), f.x),
          mix(facadeHash(i + vec2(0.0, 1.0)), facadeHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      ${paneGridGLSL}
      ${shader.fragmentShader}`
      // Tint the cladding before overlaying the glass. Otherwise Three also
      // dyes the sky, curtains and reflections the colour of the bricks.
      .replace('#include <color_fragment>', '')
      .replace('#include <map_fragment>', `
        #include <color_fragment>
        uvec2 windowCell = uvec2(floor(vMapUv * 4.0));
        uint windowRandom = buildingWindowHash(vWindowSeed ^ buildingWindowHash(windowCell.x + 0x68bc21ebu)
          ^ buildingWindowHash(windowCell.y + 0x02e5be93u) ^ buildingWindowHash(vWindowFace + 0x967a889bu));
        uint bldgHash = buildingWindowHash(vBuildingSeed ^ 0x517cc1b7u);
        uint bldgHash2 = buildingWindowHash(bldgHash ^ 0x2f6e2b1u);
        float bldgToneA = float(bldgHash & 255u) / 255.0;
        float bldgToneB = float((bldgHash >> 8u) & 255u) / 255.0;
        float bldgToneC = float((bldgHash >> 16u) & 255u) / 255.0;
        int bldgMullion = int((bldgHash >> 24u) % 5u);
        int bldgPodium = int(bldgHash2 % 4u);
        int bldgBeltPeriod = 3 + int((bldgHash2 >> 4u) % 3u);
        int bldgBayGroup = 2 + int((bldgHash2 >> 8u) % 3u);
        int bldgExpr = int((bldgHash2 >> 12u) % 5u);
        int fStyle = clamp(int(floor(vFacadeRect.x * 4.0)) + (int(floor(vFacadeRect.y * 4.0)) & 1) * 4, 0, 7);
        bool isCurtain = (fStyle == 0 || fStyle == 6);
        bool isMetalStyle = (fStyle == 0 || fStyle == 4 || fStyle == 6);
        vec2 bayUv = fract(vMapUv * 4.0);
        vec4 tilePane = atlasPanes[fStyle], pRect = tilePane;
        pRect.xz = facadeJambs(int(vBay.y), int(windowCell.x), tilePane.xz);
        bool service = pRect.z <= pRect.x;
        float remaining = vFacadeWallH - float(windowCell.y) * ${FACADE_STOREY};
        bool attic = remaining < ${MIN_WINDOW_STOREY};
        if (!attic) pRect.w = min(pRect.w, (min(${FACADE_STOREY}, remaining) - ${WINDOW_HEAD_GAP}) / ${FACADE_STOREY});
        vec2 tileUv = vec2(atlasCoord(bayUv.x, pRect.xz, tilePane.xz),
          (attic || service) ? 0.05 : atlasCoord(bayUv.y, pRect.yw, tilePane.yw));
        vec2 atlasGrid = vMapUv + (tileUv - bayUv) * 0.25;

        vec2 windowAtlasOrigin = vFacadeRect.xy;
        if ((windowRandom & 15u) == 0u) {
          windowAtlasOrigin.y += vFacadeRect.y < 0.5 ? 0.5 : -0.5;
        }
        vec2 facadeAtlasUv = windowAtlasOrigin + fract(atlasGrid) * vFacadeRect.zw;
        vec2 facadeDx = dFdx(vMapUv) * vFacadeRect.zw;
        vec2 facadeDy = dFdy(vMapUv) * vFacadeRect.zw;
        ${THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )',
          'textureGrad( map, facadeAtlasUv, facadeDx, facadeDy )')}

        float isRevealHit = 0.0;
        float isMullionHit = 0.0;
        float isVerticalWall = step(0.15, 1.0 - abs(vFacadeWorldNorm.y));

        vec4 facadeOrm = textureGrad( roughnessMap, facadeAtlasUv, facadeDx, facadeDy );
        diffuseColor.rgb *= mix(0.72, 1.0, facadeOrm.r);
        vec2 footprint = max(fwidth(vMapUv * 4.0), vec2(0.0001));
        vec2 edge = min(bayUv - pRect.xy, pRect.zw - bayUv);
        vec2 coverage = smoothstep(-0.5 * footprint, 0.5 * footprint, edge);
        float isGlassPane = (attic || service) ? 0.0 : coverage.x * coverage.y * isVerticalWall;
        float detailFade = 1.0 - smoothstep(0.04, 0.24, length(footprint));
        float paneTint = float(windowRandom >> 24u) / 255.0;
        float roomSeedA = float((windowRandom >> 16u) & 255u) / 255.0;
        float roomSeedB = float((windowRandom >> 8u) & 255u) / 255.0;
        float roomLitPattern = 1.0;
        vec3 parallaxRoom = vec3(0.0);

        // Per-building cladding character (eliminates monotonous repeating tint across neighbors)
        vec3 wallShift = mix(
          mix(vec3(1.12, 1.03, 0.90), vec3(0.86, 0.96, 1.08), bldgToneA),
          mix(vec3(1.08, 0.94, 0.86), vec3(0.92, 1.04, 0.98), bldgToneB),
          0.5
        );
        // Curtain/metal towers pick cleanly from bright aluminum, champagne bronze, obsidian dark glass, or cool titanium
        if (isMetalStyle) {
          float metalMood = bldgToneC;
          if (metalMood < 0.25) wallShift *= 0.56;       // sleek obsidian dark-glass monolith
          else if (metalMood < 0.55) wallShift *= vec3(1.06, 0.98, 0.88); // warm champagne-bronze tower
          else if (metalMood < 0.80) wallShift *= vec3(0.96, 1.04, 1.12); // crisp silver-blue aluminum
          else wallShift *= 1.12;                        // bright architectural white-titanium
        }
        vec3 trimMatCol = isMetalStyle
          ? mix(vec3(0.16, 0.19, 0.22), vec3(0.42, 0.37, 0.31), bldgToneB)
          : mix(vec3(0.48, 0.45, 0.40), vec3(0.24, 0.27, 0.30), bldgToneC);

        vec3 dWx = dFdx(vFacadeWorld), dWy = dFdy(vFacadeWorld);
        vec2 dUx = dFdx(vMapUv), dUy = dFdy(vMapUv);
        if (isGlassPane > 0.01) {
          vec3 N = normalize(vFacadeWorldNorm);
          vec3 U = vec3(0.0, 1.0, 0.0);
          vec3 T = normalize(cross(U, N) + vec3(1e-5, 0.0, 0.0));
          float tSign = (dot(dWx, T) * dUx.x + dot(dWy, T) * dUy.x) >= 0.0 ? 1.0 : -1.0;
          T *= tSign;

          vec3 toCam = cameraPosition - vFacadeWorld;
          float camDist = length(toCam);
          vec3 eye = toCam / max(camDist, 1e-4);
          vec3 V = -eye;

          vec2 pSize = max(pRect.zw - pRect.xy, vec2(0.08));
          vec2 paneUv = clamp((bayUv - pRect.xy) / pSize, 0.0, 1.0);
          vec2 paneFw = clamp(footprint / pSize, vec2(0.002), vec2(0.08));

          // True 3D ray-traced window reveal box (tapered smoothly at extreme curved-wall grazing angles)
          float grazeTaper = smoothstep(0.06, 0.32, abs(dot(eye, N)));
          float revealDepth = (isCurtain ? 0.07 : (fStyle == 4 ? 0.12 : 0.21)) * (0.35 + 0.65 * grazeTaper);
          vec3 ray = vec3(dot(V, T), dot(V, U), max(dot(V, -N), 0.08));
          vec2 winM = vec2(vBay.x, ${FACADE_STOREY}) * pSize;
          vec3 rayBox = vec3(ray.x / winM.x, ray.y / winM.y, ray.z);
          float rTx = abs(rayBox.x) > 1e-3 ? (step(0.0, rayBox.x) - paneUv.x) / rayBox.x : 1e4;
          float rTy = abs(rayBox.y) > 1e-3 ? (step(0.0, rayBox.y) - paneUv.y) / rayBox.y : 1e4;
          float rTz = revealDepth / rayBox.z;
          float rHit = clamp(min(min(rTx, rTy), rTz), 0.0, rTz);

          if (rHit < rTz - 1e-4) {
            // Ray struck the recessed inner stone/metal reveal wall (jamb, top lintel soffit, or bottom inner sill)
            isRevealHit = 1.0;
            float depthFrac = clamp((rHit * rayBox.z) / max(revealDepth, 1e-3), 0.0, 1.0);
            vec3 revealTint = isMetalStyle
              ? trimMatCol * 0.92
              : mix(vec3(0.38, 0.33, 0.28), vec3(0.22, 0.20, 0.18), bldgToneB) * wallShift;
            float sideLight = 1.0;
            if (rHit == rTy) {
              // Top lintel soffit casts deep overhang shadow; bottom inner sill catches crisp sky light!
              sideLight = rayBox.y > 0.0 ? 0.44 : 1.24;
            } else {
              // Left/right masonry jamb: subtle directional bevel + depth falloff
              sideLight = rayBox.x > 0.0 ? 0.88 : 0.74;
            }
            float depthAo = mix(0.84, 0.27, depthFrac);
            diffuseColor.rgb = mix(diffuseColor.rgb, revealTint * sideLight * depthAo, isGlassPane);
            roomLitPattern = 0.0;
          } else {
            // Ray passed through the recessed reveal and struck the recessed glazing plane!
            vec2 glassUv = clamp(paneUv + rayBox.xy * rTz, 0.0, 1.0);

            // Varied anti-aliased per-building window mullions & transoms inside the recessed glass
            float mullMask = 0.0;
            float fwX = max(paneFw.x, 0.004), fwY = max(paneFw.y, 0.004);
            // Thin inner sash gasket around glass perimeter
            float sashEdge = max(
              1.0 - smoothstep(0.022, 0.022 + fwX * 1.4, min(glassUv.x, 1.0 - glassUv.x)),
              1.0 - smoothstep(0.018, 0.018 + fwY * 1.4, min(glassUv.y, 1.0 - glassUv.y))
            );
            mullMask = max(mullMask, sashEdge * 0.95);
            if (isCurtain) {
              // Curtain wall: subtle horizontal transom or vertical split varied per tower
              if (bldgMullion == 1 || bldgMullion == 3) {
                mullMask = max(mullMask, 1.0 - smoothstep(0.016, 0.016 + fwY * 1.5, abs(glassUv.y - 0.76)));
              }
              if (bldgMullion == 2 || bldgMullion == 4) {
                mullMask = max(mullMask, 1.0 - smoothstep(0.018, 0.018 + fwX * 1.5, abs(glassUv.x - 0.50)));
              }
              // Select high-tech curtain towers get subtle diagonal structural X-bracing behind glass
              if (bldgMullion == 3 && vFacadeWallH > 45.0) {
                float gx = fract(vFacadeAlong / 8.1);
                float gy = fract(vFacadeLocalY / 10.8);
                float dDiag = min(abs(gx - gy), abs(gx - (1.0 - gy)));
                float brace = 1.0 - smoothstep(0.045, 0.065, dDiag);
                mullMask = max(mullMask, brace * 0.82);
              }
            } else {
              // Masonry/residential/commercial: 5 distinct architectural window subdivisions
              if (bldgMullion == 0) {
                // Classic center casement + upper transom bar
                mullMask = max(mullMask, 1.0 - smoothstep(0.020, 0.020 + fwX * 1.5, abs(glassUv.x - 0.50)));
                mullMask = max(mullMask, 1.0 - smoothstep(0.018, 0.018 + fwY * 1.5, abs(glassUv.y - 0.72)));
              } else if (bldgMullion == 1) {
                // Clean horizontal upper transom + lower Juliet safety rail bar
                mullMask = max(mullMask, 1.0 - smoothstep(0.018, 0.018 + fwY * 1.5, abs(glassUv.y - 0.74)));
                mullMask = max(mullMask, (1.0 - smoothstep(0.014, 0.014 + fwY * 1.5, abs(glassUv.y - 0.26))) * 0.85);
              } else if (bldgMullion == 2) {
                // Sleek modern twin-casement (tall vertical center bar only)
                mullMask = max(mullMask, 1.0 - smoothstep(0.020, 0.020 + fwX * 1.5, abs(glassUv.x - 0.50)));
              } else if (bldgMullion == 3) {
                // Architectural triple-pane (two slender vertical mullions)
                mullMask = max(mullMask, 1.0 - smoothstep(0.017, 0.017 + fwX * 1.5, abs(glassUv.x - 0.333)));
                mullMask = max(mullMask, 1.0 - smoothstep(0.017, 0.017 + fwX * 1.5, abs(glassUv.x - 0.667)));
              } else {
                // Minimalist wide picture glazing with mid-transom
                mullMask = max(mullMask, 1.0 - smoothstep(0.018, 0.018 + fwY * 1.5, abs(glassUv.y - 0.66)));
              }
            }

            // Subtle barometric glass pane pillow-bow + per-pane tilt (iconic real skyscraper reflection distortion!)
            vec2 bow = (glassUv - 0.5) * 0.055;
            vec3 glassN = normalize(N + T * ((paneTint - 0.5) * 0.032 + bow.x) + U * ((roomSeedB - 0.5) * 0.024 + bow.y));
            float facing = clamp(abs(dot(glassN, eye)), 0.0, 1.0);
            float fresnel = 0.06 + 0.94 * pow(max(1.0 - facing, 1e-4), 3.8);

            // Exact ray-box 3D Parallax Interior Mapping behind the recessed glass plane
            float roomDepth = 0.88 + roomSeedA * 0.72;
            vec3 ro = vec3(glassUv.x, glassUv.y, 0.0);
            float tx = abs(ray.x) > 1e-3 ? (step(0.0, ray.x) - ro.x) / ray.x : 1e4;
            float ty = abs(ray.y) > 1e-3 ? (step(0.0, ray.y) - ro.y) / ray.y : 1e4;
            float tz = roomDepth / ray.z;
            float tHit = clamp(min(min(tx, ty), tz), 0.0, tz);
            vec3 hit = ro + ray * tHit;

            // Warm residential vs crisp architectural office interior palettes (cohesive per building, varied per room)
            bool warmInterior = !isCurtain || bldgToneC > 0.55;
            vec3 wallTint = warmInterior
              ? mix(vec3(0.84, 0.78, 0.69), vec3(0.75, 0.79, 0.76), roomSeedA)
              : mix(vec3(0.72, 0.77, 0.82), vec3(0.80, 0.78, 0.74), roomSeedB);
            vec3 floorTint = warmInterior ? vec3(0.50, 0.36, 0.24) : vec3(0.36, 0.40, 0.44);
            vec3 roomCol = wallTint;
            float lampEmit = 0.0;
            float depthShade = exp(-hit.z * 0.58);
            float fixtureStyle = fract(roomSeedA * 3.7 + roomSeedB * 2.1);

            if (tHit == tz) {
              float dado = step(hit.y, 0.28 + 0.08 * roomSeedA);
              roomCol = mix(wallTint, wallTint * 0.68, dado);
              float artW = 0.14 + 0.11 * roomSeedA;
              float artX = 0.38 + 0.24 * roomSeedB;
              float art = step(abs(hit.x - artX), artW) * step(abs(hit.y - 0.58), 0.14) * step(0.40, roomSeedB);
              roomCol = mix(roomCol, vec3(0.24, 0.30, 0.38), art * 0.65);
              float furn = step(hit.y, 0.22 + 0.22 * roomSeedA) * step(0.18, abs(hit.x - (0.35 + 0.3 * paneTint)));
              roomCol *= 1.0 - furn * 0.38;
              float screenGlow = step(abs(hit.x - 0.62), 0.12) * step(abs(hit.y - 0.44), 0.09) * step(0.78, roomSeedA);
              float wash = exp(-length(vec2(hit.x - (0.35 + 0.3 * fixtureStyle), hit.y - 0.88)) * 2.3);
              roomCol *= (0.50 + 0.80 * wash);
              roomCol += vec3(0.30, 0.54, 0.86) * screenGlow * 0.75;
              lampEmit = 0.36 + 0.64 * wash + screenGlow * 0.85;
            } else if (tHit == ty && ray.y > 0.0) {
              roomCol = vec3(0.88, 0.85, 0.80) * (0.64 + 0.36 * depthShade);
              float fixture = 0.0;
              if (fixtureStyle < 0.35) {
                vec2 cDist = abs(vec2(hit.x - 0.5, hit.z - roomDepth * 0.48));
                fixture = (1.0 - smoothstep(0.08, 0.14, cDist.x)) * (1.0 - smoothstep(0.06, 0.12, cDist.y));
              } else if (fixtureStyle < 0.70) {
                float barA = 1.0 - smoothstep(0.04, 0.08, abs(hit.x - 0.28));
                float barB = 1.0 - smoothstep(0.04, 0.08, abs(hit.x - 0.72));
                fixture = max(barA, barB) * smoothstep(0.10, 0.22, hit.z) * (1.0 - smoothstep(roomDepth - 0.22, roomDepth - 0.08, hit.z));
              } else {
                fixture = (1.0 - smoothstep(0.05, 0.12, abs(hit.z - roomDepth * 0.55))) * smoothstep(0.14, 0.26, hit.x) * (1.0 - smoothstep(0.74, 0.86, hit.x));
              }
              roomCol = mix(roomCol, vec3(1.5, 1.38, 1.18), fixture);
              lampEmit = 0.48 + fixture * 2.25;
            } else if (tHit == ty) {
              float pool = exp(-length(vec2(hit.x - 0.5, hit.z - roomDepth * 0.45)) * 2.1);
              roomCol = floorTint * (0.46 + 0.76 * pool + 0.22 * depthShade);
              lampEmit = 0.30 + 0.56 * pool;
            } else {
              float vAo = smoothstep(0.0, 0.16, hit.y) * (1.0 - smoothstep(0.84, 1.0, hit.y));
              roomCol = wallTint * (0.54 + 0.46 * vAo) * (0.58 + 0.48 * depthShade);
              lampEmit = 0.34 + 0.48 * depthShade;
            }

            float street = vBay.z * (1.0 - step(${FACADE_STOREY}, vFacadeLocalY));
            // Shop windows have shallow display cases. Project onto the
            // shelving and the return wall so the contents move with the
            // viewer, even at grazing angles along the pavement.
            bool shop = street > .5 && bldgPodium != 2 && (windowCell.x / 2u + (bldgHash & 3u)) % 3u != 0u;
            if (shop && detailFade > .05) {
              float depth = .26 + .14 * roomSeedA;
              float displayT = min(tHit, depth / ray.z);
              // Pin hits on the floor and ceiling to the case boundary.
              // Tiny negative hits otherwise wrap to the brightest shelf.
              vec3 display = clamp(ro + ray * displayT, 0.0, 1.0);
              float u = display.x + (display.z - depth) * sign(ray.x);
              float tiers = bldgPodium == 0 ? 3.0 : 4.0;
              vec2 slot = vec2(u * (6.0 + floor(4.0 * bldgToneB)), display.y * tiers);
              vec2 cell = fract(slot);
              float item = facadeHash(floor(slot) + roomSeedB * 17.0);
              float itemH = .32 + .47 * fract(item * 6.1);
              float itemW = .24 + item * .22;
              // Bottles with narrow necks alternate with boxed goods.
              float bottle = step(.52, fixtureStyle);
              itemW *= 1.0 - bottle * smoothstep(.55, .72, cell.y / itemH) * .68;
              float stocked = step(.18, item) * step(abs(cell.x - .5), itemW) * step(cell.y, itemH);
              vec3 cover = mix(vec3(.08,.19,.17), vec3(.85,.28,.09), fract(item * 9.4));
              cover = mix(cover, vec3(.90,.74,.45), step(.7, item) * .85);
              cover *= 1.0 - .56 * step(itemW - .085, abs(cell.x - .5));
              cover += vec3(.53,.44,.30) * step(abs(cell.y - itemH * .38),.065);
              cover += vec3(.64,.45,.19) * step(itemH - .075, cell.y) * bottle;
              float light = smoothstep(.65,.99,cell.y);
              vec3 timber = mix(vec3(.21,.108,.046), vec3(1.45,.89,.40), .24 + .76 * light);
              vec3 caseCol = mix(timber, cover, stocked);
              caseCol = mix(caseCol, vec3(.09,.054,.035), max(step(cell.y,.09),step(abs(u - .5),.013)));
              float amount = detailFade * smoothstep(.0,.025,display.y) * (1.0 - smoothstep(.96,1.0,display.y));
              roomCol = mix(roomCol, caseCol * (displayT == tx ? .54 : 1.0), amount);
              lampEmit = mix(lampEmit, .44 + .58 * light, amount);
            } else if (detailFade > .05) {
              // A hanging shade and its cord occupy a separate depth plane.
              // Occasional lit wall niches break up long, empty side walls.
              if (tHit == tx && roomSeedB > .32) {
                vec2 panel = abs(vec2(hit.z / roomDepth - .49, hit.y - .52));
                float border = max(panel.x, panel.y * .86);
                vec3 art = mix(vec3(.10,.08,.055), vec3(.78,.61,.38), step(border,.144));
                art *= .45 + .75 * smoothstep(.35,.58,hit.y + .13 * sin(hit.z * 14.0));
                roomCol = mix(roomCol, art, step(border,.16) * detailFade);
              }
              float pendantT = (.18 + paneTint * .32) / ray.z;
              if (warmInterior && pendantT < tHit && fixtureStyle < .66) {
                vec2 p = ro.xy + ray.xy * pendantT - vec2(.24 + .52 * roomSeedA, .55 + .22 * roomSeedB);
                float cone = step(abs(p.x), .091 - p.y * .39) * step(abs(p.y), .062);
                float cord = step(abs(p.x), .006) * step(.06,p.y);
                float pool = max(0.0, 1.0 - length(p) * 2.3);
                roomCol += vec3(.61,.34,.13) * pool * pool;
                roomCol = mix(roomCol, mix(vec3(.08),vec3(2.6,1.46,.52),cone), max(cord,cone) * detailFade);
                lampEmit += (cone * 1.34 + .30 * pool) * detailFade;
              }
            }

            // Linen roller shades and timber blinds. Fade individual slats
            // before they become smaller than a pixel.
            float shadeDrop = !shop && roomSeedB > .55 ? (.16 + fract(roomSeedB * 5.7) * .74) : 0.0;
            float inShade = smoothstep(1.0 - shadeDrop - fwY * 1.5, 1.0 - shadeDrop + fwY * 1.5, glassUv.y) * step(0.01, shadeDrop);
            float hemBar = (1.0 - smoothstep(0.012, 0.025, abs(glassUv.y - (1.0 - shadeDrop)))) * step(0.01, shadeDrop);
            vec3 shadeCol = mix(vec3(0.80, 0.77, 0.72), vec3(0.46, 0.50, 0.54), step(0.55, roomSeedA));
            if (roomSeedA > .36) {
              float slat = sin(glassUv.y * 106.814);
              float slatFade = 1.0 - smoothstep(.012,.04,fwY);
              shadeCol = mix(vec3(.34,.25,.18),vec3(.85,.77,.60),bldgToneC);
              shadeCol *= 1.0 + slatFade * (.19 * slat - .58 * smoothstep(.72,.99,slat));
            }
            roomCol = mix(roomCol, shadeCol * (0.94 - 0.16 * hemBar), inShade * 0.86);
            lampEmit = mix(lampEmit, 0.42, inShade * 0.62);

            float hasCurtain = shop ? 0.0 : step(0.52, paneTint) * (1.0 - inShade * 0.85) * (warmInterior ? 1.0 : 0.25);
            float drapeW = 0.17 + 0.04 * sin(glassUv.y * 4.2);
            float inDrape = (1.0 - smoothstep(drapeW - 0.03, drapeW + 0.03, min(glassUv.x, 1.0 - glassUv.x))) * hasCurtain;
            vec3 drapeCol = mix(vec3(.83,.65,.43),vec3(.33,.58,.56),roomSeedB);
            float pleat = sin(glassUv.x * 99.0 + glassUv.y * 1.6);
            roomCol = mix(roomCol, drapeCol * (.92 + .34 * pleat * detailFade), inDrape * .93);
            lampEmit = mix(lampEmit, 0.36, inDrape * 0.70);

            // Subtle top lintel shadow cast onto upper glass interior
            float lintelShadow = 1.0 - smoothstep(0.78, 1.0, glassUv.y);
            float frameAo = smoothstep(0.0, 0.06, min(min(glassUv.x, 1.0 - glassUv.x), min(glassUv.y, 1.0 - glassUv.y)));
            roomCol *= (0.72 + 0.28 * frameAo) * (0.72 + 0.28 * lintelShadow);
            parallaxRoom = roomCol;
            roomLitPattern = lampEmit * (0.60 + 0.40 * frameAo);

            // Per-building architectural glass coating tint + realistic sky/cloud/skyline reflections
            vec3 glassTint = mix(vec3(0.28, 0.56, 0.75), vec3(0.36, 0.66, 0.59), bldgToneA);
            glassTint = mix(glassTint, vec3(0.68, 0.54, 0.43), smoothstep(0.64, 0.96, bldgToneB));
            vec3 reflDir = reflect(-eye, glassN);
            float skyT = smoothstep(-0.08, 0.52, reflDir.y);
            float reflCloud = facadeNoise(reflDir.xz / max(abs(reflDir.y) + 0.25, 0.25) * 1.8);
            vec3 skyRefl = mix(uFacadeHorizon * 0.66, uFacadeZenith * 1.18 + uFacadeHorizon * 0.26, skyT);
            skyRefl = mix(skyRefl, uFacadeHorizon * 1.04, smoothstep(0.48, 0.80, reflCloud) * skyT * 0.48);
            float cityBand = 1.0 - smoothstep(-0.10, 0.06, reflDir.y);
            skyRefl = mix(skyRefl, skyRefl * 0.40 + vec3(0.05, 0.07, 0.09), cityBand * 0.64);
            skyRefl *= glassTint * (0.88 + 0.24 * paneTint);

            // The canopy shades street windows. Let the room show through
            // at eye level and favour sky reflections at grazing angles.
            float dayRoomVis = (isCurtain ? 0.035 : 0.072) + 0.14 * roomSeedA * roomSeedA
              + 0.19 * inShade + 0.16 * inDrape + (shop ? .44 : .13 * street);
            float reflAmt = clamp(fresnel * 0.74, isCurtain ? 0.18 : 0.095, 0.56);
            vec3 paneAlbedo = mix(roomCol * dayRoomVis, skyRefl, reflAmt) * (0.50 + 0.50 * frameAo);
            // Carry the skyline in the scene environment across adjacent
            // panes. The slight bow of each pane breaks up the reflection.
            #ifdef ENVMAP_TYPE_CUBE_UV
              vec3 reflected = textureCubeUV(envMap, envMapRotation * reflDir, 0.13).rgb;
              paneAlbedo = mix(paneAlbedo, reflected * glassTint, (isCurtain ? 0.43 : 0.23) * (1.0 - 0.65 * street));
            #endif

            // Composite crisp recessed mullions over the glass
            if (mullMask > 0.01) {
              isMullionHit = mullMask;
              vec3 mullCol = trimMatCol * (0.12 + 0.09 * lintelShadow);
              paneAlbedo = mix(paneAlbedo, mullCol, mullMask);
              roomLitPattern *= (1.0 - mullMask);
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, paneAlbedo, isGlassPane * 0.96);
          }
        } else if (service) {
          // Continuous recessed screens, with a ventilation grille at each
          // landing. Filter the slats to their mean as they become subpixel.
          float side = min(bayUv.x, 1.0 - bayUv.x);
          float vent = smoothstep(0.095, 0.12, side) * smoothstep(0.26, 0.28, bayUv.y)
            * (1.0 - smoothstep(0.82, 0.84, bayUv.y));
          float slat = cos(bayUv.y * 132.0) * (1.0 - smoothstep(0.01, 0.04, footprint.y));
          vec3 panel = mix(vec3(0.038, 0.062, 0.074), vec3(0.115, 0.078, 0.05), bldgToneA);
          float lip = 1.0 - smoothstep(0.035, 0.06, side);
          diffuseColor.rgb = mix(panel * mix(1.0, 0.47 + 0.34 * slat, vent), trimMatCol, lip);
          facadeOrm.gb = vec2(0.48, 0.58);
        } else {
          // Architectural cladding variation: per-building palette shift, 5 macro facade expression modes, belt courses, corner quoining & weathering
          diffuseColor.rgb *= wallShift;

          // Subtle per-floor stone/masonry batch drift + multi-scale world weathering (kills 4x4 tile repetition)
          float storeyTint = 0.95 + 0.08 * float((buildingWindowHash(uint(windowCell.y) + vWindowSeed) & 7u)) / 7.0;
          float macroA = facadeNoise(vFacadeWorld.xz * 0.045 + vec2(vFacadeWorld.y * 0.025, bldgToneA * 17.0));
          float macroB = facadeNoise(vFacadeWorld.xz * 0.17 + vec2(vFacadeWorld.y * 0.11, 5.3));
          float macroWeath = 0.89 + 0.16 * macroA + 0.07 * (macroB - 0.5);

          // Rainwater runoff streaks descending below sills & roofline parapet
          float streakN = facadeNoise(vec2(vFacadeWorld.x * 0.85 + vFacadeWorld.z * 0.85, vFacadeWorld.y * 0.13));
          float sillStreak = 1.0 - 0.10 * smoothstep(0.14, 0.28, bayUv.y) * (1.0 - smoothstep(0.28, 0.42, bayUv.y)) * streakN;
          float roofDrip = mix(0.84 + 0.10 * streakN, 1.0, smoothstep(0.0, 2.2, vFacadeWallH - vFacadeLocalY));

          float beltMod = 1.0;
          if (!isCurtain && isVerticalWall > 0.5 && vFacadeLocalY > 3.65) {
            float fwBay = max(max(footprint.x, footprint.y), 0.008);
            float inColSpan = smoothstep(pRect.x - fwBay, pRect.x + fwBay, bayUv.x) * (1.0 - smoothstep(pRect.z - fwBay, pRect.z + fwBay, bayUv.x));
            float inRowSpan = smoothstep(pRect.y - fwBay, pRect.y + fwBay, bayUv.y) * (1.0 - smoothstep(pRect.w - fwBay, pRect.w + fwBay, bayUv.y));
            if (bldgExpr == 0) {
              // Mode 0: Vertical Art-Deco / Chicago Pier & Recessed Spandrel Channels (eliminates punch-card grid!)
              vec3 spandrelCol = mix(diffuseColor.rgb * 0.56, trimMatCol * 0.78, 0.56);
              diffuseColor.rgb = mix(diffuseColor.rgb * 1.07, spandrelCol, inColSpan * 0.86);
              // Crisp vertical shadow groove along the recessed channel edge
              float chEdge = min(abs(bayUv.x - pRect.x), abs(bayUv.x - pRect.z));
              beltMod *= (1.0 - (1.0 - smoothstep(0.0, 0.032 + fwBay, chEdge)) * 0.20);
            } else if (bldgExpr == 1) {
              // Mode 1: Modernist Horizontal Ribbon Band Expression (links windows horizontally across each storey!)
              vec3 bandCol = mix(diffuseColor.rgb * 0.52, trimMatCol * 0.82, 0.62);
              diffuseColor.rgb = mix(diffuseColor.rgb * 1.06, bandCol, inRowSpan * 0.88);
              float underBand = smoothstep(pRect.y - 0.05, pRect.y, bayUv.y) * (1.0 - inRowSpan);
              beltMod *= (1.0 - underBand * 0.16);
            } else if (bldgExpr == 2) {
              // Mode 2: Classical Carved Masonry with Projecting Lintel Hoods & Stone Sills
              float hood = smoothstep(pRect.x - 0.04, pRect.x - 0.01, bayUv.x) * (1.0 - smoothstep(pRect.z + 0.01, pRect.z + 0.04, bayUv.x));
              float onLintel = hood * smoothstep(pRect.w, pRect.w + 0.02, bayUv.y) * (1.0 - smoothstep(pRect.w + 0.06, pRect.w + 0.09, bayUv.y));
              float onSill = hood * smoothstep(pRect.y - 0.07, pRect.y - 0.04, bayUv.y) * (1.0 - smoothstep(pRect.y - 0.01, pRect.y + 0.01, bayUv.y));
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + vec3(0.06, 0.055, 0.045), max(onLintel, onSill) * 0.72);
              float sillShadow = hood * smoothstep(pRect.y - 0.11, pRect.y - 0.07, bayUv.y) * (1.0 - smoothstep(pRect.y - 0.06, pRect.y - 0.04, bayUv.y));
              beltMod *= (1.0 - sillShadow * 0.22);
            } else if (bldgExpr == 3) {
              // Mode 3: Monumental Structural Super-Grid (smooth grouped 2x2 or 3x2 mega-bays!)
              float groupU = fract(vMapUv.x * 4.0 / float(bldgBayGroup));
              float onMegaPier = 1.0 - smoothstep(0.045, 0.075 + fwBay, min(groupU, 1.0 - groupU));
              float pierShade = (1.0 - smoothstep(0.07, 0.11 + fwBay, min(groupU, 1.0 - groupU))) * (1.0 - onMegaPier);
              float groupV = fract(max(vFacadeLocalY - 3.6, 0.0) / 7.2);
              float onMegaBeam = 1.0 - smoothstep(0.045, 0.075, min(groupV, 1.0 - groupV));
              diffuseColor.rgb = mix(diffuseColor.rgb * 0.94, diffuseColor.rgb * 1.13 + vec3(0.04), max(onMegaPier, onMegaBeam) * 0.72);
              beltMod *= (1.0 - pierShade * 0.16);
            } else {
              // Mode 4: Contemporary Recessed Picture-Frame Boxes around every window opening
              float dxWin = max(pRect.x - bayUv.x, bayUv.x - pRect.z);
              float dyWin = max(pRect.y - bayUv.y, bayUv.y - pRect.w);
              float winBoxDist = max(dxWin, dyWin);
              float inBoxFrame = (1.0 - smoothstep(0.045, 0.062 + fwBay, winBoxDist)) * step(0.0, winBoxDist);
              float boxDrop = (1.0 - smoothstep(0.062, 0.10 + fwBay, winBoxDist)) * (1.0 - inBoxFrame) * step(0.0, winBoxDist);
              diffuseColor.rgb = mix(diffuseColor.rgb, trimMatCol * 0.92, inBoxFrame * 0.78);
              beltMod *= (1.0 - boxDrop * 0.18);
            }

            // Rhythmic architectural belt courses / stringcourses (bright upper bevel + crisp shadow below!)
            float beltPeriodM = float(bldgBeltPeriod) * 3.6;
            float beltDist = mod(max(vFacadeLocalY - 3.6, 0.0), beltPeriodM);
            float onBelt = (1.0 - smoothstep(0.14, 0.22, beltDist)) * step(3.5, vFacadeLocalY) * step(1.4, vFacadeWallH - vFacadeLocalY);
            float underBeltShadow = smoothstep(0.0, 0.22, beltDist) * (1.0 - smoothstep(0.22, 0.55, beltDist)) * step(3.5, vFacadeLocalY);
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 1.14, trimMatCol * 1.45, 0.35), onBelt * 0.65);
            beltMod *= (1.0 - underBeltShadow * 0.16);
          }

          // Attic frieze & coping accent right below the roofline
          float friezeBand = (1.0 - smoothstep(1.10, 1.35, vFacadeWallH - vFacadeLocalY)) * smoothstep(0.10, 0.28, vFacadeWallH - vFacadeLocalY) * isVerticalWall;
          if (!isCurtain && friezeBand > 0.01) {
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.86 + trimMatCol * 0.18, friezeBand * 0.55);
          }

          // Structural corner piers / alternating stone quoining near wall edges
          float edgeDist = min(vFacadeAlong, max(vFacadeWallW - vFacadeAlong, 0.0));
          if (!isCurtain && vFacadeWallW > 6.0 && isVerticalWall > 0.5) {
            float quoinAlt = mod(floor(vFacadeLocalY * 1.4), 2.0);
            float cornerW = (fStyle == 1 || fStyle == 2 || fStyle == 5) ? (0.48 + 0.22 * quoinAlt) : 0.42;
            float inCorner = 1.0 - smoothstep(cornerW - 0.06, cornerW + 0.04, edgeDist);
            float cornerEdgeAO = (1.0 - smoothstep(0.0, 0.14, abs(edgeDist - cornerW))) * 0.14;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.09, inCorner * 0.45);
            beltMod *= (1.0 - cornerEdgeAO);
          }

          if (attic && isVerticalWall > 0.5) {
            float joint = smoothstep(0.0, 0.05, min(bayUv.x, 1.0 - bayUv.x));
            float underCoping = smoothstep(0.0, 0.42, vFacadeWallH - vFacadeLocalY);
            diffuseColor.rgb = mix(diffuseColor.rgb, trimMatCol * 0.43, 0.78)
              * (0.68 + 0.32 * joint) * (0.46 + 0.54 * underCoping);
          }

          float microGrain = 1.0 + (facadeHash(floor(vFacadeWorld.xz * 26.0 + vFacadeWorld.y * 26.0)) - 0.5) * 0.075 * detailFade;
          diffuseColor.rgb *= storeyTint * macroWeath * sillStreak * roofDrip * beltMod * microGrain;
        }

        // Varied architectural ground-floor podium bases (replaces the identical plaid skirt on every building!)
        float plinth = (1.0 - smoothstep(3.55, 3.85, vFacadeLocalY)) * isVerticalWall * vBay.z;
        float walls = plinth * (1.0 - isGlassPane);
        if (walls > 0.01) {
          float kick = 1.0 - smoothstep(0.42, 0.48, vFacadeLocalY);
          vec3 baseCoat = diffuseColor.rgb;
          if (bldgPodium == 0) {
            // Rusticated heavy ashlar stone podium courses
            float rustCourse = 1.0 - smoothstep(0.02, 0.06, fract(vFacadeLocalY * 1.35));
            baseCoat = mix(diffuseColor.rgb * 0.90, diffuseColor.rgb * 0.66, rustCourse * 0.65);
          } else if (bldgPodium == 1) {
            // Polished dark granite / basalt architectural base with subtle bronze datum line
            baseCoat = mix(vec3(0.075, 0.088, 0.098), diffuseColor.rgb * 0.55, 0.32);
            baseCoat += vec3(0.24, 0.16, 0.08) * (1.0 - smoothstep(0.014, 0.036, abs(vFacadeLocalY - 0.52)));
          } else if (bldgPodium == 2) {
            // Clean continuous architectural cladding down to a crisp granite water-table kickplate
            baseCoat = diffuseColor.rgb * 0.96;
          } else {
            // Smooth warm travertine / precast gallery base with recessed architectural horizontal joint
            float score = 1.0 - smoothstep(0.015, 0.04, abs(vFacadeLocalY - 1.85));
            baseCoat = mix(diffuseColor.rgb * 1.04, diffuseColor.rgb * 0.74, score * 0.75);
          }
          baseCoat = mix(baseCoat, vec3(0.06, 0.068, 0.074), kick * 0.85);
          diffuseColor.rgb = mix(diffuseColor.rgb, baseCoat, walls);
        }
        // Soft ground-level street splash & ambient occlusion darkening near sidewalk
        diffuseColor.rgb *= 1.0 - 0.34 * exp(-max(vFacadeLocalY, 0.0) * 2.4) * isVerticalWall;`)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = roughness * mix(facadeOrm.g, 0.21, isGlassPane);
        roughnessFactor = mix(roughnessFactor, 0.82, isRevealHit);
        roughnessFactor = mix(roughnessFactor, 0.36, isMullionHit);`)
      .replace('#include <metalnessmap_fragment>', `
        float metalnessFactor = metalness * mix(facadeOrm.b, 0.20, isGlassPane);
        metalnessFactor = mix(metalnessFactor, 0.06, isRevealHit);
        metalnessFactor = mix(metalnessFactor, 0.68, isMullionHit);`)
      // Three samples the normal map in both the object- and tangent-space
      // branches. Both must address the fitted atlas, including its gutters.
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replaceAll(
        'texture2D( normalMap, vNormalMapUv )',
        'mix(textureGrad(normalMap, facadeAtlasUv, facadeDx, facadeDy), vec4(0.5, 0.5, 1.0, 1.0), isGlassPane)'))
      .replace('#include <emissivemap_fragment>', `
        totalEmissiveRadiance *= textureGrad(emissiveMap, facadeAtlasUv, facadeDx, facadeDy).rgb;
        uint storey = buildingWindowHash(windowCell.y ^ vWindowSeed);
        float bank = float(buildingWindowHash(vWindowSeed) & 255u) / 255.;
        float temp = float(storey & 255u) / 255.;
        float warmth = smoothstep(.20,.78, mix(temp,bank,.38) + .22*(paneTint-.5));
        vec3 lamp = mix(vec3(1.58,.86,.44), vec3(.86,1.26,2.55), warmth);
        // Neighbouring panes in an apartment or an office suite share the
        // same dimmer. Keep a smaller independent variation for each room.
        uint suite = buildingWindowHash(storey ^ (windowCell.x / (isCurtain ? 4u : 2u)) ^ (vWindowFace * 0x68bc21ebu));
        float occRand = float(suite & 255u) / 255.0;
        float occupancy = vFacadeRect.y < 0.5 ? 1.65 : (occRand < 0.34 ? 0.12 : (occRand < 0.68 ? 0.62 : 1.34));
        vec3 roomTint = mix(vec3(1.0), max(parallaxRoom * 1.48, vec3(0.20)), isGlassPane);
        float glassOpen = (1.0 - isRevealHit) * isGlassPane;
        totalEmissiveRadiance *= lamp * roomTint * uWindowGlow * occupancy * (.65 + 1.15 * paneTint * paneTint) * roomLitPattern * glassOpen;`);
  };
  material.customProgramCacheKey = () => 'building-facade-atlas-v11';
  return material;
}
