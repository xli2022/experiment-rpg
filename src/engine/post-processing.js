import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Work on the linear opaque scene, before bloom. Its depth and the wet-surface
// weight in alpha give us dual-scale ambient occlusion, perturbed reflections,
// directional Mie/Rayleigh aerial perspective and subtle optical sharpening
// without a second geometry pass or extra lights.
const vertexShader = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const sceneDepth = `
    uniform sampler2D tDepth;
    uniform mat4 uProjection;
    varying vec2 vUv;
    float noise(vec2 p) { return fract(52.982 * fract(dot(p, vec2(.06711056, .00583715)))); }
    float depth(vec2 uv) {
      return uProjection[3][2] / (texture2D(tDepth, uv).r * 2.0 - 1.0 + uProjection[2][2]);
    }
    vec3 viewPoint(vec2 uv, vec2 lens) {
      return vec3((uv * 2.0 - 1.0) / lens, -1.0) * depth(uv);
    }
`;

// Dual-scale horizon ambient occlusion at half resolution (tight contact crevices +
// medium architectural corner grounding), storing both occlusion and receiver depth
// for halo-free bilateral upsampling.
class ContactPass extends ShaderPass {
  constructor(depth, projection) {
    super({
      uniforms: { tDepth: { value: null }, uProjection: { value: null } },
      vertexShader,
      fragmentShader: sceneDepth + `
    vec3 pointAt(vec2 uv, vec2 lens) {
      vec2 size = vec2(textureSize(tDepth, 0));
      vec2 clamped = clamp(uv, vec2(0.001), vec2(0.999));
      return viewPoint((floor(clamped * size) + .5) / size, lens);
    }
    float occlusion(vec2 center, vec3 p, vec3 n, vec2 lens, float jitter) {
      float angle = jitter * 6.2831853;
      vec2 arm = vec2(cos(angle), sin(angle));
      float z = -p.z;
      vec2 nearRad = lens * min(0.42 / z, 0.052);
      vec2 wideRad = lens * min(1.85 / z, 0.135);
      float nearSum = 0.0;
      float wideSum = 0.0;
      for (int i = 0; i < 8; ++i) {
        float r = (float(i) + 0.65) / 8.0;
        vec3 dn = pointAt(center + arm * nearRad * r * r, lens) - p;
        float sqN = dot(dn, dn);
        float faceN = (dot(n, dn) - 0.007) * inversesqrt(sqN + 0.0001);
        nearSum += max(faceN - 0.07, 0.0) * max(1.0 - sqN * 1.15, 0.0);

        vec3 dw = pointAt(center + arm * wideRad * (0.25 + 0.75 * r), lens) - p;
        float sqW = dot(dw, dw);
        float faceW = (dot(n, dw) - 0.022) * inversesqrt(sqW + 0.0001);
        wideSum += max(faceW - 0.14, 0.0) * max(1.0 - sqW * 0.14, 0.0);

        arm = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * arm;
      }
      float ao = min(0.56, nearSum * 0.25) + min(0.28, wideSum * 0.095);
      return min(0.68, ao) * (1.0 - smoothstep(26.0, 74.0, z));
    }

      void main() {
        vec2 lens = vec2(uProjection[0][0], uProjection[1][1]);
        vec2 center = (2. * gl_FragCoord.xy - .5) / vec2(textureSize(tDepth, 0));
        vec3 p = viewPoint(center, lens);
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        float shade = 0.;
        if (-p.z < 74.) shade = occlusion(center, p, n, lens, noise(gl_FragCoord.xy));
        gl_FragColor = vec4(shade, -p.z, 0., 1.);
      }`,
    });
    this.uniforms.tDepth.value = depth;
    this.uniforms.uProjection.value = projection;
    this.target = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false });
    this.target.texture.name = 'Contact shading and depth';
    this.needsSwap = false;
  }
  setSize(w, h) { this.target.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); }
  render(renderer, write, read) { super.render(renderer, this.target, read); }
  dispose() { this.target.dispose(); super.dispose(); }
}

const StreetShader = {
  uniforms: {
    tDiffuse: { value: null },
    tContact: { value: null },
    tDepth: { value: null },
    uProjection: { value: null },
    uCameraWorld: { value: null },
    uFogColor: { value: null },
    uSunDir: { value: new THREE.Vector3(-45, 85, 25).normalize() },
    uSunColor: { value: new THREE.Vector3(1.0, 0.93, 0.80) },
    uSunPower: { value: 1.0 },
    uNight: { value: 0.0 },
    uSpeedBlur: { value: 0 },
  },
  vertexShader,
  fragmentShader: sceneDepth + `
    uniform sampler2D tDiffuse, tContact;
    uniform float uSpeedBlur, uSunPower, uNight;
    uniform mat4 uCameraWorld;
    uniform vec3 uFogColor, uSunDir, uSunColor;

    float contactShadow(float z) {
      vec2 stepUv = 1. / vec2(textureSize(tContact, 0));
      vec2 result = vec2(0.);
      for (int i = -1; i <= 1; ++i) for (int j = -1; j <= 1; ++j) {
        vec2 tap = texture2D(tContact, vUv + vec2(i, j) * stepUv * .85).rg;
        float weight = (i == 0 && j == 0 ? 2.2 : 1.0) / (1. + abs(z - tap.g) * 26.0);
        result += vec2(tap.r, 1.) * weight;
      }
      return result.x / max(1., result.y);
    }

    vec3 streetReflection(vec3 col, vec3 p, vec3 n, vec2 lens, float jitter, float gloss) {
      // Subtle world-space surface undulation so wet-street SSR shimmers naturally across
      // stone pavers & asphalt micro-slope instead of looking like an artificial flat mirror.
      vec3 worldP = (uCameraWorld * vec4(p, 1.0)).xyz;
      float micro = sin(worldP.x * 3.1 + worldP.z * 2.7) * cos(worldP.z * 4.3 - worldP.x * 1.9);
      float pertAmt = (1.0 - gloss * 0.55) * 0.011;
      vec3 pn = normalize(n + vec3(micro * pertAmt, 0.0, sin(worldP.x * 5.7 - worldP.z * 4.1) * pertAmt));
      vec3 ray = reflect(normalize(p), pn);
      if (ray.z > -.04) return col;
      vec3 end = p + ray * 85.0;
      vec2 span = .5 * (end.xy / -end.z * lens + 1.0) - vUv;
      float prev = 0.0;
      for (int i = 1; i <= 20; ++i) {
        float u = (float(i) - 0.30 + 0.14 * jitter) / 20.0;
        float t = u * u * 0.35 + u * 0.65;
        vec2 uv = vUv + span * t;
        float edge = max(abs(uv.x - .5), abs(uv.y - .5));
        if (edge > .5) break;
        float z = -1.0 / mix(1.0 / p.z, 1.0 / end.z, t);
        float gap = z - depth(uv);
        if (gap > 0.0) {
          float thickness = z + 1.0 / mix(1.0 / p.z, 1.0 / end.z, prev);
          if (gap > thickness + .55) break;
          for (int j = 0; j < 4; ++j) {
            float mid = .5 * (prev + t);
            float testZ = -1.0 / mix(1.0 / p.z, 1.0 / end.z, mid);
            if (testZ > depth(vUv + span * mid)) t = mid;
            else prev = mid;
          }
          vec2 hit = vUv + span * t;
          // Anisotropic vertical wet-street reflection stretch + softer far blur
          float roughBlur = (1.0 - gloss * 0.68) * (0.65 + 0.75 * t);
          vec2 blur = vec2(.0018, .022) * roughBlur;
          vec3 reflected = texture2D(tDiffuse, hit).rgb * .30
            + (texture2D(tDiffuse, clamp(hit - blur, 0.001, 0.999)).rgb
             + texture2D(tDiffuse, clamp(hit + blur, 0.001, 0.999)).rgb) * .16
            + (texture2D(tDiffuse, clamp(hit - vec2(0., blur.y * .45), 0.001, 0.999)).rgb
             + texture2D(tDiffuse, clamp(hit + vec2(0., blur.y * .45), 0.001, 0.999)).rgb) * .19;
          float visibility = (1.0 - smoothstep(.38, .5, edge)) * (1.0 - smoothstep(.80, 1.0, t));
          return mix(col, min(reflected, vec3(2.8)), gloss * visibility);
        }
        prev = t;
      }
      return col;
    }

    void main(){
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;
      vec2 texel = 1.0 / vec2(textureSize(tDiffuse, 0));
      vec2 lens = vec2(uProjection[0][0], uProjection[1][1]);
      vec3 p = viewPoint(vUv, lens);
      vec3 n = normalize(cross(dFdx(p), dFdy(p)));
      float jitter = noise(gl_FragCoord.xy);
      float zDist = -p.z;

      // Subtle contrast-adaptive luma micro-sharpening on foreground/midground geometry
      // brings out masonry, leaf serrations, fabric weave & typography cleanly.
      if (zDist < 120.0 && uSpeedBlur <= 0.004) {
        vec3 cN = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
        vec3 cS = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
        vec3 cE = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
        vec3 cW = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
        vec3 avg = (cN + cS + cE + cW) * 0.25;
        vec3 diff = col - avg;
        // Clamp sharpening delta to prevent ringing/haloing on high-contrast HDR edges
        vec3 softDiff = clamp(diff, vec3(-0.08), vec3(0.08));
        col = max(vec3(0.0), col + softDiff * 0.26 * (1.0 - smoothstep(45.0, 120.0, zDist)));
      }

      if (zDist < 74.0) {
        float shade = contactShadow(zDist);
        // Preserve warm ambient tint inside shadows rather than crushing purely black
        vec3 aoTint = mix(vec3(1.0 - shade), vec3(1.0 - shade * 0.88, 1.0 - shade * 0.94, 1.0 - shade * 1.0), 0.35);
        col *= aoTint;
        if (base.a < .985 && zDist < 54.0) {
          float gloss = (1.0 - base.a) * (1.0 - smoothstep(28.0, 54.0, zDist));
          col = streetReflection(col, p, n, lens, jitter, gloss);
        }
      }

      if (uSpeedBlur > 0.004) {
        vec2 dir = vUv - vec2(0.5, 0.52);
        float dist = length(dir);
        float mask = smoothstep(0.16, 0.72, dist);
        vec2 stepUv = dir * (uSpeedBlur * mask * 0.036);
        vec3 acc = col;
        for (int i = 1; i < 8; i++) {
          float f = float(i) / 7.0;
          vec2 sampleUv = clamp(vUv - stepUv * f, vec2(0.001), vec2(0.999));
          acc += texture2D(tDiffuse, sampleUv).rgb;
        }
        col = mix(col, acc * 0.125, 0.78);
      }

      // Height-stratified coastal aerial perspective + directional Mie solar scattering.
      // Low streets hold marine mist while tall skyscraper crowns rise into cleaner air.
      if (zDist > 16.0 && zDist < 620.0) {
        vec3 worldRay = normalize(mat3(uCameraWorld) * normalize(p));
        vec3 worldPos = (uCameraWorld * vec4(p, 1.0)).xyz;
        float elevation = abs(worldRay.y);
        float heightStrat = exp(-max(worldPos.y - 4.0, 0.0) * 0.011);
        float optical = (1.0 - smoothstep(0.01, 0.48, elevation))
          * smoothstep(16.0, 185.0, zDist) * (0.42 + 0.58 * heightStrat);
        float sunAlign = max(dot(worldRay, normalize(uSunDir)), 1e-4);
        float miePhase = pow(sunAlign, 5.0) * 0.55 + pow(sunAlign, 18.0) * 0.45;
        vec3 rayleighHaze = uFogColor * mix(vec3(0.95, 1.18, 1.38), vec3(1.22, 1.06, 0.96), uSunPower);
        vec3 mieGlow = uSunColor * miePhase * (0.42 + 0.55 * uSunPower) * (1.0 - 0.72 * uNight);
        vec3 scatter = rayleighHaze + mieGlow;
        col = mix(col, scatter, clamp(optical * 0.28, 0.0, 0.52));
      }

      // Ultra-subtle optical lens vignette (gentle 7% corner framing)
      vec2 q = vUv * 2.0 - 1.0;
      float vig = 1.0 - dot(q, q) * 0.055;
      col *= clamp(vig, 0.88, 1.0);
      // Guard against non-finite values ever propagating into separable bloom blurs
      if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
      col = clamp(col, vec3(0.0), vec3(16.0));

      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function createPostProcessing(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2());
  const pixelRatio = renderer.getPixelRatio();
  const target = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(size.width * pixelRatio)),
    Math.max(1, Math.floor(size.height * pixelRatio)),
    { type: THREE.HalfFloatType, depthBuffer: false },
  );
  const composer = new EffectComposer(renderer, target);
  composer.setSize(size.width, size.height);

  // The shader and OutputPass each swap once, so only the scene buffer
  // needs MSAA and a depth attachment. Bloom operates in place.
  const sceneBuffer = composer.readBuffer;
  sceneBuffer.depthBuffer = true;
  sceneBuffer.samples = Math.min(4, renderer.capabilities.maxSamples);
  sceneBuffer.depthTexture = new THREE.DepthTexture(sceneBuffer.width, sceneBuffer.height);
  const renderPass = new RenderPass(scene, camera);
  const bloom = new UnrealBloomPass(size, .29, .58, 1.08);
  const contact = new ContactPass(sceneBuffer.depthTexture, camera.projectionMatrix);
  const polish = new ShaderPass(StreetShader);
  polish.uniforms.tContact.value = contact.target.texture;
  polish.uniforms.tDepth.value = sceneBuffer.depthTexture;
  polish.uniforms.uProjection.value = camera.projectionMatrix;
  polish.uniforms.uCameraWorld.value = camera.matrixWorld;
  polish.uniforms.uFogColor.value = scene.fog?.color ?? new THREE.Color();
  const output = new OutputPass();

  composer.addPass(renderPass);
  composer.addPass(contact);
  composer.addPass(polish);
  composer.addPass(bloom);
  composer.addPass(output);

  let smoothedBlur = 0;

  return {
    composer,
    bloom,
    setAtmosphere(state, sunDir) {
      if (!state) return;
      if (sunDir) polish.uniforms.uSunDir.value.copy(sunDir).normalize();
      if (state.sunColor) polish.uniforms.uSunColor.value.set(...state.sunColor);
      polish.uniforms.uSunPower.value = state.sunPower ?? 1.0;
      polish.uniforms.uNight.value = state.nightFactor ?? 0.0;
      bloom.strength = state.id === 'night' ? 0.34 : state.id === 'dusk' ? 0.31 : 0.25;
    },
    setSize(width, height, ratio) {
      composer.setPixelRatio(ratio);
      composer.setSize(width, height);
    },
    setSpeed(speedMps, dt = 0.016) {
      // Smoothly ramp peripheral motion blur above ~14 m/s (~50 km/h).
      const targetBlur = Math.max(0, Math.min(1, (Math.abs(speedMps) - 14) / 26));
      const follow = 1 - Math.exp(-8 * Math.max(0.001, dt));
      smoothedBlur += (targetBlur - smoothedBlur) * follow;
      polish.uniforms.uSpeedBlur.value = smoothedBlur;
    },
    render() {
      composer.render();
    },
    dispose() {
      for (const pass of composer.passes) pass.dispose?.();
      composer.dispose();
    },
  };
}
