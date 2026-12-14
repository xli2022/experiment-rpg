import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readModel } from './helpers/model.js';
import { createCharacter, animateCharacter, characterShot } from '../src/engine/player/characters.js';
import { beginJump, stepJump, JUMP } from '../src/engine/player/jump.js';
import { createParachute, updateParachute } from '../src/engine/player/parachute.js';

const { asset: hero, document: model } = await readModel('vex.glb');

test('the hero keeps the full rig, facial atlas and cutout hair', () => {
  assert.ok(model.images.length >= 3);
  assert.equal(model.materials.find(m => m.name === 'Hair').alphaMode, 'MASK');
  const triangles = model.meshes.flatMap(m => m.primitives).reduce((sum, p) => sum + model.accessors[p.indices].count / 3, 0);
  assert.ok(triangles > 20000);
  const names = model.skins[0].joints.map(i => model.nodes[i].name);
  for (const name of ['Hips', 'Chest', 'Head', 'HandL', 'HandR', 'FootL', 'FootR', 'Finger11R', 'Finger53L']) {
    assert.ok(names.includes(name), `missing ${name}`);
  }
});

test('authored motion animates the body and cyclic clips loop without a pop', () => {
  const rotations = name => hero.animations.find(clip => clip.name === name).tracks.filter(t => t.name.endsWith('.quaternion'));
  for (const name of ['Walk', 'Jog', 'Run', 'JumpStart', 'JumpLand', 'Reload']) {
    const moving = rotations(name).filter(({ values }) => values.some((v, i) => Math.abs(v - values[i % 4]) > .015));
    assert.ok(moving.length > 12, name);
  }
  for (const name of ['Idle', 'Walk', 'Jog', 'Run', 'ArmedIdle']) {
    for (const { values } of rotations(name)) {
      const start = new THREE.Quaternion().fromArray(values);
      const end = new THREE.Quaternion().fromArray(values, values.length - 4);
      assert.ok(Math.abs(start.dot(end)) > .999, name);
    }
  }
});

test('animation transitions keep both body layers normalized and the gun attached', () => {
  const model = createCharacter(hero);
  const step = options => {
    animateCharacter(model, options.aiming, 1 / 60, options);
    for (const layer of [model.lower, model.upper]) {
      const sum = Object.values(layer).reduce((n, action) => n + action.getEffectiveWeight(), 0);
      assert.ok(Math.abs(sum - 1) < .00001, `body layer has weight ${sum}; blending must not expose the bind pose`);
    }
    for (const bone of model.bones.values()) assert.ok(bone.quaternion.toArray().every(Number.isFinite));
    const gun = model.muzzle.getWorldPosition(new THREE.Vector3());
    const hand = model.bones.get('HandR').getWorldPosition(new THREE.Vector3());
    assert.ok(gun.distanceTo(hand) < .5, 'weapon follows the animated hand through every transition');
  };
  for (let i = 0; i < 90; i++) step({ speed: 1.65 });
  assert.equal(model.animation, 'Walk');
  for (let i = 0; i < 90; i++) step({ speed: 6.6 });
  assert.equal(model.animation, 'Run');
  for (let i = 0; i < 30; i++) step({ speed: 1.4, aiming: true, pitch: -.3 });
  characterShot(model);
  for (let i = 0; i < 20; i++) step({ speed: 0, aiming: true });
  for (let i = 0; i < 100; i++) step({ speed: 0, reloading: 1.667 - i / 60 });
  assert.equal(model.animation, 'Reload');
  for (let i = 0; i < 180; i++) step({ speed: 0 });
  assert.equal(model.animation, 'Idle');
  for (const jumpPhase of ['start', 'air', 'land']) for (let i = 0; i < 20; i++) step({ speed: 0, jumpPhase, jumpTime: i / 60 });
});

test('new characters are posed before the first simulation frame', () => {
  const model = createCharacter(hero);
  for (const layer of [model.lower, model.upper]) {
    assert.equal(layer.Idle.getEffectiveWeight(), 1, 'an immediate render must see the authored idle');
    assert.equal(Object.values(layer).reduce((sum, action) => sum + action.getEffectiveWeight(), 0), 1);
  }
  const initial = [...model.bones.values()].map(bone => bone.quaternion.clone());
  animateCharacter(model, false, 0);
  for (const [i, bone] of [...model.bones.values()].entries()) assert.deepEqual(bone.quaternion.toArray(), initial[i].toArray());
});

test('player surfaces preserve authored color textures and add correctly encoded material detail', () => {
  const materials = scene => {
    const result = new Map();
    scene.traverse(o => { if (o.isMesh) result.set(o.material.name, o.material); });
    return result;
  };
  const skinColor = materials(hero.scene).get('Skin').map;
  const surfaces = materials(createCharacter(hero).body);
  for (const name of ['Skin', 'BootsAndGloves', 'Hardware', 'Jacket']) {
    const material = surfaces.get(name);
    assert.equal(material.map.colorSpace, THREE.SRGBColorSpace);
    assert.equal(material.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(material.roughnessMap.colorSpace, THREE.NoColorSpace);
    assert.equal(material.map.anisotropy, 4);
  }
  assert.equal(surfaces.get('Skin').map, skinColor, 'the original facial atlas is preserved');
});

test('long falls keep the airborne loop moving and preserve the final outgoing sample', () => {
  const model = createCharacter(hero), duration = model.clips.JumpLoop.duration;
  const firstTime = duration * 4.21, secondTime = duration * 4.68;
  for (let frame = 0; frame < 100; frame++) animateCharacter(model, false, 1 / 60, {
    jumpPhase: 'fall', jumpTime: firstTime, height: 25, verticalSpeed: -5,
  });
  const firstPose = [...model.bones.values()].map(bone => bone.quaternion.clone());
  assert.ok(Math.abs(model.lower.JumpLoop.time - duration * .21) < 1e-6, 'airborne playback wraps after its authored duration');
  animateCharacter(model, false, 1 / 60, { jumpPhase: 'fall', jumpTime: secondTime, height: 25, verticalSpeed: -5 });
  assert.ok([...model.bones.values()].some((bone, index) => bone.quaternion.angleTo(firstPose[index]) > .01), 'the fall never freezes on its last key');
  const outgoing = model.lower.JumpLoop.time;
  animateCharacter(model, false, 1 / 60, { jumpPhase: 'land', jumpTime: 0, height: 0, verticalSpeed: 0 });
  assert.equal(model.lower.JumpLoop.time, outgoing, 'landing fades from the last actual airborne pose');
});

test('parachute animation reaches the risers, stows the weapon and releases into landing', () => {
  const model = createCharacter(hero);
  characterShot(model);
  for (let i = 0; i < 120; i++) animateCharacter(model, true, 1 / 60, {
    speed: 10, jumpPhase: 'fall', verticalSpeed: -5, height: 20,
    parachute: { elapsed: i / 60, openness: Math.min(1, i / 30) },
  });
  assert.equal(model.animation, 'Parachute');
  assert.equal(model.gun.visible, false);
  assert.equal(model.upper.Fire.getEffectiveWeight(), 0);
  for (const [side, sign] of [['L', -1], ['R', 1]]) {
    const hand = model.bones.get(`Hand${side}`).getWorldPosition(new THREE.Vector3());
    assert.ok(hand.distanceTo(new THREE.Vector3(sign * .43, 1.9, -.12)) < .12, `${side} hand holds its steering riser`);
    const foot = model.bones.get(`Foot${side}`).getWorldPosition(new THREE.Vector3());
    assert.ok(foot.y < .3 && foot.y > -.1, `${side} leg hangs beneath the harness`);
  }
  for (const layer of [model.lower, model.upper]) assert.ok(Math.abs(Object.values(layer).reduce((sum, action) => sum + action.getEffectiveWeight(), 0) - 1) < .00001);
  const hand = model.bones.get('HandR').getWorldPosition(new THREE.Vector3());
  animateCharacter(model, false, 1 / 60, { jumpPhase: 'land', jumpTime: 0 });
  assert.ok(hand.distanceTo(model.bones.get('HandR').getWorldPosition(new THREE.Vector3())) < .3, 'Landing blends out of the suspended pose');
  for (let i = 0; i < 120; i++) animateCharacter(model, false, 1 / 60);
  assert.equal(model.animation, 'Idle');
  assert.equal(model.gun.visible, true);
  assert.ok(model.parachuteWeight < .001);
});

test('the deployed canopy and actual rig stay attached while turning and descending far from the origin', () => {
  const model = createCharacter(hero), canopy = createParachute();
  model.root.add(canopy.root);
  const player = { x: 470, y: 180, z: -690, yaw: .8, vx: 6, vz: -3, parachute: { openness: 1, elapsed: 1 } };
  try {
    for (let frame = 0; frame < 120; frame++) {
      player.x += .1; player.y -= 5 / 60; player.z -= .05; player.yaw += .008;
      model.root.position.set(player.x, player.y + .05, player.z); model.root.rotation.y = player.yaw;
      animateCharacter(model, false, 1 / 60, { parachute: player.parachute, jumpPhase: 'fall', height: 80, verticalSpeed: -5 });
      updateParachute(canopy, player, 1 / 60); model.root.updateMatrixWorld(true);
      const positions = canopy.suspension.geometry.getAttribute('position');
      for (const [i, side] of ['L', 'R'].entries()) {
        const riser = new THREE.Vector3().fromBufferAttribute(positions, canopy.anchors.length * 2 + i * 2 + 1);
        canopy.suspension.localToWorld(riser);
        const hand = model.bones.get(`Hand${side}`).getWorldPosition(new THREE.Vector3());
        if (frame > 45) assert.ok(hand.distanceTo(riser) < .12, `${side} hand and line share the moving character transform`);
      }
      assert.equal(model.gun.visible, false);
      assert.ok(new THREE.Box3().setFromObject(canopy.canopy).min.y > player.y + 3.4, 'the banked wing remains above the suspended character');
    }
    player.parachute = null; updateParachute(canopy, player, 0);
    const visible = []; canopy.root.traverseVisible(object => { if (object.geometry) visible.push(object); });
    assert.equal(visible.length, 0, 'landing or a traversal reset leaves no floating backpack, harness, lines, or canopy');
  } finally {
    canopy.root.traverse(object => { object.geometry?.dispose(); object.material?.dispose(); });
  }
});

test('jump clips keep their outgoing pose through takeoff, contact and recovery', () => {
  const model = createCharacter(hero);
  const player = { y: 0, velocityY: 0, jumpPhase: '', jumpTime: 0 };
  for (let i = 0; i < 60; i++) animateCharacter(model, false, 1 / 60);
  beginJump(player);
  const history = [], previousHead = new THREE.Vector3();
  model.bones.get('Head').getWorldPosition(previousHead);
  let largestStep = 0, largestFrame = '';
  for (let i = 0; i < 130; i++) {
    const oldPhase = player.jumpPhase;
    const oldTimes = { ...model.jumpTimes };
    stepJump(player, 1 / 60);
    model.root.position.y = player.y;
    animateCharacter(model, false, 1 / 60, { jumpPhase: player.jumpPhase, jumpTime: player.jumpTime, height: player.y, verticalSpeed: player.velocityY });
    const head = model.bones.get('Head').getWorldPosition(new THREE.Vector3());
    const distance = head.distanceTo(previousHead);
    if (distance > largestStep) { largestStep = distance; largestFrame = `${i}: ${player.jumpPhase} / ${player.jumpTime.toFixed(3)}s`; }
    previousHead.copy(head);
    if (oldPhase !== player.jumpPhase) {
      history.push([oldPhase, player.jumpPhase]);
      const outgoing = { start: 'JumpStart', air: 'JumpLoop', land: 'JumpLand' }[oldPhase];
      assert.equal(model.jumpTimes[outgoing], oldTimes[outgoing], `${outgoing} must not rewind while fading out`);
    }
  }
  assert.deepEqual(history, [['start', 'air'], ['air', 'land'], ['land', '']]);
  assert.ok(largestStep < .12, `jump has a visible head snap: ${largestStep.toFixed(3)}m at frame ${largestFrame}`);
  assert.equal(player.y, 0);
});

test('jump arc and landing timing remain consistent across frame rates', () => {
  for (const fps of [30, 60, 120]) {
    const player = { y: 0, velocityY: 0, jumpPhase: '' };
    assert.ok(beginJump(player));
    assert.equal(beginJump(player), false, 'jump cannot restart in midair');
    let elapsed = 0, peak = 0, landedAt;
    while (player.jumpPhase && elapsed < 3) {
      stepJump(player, 1 / fps); elapsed += 1 / fps; peak = Math.max(peak, player.y);
      if (player.jumpPhase === 'land' && landedAt === undefined) landedAt = elapsed;
      assert.ok(player.y >= 0);
    }
    assert.ok(Math.abs(peak - JUMP.velocity ** 2 / (2 * JUMP.gravity)) < .004);
    assert.ok(Math.abs(landedAt - (JUMP.takeoff + 2 * JUMP.velocity / JUMP.gravity)) <= 1 / fps + .001);
    assert.ok(Math.abs(elapsed - (JUMP.takeoff + 2 * JUMP.velocity / JUMP.gravity + JUMP.landing)) <= 1 / fps + .001);
    assert.equal(player.y, 0); assert.equal(player.velocityY, 0);
    assert.ok(beginJump(player), 'another jump is available after recovery');
  }
});

test('climbing animates alternating hands and boots on the actual rig, hides the gun and blends back to running', () => {
  const model = createCharacter(hero), positions = [];
  for (let i = 0; i < 120; i++) {
    animateCharacter(model, false, 1 / 60, { climb: { mode: 'climb', phase: i / 60, speed: 3.4, roofY: 30 } });
    const hands = ['HandL', 'HandR'].map(name => model.bones.get(name).getWorldPosition(new THREE.Vector3()));
    if (i > 60) positions.push(hands.map(p => p.y));
    for (const bone of model.bones.values()) assert.ok(bone.quaternion.toArray().every(Number.isFinite));
    if (i > 30) {
      assert.equal(model.gun.visible, false);
      for (const hand of hands) assert.ok(hand.z < -.2, 'Hands reach toward the wall');
    }
  }
  assert.ok(positions.some(([left, right]) => left > right + .1));
  assert.ok(positions.some(([left, right]) => right > left + .1));
  assert.equal(model.animation, 'Climb');
  animateCharacter(model, false, 1 / 60, { climb: { mode: 'climb', phase: 1, speed: 0, roofY: 30 } });
  assert.equal(model.animation, 'ClimbHang');
  for (let i = 0; i < 45; i++) animateCharacter(model, false, 1 / 60, { climb: { mode: 'mantle', phase: 1, speed: 0, roofY: 1.15, progress: i / 44 } });
  assert.equal(model.animation, 'Mantle');
  for (let i = 0; i < 120; i++) animateCharacter(model, false, 1 / 60, { speed: 10.8 });
  assert.equal(model.animation, 'Run'); assert.equal(model.gun.visible, true);
});
