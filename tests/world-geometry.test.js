import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { VerticalMetropolis } from '../src/world/vertical-city.js';
import { createMasterPlan, terrainHeight, districtAt, isWater } from '../src/world/master-plan.js';
import { WORLD_LIMIT } from '../src/world/world-config.js';
import { AFTERLIGHT_LANDMARKS as LANDMARKS } from '../src/world/landmarks.js';
import { buildingVolumes, buildingEntrances, buildingDetails } from '../src/world/building-design.js';
import { INTERIOR } from '../src/world/interior-plan.js';
import { footprintVertices } from '../src/core/geometry.js';
import { createInfrastructureIndex, roadSlabDepth } from '../src/world/infrastructure-clearance.js';
import { SpatialGrid } from '../src/core/spatial-grid.js';
import { circleHitsBox, overlapsHeight, moveWithCollisions, supportHeight } from '../src/core/physics.js';
import { networkFor } from '../src/traffic/network.js';
import { signalColliders } from '../src/traffic/signals.js';

// The whole city, generated once.
const plan = createMasterPlan(), metro = new VerticalMetropolis(plan, LANDMARKS);
const blocks = metro.area(-WORLD_LIMIT, -WORLD_LIMIT, WORLD_LIMIT, WORLD_LIMIT);
const buildings = [...new Map(blocks.flatMap(b => b.buildings).map(p => [p.id, p])).values()];
const parts = [...new Map(blocks.flatMap(b => b.infrastructure).map(p => [p.id ?? `${p.kind}:${p.x}:${p.z}:${p.y}`, p])).values()];
const lamps = blocks.flatMap(b => b.props).filter(p => p.kind === 'lamp');

// Convex polygons in world XZ, and how deeply two overlap (0 when apart).
const toWorld = (p, x, z) => { const c = Math.cos(p.yaw ?? 0), s = Math.sin(p.yaw ?? 0); return { x: p.x + x * c + z * s, z: p.z - x * s + z * c }; };
const axes = poly => poly.map((a, i) => { const b = poly[(i + 1) % poly.length], l = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { x: -(b.z - a.z) / l, z: (b.x - a.x) / l }; });
const project = (poly, n) => { let min = Infinity, max = -Infinity; for (const p of poly) { const v = p.x * n.x + p.z * n.z; min = Math.min(min, v); max = Math.max(max, v); } return [min, max]; };
function overlap(a, b) {
  let depth = Infinity;
  for (const n of [...axes(a), ...axes(b)]) {
    const [a0, a1] = project(a, n), [b0, b1] = project(b, n), d = Math.min(a1, b1) - Math.max(a0, b0);
    if (d <= 0) return 0;
    depth = Math.min(depth, d);
  }
  return depth;
}
const solids = new Map(buildings.map(p => {
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw), base = p.y ?? 0;
  return [p.id, buildingVolumes(p).map((v, i) => {
    const shape = v.shape === 'circle' || v.shape === 'hexagon' ? v.shape : 'rectangle', center = { x: p.x + v.x * c + v.z * s, z: p.z - v.x * s + v.z * c, yaw: p.yaw };
    return { poly: footprintVertices(shape, v.w, v.d).map(q => toWorld(center, q.x, q.z)), minY: i === 0 ? p.ground ?? base : base + v.y - v.h / 2, maxY: base + v.y + v.h / 2 + (v.cap ? .5 : 0) };
  })];
}));
const grid = new SpatialGrid(buildings.map(p => ({ ...p.box, building: p })));
// An oriented box's horizontal shadow and height range.
function shadow(o) {
  const points = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) points.push(new THREE.Vector3(sx * o.obb.halfSize.x, sy * o.obb.halfSize.y, sz * o.obb.halfSize.z).applyMatrix3(o.obb.rotation).add(o.obb.center));
  const sorted = points.sort((a, b) => a.x - b.x || a.z - b.z), cross = (p, a, b) => (a.x - p.x) * (b.z - p.z) - (a.z - p.z) * (b.x - p.x), lower = [], upper = [];
  for (const p of sorted) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop(); lower.push(p); }
  for (const p of [...sorted].reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop(); upper.push(p); }
  return { poly: lower.slice(0, -1).concat(upper.slice(0, -1)), minY: Math.min(...points.map(p => p.y)), maxY: Math.max(...points.map(p => p.y)) };
}

test('public sites and occupied lots belong to their mapped districts on dry land', () => {
  for (const p of [...LANDMARKS, ...buildings]) {
    assert.equal(districtAt(p.x, p.z).id, p.district, p.id);
    assert.ok(!isWater(p.x, p.z), p.id);
  }
});

test('no building overlaps another, a road, a deck, a pier, an embankment or street furniture', () => {
  const index = createInfrastructureIndex(plan, parts), clashes = [];
  for (const p of buildings) for (const a of solids.get(p.id)) {
    const xs = a.poly.map(q => q.x), zs = a.poly.map(q => q.z);
    for (const other of grid.query(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs))) {
      if (other.building.id <= p.id) continue;
      if (solids.get(other.building.id).some(b => b.maxY > a.minY && a.maxY > b.minY && overlap(a.poly, b.poly) > .02)) clashes.push(`${p.id} × ${other.building.id}`);
    }
    for (const o of index.query(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs))) {
      const s = shadow(o);
      if (s.maxY > a.minY + .05 && s.minY < a.maxY - .05 && overlap(a.poly, s.poly) > .05) clashes.push(`${p.id} × ${o.kind}`);
    }
  }
  assert.ok(buildings.length > 4500 && parts.some(p => p.kind === 'embankment'));
  assert.deepEqual([...new Set(clashes)], []);
});

test('roadside lamps stand clear of every building and of the walk in front of every street door', () => {
  const posts = new Set(blocks.flatMap(b => b.colliders).filter(c => c.kind === 'lamp').map(c => `${c.x.toFixed(3)},${c.z.toFixed(3)}`));
  const lampGrid = new SpatialGrid(lamps.map(l => ({ minX: l.x - .2, maxX: l.x + .2, minZ: l.z - .2, maxZ: l.z + .2, lamp: l })));
  const inside = [], blocking = [];
  for (const lamp of lamps) {
    assert.ok(posts.has(`${lamp.x.toFixed(3)},${lamp.z.toFixed(3)}`), 'each lamp post is solid');
    for (const o of grid.query(lamp.x - .2, lamp.z - .2, lamp.x + .2, lamp.z + .2)) {
      if (solids.get(o.building.id).some(a => a.minY < lamp.y + 2 && a.maxY > lamp.y && overlap(a.poly, footprintVertices('rectangle', .4, .4).map(q => ({ x: lamp.x + q.x, z: lamp.z + q.z }))) > 0)) inside.push(o.building.id);
    }
  }
  for (const p of buildings.filter(p => p.street)) for (const e of buildingEntrances(p)) {
    // From the door, across the front yard and steps, to the kerb.
    const reach = (p.setback ?? 4) + p.d / 2 - (e.x * e.nx + e.z * e.nz);
    for (let t = 0; t <= reach; t += .25) for (const across of [-e.width / 2, 0, e.width / 2]) {
      const w = toWorld(p, e.x + e.nx * t - e.nz * across, e.z + e.nz * t + e.nx * across);
      const lamp = lampGrid.query(w.x - .5, w.z - .5, w.x + .5, w.z + .5).find(o => Math.hypot(o.lamp.x - w.x, o.lamp.z - w.z) < .45 && Math.abs(o.lamp.y - terrainHeight(w.x, w.z)) < 2);
      if (lamp) blocking.push(`${p.id}:${e.id}`);
    }
  }
  assert.ok(lamps.length > 7000, `${lamps.length} lamps`);
  assert.deepEqual(inside, []);
  assert.deepEqual([...new Set(blocking)], []);
});

test('shop awnings clear entrance canopies, including offset office portals', () => {
  const scenery = blocks.flatMap(b => b.colliders);
  const portals = new SpatialGrid(scenery.filter(c => c.kind === 'canopyModernFrame' || c.kind === 'canopyAwning'));
  const outline = c => footprintVertices('rectangle', c.w, c.d).map(q => toWorld(c, q.x, q.z));
  const awnings = scenery.filter(c => c.kind === 'awning');
  assert.ok(portals.size && awnings.length);
  for (const awning of awnings) {
    for (const portal of portals.query(awning.minX, awning.minZ, awning.maxX, awning.maxZ)) {
      if (portal.minY >= awning.maxY || portal.maxY <= awning.minY) continue;
      assert.equal(overlap(outline(awning), outline(portal)), 0, awning.id + ' overlaps ' + portal.id);
    }
  }
});

test('rooftop fixtures and balconies are solid and usable before streaming', () => {
  const seen = new Set();
  for (const block of blocks) {
    const byId = new Map(block.colliders.map(b => [b.id, b]));
    const near = new SpatialGrid(block.colliders, 16);
    for (const p of block.buildings) {
      const parts = buildingDetails(p);
      const volumes = buildingVolumes(p), top = volumes.filter(v => v.cap).sort((a, b) => b.y + b.h / 2 - a.y - a.h / 2)[0];
      const roof = top.y + top.h / 2 + .5;
      const occupied = volumes.filter(v => v.y + v.h / 2 > roof + .01)
        .map(v => footprintVertices('rectangle', v.w, v.d).map(q => toWorld(v, q.x, q.z)));
      let count = 0;
      for (const [i, part] of parts.entries()) {
        if (part.shape === 'balconySlab') {
          const slab = byId.get(`detail:${p.id}:${i}:0`);
          assert.ok(slab && slab.kind === part.shape);
          const standing = toWorld(slab, 0, -.05);
          const obstruction = near.near(standing.x, standing.z, .45).find(c => !c.supportOnly &&
            overlapsHeight(c, slab.maxY) && circleHitsBox(standing.x, standing.z, .43, c));
          assert.ok(!obstruction, slab.id + ' blocked by ' + obstruction?.id);
          continue;
        }
        if (!/^roof.*(Body|Frame)$/.test(part.shape)) continue;
        const center = toWorld(p, part.x, part.z), id = `detail:${p.id}:${i}:0`, base = byId.get(id);
        assert.equal(base?.kind, part.shape, id);
        assert.equal(base.yaw, p.yaw + part.yaw);
        assert.equal(part.detail, false);
        if (part.shape !== 'roofBillboardFrame') assert.ok(Math.abs(base.minY - p.y - roof) < 1e-6, id);
        assert.ok(Math.hypot(base.x - center.x, base.z - center.z) <= Math.max(part.w, part.d) * .5, id);
        const outline = footprintVertices('rectangle', part.w, part.d).map(q => toWorld(part, q.x, q.z));
        for (const other of occupied) assert.equal(overlap(outline, other), 0, id);
        occupied.push(outline);
        seen.add(part.shape); count++;
      }
      if (Math.min(top.w, top.d) >= 5.5) assert.ok(count, p.id);
    }
  }
  assert.equal(seen.size, 7);
});

test('street fixtures clear every doorway and the step up onto each foundation', () => {
  const index = new SpatialGrid(blocks.flatMap(b => b.colliders.filter(c => c.kind || c.step)), 16);
  for (const p of buildings) for (const e of buildingEntrances(p)) {
    const at = (t, u = 0) => toWorld(p, e.x + t * e.nx + u * e.nz, e.z + t * e.nz - u * e.nx);
    const start = at(2), near = index.near(start.x, start.z, 3), floor = p.y + INTERIOR.floorOffset;
    const player = { ...start, y: supportHeight(start.x, start.z, near, floor, terrainHeight(start.x, start.z)) };
    const edge = Math.max(0, e.width / 2 - .44);
    for (let i = 1; i <= 20; i++) {
      const t = 2 - i / 10, next = at(t);
      moveWithCollisions(player, next.x - player.x, next.z - player.z, .43, near);
      assert.ok(Math.hypot(player.x - next.x, player.z - next.z) < .001, p.id + ':' + e.id);
      player.y = supportHeight(player.x, player.z, near, player.y + .35, terrainHeight(player.x, player.z));
      for (const u of [-edge, edge]) {
        const q = at(t, u);
        const blocked = near.find(b => !b.supportOnly && overlapsHeight(b, floor) && circleHitsBox(q.x, q.z, .43, b));
        assert.ok(!blocked, p.id + ':' + e.id + ' blocked by ' + blocked?.id);
      }
    }
    assert.ok(Math.abs(player.y - floor) < .001, p.id);
  }
});

test('every solid street prop has a matching collision at its rendered elevation', () => {
  const ids = new Set();
  for (const block of blocks) {
    const colliders = new Map(block.colliders.map(b => [b.id, b]));
    for (const p of block.props) {
      assert.ok(!ids.has(p.id), `duplicate prop ${p.id}`);
      ids.add(p.id);
      const base = colliders.get(p.id);
      assert.equal(base?.kind, p.kind);
      assert.deepEqual([base.x, base.minY, base.z, base.yaw], [p.x, p.y, p.z, p.yaw]);
      if (p.kind === 'lamp') {
        const pole = colliders.get(p.id + ':pole'), head = colliders.get(p.id + ':head');
        assert.equal(base.maxY, pole.minY);
        assert.ok(pole.maxY >= head.minY && head.maxY <= p.y + 8.6);
        assert.ok(Math.abs(Math.hypot(head.x - p.x, head.z - p.z) - .46) < .001);
      } else if (p.kind === 'bollard') {
        assert.equal(base.walkable, false);
        assert.deepEqual([base.w, base.d, base.maxY], [p.w, p.w, p.y + p.h]);
      } else if (['bench', 'trough', 'bin'].includes(p.kind)) {
        assert.deepEqual([base.w, base.d, base.maxY], [p.w, p.d, p.y + p.h]);
        if (p.kind === 'bench') {
          const back = colliders.get(p.id + ':back');
          assert.equal(back.minY, base.maxY);
          assert.equal(back.maxY, p.y + .91);
          assert.ok(Math.abs(Math.hypot(p.x - back.x, p.z - back.z) - .26) < 1e-6);
        }
      } else {
        assert.equal(p.kind, 'cargo');
        assert.equal(p, base);
        const lot = block.buildings.find(b => p.id.startsWith(`cargo:${b.id}:`));
        assert.ok(['factory', 'warehouse'].includes(lot?.type), p.id);
      }
    }
  }
  assert.ok([...ids].some(id => id.startsWith('bollard:')));
  for (const kind of ['bench', 'trough', 'bin']) assert.ok([...ids].some(id => id.endsWith(':' + kind)));
});

test('pedestrian paths keep clear of lamp posts, railings and other solids', () => {
  const network = networkFor(plan), solidsNear = new SpatialGrid(blocks.flatMap(b => b.colliders).filter(c => !c.supportOnly));
  for (const node of network.nodes) {
    for (const box of signalColliders(node, plan)) solidsNear.add(box);
    if (node.kind !== 'junction' || !node.signalized || !node.ground) continue;
    assert.equal(node.poles.length, node.approaches.filter(a => a.arriving.length).length, node.id);
    for (const pole of node.poles) {
      const head = pole.heads[0];
      assert.ok(head.y - head.height * .51 > pole.ground + 2.5);
    }
  }
  const brushes = new Map();
  for (const e of network.walk.edges) {
    const points = e.path.points;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / .5));
      for (let k = 0; k <= n; k++) {
        const x = a.x + (b.x - a.x) * k / n, z = a.z + (b.z - a.z) * k / n, y = a.y + (b.y - a.y) * k / n;
        for (const c of solidsNear.near(x, z, .6)) {
          if ((c.minY ?? -Infinity) > y + 1.6 || (c.maxY ?? Infinity) < y + .2 || !circleHitsBox(x, z, .43, c)) continue;
          const kind = c.kind ?? 'solid';
          if (!brushes.has(kind)) brushes.set(kind, new Set());
          brushes.get(kind).add(e.id);
        }
      }
    }
  }
  for (const [kind, edges] of brushes) assert.fail(`${edges.size} footways run through a ${kind}`);
});

test('raised roads too low for piers stand on embankments, and too-low crossings end at them', () => {
  const supports = new SpatialGrid(parts.filter(p => p.kind === 'embankment' || p.kind === 'pier'));
  const carried = (x, z) => supports.near(x, z, 9).some(p => {
    if (p.kind === 'pier') return Math.hypot(p.x - x, p.z - z) < 9;
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw), dx = x - p.x, dz = z - p.z;
    return Math.abs(dx * c - dz * s) <= p.w / 2 + .1 && Math.abs(dx * s + dz * c) <= p.d / 2 + .1;
  });
  let floating = 0, unsupported = 0;
  for (const s of new Set([...plan.roadIndex.cells.values()].flat())) {
    const n = Math.max(2, Math.ceil(Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z) / 2));
    for (let k = 0; k <= n; k++) {
      const t = k / n, x = s.a.x + (s.b.x - s.a.x) * t, z = s.a.z + (s.b.z - s.a.z) * t, y = s.a.y + (s.b.y - s.a.y) * t, ground = terrainHeight(x, z);
      if (y - roadSlabDepth(s) - ground <= .3 || y - ground > 4.6) continue;
      floating++;
      if (!carried(x, z)) unsupported++;
    }
  }
  // What stays open is short bridge spans over streets with headroom.
  assert.ok(floating > 800 && unsupported < floating * .25, `${unsupported} of ${floating} low raised samples float`);
  // Side streets too low to pass beneath the Ring and South Bypass end at a wall.
  const sealed = [[-653, 730], [-563, 739], [-508, 744], [-125, 763], [-1537, 2329], [-1459, 2325]];
  for (const [x, z] of sealed) assert.ok(supports.near(x, z, .1).some(p => p.kind === 'embankment'), `crossing at ${x},${z} is sealed`);
});
