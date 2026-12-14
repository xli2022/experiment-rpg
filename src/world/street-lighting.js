import * as THREE from 'three';

// Light spilled by the actual marquees, advertising panels and streetlamps.
// Project onto a metre grid shared by nearby surfaces. Its origin moves in
// whole texels so the light stays still as the player crosses a grid line.
const SIZE = 192, SPAN = 96, STEP = SPAN / SIZE;
const edge = SIZE / 2;
export function streetLighting() {
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const map = new THREE.DataTexture(pixels, SIZE, SIZE);
  map.name = 'Street lighting';
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const grid = new THREE.Vector4(0, 0, 0, 0), color = new THREE.Color();
  let lastRevision = -1;
  function splat({ x, y, z, tint, radius, power }) {
    const cx = edge + (x - grid.x) / STEP, cz = edge + (z - grid.z) / STEP, r = radius / STEP;
    const height = y - grid.y;
    if (cx < -r || cx > SIZE + r || cz < -r || cz > SIZE + r || Math.abs(height) > 16) return;
    color.setHex(tint).multiplyScalar(power * 255);
    const endX = Math.min(SIZE, Math.ceil(cx + r)), endZ = Math.min(SIZE, Math.ceil(cz + r));
    for (let j = Math.max(0, Math.floor(cz - r)); j < endZ; ++j) {
      const dz = (j + .5 - cz) / r;
      for (let i = Math.max(0, Math.floor(cx - r)); i < endX; ++i) {
        const dx = (i + .5 - cx) / r, d = 1 - dx * dx - dz * dz;
        if (d <= 0) continue;
        const at = 4 * (i + j * SIZE), weight = d * d * d;
        const rgb = pixels[at] + pixels[at + 1] + pixels[at + 2];
        const add = weight * (color.r + color.g + color.b);
        // Alpha carries the local pavement height. A flyover or the next
        // storey shouldn't pick up light meant for the footway beneath it.
        if (add + rgb > 0) pixels[at + 3] = Math.round((pixels[at + 3] * rgb + (height + 16) * (255 / 32) * add) / (rgb + add));
        pixels[at] = Math.min(255, Math.round(pixels[at] + weight * color.r));
        pixels[at + 1] = Math.min(255, Math.round(pixels[at + 1] + weight * color.g));
        pixels[at + 2] = Math.min(255, Math.round(pixels[at + 2] + weight * color.b));
      }
    }
  }
  function update(focus, stream) {
    const x = Math.round(focus.x / 8) * 8, z = Math.round(focus.z / 8) * 8, y = Math.round((focus.y ?? 0) / 4) * 4;
    const revision = stream.stats.builds + stream.stats.evictions;
    if (lastRevision === revision && grid.x === x && grid.y === y && grid.z === z) return;
    grid.set(x, y, z, grid.w);
    lastRevision = revision;
    pixels.fill(0);
    for (const cell of stream.chunks.values()) {
      if (!cell.streetLights || !cell.groups[0]) continue;
      const box = cell.coverage, margin = SPAN / 2 + 12;
      if (box.maxX < x - margin || box.minX > x + margin || box.maxZ < z - margin || box.minZ > z + margin) continue;
      for (const light of cell.streetLights) splat(light);
    }
    map.needsUpdate = true;
  }
  function patch(material) {
    const previous = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      shader.uniforms.uStreetLight = { value: map };
      shader.uniforms.uStreetGrid = { value: grid };
      // Reconstruct from view position to include instancing and foliage motion.
      shader.fragmentShader = 'uniform sampler2D uStreetLight; uniform vec4 uStreetGrid;\n' + shader.fragmentShader
        .replace('#include <opaque_fragment>', `
          vec3 rel = cameraPosition - uStreetGrid.xyz - vViewPosition * mat3(viewMatrix);
          vec2 uvStreet = rel.xz / ${SPAN.toFixed(1)};
          float rim = max(abs(uvStreet.x), abs(uvStreet.y));
          if (rim < .5) {
            vec4 spill = texture2D(uStreetLight, uvStreet + .5);
            float level = rel.y - (spill.w * 32. - 16.);
            float falloff = (1. - smoothstep(3.6, 7., level)) * smoothstep(-3., -.5, level);
            vec3 incident = spill.rgb * (1. - smoothstep(.39, .5, rim)) * uStreetGrid.w * falloff;
            outgoingLight += incident * (.016 + .68 * diffuseColor.rgb + .013 * (1. - roughnessFactor))
              * (1. - .66 * metalnessFactor);
          }
          #include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => key + '|street-light';
  }
  return { map, patch, update, setStrength(value) { grid.w = value; }, dispose() { map.dispose(); } };
}
