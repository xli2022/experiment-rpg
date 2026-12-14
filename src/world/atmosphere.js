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
    fogColor: 0xa0bace,
    zenith: [0.021, 0.17, 0.62],
    horizon: [1.01, 1.34, 1.72],
    ground: [0.21, 0.18, 0.15],
    sunColor: [1.0, 0.94, 0.84],
    cloudColor: [1.72, 1.65, 1.52],
    cloudOpacity: 0.68,
    moonColor: 0xffdda7,
    moonIntensity: 5.7,
    hemiSky: 0xd4e5fa,
    hemiGround: 0xc29b7c,
    hemiIntensity: 1.02,
    rimColor: 0xffdbad,
    rimIntensity: 0.54,
    envIntensity: 0.74,
    rain: false,
    motesColor: 0xfff5de,
    motesOpacity: 0.22,
    wetness: 0.48,
    windowGlow: 0.075,
    lightPool: 0.0,
    envNeon: 0.2,
  }),
  dusk: Object.freeze({
    id: 'dusk',
    label: 'Dusk · neon sunset',
    weatherText: '19°  GOLDEN DUSK',
    fogColor: 0xb07975,
    zenith: [0.075, 0.1, 0.24],
    horizon: [1.75, 0.61, 0.29],
    ground: [0.11, 0.10, 0.15],
    sunColor: [1.0, 0.68, 0.42],
    cloudColor: [0.95, 0.62, 0.52],
    cloudOpacity: 0.48,
    moonColor: 0xff9d59,
    moonIntensity: 3.8,
    hemiSky: 0x899ad8,
    hemiGround: 0x3b2c3d,
    hemiIntensity: 1.25,
    rimColor: 0x5ad4e6,
    rimIntensity: 0.85,
    envIntensity: 0.78,
    rain: false,
    motesColor: 0xffd7a8,
    motesOpacity: 0.32,
    wetness: 0.48,
    windowGlow: 0.68,
    lightPool: 0.24,
    envNeon: 0.75,
  }),
  night: Object.freeze({
    id: 'night',
    label: 'Night · rain & neon',
    weatherText: '18°  LIGHT RAIN',
    fogColor: 0x284966,
    zenith: [0.015, 0.024, 0.06],
    horizon: [0.085, 0.14, 0.22],
    ground: [0.03, 0.04, 0.07],
    sunColor: [0.76, 0.86, 1.0],
    cloudColor: [0.18, 0.26, 0.38],
    cloudOpacity: 0.32,
    moonColor: 0xc5dcff,
    moonIntensity: 1.15,
    hemiSky: 0x89b8eb,
    hemiGround: 0x2c2440,
    hemiIntensity: 1.12,
    rimColor: 0xc076db,
    rimIntensity: 0.74,
    envIntensity: 0.6,
    rain: true,
    motesColor: 0xc3ffe4,
    motesOpacity: 0.4,
    wetness: 0.85,
    windowGlow: 0.95,
    lightPool: 0.38,
    envNeon: 1.0,
  }),
});

const sunDirection = new THREE.Vector3(MOON_POSITION.x, MOON_POSITION.y, MOON_POSITION.z).normalize();

export function addSky(scene, preset = ATMOSPHERE_PRESETS[DEFAULT_ATMOSPHERE]) {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(650, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Vector3(...preset.zenith) },
        uHorizon: { value: new THREE.Vector3(...preset.horizon) },
        uGround: { value: new THREE.Vector3(...preset.ground) },
        uSunDir: { value: sunDirection.clone() },
        uSunColor: { value: new THREE.Vector3(...preset.sunColor) },
        uCloudColor: { value: new THREE.Vector3(...preset.cloudColor) },
        uCloudOpacity: { value: preset.cloudOpacity },
        uTime: { value: 0 },
      },
      vertexShader: 'varying vec3 vWorld; void main(){vWorld=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `
        varying vec3 vWorld;
        uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor, uCloudColor;
        uniform float uCloudOpacity, uTime;
        float skyHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
        float skyNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x),
                     mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float skyFbm(vec2 p){
          float v = 0.0, a = 0.5;
          for(int i = 0; i < 5; i++){ v += a * skyNoise(p); p = mat2(1.70,1.16,-1.16,1.70)*p; a *= 0.51; }
          return v;
        }
        void main(){
          vec3 dir = normalize(vWorld);
          float h = dir.y;
          vec3 col = h >= 0.0
            ? mix(uHorizon, uZenith, 1.0 - exp(-4.6 * h))
            : mix(uHorizon, uGround, smoothstep(0.0, 0.35, -h));
          if (h > 0.01) {
            vec2 cloudUv = dir.xz / (h + 0.17) * 2.85 + vec2(uTime * 0.008, uTime * 0.004);
            float n = skyFbm(cloudUv);
            float cloudMask = smoothstep(0.50, 0.66, n) * smoothstep(0.02, 0.22, h) * uCloudOpacity;
            float edge = smoothstep(.49,.62,n) * (1. - smoothstep(.62,.79,n));
            vec3 cloud = uCloudColor * (1.24 - .58*n + edge*.34);
            col = mix(col, cloud, cloudMask);
          }
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          col += uSunColor * (pow(sunDot, 22.0) * 0.16 + pow(sunDot, 110.0) * 0.55 + smoothstep(0.9985, 0.9996, sunDot) * 1.4);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  // Draw after the opaque city, so the clouds only shade open sky.
  sky.renderOrder = 10;
  scene.add(sky);
  return sky;
}

export function addWeather(scene) {
  const random = seededRandom(92311), positions = new Float32Array(1100 * 6), motesArray = new Float32Array(160 * 3);
  for (let i = 0; i < 1100; i++) {
    const x = random() * 90 - 45, y = random() * 37, z = random() * 90 - 45;
    positions.set([x, y, z, x - .055, y + .52, z], i * 6);
  }
  const rainGeometry = new THREE.BufferGeometry(); rainGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const rain = new THREE.LineSegments(rainGeometry, new THREE.LineBasicMaterial({ color: 0x8db3ce, transparent: true, opacity: .16, depthWrite: false }));
  rain.frustumCulled = false; scene.add(rain);
  for (let i = 0; i < 160; i++) motesArray.set([random() * 100 - 50, random() * 9 + .3, random() * 100 - 50], i * 3);
  const motesGeometry = new THREE.BufferGeometry(); motesGeometry.setAttribute('position', new THREE.BufferAttribute(motesArray, 3));
  const motes = new THREE.Points(motesGeometry, new THREE.PointsMaterial({ color: 0xc3ffe4, size: .05, transparent: true, opacity: .4, depthWrite: false }));
  scene.add(motes); return { rain, motes };
}

function buildEnvironmentTexture(renderer, preset) {
  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(80, 24, 14);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uZenith: { value: new THREE.Vector3(...preset.zenith) },
      uHorizon: { value: new THREE.Vector3(...preset.horizon) },
      uGround: { value: new THREE.Vector3(...preset.ground) },
      uSunDir: { value: sunDirection.clone() },
      uSunColor: { value: new THREE.Vector3(...preset.sunColor) },
    },
    vertexShader: 'varying vec3 vP; void main(){vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `varying vec3 vP; uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor;
      void main(){
        vec3 d = normalize(vP);
        vec3 col = d.y >= 0.0 ? mix(uHorizon, uZenith, 1.0 - exp(-4.6 * d.y)) : mix(uHorizon, uGround, smoothstep(0.0, 0.35, -d.y));
        float s = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * (pow(s, 14.0) * 0.45 + pow(s, 120.0) * 2.4);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  envScene.add(skyMesh);

  // Silhouette skyline + neon accents give reflective cars, glass and water a real city horizon.
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);
  const towerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...preset.ground).multiplyScalar(0.8) });
  const neonColors = [0x4de6dc, 0xff5a9c, 0xffb357, 0x7aa4ff];
  const neonMats = neonColors.map(c => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(0.4 + preset.envNeon * 1.4) }));
  const rng = seededRandom(4242);
  const disposables = [skyGeo, skyMat, towerGeo, towerMat, ...neonMats];

  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    const dist = 36 + rng() * 14, h = 10 + rng() * 24, w = 4 + rng() * 6;
    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.position.set(Math.cos(angle) * dist, h * 0.5 - 6, Math.sin(angle) * dist);
    tower.scale.set(w, h, w);
    tower.rotation.y = -angle;
    envScene.add(tower);
    if (rng() > 0.35) {
      const strip = new THREE.Mesh(towerGeo, neonMats[i % neonMats.length]);
      strip.position.set(Math.cos(angle) * (dist - w * 0.52), h * (0.45 + rng() * 0.35) - 6, Math.sin(angle) * (dist - w * 0.52));
      strip.scale.set(w * 0.65, 0.55, 0.25);
      strip.rotation.y = -angle;
      envScene.add(strip);
    }
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();
  for (const item of disposables) item.dispose();
  return target;
}

export function createAtmosphere(scene, { renderer = null, quality = 'high', preset = DEFAULT_ATMOSPHERE } = {}) {
  let activeKey = ATMOSPHERE_PRESETS[preset] ? preset : DEFAULT_ATMOSPHERE;
  let activePreset = ATMOSPHERE_PRESETS[activeKey];
  scene.fog = new THREE.FogExp2(activePreset.fogColor, quality === 'high' ? 0.0035 : 0.005);
  const sky = addSky(scene, activePreset), { rain, motes } = addWeather(scene);
  const hemisphere = new THREE.HemisphereLight(activePreset.hemiSky, activePreset.hemiGround, activePreset.hemiIntensity);
  const moon = new THREE.DirectionalLight(activePreset.moonColor, activePreset.moonIntensity);
  moon.position.set(MOON_POSITION.x, MOON_POSITION.y, MOON_POSITION.z);
  const rim = new THREE.DirectionalLight(activePreset.rimColor, activePreset.rimIntensity);
  rim.position.set(40, 20, -45);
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
  rebuildEnvironment();

  function applyPreset(name) {
    activeKey = ATMOSPHERE_PRESETS[name] ? name : DEFAULT_ATMOSPHERE;
    activePreset = ATMOSPHERE_PRESETS[activeKey];
    scene.fog.color.setHex(activePreset.fogColor);
    sky.material.uniforms.uZenith.value.set(...activePreset.zenith);
    sky.material.uniforms.uHorizon.value.set(...activePreset.horizon);
    sky.material.uniforms.uGround.value.set(...activePreset.ground);
    sky.material.uniforms.uSunColor.value.set(...activePreset.sunColor);
    sky.material.uniforms.uCloudColor.value.set(...activePreset.cloudColor);
    sky.material.uniforms.uCloudOpacity.value = activePreset.cloudOpacity;
    hemisphere.color.setHex(activePreset.hemiSky);
    hemisphere.groundColor.setHex(activePreset.hemiGround);
    hemisphere.intensity = activePreset.hemiIntensity;
    moon.color.setHex(activePreset.moonColor);
    moon.intensity = activePreset.moonIntensity;
    rim.color.setHex(activePreset.rimColor);
    rim.intensity = activePreset.rimIntensity;
    motes.material.color.setHex(activePreset.motesColor);
    motes.material.opacity = activePreset.motesOpacity;
    rain.visible = activePreset.rain;
    rebuildEnvironment();
    return activePreset;
  }

  const atmosphere = {
    sky, rain, motes, moon, hemisphere, rim,
    get preset() { return activeKey; },
    get state() { return activePreset; },
    setPreset: applyPreset,
    setQuality(value, far = 720) {
      scene.fog.density = value === 'high' ? .0035 : .005;
      sky.scale.setScalar(far / 700);
      rain.geometry.setDrawRange(0, RENDER_PROFILES[value].rain * 2);
    },
    // Rain and motes follow the focus; both stay outside the occupied building,
    // whether the player or the camera is the one inside it.
    update({ camera, focus, interior = null, dt = 0 }) {
      sky.position.copy(camera.position);
      sky.material.uniforms.uTime.value += dt;
      if (activePreset.rain) {
        const positions = rain.geometry.attributes.position;
        for (let i = 0; i < rain.geometry.drawRange.count; i += 2) {
          let y = positions.getY(i) - dt * 15; if (y < 0) y = 37;
          positions.setY(i, y); positions.setY(i + 1, y + .52);
        }
        positions.needsUpdate = true;
      }
      rain.position.set(focus.x, focus.y, focus.z); motes.position.set(focus.x, focus.y, focus.z); motes.rotation.y += dt * .012;
      const plan = interior?.plan, local = plan && toLocal(plan, camera.position.x, camera.position.z);
      const outdoors = !(interior?.inside || plan && camera.position.y < plan.top && pointInConvex(plan.outline, local.x, local.z));
      rain.visible = activePreset.rain && outdoors;
      motes.visible = outdoors;
    },
    dispose() {
      for (const object of [sky, rain, motes, hemisphere, moon, rim]) { scene.remove(object); object.geometry?.dispose(); object.material?.dispose(); }
      if (environment && scene.environment === environment.texture) scene.environment = null;
      environment?.dispose(); scene.fog = null;
    },
  };
  atmosphere.setQuality(quality);
  return atmosphere;
}
