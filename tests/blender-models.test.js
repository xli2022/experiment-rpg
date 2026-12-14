import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import * as THREE from 'three';
import { readModel } from './helpers/model.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createCar, setCarTemplate, clearCarTemplate } from '../src/traffic/car-model.js';
import { carCollider } from '../src/core/physics.js';
import { BODIES, createVehicles } from '../src/traffic/vehicles.js';
import { setDroneTemplate, createDrone } from '../src/modes/story/drones.js';
import { WORLD_GEOMETRY } from '../src/world/world-stream.js';

const parseGLB = async file => (await readModel(file)).asset;

// Rejoin vertices split at UV seams, hard normals and material boundaries.
// Every directed edge on a solid should have one opposite edge in the same
// local space. The foliage atlas deliberately uses open, two-sided cards.
function auditTriangles(mesh, edges, label) {
  const { index, attributes: { position, normal } } = mesh.geometry;
  const points = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i));
  const keys = edges && points.map(v => v.toArray().join(','));
  const cross = new THREE.Vector3(), delta = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    const ids = [i, i + 1, i + 2].map(k => index ? index.getX(k) : k);
    const [a, b, c] = ids.map(k => points[k]);
    cross.subVectors(b, a).cross(delta.subVectors(c, a));
    assert.ok(cross.lengthSq() > (mesh.isSkinnedMesh ? 0 : 1e-16), `${label} collapsed triangle ${i / 3}`);
    if (mesh.isSkinnedMesh) {
      // Clothing and hair are open surfaces with sharp folds. Individual
      // corners can smooth across a crease, but a whole face cannot point in.
      cross.normalize();
      assert.ok(ids.some(k => n.fromBufferAttribute(normal, k).dot(cross) >= -.1), `${label} inverted fold ${i / 3}`);
      continue;
    }
    for (const [j, k] of ids.entries()) {
      assert.ok(n.fromBufferAttribute(normal, k).dot(cross) >= -1e-7, `${label} reversed normal ${k}`);
      if (!edges) continue;
      const next = ids[(j + 1) % 3], key = keys[k] + '|' + keys[next];
      assert.ok(!edges.has(key), `${label} duplicate or incorrectly wound edge`);
      edges.add(key);
    }
  }
}

function auditSkin(mesh, label) {
  const { position, normal, tangent, skinIndex, skinWeight } = mesh.geometry.attributes;
  assert.ok(skinIndex.array.every(i => Number.isInteger(i) && i >= 0 && i < mesh.skeleton.bones.length), label);
  const n = new THREE.Vector3(), t = new THREE.Vector3(), weights = new THREE.Vector4();
  if (mesh.material.normalMap) assert.ok(tangent, `${label} missing tangent space`);
  for (let i = 0; i < position.count; i++) {
    const { x, y, z, w } = weights.fromBufferAttribute(skinWeight, i);
    assert.ok(Math.min(x, y, z, w) >= 0 && Math.abs(x + y + z + w - 1) < .001, `${label} skin weights ${i}`);
    if (!tangent) continue;
    n.fromBufferAttribute(normal, i);
    t.fromBufferAttribute(tangent, i);
    assert.ok(Math.abs(t.lengthSq() - 1) < .001 && Math.abs(n.dot(t)) < .001 && Math.abs(tangent.getW(i)) === 1,
      `${label} invalid tangent ${i}`);
  }
}

test('all shipped GLBs load with valid triangles, solid edges, rigs and animations', async () => {
  const files = readdirSync(new URL('../public/models/', import.meta.url), { recursive: true })
    .filter(file => file.endsWith('.glb'));
  for (const file of files) {
    const { asset: gltf, document } = await readModel(file);
    for (const [i, node] of document.nodes.entries()) if (node.skin !== undefined) {
      assert.ok(document.scenes[document.scene].nodes.includes(i), `${file}: skin under a transform`);
    }
    for (const clip of gltf.animations) for (const { times, values } of clip.tracks) {
      assert.ok(values.every(Number.isFinite), file);
      assert.ok(times.every((t, i) => Number.isFinite(t) && (!i || t > times[i - 1])), file);
    }
    const parts = new Map();
    let meshes = 0;
    gltf.scene.traverse(obj => {
      if (!obj.isMesh) return;
      meshes++;
      for (const attr of ['position', 'normal', 'uv']) {
        assert.ok(obj.geometry.attributes[attr], `${file}: missing ${attr}`);
        assert.ok(obj.geometry.attributes[attr].array.every(Number.isFinite), `${file}: non-finite ${attr}`);
      }
      const label = file + '/' + obj.name;
      if (obj.isSkinnedMesh) auditSkin(obj, label);
      const solid = !obj.isSkinnedMesh && !['Canopy', 'Crown'].includes(obj.name);
      if (solid && !parts.has(obj.parent)) parts.set(obj.parent, new Set());
      auditTriangles(obj, solid ? parts.get(obj.parent) : null, label);
    });
    for (const edges of parts.values()) for (const edge of edges) {
      const [a, b] = edge.split('|');
      assert.ok(edges.has(b + '|' + a), `${file} open edge ${edge}`);
    }
    assert.ok(meshes >= 1, `${file}: contains meshes`);
  }
});

for (const variant of ['Blender', 'fallback']) test(`${variant} cars fit their hull and share geometry with independent wheel pivots`, async t => {
  if (variant === 'Blender') setCarTemplate((await parseGLB('vehicles/archer-gt.glb')).scene);
  t.after(clearCarTemplate);
  const car = createCar(), box = carCollider({ x: 0, z: 0, yaw: 0 });
  for (const angle of [0, .37, Math.PI / 2]) {
    for (const wheel of car.wheels) wheel.rotation.x = angle;
    car.root.position.y = .04;
    const bounds = new THREE.Box3().setFromObject(car.root, true);
    assert.ok(bounds.min.x >= box.minX && bounds.max.x <= box.maxX);
    assert.ok(bounds.min.z >= box.minZ && bounds.max.z <= box.maxZ);
    assert.ok(bounds.min.y >= box.minY && bounds.max.y <= box.maxY);
  }
  let meshes = 0, triangles = 0;
  car.root.traverse(obj => {
    if (!obj.isMesh) return;
    meshes++;
    for (const attr of ['position', 'normal']) assert.ok(obj.geometry.attributes[attr].array.every(Number.isFinite));
    triangles += (obj.geometry.index?.count ?? obj.geometry.attributes.position.count) / 3;
  });
  assert.ok(meshes <= 28 && triangles < (variant === 'Blender' ? 4800 : 5000), `meshes=${meshes}, tris=${triangles}`);

  const clone = car.root.clone(true);
  const wheels = car.wheels.map(wheel => clone.children[car.root.children.indexOf(wheel)]);
  assert.equal(new Set(wheels).size, 4);
  for (const [i, wheel] of wheels.entries()) {
    assert.ok(wheel.isGroup && wheel.parent === clone);
    assert.equal(wheel.children[0].geometry, car.wheels[i].children[0].geometry);
    wheel.rotation.x = 1.1;
    assert.equal(car.wheels[i].rotation.x, Math.PI / 2);
  }
});

for (const variant of ['Blender', 'fallback']) test(`${variant} tyres clear the wheel wells on every body at full steering lock`, async t => {
  if (variant === 'Blender') setCarTemplate((await parseGLB('vehicles/archer-gt.glb')).scene);
  const fleet = createVehicles({ scene: new THREE.Scene() });
  t.after(() => { clearCarTemplate(); fleet.dispose(); });
  const up = new THREE.Vector3(0, 1, 0), ray = new THREE.Raycaster();
  for (const body of BODIES) {
    const { root: scene, wheels } = fleet.drivable({ body, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, spin: 0, steer: 0, paint: 0 });
    const panels = scene.children.filter(o => o.isMesh);
    for (const panel of panels) panel.material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    assert.equal(wheels.length, 4);
    for (const wheel of wheels) {
      for (const steer of wheel.position.z < 0 ? [-.55, -.28, 0, .28, .55] : [0]) {
        wheel.rotation.set(.37, steer, 0, 'YXZ');
        scene.updateMatrixWorld(true);
        const box = carCollider({ x: 0, z: 0, body, steer });
        assert.deepEqual(carCollider({ x: 0, z: 0, body: body.id, steer }), box, 'takeover keeps the same hull');
        const bounds = new THREE.Box3().setFromObject(scene, true);
        assert.ok(bounds.min.x >= box.minX && bounds.max.x <= box.maxX && bounds.min.z >= box.minZ && bounds.max.z <= box.maxZ);
        assert.ok(bounds.min.y >= box.minY && bounds.max.y <= box.maxY);
        assert.ok(bounds.min.y < .01, 'tyres rest on the road');
        const hub = wheel.getWorldPosition(new THREE.Vector3());
        for (const x of [-.135, -.105, 0, .105, .135]) {
          ray.ray.origin.set(x * body.wheelScale, 0, 0).applyAxisAngle(up, steer).add(hub);
          ray.far = (variant === 'Blender' && Math.abs(x) > .105 ? .41 : .44) * body.wheelScale;
          for (let i = 0; i < 36; i++) {
            const a = i * Math.PI / 18;
            ray.ray.direction.set(0, Math.cos(a), Math.sin(a)).applyAxisAngle(up, steer);
            const [hit] = ray.intersectObjects(panels, false);
            assert.ok(!hit, `${body.id} ${wheel.name} steer ${steer} clips ${hit?.object.name} at ${hit?.distance} m`);
          }
        }
      }
      wheel.rotation.set(0, 0, 0);
    }
  }
});

test('Blender foliage, streetlamp, and drone GLBs satisfy clearance and rotor contracts', async () => {
  const crown = await parseGLB('props/broadleaf-crown.glb');
  const crownBox = new THREE.Box3().setFromObject(crown.scene);
  assert.ok(crownBox.min.x >= -0.85 && crownBox.max.x <= 0.85);
  assert.ok(crownBox.min.z >= -0.85 && crownBox.max.z <= 0.85);
  assert.ok(crownBox.min.y <= -0.84 && crownBox.min.y >= -0.86 && crownBox.max.y <= 0.85);
  const crownUv = crown.scene.getObjectByName('Crown').geometry.attributes.uv;
  assert.ok(crownUv.array.some(v => v > 0.4 && v <= 0.5) && crownUv.array.some(v => v < 0.1), 'alpha-card crown uses Q0 broadleaf atlas quadrant UVs');

  for (const [file, shape] of [
    ['props/tree-oak-a.glb', 'treeOakACanopy'],
    ['props/tree-oak-b.glb', 'treeOakBCanopy'],
    ['props/tree-maple.glb', 'treeMapleCanopy'],
    ['props/tree-palm.glb', 'treePalmCanopy'],
    ['props/tree-cypress.glb', 'treeCypressCanopy'],
    ['props/tree-pine.glb', 'treePineCanopy'],
  ]) {
    const gltf = await parseGLB(file);
    const trunk = gltf.scene.getObjectByName('Trunk');
    const canopy = gltf.scene.getObjectByName('Canopy');
    assert.ok(trunk && canopy, `${file} exports Trunk and Canopy meshes`);
    assert.ok(canopy.geometry.attributes.color, `${file} canopy exports COLOR_0 AO vertex colors`);
    canopy.geometry.computeBoundingBox();
    WORLD_GEOMETRY[shape].computeBoundingBox();
    const actual = canopy.geometry.boundingBox;
    const envelope = WORLD_GEOMETRY[shape].boundingBox;
    assert.ok(actual.min.x >= envelope.min.x - 0.02 && actual.max.x <= envelope.max.x + 0.02, `${file} X inside envelope`);
    assert.ok(actual.min.z >= envelope.min.z - 0.02 && actual.max.z <= envelope.max.z + 0.02, `${file} Z inside envelope`);
    assert.ok(actual.min.y >= envelope.min.y - 0.02 && actual.max.y <= envelope.max.y + 0.02, `${file} Y inside envelope`);
  }

  const lamp = await parseGLB('props/streetlamp.glb');
  const lampBox = new THREE.Box3().setFromObject(lamp.scene);
  assert.ok(lampBox.min.y >= -0.01 && lampBox.max.y <= 8.6);
  assert.ok(lampBox.min.x >= -0.17 && lampBox.max.x <= 0.17);
  assert.ok(lampBox.min.z >= -1.05 && lampBox.max.z <= 0.25);

  const droneGltf = await parseGLB('props/drone.glb');
  setDroneTemplate(droneGltf.scene);
  try {
    const drone = createDrone();
    assert.equal(drone.rotors.length, 2);
    drone.dispose();
  } finally {
    setDroneTemplate(null);
  }
  assert.ok(mergeGeometries);
});
