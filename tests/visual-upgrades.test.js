import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createTraffic } from '../src/traffic/index.js';
import { crowdAsset } from './helpers/street-grid.js';
import { createWorld } from '../src/world/index.js';
import { ATMOSPHERE_PRESETS, DEFAULT_ATMOSPHERE } from '../src/world/atmosphere.js';
import { createFacadeMaterial } from '../src/world/building-materials.js';
import {
  createRoadMaterial,
  createRoadPaintMaterial,
  createConcreteMaterial,
  createMetalMaterial,
  createGlassMaterial,
  createFoliageMaterial,
  createBarkMaterial,
  createWaterMaterial,
  createLampPoolMaterial,
} from '../src/world/surface-materials.js';
import { WORLD_GEOMETRY } from '../src/world/world-stream.js';
import { artworkUV } from '../src/world/street-fronts.js';
import { streetLighting } from '../src/world/street-lighting.js';
import { createPostProcessing } from '../src/engine/post-processing.js';
import { circleHitsBox, overlapsHeight } from '../src/core/physics.js';

test('atmosphere presets switch cleanly and update scene fog, lights, road wetness, and window glow', () => {
  const scene = new THREE.Scene();
  const world = createWorld({ scene, quality: 'high' });
  try {
    assert.equal(world.atmosphere.preset, DEFAULT_ATMOSPHERE);
    assert.equal(scene.fog.density, 0.0035);
    assert.equal(world.materials.road.userData.wetnessUniform.value, ATMOSPHERE_PRESETS.daylight.wetness);
    assert.equal(world.materials.lampPool.opacity, ATMOSPHERE_PRESETS.daylight.lightPool);
    for (const key of ['dusk', 'night', 'daylight']) {
      const state = world.setAtmosphere(key);
      assert.equal(world.atmosphere.preset, key);
      assert.equal(scene.fog.color.getHex(), state.fogColor);
      assert.equal(world.materials.road.userData.wetnessUniform.value, state.wetness);
      assert.equal(world.ground.material.userData.wetnessUniform.value, state.wetness);
      assert.equal(world.materials.facade.userData.windowGlowUniform.value, state.windowGlow);
      assert.equal(world.materials.lampPool.opacity, state.lightPool);
    }

    world.setQuality('low', { far: 600 });
    assert.equal(scene.fog.density, 0.005);
  } finally {
    world.dispose();
  }
  assert.equal(scene.fog, null);
});

test('the shopping street opens with a clear path, batched artwork and traffic in view', async () => {
  const scene = new THREE.Scene(), world = createWorld({ scene });
  const traffic = createTraffic({ scene, world, assets: { citizen: crowdAsset() } });
  try {
    await world.ready;
    const view = world.promenade;
    assert.equal(view.y, world.terrainHeight(view.x, view.z));
    assert.equal(world.interiorContextAt(view.x, view.y, view.z), null);
    assert.ok(!world.spatial.near(view.x, view.z, 3).some(box =>
      !box.supportOnly && overlapsHeight(box, view.y) && circleHitsBox(view.x, view.z, .95, box)),
    'the opening position has room to take a step in any direction');
    const cell = world.stream.cell(Math.floor(view.x / world.chunkSize), Math.floor(view.z / world.chunkSize));
    world.stream.build(cell, 0);
    const ads = cell.groups[0].children.filter(mesh => mesh.material === world.materials.advert);
    assert.equal(ads.length, 1, 'the shopping street batches all poster art into one draw');
    assert.equal(ads[0].geometry.getAttribute('instanceUvRect').count, ads[0].count);
    assert.ok(cell.streetLights.some(source => source.power > 0 && source.radius > 0));
    world.stream.build(cell, 1);
    const signs = cell.groups[1].children.filter(mesh => mesh.material === world.materials.lettering);
    assert.equal(signs.length, 1, 'tenant signs share one atlas and one batch');
    assert.equal(signs[0].geometry.getAttribute('instanceUvRect').count, signs[0].count);

    const camera = new THREE.PerspectiveCamera(62, 16 / 9, .12, 720);
    camera.position.set(view.x, view.y + 2, view.z);
    camera.rotation.set(-view.pitch, view.yaw, 0, 'YXZ');
    traffic.update(0, { player: view, camera });
    const onScreen = p => {
      const point = new THREE.Vector3(p.x, p.y + 1, p.z).project(camera);
      return point.z > 0 && point.z < 1 && Math.abs(point.x) < 1 && Math.abs(point.y) < 1;
    };
    assert.ok(traffic.pedestrians.walkers.filter(onScreen).length >= 2);
    assert.ok(traffic.cars.some(onScreen));
    assert.equal(traffic.cars.length, traffic.snapshot().target);
    assert.ok(traffic.cars.every(car => Math.hypot(car.x - view.x, car.z - view.z) >= 30));
  } finally { traffic.dispose(); world.dispose(); }
});

test('street posters select disjoint cells with a padded edge and top-left origin', () => {
  const columns = 4, rows = 2;
  for (let i = 0; i < columns * rows; i++) {
    const [x, y, w, h] = artworkUV(i, columns, rows), col = i % columns, row = Math.floor(i / columns);
    assert.ok(x > col / columns && x + w < (col + 1) / columns);
    assert.ok(y > 1 - (row + 1) / rows && y + h < 1 - row / rows);
    assert.ok(w * columns > .95 && h * rows > .95);
  }
});

test('street light stays anchored across grid changes and clears on eviction or a climb', () => {
  const spill = streetLighting();
  const focus = { x: 0, y: 0, z: 0 };
  const cell = {
    streetLights: [{ ...focus, radius: 3, tint: 0xff8a00, power: .9 }],
    coverage: { minX: -4, maxX: 4, minZ: -4, maxZ: 4 },
    groups: [{}],
  };
  const stream = { chunks: new Map([['0,0', cell]]), stats: { builds: 1, evictions: 0 } };
  const { data, width } = spill.map.image;
  const sample = x => {
    const index = (width * (width / 2) + width / 2 + x) * 4;
    return data.slice(index, index + 3);
  };
  try {
    spill.update(focus, stream);
    const rgb = sample(0), version = spill.map.version;
    assert.ok(rgb[0] > rgb[1] && rgb[1] > 0 && rgb[2] === 0);
    spill.update({ ...focus, x: 1 }, stream);
    assert.equal(spill.map.version, version);
    spill.update({ ...focus, x: 8 }, stream);
    assert.deepEqual(sample(-16), rgb);
    spill.update({ ...focus, y: 24 }, stream);
    assert.ok(data.every(channel => !channel));
    spill.update(focus, stream);
    assert.deepEqual(sample(0), rgb);
    cell.groups[0] = null;
    stream.stats.evictions++;
    spill.update(focus, stream);
    assert.ok(data.every(channel => !channel));
  } finally { spill.dispose(); }
});

test('post-processing samples the scene depth after resizing and on successive frames', () => {
  const renderer = { getSize: v => v.set(800, 600), getPixelRatio: () => 1, capabilities: { maxSamples: 2 } };
  const camera = new THREE.PerspectiveCamera();
  const post = createPostProcessing(renderer, new THREE.Scene(), camera);
  try {
    const { composer } = post, sceneBuffer = composer.readBuffer;
    assert.ok(sceneBuffer.depthTexture.isDepthTexture);
    assert.equal(sceneBuffer.samples, 2);
    assert.equal(composer.writeBuffer.depthBuffer, false);
    post.setSize(960, 540, 1.5);
    assert.deepEqual([sceneBuffer.width, sceneBuffer.height], [1440, 810]);
    const street = composer.passes.find(pass => pass.uniforms?.tContact);
    const contact = composer.passes.find(pass => pass.target?.texture === street.uniforms.tContact.value);
    assert.deepEqual([contact.target.width, contact.target.height], [720, 405]);
    assert.equal(contact.uniforms.tDepth.value, sceneBuffer.depthTexture);
    assert.equal(street.uniforms.uProjection.value, camera.projectionMatrix);
    for (let frame = 0; frame < 3; frame++) {
      for (const pass of composer.passes) {
        if (pass === street) assert.equal(pass.uniforms.tDepth.value, composer.readBuffer.depthTexture);
        if (pass.needsSwap) composer.swapBuffers();
      }
      assert.equal(composer.readBuffer, sceneBuffer);
    }
  } finally { post.dispose(); }
});

test('facade PBR material provides matching 2048px normal, ORM, diffuse, and emissive atlases', () => {
  const material = createFacadeMaterial();
  try {
    assert.ok(material.map && material.emissiveMap && material.normalMap && material.roughnessMap && material.metalnessMap);
    assert.equal(material.roughnessMap, material.metalnessMap);
    assert.equal(material.normalMap.image.width, 2048);
    assert.equal(material.normalMap.image.height, 2048);
    assert.equal(material.roughnessMap.image.width, 2048);
    assert.equal(material.roughnessMap.image.height, 2048);
    assert.equal(material.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(material.roughnessMap.colorSpace, THREE.NoColorSpace);
    assert.ok(material.userData.windowGlowUniform);
  } finally {
    material.map.dispose();
    material.emissiveMap.dispose();
    material.normalMap.dispose();
    material.roughnessMap.dispose();
    material.dispose();
  }
});

test('botanical foliage atlas is 1024px, mipmap-safe in all 4 quadrants, and WORLD_GEOMETRY supplies vertex colors', () => {
  const foliage = createFoliageMaterial(), bark = createBarkMaterial(), stone = createConcreteMaterial(), metal = createMetalMaterial();
  try {
    const img = foliage.map.image;
    assert.equal(img.width, 1024);
    assert.equal(img.height, 1024);
    assert.equal(foliage.vertexColors, true);
    assert.equal(bark.vertexColors, true);
    assert.equal(stone.vertexColors, true);
    assert.equal(metal.vertexColors, true);

    // Regression: Q2 palm frond must remain lush and opaque along its full length (no clipped/bald wire stems).
    const qCoverage = (x0, y0, x1, y1) => {
      let hits = 0, total = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
        total++;
        if (img.data[(y * 1024 + x) * 4 + 3] >= 128) hits++;
      }
      return hits / total;
    };
    assert.ok(qCoverage(96, 96, 416, 416) > 0.35, 'Q0 oak leaf sprig has solid inner coverage');
    assert.ok(qCoverage(608, 96, 928, 416) > 0.30, 'Q1 maple leaf sprig has solid inner coverage');
    assert.ok(qCoverage(608, 608, 928, 928) > 0.35, 'Q3 conifer needle sprig has solid inner coverage');
    for (const bandY of [580, 660, 740, 820, 900]) {
      const bandRatio = qCoverage(156, bandY, 356, bandY + 48);
      assert.ok(bandRatio > 0.25, `Q2 palm frond band y=${bandY} remains lush (got ${bandRatio.toFixed(2)})`);
    }

    for (const [name, geo] of Object.entries(WORLD_GEOMETRY)) {
      const col = geo.attributes.color;
      assert.ok(col && col.itemSize === 3 && col.count === geo.attributes.position.count, `${name} has RGB vertex color buffer`);
      assert.ok(col.array.every(Number.isFinite), `${name} vertex colors are finite`);
    }
  } finally {
    for (const m of [foliage, bark, stone, metal]) {
      for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k]) m[k].dispose();
      m.dispose();
    }
  }
});

test('procedural PBR surface materials construct and compile shader hooks headlessly', () => {
  const materials = [
    createRoadMaterial(),
    createRoadPaintMaterial(),
    createConcreteMaterial(),
    createMetalMaterial(),
    createGlassMaterial(),
    createFoliageMaterial(),
    createBarkMaterial(),
    createWaterMaterial(),
    createLampPoolMaterial(),
  ];
  try {
    for (const mat of materials) {
      assert.ok(mat.isMaterial);
      if (mat.onBeforeCompile && mat.name !== 'vertical-glass' && mat.name !== 'vertical-lamp-pool') {
        const shader = {
          uniforms: {},
          vertexShader: 'varying vec2 vMapUv;\nvoid main(){\n#include <project_vertex>\n}',
          fragmentShader: 'void main(){\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n}',
        };
        mat.onBeforeCompile(shader, null);
        assert.ok(shader.vertexShader.length > 0 && shader.fragmentShader.length > 0);
      }
    }
  } finally {
    const textures = new Set();
    for (const mat of materials) {
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
        if (mat[key]) textures.add(mat[key]);
      }
      mat.dispose();
    }
    for (const tex of textures) tex.dispose();
  }
});

test('fallback planter foliage stays inside its clearance bounds', () => {
  WORLD_GEOMETRY.crown.computeBoundingBox();
  const crownBox = WORLD_GEOMETRY.crown.boundingBox;
  assert.ok(crownBox.min.x >= -0.86 && crownBox.max.x <= 0.86);
  assert.ok(crownBox.min.y >= -0.86 && crownBox.max.y <= 0.86);
  assert.ok(crownBox.min.z >= -0.86 && crownBox.max.z <= 0.86);
});

test('rooms share the floor batch, respond to the sky and release their local lighting on eviction', () => {
  const scene = new THREE.Scene(), world = createWorld({ scene });
  try {
    const { interiors, promenade } = world;
    for (let i = 0; i < 3; i++) interiors.update(promenade, null, i / 10, .1);
    const active = interiors.floors();
    assert.ok(active.length >= 2 && active.length <= 3);
    const { plan, level } = active[0];
    const win = plan.templates[Math.min(level, 1)].windows.find(w => w.pane);
    assert.ok(world.openings.hasPane(plan.id, win.pane + ':' + level));
    const surfaces = [];
    interiors.root.traverse(m => {
      if (m.material?.name === 'interior-surface' && m.name !== 'Interior warmup') surfaces.push(m);
    });
    assert.equal(surfaces.length, active.length);
    const { geometry, material } = surfaces[0];
    const attr = geometry.attributes;
    assert.ok(geometry.index.count > attr.position.count);
    for (const name of ['finish', 'trimOffset', 'uv', 'color']) {
      assert.equal(attr[name].count, attr.position.count);
      assert.ok(attr[name].array.every(Number.isFinite), name);
    }
    const finishes = new Set();
    for (let i = 0; i < attr.finish.count; i++) finishes.add(attr.finish.getX(i));
    assert.ok(finishes.size >= 6);
    const light = material.map.image;
    assert.equal(light.width, 256);
    for (let c = 0; c < 4; c++) assert.ok(light.data.some((v, i) => i % 4 === c && v > 60), 'illumination channel ' + c);
    const shader = { ...THREE.ShaderLib.basic, uniforms: {} };
    material.onBeforeCompile(shader);
    const sky = shader.uniforms.uDaylight.value;
    const day = sky.clone();
    world.setAtmosphere('night');
    assert.ok(sky.length() < day.length());
    const coat = new THREE.MeshStandardMaterial();
    const actor = { ...THREE.ShaderLib.standard, uniforms: {} };
    world.spill.patch(coat);
    interiors.actors.patch(coat);
    coat.onBeforeCompile(actor);
    assert.equal(actor.uniforms.uStreetLight.value, world.spill.map);
    assert.equal(actor.uniforms.uActorField.value, null);
    const inside = { ...plan.origin, y: plan.floor0 };
    interiors.update(inside, { plan, level, id: plan.id, inside: true }, .6, .1);
    assert.equal(actor.uniforms.uActorField.value, material.map);
    assert.equal(actor.uniforms.uActorSky.value, sky);
    let disposed = 0;
    for (const resource of [material.map, material, geometry]) resource.addEventListener('dispose', () => disposed++);
    interiors.update(promenade, null, 3, .1, { build: false });
    assert.equal(actor.uniforms.uActorField.value, null);
    coat.dispose();
    assert.equal(disposed, 3);
    assert.equal(interiors.floors().length, 0);
    assert.equal(world.openings.hasPane(plan.id, win.pane + ':' + level), false);
  } finally { world.dispose(); }
});
