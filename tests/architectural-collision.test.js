import test from 'node:test';
import assert from 'node:assert/strict';
import { readModel } from './helpers/model.js';
import { Vector3 } from 'three';
import { architecturalColliders } from '../src/world/architecture-collision.js';
import { buildingDesign, buildingDetails, buildingVolumes } from '../src/world/building-design.js';
import { beginJump, stepJump } from '../src/engine/player/jump.js';
import { boxContainsPoint, circleHitsBox, moveWithCollisions, overlapsHeight, supportHeight } from '../src/core/physics.js';

const models = {
  roofHvacBody: 'roof-hvac', roofCoolingBody: 'roof-cooling', roofSpireBody: 'roof-spire',
  roofHelipadFrame: 'roof-helipad', roofBillboardFrame: 'roof-billboard',
  roofPergolaFrame: 'roof-pergola', roofPenthouseFrame: 'roof-penthouse',
  balconySlab: 'balcony-bay', bladeSignBracket: 'blade-sign', canopyAwning: 'canopy-awning',
};
const building = { id: 'test', x: -15, y: 37, z: 46, yaw: .64, w: 36, d: 32, h: 88, footprint: 'rectangle' };
const local = (p, x, y, z) => ({
  x: p.x + Math.cos(p.yaw) * x + Math.sin(p.yaw) * z, y: p.y + y,
  z: p.z - Math.sin(p.yaw) * x + Math.cos(p.yaw) * z, yaw: p.yaw,
});

function fixture(type, roofKind, shape) {
  const p = { ...building, type }, design = { ...buildingDesign(p), variant: 1, archetype: 0, podiumStyle: 2, roofKind };
  const volumes = buildingVolumes(p, design), parts = buildingDetails(p, design, volumes);
  const part = parts.find(v => v.shape === shape);
  assert.ok(part, shape);
  const origin = local(p, part.x, part.y, part.z);
  origin.yaw += part.yaw;
  return { at: (x, y, z) => local(origin, x * part.w, y * part.h, z * part.d),
    boxes: architecturalColliders(p, [part]), part, floor: p.y + p.h + .5 };
}

test('rotated collision assemblies enclose the shipped mesh layers, including glass and lights', async t => {
  for (const [shape, name] of Object.entries(models)) await t.test(name, async () => {
    const type = shape === 'roofCoolingBody' ? 'factory' : ['roofPergolaFrame', 'balconySlab'].includes(shape) ? 'apartment' : 'office';
    const pick = { roofCoolingBody: 0, roofHelipadFrame: 1, roofPergolaFrame: 1, roofSpireBody: 0, roofPenthouseFrame: 3 }[shape] ?? 2;
    const { boxes, at, floor } = fixture(type, pick, shape);
    if (name.startsWith('roof-')) assert.ok(Math.abs(Math.min(...boxes.map(b => b.minY)) - floor) < 1e-6);
    const { scene } = (await readModel(`arch/${name}.glb`)).asset;
    scene.updateMatrixWorld();
    let vertices = 0, missed = 0, first;
    scene.traverse(node => {
      if (!node.isMesh) return;
      const position = node.geometry.attributes.position, point = new Vector3();
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
        const v = at(point.x, point.y, point.z);
        vertices++;
        if (!boxes.some(b => b.minY <= v.y + .035 && b.maxY >= v.y - .035 && boxContainsPoint(v.x, v.z, b, -.035))) {
          missed++;
          first ??= node.name + ' ' + point.toArray().map(q => q.toFixed(3)).join(',');
        }
      }
    });
    assert.ok(vertices > 0);
    assert.equal(missed, 0, name + ' first uncovered vertex ' + first);
  });
});

test('a pergola leaves a walk-through path, stops a jump overhead and supports a landing', () => {
  const { boxes, at, floor, part } = fixture('apartment', 1, 'roofPergolaFrame');
  const start = at(-.7, -.49, 0), end = at(.7, -.49, 0);
  const walker = { ...start };
  assert.equal(moveWithCollisions(walker, end.x - start.x, end.z - start.z, .43, boxes), false);
  const center = at(0, -.49, 0);
  assert.equal(moveWithCollisions(walker, center.x - walker.x, center.z - walker.z, .43, boxes), false);
  const side = at(0, -.49, .65);
  assert.equal(moveWithCollisions(walker, side.x - walker.x, side.z - walker.z, .43, boxes), true);
  const top = supportHeight(center.x, center.z, boxes);
  assert.ok(Math.abs(top - at(0, .475, 0).y) < 1e-7);
  for (const fps of [20, 30, 60, 120]) {
    const player = { ...center, groundY: floor };
    assert.ok(beginJump(player));
    let peak = floor;
    for (let i = 0; i < fps * 2; i++) {
      stepJump(player, 1 / fps, floor, boxes);
      peak = Math.max(peak, player.y);
      assert.ok(!boxes.some(b => overlapsHeight(b, player.y) && circleHitsBox(player.x, player.z, .43, b)));
    }
    assert.ok(Math.abs(peak + 1.8 - (floor + part.h * .855)) < 1e-6);
    assert.equal(player.y, floor);
    Object.assign(player, { y: top + 4, velocityY: -3, jumpPhase: 'fall' });
    for (let i = 0; i < fps; i++) stepJump(player, 1 / fps, supportHeight(player.x, player.z, boxes, player.y + .35, floor), boxes);
    assert.equal(player.y, top);
  }
});

test('balcony decks and helipads support feet at their actual heights, with open air beside them', () => {
  const balcony = fixture('apartment', 1, 'balconySlab');
  const deck = balcony.at(0, -.32, 0), rail = balcony.at(0, -.32, .6);
  assert.ok(Math.abs(supportHeight(deck.x, deck.z, balcony.boxes) - deck.y) < 1e-6);
  assert.equal(moveWithCollisions(deck, rail.x - deck.x, rail.z - deck.z, .43, balcony.boxes), true);
  const pad = fixture('office', 1, 'roofHelipadFrame'), corner = pad.at(.44, 0, .44), center = pad.at(0, .3425, 0);
  assert.equal(supportHeight(corner.x, corner.z, pad.boxes, Infinity, pad.floor), pad.floor);
  assert.ok(Math.abs(supportHeight(center.x, center.z, pad.boxes) - center.y) < 1e-6);
});
