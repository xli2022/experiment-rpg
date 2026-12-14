import * as THREE from 'three';

// One row per standing floor, never one texture per building. The first
// texels index the runs of openings for each directed edge of the footprint.
// The rest are rectangle bounds in edge coordinates and world-space height.
// This is geometric data only. Discarding the shell exposes the same meshes
// the player walks between, including through panes divided by partitions.
const EDGES = 32, WIDTH = 256, FLOORS = 8;

export function floorOpenings(plan, floor) {
  const faces = plan.outline.map(() => []);
  for (const { face, a, openings } of floor.template.perimeter) {
    const start = plan.outline[face], end = plan.outline[(face + 1) % faces.length];
    const dx = end.x - start.x, dz = end.z - start.z, len = Math.hypot(dx, dz);
    const along = ((a.x - start.x) * dx + (a.z - start.z) * dz) / len;
    for (const o of openings) {
      faces[face].push([(along + o.from) / len, (along + o.to) / len, floor.y + o.bottom, floor.y + o.top]);
    }
  }
  return faces.map(list => list.sort((a, b) => a[0] - b[0]));
}

export function createWindowOpenings() {
  const data = new Float32Array(WIDTH * FLOORS * 4);
  const map = new THREE.DataTexture(data, WIDTH, FLOORS, THREE.RGBAFormat, THREE.FloatType);
  map.name = 'Floor opening bounds';
  map.needsUpdate = true;
  const ranges = Array.from({ length: FLOORS }, () => new THREE.Vector4(0, 0, 0, 0));
  let rows = [], revision = 0;
  function update(entries) {
    const next = entries.slice(0, FLOORS);
    if (next.length === rows.length && next.every(({ floor }, i) => floor === rows[i].floor)) return;
    rows = next;
    for (const [i, range] of ranges.entries()) {
      const entry = rows[i];
      if (!entry) { range.set(0, 0, 0, 0); continue; }
      const { plan, floor } = entry;
      const offset = i * WIDTH;
      let cursor = EDGES;
      for (const [face, list] of floorOpenings(plan, floor).entries()) {
        const start = cursor;
        for (const bounds of list) {
          if (cursor === WIDTH) break;
          data.set(bounds, (offset + cursor++) * 4);
        }
        data.set([start, cursor], (offset + face) * 4);
      }
      range.set(plan.origin.x, plan.origin.z, floor.y, floor.ceiling);
    }
    map.needsUpdate = true;
    revision++;
  }
  function patch(material) {
    const previous = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      shader.uniforms.openingBounds = { value: map };
      shader.uniforms.residentFloors = { value: ranges };
      const shared = `
        uniform vec4 residentFloors[${FLOORS}];
        flat varying int vFloorMask;
        varying vec2 vWallEdge;
      `;
      shader.vertexShader = shared + 'attribute vec2 wallEdge;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        vWallEdge = wallEdge;
        vFloorMask = 0;
        #ifdef USE_INSTANCING
          if (abs(normal.y) < .5) {
            for (int i = 0; i < ${FLOORS}; i++) {
              vec4 area = residentFloors[i];
              vec2 delta = instanceMatrix[3].xz - area.xy;
              if (area.w > area.z && dot(delta,delta) < .001) vFloorMask |= 1 << i;
            }
          }
        #endif
        #include <project_vertex>`);
      shader.fragmentShader = shared + 'uniform highp sampler2D openingBounds;\n' + shader.fragmentShader.replace('void main() {', `
        void main() {
          if (vFloorMask != 0) {
            for (int i = 0; i < ${FLOORS}; i++) {
              if ((vFloorMask & (1 << i)) == 0) continue;
              vec2 heights = residentFloors[i].zw;
              float y = vInteriorClip.y;
              if (y < heights.x || y > heights.y) continue;
              ivec2 run = ivec2(texelFetch(openingBounds, ivec2(int(vWallEdge.x + .5), i), 0).xy);
              while (run.x < run.y) {
                int mid = (run.x + run.y) / 2;
                vec4 bounds = texelFetch(openingBounds, ivec2(mid, i), 0);
                if (vWallEdge.y < bounds.x) run.y = mid;
                else if (vWallEdge.y > bounds.y) run.x = mid + 1;
                else {
                  if (y >= bounds.z && y <= bounds.w) discard;
                  break;
                }
              }
            }
          }`);
    };
    material.customProgramCacheKey = () => `${key}|floor-openings`;
  }
  return {
    patch, update, get revision() { return revision; },
    hasPane(id, key) {
      const level = Number(key.split(':').at(-1));
      return rows.some(({ plan, floor }) => plan.id === id && floor.level === level &&
        floor.template.windows.some(w => w.pane && `${w.pane}:${level}` === key));
    },
    dispose() { rows = []; map.dispose(); },
  };
}
