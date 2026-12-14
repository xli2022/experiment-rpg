import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Work on the linear opaque scene, before bloom. Its depth and the wet-surface
// weight in alpha give us contact shading and reflections without a second
// geometry pass, extra lights, or a mirrored render of the city.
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

// Compute the spiral at half resolution, writing both occlusion and the
// receiver depth. Upsampling across a silhouette would darken the sky or
// put a halo around a person standing in front of a bright wall.
class ContactPass extends ShaderPass {
  constructor(depth, projection) {
    super({
      uniforms: { tDepth: { value: null }, uProjection: { value: null } },
      vertexShader,
      fragmentShader: sceneDepth + `
    // Snap the ray and its depth to the same source texel. At exactly
    // half resolution, unsnapped rays lie on neighbouring texel boundaries.
    vec3 pointAt(vec2 uv, vec2 lens) {
      vec2 size = vec2(textureSize(tDepth, 0));
      return viewPoint((floor(uv * size) + .5) / size, lens);
    }
    float occlusion(vec2 center, vec3 p, vec3 n, vec2 lens, float jitter) {
      // Rotated spiral in a bounded view-space neighbourhood. Samples on
      // the receiver's own plane and behind the silhouette contribute zero.
      float angle = jitter * 6.2831853;
      vec2 arm = vec2(cos(angle), sin(angle));
      vec2 radius = lens * min(.38 / -p.z, .055);
      float sum = 0.0;
      for (int i = 0; i < 12; ++i) {
        float r = (float(i) + .75) / 12.0;
        vec3 delta = pointAt(center + arm * radius * r * r, lens) - p;
        float square = dot(delta, delta);
        float facing = (dot(n, delta) - .008) * inversesqrt(square + .0001);
        sum += max(facing - .08, 0.0) * max(1.0 - square * 1.3, 0.0);
        arm = mat2(-.73737, .67549, -.67549, -.73737) * arm;
      }
      return min(.60, sum * .222) * (1.0 - smoothstep(18.0, 52.0, -p.z));
    }

      void main() {
        vec2 lens = vec2(uProjection[0][0], uProjection[1][1]);
        vec2 center = (2. * gl_FragCoord.xy - .5) / vec2(textureSize(tDepth,0));
        vec3 p = viewPoint(center, lens);
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        float shade = 0.;
        if (-p.z < 52.) shade = occlusion(center,p,n,lens,noise(gl_FragCoord.xy));
        gl_FragColor = vec4(shade,-p.z,0.,1.);
      }`,
    });
    this.uniforms.tDepth.value = depth;
    this.uniforms.uProjection.value = projection;
    this.target = new THREE.WebGLRenderTarget(1,1,{ format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false });
    this.target.texture.name = 'Contact shading and depth';
    this.needsSwap = false;
  }
  setSize(w,h) { this.target.setSize(Math.ceil(w/2), Math.ceil(h/2)); }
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
    uSpeedBlur: { value: 0 },
  },
  vertexShader,
  fragmentShader: sceneDepth + `
    uniform sampler2D tDiffuse, tContact;
    uniform float uSpeedBlur;
    uniform mat4 uCameraWorld;
    uniform vec3 uFogColor;

    float contactShadow(float z) {
      vec2 stepUv = 1. / vec2(textureSize(tContact,0));
      vec2 result = vec2(0.);
      for (int i=-1; i<=1; ++i) for (int j=-1; j<=1; ++j) {
        vec2 tap = texture2D(tContact, vUv+vec2(i,j)*stepUv*.81).rg;
        float weight = (i == 0 && j == 0 ? 2. : 1.) / (1.+abs(z-tap.g)*30.);
        result += vec2(tap.r,1.)*weight;
      }
      return result.x / max(1.,result.y);
    }
    vec3 streetReflection(vec3 col, vec3 p, vec3 n, vec2 lens, float jitter, float gloss) {
      vec3 ray = reflect(normalize(p), n);
      if (ray.z > -.06) return col;
      vec3 end = p + ray * 60.0;
      vec2 span = .5 * (end.xy / -end.z * lens + 1.0) - vUv;
      // Interpolate reciprocal depth along the projected ray. Reject hits
      // behind a foreground silhouette, then refine the first crossing.
      float prev = 0.0;
      for (int i = 1; i <= 14; ++i) {
        float t = (float(i) - .28 + .08 * jitter) / 14.0;
        vec2 uv = vUv + span * t;
        float edge = max(abs(uv.x - .5), abs(uv.y - .5));
        if (edge > .5) break;
        float z = -1.0 / mix(1.0 / p.z, 1.0 / end.z, t);
        float gap = z - depth(uv);
        if (gap > 0.0) {
          float thickness = z + 1.0 / mix(1.0 / p.z, 1.0 / end.z, prev);
          if (gap > thickness + .45) break;
          for (int j = 0; j < 4; ++j) {
            float mid = .5 * (prev + t);
            float testZ = -1.0 / mix(1.0 / p.z, 1.0 / end.z, mid);
            if (testZ > depth(vUv + span * mid)) t = mid;
            else prev = mid;
          }
          vec2 hit = vUv + span * t;
          vec2 blur = vec2(.0022,.016) * (1.0 - gloss * .72);
          vec3 reflected = texture2D(tDiffuse, hit).rgb * .32
            + (texture2D(tDiffuse, hit - blur).rgb + texture2D(tDiffuse, hit + blur).rgb) * .15
            + (texture2D(tDiffuse, hit - vec2(0.,blur.y*.46)).rgb
            + texture2D(tDiffuse, hit + vec2(0.,blur.y*.46)).rgb) * .19;
          float visibility = (1.0 - smoothstep(.39, .5, edge)) * (1.0 - smoothstep(.82, 1.0, t));
          return mix(col, min(reflected, vec3(2.5)), gloss * visibility);
        }
        prev = t;
      }
      return col;
    }
    void main(){
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;
      vec2 lens = vec2(uProjection[0][0], uProjection[1][1]);
      vec3 p = viewPoint(vUv, lens);
      vec3 n = normalize(cross(dFdx(p), dFdy(p)));
      float jitter = noise(gl_FragCoord.xy);
      if (-p.z < 52.0) {
        float shade = contactShadow(-p.z);
        col *= 1.0 - shade;
        if (base.a < .985 && -p.z < 32.0) {
          float gloss = (1.0 - base.a) * (1.0 - smoothstep(18.0, 32.0, -p.z));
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
      // A shallow layer of marine haze catches more sky light along the
      // horizon. Use the world ray to keep it level as the camera pitches.
      if (-p.z > 14.) {
        float elevation = abs((mat3(uCameraWorld) * normalize(p)).y);
        float optical = (1. - smoothstep(.02, .53, elevation)) * smoothstep(14., 142., -p.z);
        float sun = smoothstep(.08, .35, uFogColor.r);
        vec3 scatter = uFogColor * mix(vec3(.95,1.43,1.66),vec3(1.73,1.24,.94),sun);
        col = mix(col, scatter, optical * .255);
      }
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
  const bloom = new UnrealBloomPass(size, .285, .52, 1.08);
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
