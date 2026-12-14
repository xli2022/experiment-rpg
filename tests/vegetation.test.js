import test from 'node:test';
import assert from 'node:assert/strict';
import { readModel } from './helpers/model.js';
import * as THREE from 'three';
import { loadWorldModels } from '../src/world/world-models.js';
import { createVerticalCity } from '../src/world/vertical-city.js';
import { WorldStream, WORLD_GEOMETRY } from '../src/world/world-stream.js';
import { AFTERLIGHT_LANDMARKS as LANDMARKS } from '../src/world/landmarks.js';
import { buildingVolumes } from '../src/world/building-design.js';
import { SpatialGrid } from '../src/core/spatial-grid.js';
import { geometryVolume } from '../src/world/infrastructure-clearance.js';
import { treeParts, treeColliders, shrubParts } from '../src/world/vegetation.js';
import { MASTER_DISTRICTS, terrainHeight } from '../src/world/master-plan.js';
import { boxContainsPoint, circleHitsBox } from '../src/core/physics.js';

// Use the same filename, mesh-name and transform mapping as the live city.
// A renamed mesh must not silently fall back to a cylinder in these checks.
test.before(async () => {
  const fallback = { ...WORLD_GEOMETRY };
  await loadWorldModels({ loadAsync: async url => (await readModel(url.replace('/models/', ''))).asset });
  for (const [key, geometry] of Object.entries(WORLD_GEOMETRY)) {
    if (['box', 'plane', 'groundPatch', 'canopyCanvas', 'hexagon', 'circle', 'terraceGarden'].includes(key)) continue;
    assert.ok(fallback[key] && fallback[key] !== geometry, `Missing world geometry for ${key}`);
    assert.equal(geometry.attributes.color.count, geometry.attributes.position.count, key);
  }
});

function crownHits(vertices, index) {
  const bounds = new THREE.Box3().setFromPoints(vertices);
  return index.query(bounds.min.x, bounds.min.z, bounds.max.x, bounds.max.z).filter(obstacle => {
    const rotation = obstacle.obb.rotation.clone().transpose();
    const local = vertices.map(vertex => vertex.clone().sub(obstacle.obb.center).applyMatrix3(rotation));
    const box = new THREE.Box3(obstacle.obb.halfSize.clone().negate(), obstacle.obb.halfSize.clone());
    for (let i = 0; i < local.length; i += 3) {
      if (box.intersectsTriangle(new THREE.Triangle(local[i], local[i + 1], local[i + 2]))) return true;
    }
    return false;
  });
}

let audit;
function worldAudit() {
  if (audit) return audit;
  const scene = new THREE.Scene(), stream = new WorldStream(scene), city = createVerticalCity(scene, stream, LANDMARKS);
  const trees = [], shrubs = [], beds = [], buildings = [], planters = [];
  for (let x = -15; x < 15; x++) for (let z = -15; z < 15; z++) {
    const block = city.metropolis.block(x, z);
    trees.push(...block.trees); shrubs.push(...block.shrubs); beds.push(...block.features); buildings.push(...block.buildings);
    planters.push(...block.infrastructure.filter(p => p.kind === 'planter'));
  }
  const buildingIndex = new SpatialGrid(buildings.flatMap(p => buildingVolumes(p).map(piece => geometryVolume({ ...piece, id: p.id,
    x: p.x + piece.x * Math.cos(p.yaw) + piece.z * Math.sin(p.yaw),
    z: p.z - piece.x * Math.sin(p.yaw) + piece.z * Math.cos(p.yaw), y: p.y + piece.y, yaw: p.yaw }))));
  return audit = { city, stream, trees, shrubs, beds, buildings, planters, buildingIndex };
}

const primitiveVertices = new Map();
function verticesFor(part) {
  const geometry = WORLD_GEOMETRY[part.shape];
  if (!primitiveVertices.has(part.shape)) {
    const position = geometry.attributes.position, index = geometry.index;
    primitiveVertices.set(part.shape, Array.from({ length: index?.count ?? position.count }, (_, i) =>
      new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(i) : i)));
  }
  const matrix = new THREE.Matrix4().compose(new THREE.Vector3(part.x, part.y, part.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(part.pitch ?? 0, part.yaw ?? 0, part.roll ?? 0, 'YXZ')),
    new THREE.Vector3(part.w, part.h, part.d));
  return primitiveVertices.get(part.shape).map(vertex => vertex.clone().applyMatrix4(matrix));
}

test('the city has substantial additional planting with varied tree silhouettes and undergrowth', () => {
  const { trees, shrubs, beds, city } = worldAudit();
  const yards = trees.filter(t => t.source === 'yard'), pockets = trees.filter(t => t.source === 'pocket');
  assert.ok(yards.length > 5000 && pockets.length > yards.length * 1.5, 'new groves supplement the original rear-yard trees');
  assert.ok(shrubs.length > 20000 && beds.length > 4000, 'trees have substantial ground-level planting');
  assert.equal(new Set(trees.map(t => t.id)).size, trees.length, 'each tree has one deterministic owner');
  assert.equal(new Set(shrubs.map(t => t.id)).size, shrubs.length);
  assert.deepEqual(new Set(trees.map(t => t.type)), new Set(['broadleaf', 'cypress']));
  assert.ok(new Set(trees.filter(t => t.tint).map(t => t.tint)).size >= 4);
  assert.ok(new Set(beds.map(p => p.w / p.d)).size > 100, 'grass beds vary in proportion');
  for (const district of MASTER_DISTRICTS) {
    const blocks = city.metropolis.area(district.x - 150, district.z - 150, district.x + 150, district.z + 150);
    assert.ok(blocks.some(b => b.trees.some(t => t.source === 'pocket')), `${district.id} has new vegetation`);
  }
});

test('actual tree and shrub meshes clear buildings, roads, infrastructure and story approaches', () => {
  const { trees, shrubs, city, buildingIndex } = worldAudit();
  for (const plant of trees.concat(shrubs)) {
    const parts = plant.type ? treeParts(plant) : shrubParts(plant);
    for (const part of parts.filter(p => p.shape === 'crown' || p.shape === 'shrubBush' || p.shape.endsWith('Canopy'))) {
      const vertices = verticesFor(part);
      assert.equal(crownHits(vertices, buildingIndex).length, 0, `${plant.id} foliage penetrates a building`);
      assert.equal(crownHits(vertices, city.metropolis.infrastructureIndex).length, 0, `${plant.id} foliage intersects infrastructure`);
    }
    if (plant.source === 'pocket' || !plant.type) {
      assert.equal(city.masterPlan.onRoad(plant.x, plant.z, 2), false, `${plant.id} clears sidewalks and road shoulders`);
      assert.ok(LANDMARKS.every(p => Math.hypot(p.x - plant.x, p.z - plant.z) > 8), 'story interaction and arrival areas stay open');
      assert.equal(plant.y, terrainHeight(plant.x, plant.z));
    }
  }
});

test('grass beds follow the terrain plane without floating or entering roads', () => {
  const { beds, city } = worldAudit();
  let sloped = 0;
  for (const bed of beds) {
    if (Math.abs(bed.pitch) + Math.abs(bed.roll) > .025) sloped++;
    for (const vertex of verticesFor(bed)) {
      assert.ok(Math.abs(vertex.y - terrainHeight(vertex.x, vertex.z)) < .08, `${bed.id} rests on the hillside`);
      assert.equal(city.masterPlan.onRoad(vertex.x, vertex.z, 2), false, `${bed.id} stays outside paved road shoulders`);
    }
  }
  assert.ok(sloped > 100, 'the check includes real hillside planting');
});

test('rotated and scaled solid trunks enclose the actual bark, with separate low planter collisions', () => {
  const { trees } = worldAudit(), examples = new Map();
  for (const tree of trees) {
    const [stem] = treeParts(tree), key = tree.source + stem.shape;
    if (!examples.has(key)) examples.set(key, tree);
  }
  assert.equal(new Set([...examples.values()].map(p => treeParts(p)[0].shape)).size, 6);
  for (const tree of examples.values()) {
    const [stem, , ...bed] = treeParts(tree), boxes = treeColliders(tree);
    const trunks = boxes.filter(box => box.kind === 'tree');
    const vertices = verticesFor(stem);
    for (const v of vertices) {
      // Above the first fork, thin limbs are deliberately permeable.
      if (v.y > tree.y + 1.5 * stem.h && stem.shape !== 'treePalmTrunk') continue;
      assert.ok(trunks.some(b => b.minY - .001 <= v.y && v.y <= b.maxY + .001 && boxContainsPoint(v.x, v.z, b, -.001)),
        `${tree.id} exposed bark on ${stem.shape}`);
    }
    const base = boxes.find(b => b.kind === 'tree-bed');
    assert.equal(!!base, bed.length > 0);
    if (base) {
      assert.equal(base.w, Math.max(...bed.map(b => b.w)));
      assert.equal(base.maxY, Math.max(...bed.map(b => b.y + b.h / 2)));
      assert.ok(trunks.every(b => b.w < base.w), 'the bed does not extend up the trunk');
    }
  }
});

test('all tree species render their real canopy sizes and keep matching solid trunks after streaming', () => {
  const { trees, city, stream } = worldAudit(), examples = new Map();
  for (const tree of trees) examples.set(`${tree.source}:${tree.type}`, tree);
  assert.deepEqual(new Set(examples.keys()), new Set([
    'yard:broadleaf', 'yard:cypress', 'pocket:broadleaf', 'pocket:cypress', 'street:broadleaf',
  ]));
  for (const tree of examples.values()) {
    const cell = stream.cell(Math.floor(tree.x / 96), Math.floor(tree.z / 96));
    stream.build(cell, 0); stream.build(cell, 1);
    const calls = [...cell.recipes[0].values(), ...cell.recipes[1].values()].flatMap(batch => batch.entries.map(p => ({ ...p, shape: batch.shape })));
    for (const expected of treeParts(tree)) {
      assert.ok(calls.some(p => p.shape === expected.shape && ['x', 'y', 'z', 'w', 'h', 'd'].every(k => Math.abs(p[k] - expected[k]) < 1e-8)), 'renderer uses the same primitive dimensions audited for clearance');
    }
    const collider = city.spatial.near(tree.x, tree.z, 1).find(p => p.id === tree.id);
    assert.ok(collider && collider.walkable === false);
    assert.equal(circleHitsBox(tree.x, tree.z, .43, collider), true);
    const expected = JSON.stringify(cell.recipes.map(layer => [...layer.values()].map(batch => [batch.shape, batch.entries])));
    stream.release(cell, 0); stream.release(cell, 1); stream.chunks.delete(cell.key);
    const rebuilt = stream.cell(cell.cx, cell.cz); stream.build(rebuilt, 0); stream.build(rebuilt, 1);
    assert.equal(JSON.stringify(rebuilt.recipes.map(layer => [...layer.values()].map(batch => [batch.shape, batch.entries]))), expected);
    stream.release(rebuilt, 0); stream.release(rebuilt, 1);
  }
});

test('public planter foliage meets the soil and fits inside its container', () => {
  const { planters, stream } = worldAudit();
  WORLD_GEOMETRY.crown.computeBoundingBox();
  const primitive = WORLD_GEOMETRY.crown.boundingBox, size = primitive.getSize(new THREE.Vector3());
  assert.ok(planters.length > 0);
  for (const planter of planters) {
    const cell = stream.cell(Math.floor(planter.x / 96), Math.floor(planter.z / 96));
    stream.build(cell, 0);
    const crowns = [...cell.recipes[0].values()].filter(batch => batch.shape === 'crown').flatMap(batch => batch.entries);
    const foliage = crowns.find(p => p.x === planter.x && p.z === planter.z && Math.abs(p.y - planter.maxY - .35) < 1e-8);
    assert.ok(foliage, 'public planters stay green at shell detail');
    assert.ok(size.x * foliage.w < planter.w && size.z * foliage.d < planter.d, 'foliage stays inside its container frontage');
    const bottom = foliage.y + primitive.min.y * foliage.h;
    assert.ok(bottom <= planter.maxY + .02 && bottom >= planter.maxY - .1, 'foliage meets the soil');
    stream.release(cell, 0);
  }
  stream.dispose();
});
