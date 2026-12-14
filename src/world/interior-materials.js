import * as THREE from 'three';
import { floorLights } from './interior-plan.js';
import { MOON_POSITION } from './atmosphere.js';

// All the finishes on a floor share one opaque draw. The values index the
// branches in surfaceMaterial below. UVs on furniture and walls are in metres.
export const FINISH = Object.freeze({
  paint: 0, wood: 1, cloth: 2, metal: 3, marble: 4, ceramic: 5, limestone: 6,
  boards: 7, carpet: 8, tile: 9, slats: 10, ceiling: 11, concrete: 12, rug: 13,
  cove: 14, sconce: 15, plaster: 16, leaf: 17, water: 18, backsplash: 19,
});
export const FLOOR_FINISH = {
  lobby: FINISH.limestone, shop: FINISH.limestone, landing: FINISH.limestone, lift: FINISH.metal,
  living: FINISH.boards, studio: FINISH.boards, bedroom: FINISH.boards, bath: FINISH.tile,
  meeting: FINISH.carpet, office: FINISH.carpet, hall: FINISH.concrete, storage: FINISH.concrete,
};

// Periodic value noise. Separate bands for timber, stone, brushed metal and
// fine grain let narrow strips keep their detail without distant shimmer.
export function finishTexture() {
  const size = 256, data = new Uint8Array(size * size * 4);
  const random = (x, y) => {
    let v = Math.imul(x + 23, 374761393) + Math.imul(y + 17, 668265263);
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const noise = (u, v, period) => {
    const x = Math.floor(u * period), y = Math.floor(v * period);
    const a = u * period - x, b = v * period - y, mask = period - 1;
    const row = j => random(x & mask, j & mask) * (1 - a) + random((x + 1) & mask, j & mask) * a;
    return row(y) * (1 - b) + row(y + 1) * b;
  };
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, grit = random(x, y);
    const swirl = noise(u, v, 4) * .54 + noise(u, v, 8) * .28 + noise(u, v, 16) * .12 + noise(u, v, 32) * .06;
    const fibre = v + .052 * swirl;
    const grain = .5 + .5 * Math.sin(Math.PI * 2 * (fibre * 32 + .5 * noise(u, v, 8)));
    const vein = Math.exp(-Math.abs(.52 - swirl) * 72);
    data[i++] = 255 * (.16 + .24 * grit + .29 * grain + .31 * noise(u / 8, fibre, 128));
    data[i++] = 255 * (.46 + .36 * swirl + .1 * grit - .39 * vein);
    data[i++] = 255 * (.52 * grit + .48 * random(0, y));
    data[i++] = 255 * grit;
  }
  const map = new THREE.DataTexture(data, size, size);
  map.name = 'Interior finishes';
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true; map.anisotropy = 4; map.needsUpdate = true;
  return map;
}

// Fast 2-pass separable penumbra feathering on one channel of the 256x256 floor lightmap
// so window sunbeams cast soft architectural penumbras instead of blocky pixel edges.
function featherChannel(data, size, channel, passes = 2) {
  const buf = new Uint8Array(size * size);
  for (let pass = 0; pass < passes; pass++) {
    // Horizontal
    for (let y = 0; y < size; y++) {
      const row = y * size;
      for (let x = 0; x < size; x++) {
        const xm2 = Math.max(0, x - 2), xm1 = Math.max(0, x - 1), xp1 = Math.min(size - 1, x + 1), xp2 = Math.min(size - 1, x + 2);
        const s = data[(row + xm2) * 4 + channel]
          + data[(row + xm1) * 4 + channel] * 2
          + data[(row + x) * 4 + channel] * 3
          + data[(row + xp1) * 4 + channel] * 2
          + data[(row + xp2) * 4 + channel];
        buf[row + x] = Math.round(s / 9);
      }
    }
    // Vertical
    for (let y = 0; y < size; y++) {
      const ym2 = Math.max(0, y - 2) * size, ym1 = Math.max(0, y - 1) * size, y0 = y * size;
      const yp1 = Math.min(size - 1, y + 1) * size, yp2 = Math.min(size - 1, y + 2) * size;
      for (let x = 0; x < size; x++) {
        const s = buf[ym2 + x] + buf[ym1 + x] * 2 + buf[y0 + x] * 3 + buf[yp1 + x] * 2 + buf[yp2 + x];
        data[(y0 + x) * 4 + channel] = Math.round(s / 9);
      }
    }
  }
}

// A small illumination field, built once with the floor. Red is contact
// occlusion, green is light from the actual fittings, blue is diffuse sky
// and alpha is feathered sunlight projected through the actual openings.
export function floorLightMap(plan, floor) {
  const size = 256, extent = 2 * Math.max(...plan.outline.map(p => Math.max(Math.abs(p.x), Math.abs(p.z)))) + 1;
  const scale = size / extent, data = new Uint8Array(size * size * 4);
  const patch = (x, z, w, d, yaw, draw) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), rx = (Math.abs(w * c) + Math.abs(d * s)) / 2, rz = (Math.abs(w * s) + Math.abs(d * c)) / 2;
    const low = v => Math.max(0, Math.floor(v * scale + size / 2)), high = v => Math.min(size, Math.ceil(v * scale + size / 2));
    const x1 = high(x + rx), z1 = high(z + rz);
    for (let j = low(z - rz); j < z1; j++) for (let i = low(x - rx); i < x1; i++) {
      const dx = (i + .5 - size / 2) / scale - x, dz = (j + .5 - size / 2) / scale - z;
      draw((j * size + i) * 4, dx * c - dz * s, dx * s + dz * c);
    }
  };
  const { template } = floor;
  const shadow = (x, z, w, d, yaw, strength) => patch(x, z, w + 1, d + 1, yaw, (i, u, v) => {
    const dx = Math.max(0, Math.abs(u) - w / 2), dz = Math.max(0, Math.abs(v) - d / 2);
    data[i] = Math.max(data[i], strength / (1 + 36 * (dx * dx + dz * dz)));
  });
  for (const f of template.furniture) shadow(f.x, f.z, f.w, f.d, f.yaw, f.mode === 'wall' ? 190 : 142);
  for (const wall of [...template.walls, ...template.perimeter]) {
    const dx = wall.b.x - wall.a.x, dz = wall.b.z - wall.a.z, length = Math.hypot(dx, dz);
    let end = 0;
    for (const o of [...wall.openings.filter(o => !o.window).sort((a, b) => a.from - b.from), { from: length }]) {
      const t = (end + o.from) / (2 * length);
      if (o.from > end) shadow(wall.a.x + t * dx, wall.a.z + t * dz, o.from - end, .09, Math.atan2(-dz, dx), 118);
      end = o.to;
    }
  }
  const lit = new Set(floor.rooms.filter(r => r.lit).map(r => r.local));
  for (const l of floorLights(plan, floor.level)) if (lit.has(l.room)) {
    const r = Math.min(4.2, (l.y - floor.y) * .82);
    patch(l.x, l.z, r * 2, r * 2, 0, (i, u, v) => {
      const t = Math.max(0, 1 - (u * u + v * v) / (r * r));
      data[i + 1] = Math.min(255, data[i + 1] + 242 * t * t);
    });
  }
  const c = Math.cos(plan.origin.yaw), s = Math.sin(plan.origin.yaw);
  const sunX = (c * MOON_POSITION.x - s * MOON_POSITION.z) / MOON_POSITION.y;
  const sunZ = (s * MOON_POSITION.x + c * MOON_POSITION.z) / MOON_POSITION.y;
  for (const seg of template.perimeter) {
    const { nx, nz } = plan.innerFaces[seg.face], outward = nx * sunX + nz * sunZ;
    for (const o of seg.openings) {
      const mid = (o.from + o.to) * .5, half = (o.to - o.from) * .5;
      const x = seg.a.x - nz * mid, z = seg.a.z + nx * mid;
      patch(x - 2 * nx, z - 2 * nz, half * 2 + 6, 4.8, Math.atan2(nx, nz), (i, u, v) => {
        const inward = 2 - v;
        if (inward < -.15 || inward > 4.6) return;
        const edge = Math.max(0, Math.abs(u) - half);
        data[i + 2] = Math.max(data[i + 2], 252 / (1 + .38 * inward * inward + 1.6 * edge * edge));
        if (outward <= .05) return;
        const rise = inward / outward;
        if (rise > o.bottom && rise < o.top && Math.abs(u + (nz * sunX - nx * sunZ) * rise) < half) {
          // Soft physical distance falloff into the room
          data[i + 3] = Math.max(data[i + 3], Math.round(255 * Math.max(0.55, 1.0 - inward * 0.08)));
        }
      });
    }
  }
  // Feather sunbeam penumbra so sunlight shafts look soft and natural on marble & hardwood
  featherChannel(data, size, 3, 2);
  const map = new THREE.DataTexture(data, size, size);
  map.name = 'Floor illumination';
  map.matrixAutoUpdate = false;
  map.matrix.set(1 / extent, 0, .5, 0, 1 / extent, .5, 0, 0, 1);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Reuse the current storey's light map on skinned people. Combines warm overhead
// luminaire shading, cool/warm window daylight bounce & gentle architectural rim.
export function actorLighting(daylight) {
  const map = { value: null }, frame = new THREE.Vector4(), bounds = new THREE.Vector4();
  const uniforms = { uActorField: map, uActorFrame: { value: frame }, uActorBounds: { value: bounds }, uActorSky: daylight };
  function setFloor(entry, origin, halfW, halfD) {
    map.value = entry?.surface.map ?? null;
    if (!entry) { bounds.set(0, 0, 0, 0); return; }
    const scale = map.value.matrix.elements[0];
    frame.set(origin.x, origin.z, Math.cos(origin.yaw) * scale, Math.sin(origin.yaw) * scale);
    bounds.set(halfW * scale, halfD * scale, entry.floor.y, entry.floor.ceiling);
  }
  function patch(material) {
    const previous = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = `
        uniform sampler2D uActorField;
        uniform vec4 uActorFrame, uActorBounds;
        uniform vec3 uActorSky;
      ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
        vec3 actorWorld = cameraPosition - vViewPosition * mat3(viewMatrix);
        vec3 actorNormal = normalize(normal * mat3(viewMatrix));
        float sheen = pow(max(1. - clamp(dot(normalize(vViewPosition), normal), 0., 1.), 1e-4), 3.2);
        vec3 bounce = vec3(.062, .086, .128);
        if (actorWorld.y > uActorBounds.z && actorWorld.y < uActorBounds.w) {
          vec2 offset = actorWorld.xz - uActorFrame.xy;
          vec2 coord = mat2(uActorFrame.zw, -uActorFrame.w, uActorFrame.z) * offset;
          if (all(lessThan(abs(coord), uActorBounds.xy))) {
            vec4 field = texture2D(uActorField, coord + .5);
            float topLamp = 0.45 + 0.55 * clamp(actorNormal.y * 0.65 + 0.45, 0.0, 1.0);
            float floorBounce = 0.35 + 0.65 * clamp(-actorNormal.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 warmLamp = vec3(1.0, .74, .48) * (.12 + .68 * field.g) * topLamp;
            vec3 winSky = uActorSky * (field.b * .52 + .72 * field.a);
            vec3 warmFloor = vec3(0.18, 0.13, 0.09) * (0.25 + field.g * 0.55) * floorBounce;
            bounce = warmLamp + winSky + warmFloor;
            // Dampen direct outdoor sunlight contribution subtly while indoors so actors sit naturally inside the room
            outgoingLight = outgoingLight * 0.52 + diffuseColor.rgb * bounce;
          }
        }
        outgoingLight += bounce * sheen * (.42 + .38 * max(actorNormal.y, 0.0));
        #include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => key + '|room-light-v2';
  }
  return { setFloor, patch };
}

export function surfaceMaterial(grain, daylight) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, map: grain });
  m.onBeforeCompile = shader => {
    shader.uniforms.uFinishGrain = { value: grain };
    shader.uniforms.uDaylight = daylight;
    shader.vertexShader = 'attribute vec2 finish; varying vec4 vFinish; varying vec3 vRoomPosition;\n' + shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vFinish = vec4(uv, finish);
      vMapUv = (mapTransform * vec3(position.xz, 1.)).xy;`)
      .replace('#include <project_vertex>', '#include <project_vertex>\n vRoomPosition = mvPosition.xyz;');
    shader.fragmentShader = `
      varying vec4 vFinish;
      varying vec3 vRoomPosition;
      uniform sampler2D uFinishGrain;
      uniform vec3 uDaylight;
      float joint(vec2 p, vec2 width) {
        vec2 edge = abs(fract(p - .5) - .5);
        vec2 aa = max(fwidth(p), vec2(.0001));
        vec2 mask = clamp((width - edge) / aa + .5, 0., 1.) * min(width * 2. / aa, 1.);
        return max(mask.x, mask.y);
      }
      float bevelEdge(vec2 p, vec2 width) {
        vec2 f = fract(p);
        vec2 d = min(f, 1.0 - f);
        return (1.0 - smoothstep(width.x, width.x * 3.2, d.x)) + (1.0 - smoothstep(width.y, width.y * 3.2, d.y));
      }
      float fleck(vec2 p) { return fract(52.982 * fract(dot(p, vec2(.06711, .00584)))); }
    ` + shader.fragmentShader.replace('#include <map_fragment>', `
      vec4 field = texture2D(map, vMapUv);
      vec2 p = vFinish.xy;
      int kind = int(vFinish.z + .5);
      float height = vFinish.w;
      float gloss = 0.;
      float value = 1.;
      vec3 detailLight = vec3(0.);
      vec3 n = normalize(cross(dFdx(vRoomPosition), dFdy(vRoomPosition)));
      vec3 worldN = normalize(n * mat3(viewMatrix));
      vec3 eye = normalize(-vRoomPosition);
      float ndotv = clamp(abs(dot(n, eye)), 0.0, 1.0);
      float rim = pow(1.0 - ndotv, 3.0);
      vec3 reflection = reflect(-eye, n) * mat3(viewMatrix);
      // Approximate overhead lamp + window specular catchlight vector in world space
      vec3 lampHalf = normalize((eye * mat3(viewMatrix)) + vec3(0.0, 0.92, 0.25));
      float upSpec = max(dot(worldN, lampHalf), 0.0);
      vec4 sample1 = texture2D(uFinishGrain, p * .92);
      float fine = texture2D(uFinishGrain, p * 2.9).a;
      vec3 lightEnergy = vec3(1.0, 0.80, 0.56) * (0.28 + field.g * 1.1) + uDaylight * (field.b * 0.9 + field.a * 0.8);

      if (kind == 1 || kind == 7) {
        vec2 boards = p * vec2(.54, 5.5);
        boards.x += floor(boards.y) * .333;
        float tone = fleck(floor(boards));
        vec2 grainUv = vec2(p.x * .45, p.y * .88 + (kind == 7 ? tone * .4 : 0.));
        float wood = textureGrad(uFinishGrain, grainUv, dFdx(p) * .6, dFdy(p) * .6).r;
        value = .58 + .74 * wood;
        if (kind == 7) {
          float jMask = joint(boards, vec2(.0012, .0085));
          float bev = bevelEdge(boards, vec2(.002, .012));
          value *= (.84 + .30 * tone) * (1. - .58 * jMask);
          gloss = .135 * (1.0 - jMask);
          // Satin hardwood polyurethane varnish catchlight along grain & plank bevels
          float varnish = pow(upSpec, 18.0) * (0.45 + 0.55 * wood) + rim * 0.28;
          detailLight += lightEnergy * (varnish * 0.14 + bev * 0.025) * (1.0 - jMask);
        } else {
          // Satin furniture timber highlight
          detailLight += lightEnergy * (pow(upSpec, 14.0) * 0.09 + rim * 0.06) * (0.5 + 0.5 * wood);
        }
      } else if (kind == 2 || kind == 8 || kind == 13) {
        // Woven cloth / carpet / rug with soft Charlie-style velvet grazing sheen
        float weaveX = 0.5 + 0.5 * sin(p.x * 165.0);
        float weaveY = 0.5 + 0.5 * sin(p.y * 165.0);
        float weaveFade = 1.0 - smoothstep(0.015, 0.08, max(fwidth(p.x), fwidth(p.y)));
        float fabricTex = mix(fine, 0.5 * (weaveX * weaveY) + 0.5 * fine, weaveFade * 0.6);
        value = .76 + .44 * fabricTex;
        if (kind == 2) {
          value *= .90 + .38 * rim;
          detailLight += diffuseColor.rgb * lightEnergy * pow(max(1.0 - ndotv, 1e-4), 2.2) * 0.24;
        }
        if (kind == 8) {
          vec2 squares = p * 1.6;
          value *= (.90 + .20 * fleck(floor(squares))) * (1. - .26 * joint(squares, vec2(.003)));
        } else if (kind == 13) {
          vec2 d = abs(p - .5) * 2.;
          float band = max(d.x, d.y);
          float lozenge = abs(d.x - .32) + abs(d.y - .32);
          float weave = 1. - smoothstep(.04, .064, abs(lozenge-.32));
          float line = abs(d.x+d.y-.65);
          float border = step(.8,band)-step(.825,band) + step(.88,band)-step(.935,band);
          vec3 thread = mix(vec3(.46,.29,.18), vec3(.99,.71,.36), border);
          vec3 wool = mix(vec3(.59,.82,.86),vec3(1.63,.97,.52),weave*(1.-step(.8,band)));
          diffuseColor.rgb *= mix(wool, thread*2.4, max(step(.8,band),1.-smoothstep(.009,.018,line)));
        }
      } else if (kind == 3) {
        // Anisotropic brushed metal reacting to room light pools
        float band = smoothstep(.46, .95, .5 + .5 * sin(reflection.y * 9.0 + reflection.x * 3.0 + .8));
        float spec = pow(upSpec, 28.0);
        value = (.68 + .62 * sample1.b) * (.68 + .74 * band + rim * 1.1);
        detailLight = vec3(.14, .12, .096) * (rim * 1.1 + .42 * band + spec * 0.9) * (.22 + field.g + field.b);
      } else if (kind == 4 || kind == 6 || kind == 9 || kind == 11 || kind == 12 || kind == 19) {
        vec2 grid = kind == 19 ? p * vec2(4.5,8.) : kind == 9 ? p * 2.75 : kind == 11 ? p * vec2(.8, 1.6) : kind == 12 ? p * .31 : p * vec2(.83, 1.24);
        if (kind == 19) grid.x += .5 * floor(grid.y);
        float stone = kind == 11 ? .96 + .07 * fine : .48 + .78 * sample1.g + .12 * fine;
        value = stone;
        float jTile = 0.0;
        if (kind != 4) {
          jTile = joint(grid, kind == 9 ? vec2(.0095) : vec2(.0028));
          value *= (.93 + .13 * fleck(floor(grid))) * (1. - .62 * jTile);
        }
        if (kind == 9 && height > .02 && height < 1.25) {
          // Stacked sea-green glazed ceramic tiles with crisp specular glints under a brass pencil liner.
          vec2 tile = vec2(p.x * 8.25, height * 4.08);
          float ceramicJoint = joint(tile, vec2(.015, .010));
          vec2 tileF = fract(tile);
          float pillowCurve = sin(tileF.x * 3.14159) * sin(tileF.y * 3.14159);
          vec3 enamel = vec3(.060, .275, .305) * (.78 + .46 * fleck(floor(tile)));
          enamel += vec3(.24, .36, .38) * (rim * 1.15 + .22 * pow(pillowCurve, 3.0));
          enamel = mix(enamel, vec3(.78, .79, .75), ceramicJoint);
          diffuseColor.rgb *= height < 1.225 ? enamel : vec3(.86, .51, .24);
          value = .92 + .16 * fine;
          if (height < 1.225) detailLight += lightEnergy * pow(pillowCurve, 4.0) * 0.085 * (1.0 - ceramicJoint);
        }
        gloss = kind == 6 ? .31 * (1.0 - jTile) : kind == 9 ? .24 * (1.0 - jTile) : .0;
        if (kind == 4 || kind == 6 || kind == 9 || kind == 19) {
          float vein = texture2D(uFinishGrain, p * .36 + .08 * sample1.g).g;
          if (kind == 4 || kind == 6) value *= .81 + .33 * vein;
          float stoneSpec = pow(upSpec, kind == 6 ? 32.0 : 22.0) * (1.0 - jTile);
          float edgeCatch = bevelEdge(grid, vec2(0.005)) * 0.025;
          detailLight += lightEnergy * (rim * 0.10 + stoneSpec * 0.14 + edgeCatch) * (1.0 - jTile * 0.8);
        }
      } else if (kind == 5) {
        // Glazed porcelain / ceramic (tub, sink, toilet, mugs)
        value = 0.94 + 0.09 * fine;
        float glazeSpec = pow(upSpec, 36.0) * 0.24 + rim * 0.16;
        detailLight += lightEnergy * glazeSpec;
      } else if (kind == 10 || kind == 14 || kind == 15) {
        float rib = p.x * 10.;
        float aa = max(fwidth(rib), .03);
        float line = abs(fract(rib + .5) - .5);
        float groove = smoothstep(.07 - aa, .07 + aa, line);
        groove = mix(groove, .86, smoothstep(.16, .75, aa));
        float ribHighlight = smoothstep(0.10, 0.36, line) * (1.0 - smoothstep(0.36, 0.49, line));
        value = (.24 + .80 * groove) * (.58 + .78 * texture2D(uFinishGrain, p.yx).r);
        detailLight += lightEnergy * ribHighlight * (0.045 + rim * 0.06);
        if (kind >= 14) {
          float wash = 1.62 * exp(-abs(height - 2.88) * 8.5);
          if (kind == 15) {
            vec2 q = vec2(p.x, abs(height - 1.87));
            float wide = .06 + .45 * q.y;
            float cone = 1. - smoothstep(wide * .24, wide, abs(q.x));
            wash += (3.1 * cone + 2.1 * exp(-abs(q.x) * 8.)) * exp(-q.y * 2.3);
          }
          diffuseColor.rgb *= vec3(.74) + vec3(1.78, 1.24, .66) * wash;
        }
      } else if (kind == 16) {
        // Textured plaster ceiling & walls with gentle lamp glow
        value = (.87 + .18 * sample1.g + .06 * fine) * (.64 + .52 * field.g);
      } else if (kind == 17) {
        float vein = 1. - smoothstep(0., .07, abs(p.y - .5));
        value = (.74 + .24 * fine + .34 * vein + .28 * rim) * (.70 + .62 * p.x);
      } else if (kind == 18) {
        vec2 wave = sin(p * vec2(15., 42.) + sin(p.yx * vec2(25., 17.))) + .47 * cos(75. * p);
        vec3 ray = normalize(reflection + .065 * vec3(wave.x, 0., wave.y));
        float ripple = .5 + .5 * cos(dot(p, vec2(3., 61.)) + 2.7 * wave.x + wave.y);
        value = .72 + .14 * ripple;
        detailLight = vec3(.55, .74, .82) * (.54 * rim + .68 * pow(max(ray.y, 0.), 18.) + .045 * ripple);
      } else {
        // Painted plaster walls with subtle Venetian grain + soft lower-wall floor radiosity bounce
        float plaster = 0.94 + 0.09 * fine + 0.05 * (sample1.g - 0.5);
        float floorBounce = exp(-max(height, 0.0) * 1.45) * 0.065;
        value = plaster;
        detailLight += vec3(0.95, 0.78, 0.60) * floorBounce * (0.4 + field.g + field.b);
      }
      float floorWeight = 1. - smoothstep(.025, .85, height);
      float shadow = 1. - field.r * floorWeight;
      vec3 glow = vec3(1.0, .79, .55) * field.g * (.37 + .88 * floorWeight);
      vec3 sky = uDaylight * (field.b * 1.48 + .095);
      vec3 sun = vec3(2.9, 2.2, 1.55) * uDaylight.r * field.a * floorWeight;
      diffuseColor.rgb = diffuseColor.rgb * value * shadow * (vec3(.70) + glow + sky + sun) + detailLight;`)
    .replace('#include <opaque_fragment>', `
      #include <opaque_fragment>
      // The existing reflection pass reads the polished floor's gloss.
      gl_FragColor.a = 1. - (kind == 18 ? .34 : gloss * floorWeight);`);
  };
  m.customProgramCacheKey = () => 'interior-finishes-v3';
  return m;
}

// The door finish uses the moving leaf's own coordinates. The frame, vision
// stripes and recessed pull therefore travel and fold with the same instance.
export function leafMaterial(glass, grain) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: glass, depthWrite: !glass });
  m.onBeforeCompile = shader => {
    shader.uniforms.doorGrain = { value: grain };
    shader.vertexShader = 'varying vec2 vDoor;\nvarying vec3 vDoorView;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vDoor = position.xy + .5;
      #include <project_vertex>
      vDoorView = mvPosition.xyz;`);
    shader.fragmentShader = 'varying vec2 vDoor;\nvarying vec3 vDoorView;\nuniform sampler2D doorGrain;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 edge = min(vDoor, 1.-vDoor);
      ${glass ? `
        bool frame = edge.x < .023 || edge.y < .012;
        bool stripe = abs(vDoor.y - .436) < .005 || abs(vDoor.y - .45) < .0015;
        vec3 gNorm = normalize(cross(dFdx(vDoorView), dFdy(vDoorView)) + vec3(0., 0., 1e-5));
        float gFres = pow(max(1.0 - clamp(abs(dot(gNorm, normalize(-vDoorView))), 0.0, 1.0), 1e-4), 3.4);
        diffuseColor = frame ? vec4(.042,.062,.075,1.) :
                       stripe ? vec4(.70,.79,.78,.78) : vec4(mix(vec3(.24,.42,.52), vec3(.62,.76,.84), gFres), .10 + .34 * gFres);
      ` : `
        vec4 grain = texture2D(doorGrain, vDoor.yx * vec2(.8,1.15));
        bool lift = diffuseColor.b > diffuseColor.r;
        float centre = abs(vDoor.x - .5);
        if (lift) {
          diffuseColor.rgb *= (.72 + .42 * grain.b) * (1.0 + .34 * sin(vDoor.x * 20.));
          if (centre < .006) diffuseColor.rgb *= .15;
        } else {
          diffuseColor.rgb *= .49 + grain.r;
          if (abs(edge.x - .069) < .0035 || abs(edge.y - .066) < .002) diffuseColor.rgb *= .31;
          vec2 pull = abs(vDoor - vec2(.127,.48));
          if (pull.x < .036 && pull.y < .095) diffuseColor.rgb = vec3(.022,.025,.032);
          if (pull.x < .009 && pull.y < .064) diffuseColor.rgb = vec3(.79,.45,.19);
          if (pull.x < .018 && abs(vDoor.y - .557) < .003) diffuseColor.rgb = vec3(.09,1.3,1.05);
        }
        if (vDoor.y < .035) diffuseColor.rgb = vec3(.11,.096,.084) * (.65+.7*grain.b);
        diffuseColor.rgb *= .69 + .38 * smoothstep(.0,.38,vDoor.y);
      `}`);
  };
  m.customProgramCacheKey = () => glass ? 'clear-entrance-v2' : 'interior-door-v2';
  return m;
}
