import * as THREE from 'three';
import { FACADE_PANES } from './facade-windows.js';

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
  const noise = grain + fine;
  const [px0, px1, py0, py1] = FACADE_PANES[style].map(v => v * 2);
  // Panes come from the shared table, so interiors and breakage match them exactly.
  const window = bx >= px0 && bx < px1 && by >= py0 && by < py1;
  let color, frame = false, ao = 255, rough = 216, metal = 10, height = 0.65;

  if (style === 0) {
    // Architectural curtain-wall: brushed steel spandrels + double-glazed vision bays
    const spandrel = by < 28;
    const microRib = spandrel && (by % 6 === 0);
    color = spandrel ? [58 + (microRib ? 8 : 0), 78 + (microRib ? 8 : 0), 88 + (microRib ? 9 : 0)]
      : [112 + noise * 0.4, 146 + noise * 0.4, 158 + noise * 0.4];
    frame = bx < 5 || bx > 116 || Math.abs(by - 29) <= 2 || by > 116;
    rough = spandrel ? 86 : 48;
    metal = spandrel ? 168 : 135;
    height = spandrel ? (microRib ? 0.58 : 0.52) : 0.44;
  } else if (style === 1) {
    // Dressed limestone ashlar blocks with deeply beveled window reveals & projecting sills
    const courseSeam = by % 24 <= 1;
    const vertSeam = (bx + (Math.floor(by / 24) % 2) * 60) % 60 <= 1;
    const blockTint = (tileHash(Math.floor((x + (Math.floor(by / 24) % 2) * 60) / 60), Math.floor(y / 24), 103) - 0.5) * 14;
    color = [208 + noise * 0.5 + blockTint, 203 + noise * 0.5 + blockTint, 188 + noise * 0.5 + blockTint];
    if (courseSeam || vertSeam) {
      color = [156, 154, 143]; ao = 186; height = 0.44;
    } else {
      height = 0.72 + noise * 0.008;
    }
    const sill = bx >= 36 && bx <= 88 && by >= 18 && by < 24;
    const lintel = bx >= 36 && bx <= 88 && by >= 102 && by <= 110;
    frame = (bx >= 34 && bx <= 89 && by >= 18 && by <= 109 && !window);
    if (sill || lintel) { ao = sill ? 245 : 175; height = sill ? 0.94 : 0.90; }
    rough = 218; metal = 8;
  } else if (style === 2) {
    // Multi-tone running-bond brickwork with recessed mortar, stone lintel & sill
    const rowIdx = Math.floor(y / 10);
    const mortar = y % 10 <= 1 || (x + (rowIdx % 2) * 16) % 32 <= 1;
    const brickVar = (tileHash(Math.floor((x + (rowIdx % 2) * 16) / 32), rowIdx, 211) - 0.5) * 32;
    color = mortar ? [146, 139, 128] : [182 + brickVar + noise * 0.5, 134 + brickVar * 0.75 + noise * 0.4, 112 + brickVar * 0.6 + noise * 0.4];
    ao = mortar ? 162 : 248;
    height = mortar ? 0.40 : 0.80 + brickVar * 0.003;
    frame = bx >= 24 && bx <= 94 && by >= 24 && by <= 103 && !window;
    rough = 236; metal = 0;
  } else if (style === 3) {
    // Modernist precast concrete ribbon-window tower with sun-hoods
    const cornice = by < 20 || by > 110;
    const seam = bx < 3 || Math.abs(by - 20) <= 1;
    color = cornice ? [156 + noise * 0.4, 164 + noise * 0.4, 162 + noise * 0.4] : [212 + noise * 0.5, 215 + noise * 0.5, 205 + noise * 0.5];
    if (seam) { ao = 185; color = [138, 145, 143]; }
    frame = by >= 32 && by < 38 || by >= 92 && by <= 98 || bx < 4;
    rough = cornice ? 136 : 168;
    metal = cornice ? 48 : 24;
    height = cornice ? 0.76 : 0.66;
  } else if (style === 4) {
    // Brushed titanium metal cassette panels with chamfered shadow joints
    const panelV = (bx % 30) <= 2, panelH = (by % 24) <= 2;
    const panelShade = (tileHash(Math.floor(x / 30), Math.floor(y / 24), 331) - 0.5) * 14;
    color = (panelV || panelH) ? [68, 86, 92] : [114 + panelShade + noise * 0.3, 136 + panelShade + noise * 0.3, 139 + panelShade + noise * 0.3];
    ao = (panelV || panelH) ? 172 : 245;
    frame = bx < 10 || bx > 112 || by < 10 || by > 106;
    rough = 88 + (panelV || panelH ? 40 : 0);
    metal = 178;
    height = (panelV || panelH) ? 0.46 : 0.72;
  } else if (style === 5) {
    // Mediterranean/terrace textured stucco with arched shutters/frames & slab mouldings
    color = [218 + noise * 0.6, 212 + noise * 0.6, 194 + noise * 0.6];
    const ledge = by > 104 && by <= 114;
    if (ledge) { color = [168, 170, 158]; ao = 192; height = 0.84; }
    else height = 0.70 + noise * 0.01;
    frame = bx >= 36 && bx <= 88 && by >= 30 && by <= 98 && !window;
    rough = 228; metal = 4;
  } else if (style === 6) {
    // Cyberpunk dark-slate ribbed arcology curtain wall with slim vertical fins
    const fin = bx < 10 || bx > 110;
    const spandrel = by < 16 || by > 112;
    color = fin ? [52, 68, 78] : spandrel ? [44, 58, 66] : [88, 114, 128];
    frame = fin || spandrel;
    rough = fin ? 92 : 64;
    metal = 185;
    height = fin ? 0.92 : (spandrel ? 0.62 : 0.50);
  } else {
    // Neo-Tokyo urban ceramic-tiled commercial/residential tower
    const tileV = (x % 16) <= 1, tileH = (y % 12) <= 1;
    const tileTint = (tileHash(Math.floor(x / 16), Math.floor(y / 12), 467) - 0.5) * 16;
    color = (tileV || tileH) ? [132, 136, 134] : [188 + tileTint, 192 + tileTint, 190 + tileTint];
    ao = (tileV || tileH) ? 182 : 250;
    frame = bx >= 24 && bx <= 96 && by >= 24 && by <= 100 && !window;
    rough = (tileV || tileH) ? 205 : 108;
    metal = 18;
    height = (tileV || tileH) ? 0.45 : 0.76;
  }

  if (frame) {
    const darkMetal = style === 0 || style === 4 || style === 6;
    color = darkMetal ? [50, 70, 79] : (style === 7 ? [118, 128, 134] : [156, 160, 149]);
    ao = 208;
    rough = darkMetal ? 82 : 136;
    metal = darkMetal ? 182 : 42;
    height = 0.86;
  }
  if (window) {
    color = lit ? [196, 206, 194] : [45 + Math.floor(by / 11), 74 + Math.floor(by / 9), 89 + Math.floor(by / 8)];
    // Crisp central vertical mullion bar (keeping pane center bx=48..54 unobstructed)
    if (Math.abs(bx - 60) <= 1 && style !== 0 && style !== 6) {
      color = [92, 108, 114]; ao = 212; rough = 92; metal = 152; height = 0.68;
    } else if (style === 6 && (Math.abs(bx - 36) <= 1 || Math.abs(bx - 84) <= 1)) {
      color = [56, 74, 84]; ao = 218; rough = 86; metal = 175; height = 0.74;
    } else {
      const edge = Math.min(bx - px0, px1 - 1 - bx, by - py0, py1 - 1 - by);
      ao = edge < 4 ? 175 : 255;
      rough = 20;
      metal = (style === 0 || style === 6) ? 128 : 74;
      height = 0.10;
    }
  }
  return { color, emission: window && lit ? [154, 146, 108] : [0, 0, 0], orm: [ao, rough, metal], height };
}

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
      const dx = (hMap[py * INNER + xp] - hMap[py * INNER + xm]) * 2.6;
      const dy = (hMap[yp * INNER + px] - hMap[ym * INNER + px]) * 2.6;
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
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: texture(diffuse, 'building-facade-atlas', true),
    emissiveMap: texture(emission, 'building-window-lights', true),
    emissive: 0xffffff,
    emissiveIntensity: 0.32,
    roughnessMap: ormMap,
    metalnessMap: ormMap,
    normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 1.35,
  });
  material.userData.windowGlowUniform = uWindowGlow;
  material.onBeforeCompile = shader => {
    shader.uniforms.uWindowGlow = uWindowGlow;
    shader.vertexShader = `attribute vec4 instanceUvRect;
      attribute float instanceWindowSeed;
      attribute vec2 facadeSpan;
      attribute float facadeFace;
      varying vec4 vFacadeRect;
      varying float vFacadeLocalY;
      varying vec3 vFacadeWorld;
      varying vec3 vFacadeWorldNorm;
      flat varying uint vWindowSeed;
      flat varying uint vWindowFace;
      ${windowHashGLSL}
      ${shader.vertexShader}`
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vFacadeRect = instanceUvRect;
        vFacadeLocalY = position.y + 0.5;
        #ifdef USE_INSTANCING
          float frontage = dot(facadeSpan, vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz)));
          float wallHeight = length(instanceMatrix[1].xyz);
          vFacadeLocalY *= wallHeight;
          vec2 facadeScale = vec2(frontage / 10.8, wallHeight / 14.4);
          vMapUv *= facadeScale; vEmissiveMapUv *= facadeScale;
          #ifdef USE_ROUGHNESSMAP
            vRoughnessMapUv *= facadeScale;
          #endif
          #ifdef USE_METALNESSMAP
            vMetalnessMapUv *= facadeScale;
          #endif
          #ifdef USE_NORMALMAP
            vNormalMapUv *= facadeScale;
          #endif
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
      varying vec3 vFacadeWorld;
      varying vec3 vFacadeWorldNorm;
      flat varying uint vWindowSeed;
      flat varying uint vWindowFace;
      uniform float uWindowGlow;
      ${windowHashGLSL}
      float facadeHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      ${shader.fragmentShader}`
      .replace('#include <map_fragment>', `
        uvec2 windowCell = uvec2(floor(vMapUv * 4.0));
        uint windowRandom = buildingWindowHash(vWindowSeed ^ buildingWindowHash(windowCell.x + 0x68bc21ebu)
          ^ buildingWindowHash(windowCell.y + 0x02e5be93u) ^ buildingWindowHash(vWindowFace + 0x967a889bu));
        vec2 windowAtlasOrigin = vFacadeRect.xy;
        // Occasional exceptions to the dominant lit or unlit bank.
        if ((windowRandom & 15u) == 0u) {
          windowAtlasOrigin.y += vFacadeRect.y < 0.5 ? 0.5 : -0.5;
        }
        vec2 facadeAtlasUv = windowAtlasOrigin + fract(vMapUv) * vFacadeRect.zw;
        vec2 facadeDx = dFdx(vMapUv) * vFacadeRect.zw;
        vec2 facadeDy = dFdy(vMapUv) * vFacadeRect.zw;
        ${THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )',
          'textureGrad( map, facadeAtlasUv, facadeDx, facadeDy )')}
        vec2 bayUv = fract(vMapUv * 4.0);
        float isGlassPane = 0.0;
        #ifdef USE_ROUGHNESSMAP
          vec4 facadeOrm = textureGrad( roughnessMap, facadeAtlasUv, facadeDx, facadeDy );
          diffuseColor.rgb *= mix(0.66, 1.0, facadeOrm.r);
          isGlassPane = (1.0 - smoothstep(0.10, 0.22, facadeOrm.g)) * step(0.15, 1.0 - abs(vFacadeWorldNorm.y));
        #endif
        vec2 footprint = fwidth(vMapUv * 4.0);
        float detailFade = 1.0 - smoothstep(0.06, 0.30, length(footprint));
        float paneTint = float(windowRandom >> 24u) / 255.;
        if (isGlassPane > 0.01) {
          // Unloaded panes are simple coated glass. When the floor is
          // present its actual openings are cut out before this shading.
          vec3 eye = normalize(cameraPosition - vFacadeWorld);
          float facing = abs(dot(normalize(vFacadeWorldNorm), eye));
          float sky = smoothstep(-.2, .78, -eye.y);
          vec3 tint = mix(vec3(.026,.066,.094), vec3(.19,.34,.48), sky);
          tint += vec3(.15,.22,.29) * pow(1.0 - facing, 3.);
          tint *= (.83 + .31 * paneTint) * (.86 + .24 * bayUv.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, tint, isGlassPane * .88);
        } else {
          float storeyTint = 0.93 + 0.10 * float((buildingWindowHash(uint(windowCell.y) + vWindowSeed) & 7u)) / 7.0;
          float slabSeam = mix(0.91, 1.0, smoothstep(0.0, 0.05, bayUv.y));
          float rainStreak = 1.0 - 0.07 * smoothstep(0.45, 0.95, bayUv.y) * step(0.3, abs(bayUv.x - 0.5));
          float microGrain = 1.0 + (facadeHash(floor(vFacadeWorld.xz * 26.0 + vFacadeWorld.y * 26.0)) - 0.5) * 0.08 * detailFade;
          diffuseColor.rgb *= storeyTint * slabSeam * rainStreak * microGrain;
        }
        // A sill course and fluted plinth under the canopy, kept clear of
        // the actual panes. Fade fine grooves before they go subpixel.
        float plinth = 1.0 - smoothstep(3.6, 3.9, vFacadeLocalY);
        float groove = abs(fract(bayUv.x * 27.) - .5);
        float rib = mix(.76, .48 + .41 * smoothstep(.04,.19,groove), 1.-smoothstep(.003,.016,footprint.x));
        float kick = 1. - smoothstep(.46,.49,vFacadeLocalY);
        float walls = plinth * (1. - isGlassPane);
        vec3 baseCoat = mix(diffuseColor.rgb * rib * .87, vec3(.042,.055,.063), kick);
        baseCoat += vec3(.29,.17,.073) * (1.-smoothstep(.012,.03,abs(vFacadeLocalY-.51)));
        diffuseColor.rgb = mix(diffuseColor.rgb, baseCoat, walls);
        diffuseColor.rgb *= 1. - .38 * exp(-vFacadeLocalY * 3.);`)
      .replace('#include <roughnessmap_fragment>', THREE.ShaderChunk.roughnessmap_fragment.replace('texture2D( roughnessMap, vRoughnessMapUv )',
        'textureGrad( roughnessMap, windowAtlasOrigin + fract(vRoughnessMapUv) * vFacadeRect.zw, dFdx(vRoughnessMapUv) * vFacadeRect.zw, dFdy(vRoughnessMapUv) * vFacadeRect.zw )'))
      .replace('#include <metalnessmap_fragment>', THREE.ShaderChunk.metalnessmap_fragment.replace('texture2D( metalnessMap, vMetalnessMapUv )',
        'textureGrad( metalnessMap, windowAtlasOrigin + fract(vMetalnessMapUv) * vFacadeRect.zw, dFdx(vMetalnessMapUv) * vFacadeRect.zw, dFdy(vMetalnessMapUv) * vFacadeRect.zw )'))
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )',
        'textureGrad( normalMap, windowAtlasOrigin + fract(vNormalMapUv) * vFacadeRect.zw, dFdx(vNormalMapUv) * vFacadeRect.zw, dFdy(vNormalMapUv) * vFacadeRect.zw )'))
      .replace('#include <emissivemap_fragment>', `${THREE.ShaderChunk.emissivemap_fragment.replace('texture2D( emissiveMap, vEmissiveMapUv )',
        'textureGrad( emissiveMap, windowAtlasOrigin + fract(vEmissiveMapUv) * vFacadeRect.zw, dFdx(vEmissiveMapUv) * vFacadeRect.zw, dFdy(vEmissiveMapUv) * vFacadeRect.zw )')}
        // A floor shares its colour temperature, with some variation
        // between panes. The lighting pattern stays fixed across reloads.
        uint storey = buildingWindowHash(windowCell.y ^ vWindowSeed);
        float bank = float(buildingWindowHash(vWindowSeed) & 255u) / 255.;
        float temp = float(storey & 255u) / 255.;
        float warmth = smoothstep(.25,.77, mix(temp,bank,.44) + .13*(paneTint-.5));
        vec3 lamp = mix(vec3(1.47,.82,.44), vec3(1.,1.36,3.25), warmth);
        float edgeLight = .44 + .92 * bayUv.y;
        totalEmissiveRadiance *= lamp * uWindowGlow * (.61 + 1.48 * paneTint * paneTint * paneTint) * edgeLight;`);
  };
  material.customProgramCacheKey = () => 'building-facade-atlas-v7';
  return material;
}
