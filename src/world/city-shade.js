import * as THREE from 'three';
import { footprintVertices } from './building-footprints.js';

// The directional shadow camera covers the block nearest the player.
// Beyond it, bake the projection of the streamed tiers onto the street
// plane. R stores cast shadows, G stores footprints for sky occlusion,
// B marks paved lots and streets, A marks concrete loading yards.
const SIZE = 512, HALF = SIZE / 2;

export function createCityShade() {
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const map = new THREE.DataTexture(pixels, SIZE, SIZE);
  map.name = 'City ground shade';
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  const origin = new THREE.Vector2();
  const sun = new THREE.Vector2(), power = { value: 0 };
  const left = new Float32Array(SIZE), right = new Float32Array(SIZE);
  let resident = new Set(), revision = -1;

  // A tier is convex, so each scanline spans the extrema of the two
  // projected rings and the edges joining them, including on a drum.
  function fill(ring, dx, dz, channel) {
    let start = SIZE, end = 0;
    for (const p of ring) {
      start = Math.min(start, p.z, p.z + dz);
      end = Math.max(end, p.z, p.z + dz);
    }
    start = Math.max(0, Math.ceil(start - .5));
    end = Math.min(SIZE, Math.ceil(end - .5));
    if (start >= end) return;
    left.fill(SIZE, start, end); right.fill(0, start, end);
    function edge(x, z, x2, z2) {
      if (z === z2) return;
      const slope = (x2 - x) / (z2 - z);
      const first = Math.max(start, Math.ceil(Math.min(z, z2) - .5));
      const last = Math.min(end, Math.ceil(Math.max(z, z2) - .5));
      for (let row = first; row < last; row++) {
        const u = x + (row + .5 - z) * slope;
        if (u < left[row]) left[row] = u;
        if (u > right[row]) right[row] = u;
      }
    }
    let a = ring.at(-1);
    for (const b of ring) {
      edge(a.x, a.z, b.x, b.z);
      if (dx || dz) {
        edge(a.x + dx, a.z + dz, b.x + dx, b.z + dz);
        edge(a.x, a.z, a.x + dx, a.z + dz);
      }
      a = b;
    }
    for (let row = start; row < end; row++) {
      const from = Math.max(0, Math.ceil(left[row] - .5));
      const to = Math.min(SIZE, Math.ceil(right[row] - .5));
      for (let i = from; i < to; i++) pixels[(row * SIZE + i) * 4 + channel] = 255;
    }
  }

  function stamp({ x, z, yaw, shape, w, d, bottom = 0, h = 0, freight }) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const cx = HALF + x - origin.x + sun.x * bottom;
    const cz = HALF + z - origin.y + sun.y * bottom;
    const dx = sun.x * h, dz = sun.y * h, bound = Math.max(w, d) + 10;
    if (Math.max(cx, cx + dx) < -bound || Math.min(cx, cx + dx) > SIZE + bound ||
        Math.max(cz, cz + dz) < -bound || Math.min(cz, cz + dz) > SIZE + bound) return;
    const transform = p => ({ x: cx + c * p.x + s * p.z, z: cz - s * p.x + c * p.z });
    if (bottom < .01) {
      const apron = !h ? 0 : freight ? 17 : 11;
      const lot = footprintVertices('rectangle', w + apron, d + apron).map(transform);
      fill(lot, 0, 0, 2);
      if (freight) fill(lot, 0, 0, 3);
    }
    if (!h) return;
    const ring = footprintVertices(shape, w, d).map(transform);
    if (bottom < .01) fill(ring, 0, 0, 1);
    if (power.value) fill(ring, dx, dz, 0);
  }

  function update(focus, stream) {
    const x = Math.round(focus.x / 32) * 32, z = Math.round(focus.z / 32) * 32;
    const version = stream.stats.builds + stream.stats.evictions;
    let reset = revision < 0 || x !== origin.x || z !== origin.y;
    if (!reset && version === revision) return;
    origin.set(x, z);
    revision = version;
    const active = new Set();
    for (const cell of stream.chunks.values()) if (cell.groups[0] && cell.shadeBodies?.length) active.add(cell);
    for (const cell of resident) if (!active.has(cell)) { reset = true; break; }
    if (reset) pixels.fill(0);
    for (const cell of active) if (reset || !resident.has(cell)) {
      for (const body of cell.shadeBodies) stamp(body);
    }
    if (reset || resident.size !== active.size) map.needsUpdate = true;
    resident = active;
  }

  function patch(material, groundcover = null) {
    const previous = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      shader.uniforms.uCityShade = { value: map };
      shader.uniforms.uCityOrigin = { value: origin };
      shader.uniforms.uCitySun = power;
      if (groundcover) {
        shader.uniforms.uCityGrass = { value: groundcover };
        shader.fragmentShader = `#define CITY_PAVING ${SIZE}.0\nuniform sampler2D uCityGrass;\n` + shader.fragmentShader;
      }
      shader.fragmentShader = 'uniform sampler2D uCityShade; uniform vec2 uCityOrigin; uniform float uCitySun;\n' + shader.fragmentShader
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          vec2 groundXZ = cameraPosition.xz - (vViewPosition * mat3(viewMatrix)).xz;
          vec2 cityUv = (groundXZ - uCityOrigin) / ${SIZE}.0 + 0.5;
          float outer = max(abs(cityUv.x - 0.5), abs(cityUv.y - 0.5));
          if (outer < 0.5) {
            float fade = 1.0 - smoothstep(0.38, 0.49, outer);
            vec2 shadow = textureLod(uCityShade, cityUv, 0.6).rg;
            float enclosure = textureLod(uCityShade, cityUv, 3.4).g;
            float ambient = fade * clamp(shadow.g * 0.43 + enclosure * 0.74, 0.0, 0.72);
            reflectedLight.indirectDiffuse *= 1.0 - vec3(1.0, 0.94, 0.81) * ambient;
            reflectedLight.indirectSpecular *= 1.0 - 0.45 * ambient;
            float amount = uCitySun * fade * shadow.r;
            #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
              vec3 coord = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
              float edge = max(abs(coord.x - 0.5), abs(coord.y - 0.5));
              // Three handles shadowing inside the detailed shadow camera.
              if (coord.z >= 0.0 && coord.z <= 1.0 && edge < 0.5) amount = 0.0;
            #endif
            reflectedLight.directDiffuse *= 1.0 - amount;
            reflectedLight.directSpecular *= 1.0 - amount;
          }`);
    };
    material.customProgramCacheKey = () => key + '|city-ground-shade' + (groundcover ? '|land' : '');
  }

  return {
    map, origin, patch, update,
    isGrass(x, z) {
      const i = HALF + Math.floor(x - origin.x), j = HALF + Math.floor(z - origin.y);
      return revision >= 0 && i >= 0 && i < SIZE && j >= 0 && j < SIZE && !pixels[(j * SIZE + i) * 4 + 2];
    },
    setSun(x, y, z, strength) {
      sun.set(-x / y, -z / y);
      power.value = strength;
      revision = -1;
    },
    dispose() { resident.clear(); map.dispose(); },
  };
}
