import test from 'node:test';
import assert from 'node:assert/strict';
import { createCityShade } from '../src/world/city-shade.js';

function setup() {
  const shade = createCityShade();
  const cell = { groups: [{}], shadeBodies: [
    { x: 0, z: 0, yaw: 0, shape: 'rectangle', w: 10, d: 10, h: 10 },
    { x: 0, z: 0, yaw: Math.PI / 4, shape: 'rectangle', w: 4, d: 4, bottom: 10, h: 20 },
    { x: -60, z: 0, yaw: 0, shape: 'circle', w: 14, d: 14, h: 11, freight: true },
    { x: 0, z: 27, yaw: Math.PI / 2, w: 9, d: 70 },
  ] };
  const focus = { x: 0, z: 0 }, stream = { stats: { builds: 1, evictions: 0 }, chunks: new Map([[0, cell]]) };
  function sample(x, z) {
    const { width, data } = shade.map.image;
    const i = Math.floor(x - shade.origin.x) + width / 2, j = Math.floor(z - shade.origin.y) + width / 2;
    const offset = 4 * (j * width + i);
    return Array.from(data.subarray(offset, offset + 4));
  }
  shade.setSun(-1, 1, 0, .9);
  shade.update(focus, stream);
  return { shade, focus, stream, sample };
}

test('projected tiers, footprints, and street and yard coverage stay aligned after recentering', () => {
  const { shade, focus, stream, sample } = setup();
  const version = shade.map.version;
  shade.update(focus, stream);
  assert.equal(shade.map.version, version);
  for (const x of [0, 47, -32]) {
    shade.update({ x, z: -45 }, stream);
    assert.deepEqual(sample(0, 0), [255, 255, 255, 0]);
    assert.deepEqual(sample(-60, 0), [255, 255, 255, 255]);
    assert.deepEqual(sample(22, 0), [255, 0, 0, 0]);
    assert.deepEqual(sample(22, 4), [0, 0, 0, 0]);
    assert.deepEqual(sample(33, 0), [0, 0, 0, 0]);
    assert.deepEqual(sample(22, 27), [0, 0, 255, 0]);
    assert.ok(!shade.isGrass(22, 27) && shade.isGrass(22, 0));
  }
  shade.dispose();
});

test('night removes sunlight and evicting a shell clears its contribution', () => {
  const { shade, focus, stream, sample } = setup();
  shade.setSun(0, 1, 0, 0);
  shade.update(focus, stream);
  assert.deepEqual(sample(0, 0), [0, 255, 255, 0]);
  stream.chunks.clear();
  stream.stats.evictions++;
  shade.update(focus, stream);
  assert.deepEqual(sample(0, 0), [0, 0, 0, 0]);
  let disposed = false;
  shade.map.addEventListener('dispose', () => { disposed = true; });
  shade.dispose();
  assert.ok(disposed);
});
