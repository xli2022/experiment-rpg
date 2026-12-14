import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WorldStream, ResolutionGovernor, WORLD_GEOMETRY } from '../src/world/world-stream.js';

test('distant facade columns keep their silhouettes and restore their profiles without rebuilding instances', () => {
  const stream = new WorldStream(new THREE.Scene()), mat = new THREE.MeshBasicMaterial();
  const camera = new THREE.PerspectiveCamera(62, 1.6, .12, 760);
  stream.add(mat, 2, 70, -12, .6, 140, .6, 0, 0xffffff, false, 'facadeFin');
  stream.add(mat, 3, 55, -12, .4, 110, .4, 0, 0xffffff, true, 'facadePilaster');
  const cell = stream.cell(0, -1);
  stream.build(cell, 0); stream.build(cell, 1);
  const [fin, column] = cell.groups.map(group => group.children[0]);
  const visit = (z, detailed) => {
    camera.position.set(2, 5, z);
    stream.update(camera, camera.position, 0, true);
    assert.equal(fin.geometry, detailed ? WORLD_GEOMETRY.facadeFin : WORLD_GEOMETRY.box);
    assert.equal(column.geometry, detailed ? WORLD_GEOMETRY.facadePilaster : WORLD_GEOMETRY.box);
  };
  try {
    visit(0, true); visit(39, true); visit(90, false); visit(39, false); visit(0, true);
  } finally { stream.dispose(); mat.dispose(); }
});

test('streaming releases far instance buffers, preserves shared geometry, and rebuilds on return', () => {
  const scene = new THREE.Scene(), mat = new THREE.MeshBasicMaterial(), camera = new THREE.PerspectiveCamera(65, 1.6, .1, 700);
  const stream = new WorldStream(scene);
  stream.add(mat, 2, 5, -20, 8, 10, 8);
  const player = { x: 0, z: 0 };
  camera.position.set(0, 4, 6); camera.lookAt(0, 2, -20);
  for (let i = 0; i < 8; i++) stream.update(camera, player, i * .2, true);
  const cell = stream.cell(0, -1), mesh = cell.groups[0].children[0];
  assert.ok(mesh.isInstancedMesh); assert.ok(mesh.boundingSphere);
  let released = false, geometryDisposed = false;
  mesh.addEventListener('dispose', () => { released = true; }); mesh.geometry.addEventListener('dispose', () => { geometryDisposed = true; });
  player.x = 4200; player.z = 3500; camera.position.set(4200, 4, 3506); camera.lookAt(4200, 2, 3480);
  stream.update(camera, player, 20, true);
  assert.ok(released); assert.equal(geometryDisposed, false); assert.equal(cell.groups[0], null);
  player.x = player.z = 0; camera.position.set(0, 4, 6); camera.lookAt(0, 2, -20);
  for (let i = 0; i < 8; i++) stream.update(camera, player, 30 + i * .2, true);
  assert.equal(cell.groups[0].children[0].count, 1); assert.notEqual(cell.groups[0].children[0], mesh);
  stream.dispose(); mat.dispose();
});

test('adaptive resolution ignores background stalls and needs sustained frame pressure', () => {
  const governor = new ResolutionGovernor();
  for (let i = 0; i < 20; i++) governor.sample(1);
  assert.equal(governor.scale, 1);
  for (let i = 0; i < 60; i++) governor.sample(1 / 30);
  assert.equal(governor.scale, 1);
  for (let i = 0; i < 90; i++) governor.sample(1 / 30);
  assert.ok(governor.scale < 1);
  for (let i = 0; i < 1000; i++) governor.sample(1 / 30, .65);
  assert.equal(governor.scale, .65);
});

test('a new resolution applies before the frame is drawn, never after: resizing clears the canvas', () => {
  // Resizing after drawing would show the cleared canvas for a frame: a black flicker.
  const source = readFileSync(new URL('../src/engine/game.js', import.meta.url), 'utf8'), frame = source.slice(source.indexOf('function frame('));
  const resize = frame.indexOf('applyResolution()'), draw = frame.indexOf('composer.render()');
  assert.ok(resize > 0 && draw > 0 && resize < draw);
});

test('a long road stays visible near its far end even when its owning cell is behind the camera', () => {
  const scene = new THREE.Scene(), mat = new THREE.MeshBasicMaterial(), stream = new WorldStream(scene);
  const camera = new THREE.PerspectiveCamera(65, 1.6, .1, 600), player = { x: 0, z: -500 };
  stream.setQuality('low'); stream.add(mat, 0, 0, 0, 15, .01, 1100);
  camera.position.set(0, 4, -496); camera.lookAt(0, 0, -550);
  for (let i = 0; i < 8; i++) stream.update(camera, player, i * .2, true);
  const cell = stream.cell(0, 0);
  assert.ok(cell.groups[0]?.visible, 'the road crosses both the distance limit and the camera frustum');
  stream.dispose(); mat.dispose();
});
