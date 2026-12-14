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

// A small illumination field, built once with the floor. Red is contact
// occlusion, green is light from the actual fittings, blue is diffuse sky
// and alpha is sunlight projected through the actual openings. No scene
// lights or shadow passes are added as the number of active floors changes.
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
    data[i] = Math.max(data[i], strength / (1 + 40 * (dx * dx + dz * dz)));
  });
  for (const f of template.furniture) shadow(f.x, f.z, f.w, f.d, f.yaw, f.mode === 'wall' ? 180 : 128);
  for (const wall of [...template.walls, ...template.perimeter]) {
    const dx = wall.b.x - wall.a.x, dz = wall.b.z - wall.a.z, length = Math.hypot(dx, dz);
    let end = 0;
    for (const o of [...wall.openings.filter(o => !o.window).sort((a, b) => a.from - b.from), { from: length }]) {
      const t = (end + o.from) / (2 * length);
      if (o.from > end) shadow(wall.a.x + t * dx, wall.a.z + t * dz, o.from - end, .08, Math.atan2(-dz, dx), 106);
      end = o.to;
    }
  }
  const lit = new Set(floor.rooms.filter(r => r.lit).map(r => r.local));
  for (const l of floorLights(plan, floor.level)) if (lit.has(l.room)) {
    const r = Math.min(3.8, (l.y - floor.y) * .74);
    patch(l.x, l.z, r * 2, r * 2, 0, (i, u, v) => {
      const t = Math.max(0, 1 - (u * u + v * v) / (r * r));
      data[i + 1] = Math.min(255, data[i + 1] + 238 * t * t);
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
      patch(x - 2 * nx, z - 2 * nz, half * 2 + 6, 4.4, Math.atan2(nx, nz), (i, u, v) => {
        const inward = 2 - v;
        if (inward < -.15 || inward > 4.2) return;
        const edge = Math.max(0, Math.abs(u) - half);
        data[i + 2] = Math.max(data[i + 2], 250 / (1 + .42 * inward * inward + 1.8 * edge * edge));
        if (outward <= .05) return;
        const rise = inward / outward;
        if (rise > o.bottom && rise < o.top && Math.abs(u + (nz * sunX - nx * sunZ) * rise) < half) data[i + 3] = 255;
      });
    }
  }
  const map = new THREE.DataTexture(data, size, size);
  map.name = 'Floor illumination';
  map.matrixAutoUpdate = false;
  map.matrix.set(1 / extent, 0, .5, 0, 1 / extent, .5, 0, 0, 1);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Reuse the current storey's light map on skinned people. Its red channel
// contains floor contacts, which do not apply to someone standing there.
export function actorLighting(daylight) {
  const map = { value: null }, frame = new THREE.Vector4(), bounds = new THREE.Vector4();
  const uniforms = { uActorField: map, uActorFrame: { value: frame }, uActorBounds: { value: bounds }, uActorSky: daylight };
  function setFloor(entry, origin, halfW, halfD) {
    map.value = entry?.surface.map ?? null;
    if (!entry) { bounds.set(0,0,0,0); return; }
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
        vec3 actorNormal = normal * mat3(viewMatrix);
        float sheen = pow(1. - clamp(dot(normalize(vViewPosition), normal), 0., 1.), 3.);
        vec3 bounce = vec3(.074, .104, .155);
        if (actorWorld.y > uActorBounds.z && actorWorld.y < uActorBounds.w) {
          vec2 offset = actorWorld.xz - uActorFrame.xy;
          vec2 coord = mat2(uActorFrame.zw, -uActorFrame.w, uActorFrame.z) * offset;
          if (all(lessThan(abs(coord), uActorBounds.xy))) {
            vec4 field = texture2D(uActorField, coord + .5);
            bounce = vec3(1., .70, .46) * (.135 + .62 * field.g)
              + uActorSky * (field.b * .5 + .67 * field.a);
            outgoingLight += diffuseColor.rgb * bounce * (.58 + .41 * actorNormal.y);
          }
        }
        outgoingLight += bounce * sheen * (.56 + .44 * actorNormal.y);
        #include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => key + '|room-light';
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
      vec3 eye = normalize(-vRoomPosition);
      float rim = pow(1.-clamp(dot(n,eye),0.,1.),3.);
      vec3 reflection = reflect(-eye,n) * mat3(viewMatrix);
      vec4 sample1 = texture2D(uFinishGrain, p * .92);
      float fine = texture2D(uFinishGrain, p * 2.9).a;
      if (kind == 1 || kind == 7) {
        vec2 boards = p * vec2(.54, 5.5);
        boards.x += floor(boards.y) * .333;
        float tone = fleck(floor(boards));
        vec2 grainUv = vec2(p.x * .45, p.y * .88 + (kind == 7 ? tone * .4 : 0.));
        float wood = textureGrad(uFinishGrain, grainUv, dFdx(p) * .6, dFdy(p) * .6).r;
        value = .59 + .74 * wood;
        if (kind == 7) {
          value *= (.85 + .29 * tone) * (1. - .55 * joint(boards, vec2(.001, .008)));
          gloss = .105;
        }
      } else if (kind == 2 || kind == 8 || kind == 13) {
        value = .78 + .44 * fine;
        if (kind == 2) value *= .92 + .35 * rim;
        if (kind == 8) {
          vec2 squares = p * 1.6;
          value *= (.91 + .18 * fleck(floor(squares))) * (1. - .24 * joint(squares, vec2(.003)));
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
        float band = smoothstep(.52,.96,.5+.5*sin(reflection.y*8.+.8));
        value = (.70 + .60 * sample1.b) * (.69 + .71 * band + rim);
        detailLight = vec3(.12,.105,.084) * (rim + .37 * band) * (.18 + field.g + field.b);
      } else if (kind == 4 || kind == 6 || kind == 9 || kind == 11 || kind == 12 || kind == 19) {
        vec2 grid = kind == 19 ? p * vec2(4.5,8.) : kind == 9 ? p * 2.75 : kind == 11 ? p * vec2(.8, 1.6) : kind == 12 ? p * .31 : p * vec2(.83, 1.24);
        if (kind == 19) grid.x += .5 * floor(grid.y);
        float stone = kind == 11 ? .97 + .06 * fine : .49 + .78 * sample1.g + .12 * fine;
        value = stone;
        if (kind != 4) {
          value *= (.935 + .12 * fleck(floor(grid))) * (1. - .60 * joint(grid, kind == 9 ? vec2(.009) : vec2(.0026)));
        }
        if (kind == 9 && height > .02 && height < 1.25) {
          // Stacked sea-green glazed tiles under a brass pencil liner.
          vec2 tile = vec2(p.x * 8.25, height * 4.08);
          vec3 enamel = vec3(.064,.28,.31) * (.79 + .46 * fleck(floor(tile)));
          enamel += vec3(.22,.33,.35) * (rim + .17 * pow(fract(tile.x),5.));
          enamel = mix(enamel,vec3(.76,.77,.73),joint(tile,vec2(.014,.009)));
          diffuseColor.rgb *= height < 1.225 ? enamel : vec3(.83,.48,.22);
          value = .92 + .18*fine;
        }
        gloss = kind == 6 ? .28 : kind == 9 ? .20 : .0;
        if (kind == 4 || kind == 6) {
          float vein = texture2D(uFinishGrain,p*.36+.08*sample1.g).g;
          value *= .82 + .31 * vein;
          detailLight += vec3(.084,.083,.078)*rim*(.3+field.b+field.g);
        }
      } else if (kind == 10 || kind == 14 || kind == 15) {
        float rib = p.x * 10.;
        float aa = max(fwidth(rib), .03);
        float line = abs(fract(rib + .5) - .5);
        float groove = smoothstep(.07 - aa, .07 + aa, line);
        groove = mix(groove, .86, smoothstep(.16,.75,aa));
        value = (.26 + .78 * groove) * (.60 + .78 * texture2D(uFinishGrain, p.yx).r);
        if (kind >= 14) {
          float wash = 1.55 * exp(-abs(height-2.88)*9.);
          if (kind == 15) {
            vec2 q = vec2(p.x,abs(height-1.87));
            float wide = .06 + .45 * q.y;
            float cone = 1.-smoothstep(wide*.24,wide,abs(q.x));
            wash += (2.9 * cone + 2.*exp(-abs(q.x)*8.)) * exp(-q.y*2.4);
          }
          diffuseColor.rgb *= vec3(.74) + vec3(1.76,1.24,.66) * wash;
        }
      } else if (kind == 16) {
        value = (.88+.18*sample1.g+.05*fine)*(.64+.52*field.g);
      } else if (kind == 17) {
        float vein = 1.-smoothstep(0.,.07,abs(p.y-.5));
        value = (.76+.24*fine+.32*vein+.24*rim)*(.71 + .60*p.x);
      } else if (kind == 18) {
        vec2 wave = sin(p*vec2(15.,42.) + sin(p.yx*vec2(25.,17.))) + .47*cos(75.*p);
        vec3 ray = normalize(reflection + .062 * vec3(wave.x, 0., wave.y));
        float ripple = .5 + .5*cos(dot(p,vec2(3.,61.)) + 2.7*wave.x + wave.y);
        value = .73 + .11 * ripple;
        detailLight = vec3(.53,.7,.78) * (.51*rim + .62*pow(max(ray.y,0.),18.) + .034*ripple);
      } else {
        value = .96 + .08 * fine;
      }
      float floorWeight = 1. - smoothstep(.025, .85, height);
      float shadow = 1. - field.r * floorWeight;
      vec3 glow = vec3(1.0, .79, .55) * field.g * (.37 + .87 * floorWeight);
      vec3 sky = uDaylight * (field.b * 1.44 + .095);
      vec3 sun = vec3(2.8, 2.15, 1.55) * uDaylight.r * field.a * floorWeight;
      diffuseColor.rgb = diffuseColor.rgb * value * shadow * (vec3(.72) + glow + sky + sun) + detailLight;`)
    .replace('#include <opaque_fragment>', `
      #include <opaque_fragment>
      // The existing reflection pass reads the polished floor's gloss.
      gl_FragColor.a = 1. - (kind == 18 ? .31 : gloss * floorWeight);`);
  };
  m.customProgramCacheKey = () => 'interior-finishes-v2';
  return m;
}

// The door finish uses the moving leaf's own coordinates. The frame, vision
// stripes and recessed pull therefore travel and fold with the same instance.
export function leafMaterial(glass, grain) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: glass, depthWrite: !glass });
  m.onBeforeCompile = shader => {
    shader.uniforms.doorGrain = { value: grain };
    shader.vertexShader = 'varying vec2 vDoor;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vDoor = position.xy + .5;
      #include <project_vertex>`);
    shader.fragmentShader = 'varying vec2 vDoor; uniform sampler2D doorGrain;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 edge = min(vDoor, 1.-vDoor);
      ${glass ? `
        bool frame = edge.x < .023 || edge.y < .012;
        bool stripe = abs(vDoor.y - .436) < .005 || abs(vDoor.y - .45) < .0015;
        diffuseColor = frame ? vec4(.045,.065,.077,1.) :
                       stripe ? vec4(.66,.76,.75,.76) : vec4(.27,.46,.56,.13);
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
  m.customProgramCacheKey = () => glass ? 'clear-entrance' : 'interior-door';
  return m;
}
