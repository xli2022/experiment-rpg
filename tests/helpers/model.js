import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Parse the actual production file. Only the browser's image decoder is
// replaced, so material wiring, UVs, skinning and animations reach Three intact.
export async function readModel(file) {
  const bytes = readFileSync(new URL(`../../public/models/${file}`, import.meta.url));
  assert.equal(bytes.readUInt32LE(0), 0x46546c67, file);
  assert.equal(bytes.readUInt32LE(4), 2, file);
  assert.equal(bytes.readUInt32LE(8), bytes.length, file);
  const document = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  assert.ok(document.buffers.every(b => !b.uri), `${file}: external buffer`);
  assert.ok(!document.images || document.images.every(i => i.bufferView !== undefined), `${file}: external texture`);
  const loader = new GLTFLoader().register(() => ({
    name: 'NodeTextures',
    async loadTexture(index) {
      const texture = new Texture();
      texture.name = `${file}:${index}`;
      return texture;
    },
  }));
  const asset = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  return { asset, document };
}
