import { Box3, Euler, Matrix4, Vector3 } from 'three';
import { seededRandom, orientedBox, orientedPrism, circleHitsBox } from '../core/physics.js';
import { TRUNK_BOUNDS } from './trunk-bounds.js';
import { districtAt, terrainHeight, isWater, WATER_LEVEL } from './master-plan.js';
import { infrastructureIntersections } from './infrastructure-clearance.js';
import { WORLD_LIMIT } from './world-config.js';

const hash = text => {
  let n = 2166136261;
  for (const c of text) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  n = Math.imul(n ^ n >>> 16, 0x85ebca6b); n = Math.imul(n ^ n >>> 13, 0xc2b2ae35);
  return (n ^ n >>> 16) >>> 0;
};
const greens = [0x537d58, 0x648766, 0x718957, 0x476e5e, 0x7d965d];
const mapleTints = [0xb94435, 0xc75832, 0xa83834, 0xd07638];
const coniferTints = [0x446b55, 0x51785e, 0x3b5e4c, 0x5c8058];
const palmTints = [0x5e8a4c, 0x6c9452, 0x548248];
const palettes = {
  southward: { density: .94, evergreen: .12, palmRate: .32, mapleRate: .24 },
  'ember-heights': { density: .88, evergreen: .4, palmRate: .08, mapleRate: .32 },
  stacks: { density: .84, evergreen: .2, palmRate: .14, mapleRate: .22 },
  'west-end': { density: .78, evergreen: .28, palmRate: .12, mapleRate: .24 },
  'east-reach': { density: .8, evergreen: .2, palmRate: .30, mapleRate: .24 },
  citadel: { density: .66, evergreen: .5, palmRate: .18, mapleRate: .22 },
  core: { density: .58, evergreen: .4, palmRate: .26, mapleRate: .22 },
  shadowmarket: { density: .68, evergreen: .2, palmRate: .16, mapleRate: .26 },
  cut: { density: .7, evergreen: .45, palmRate: .10, mapleRate: .18 },
  'north-ridge': { density: .6, evergreen: .6, palmRate: .04, mapleRate: .22 },
  foundry: { density: .61, evergreen: .6, palmRate: .05, mapleRate: .16 },
  'void-port': { density: .55, evergreen: .55, palmRate: .18, mapleRate: .14 },
  'silver-delta': { density: .48, evergreen: .3, palmRate: .34, mapleRate: .18 },
};

const SPECIES_CONFIG = {
  oakA: { trunk: 'treeOakATrunk', canopy: 'treeOakACanopy', tints: greens },
  oakB: { trunk: 'treeOakBTrunk', canopy: 'treeOakBCanopy', tints: greens },
  maple: { trunk: 'treeMapleTrunk', canopy: 'treeMapleCanopy', tints: mapleTints },
  palm: { trunk: 'treePalmTrunk', canopy: 'treePalmCanopy', tints: palmTints },
  cypress: { trunk: 'treeCypressTrunk', canopy: 'treeCypressCanopy', tints: coniferTints },
  pine: { trunk: 'treePineTrunk', canopy: 'treePineCanopy', tints: coniferTints },
};

function selectTreeSpecies(p, hVal) {
  if (p.source === 'street') return p.species;
  const roll = (hVal % 1000) / 1000;
  if (p.type === 'cypress') return roll < 0.56 ? 'cypress' : 'pine';
  const districtId = p.district ?? districtAt(p.x, p.z).id;
  const dist = palettes[districtId];
  const palmCut = dist?.palmRate ?? 0.24;
  const mapleCut = palmCut + (dist?.mapleRate ?? 0.22);
  if (roll < palmCut) return 'palm';
  if (roll < mapleCut) return 'maple';
  return (hVal >> 10) & 1 ? 'oakA' : 'oakB';
}

// Multi-species sculpted trees & shrubs with deterministic yaw, subtle organic lean,
// and strict clearance bounds (yard trees scaled smaller near rear walls).
export function treeParts(p) {
  const s = p.size, yard = p.source === 'yard', hVal = hash(p.id ?? `${p.x}:${p.z}`);
  const species = selectTreeSpecies(p, hVal), spec = SPECIES_CONFIG[species];
  const yaw = ((hVal >>> 8) & 0xfff) / 0x1000 * Math.PI * 2;
  const pitch = (((hVal >>> 20) & 0x3f) / 63 - 0.5) * 0.055;
  const roll = (((hVal >>> 26) & 0x3f) / 63 - 0.5) * 0.055;
  const scale = yard ? s * .62 : s * 1.06;
  const xzJitter = 0.94 + ((hVal >>> 4) & 15) / 15 * 0.14;
  const yJitter = 0.94 + ((hVal >>> 16) & 15) / 15 * 0.16;
  const sx = scale * xzJitter, sy = scale * yJitter, sz = scale * (2.02 - xzJitter);
  const tint = p.source === 'street' ? (species === 'palm' ? 0xd3edac : 0xff9575)
    : species.startsWith('oak') && p.tint ? p.tint : spec.tints[hVal % spec.tints.length];
  const parts = [
    { x: p.x, y: p.y, z: p.z, w: sx, h: sy, d: sz, yaw, pitch, roll, tint: 0x8d7b68, shape: spec.trunk, detail: false },
    { x: p.x, y: p.y, z: p.z, w: sx, h: sy, d: sz, yaw, pitch, roll, tint, shape: spec.canopy, detail: false },
  ];
  if (yard) parts.push({ x: p.x, y: p.y + .07, z: p.z, w: 3.4, h: .7, d: 3.4, yaw: p.yaw ?? 0, pitch: 0, roll: 0, tint: 0x667d7d, shape: 'box', detail: true });
  if (p.source === 'street') {
    for (const [width, height, base, tint] of [[1.05, .44, -.08, 0x44454a], [1.12, .065, .36, 0xbb9366], [.94, .03, .425, 0x48392c]]) {
      parts.push({ x: p.x, y: p.y + base + height / 2, z: p.z, w: width, h: height, d: width, yaw, tint, shape: 'circle', detail: true });
    }
  }
  return parts;
}

export function shrubParts(p) {
  const s = p.size, hVal = hash(p.id ?? `${p.x}:${p.z}`);
  const yaw = ((hVal >>> 6) & 0xfff) / 0x1000 * Math.PI * 2;
  const parts = [], add = (x, y, z, w, h, d, tint, shape = 'shrubBush', detail = false, rYaw = yaw) =>
    parts.push({ x: p.x + x * s, y: p.y + y * s, z: p.z + z * s, w: w * s, h: h * s, d: d * s, yaw: rYaw, pitch: 0, roll: 0, tint, shape, detail });
  add(0, .52, 0, .95, .62, .92, p.tint);
  add(.45, .44, -.2, .62, .52, .60, p.tint, 'shrubBush', false, yaw + 1.9);
  if (p.flowering) for (const [x, z] of [[-.32, .15], [.16, -.16], [.44, .18]]) add(x, .86, z, .14, .11, .14, 0xd888aa, 'crown', true, 0);
  return parts;
}

// Apply the same YXZ transform as WorldStream. Keep the yaw in the collision
// box and bound only the small pitch/roll of each section in its local frame.
export function treeColliders(p) {
  const [stem, , ...bed] = treeParts(p), { yaw, pitch, roll, w, h, d } = stem;
  const tilt = new Matrix4().makeRotationFromEuler(new Euler(pitch, 0, roll, 'YXZ')).scale(new Vector3(w, h, d));
  const bounds = new Box3(), center = new Vector3(), size = new Vector3(), c = Math.cos(yaw), s = Math.sin(yaw);
  const solids = TRUNK_BOUNDS[stem.shape].map(([x0, x1, y0, y1, z0, z1], i) => {
    bounds.min.set(x0, y0, z0);
    bounds.max.set(x1, y1, z1);
    bounds.applyMatrix4(tilt);
    bounds.getCenter(center);
    bounds.getSize(size);
    return orientedBox(p.x + c * center.x + s * center.z, p.z - s * center.x + c * center.z,
      size.x, size.z, yaw, p.y + bounds.max.y, p.y + bounds.min.y,
      { id: i ? `${p.id}:stem:${i}` : p.id, kind: 'tree', walkable: false });
  });
  // Only the base is as wide as the planter. Leaves and twigs stay permeable.
  if (bed.length) {
    const width = Math.max(...bed.map(b => b.w)), bottom = Math.min(...bed.map(b => b.y - b.h / 2));
    const top = Math.max(...bed.map(b => b.y + b.h / 2));
    solids.push(orientedPrism(p.x, p.z, width, width, bed[0].yaw, top, bottom,
      bed[0].shape === 'circle' ? 'circle' : 'rectangle', { id: `${p.id}:bed`, kind: 'tree-bed' }));
  }
  return solids;
}

/** A rear-yard planting spot: a tree, with a shrub either side of it along the wall. */
export function yardPlanting({ x, z }, yaw, id, variation) {
  const tree = { x, z, id, yaw, y: terrainHeight(x, z), size: .8 + variation * .4, type: variation < .52 ? 'cypress' : 'broadleaf', source: 'yard' };
  const shrubs = [-1, 1].map((side, i) => {
    const sx = x + Math.cos(yaw) * side * 2.4, sz = z - Math.sin(yaw) * side * 2.4;
    return { id: `${id}:shrub:${i}`, x: sx, z: sz, y: terrainHeight(sx, sz), size: .6 + variation * .3, tint: greens[(hash(id) + i) % greens.length], flowering: variation > .8 };
  });
  return { tree, shrubs };
}

function groundcover(x, z, radius, id, tint) {
  const y = terrainHeight(x, z), dx = terrainHeight(x + .4, z) - terrainHeight(x - .4, z), dz = terrainHeight(x, z + .4) - terrainHeight(x, z - .4);
  const slopeX = dx / .8, slopeZ = dz / .8, pitch = -Math.atan(slopeZ), roll = Math.atan(slopeX * Math.cos(pitch));
  // Only lay a thin grass bed where one terrain plane supports its whole area.
  // Groves crossing terrain triangle edges still get trees and undergrowth.
  for (let i = 0; i < 16; i++) {
    const px = Math.cos(i * Math.PI / 8) * radius, pz = Math.sin(i * Math.PI / 8) * radius;
    if (Math.abs(terrainHeight(x + px, z + pz) - y - slopeX * px - slopeZ * pz) > .025) return null;
  }
  return { id, x, z, y: y + .015, type: 'garden', w: radius * 2, d: radius * 2, h: .06, pitch, roll, tint, shape: 'circle' };
}

// A global jittered lattice makes open-space planting independent of block load
// order. Every pocket fits in its own cell, leaving paths between groves.
export function pocketVegetation({ minX, minZ, maxX, maxZ, plan, lots, anchors, reserved, infrastructure }) {
  const trees = [], shrubs = [], beds = [], spacing = 23;
  for (let gx = Math.floor(minX / spacing); gx <= Math.floor(maxX / spacing); gx++) for (let gz = Math.floor(minZ / spacing); gz <= Math.floor(maxZ / spacing); gz++) {
    const id = `grove:${gx}:${gz}`, random = seededRandom(hash(id));
    const x = (gx + .5 + (random() - .5) * .3) * spacing, z = (gz + .5 + (random() - .5) * .3) * spacing;
    if (x < minX || x >= maxX || z < minZ || z >= maxZ) continue;
    const profile = palettes[districtAt(x, z).id];
    if (random() > profile.density) continue;
    const compact = random() < .28, radius = compact ? 4 : 7.4;
    if (Math.max(Math.abs(x), Math.abs(z)) > WORLD_LIMIT - radius - 12 || plan.onRoad(x, z, radius + 2.6)) continue;
    if (reserved.some(p => Math.hypot(x - p.x, z - p.z) < radius + 9)) continue;
    if (lots.near(x, z, radius).some(lot => circleHitsBox(x, z, radius, lot)) || anchors.some(p => circleHitsBox(x, z, radius + 2, p))) continue;
    const corners = [[0, 0], [-radius, -radius], [radius, -radius], [-radius, radius], [radius, radius]];
    if (corners.some(([dx, dz]) => isWater(x + dx, z + dz))) continue;
    const grades = corners.map(([dx, dz]) => terrainHeight(x + dx, z + dz));
    if (Math.min(...grades) < WATER_LEVEL + .7 || Math.max(...grades) - Math.min(...grades) > 2.2) continue;
    const volume = { x, z, y: (Math.min(...grades) + Math.max(...grades)) / 2 + 6, w: radius * 2, d: radius * 2, h: Math.max(...grades) - Math.min(...grades) + 12.2 };
    if (infrastructureIntersections(volume, infrastructure, .3).length) continue;
    const angle = random() * Math.PI * 2, count = compact ? 1 : 2 + (random() > .6 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const theta = angle + i * Math.PI * 2 / count, distance = compact ? 0 : 2.8 + random() * .4;
      const tx = x + Math.cos(theta) * distance, tz = z + Math.sin(theta) * distance;
      trees.push({ id: `${id}:tree:${i}`, x: tx, z: tz, y: terrainHeight(tx, tz), size: .86 + random() * .3,
        type: random() < profile.evergreen ? 'cypress' : 'broadleaf', tint: greens[Math.floor(random() * greens.length)], source: 'pocket', pocket: id });
    }
    const shrubCount = compact ? 2 : 4;
    for (let i = 0; i < shrubCount; i++) {
      const theta = angle + (i + .5) * Math.PI * 2 / shrubCount, distance = compact ? 2 : 4.5;
      const sx = x + Math.cos(theta) * distance, sz = z + Math.sin(theta) * distance;
      shrubs.push({ id: `${id}:shrub:${i}`, x: sx, z: sz, y: terrainHeight(sx, sz), size: .65 + random() * .35,
        tint: greens[Math.floor(random() * greens.length)], flowering: random() < .22, pocket: id });
    }
    const bed = groundcover(x, z, compact ? 3.3 : 6.2, `${id}:bed`, 0x496b45);
    if (bed) { bed.w *= .82 + random() * .18; bed.d *= .7 + random() * .25; beds.push(bed); }
  }
  return { trees, shrubs, beds };
}
