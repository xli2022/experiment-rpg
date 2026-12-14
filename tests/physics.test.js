import test from 'node:test';
import assert from 'node:assert/strict';
import { circleHitsBox, moveWithCollisions, moveCarWithCollisions, orientedBox, orientedPrism, carCollider, findExitPosition, stepVehicle, rayBoxDistance, rayObstructionDistance, angleDelta } from '../src/core/physics.js';
import { WORLD_LIMIT } from '../src/world/world-config.js';

const wall = { minX: 2, maxX: 6, minZ: -10, maxZ: 10, maxY: 12 };

test('collision catches a high-speed vehicle before it crosses a wall', () => {
  const p = { x: 0, z: 0 };
  assert.equal(moveWithCollisions(p, 25, 0, .5, [wall]), true);
  assert.ok(p.x <= 1.5); assert.ok(!circleHitsBox(p.x, p.z, .5, wall));
});

test('diagonal movement slides along walls instead of sticking', () => {
  const p = { x: 1.4, z: 0 };
  moveWithCollisions(p, 1.5, 3, .5, [wall]);
  assert.ok(p.x <= 1.5); assert.ok(Math.abs(p.z - 3) < 1e-7);
});

test('grazing an edge on descent releases the player on the original side', () => {
  const rail = orientedBox(0, 0, .08, 3, 0, 2, 1);
  const player = { x: -.11, y: 1.4, z: 0 };
  moveWithCollisions(player, .2, .05, .43, [rail]);
  assert.ok(player.x <= -.47 && !circleHitsBox(player.x, player.z, .43, rail));
  moveWithCollisions(player, -.05, 0, .43, [rail]);
  assert.ok(player.x < -.5);
});

test('the body slides along a wall at any angle instead of sticking where neither axis is free', () => {
  for (const yaw of [.3, .7, -1.1]) {
    // A long wall through the origin, and a walk pressing into it at 30 degrees.
    const slab = orientedBox(0, 0, 20, .3, yaw), along = { x: Math.cos(yaw), z: -Math.sin(yaw) }, normal = { x: Math.sin(yaw), z: Math.cos(yaw) };
    const p = { x: normal.x * .7, z: normal.z * .7 }, push = { x: along.x * .866 - normal.x * .5, z: along.z * .866 - normal.z * .5 };
    for (let frame = 0; frame < 60; frame++) {
      moveWithCollisions(p, push.x * .05, push.z * .05, .43, [slab]);
      assert.ok(!circleHitsBox(p.x, p.z, .43, slab), `yaw ${yaw}: never inside the wall`);
    }
    assert.ok(p.x * along.x + p.z * along.z > 60 * .05 * .866 * .95, `yaw ${yaw}: slid along the wall`);
  }
});

test('a body steered at the corner of a crate rounds it', () => {
  for (const yaw of [0, .4]) {
    const crate = orientedBox(2, 0, 1.2, 1.2, yaw), p = { x: 0, z: .85 };
    for (let frame = 0; frame < 90; frame++) moveWithCollisions(p, .05, 0, .43, [crate]);
    assert.ok(p.x > 3.2, `yaw ${yaw}: got past the crate (x ${p.x.toFixed(2)})`);
    assert.ok(!circleHitsBox(p.x, p.z, .43, crate));
  }
});

test('a body squeezed between two pieces stops rather than passing through either', () => {
  const left = orientedBox(-.7, 2, 1, 1, .3), right = orientedBox(.7, 2, 1, 1, -.3), p = { x: 0, z: 0 };
  for (let frame = 0; frame < 120; frame++) {
    moveWithCollisions(p, 0, .05, .43, [left, right]);
    assert.ok(![left, right].some(b => circleHitsBox(p.x, p.z, .43, b)));
  }
  assert.ok(p.z < 2, 'the gap is too narrow to pass');
});

test('movement respects the city boundary', () => {
  const p = { x: WORLD_LIMIT - 1, z: 0 };
  moveWithCollisions(p, 20, -20, 1, [], WORLD_LIMIT);
  assert.equal(p.x, WORLD_LIMIT - 1); assert.ok(Math.abs(p.z + 20) < 1e-7);
});

test('driving stops the actual bumper at thin posts, with clearance for the doors', () => {
  for (const body of ['compact', 'sedan', 'van']) for (const yaw of [0, .68, Math.PI / 2]) {
    const car = { x: 0, y: 0, z: 0, yaw, body };
    const { w, d } = carCollider(car), x = -Math.sin(yaw), z = -Math.cos(yaw);
    const post = orientedBox(7 * x, 7 * z, .17, .17, yaw, .88);
    assert.equal(moveCarWithCollisions(car, x * 10, z * 10, [post]), true);
    assert.ok(Math.abs(Math.hypot(car.x, car.z) - (7 - d / 2 - .085)) < .001);
    assert.equal(moveCarWithCollisions(car, -x, -z, [post]), false, 'can reverse away');
    const gap = w / 2 + .12;
    const beside = orientedBox(car.x + x - z * gap, car.z + z + x * gap, .17, .17, yaw, .88);
    assert.equal(moveCarWithCollisions(car, x * 4, z * 4, [beside]), false, 'passes beside the post');
  }
});

test('a glancing impact slides alongside the kerb and a round planter stops a car under a bridge', () => {
  const car = { x: 0, y: 0, z: 0, yaw: 0 };
  const kerb = orientedBox(2, 0, .2, 20, 0, .75);
  assert.equal(moveCarWithCollisions(car, 2, -4, [kerb]), true);
  assert.ok(Math.abs(car.x - .73) < .001 && Math.abs(car.z + 4) < .001);
  const bed = orientedPrism(car.x, -10, 1.12, 1.12, 0, .455, -.08, 'circle');
  const bridge = orientedBox(0, -7, 20, 20, 0, 6, 5);
  assert.equal(moveCarWithCollisions(car, 0, -9, [bridge, bed]), true);
  assert.ok(car.z > -7.1 && car.z < -7.05);
});

test('vehicle exit tries the other door when one side is obstructed', () => {
  const car = { x: 0, z: 0, yaw: 0 };
  const p = findExitPosition(car, [{ minX: -5, maxX: -1, minZ: -5, maxZ: 5 }]);
  assert.ok(p.x > 0); assert.equal(p.z, 0);
});

test('vehicle refuses an exit when all sides are blocked', () => {
  assert.equal(findExitPosition({ x: 0, z: 0, yaw: 0 }, [{ minX: -10, maxX: 10, minZ: -10, maxZ: 10 }]), null);
});

test('exiting at every car angle leaves enough clearance to walk away', () => {
  for (let degrees = 0; degrees < 360; degrees++) {
    const car = { x: 17, z: -23, yaw: degrees * Math.PI / 180 };
    const box = carCollider(car), exit = findExitPosition(car, []);
    assert.ok(exit, `No exit at ${degrees} degrees`);
    assert.equal(circleHitsBox(exit.x, exit.z, .48, box), false, `Exit overlaps car at ${degrees} degrees`);
    const player = { ...exit }, distance = Math.hypot(exit.x - car.x, exit.z - car.z);
    const dx = (exit.x - car.x) / distance * .05, dz = (exit.z - car.z) / distance * .05;
    assert.equal(moveWithCollisions(player, dx, dz, .43, [box]), false);
    assert.ok(Math.hypot(player.x - exit.x, player.z - exit.z) > .049, `Stuck at ${degrees} degrees`);
  }
});

test('rotated vehicle exit avoids its own collider and neighboring cars', () => {
  const car = { x: 0, z: 0, yaw: Math.PI / 4 };
  const neighbor = carCollider({ x: 4, z: 4, yaw: 0 });
  const exit = findExitPosition(car, [neighbor]);
  assert.ok(exit);
  for (const box of [carCollider(car), neighbor]) assert.equal(circleHitsBox(exit.x, exit.z, .48, box), false);
  assert.ok(exit.x < 0 && exit.z > 0, 'The rotated left door is clear; its former square bounds must not block it');
});

test('vehicle exits keep the whole player within the city boundary', () => {
  for (const x of [-WORLD_LIMIT + 1.6, WORLD_LIMIT - 1.6]) {
    for (const z of [-WORLD_LIMIT + 1.6, WORLD_LIMIT - 1.6]) {
      for (let degrees = 0; degrees < 360; degrees += 15) {
        const car = { x, z, yaw: degrees * Math.PI / 180 }, exit = findExitPosition(car, [], .48, WORLD_LIMIT);
        if (!exit) continue;
        assert.ok(Math.abs(exit.x) < WORLD_LIMIT - .48 && Math.abs(exit.z) < WORLD_LIMIT - .48);
        assert.equal(circleHitsBox(exit.x, exit.z, .48, carCollider(car)), false);
      }
    }
  }
});

test('forward/reverse, steering and handbrake behave in both frame rates', () => {
  const simulate = step => {
    const car = { x: 0, z: 0, yaw: 0, speed: 0 };
    for (let t = 0; t < 3 - 1e-6; t += step) { const d = stepVehicle(car, 1, 0, false, step); car.z += d.z; }
    return car;
  };
  const a = simulate(1 / 30), b = simulate(1 / 120);
  assert.ok(a.speed > 35 && a.speed <= 42); assert.ok(a.z < -30);
  assert.ok(Math.abs(a.z - b.z) < 1.2);
  const before = a.speed; stepVehicle(a, 0, 1, true, .1); assert.ok(a.speed < before * .7); assert.ok(a.yaw < 0);
  const reverse = { speed: 0, yaw: 0 }; for (let i = 0; i < 120; i++) stepVehicle(reverse, -1, 0, false, 1 / 60);
  assert.ok(reverse.speed < 0 && reverse.speed >= -13);
});

test('gun rays cannot damage a target behind a wall', () => {
  assert.equal(rayBoxDistance({ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, wall), 2);
  assert.equal(rayBoxDistance({ x: 0, y: 15, z: 0 }, { x: 1, y: 0, z: 0 }, wall), Infinity);
  assert.equal(rayBoxDistance({ x: 0, y: 2, z: 0 }, { x: -1, y: 0, z: 0 }, wall), Infinity);
  assert.equal(rayBoxDistance({ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, wall, 1), Infinity);
});

test('a clear camera aim cannot shoot through a car between the muzzle and its target', () => {
  const car = { x: 0, z: 0, yaw: .2 }, target = { x: 0, y: 3, z: -20 };
  const trace = origin => {
    const dx = target.x - origin.x, dy = target.y - origin.y, dz = target.z - origin.z, distance = Math.hypot(dx, dy, dz);
    return rayObstructionDistance(origin, { x: dx / distance, y: dy / distance, z: dz / distance }, distance, [], [car]);
  };
  assert.equal(trace({ x: .8, y: 3, z: 12 }), Infinity, 'Shoulder camera sees over the car');
  assert.ok(trace({ x: 0, y: 1.4, z: 4 }) < 3, 'The lower muzzle still hits its body');
  const origin = { x: 0, y: 1.4, z: 6 }, direction = { x: 0, y: 0, z: -1 };
  assert.ok(rayObstructionDistance(origin, direction, 20, { along: () => [] }, [car]) < 5, 'Touch assist and enemy sight honor car cover');
  assert.equal(rayObstructionDistance(origin, direction, 20, [], [car], car), Infinity, 'Enemy fire can target the occupied vehicle');
});

test('camera takes the short turn across the angle wrap', () => {
  assert.ok(Math.abs(angleDelta(Math.PI - .1, -Math.PI + .1) - .2) < 1e-6);
});
