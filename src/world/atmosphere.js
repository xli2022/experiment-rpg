import * as THREE from 'three';
import { seededRandom } from '../core/physics.js';
import { pointInConvex } from '../core/geometry.js';
import { RENDER_PROFILES } from '../core/quality.js';
import { toLocal } from './interior-physics.js';

// The sky dome, city+sky IBL, directional sun/moon lighting and weather presets.
export const MOON_POSITION = Object.freeze({ x: -45, y: 85, z: 25 });
export const DEFAULT_ATMOSPHERE = 'daylight';

export const ATMOSPHERE_PRESETS = Object.freeze({
  daylight: Object.freeze({
    id: 'daylight',
    label: 'Daylight · afternoon',
    weatherText: '22°  CLEAR SKY',
    fogColor: 0x9eb8ce,
    zenith: [0.022, 0.145, 0.56],
    horizon: [0.92, 1.24, 1.62],
    ground: [0.22, 0.19, 0.16],
    sunPosition: [-45, 85, 25],
    sunColor: [1.0, 0.93, 0.80],
    sunPower: 1.0,
    cloudColor: [1.58, 1.54, 1.46],
    cloudShadow: [0.46, 0.58, 0.78],
    cloudOpacity: 0.72,
    moonColor: 0xffe2b3,
    moonIntensity: 5.5,
    hemiSky: 0xcbe0fa,
    hemiGround: 0xb8967c,
    hemiIntensity: 0.98,
    rimColor: 0xbad6f5,
    rimIntensity: 0.34,
    envIntensity: 0.78,
    rain: false,
    nightFactor: 0.0,
    motesColor: 0xfff3d8,
    motesOpacity: 0.24,
    wetness: 0.22,
    windowGlow: 0.075,
    lightPool: 0.0,
    envNeon: 0.22,
  }),
  dusk: Object.freeze({
    id: 'dusk',
    label: 'Dusk · neon sunset',
    weatherText: '19°  GOLDEN DUSK',
    fogColor: 0xb57b70,
    zenith: [0.048, 0.072, 0.22],
    horizon: [1.85, 0.64, 0.26],
    ground: [0.12, 0.095, 0.12],
    sunPosition: [-86, 26, 42],
    sunColor: [1.0, 0.62, 0.32],
    sunPower: 0.68,
    cloudColor: [1.65, 0.78, 0.48],
    cloudShadow: [0.24, 0.22, 0.38],
    cloudOpacity: 0.64,
    moonColor: 0xff9a4d,
    moonIntensity: 4.5,
    hemiSky: 0x9098d4,
    hemiGround: 0x473035,
    hemiIntensity: 1.08,
    rimColor: 0xdc9bb6,
    rimIntensity: 0.36,
    envIntensity: 0.76,
    rain: false,
    nightFactor: 0.15,
    motesColor: 0xffd29e,
    motesOpacity: 0.34,
    wetness: 0.48,
    windowGlow: 0.74,
    lightPool: 0.26,
    envNeon: 0.8,
  }),
  night: Object.freeze({
    id: 'night',
    label: 'Night · rain & neon',
    weatherText: '18°  LIGHT RAIN',
    fogColor: 0x1d354d,
    zenith: [0.008, 0.015, 0.042],
    horizon: [0.065, 0.115, 0.185],
    ground: [0.025, 0.032, 0.055],
    sunPosition: [-38, 78, -28],
    sunColor: [0.76, 0.87, 1.0],
    sunPower: 0.08,
    cloudColor: [0.19, 0.25, 0.36],
    cloudShadow: [0.05, 0.07, 0.12],
    cloudOpacity: 0.56,
    moonColor: 0xaac8f2,
    moonIntensity: 1.08,
    hemiSky: 0x6c96c9,
    hemiGround: 0x262038,
    hemiIntensity: 0.96,
    rimColor: 0x6f8ec9,
    rimIntensity: 0.32,
    envIntensity: 0.58,
    rain: true,
    nightFactor: 1.0,
    motesColor: 0xc2e6f5,
    motesOpacity: 0.32,
    wetness: 0.90,
    windowGlow: 1.12,
    lightPool: 0.44,
    envNeon: 1.0,
  }),
});

export function presetSunDirection(preset, target = new THREE.Vector3()) {
  const p = preset?.sunPosition ?? [MOON_POSITION.x, MOON_POSITION.y, MOON_POSITION.z];
  return target.set(p[0], p[1], p[2]).normalize();
}

export function addSky(scene, preset = ATMOSPHERE_PRESETS[DEFAULT_ATMOSPHERE]) {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(650, 40, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Vector3(...preset.zenith) },
        uHorizon: { value: new THREE.Vector3(...preset.horizon) },
        uHaze: { value: new THREE.Color(preset.fogColor) },
        uGround: { value: new THREE.Vector3(...preset.ground) },
        uSunDir: { value: presetSunDirection(preset) },
        uSunColor: { value: new THREE.Vector3(...preset.sunColor) },
        uCloudColor: { value: new THREE.Vector3(...preset.cloudColor) },
        uCloudShadow: { value: new THREE.Vector3(...(preset.cloudShadow ?? [0.42, 0.52, 0.68])) },
        uCloudOpacity: { value: preset.cloudOpacity },
        uNight: { value: preset.nightFactor ?? 0 },
        uTime: { value: 0 },
      },
      vertexShader: 'varying vec3 vWorld; void main(){vWorld=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `
        varying vec3 vWorld;
        uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor, uCloudColor, uCloudShadow, uHaze;
        uniform float uCloudOpacity, uNight, uTime;

        float skyHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
        float skyHash3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123); }
        float skyNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x),
                     mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float skyFbm(vec2 p){
          float v = 0.0, a = 0.5;
          mat2 rot = mat2(1.68, 1.18, -1.18, 1.68);
          for(int i = 0; i < 6; i++){
            v += a * skyNoise(p);
            p = rot * p + vec2(1.7, 9.2);
            a *= 0.505;
          }
          return v;
        }
        float cloudField(vec2 uv) {
          vec2 warp = vec2(skyNoise(uv * 0.62 + 3.1), skyNoise(uv * 0.62 + vec2(7.4, 2.8))) - 0.5;
          float base = skyFbm(uv + warp * 0.65);
          float billow = skyNoise(uv * 3.1 - warp * 1.1) * 0.16;
          return base + billow - 0.08;
        }
        void main(){
          vec3 dir = normalize(vWorld);
          vec3 sunDir = normalize(uSunDir);
          float h = dir.y;
          float sunDot = max(dot(dir, sunDir), 0.0);

          // Rayleigh sky gradient + solar azimuth Mie warmth along horizon.
          vec3 col = h >= 0.0
            ? mix(uHorizon, uZenith, 1.0 - exp(-4.2 * pow(max(h, 1e-4), 0.88)))
            : mix(uHorizon, uGround, smoothstep(0.0, 0.32, -h));

          float horizonBand = exp(-max(h, 0.0) * 6.5);
          float sSafe = max(sunDot, 1e-4);
          float mieWide = pow(sSafe, 5.0) * 0.24 + pow(sSafe, 20.0) * 0.28;
          col += uSunColor * mieWide * (0.45 + 0.85 * horizonBand) * (1.0 - 0.65 * uNight);

          // Subtle night stars in clear upper-sky patches.
          if (uNight > 0.25 && h > 0.06) {
            vec3 cell = floor(dir * 340.0);
            float rnd = skyHash3(cell);
            if (rnd > 0.9945) {
              vec3 ctr = normalize(cell + 0.5);
              float d = length(dir - ctr) * 340.0;
              float twinkle = 0.68 + 0.32 * sin(uTime * (2.0 + fract(rnd * 97.0) * 4.0) + rnd * 60.0);
              float star = (1.0 - smoothstep(0.04, 0.32, d)) * smoothstep(0.06, 0.28, h) * twinkle * uNight;
              vec3 starTint = mix(vec3(0.82, 0.90, 1.0), vec3(1.0, 0.92, 0.78), fract(rnd * 513.0));
              col += starTint * star * 1.15;
            }
          }

          // Sun / Moon disc & atmospheric corona (rendered behind clouds so clouds occlude them).
          float disc = smoothstep(0.9986, 0.99965, sunDot);
          float corona = pow(sSafe, 130.0) * (uNight > 0.5 ? 0.42 : 0.72);
          col += uSunColor * (corona + disc * (uNight > 0.5 ? 1.55 : 2.2));

          // Dual-layer clouds: high wispy cirrus + self-shadowed volumetric cumulus deck.
          if (h > 0.008) {
            float horizonFade = smoothstep(0.015, 0.19, h);
            // High altitude cirrus wisps
            vec2 cirrusUv = dir.xz / (h + 0.26) * vec2(1.4, 3.6) + vec2(uTime * 0.0035, -uTime * 0.002);
            float cWarp = skyNoise(cirrusUv * 0.8);
            float cirrus = smoothstep(0.56, 0.84, skyFbm(cirrusUv + vec2(cWarp * 0.9, -cWarp * 0.4)));
            vec3 cirrusCol = mix(uCloudColor, uSunColor * 1.25, pow(sSafe, 4.0) * 0.45);
            col = mix(col, cirrusCol, cirrus * horizonFade * 0.24 * (1.0 - 0.5 * uNight));

            // Main volumetric cumulus layer with 2-tap directional self-shadowing
            vec2 cloudUv = dir.xz / (h + 0.155) * 2.45 + vec2(uTime * 0.0065, uTime * 0.0032);
            float n = cloudField(cloudUv);
            float cover = mix(0.50, 0.44, uNight);
            float density = smoothstep(cover, cover + 0.24, n);
            if (density > 0.002) {
              vec2 sunStep = sunDir.xz / max(0.28, sunDir.y + 0.25);
              float nNear = cloudField(cloudUv + sunStep * 0.085);
              float nFar = cloudField(cloudUv + sunStep * 0.21);
              float optical = max(0.0, nNear - cover) * 1.45 + max(0.0, nFar - cover) * 1.15;
              float transmittance = exp(-optical * 2.15);
              // Henyey-Greenstein forward scatter silver lining around sun-facing edges
              float silverLining = pow(sSafe, 10.0) * exp(-density * 2.6) * (1.0 - 0.7 * uNight);
              float heightLit = smoothstep(cover, cover + 0.28, n);
              vec3 litCloud = mix(uCloudShadow, uCloudColor, clamp(transmittance * 0.88 + heightLit * 0.18, 0.0, 1.0));
              litCloud += uSunColor * (silverLining * 0.95 + pow(sSafe, 4.0) * transmittance * 0.24);
              // At night, urban skyglow (warm sodium + cool cyan) softly illuminates low cloud undersides.
              if (uNight > 0.2) {
                float belly = (1.0 - heightLit * 0.55) * (1.0 - smoothstep(0.04, 0.45, h)) * uNight;
                litCloud += mix(vec3(0.20, 0.14, 0.09), vec3(0.08, 0.18, 0.24), 0.5 + 0.5 * sin(dir.x * 3.0)) * belly;
              }
              float alpha = density * horizonFade * uCloudOpacity;
              col = mix(col, litCloud, clamp(alpha, 0.0, 0.94));
            }
          }

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          // Match the fogged terrain at the far clip when looking down
          // from a high roof. Three applies fog after output conversion.
          gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(uHaze, 1.0)).rgb, smoothstep(.01, .16, -h));
        }`,
    }),
  );
  // Draw after the opaque city, so the clouds only shade open sky.
  sky.renderOrder = 10;
  scene.add(sky);
  return sky;
}

function addCoastalBirds(scene) {
  // Simple elegant gliding silhouette (two angled gull wings) instanced high over the city & bay.
  const positions = new Float32Array([
    // Left wing (inner + outer tip)
    0, 0, -0.18,   -0.46, 0.08, 0.02,   0, 0, 0.22,
    -0.46, 0.08, 0.02,  -0.95, -0.04, 0.16,  0, 0, 0.22,
    // Right wing (inner + outer tip)
    0, 0, -0.18,   0, 0, 0.22,   0.46, 0.08, 0.02,
    0.46, 0.08, 0.02,  0, 0, 0.22,  0.95, -0.04, 0.16,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  const uTime = { value: 0 };
  const mat = new THREE.MeshBasicMaterial({ color: 0x26313d, side: THREE.DoubleSide, transparent: true, opacity: 0.78 });
  mat.onBeforeCompile = shader => {
    shader.uniforms.uBirdTime = uTime;
    shader.vertexShader = 'attribute float aPhase; uniform float uBirdTime;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float span = abs(position.x);
        float flap = sin(uBirdTime * 5.2 + aPhase) * smoothstep(0.1, 0.95, span);
        // Glide periodically instead of flapping nonstop
        float glide = smoothstep(-0.2, 0.35, sin(uBirdTime * 0.55 + aPhase * 1.7));
        transformed.y += flap * 0.28 * (0.25 + 0.75 * glide);`);
  };
  mat.customProgramCacheKey = () => 'coastal-birds-v1';
  const count = 24;
  const phases = new Float32Array(count);
  const rng = seededRandom(7731);
  const flock = [];
  for (let i = 0; i < count; i++) {
    phases[i] = rng() * Math.PI * 2;
    flock.push({
      radius: 42 + rng() * 145,
      height: 58 + rng() * 68,
      speed: (0.065 + rng() * 0.055) * (i % 2 ? 1 : -1),
      angle: rng() * Math.PI * 2,
      bobPhase: rng() * Math.PI * 2,
      scale: 0.72 + rng() * 0.52,
    });
  }
  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'Coastal birds';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  scene.add(mesh);
  const dummy = new THREE.Object3D();
  return {
    mesh,
    update(focus, dt, visible) {
      mesh.visible = visible;
      if (!visible) return;
      uTime.value += dt;
      for (let i = 0; i < count; i++) {
        const b = flock[i];
        b.angle += b.speed * dt;
        const x = focus.x + Math.cos(b.angle) * b.radius;
        const z = focus.z + Math.sin(b.angle) * b.radius;
        const y = (focus.y ?? 0) + b.height + Math.sin(uTime.value * 0.45 + b.bobPhase) * 3.5;
        dummy.position.set(x, y, z);
        const heading = b.angle + (b.speed > 0 ? Math.PI / 2 : -Math.PI / 2);
        dummy.rotation.set(0, -heading + Math.PI / 2, b.speed > 0 ? -0.18 : 0.18, 'YXZ');
        dummy.scale.setScalar(b.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      mesh.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}

export function addWeather(scene) {
  const random = seededRandom(92311), positions = new Float32Array(1100 * 6), motesArray = new Float32Array(160 * 3);
  for (let i = 0; i < 1100; i++) {
    // Concentrate half the droplets closer to camera for rich depth-cued parallax rain
    const near = i < 550;
    const span = near ? 46 : 92;
    const x = random() * span - span / 2, y = random() * 34, z = random() * span - span / 2;
    const len = near ? 0.68 : 0.92;
    positions.set([x, y, z, x - 0.085 * len, y + len, z - 0.03 * len], i * 6);
  }
  const rainGeometry = new THREE.BufferGeometry();
  rainGeometry.setAttribute('position', new THREE.BufferAttribute(positions.slice(), 3).setUsage(THREE.DynamicDrawUsage));
  const rain = new THREE.LineSegments(rainGeometry, new THREE.LineBasicMaterial({
    color: 0xb7d8f0, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  rain.frustumCulled = false;
  scene.add(rain);

  for (let i = 0; i < 160; i++) motesArray.set([random() * 88 - 44, random() * 9 + 0.35, random() * 88 - 44], i * 3);
  const motesGeometry = new THREE.BufferGeometry();
  motesGeometry.setAttribute('position', new THREE.BufferAttribute(motesArray.slice(), 3).setUsage(THREE.DynamicDrawUsage));
  const motes = new THREE.Points(motesGeometry, new THREE.PointsMaterial({
    color: 0xc3ffe4, size: 0.065, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  scene.add(motes);
  // Wrap a fixed set of world positions around the observer. A camera move,
  // quality change or teleport cannot impart its velocity to the weather.
  const wrap = (n, span) => n - span * Math.floor(n / span + .5);
  function updateWeather(time) {
    const focus = rain.position;
    motes.position.copy(focus);
    if (rain.visible) {
      const drops = rainGeometry.attributes.position;
      const count = Math.min(drops.count, rainGeometry.drawRange.count);
      for (let i = 0; i < count; i += 2) {
        const near = i < 1100, span = near ? 46 : 92;
        const fall = time * (near ? 19 : 15), k = i * 3;
        const x = wrap(positions[k] + fall * .085 - focus.x, span);
        const z = wrap(positions[k + 2] + fall * .03 - focus.z, span);
        const y = wrap(positions[k + 1] - fall - focus.y - 14, 34) + 14;
        const len = positions[k + 4] - positions[k + 1];
        drops.setXYZ(i, x, y, z);
        drops.setXYZ(i + 1, x - .085 * len, y + len, z - .03 * len);
      }
      drops.needsUpdate = true;
    }
    if (motes.visible) {
      const dust = motesGeometry.attributes.position;
      for (let i = 0; i < dust.count; i++) {
        const k = 3 * i;
        const x = wrap(motesArray[k] + time * .42 - focus.x, 88);
        const z = wrap(motesArray[k + 2] + time * .17 - focus.z, 88);
        const y = wrap(motesArray[k + 1] + .22 * Math.sin(time + i) - focus.y - 3.5, 9) + 3.5;
        dust.setXYZ(i, x, y, z);
      }
      dust.needsUpdate = true;
    }
  }
  return { rain, motes, updateWeather };
}

function buildSkylineWindowTexture(preset) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const rng = seededRandom(8819);
  const base = new THREE.Color(...preset.ground).multiplyScalar(0.85);
  const litWarm = new THREE.Color(1.0, 0.78, 0.48);
  const litCool = new THREE.Color(0.58, 0.84, 1.0);
  const winGlow = 0.25 + preset.envNeon * 1.35;
  for (let y = 0; y < size; y++) {
    const rowLit = rng() < 0.45 + preset.envNeon * 0.28;
    const rowWarm = rng() < 0.68;
    for (let x = 0; x < size; x++) {
      const gx = x % 8, gy = y % 8;
      const isPane = gx >= 2 && gx <= 6 && gy >= 2 && gy <= 6;
      const cellHash = Math.sin(Math.floor(x / 8) * 127.1 + Math.floor(y / 8) * 311.7) * 43758.5453;
      const r = cellHash - Math.floor(cellHash);
      const lit = isPane && ((rowLit && r > 0.34) || r > 0.84);
      const col = lit ? (rowWarm ? litWarm : litCool) : base;
      const gain = lit ? winGlow * (0.65 + 0.55 * r) : (isPane ? 0.55 : 0.38);
      const at = (y * size + x) * 4;
      data[at] = Math.min(255, Math.round(col.r * gain * 255));
      data[at + 1] = Math.min(255, Math.round(col.g * gain * 255));
      data[at + 2] = Math.min(255, Math.round(col.b * gain * 255));
      data[at + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function buildEnvironmentTexture(renderer, preset) {
  const envScene = new THREE.Scene();
  const sunDir = presetSunDirection(preset);
  const skyGeo = new THREE.SphereGeometry(80, 32, 18);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uZenith: { value: new THREE.Vector3(...preset.zenith) },
      uHorizon: { value: new THREE.Vector3(...preset.horizon) },
      uGround: { value: new THREE.Vector3(...preset.ground) },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Vector3(...preset.sunColor) },
      uCloudColor: { value: new THREE.Vector3(...preset.cloudColor) },
      uCloudShadow: { value: new THREE.Vector3(...(preset.cloudShadow ?? [0.42, 0.52, 0.68])) },
      uCloudOpacity: { value: preset.cloudOpacity },
    },
    vertexShader: 'varying vec3 vP; void main(){vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `varying vec3 vP; uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor, uCloudColor, uCloudShadow;
      uniform float uCloudOpacity;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(h2(i),h2(i+vec2(1.,0.)),f.x),mix(h2(i+vec2(0.,1.)),h2(i+vec2(1.,1.)),f.x),f.y); }
      void main(){
        vec3 d = normalize(vP);
        vec3 col = d.y >= 0.0 ? mix(uHorizon, uZenith, 1.0 - exp(-4.2 * pow(max(d.y, 1e-4), 0.88)))
          : mix(uHorizon, uGround, smoothstep(0.0, 0.32, -d.y));
        if (d.y > 0.03) {
          vec2 cuv = d.xz / (d.y + 0.18) * 2.2;
          float cl = n2(cuv) * 0.62 + n2(cuv * 2.3 + 4.1) * 0.38;
          float cm = smoothstep(0.48, 0.72, cl) * smoothstep(0.03, 0.20, d.y) * uCloudOpacity;
          col = mix(col, mix(uCloudShadow, uCloudColor, smoothstep(0.45, 0.78, cl)), cm * 0.85);
        }
        float s = max(dot(d, normalize(uSunDir)), 1e-4);
        col += uSunColor * (pow(s, 10.0) * 0.42 + pow(s, 120.0) * 2.8);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  // Rich 360° city skyline with lit window grids, warm street bounce & bay shimmer
  // gives car clearcoat, skyscraper glass, wet asphalt & bay water realistic reflections.
  const winTex = buildSkylineWindowTexture(preset);
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);
  const towerMat = new THREE.MeshBasicMaterial({ map: winTex, color: 0xffffff });
  const neonColors = [0x50e8de, 0xff629a, 0xffb75c, 0x7ca8ff, 0xffe2a0];
  const neonMats = neonColors.map(c => new THREE.MeshBasicMaterial({
    color: new THREE.Color(c).multiplyScalar(0.35 + preset.envNeon * 1.65),
  }));
  const streetBandGeo = new THREE.CylinderGeometry(32, 32, 3.2, 32, 1, true);
  const streetBandMat = new THREE.MeshBasicMaterial({
    side: THREE.BackSide,
    color: new THREE.Color(preset.id === 'daylight' ? 0x9aa4ac : preset.id === 'dusk' ? 0xc47b52 : 0x5c4230)
      .multiplyScalar(preset.id === 'night' ? 0.85 : 0.55),
  });
  const streetBand = new THREE.Mesh(streetBandGeo, streetBandMat);
  streetBand.position.y = -4.2;
  envScene.add(streetBand);

  const rng = seededRandom(4242);
  const disposables = [skyGeo, skyMat, winTex, towerGeo, towerMat, streetBandGeo, streetBandMat, ...neonMats];

  for (let i = 0; i < 42; i++) {
    const angle = (i / 42) * Math.PI * 2 + (rng() - 0.5) * 0.09;
    // Leave an open coastal bay gap toward +X (East) so bay-facing reflections catch bright sky/water!
    if (Math.cos(angle) > 0.72) continue;
    const dist = 34 + rng() * 16, h = 9 + rng() * 28, w = 3.5 + rng() * 6.5;
    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.position.set(Math.cos(angle) * dist, h * 0.5 - 6, Math.sin(angle) * dist);
    tower.scale.set(w, h, w);
    tower.rotation.y = -angle;
    envScene.add(tower);
    if (rng() > 0.32) {
      const strip = new THREE.Mesh(towerGeo, neonMats[i % neonMats.length]);
      strip.position.set(Math.cos(angle) * (dist - w * 0.52), h * (0.35 + rng() * 0.45) - 6, Math.sin(angle) * (dist - w * 0.52));
      strip.scale.set(w * 0.68, 0.5 + rng() * 0.45, 0.25);
      strip.rotation.y = -angle;
      envScene.add(strip);
    }
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.02);
  pmrem.dispose();
  for (const item of disposables) item.dispose();
  return target;
}

export function createAtmosphere(scene, { renderer = null, quality = 'high', preset = DEFAULT_ATMOSPHERE } = {}) {
  let activeKey = ATMOSPHERE_PRESETS[preset] ? preset : DEFAULT_ATMOSPHERE;
  let activePreset = ATMOSPHERE_PRESETS[activeKey];
  scene.fog = new THREE.FogExp2(activePreset.fogColor, quality === 'high' ? 0.0035 : 0.005);
  const sky = addSky(scene, activePreset), { rain, motes, updateWeather } = addWeather(scene);
  const birds = addCoastalBirds(scene);
  const hemisphere = new THREE.HemisphereLight(activePreset.hemiSky, activePreset.hemiGround, activePreset.hemiIntensity);
  const moon = new THREE.DirectionalLight(activePreset.moonColor, activePreset.moonIntensity);
  const sunDir = presetSunDirection(activePreset);
  moon.position.set(activePreset.sunPosition[0], activePreset.sunPosition[1], activePreset.sunPosition[2]);
  const rim = new THREE.DirectionalLight(activePreset.rimColor, activePreset.rimIntensity);
  rim.position.set(40, 26, -45);
  scene.add(hemisphere, moon, rim);

  let environment = null;
  function rebuildEnvironment() {
    if (!renderer) return;
    const next = buildEnvironmentTexture(renderer, activePreset);
    environment?.dispose();
    environment = next;
    scene.environment = environment.texture;
    scene.environmentIntensity = activePreset.envIntensity;
  }
  // Changing the preset in the pause menu must update the last visible
  // scene without advancing simulation time or losing indoor shelter.
  let outdoors = true;
  function refreshWeather(dt) {
    rain.visible = activePreset.rain && outdoors;
    motes.visible = outdoors && !activePreset.rain;
    updateWeather(sky.material.uniforms.uTime.value);
    birds.update(rain.position, dt, motes.visible);
  }

  function applyPreset(name) {
    activeKey = ATMOSPHERE_PRESETS[name] ? name : DEFAULT_ATMOSPHERE;
    activePreset = ATMOSPHERE_PRESETS[activeKey];
    presetSunDirection(activePreset, sunDir);
    scene.fog.color.setHex(activePreset.fogColor);
    sky.material.uniforms.uHaze.value.copy(scene.fog.color);
    sky.material.uniforms.uZenith.value.set(...activePreset.zenith);
    sky.material.uniforms.uHorizon.value.set(...activePreset.horizon);
    sky.material.uniforms.uGround.value.set(...activePreset.ground);
    sky.material.uniforms.uSunDir.value.copy(sunDir);
    sky.material.uniforms.uSunColor.value.set(...activePreset.sunColor);
    sky.material.uniforms.uCloudColor.value.set(...activePreset.cloudColor);
    sky.material.uniforms.uCloudShadow.value.set(...(activePreset.cloudShadow ?? [0.42, 0.52, 0.68]));
    sky.material.uniforms.uCloudOpacity.value = activePreset.cloudOpacity;
    sky.material.uniforms.uNight.value = activePreset.nightFactor ?? 0;
    hemisphere.color.setHex(activePreset.hemiSky);
    hemisphere.groundColor.setHex(activePreset.hemiGround);
    hemisphere.intensity = activePreset.hemiIntensity;
    moon.color.setHex(activePreset.moonColor);
    moon.intensity = activePreset.moonIntensity;
    moon.position.set(activePreset.sunPosition[0], activePreset.sunPosition[1], activePreset.sunPosition[2]);
    rim.color.setHex(activePreset.rimColor);
    rim.intensity = activePreset.rimIntensity;
    motes.material.color.setHex(activePreset.motesColor);
    motes.material.opacity = activePreset.motesOpacity;
    refreshWeather(0);
    rebuildEnvironment();
    return activePreset;
  }

  const atmosphere = {
    sky, rain, motes, moon, hemisphere, rim, sunDirection: sunDir,
    get preset() { return activeKey; },
    get state() { return activePreset; },
    setPreset: applyPreset,
    setQuality(value, far = 720) {
      scene.fog.density = value === 'high' ? .0035 : .005;
      sky.scale.setScalar(far / 700);
      rain.geometry.setDrawRange(0, RENDER_PROFILES[value].rain * 2);
      if (rain.visible) updateWeather(sky.material.uniforms.uTime.value);
    },
    // Rain and motes follow the focus; both stay outside the occupied building,
    // whether the player or the camera is the one inside it.
    update({ camera, focus, interior = null, dt = 0 }) {
      sky.position.copy(camera.position);
      sky.material.uniforms.uTime.value += dt;
      const plan = interior?.plan, local = plan && toLocal(plan, camera.position.x, camera.position.z);
      const outside = !(interior?.inside || plan && camera.position.y < plan.top && pointInConvex(plan.outline, local.x, local.z));
      if (!dt && outside === outdoors && rain.position.equals(focus)) return;
      outdoors = outside;
      rain.position.set(focus.x, focus.y ?? 0, focus.z);
      refreshWeather(dt);
    },
    dispose() {
      birds.dispose();
      for (const object of [sky, rain, motes, hemisphere, moon, rim]) { scene.remove(object); object.geometry?.dispose(); object.material?.dispose(); }
      if (environment && scene.environment === environment.texture) scene.environment = null;
      environment?.dispose(); scene.fog = null;
    },
  };
  atmosphere.setQuality(quality);
  applyPreset(activeKey);
  return atmosphere;
}
