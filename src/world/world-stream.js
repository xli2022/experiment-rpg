import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CHUNK_SIZE, WORLD_LIMIT } from './world-config.js';
import { RENDER_PROFILES, SHADOW_PROFILES } from '../core/quality.js';
import { buildingBoxGeometry, buildingPrismGeometry, shopAwningGeometry } from './building-geometry.js';
import { architectureProfiles } from './architecture-collision.js';

function createCrownGeometry() {
  const geo = new THREE.IcosahedronGeometry(0.84, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len, ny = y / len, nz = z / len;
    const lobe = 0.91 + 0.085 * Math.sin(nx * 5.2 + ny * 3.7) * Math.cos(nz * 4.9 - ny * 2.1);
    const r = Math.min(0.848, 0.84 * lobe);
    // Keep bottom vertices touching -0.85 so planter soil-contact remains exact.
    const sy = ny < -0.75 ? -0.85 : ny * r;
    pos.setXYZ(i, Math.max(-0.845, Math.min(0.845, nx * r)), sy, Math.max(-0.845, Math.min(0.845, nz * r)));
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

function ensureVertexColors(geometry) {
  if (!geometry?.attributes?.position) return geometry;
  const count = geometry.attributes.position.count;
  const existing = geometry.attributes.color;
  if (!existing) {
    const rgb = new Float32Array(count * 3);
    rgb.fill(1);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  } else if (existing.itemSize !== 3) {
    const rgb = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      rgb[i * 3] = existing.getX(i);
      rgb[i * 3 + 1] = existing.getY(i);
      rgb[i * 3 + 2] = existing.getZ(i);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  }
  return geometry;
}

function canopyEnvelope(radius, minY, maxY) {
  return new THREE.CylinderGeometry(radius, radius, maxY - minY, 12, 1).translate(0, (minY + maxY) * 0.5, 0);
}

function trunkEnvelope(radius, height) {
  return new THREE.CylinderGeometry(radius * 0.35, radius, height, 8, 1).translate(0, height * 0.5 - 0.1, 0);
}

// Clumps above the canopy and vines arching back over its lip. Use the
// botanical atlas already bound for the street trees, with darker stems.
function gardenGeometry() {
  const vertices = [], uv = [], colors = [], indices = [];
  for (let i = 0; i < 46; i++) {
    const angle = i * 2.4, trail = i % 6 === 1, fern = !trail && i % 3 !== 2;
    const x = (i % 11 - 5) * .081, height = .48 + .23 * Math.sin(angle * 3.79);
    const reach = .058 * Math.sin(angle), width = trail ? .04 : fern ? .039 : .067;
    const first = vertices.length / 3;
    for (let j = 0; j <= 2; j++) {
      const t = j * .5;
      for (const side of [-1, 1]) {
        const dx = side * width * (trail ? 1 : Math.cos(angle));
        const y = trail ? .066 + .42*t - (.50 + .267*height)*t*t : height * t * (1.45 - .45 * t);
        const z = trail ? .19 + .325 * t * (2 - t) : -.02 + .26 * t * Math.cos(angle) + side * .12 * Math.sin(angle);
        vertices.push(x + dx + reach * t * t, y, z);
        // Both atlas sprigs point towards decreasing V from the stem.
        uv.push(side < 0 ? .008 : .492, (fern ? .976 : .482) - t * .465);
        const value = .17 + .74 * t;
        colors.push(value * (fern ? .66 : .97), value, value * (fern ? .95 : .47));
      }
    }
    for (const v of [first, first + 2]) indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices); g.computeVertexNormals();
  return g;
}

// Keep doors, balcony interiors and the passage under a pergola open even
// if its GLB is unavailable. Each fallback is one instanced geometry.
function architecturalFallback(profile) {
  const parts = [];
  profile((x, z, w, d, bottom, top, sides) => {
    const geometry = sides
      ? new THREE.CylinderGeometry(.5, .5, top - bottom, sides).scale(w, 1, d)
      : new THREE.BoxGeometry(w, top - bottom, d);
    parts.push(geometry.translate(x, (top + bottom) / 2, z));
  });
  const merged = mergeGeometries(parts);
  for (const geometry of parts) geometry.dispose();
  return merged;
}

export const WORLD_GEOMETRY = {
  terraceGarden: gardenGeometry(),
  canopyCanvas: shopAwningGeometry(),
  box: buildingBoxGeometry(),
  circle: buildingPrismGeometry('circle'),
  hexagon: buildingPrismGeometry('hexagon'),
  plane: new THREE.PlaneGeometry(1, 1),
  groundPatch: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  crown: createCrownGeometry(),
  treeOakATrunk: trunkEnvelope(0.32, 6.2),
  treeOakACanopy: canopyEnvelope(2.14, 2.2, 7.8),
  treeOakBTrunk: trunkEnvelope(0.30, 6.6),
  treeOakBCanopy: canopyEnvelope(2.04, 2.2, 7.8),
  treeMapleTrunk: trunkEnvelope(0.28, 5.4),
  treeMapleCanopy: canopyEnvelope(2.06, 2.2, 7.8),
  treePalmTrunk: trunkEnvelope(0.26, 6.2),
  treePalmCanopy: canopyEnvelope(2.14, 4.4, 8.2),
  treeCypressTrunk: trunkEnvelope(0.26, 7.2),
  treeCypressCanopy: canopyEnvelope(1.36, 1.2, 8.2),
  treePineTrunk: trunkEnvelope(0.30, 6.2),
  treePineCanopy: canopyEnvelope(2.06, 2.7, 7.3),
  shrubBush: createCrownGeometry(),
  bollard: new THREE.CylinderGeometry(.45, .5, 1, 8),
  lampBody: new THREE.CylinderGeometry(.09, .14, 8.5, 8).translate(0, 4.25, 0),
  lampGlow: new THREE.BoxGeometry(.22, .08, 1.1).translate(0, 8.34, -.5),
  ...Object.fromEntries(Object.entries(architectureProfiles).map(([name, profile]) => [name, architecturalFallback(profile)])),
  storefrontGlass: new THREE.BoxGeometry(0.84, 0.84, 0.2),
  storefrontGlow: new THREE.BoxGeometry(0.8, 0.06, 0.2),
  canopyModernGlass: new THREE.BoxGeometry(.86, .08, .84).translate(0, -.19, 0),
  balconyGlass: new THREE.BoxGeometry(.88, .7, .07).translate(0, .05, .44),
  facadePilaster: new THREE.BoxGeometry(1, 1, 1),
  facadeFin: new THREE.BoxGeometry(1, 1, 1),
  louverBandBox: new THREE.BoxGeometry(1, 1, 1),
  louverBandRing: new THREE.CylinderGeometry(.5, .5, 1, 16),
  bladeSignGlow: new THREE.BoxGeometry(.65, .88, .6).translate(0, 0, .15),
  roofBillboardGlow: new THREE.BoxGeometry(.9, .72, .02).translate(0, .02, .33),
  roofHvacAccent: new THREE.BoxGeometry(.21, .46, .52).translate(.32, -.14, .06),
  roofSpireGlow: new THREE.CylinderGeometry(.06, .06, .1, 8).translate(0, .44, 0),
  roofPenthouseGlass: new THREE.BoxGeometry(.83, .64, .73).translate(0, -.05, .08),
  roofPenthouseGlow: new THREE.BoxGeometry(.78, .06, .06).translate(0, .28, .42),
  roofHelipadGlow: new THREE.CylinderGeometry(.445, .445, .03, 16).translate(0, .29, 0),
  roofCoolingAccent: new THREE.BoxGeometry(.62, .09, .16).translate(0, .12, .18),
  roofPergolaAccent: new THREE.BoxGeometry(.9, .02, .82).translate(0, .47, 0),
};
for (const geo of Object.values(WORLD_GEOMETRY)) ensureVertexColors(geo);

export function installWorldGeometry(name, geometry) {
  if (geometry) WORLD_GEOMETRY[name] = ensureVertexColors(geometry);
}
const transform = new THREE.Object3D(), color = new THREE.Color();
const distanceToCell = (p, c) => Math.hypot(Math.max(c.coverage.minX - p.x, 0, p.x - c.coverage.maxX), Math.max(c.coverage.minZ - p.z, 0, p.z - c.coverage.maxZ));

export { RENDER_PROFILES } from '../core/quality.js';

export class WorldStream {
  constructor(scene, populate = null) {
    this.scene = scene; this.populate = populate; this.chunks = new Map(); this.loose = [];
    this.frustum = new THREE.Frustum(); this.projection = new THREE.Matrix4(); this.profile = RENDER_PROFILES.high;
    this.lastScan = -Infinity; this.lastX = Infinity; this.lastZ = Infinity; this.queue = [];
    this.shadowRange = SHADOW_PROFILES.high.casters;
    this.stats = { resident: 0, visible: 0, detail: 0, queued: 0, instances: 0, builds: 0, evictions: 0, shadowBatches: 0 };
  }
  cell(cx, cz) {
    const key = `${cx},${cz}`;
    if (!this.chunks.has(key)) this.chunks.set(key, {
      key, x: cx * CHUNK_SIZE, z: cz * CHUNK_SIZE, cx, cz, generated: false, authored: false,
      recipes: [new Map(), new Map()], groups: [null, null], lastSeen: 0,
      coverage: { minX: cx * CHUNK_SIZE, maxX: (cx + 1) * CHUNK_SIZE, minZ: cz * CHUNK_SIZE, maxZ: (cz + 1) * CHUNK_SIZE },
      // Unbuilt chunks must include hilltop towers before their actual geometry
      // can expand the bounds; otherwise a visible upper floor never loads.
      bounds: new THREE.Box3(new THREE.Vector3(cx * CHUNK_SIZE - 48, -4, cz * CHUNK_SIZE - 48), new THREE.Vector3((cx + 1) * CHUNK_SIZE + 48, 300, (cz + 1) * CHUNK_SIZE + 48)),
    });
    return this.chunks.get(key);
  }
  add(mat, x, y, z, w, h, d, yaw = 0, tint, detail = false, shape = 'box', owner = null, pitch = 0, roll = 0, uvRect = null, windowSeed = null, grid = null) {
    const c = owner ?? this.cell(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE));
    if (!owner) c.authored = true;
    // Long authored roads and buildings may cross several cells. Their owner must
    // remain visible/resident wherever any part of that geometry is still near us.
    const isTreeMesh = shape.startsWith('tree');
    const isUnitBoxArch = ['box', 'plane', 'circle', 'hexagon', 'bollard'].includes(shape)
      || shape.startsWith('storefront') || shape.startsWith('canopy') || shape.startsWith('balcony')
      || shape.startsWith('facade') || shape.startsWith('louver') || shape.startsWith('bladeSign')
      || shape.startsWith('roof');
    const radius = isTreeMesh ? 2.4 : isUnitBoxArch ? .5 : 1;
    const cos = Math.abs(Math.cos(yaw)), sin = Math.abs(Math.sin(yaw));
    const tiltPad = Math.abs(Math.sin(pitch)) * h * .5 + Math.abs(Math.sin(roll)) * h * .5;
    const rx = (cos * w + sin * d) * radius + tiltPad, rz = (sin * w + cos * d) * radius + tiltPad;
    const ry = isTreeMesh ? h * 8.5 : h * (shape === 'crown' || shape === 'shrubBush' ? 1 : .5) + Math.abs(Math.sin(pitch)) * d * .5 + Math.abs(Math.sin(roll)) * w * .5;
    c.coverage.minX = Math.min(c.coverage.minX, x - rx); c.coverage.maxX = Math.max(c.coverage.maxX, x + rx);
    c.coverage.minZ = Math.min(c.coverage.minZ, z - rz); c.coverage.maxZ = Math.max(c.coverage.maxZ, z + rz);
    c.bounds.min.x = Math.min(c.bounds.min.x, x - rx); c.bounds.max.x = Math.max(c.bounds.max.x, x + rx);
    c.bounds.min.z = Math.min(c.bounds.min.z, z - rz); c.bounds.max.z = Math.max(c.bounds.max.z, z + rz);
    c.bounds.min.y = Math.min(c.bounds.min.y, y - ry); c.bounds.max.y = Math.max(c.bounds.max.y, y + ry);
    const casts = !detail && !mat.isMeshBasicMaterial && h > .35;
    const key = `${mat.uuid}:${shape}:${casts ? 'solid' : 'flat'}`, recipes = c.recipes[detail ? 1 : 0];
    if (!recipes.has(key)) recipes.set(key, { mat, shape, entries: [] });
    recipes.get(key).entries.push({ x, y, z, w, h, d, yaw, pitch, roll, tint, uvRect, windowSeed, grid });
  }
  capture(objects) {
    for (const object of objects) {
      object.updateMatrix(); object.matrixAutoUpdate = false;
      this.loose.push({ object, x: object.position.x, z: object.position.z, range: object.isLight ? 110 : object.material?.transparent ? 100 : 260 });
    }
  }
  setQuality(quality) { this.profile = RENDER_PROFILES[quality]; this.shadowRange = SHADOW_PROFILES[quality].casters; this.lastScan = -Infinity; }
  build(c, level) {
    if (!c.generated) { this.populate?.(c); c.generated = true; }
    const root = new THREE.Group(); root.name = `City ${c.key} ${level ? 'detail' : 'shell'}`;
    root.matrixAutoUpdate = false;
    for (const { mat, shape, entries } of c.recipes[level].values()) {
      const atlas = entries.some(v => v.uvRect), windows = entries.some(v => v.windowSeed != null);
      const ownedGeometry = atlas || windows, geometry = ownedGeometry ? WORLD_GEOMETRY[shape].clone() : WORLD_GEOMETRY[shape];
      if (atlas) geometry.setAttribute('instanceUvRect', new THREE.InstancedBufferAttribute(new Float32Array(entries.flatMap(v => v.uvRect ?? [0, 0, 1, 1])), 4));
      if (windows) {
        geometry.setAttribute('instanceWindowSeed', new THREE.InstancedBufferAttribute(new Float32Array(entries.map(v => v.windowSeed ?? 0)), 1));
        geometry.setAttribute('instanceFacadeGrid', new THREE.InstancedBufferAttribute(new Float32Array(entries.flatMap(v => v.grid ?? [0, 0, 0, 1])), 4));
      }
      const mesh = new THREE.InstancedMesh(geometry, mat, entries.length);
      mesh.userData.ownedGeometry = ownedGeometry;
      // Dense crowns and small fittings quickly disappear into the haze at
      // street height. Keep the skyline, large signs and structure at full range.
      mesh.userData.streetDetail = /^(tree|shrub|storefront|balcony|canopy|bladeSign)/.test(shape);
      if (!ownedGeometry && (shape === 'facadeFin' || shape === 'facadePilaster')) mesh.userData.columnShape = shape;
      mesh.receiveShadow = !mat.isMeshBasicMaterial;
      // Main silhouettes cast; lane paint and tiny facade trim don't need a
      // second draw. Shadow receivers keep their full visible detail.
      mesh.userData.shadowCaster = level === 0 && !mat.isMeshBasicMaterial && entries.some(v => v.h > .35);
      entries.forEach((v, i) => {
        transform.position.set(v.x, v.y, v.z); transform.scale.set(v.w, v.h, v.d); transform.rotation.set(v.pitch ?? 0, v.yaw, v.roll ?? 0, 'YXZ'); transform.updateMatrix();
        mesh.setMatrixAt(i, transform.matrix);
        if (v.tint !== undefined) mesh.setColorAt(i, color.set(v.tint));
      });
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingBox(); mesh.computeBoundingSphere();
      mesh.matrixAutoUpdate = false; root.add(mesh);
    }
    this.scene.add(root); c.groups[level] = root; this.stats.builds++;
  }
  release(c, level) {
    const group = c.groups[level]; if (!group) return;
    for (const mesh of group.children) {
      mesh.dispose(); // Instance buffers; shared geometry/materials stay alive.
      if (mesh.userData.ownedGeometry) mesh.geometry.dispose();
    }
    this.scene.remove(group); c.groups[level] = null; this.stats.evictions++;
  }
  update(camera, player, now, force = false) {
    camera.updateMatrixWorld(); this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.projection);
    const p = this.profile, moved = Math.hypot(player.x - this.lastX, player.z - this.lastZ);
    if (force || now - this.lastScan > .18 || moved > 30) {
      this.lastScan = now; this.lastX = player.x; this.lastZ = player.z;
      const range = p.far + CHUNK_SIZE;
      for (let x = Math.floor((player.x - range) / CHUNK_SIZE); x <= Math.floor((player.x + range) / CHUNK_SIZE); x++) {
        for (let z = Math.floor((player.z - range) / CHUNK_SIZE); z <= Math.floor((player.z + range) / CHUNK_SIZE); z++) {
          if (Math.abs(x * CHUNK_SIZE) <= WORLD_LIMIT + CHUNK_SIZE && Math.abs(z * CHUNK_SIZE) <= WORLD_LIMIT + CHUNK_SIZE) this.cell(x, z);
        }
      }
      this.queue = [];
      for (const [key, c] of this.chunks) {
        const distance = distanceToCell(player, c), visible = this.frustum.intersectsBox(c.bounds);
        if (distance < 100 || (distance < p.far && visible)) {
          c.lastSeen = now;
          if (!c.groups[0]) this.queue.push({ c, level: 0, distance });
          if (distance < p.detail && !c.groups[1]) this.queue.push({ c, level: 1, distance: distance + 25 });
        }
        if (distance > p.detail + 55) this.release(c, 1);
        if (distance > p.far + 96 || (distance > 120 && now - c.lastSeen > 4)) {
          this.release(c, 0); this.release(c, 1);
          if (!c.authored) this.chunks.delete(key);
        }
      }
      this.queue.sort((a, b) => a.distance - b.distance || a.level - b.level);
    }
    const deadline = performance.now() + (force ? 30 : p.budget); let built = 0;
    while (this.queue.length && (built < 1 || performance.now() < deadline) && built < (force ? 24 : 2)) {
      const { c, level } = this.queue.shift();
      if (!this.chunks.has(c.key) || c.groups[level]) continue;
      this.build(c, level); built++;
    }
    let resident = 0, visible = 0, detail = 0, instances = 0, shadowBatches = 0;
    for (const c of this.chunks.values()) {
      const distance = distanceToCell(player, c), inView = distance < p.far && this.frustum.intersectsBox(c.bounds);
      if (c.groups[0]) {
        resident++;
        const nearShadow = distance < this.shadowRange;
        // Offscreen buildings can still cast into the view. Three's mesh
        // frustum culling keeps them out of the main color pass.
        c.groups[0].visible = inView || nearShadow;
        if (inView) visible++;
        for (const mesh of c.groups[0].children) {
          mesh.visible = !mesh.userData.streetDetail || distance < p.detail * 1.65;
          mesh.castShadow = nearShadow && mesh.userData.shadowCaster;
          if (mesh.castShadow) shadowBatches++;
        }
      }
      if (c.groups[1]) { c.groups[1].visible = inView && distance < p.detail + 25; if (c.groups[1].visible) detail++; }
      for (const group of c.groups) if (group?.visible) for (const mesh of group.children) if (mesh.visible) {
        // Stretched to tower height, subpixel bevels can leak through solid
        // walls on some rasterizers. Keep the silhouette at distance and
        // swap back to the fluted profile up close, with a little hysteresis.
        const column = mesh.userData.columnShape;
        if (column) {
          const range = mesh.geometry === WORLD_GEOMETRY.box ? 46 : 56;
          mesh.geometry = mesh.boundingBox.distanceToPoint(camera.position) < range ? WORLD_GEOMETRY[column] : WORLD_GEOMETRY.box;
        }
        instances += mesh.count;
      }
    }
    for (const item of this.loose) item.object.visible = Math.hypot(player.x - item.x, player.z - item.z) < Math.min(item.range, p.far);
    Object.assign(this.stats, { resident, visible, detail, instances, shadowBatches, queued: this.queue.length });
  }
  dispose() {
    for (const c of this.chunks.values()) { this.release(c, 0); this.release(c, 1); }
    this.chunks.clear(); this.queue = [];
  }
}

// Slow, hysteretic changes avoid continually reallocating render targets or following one bad frame.
export class ResolutionGovernor {
  constructor() { this.reset(); }
  reset() { this.scale = 1; this.elapsed = 0; this.frames = 0; this.slow = 0; this.fast = 0; }
  sample(dt, minimum = .65) {
    if (dt <= 0 || dt > .15) return false;
    this.elapsed += dt; this.frames++;
    if (this.elapsed < 2) return false;
    const ms = this.elapsed * 1000 / this.frames; this.elapsed = 0; this.frames = 0;
    this.slow = ms > 22 ? this.slow + 1 : 0; this.fast = ms < 17.5 ? this.fast + 1 : 0;
    const old = this.scale;
    if (this.slow >= 2) { this.scale = Math.max(minimum, this.scale - .1); this.slow = 0; }
    if (this.fast >= 4) { this.scale = Math.min(1, this.scale + .05); this.fast = 0; }
    return Math.abs(old - this.scale) > .001;
  }
}
