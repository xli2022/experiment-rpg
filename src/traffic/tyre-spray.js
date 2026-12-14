import * as THREE from 'three';
import { vehicleBody } from '../core/vehicle-dimensions.js';

const PER_WHEEL = 22;

// One point batch for the fleet. Each short arc begins at a contact patch,
// in the same pitched and banked frame as the wheels and headlights.
export function createTyreSpray(root, capacity) {
  const geometry = new THREE.BufferGeometry();
  const attribute = () => new THREE.BufferAttribute(new Float32Array(capacity * 2 * PER_WHEEL * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const points = attribute(), colors = attribute();
  geometry.setAttribute('position', points);
  geometry.setAttribute('color', colors);
  const material = new THREE.PointsMaterial({ size: .24, vertexColors: true, transparent: true, opacity: .31,
    blending: THREE.AdditiveBlending, depthWrite: false });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_particle_fragment>', `
      vec2 offset = gl_PointCoord * 2.0 - 1.0;
      diffuseColor.a *= 1.0 - smoothstep(.04, 1.0, dot(offset, offset));`);
  };
  const spray = new THREE.Points(geometry, material);
  spray.name = 'Tyre spray';
  spray.visible = spray.frustumCulled = false;
  root.add(spray);
  let count = 0;
  const point = new THREE.Vector3();
  return {
    add(car, body, time) {
      const speed = Math.abs(car.speed);
      if (speed < 2.5 || car.velocityY || count + 2 * PER_WHEEL > points.count) return;
      const [sx, , sz] = vehicleBody(car).scale;
      const rear = car.speed > 0;
      const strength = Math.min(1, (speed - 2.5) / 10);
      const clock = time / .32 + (car.trafficId ?? car.id ?? 0) * .37;
      for (const side of [-1, 1]) for (let i = 0; i < PER_WHEEL; i++) {
        const phase = (clock + 1 + i / PER_WHEEL + side * .17) % 1;
        const spread = .5 + .5 * Math.sin(i * 24.74 + side);
        const out = phase * (.18 + spread * .51);
        const height = 4 * phase * (1 - phase) * (.09 + .38 * strength * spread);
        const trail = .18 + speed * phase * .28;
        point.set(side * (.957 * sx + out), height + .04, rear ? 1.48 * sz + trail : -1.43 * sz - trail).applyMatrix4(body);
        points.setXYZ(count, point.x, point.y, point.z);
        const light = strength * (1 - phase * phase);
        colors.setXYZ(count++, light * (rear && car.brake ? .98 : .57), light * .62, light * .73);
      }
    },
    flush() {
      spray.visible = count > 0;
      geometry.setDrawRange(0, count);
      if (count) points.needsUpdate = colors.needsUpdate = true;
      count = 0;
    },
    dispose() { root.remove(spray); geometry.dispose(); material.dispose(); },
  };
}
