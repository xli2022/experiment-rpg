import * as THREE from 'three';
import { softShadowTexture } from '../core/contact-texture.js';
import { signTexture } from './sign-texture.js';
import { createTerrainMaterials } from './terrain-materials.js';
import { createRoadMaterial, createRoadPaintMaterial, createConcreteMaterial, createMetalMaterial, createGlassMaterial, createFoliageMaterial, createBarkMaterial, createWaterMaterial, createLampPoolMaterial, createLampHaloMaterial } from './surface-materials.js';
import { buildingSign, createBuildingSignMaterial } from './building-signs.js';
import { streetMaterials, canvasMaterial, dressFrontage, festoon } from './street-fronts.js';
import { streetLighting } from './street-lighting.js';
import { createCityShade } from './city-shade.js';
import { furnishSegment, furnitureSolids, drawFurniture } from './street-furniture.js';
import { createInfrastructureIndex, geometryVolume, infrastructureIntersections, roadSlabDepth, roadSolidRecipes, supportSolidRecipe } from './infrastructure-clearance.js';
import { buildingDesign, buildingVolumes, buildingVolumeColliders, buildingDetails, buildingEntrances } from './building-design.js';
import { architecturalColliders } from './architecture-collision.js';
import { cachedInteriorPlan } from './interior-plan.js';
import { entranceSteps, interiorContext, interiorSpatial } from './interior-physics.js';
import { facadeGrid } from './facade-grid.js';
import { createFacadeMaterial, facadeUV, interiorClipUniforms, patchInteriorClip } from './building-materials.js';
import { createWindowOpenings } from './window-openings.js';
import { createWindowBreakage } from './broken-windows.js';
import { viewCutawayUniforms, patchViewCutaway } from './view-cutaway.js';
import { DISTRICT_ARCHITECTURE, sampleArchitecture, buildingUseAtHeight } from './district-architecture.js';
import { footprintShape } from './building-footprints.js';
import { segmentHitsBox } from '../core/geometry.js';
import { seededRandom, orientedBox, orientedPrism, boxCoordinates } from '../core/physics.js';
import { SpatialGrid } from '../core/spatial-grid.js';
import { networkFor, blocksFootway } from './street-network.js';
import { CHUNK_SIZE, WORLD_LIMIT } from './world-config.js';
import { createMasterPlan, districtAt, terrainHeight, TERRAIN_GRID, WATER_LEVEL, isWater, SHOWCASE, PROMENADE } from './master-plan.js';
import { BUILDING_SCALE, CITY_SCALE, ROAD_SHOULDER, atEastpoint } from './world-scale.js';
import { wayfindingSigns } from './wayfinding.js';
import { pocketVegetation, treeParts, shrubParts, treeColliders, yardPlanting } from './vegetation.js';

const BLOCK_SIZE = 192, CACHE_LIMIT = 160;
const center = segment => ({ x: (segment.a.x + segment.b.x) / 2, y: (segment.a.y + segment.b.y) / 2, z: (segment.a.z + segment.b.z) / 2 });
const inBounds = (p, minX, minZ, maxX, maxZ) => p.x >= minX && p.x < maxX && p.z >= minZ && p.z < maxZ;
const inCell = (p, cell) => inBounds(p, cell.x, cell.z, cell.x + CHUNK_SIZE, cell.z + CHUNK_SIZE);
const boundsOverlap = (a, b) => a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
const hash = text => { let value = 2166136261; for (const c of text) value = Math.imul(value ^ c.charCodeAt(0), 16777619); return value >>> 0; };
// Side passages between neighbouring lots, in metres: room to walk through,
// and close enough to jump between the roofs.
const LOT_GAP = [4, 8];
const between = (random, a, b) => a + random() * (b - a);
const colors = { concrete: 0x657780, dark: 0x263745, rail: 0x77939c, cyan: 0x74d8d5, amber: 0xe4b276, pink: 0xcd8fb1 };

const port = { types: ['warehouse', 'warehouse', 'factory'], tint: 0x7f969f, accent: 0xe4b475, density: .58, freight: true };
const industrial = { types: ['factory', 'warehouse', 'apartment'], tint: 0x8a9492, accent: 0xd4a17c, density: .75, freight: true };
const districtStyles = {
  citadel: { types: ['office', 'office', 'civic'], tint: 0x7e9fab, accent: colors.cyan, density: .93 },
  core: { types: ['office', 'apartment', 'market'], tint: 0x9099ab, accent: colors.pink, density: .92 },
  stacks: { types: ['apartment', 'apartment', 'market'], tint: 0x80a69b, accent: 0x9bdec6, density: .95 },
  'ember-heights': { types: ['terrace', 'apartment', 'civic'], tint: 0xba9383, accent: colors.amber, density: .85 },
  shadowmarket: { types: ['market', 'apartment', 'terrace'], tint: 0x93869e, accent: 0xcf95df, density: .96 },
  cut: { types: ['market', 'terrace', 'warehouse'], tint: 0xa78c7c, accent: 0xe49c75, density: .88 },
  'void-port': port, 'silver-delta': port,
  foundry: industrial, 'north-ridge': industrial,
  'east-reach': { types: ['apartment', 'office', 'market'], tint: 0x8ca5a6, accent: colors.cyan, density: .91 },
  southward: { types: ['apartment', 'terrace', 'civic'], tint: 0xa5ad91, accent: 0xcecc90, density: .8 },
  'west-end': { types: ['terrace', 'apartment', 'market'], tint: 0x989fb1, accent: colors.pink, density: .86 },
};
const districtStyle = district => districtStyles[district.id];

function roadFrame(segment) {
  const dx = segment.b.x - segment.a.x, dz = segment.b.z - segment.a.z, dy = segment.b.y - segment.a.y;
  const flatLength = Math.hypot(dx, dz), p = center(segment);
  return { ...p, flatLength, length: Math.hypot(flatLength, dy), yaw: Math.atan2(dx, dz), pitch: -Math.atan2(dy, flatLength), nx: dz / flatLength, nz: -dx / flatLength };
}

function localPoint(p, x, z) {
  const c = Math.cos(p.yaw ?? 0), s = Math.sin(p.yaw ?? 0);
  return { x: p.x + x * c + z * s, z: p.z - x * s + z * c };
}

function groundTop(p) {
  const corners = [[-.5, -.5], [.5, -.5], [-.5, .5], [.5, .5]].map(([x, z]) => {
    const point = localPoint(p, x * p.w, z * p.d); return terrainHeight(point.x, point.z);
  });
  return { min: Math.min(...corners), max: Math.max(...corners) };
}

// Broad-phase AABBs select nearby lots; this separating-axis check retains
// useful frontage along diagonal roads without letting rotated lots overlap.
function lotsOverlap(a, b) {
  if (!boundsOverlap(a, b)) return false;
  const ac = Math.cos(a.yaw ?? 0), as = Math.sin(a.yaw ?? 0), bc = Math.cos(b.yaw ?? 0), bs = Math.sin(b.yaw ?? 0);
  return [[ac, -as], [as, ac], [bc, -bs], [bs, bc]].every(([x, z]) => {
    const gap = Math.abs((a.x - b.x) * x + (a.z - b.z) * z);
    const radiusA = Math.abs(ac * x - as * z) * a.w / 2 + Math.abs(as * x + ac * z) * a.d / 2;
    const radiusB = Math.abs(bc * x - bs * z) * b.w / 2 + Math.abs(bs * x + bc * z) * b.d / 2;
    return gap < radiusA + radiusB;
  });
}

export function frontageBlocked(box, plan, gap = 4) {
  const localBox = { minX: -box.w / 2, maxX: box.w / 2, minZ: -box.d / 2, maxZ: box.d / 2 };
  const bounds = [box.minX - gap, box.minZ - gap, box.maxX + gap, box.maxZ + gap];
  for (const segment of plan.roadIndex.query(...bounds)) {
    if (segmentHitsBox(boxCoordinates(segment.a.x, segment.a.z, box), boxCoordinates(segment.b.x, segment.b.z, box), localBox, segment.width / 2 + gap)) return true;
  }
  // Concourse access needs its full horizontal corridor even below a deck.
  return plan.supportIndex.query(...bounds).length > 0;
}

function showcaseBuildings(plan, reserved) {
  const anchors = [
    [2510, 754, 25, 28, 104, 'office'], [2608, 752, 25, 28, 130, 'office'],
    [2652, 692, 27, 32, 145, 'office'], [2590, 651, 25, 28, 98, 'apartment'],
    [2492, 548, 30, 27, 156, 'office'], [2370, 696, 27, 32, 116, 'apartment'],
    [2368, 648, 26, 26, 82, 'office'], [2330, 746, 30, 30, 78, 'apartment'],
  ];
  return anchors.flatMap(([authoredX, authoredZ, w, d, h, type], i) => {
    const { x, z } = atEastpoint(authoredX, authoredZ);
    w *= BUILDING_SCALE; d *= BUILDING_SCALE;
    const district = districtAt(x, z), id = `eastpoint-anchor:${i}`;
    const { footprint } = sampleArchitecture(district.id, seededRandom(hash(`${id}:architecture`)));
    if (footprint !== 'rectangle') w = d = Math.min(w, d);
    const [low, high] = DISTRICT_ARCHITECTURE[district.id].heightRange;
    h = Math.max(low, Math.min(high, h));
    const box = orientedBox(x, z, w + 2, d + 2);
    if (plan.reserveBox(box, 2) || reserved.some(p => p.x > box.minX - 6 && p.x < box.maxX + 6 && p.z > box.minZ - 6 && p.z < box.maxZ + 6)) return [];
    const grades = groundTop({ x, z, w, d });
    return [{ id, x, z, y: grades.max + .12, ground: grades.min, w, d, h, footprint, yaw: 0, type, district: district.id, variation: .2 + (i % 4) * .2, tint: i % 2 ? 0x93a6a8 : 0x7f9ca9, accent: i % 2 ? colors.amber : colors.cyan, anchor: true }];
  });
}

function elevated(segment) {
  const p = center(segment);
  return p.y - terrainHeight(p.x, p.z) > 3.5;
}

function blocksPassage(box, plan, ignored) {
  const surfaces = [...plan.roadIndex.query(box.minX - 3, box.minZ - 3, box.maxX + 3, box.maxZ + 3), ...plan.supportIndex.query(box.minX - 3, box.minZ - 3, box.maxX + 3, box.maxZ + 3)];
  return surfaces.some(s => {
    if (s === ignored || s.road && s.road === ignored) return false;
    // A pier below its own deck is valid; a post through a lower traffic lane is not.
    if (s.minY > box.maxY + .02 || s.maxY + 2 < box.minY) return false;
    return s.a ? segmentHitsBox(s.a, s.b, box, s.width / 2 + 2) :
      box.minX < s.maxX + 1 && box.maxX > s.minX - 1 && box.minZ < s.maxZ + 1 && box.maxZ > s.minZ - 1;
  });
}

// Headroom a road or footway needs to pass beneath a raised road.
const UNDERPASS = 2.5;

// A road raised off the ground but too low for piers stands on a stone
// embankment down to the ground, so its slab never floats and its sides are
// walls. It stays open where another road passes beneath with headroom, and
// where one meets it at a junction; a closed street too low to pass beneath
// ends at the embankment.
function embankment(segment, f, plan) {
  const width = segment.width + 2 * ROAD_SHOULDER - .1, depth = roadSlabDepth(segment), cross = segment.crossSlope ?? 0;
  const surface = (t, o) => segment.a.y + (segment.b.y - segment.a.y) * t - cross * o;
  let gap = 0, low = Infinity, top = Infinity;
  const steps = Math.max(2, Math.ceil(f.flatLength / 2));
  for (let k = 0; k <= steps; k++) for (const o of [-width / 2, 0, width / 2]) {
    const t = k / steps, x = segment.a.x + (segment.b.x - segment.a.x) * t + f.nx * o, z = segment.a.z + (segment.b.z - segment.a.z) * t + f.nz * o;
    const ground = terrainHeight(x, z), bottom = surface(t, o) - depth;
    gap = Math.max(gap, bottom - ground); low = Math.min(low, ground); top = Math.min(top, bottom);
  }
  if (gap < .2) return null;
  const local = { minX: -width / 2, maxX: width / 2, minZ: -f.flatLength / 2, maxZ: f.flatLength / 2 }, frame = { x: f.x, z: f.z, yaw: f.yaw };
  const bounds = [f.x - f.flatLength / 2 - width, f.z - f.flatLength / 2 - width, f.x + f.flatLength / 2 + width, f.z + f.flatLength / 2 + width];
  for (const other of plan.roadIndex.query(...bounds)) {
    if (other.road === segment.road) continue;
    if (!segmentHitsBox(boxCoordinates(other.a.x, other.a.z, frame), boxCoordinates(other.b.x, other.b.z, frame), local, other.width / 2 + ROAD_SHOULDER)) continue;
    const dx = other.b.x - other.a.x, dz = other.b.z - other.a.z, t = Math.max(0, Math.min(1, ((f.x - other.a.x) * dx + (f.z - other.a.z) * dz) / (dx * dx + dz * dz || 1)));
    const y = other.a.y + (other.b.y - other.a.y) * t;
    if (y > f.y + .8) continue;
    if (Math.abs(f.y - y) < .8 || f.y - depth - y >= UNDERPASS) return null;
  }
  if (plan.supportIndex.query(...bounds).length) return null;
  const h = gap + .4, roll = -Math.atan(cross);
  return { kind: 'embankment', ...orientedBox(f.x, f.z, width, f.flatLength, f.yaw, top, low - .4, { walkable: false }),
    y: f.y - depth - h / 2, h, pitch: f.pitch, roll, length: f.length + .04 };
}

function segmentFeatures(segment, plan) {
  const f = roadFrame(segment), result = [], road = segment.road ?? segment;
  if (!elevated(segment)) {
    const bank = embankment(segment, f, plan);
    if (bank) result.push(bank);
    return result;
  }
  const crossing = plan.roadIndex.query(f.x - 18, f.z - 18, f.x + 18, f.z + 18).some(s => {
    if (s.road === segment.road || s.id === segment.id) return false;
    const other = center(s), frame = roadFrame(s);
    return Math.abs(other.y - f.y) < 2 && Math.abs(Math.cos(frame.yaw - f.yaw)) < .9 && Math.hypot(other.x - f.x, other.z - f.z) < (s.width + segment.width) / 2 + 7;
  });
  if (!crossing) for (const side of [-1, 1]) {
    // Cars retain their full size in the compact map. Use the deck shoulder
    // for railings so their swept turns fit through the shorter ramp bends.
    const x = f.x + side * f.nx * (segment.width / 2 + 1.2), z = f.z + side * f.nz * (segment.width / 2 + 1.2);
    const rail = { kind: 'rail', ...orientedBox(x, z, .28, f.flatLength + .2, f.yaw, Math.max(segment.a.y, segment.b.y) + .98, Math.min(segment.a.y, segment.b.y) + .12, { walkable: false }), y: f.y + .52, pitch: f.pitch, length: f.length + .2 };
    if (blocksPassage(rail, plan, segment.road)) continue;
    // Curving ramp joins and merging highways can bring another stone
    // shoulder into the railing, even when the narrow driving lane is clear.
    // Test the actual tilted solids, including adjacent segments of this road.
    const volume = geometryVolume({ ...rail, h: .95, d: rail.length });
    const intersectsDeck = plan.roadIndex.query(volume.minX - 2, volume.minZ - 2, volume.maxX + 2, volume.maxZ + 2)
      .some(other => other !== segment && roadSolidRecipes(other).some(solid => volume.obb.intersectsOBB(geometryVolume(solid).obb)));
    if (!intersectsDeck) result.push(rail);
  }
  const order = segment.index ?? segment.segmentIndex ?? road.points?.indexOf(segment.a) ?? 0;
  if (order % 3 === 0 && !crossing) {
    const ground = terrainHeight(f.x, f.z), height = f.y - ground - 1.1;
    const pier = { kind: 'pier', ...orientedBox(f.x, f.z, 2.4, 2.1, f.yaw, ground + height, ground, { walkable: false }), y: ground + height / 2, h: height };
    if (height > .5 && !blocksPassage(pier, plan, segment.road)) result.push(pier);
  }
  return result;
}

function supportFeatures(support, plan, reserved) {
  const result = [];
  if (support.a) {
    const f = roadFrame(support);
    const count = Math.ceil(f.flatLength / 7);
    for (let i = 0; i < count; i++) for (const side of [-1, 1]) {
      const t = (i + .5) / count, x = support.a.x + (support.b.x - support.a.x) * t, z = support.a.z + (support.b.z - support.a.z) * t, y = support.a.y + (support.b.y - support.a.y) * t;
      const halfRise = Math.abs(support.b.y - support.a.y) / count / 2;
      const rail = { kind: 'rail', ...orientedBox(x + side * f.nx * (support.width / 2 - .1), z + side * f.nz * (support.width / 2 - .1), .16, f.flatLength / count, f.yaw,
        y + halfRise + 1, y - halfRise, { walkable: false }), y: y + .52, pitch: f.pitch, length: f.length / count };
      if (!blocksPassage(rail, plan, support)) result.push(rail);
    }
    return result;
  }
  const connected = (x, z) => plan.supports.some(other => {
    if (other === support) return false;
    if (!other.a) return Math.abs(other.y - support.y) < .5 && x > other.minX - .8 && x < other.maxX + .8 && z > other.minZ - .8 && z < other.maxZ + .8;
    return [other.a, other.b].some(p => Math.abs(p.y - support.y) < .5 && Math.hypot(x - p.x, z - p.z) < other.width / 2 + 1.5);
  });
  for (const edge of ['x', 'z']) for (const side of [-1, 1]) {
    const length = edge === 'x' ? support.width : support.depth, count = Math.ceil(length / 5);
    for (let i = 0; i < count; i++) {
      const along = -length / 2 + (i + .5) * length / count;
      const x = support.x + (edge === 'x' ? along : side * (support.width / 2 - .13));
      const z = support.z + (edge === 'z' ? along : side * (support.depth / 2 - .13));
      if (connected(x, z)) continue;
      const rail = { kind: 'rail', ...orientedBox(x, z, .16, length / count + .05, edge === 'x' ? Math.PI / 2 : 0, support.y + 1, support.y, { walkable: false }), y: support.y + .52, pitch: 0, length: length / count + .05 };
      if (!blocksPassage(rail, plan, support)) result.push(rail);
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = support.x + sx * (support.width / 2 - 1.6), z = support.z + sz * (support.depth / 2 - 1.6);
    if (plan.onRoad(x, z, 1.4)) continue;
    const floor = terrainHeight(x, z), h = support.y - floor - .65;
    const pier = { kind: 'pier', ...orientedBox(x, z, .8, .8, 0, floor + h, floor, { walkable: false }), y: floor + h / 2, h };
    if (h > 1 && !blocksPassage(pier, plan, support)) result.push(pier);
  }
  if (support.width > 30 && support.depth > 25) for (const side of [-1, 1]) {
    const x = support.x + side * support.width * .3, z = support.z - support.depth * .2;
    if (reserved.some(p => Math.hypot(p.x - x, p.z - z) < 5)) continue;
    result.push({ kind: 'planter', ...orientedBox(x, z, 3.4, 7, 0, support.y + .7, support.y), y: support.y + .35 });
  }
  return result;
}

function streetLife(plan, reserved) {
  const result = [];
  for (const [authoredX, authoredZ, kind] of [[2514, 650, 'kiosk'], [2514, 696, 'kiosk'], [2448, 650, 'planter'], [2448, 696, 'planter'], [2460, 720, 'planter'], [2532, 749, 'planter']]) {
    const { x, z } = atEastpoint(authoredX, authoredZ);
    const floor = terrainHeight(x, z), w = kind === 'kiosk' ? 4 : 3.4, d = kind === 'kiosk' ? 9 : 7, h = kind === 'kiosk' ? 3.2 : .7;
    if (plan.onRoad(x, z, Math.hypot(w, d) / 2 + 1) || reserved.some(p => Math.abs(p.y - floor) < 4 && Math.hypot(p.x - x, p.z - z) < 9)) continue;
    result.push({ kind, ...orientedBox(x, z, w, d, 0, floor + h, floor, { walkable: kind === 'planter' }), y: floor + h / 2, floor });
  }
  return result;
}

function streetlightFits(p, infrastructure) {
  // The foot mounts into its own pavement. Everything above that small
  // attachment must clear the actual slabs, shoulders, piers and railings.
  const parts = [
    { ...p, y: p.y + 4.36, w: .18, h: 8.48, d: .18 },
    { ...p, y: p.y + 8.4, w: .32, h: .24, d: 2.1 },
  ];
  return parts.every(part => infrastructureIntersections(part, infrastructure, .02).length === 0);
}

// Narrow just the projecting plinth beside tight footways. Keep the building
// footprint and the doorway in place, and use the same base in both passes.
function foundation(p, walk) {
  const edges = walk.edgesNear(p.x, p.z, Math.hypot(p.w, p.d) / 2 + 2);
  let apron = .85;
  const bounds = { minX: -p.w / 2, maxX: p.w / 2, minZ: -p.d / 2, maxZ: p.d / 2 };
  for (const { path } of edges) for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1], b = path.points[i];
    if (Math.min(a.y, b.y) > p.y + .09 || Math.max(a.y, b.y) + 1.8 < p.ground - .09) continue;
    const start = boxCoordinates(a.x, a.z, p), end = boxCoordinates(b.x, b.z, p);
    while (apron > 0 && segmentHitsBox(start, end, bounds, apron + .45)) apron = Math.max(0, apron - .15);
  }
  return orientedPrism(p.x, p.z, p.w + 2 * apron, p.d + 2 * apron, p.yaw, p.y + .09, p.ground - .09,
    p.footprint, { id: `foundation:${p.id}`, kind: 'foundation' });
}

/** Deterministic nearby blueprints; rendering and collision share these parts. */
export class VerticalMetropolis {
  #colliderIndex = new WeakMap();
  constructor(plan = createMasterPlan(), reserved = []) {
    this.plan = plan; this.reserved = reserved; this.blocks = new Map(); this.generated = 0;
    this.roads = plan.roads; this.roadIndex = plan.roadIndex;
    this.supportParts = plan.supports.flatMap(s => supportFeatures(s, plan, reserved)).concat(streetLife(plan, reserved));
    const segments = new Set([...plan.roadIndex.cells.values()].flat());
    this.infrastructureIndex = createInfrastructureIndex(plan, this.supportParts.concat([...segments].flatMap(segment => segmentFeatures(segment, plan))));
    this.labels = wayfindingSigns(this.infrastructureIndex);
    this.anchors = showcaseBuildings(plan, reserved);
    this.frontages = new Map();
    for (const road of plan.roads) {
      if (road.class === 'expressway' || road.kind === 'ramp') continue;
      const distances = [0], stations = new Map([[road.points[0], 0]]);
      for (let i = 1; i < road.points.length; i++) {
        distances.push(distances[i - 1] + Math.hypot(road.points[i].x - road.points[i - 1].x, road.points[i].z - road.points[i - 1].z));
        stations.set(road.points[i], distances[i]);
      }
      this.frontages.set(road, { distances, stations, length: distances.at(-1), lots: null });
    }
  }
  /**
   * The lots along one side of a road, in order: each `{ slot, from, w }`
   * spans `from` to `from + w` metres along it. Buildings keep their authored
   * widths and follow one another with a narrow side passage between, close
   * enough to jump roof to roof.
   */
  frontageLots(road, side) {
    const route = this.frontages.get(road);
    route.lots ??= new Map();
    if (route.lots.has(side)) return route.lots.get(side);
    const lots = [];
    let from = between(seededRandom(hash(`frontage:${road.id}:${side}:start`)), 4, 12);
    for (let slot = 0; from < route.length; slot++) {
      const random = seededRandom(hash(`frontage:${road.id}:${side}:${slot}:width`));
      const at = this.pointAlong(road, Math.min(route.length, from + 13)), freight = districtStyle(districtAt(at.x, at.z)).freight;
      const w = between(random, freight ? 31 : 26, freight ? 45 : 49) * BUILDING_SCALE;
      if (from + w > route.length - 4) break;
      lots.push({ slot, from, w });
      from += w + between(random, ...LOT_GAP);
    }
    route.lots.set(side, lots);
    return lots;
  }
  /** The point `distance` metres along a road's centreline. */
  pointAlong(road, distance) {
    const route = this.frontages.get(road);
    let lo = 1, hi = route.distances.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (route.distances[mid] < distance) lo = mid + 1; else hi = mid; }
    const a = road.points[lo - 1], b = road.points[lo], length = route.distances[lo] - route.distances[lo - 1];
    const t = length < .01 ? 0 : (distance - route.distances[lo - 1]) / length;
    return { a, b, length, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t };
  }
  frontageCandidates(minX, minZ, maxX, maxZ) {
    const candidates = new Map();
    for (const segment of this.roadIndex.query(minX - 70, minZ - 70, maxX + 70, maxZ + 70)) {
      const road = segment.road, route = this.frontages.get(road);
      if (!route) continue;
      const from = route.stations.get(segment.a) - 60, to = route.stations.get(segment.b) + 60;
      for (const side of [-1, 1]) for (const span of this.frontageLots(road, side)) {
        if (span.from + span.w < from || span.from > to) continue;
        const id = `frontage:${road.id}:${side}:${span.slot}`;
        if (candidates.has(id)) continue;
        // Null also marks rejected stations, so neighboring road segments do
        // not repeatedly evaluate the same deterministic lot.
        candidates.set(id, null);
        const random = seededRandom(hash(id)), range = (a, b) => a + random() * (b - a);
        const { a, b, length, ...street } = this.pointAlong(road, span.from + span.w / 2);
        if (length < .01) continue;
        if (Math.abs(street.y - terrainHeight(street.x, street.z)) > 1.1) continue;
        const frontage = districtAt(street.x, street.z), style = districtStyle(frontage), variation = random();
        if (variation > style.density) continue;
        const useChoice = random(), w = span.w;
        let d = range(style.freight ? 31 : 24, style.freight ? 44 : 39) * BUILDING_SCALE;
        const streetArchitecture = sampleArchitecture(frontage.id, seededRandom(hash(`${id}:architecture`)));
        // Reserve enough depth for the full frontage diameter. Inscribing a
        // circle in the old shallow rectangle needlessly widens rooftop gaps.
        if (streetArchitecture.footprint !== 'rectangle') d = Math.max(d, w);
        const setback = range(style.freight ? 10 : 6.5, style.freight ? 15 : 10) * CITY_SCALE;
        const nx = (b.z - a.z) / length, nz = -(b.x - a.x) / length, offset = road.width / 2 + setback + d / 2;
        const x = street.x + side * nx * offset, z = street.z + side * nz * offset, yaw = Math.atan2(-side * nx, -side * nz);
        if (!inBounds({ x, z }, minX, minZ, maxX, maxZ)) continue;
        // Resolve architecture at the actual lot center, including lots across
        // a district boundary from their street and authored landmark towers.
        const district = districtAt(x, z), buildingStyle = districtStyle(district);
        const architecture = district === frontage ? streetArchitecture : sampleArchitecture(district.id, seededRandom(hash(`${id}:architecture`)));
        const type = buildingUseAtHeight(buildingStyle.types[Math.floor(useChoice * buildingStyle.types.length)], architecture.h);
        const p = { id, x, z, w, d, ...architecture, yaw, type, district: district.id, variation, tint: buildingStyle.tint, accent: buildingStyle.accent,
          street: { ...street, roadId: road.id, width: road.width }, setback, priority: hash(`${id}:priority`) };
        if (p.footprint !== 'rectangle') {
          p.w = p.d = Math.min(w, d);
          p.setback += (d - p.d) / 2;
        }
        const footprint = orientedBox(x, z, w + 2, d + 2, yaw);
        // Rear yards and side passages belong to their building's lot. Include
        // them in overlap rejection, not in the solid collision footprint.
        const yard = localPoint(p, 0, -1.5), lot = orientedBox(yard.x, yard.z, w + 4, d + 8, yaw);
        if (Math.max(Math.abs(lot.minX), Math.abs(lot.maxX), Math.abs(lot.minZ), Math.abs(lot.maxZ)) >= WORLD_LIMIT - 28) continue;
        const grades = groundTop(p);
        if (grades.max - grades.min > 1.2 * BUILDING_SCALE * 2 || grades.min <= WATER_LEVEL + CITY_SCALE) continue;
        const corners = [[-.5, -.5], [.5, -.5], [-.5, .5], [.5, .5]].map(([sx, sz]) => localPoint(lot, sx * lot.w, sz * lot.d));
        if (corners.some(point => isWater(point.x, point.z))) continue;
        if (frontageBlocked(footprint, this.plan, 2) || this.anchors.some(anchor => lotsOverlap(lot, orientedBox(anchor.x, anchor.z, anchor.w + 4, anchor.d + 4, anchor.yaw)))) continue;
        if (this.reserved.some(point => point.x > lot.minX - 7 && point.x < lot.maxX + 7 && point.z > lot.minZ - 7 && point.z < lot.maxZ + 7)) continue;
        p.y = grades.max + .12; p.ground = grades.min; p.lot = lot;
        candidates.set(id, p);
      }
    }
    return [...candidates.values()].filter(Boolean);
  }
  block(bx, bz) {
    const key = `${bx},${bz}`;
    if (this.blocks.has(key)) { const block = this.blocks.get(key); this.blocks.delete(key); this.blocks.set(key, block); return block; }
    const buildings = [], trees = [], shrubs = [], props = [], features = [], colliders = [], infrastructure = [];
    const minX = bx * BLOCK_SIZE, minZ = bz * BLOCK_SIZE, maxX = minX + BLOCK_SIZE, maxZ = minZ + BLOCK_SIZE;
    for (const sign of this.labels) if (inBounds(sign, minX, minZ, maxX, maxZ)) {
      colliders.push(orientedBox(sign.x, sign.z, sign.w, sign.d, sign.yaw, sign.y + sign.h / 2, sign.y - sign.h / 2,
        { id: `wayfinding:${sign.id}`, kind: 'wayfinding' }));
    }
    const registerBuilding = p => {
      const design = buildingDesign(p), volumes = buildingVolumes(p, design), physical = buildingVolumeColliders(p, volumes);
      p.box = physical[0];
      p.foundation = foundation(p, networkFor(this.plan).walk);
      p.sign = buildingSign(p, this.plan);
      p.steps = entranceSteps(p, buildingEntrances(p, design), terrainHeight);
      buildings.push(p);
      const details = buildingDetails(p, design, volumes);
      colliders.push(...physical, p.foundation, ...p.steps, ...architecturalColliders(p, details));
      let n = 0;
      const solid = (kind, x, y, z, w, h, d, yaw) => colliders.push(orientedBox(x, z, w, d, yaw,
        y + h / 2, y - h / 2, { id: `front:${p.id}:${n++}`, kind }));
      const sign = p.sign;
      solid('tenant-sign', sign.x - Math.sin(sign.yaw) * .13, sign.y, sign.z - Math.cos(sign.yaw) * .13,
        sign.w + .24, sign.h + .2, .18, sign.yaw);
      dressFrontage(p, design, volumes[0], details, this.infrastructureIndex, { solid });
    };
    for (const p of this.anchors) if (inBounds(p, minX, minZ, maxX, maxZ)) registerBuilding(p);
    // Each block considers a halo wider than two maximum lot radii. A stable
    // priority comparison against every overlapping candidate produces the
    // same owner regardless of generation order or cache eviction.
    const candidates = this.frontageCandidates(minX - 90, minZ - 90, maxX + 90, maxZ + 90), lots = new SpatialGrid();
    for (const p of candidates) lots.add({ ...p.lot, candidate: p });
    for (const p of candidates) {
      if (!inBounds(p, minX, minZ, maxX, maxZ)) continue;
      if (lots.query(p.lot.minX, p.lot.minZ, p.lot.maxX, p.lot.maxZ).some(other => other.candidate !== p &&
        (other.candidate.priority < p.priority || other.candidate.priority === p.priority && other.candidate.id < p.id) && lotsOverlap(p.lot, other))) continue;
      registerBuilding(p);
      // The rear yard is planted (or stacked with cargo) along the building's
      // whole width: one spot per 12 m of frontage.
      const freight = p.type === 'warehouse' || p.type === 'factory', spots = Math.max(1, Math.floor(p.w / 12));
      for (let k = 0; k < spots; k++) {
        const yard = localPoint(p, (k - (spots - 1) / 2) * p.w / spots, -p.d / 2 - 2.5), variation = (p.variation + k * .37) % 1;
        const yardBox = orientedBox(yard.x, yard.z, 7, 3.6, p.yaw);
        if (p.variation <= .35 || frontageBlocked(yardBox, this.plan, 3) || isWater(yard.x, yard.z)) continue;
        const y = terrainHeight(yard.x, yard.z);
        if (freight) {
          const cargo = orientedBox(yard.x, yard.z, 6.2, 2.5, p.yaw, y + 2.5, y,
            { id: `cargo:${p.id}:${k}`, kind: 'cargo', y, tint: variation > .5 ? 0x879388 : 0x926f61 });
          props.push(cargo);
          colliders.push(cargo);
        } else {
          const planting = yardPlanting(yard, p.yaw, spots > 1 ? `yard:${p.id}:${k}` : `yard:${p.id}`, variation);
          trees.push(planting.tree); colliders.push(...treeColliders(planting.tree)); shrubs.push(...planting.shrubs);
        }
      }
    }
    // Street furniture uses the same sampled centerline as traffic and roads.
    const supported = this.supportParts.filter(p => inBounds(p, minX, minZ, maxX, maxZ));
    infrastructure.push(...supported); colliders.push(...supported);
    // A roadside lamp stands at the kerb, out of junction mouths (where the
    // footways turn to the crossings), every building and the walk in front of
    // every street door; it slides a few metres along its road to find room.
    const entrances = new Map(), footways = [];
    // Near another street, or on its own road's carriageway where that bends back.
    const onOtherStreet = (x, y, z, segment, setback = 8) => this.roadIndex.query(x - 26, z - 26, x + 26, z + 26).some(o => {
      if (o === segment) return false;
      const dx = o.b.x - o.a.x, dz = o.b.z - o.a.z, t = Math.max(0, Math.min(1, ((x - o.a.x) * dx + (z - o.a.z) * dz) / (dx * dx + dz * dz || 1)));
      const reach = o.width / 2 + (o.road === segment.road ? .85 : setback);
      return Math.hypot(x - o.a.x - dx * t, z - o.a.z - dz * t) < reach && Math.abs(o.a.y + (o.b.y - o.a.y) * t - y) < 3;
    });
    // Diagonal links and tight corners can cross the kerb strip even well
    // outside a junction. Check the actual walk path on this level.
    const blocksWalk = (x, y, z, radius, height) => blocksFootway(networkFor(this.plan).walk, x, y, z, radius, height);
    const furnitureBlocked = (x, z, high) => [...lots.query(x - 9, z - 9, x + 9, z + 9).map(lot => lot.candidate), ...this.anchors.filter(a => Math.hypot(a.x - x, a.z - z) < 60)].some(p => {
      const c = Math.cos(p.yaw), sn = Math.sin(p.yaw), dx = x - p.x, dz = z - p.z, lx = dx * c - dz * sn, lz = dx * sn + dz * c;
      if (Math.abs(lx) < p.w / 2 + .5 && Math.abs(lz) < p.d / 2 + .5) return true;
      if (high) return false;
      if (!entrances.has(p)) entrances.set(p, buildingEntrances(p));
      // The walk runs from the door (set back from the lot front on a curved
      // or hexagonal wall) across the front yard to the kerb.
      return entrances.get(p).some(e => {
        const out = (lx - e.x) * e.nx + (lz - e.z) * e.nz, along = -(lx - e.x) * e.nz + (lz - e.z) * e.nx;
        return out > -.5 && out < (p.setback ?? 4) + p.d / 2 - (e.x * e.nx + e.z * e.nz) + 1.5 && Math.abs(along) < e.width / 2 + 1;
      });
    });
    for (const s of this.roadIndex.query(minX - 32, minZ - 32, maxX + 32, maxZ + 32)) {
      const f = roadFrame(s);
      if (!inBounds(f, minX, minZ, maxX, maxZ)) continue;
      const parts = segmentFeatures(s, this.plan); infrastructure.push(...parts); colliders.push(...parts);
      const order = s.index ?? s.segmentIndex ?? s.road?.points?.indexOf(s.a) ?? 0;
      // Plant in the kerb strip between the lane and the pedestrian route.
      // Keep the junction approaches, entrances and overhead structures clear.
      if (s.width >= 7 && s.road.kind === 'road' && f.flatLength > 10 && Math.abs(f.y - terrainHeight(f.x, f.z)) < .25) {
        const district = districtAt(f.x, f.z);
        footways.push({ s, f, order, freight: districtStyle(district).freight });
        let firstPalm;
        if (!districtStyle(district).freight) for (const side of [-1, 1]) {
          if (order % 3 === 1 && side === (order % 2 ? 1 : -1)) continue;
          const id = `kerb:${s.road.id}:${order}:${side}`, seed = hash(id);
          if (s.width < 9 && seed % 3 === 0) continue;
          const offset = side * (s.width * .5 + .7);
          const x = f.x + f.nx * offset, z = f.z + f.nz * offset, y = terrainHeight(x, z);
          // At skewed junctions the crosswalk and its diagonal approaches
          // extend much farther up a boulevard than the painted junction.
          if (isWater(x, z) || onOtherStreet(x, y, z, s, s.width >= 9 ? 25 : 13) || furnitureBlocked(x, z, false)) continue;
          if (blocksWalk(x, y, z, .56, 6)) continue;
          if (this.reserved.some(p => Math.hypot(x - p.x, z - p.z) < 8)) continue;
          const envelope = { x, z, y: y + 4.65, w: 5, d: 5, h: 7.7 };
          if (infrastructureIntersections(envelope, this.infrastructureIndex).length) continue;
          const tree = { id, x, y, z, yaw: f.yaw, source: 'street', type: 'broadleaf',
            species: seed % 5 === 0 || district.id === 'north-ridge' ? 'maple' : 'palm', size: .82 + (seed % 13) * .008 };
          // Only hang lights over level shopping streets with matching
          // palms, headroom above traffic, and no crossing infrastructure.
          if (tree.species === 'palm' && s.width < 9 && Math.abs(f.pitch) < .025) {
            if (side < 0) firstPalm = tree;
            else if (firstPalm && Math.abs(firstPalm.y - y) < .17 && Math.abs(y - f.y) < .17) {
              const span = { x: f.x, y: y + 4.8, z: f.z, w: s.width + 2, d: 1.4, h: 1.8, yaw: f.yaw };
              if (!infrastructureIntersections(span, this.infrastructureIndex).length) tree.festoon = firstPalm;
            }
          }
          trees.push(tree); colliders.push(...treeColliders(tree));
        }
      }
      if (order % 3 === 1 && f.flatLength > 5) {
        const high = elevated(s), side = order % 2 ? 1 : -1, offset = s.width / 2 + (high ? .65 : .9);
        // The stone shoulder extends 1.7 m beyond the lane: the pole stands on
        // its actual pitched, banked top plane, or on the ground where that is
        // higher. On a bridge the outer railing stays 1.2 m clear of the lamp.
        const normal = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(f.pitch, f.yaw, -Math.atan(s.crossSlope ?? 0), 'YXZ'));
        for (const shift of [0, 2.5, -2.5, 5, -5]) {
          if (Math.abs(shift) > f.flatLength / 2 - .5) continue;
          const x = f.x + side * f.nx * offset + Math.sin(f.yaw) * shift, z = f.z + side * f.nz * offset + Math.cos(f.yaw) * shift;
          const half = (roadSlabDepth(s) - .12) / 2, shoulder = f.y - .12 - half + (half - normal.x * (x - f.x) - normal.z * (z - f.z)) / normal.y;
          const y = high ? shoulder : Math.max(terrainHeight(x, z), shoulder);
          const id = `lamp:${s.road?.id ?? ''}:${order}`;
          const lamp = { id, x, z, y, kind: 'lamp', yaw: f.yaw, tint: districtStyle(districtAt(x, z)).accent };
          if (isWater(x, z) || furnitureBlocked(x, z, high) || !high && onOtherStreet(x, y, z, s) || blocksWalk(x, y, z, .23, 8.54) || !streetlightFits(lamp, this.infrastructureIndex)) continue;
          props.push(lamp);
          const head = localPoint(lamp, 0, -.46);
          colliders.push(
            orientedBox(x, z, .32, .32, f.yaw, y + .55, y, { id, kind: 'lamp', walkable: false }),
            orientedBox(x, z, .21, .21, f.yaw, y + 8.32, y + .55, { id: id + ':pole', kind: 'lamp', walkable: false }),
            orientedBox(head.x, head.z, .28, 1.09, f.yaw, y + 8.54, y + 8.30, { id: id + ':head', kind: 'lamp', walkable: false }));
          break;
        }
      }
      // Create bollards with the rest of the solid props, once per segment.
      // Stay outside junction approaches and leave a gap beside each door.
      if (s.width >= 9 && !elevated(s) && s.road.kind === 'road') {
        for (let distance = 3; distance < f.length - 2; distance += 10) for (const side of [-1, 1]) {
          const t = distance / f.length, offset = side * (s.width / 2 + .54);
          const x = s.a.x + (s.b.x - s.a.x) * t + f.nx * offset, z = s.a.z + (s.b.z - s.a.z) * t + f.nz * offset;
          const shoulder = s.a.y + (s.b.y - s.a.y) * t - (s.crossSlope ?? 0) * offset - .12;
          const y = Math.max(terrainHeight(x, z), shoulder);
          if (isWater(x, z) || onOtherStreet(x, y, z, s, 25) || furnitureBlocked(x, z, false)) continue;
          if (blocksWalk(x, y, z, .13, .88)) continue;
          if (this.reserved.some(p => Math.hypot(x - p.x, z - p.z) < 6)) continue;
          const nearby = p => Math.abs(p.x - x) < 1.2 && Math.abs(p.z - z) < 1.2;
          if (trees.some(nearby) || props.some(nearby)) continue;
          const id = `bollard:${s.road.id}:${order}:${side}:${distance}`, w = .17, h = .88;
          props.push({ id, x, y, z, w, h, kind: 'bollard', yaw: f.yaw });
          colliders.push(orientedBox(x, z, w, w, f.yaw, y + h, y, { id, kind: 'bollard', walkable: false }));
        }
      }
    }
    // Overhangs have their own shallow solids. Keeping them separate from
    // the supports leaves the space underneath open to pedestrians.
    const caps = [];
    for (const p of infrastructure) {
      let cap;
      if (p.kind === 'pier' && p.w > 1) cap = orientedBox(p.x, p.z, 9, 2.4, p.yaw, p.maxY + .4, p.maxY - .2, { kind: 'pier-cap', walkable: false });
      if (p.kind === 'kiosk') cap = orientedBox(p.x - .5, p.z, p.w + 2, p.d + .6, 0, p.maxY + .28, p.maxY, { kind: 'kiosk-roof' });
      if (cap) {
        cap.y = (cap.minY + cap.maxY) / 2;
        cap.h = cap.maxY - cap.minY;
        caps.push(cap);
      }
    }
    infrastructure.push(...caps); colliders.push(...caps);
    const planting = pocketVegetation({ minX, minZ, maxX, maxZ, plan: this.plan, lots, anchors: this.anchors,
      reserved: this.reserved, infrastructure: this.infrastructureIndex });
    trees.push(...planting.trees); shrubs.push(...planting.shrubs); features.push(...planting.beds);
    colliders.push(...planting.trees.flatMap(treeColliders));
    // Furnish clear stretches only after locating doors, trees, lamps,
    // bollards and pedestrian paths. Keep clear of the opening camera too.
    const occupied = new SpatialGrid(colliders, 16);
    for (const { s, f, order, freight } of footways) {
      furnishSegment(s, f, order, freight, p => {
        const { x, z, w, d } = p;
        if (isWater(x, z) || Math.hypot(x - PROMENADE.x, z - PROMENADE.z) < 4 ||
          this.reserved.some(site => Math.hypot(site.x - x, site.z - z) < 7)) return false;
        const y = p.y = terrainHeight(x, z) - .035;
        if (onOtherStreet(x, y, z, s, 10)) return false;
        const radius = Math.hypot(w, d) / 2;
        for (const side of [-1, 0, 1]) {
          const q = localPoint(p, side * w / 3, 0);
          if (blocksWalk(q.x, y, q.z, Math.hypot(w / 6, d / 2) + .12, 1.2)) return false;
          if (furnitureBlocked(q.x, q.z, false) || Math.abs(terrainHeight(q.x, q.z) - .035 - y) > .06) return false;
        }
        if (infrastructureIntersections({ ...p, h: 1.1, y: y + .67 }, this.infrastructureIndex).length) return false;
        const shape = orientedBox(x, z, w + .36, d + .36, p.yaw);
        return !occupied.near(x, z, radius + 1).some(q =>
          !q.supportOnly && q.minY < y + 1.4 && q.maxY > y && lotsOverlap(shape, q));
      }, p => {
        const solids = furnitureSolids(p);
        props.push(p); colliders.push(...solids);
        for (const solid of solids) occupied.add(solid);
      });
    }
    const block = { bx, bz, buildings, trees, shrubs, props, features, colliders, infrastructure };
    this.#colliderIndex.set(block, occupied);
    this.blocks.set(key, block); this.generated++;
    while (this.blocks.size > CACHE_LIMIT) this.blocks.delete(this.blocks.keys().next().value);
    return block;
  }
  area(minX, minZ, maxX, maxZ) {
    const blocks = [];
    for (let x = Math.floor((minX - 42) / BLOCK_SIZE); x <= Math.floor((maxX + 42) / BLOCK_SIZE); x++) for (let z = Math.floor((minZ - 42) / BLOCK_SIZE); z <= Math.floor((maxZ + 42) / BLOCK_SIZE); z++) {
      if (Math.abs(x * BLOCK_SIZE) < WORLD_LIMIT + BLOCK_SIZE && Math.abs(z * BLOCK_SIZE) < WORLD_LIMIT + BLOCK_SIZE) blocks.push(this.block(x, z));
    }
    return blocks;
  }
  buildingsNear(x, z, radius = 1) {
    return this.area(x - radius, z - radius, x + radius, z + radius).flatMap(block => block.buildings.filter(p =>
      p.box.minX - radius <= x && p.box.maxX + radius >= x && p.box.minZ - radius <= z && p.box.maxZ + radius >= z));
  }
  collidersIn(minX, minZ, maxX, maxZ) {
    return this.area(minX, minZ, maxX, maxZ).flatMap(block =>
      this.#colliderIndex.get(block).query(minX, minZ, maxX, maxZ));
  }
}

/** One triangulated terrain surface, sampled identically by walking physics. */
export function createVerticalGroundGeometry() {
  const span = Math.ceil((WORLD_LIMIT + 128 * CITY_SCALE) / TERRAIN_GRID) * TERRAIN_GRID, count = span * 2 / TERRAIN_GRID;
  const positions = [], vertexColors = [], uv = [], indices = [], color = new THREE.Color();
  for (let z = 0; z <= count; z++) for (let x = 0; x <= count; x++) {
    const px = -span + x * TERRAIN_GRID, pz = -span + z * TERRAIN_GRID;
    positions.push(px, terrainHeight(px, pz) - .035, pz); uv.push(px / 8, pz / 8);
    const district = districtAt(px, pz), style = districtStyle(district);
    color.setHex(style.freight ? 0x87878a : district.id.includes('shadow') ? 0x927d78 : district.id.includes('south') ? 0xb79979 : 0xb7aba0);
    vertexColors.push(color.r, color.g, color.b);
  }
  for (let z = 0; z < count; z++) for (let x = 0; x < count; x++) {
    const a = z * (count + 1) + x, b = a + 1, c = a + count + 1, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(vertexColors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geometry.setIndex(indices); geometry.computeVertexNormals();
  geometry.computeBoundingBox(); geometry.computeBoundingSphere(); return geometry;
}

function industrialWallMaterial() {
  const width = 256, height = 128, data = new Uint8Array(width * height * 4);
  const orm = new Uint8Array(width * height * 4), norm = new Uint8Array(width * height * 4);
  const heights = new Float32Array(width * height);
  // One shared 8 x 6 metre tile: two structural bays with panel joints,
  // clerestory glazing and louvres. Even the shortest warehouse gets a full bay.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const bayX = x % 128, panelY = y % 64;
    const shade = 178 + (Math.floor(x / 32) * 3 + Math.floor(y / 32) * 5) % 11;
    let rgb = [shade, shade + 3, shade + 4], rough = 158, metal = 110, h = 0.65 + Math.sin(x * 0.785) * 0.05;
    if (x % 32 < 2) { rgb = [154, 161, 163]; rough = 132; metal = 140; h = 0.8; }
    if (bayX < 4 || panelY < 2) { rgb = [111, 125, 132]; rough = 180; metal = 80; h = 0.38; }
    if (bayX >= 13 && bayX < 115 && y >= 89 && y < 117) {
      const frame = bayX < 17 || bayX >= 111 || y < 92 || y >= 114 || (bayX - 13) % 26 < 3;
      rgb = frame ? [93, 110, 118] : [123, 154, 161];
      rough = frame ? 105 : 28; metal = frame ? 165 : 95; h = frame ? 0.85 : 0.16;
    }
    if (bayX >= 82 && bayX < 111 && y >= 30 && y < 47) {
      const slat = y % 4 < 2;
      rgb = slat ? [90, 105, 112] : [141, 150, 151];
      rough = 140; metal = 135; h = slat ? 0.35 : 0.78;
    }
    const at = (y * width + x) * 4;
    data.set([...rgb, 255], at);
    orm.set([255, rough, metal, 255], at);
    heights[y * width + x] = h;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const xm = (x - 1 + width) % width, xp = (x + 1) % width, ym = (y - 1 + height) % height, yp = (y + 1) % height;
    const dx = (heights[y * width + xp] - heights[y * width + xm]) * 2.0;
    const dy = (heights[yp * width + x] - heights[ym * width + x]) * 2.0;
    const inv = 1 / Math.hypot(dx, dy, 1);
    const at = (y * width + x) * 4;
    norm[at] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
    norm[at + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
    norm[at + 2] = Math.round((inv * 0.5 + 0.5) * 255);
    norm[at + 3] = 255;
  }
  const makeTex = (buf, name, srgb) => {
    const t = new THREE.DataTexture(buf, width, height); t.name = name;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
  };
  const ormMap = makeTex(orm, 'industrial-wall-orm', false), normalMap = makeTex(norm, 'industrial-wall-normal', false);
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, map: makeTex(data, 'industrial-wall-panels', true),
    roughnessMap: ormMap, metalnessMap: ormMap, normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 1, metalness: 1, envMapIntensity: 1.15,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = `attribute vec2 facadeSpan;
      varying vec3 vIndWorld;
      varying float vIndLocalY;
      ${shader.vertexShader}`
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vIndLocalY = position.y + 0.5;
        #ifdef USE_INSTANCING
          float wallWidth = dot(facadeSpan, vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz)));
          float wallH = length(instanceMatrix[1].xyz);
          vIndLocalY *= wallH;
          // Fit complete panel bays, leaving a blank apron below the eaves.
          float panelWidth = 3.3 + 1.6 * fract(wallH * 17.21);
          vec2 indScale = vec2(max(1.0, floor(wallWidth / panelWidth + 0.5)) * 0.5,
            max(1.0, floor(wallH / 6.0 + 0.5)));
          vMapUv *= indScale;
          #ifdef USE_ROUGHNESSMAP
            vRoughnessMapUv *= indScale;
          #endif
          #ifdef USE_METALNESSMAP
            vMetalnessMapUv *= indScale;
          #endif
          #ifdef USE_NORMALMAP
            vNormalMapUv *= indScale;
          #endif
        #endif`)
      .replace('#include <project_vertex>', `
        vec4 _indW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          _indW = instanceMatrix * _indW;
        #endif
        vIndWorld = (modelMatrix * _indW).xyz;
        #include <project_vertex>`);
    shader.fragmentShader = `varying vec3 vIndWorld;
      varying float vIndLocalY;
      float indHash(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.5); return fract(p.x * p.y); }
      float indNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(indHash(i), indHash(i + vec2(1.0, 0.0)), f.x), mix(indHash(i + vec2(0.0, 1.0)), indHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      ${shader.fragmentShader}`
      .replace('#include <map_fragment>', `#include <map_fragment>
        float indMacro = 0.86 + 0.24 * indNoise(vIndWorld.xz * 0.07 + vec2(vIndWorld.y * 0.04, 2.3));
        float rustStreak = indNoise(vec2(vIndWorld.x * 0.6 + vIndWorld.z * 0.6, vIndWorld.y * 0.14));
        float rustPatch = smoothstep(0.60, 0.86, indNoise(vIndWorld.xz * 0.19 + vec2(vIndWorld.y * 0.12, 7.1))) * rustStreak;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 0.72, 0.54), rustPatch * 0.45);
        diffuseColor.rgb *= mix(vec3(0.34, 0.42, 0.47), vec3(1.0), smoothstep(2.14, 2.19, vIndLocalY));
        diffuseColor.rgb *= indMacro * (1.0 - 0.36 * exp(-max(vIndLocalY, 0.0) * 1.9));`);
  };
  material.customProgramCacheKey = () => 'industrial-wall-metres-v5';
  return material;
}

function palette({ advert, lettering }) {
  const materials = {
    advert, lettering,
    facade: createFacadeMaterial(),
    canvas: canvasMaterial(),
    industrial: industrialWallMaterial(),
    stone: createConcreteMaterial(),
    metal: createMetalMaterial(),
    glass: createGlassMaterial(),
    glazing: new THREE.MeshStandardMaterial({ roughness: .12, metalness: .21, transparent: true, opacity: .14, depthWrite: false }),
    foliage: createFoliageMaterial(),
    contact: new THREE.MeshBasicMaterial({ map: softShadowTexture(), opacity: .62, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    bark: createBarkMaterial(),
    glow: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    lampPool: createLampPoolMaterial(),
    lampHalo: createLampHaloMaterial(),
    road: createRoadMaterial(),
    paint: createRoadPaintMaterial(),
  };
  for (const [name, mat] of Object.entries(materials)) mat.name = `vertical-${name}`;
  return materials;
}

export function createVerticalCity(scene, stream, reservedWorldObjects = []) {
  const street = streetMaterials();
  const masterPlan = createMasterPlan(), metropolis = new VerticalMetropolis(masterPlan, reservedWorldObjects), mats = palette(street), terrain = createTerrainMaterials({ vertexColors: true });
  const buildingSigns = createBuildingSignMaterial(), interiorClip = interiorClipUniforms(), viewCutaway = viewCutawayUniforms();
  for (const material of [mats.facade, mats.industrial, mats.stone, mats.metal, mats.glass, mats.glazing, mats.canvas, mats.advert]) patchInteriorClip(material, interiorClip);
  const openings = createWindowOpenings();
  openings.patch(mats.facade);
  openings.patch(mats.industrial);
  // Buildings, their fittings and signs open up between the camera and the player.
  for (const material of [mats.facade, mats.industrial, mats.stone, mats.metal, mats.glass, mats.glazing, mats.canvas, mats.advert, mats.lettering, mats.glow, buildingSigns]) patchViewCutaway(material, viewCutaway);
  terrain.grass.vertexColors = false;
  terrain.grass.transparent = true;
  terrain.grass.depthWrite = false;
  // Pedestrian structures reuse the existing paving map on their actual slab,
  // keeping texture scale stable without adding a second coplanar top surface.
  const pedestrianPaving = terrain.paving.clone(); pedestrianPaving.name = 'vertical-pedestrian-paving';
  pedestrianPaving.vertexColors = false; pedestrianPaving.color.setHex(0xae9580);
  pedestrianPaving.userData.wetnessUniform = terrain.paving.userData.wetnessUniform;
  pedestrianPaving.onBeforeCompile = terrain.paving.onBeforeCompile;
  pedestrianPaving.customProgramCacheKey = terrain.paving.customProgramCacheKey;
  const spill = streetLighting(), shade = createCityShade();
  shade.patch(terrain.paving, terrain.grass.map);
  for (const m of [terrain.grass, mats.road, mats.paint]) shade.patch(m);
  for (const m of [mats.facade, mats.metal, mats.stone, mats.road, mats.bark, mats.foliage, terrain.paving, pedestrianPaving]) spill.patch(m);
  const ground = new THREE.Mesh(createVerticalGroundGeometry(), terrain.paving); ground.name = 'Afterlight continuous terrain';
  ground.receiveShadow = true; ground.userData.resident = true; ground.matrixAutoUpdate = false; scene.add(ground);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_LIMIT * 2 + 500, WORLD_LIMIT * 2 + 500), createWaterMaterial());
  water.name = 'Blackwater Bay'; water.rotation.x = -Math.PI / 2; water.position.y = WATER_LEVEL; water.userData.resident = true; scene.add(water);
  const signs = [], supportCache = new WeakMap();
  function supportCollider(s) {
    if (supportCache.has(s)) return supportCache.get(s);
    const box = s.a ? { ...s, supportOnly: true, walkable: true, slabThickness: .65, minY: s.minY ?? Math.min(s.a.y, s.b.y) - .65, maxY: s.maxY ?? Math.max(s.a.y, s.b.y) } :
      { ...s, x: s.x, z: s.z, w: s.width ?? s.w, d: s.depth ?? s.d, yaw: 0, supportOnly: true, walkable: true, minY: s.y - .65, maxY: s.y };
    supportCache.set(s, box); return box;
  }
  // Colliders other layers place in the city (traffic signal poles), as query functions.
  const attached = new Set();
  const spatial = {
    query(minX, minZ, maxX, maxZ) {
      const supports = masterPlan.supportIndex?.query(minX, minZ, maxX, maxZ) ?? [];
      const boxes = metropolis.collidersIn(minX, minZ, maxX, maxZ).concat(masterPlan.roadIndex.query(minX, minZ, maxX, maxZ).map(supportCollider), supports.map(supportCollider));
      for (const query of attached) boxes.push(...query(minX, minZ, maxX, maxZ));
      return boxes;
    },
    /** Add colliders from `query(minX, minZ, maxX, maxZ)` to every query; returns a function that removes them. */
    attach(query) { attached.add(query); return () => attached.delete(query); },
    near(x, z, radius = 8) { return this.query(x - radius, z - radius, x + radius, z + radius); },
    along(origin, direction, distance) { const x = origin.x + direction.x * distance, z = origin.z + direction.z * distance; return this.query(Math.min(origin.x, x) - .5, Math.min(origin.z, z) - .5, Math.max(origin.x, x) + .5, Math.max(origin.z, z) + .5); },
  };
  function buildBuilding(p, add, lights, shadeBodies) {
    const design = buildingDesign(p), volumes = buildingVolumes(p, design);
    const hslSeed = hash(`${p.id}:hsl`);
    const dh = (((hslSeed & 255) / 255) - 0.5) * 0.055;
    const ds = ((((hslSeed >> 8) & 255) / 255) - 0.5) * 0.15;
    const dl = ((((hslSeed >> 16) & 255) / 255) - 0.5) * 0.13;
    const tintColor = new THREE.Color(design.color).lerp(new THREE.Color(p.tint), .08).offsetHSL(dh, ds, dl);
    const tint = tintColor.getHex();
    const shaft = tintColor.clone().lerp(new THREE.Color([0x485963, 0xded8c5, 0x527476, 0x91725b][design.crownStyle]), .58).getHex();
    const baseTint = new THREE.Color(colors.concrete).lerp(new THREE.Color(design.trim), .28).getHex();
    const part = (piece, detail = false) => {
      const point = localPoint(p, piece.x, piece.z);
      const rect = piece.mat === 'facade' ? facadeUV(design.surface, design.windowLighting) : null;
      const glassPanel = piece.shape === 'storefrontGlass' || piece.shape === 'balconyGlass';
      add(glassPanel ? mats.glazing : mats[piece.mat], point.x, p.y + piece.y, point.z, piece.w, piece.h, piece.d, p.yaw + (piece.yaw ?? 0),
        piece.tint ?? tint, detail, piece.shape ?? 'box', 0, 0, rect,
        rect ? design.windowSeed : null, rect ? facadeGrid(piece, design) : null);
    };
    const base = p.foundation;
    part({ mat: 'stone', x: 0, z: 0, y: (base.minY + base.maxY) / 2 - p.y, w: base.w,
      h: base.maxY - base.minY, d: base.d, tint: baseTint, shape: footprintShape(base.footprint) });
    for (const volume of volumes) {
      if (volume.mat === 'facade' && volume !== volumes[0]) part({ ...volume, tint: shaft });
      else part(volume);
      if (volume.cap) {
        const { x, z, w, d, shape, h, y } = volume;
        shadeBodies.push({ ...localPoint(p, x, z), w, d, shape, yaw: p.yaw, bottom: y - h / 2, h: h + .5,
          freight: volume.mat === 'industrial' });
        part({ ...volume, mat: 'stone', y: volume.y + volume.h / 2 + .25, h: .5, tint: design.trim });
      }
      if (volume.planter) {
        part({ ...volume, mat: 'foliage', shape: 'crown', y: volume.y + volume.h / 2 + .37,
          w: volume.w * .57, h: .62, d: volume.d * .56, tint: 0x799660 });
        part({ ...volume, mat: 'foliage', shape: 'terraceGarden', y: volume.y + volume.h / 2,
          z: volume.z + volume.d * .36, h: 1.28, d: volume.d * .62, tint: 0x99bf83 }, true);
      }
    }
    const details = buildingDetails(p, design, volumes);
    for (const piece of details) part(piece, piece.detail);
    dressFrontage(p, design, volumes[0], details, metropolis.infrastructureIndex, { materials: mats, add, lights });
    for (const s of p.steps ?? []) add(mats.stone, s.x, (s.minY + s.maxY) / 2, s.z, s.w, s.maxY - s.minY, s.d, s.yaw, 0x7d8a8c, false);
    const sign = p.sign;
    add(mats.stone, sign.x - Math.sin(sign.yaw) * .13, sign.y, sign.z - Math.cos(sign.yaw) * .13, sign.w + .24, sign.h + .2, .18, sign.yaw, colors.dark, false);
    add(buildingSigns, sign.x, sign.y, sign.z, sign.w, sign.h, 1, sign.yaw, undefined, false, 'plane', 0, 0, sign.uv);
  }
  function buildRoad(s, add, shadeBodies) {
    const f = roadFrame(s); if (f.flatLength < .01) return;
    const roll = -Math.atan(s.crossSlope ?? 0), high = elevated(s);
    if (!high) shadeBodies.push({ x: f.x, z: f.z, yaw: f.yaw, w: s.width + 12, d: f.flatLength + 3 });
    // Curved segments overlap far enough for the outside driving lane to stay
    // on the deck. Metadata specifies horizontal extension at each endpoint.
    for (const solid of roadSolidRecipes(s)) {
      const deck = solid.kind === 'road-deck';
      add(deck ? mats.stone : mats.road, solid.x, solid.y, solid.z, solid.w, solid.h, solid.d, solid.yaw, deck ? 0x667b82 : undefined, false, 'box', solid.pitch, solid.roll);
      // Box girders follow the same bank and grade as the carriageway.
      // All the bands stay within the slab's vertical clearance.
      if (deck && high) for (const side of [-1, 1]) {
        const offset = side * solid.w / 2, x = f.x + f.nx * offset, z = f.z + f.nz * offset;
        const y = solid.y - (s.crossSlope ?? 0) * offset;
        add(mats.metal, x, y, z, .15, solid.h * .97, solid.d, f.yaw, 0x253742, false, 'box', f.pitch, roll);
        add(mats.metal, x, y + solid.h * .35, z, .29, .13, solid.d, f.yaw, 0xa49176, false, 'box', f.pitch, roll);
        add(mats.glow, x, y - solid.h * .26, z, .18, .055, f.length * .88, f.yaw, 0xfbb36d, false, 'box', f.pitch, roll);
      }
    }
    const crossings = masterPlan.roadIndex.query(f.x - 18, f.z - 18, f.x + 18, f.z + 18);
    const clearMark = p => !crossings.some(q => {
      if (q.road === s.road) return false;
      const qf = roadFrame(q); if (Math.abs(Math.cos(qf.yaw - f.yaw)) > .9 || Math.abs(qf.y - p.y) > 1.5) return false;
      const dx = q.b.x - q.a.x, dz = q.b.z - q.a.z, t = Math.max(0, Math.min(1, ((p.x - q.a.x) * dx + (p.z - q.a.z) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(p.x - q.a.x - dx * t, p.z - q.a.z - dz * t) < q.width / 2 + 2;
    });
    // Segments vary in length. Divide each into complete runs so the kerb
    // and road paint meet at joints, then break both at crossings.
    if (s.width >= 7) {
      const count = Math.ceil(f.length / 2.5), span = f.length / count;
      for (let i = 0; i < count; i++) {
        const t = (i + .5) / count;
        const p = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t, z: s.a.z + (s.b.z - s.a.z) * t };
        if (!clearMark(p)) continue;
        for (const side of [-1, 1]) {
          const edge = side * s.width / 2, y = p.y - (s.crossSlope ?? 0) * edge;
          const border = (mat, inset, dy, w, h, d, tint) => {
            const offset = edge - side * inset;
            add(mat, p.x + f.nx * offset, y + dy, p.z + f.nz * offset, w, h, d, f.yaw, tint, true, 'box', f.pitch, roll);
          };
          border(mats.paint, .27, .018, .105, .008, span - .01, s.width < 9 ? 0xcfc5ab : 0xe0a641);
          if (!high) {
            border(mats.stone, -.14, -.075, .28, .23, span - .025, i % 3 ? 0xb8aea0 : 0x9e9990);
            border(mats.metal, -.32, -.035, .08, .102, span - .008, 0x584637);
            if (i === 1 && span > 1) {
              // A slotted storm drain, flush against the edge of the lane.
              border(mats.metal, .146, .023, .265, .014, .788, 0x222c33);
              for (let k=-5; k<=5; k++) {
                add(mats.metal, p.x+f.nx*(edge-side*.145)+Math.sin(f.yaw)*k*.069,
                  y+.034-Math.sin(f.pitch)*k*.069, p.z+f.nz*(edge-side*.145)+Math.cos(f.yaw)*k*.069,
                  .238,.012,.028,f.yaw,0x818583,true,'box',f.pitch,roll);
              }
            }
            if (i % 2 === 0) border(mats.glow,-.135,.046,.069,.012,.18,0xffc083);
          }
        }
      }
    }
    for (let distance = 3; distance < f.length - 2; distance += 10) {
      const t = distance / f.length, p = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t, z: s.a.z + (s.b.z - s.a.z) * t };
      if (!clearMark(p)) continue;
      add(mats.paint, p.x, p.y + .035, p.z, .16, .012, 3.2, f.yaw, 0xe2e6e0, true, 'box', f.pitch, roll);
      if (s.width > 19) for (const side of [-1, 1]) {
        const offset = side * s.width * .25;
        add(mats.paint, p.x + f.nx * offset, p.y + .035 - (s.crossSlope ?? 0) * offset, p.z + f.nz * offset, .12, .012, 3.2, f.yaw, 0xe2e6e0, true, 'box', f.pitch, roll);
      }
    }
  }
  function buildSupport(s, add) {
    const slab = supportSolidRecipe(s);
    add(pedestrianPaving, slab.x, slab.y, slab.z, slab.w, slab.h, slab.d, slab.yaw ?? 0, undefined, false, 'box', slab.pitch ?? 0);
    if (s.kind === 'deck' || (!s.a && s.width && s.depth)) {
      for (const side of [-1, 1]) for (const yaw of [0, Math.PI / 2]) {
        const length = yaw ? s.depth : s.width, offset = side * (yaw ? s.width : s.depth) / 2;
        const x = s.x + Math.sin(yaw) * offset, z = s.z + Math.cos(yaw) * offset;
        add(mats.metal, x, s.y - .33, z, length, .61, .13, yaw, 0x353c41);
        add(mats.metal, x, s.y - .13, z, length, .16, .21, yaw, 0xb9936c);
        add(mats.glow, x, s.y - .49, z, length * .97, .056, .16, yaw, 0x93e5db);
      }
      for (let x = -s.width / 2 + 2; x < s.width / 2; x += 4) {
        add(mats.metal, s.x + x, s.y - .65, s.z, .34, .08, s.depth, 0, 0x273139, true);
        for (const side of [-1, 1]) add(mats.glow, s.x + x, s.y - .7, s.z + side * (s.depth / 2 - 2.4),
          .11, .025, 3, 0, 0xffd79c, true);
      }
    } else if (s.a && s.b) {
      const f = roadFrame(s);
      for (const side of [-1, 1]) add(mats.glow, f.x + side * f.nx * (s.width / 2 - .15), f.y + .025, f.z + side * f.nz * (s.width / 2 - .15), .09, .012, f.length, f.yaw, colors.cyan, false, 'box', f.pitch);
    }
  }
  function buildRail(p, add) {
    // The cap, lower panel and posts fit the original .95 m collision hull.
    const road = p.w > .2, base = road ? .45 : .18;
    const rail = (along, up, w, h, length, tint, detail = false) => {
      const z = Math.cos(p.pitch) * along + Math.sin(p.pitch) * up;
      const y = Math.cos(p.pitch) * up - Math.sin(p.pitch) * along;
      add(mats.metal, p.x + Math.sin(p.yaw) * z, p.y + y, p.z + Math.cos(p.yaw) * z,
        w, h, length, p.yaw, tint, detail, 'box', p.pitch);
    };
    rail(0, -.475 + base / 2, p.w, base, p.length, 0x43525c);
    rail(0, .413, p.w, .124, p.length, road ? 0xbfc4ba : 0xba9069);
    rail(0, .132, p.w * .4, .05, p.length, 0x708589, true);
    const count = Math.ceil(p.length / 2.2);
    for (let i = 0; i <= count; i++) rail((i / count - .5) * (p.length - .13), 0, p.w * .72, .85, .12, 0x37424a);
  }
  stream.populate = cell => {
    const lights = cell.streetLights = [], shadeBodies = cell.shadeBodies = [];
    const add = (mat, x, y, z, w, h, d, yaw = 0, tint, detail = false, shape = 'box', pitch = 0, roll = 0, uvRect = null, windowSeed = null, grid = null) =>
      stream.add(mat, x, y, z, w, h, d, yaw, tint, detail, shape, cell, pitch, roll, uvRect, windowSeed, grid);
    const contact = (p, w, d) => {
      const height = (x, z) => { const q = localPoint(p, x, z); return terrainHeight(q.x, q.z); };
      const pitch = Math.atan2(height(0, -d / 2) - height(0, d / 2), d);
      const roll = Math.atan2(height(w / 2, 0) - height(-w / 2, 0), w);
      add(mats.contact, p.x, height(0, 0) - .023, p.z, w, 1, d, p.yaw, undefined, true, 'groundPatch', pitch, roll);
    };
    for (const block of metropolis.area(cell.x, cell.z, cell.x + CHUNK_SIZE, cell.z + CHUNK_SIZE)) {
      for (const p of block.buildings) if (inCell(p, cell)) buildBuilding(p, add, lights, shadeBodies);
      for (const p of block.trees) if (inCell(p, cell)) for (const part of treeParts(p)) {
        const mat = part.shape.endsWith('Trunk') ? mats.bark
          : part.shape === 'box' || part.shape === 'circle' ? mats.stone : mats.foliage;
        add(mat, part.x, part.y, part.z, part.w, part.h, part.d, part.yaw ?? 0, part.tint, part.detail, part.shape, part.pitch ?? 0, part.roll ?? 0);
        if (p.source === 'street' && part.shape.endsWith('Trunk')) {
          contact(p, 2.62, 2.62);
          if (p.festoon) festoon(part, treeParts(p.festoon)[0], mats, add, lights);
          add(mats.glow,p.x,p.y+.342,p.z,1.067,.033,1.067,0,0xffbe75,true,'circle');
          for (let i=0; i<3; i++) {
            const turn = i * 2.094 + part.yaw;
            add(mats.foliage,p.x+Math.sin(turn)*.246,p.y+.48,p.z+Math.cos(turn)*.246,.51,.65,.52,turn,0xbadb8c,true,'terraceGarden');
          }
          lights.push({ x:p.x,y:p.y,z:p.z,tint:0xffbb74,radius:2.16,power:.47 });
        }
      }
      for (const p of block.shrubs) if (inCell(p, cell)) for (const part of shrubParts(p)) {
        add(mats.foliage, part.x, part.y, part.z, part.w, part.h, part.d, part.yaw ?? 0, part.tint, part.detail, part.shape, part.pitch ?? 0, part.roll ?? 0);
      }
      for (const p of block.features) if (inCell(p, cell)) {
        add(terrain.grass, p.x, p.y, p.z, p.w, p.h, p.d, 0, p.tint, false, p.shape, p.pitch, p.roll);
      }
      for (const p of block.props) if (inCell(p, cell)) {
        contact(p, (p.w ?? .32) * 1.45 + .84, (p.d ?? p.w ?? .32) * 1.45 + .84);
        if (p.kind === 'lamp') {
          lights.push({ x: p.x, y: p.y, z: p.z, tint: 0xffdcac, radius: 7, power: .48 });
          add(mats.metal, p.x, p.y, p.z, 1, 1, 1, p.yaw, colors.dark, true, 'lampBody');
          add(mats.glow, p.x, p.y, p.z, 1, 1, 1, p.yaw, 0xfff0d4, true, 'lampGlow');
          add(mats.lampPool, p.x, p.y + .05, p.z, 11, 11, 1, p.yaw, undefined, true, 'plane', -Math.PI / 2);
          // Crossed soft atmospheric mist planes around the luminaire head (visible at dusk & night rain)
          const hx = p.x - Math.sin(p.yaw) * 0.55, hz = p.z - Math.cos(p.yaw) * 0.55;
          add(mats.lampHalo, hx, p.y + 8.18, hz, 3.6, 3.6, 1, p.yaw, undefined, true, 'plane');
          add(mats.lampHalo, hx, p.y + 8.18, hz, 3.6, 3.6, 1, p.yaw + Math.PI / 2, undefined, true, 'plane');
        } else if (p.kind === 'bollard') {
          add(mats.metal, p.x, p.y + p.h / 2, p.z, p.w, p.h, p.w, p.yaw, 0x3b4d59, true, 'bollard');
          add(mats.glow, p.x, p.y + .755, p.z, .175, .048, .175, p.yaw, 0xffb25b, true, 'circle');
          add(mats.metal, p.x, p.y + .028, p.z, .28, .14, .28, p.yaw, 0x4e5659, true, 'circle');
        } else if (p.kind === 'cargo') {
          add(mats.stone, p.x, (p.minY + p.maxY) / 2, p.z, p.w, p.maxY - p.minY, p.d, p.yaw, p.tint, true);
          for (let i = -2; i <= 2; i++) {
            const rib = localPoint(p, i * 1.1, 1.26); add(mats.metal, rib.x, p.y + 1.25, rib.z, .06, 2.3, .04, p.yaw, colors.dark, true);
          }
        } else drawFurniture(p, mats, add, lights);
      }
      for (const p of block.infrastructure) if (inCell(p, cell)) {
        if (p.kind === 'embankment') add(mats.stone, p.x, p.y, p.z, p.w, p.h, p.length, p.yaw, 0x667b82, false, 'box', p.pitch, p.roll);
        else if (p.kind === 'pier' || p.kind === 'pier-cap') {
          add(mats.stone, p.x, p.y, p.z, p.w, p.h, p.d, p.yaw, 0x627984, false);
        } else if (p.kind === 'planter') {
          add(mats.stone, p.x, p.y, p.z, p.w, .7, p.d, 0, 0x5d7378, false);
          add(mats.foliage, p.x, p.maxY + .35, p.z, (p.w - .4) / 2, .425, (p.d - .4) / 2, 0, 0x567e67, false, 'crown');
          for (const side of [-1, 1]) add(mats.foliage, p.x, p.maxY + .47, p.z + side * p.d * .27,
            (p.w - .5) * .42, .55, p.d * .16, 0, side > 0 ? 0x79955e : 0x63876d, true, 'crown');
        } else if (p.kind === 'kiosk') {
          add(mats.stone, p.x, p.y, p.z, p.w, 3.2, p.d, 0, 0x435e68, false);
          add(mats.glass, p.x - p.w / 2 - .02, p.floor + 1.6, p.z, .06, 1.5, p.d * .72, 0, undefined, false);
        } else if (p.kind === 'kiosk-roof') {
          add(mats.metal, p.x, p.y, p.z, p.w, p.h, p.d, p.yaw, 0x9a8b83, false);
        } else if (p.kind === 'rail') buildRail(p, add);
      }
    }
    for (const s of masterPlan.roadIndex.query(cell.x - 48, cell.z - 48, cell.x + CHUNK_SIZE + 48, cell.z + CHUNK_SIZE + 48)) if (inCell(center(s), cell)) buildRoad(s, add, shadeBodies);
    for (const s of masterPlan.supports ?? []) {
      const p = s.a ? center(s) : s;
      if (inCell(p, cell)) buildSupport(s, add);
    }
  };
  const labels = metropolis.labels;
  if (typeof document !== 'undefined') {
    for (const p of labels) {
      const texture = signTexture(p.title, p.subtitle, '#8de1d7'), geometry = new THREE.PlaneGeometry(p.w, p.h), material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
      for (const side of [-1, 1]) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `Wayfinding ${p.id}`;
        mesh.position.set(p.x + Math.sin(p.yaw) * side * .02, p.y, p.z + Math.cos(p.yaw) * side * .02);
        mesh.rotation.y = p.yaw + (side < 0 ? Math.PI : 0); scene.add(mesh); signs.push(mesh); stream.capture([mesh]);
      }
    }
  }
  // Windows broken this session: drawn on the facades, open in the hulls.
  const windows = createWindowBreakage(scene, metropolis, { openings });
  patchViewCutaway(windows.mesh.material, viewCutaway);
  // Interiors: a building's context swaps its solid shell for walkable rooms.
  const interiorContextAt = (x, y, z) => {
    for (const p of metropolis.buildingsNear(x, z, 1)) {
      const context = interiorContext(cachedInteriorPlan(p), x, y, z);
      if (context) return context;
    }
    return null;
  };
  const planNear = (x, z) => metropolis.buildingsNear(x, z, 1).map(cachedInteriorPlan).find(Boolean) ?? null;
  // Everything this city put in the scene, and the materials and textures it made.
  function setAtmosphere(state) {
    if (!state) return;
    const wet = state.wetness ?? 0;
    const raining = state.rain ? 1.0 : 0.0;
    const sunPos = state.sunPosition ?? [-45, 85, 25];
    const sunLen = Math.hypot(sunPos[0], sunPos[1], sunPos[2]) || 1;
    const sx = sunPos[0] / sunLen, sy = sunPos[1] / sunLen, sz = sunPos[2] / sunLen;
    shade.setSun(sx, sy, sz, state.id === 'night' ? 0 : state.id === 'dusk' ? .77 : .89);
    if (mats.road.userData.wetnessUniform) mats.road.userData.wetnessUniform.value = wet;
    if (mats.road.userData.rainUniform) mats.road.userData.rainUniform.value = raining;
    terrain.paving.userData.wetnessUniform.value = wet;
    if (terrain.paving.userData.rainUniform) terrain.paving.userData.rainUniform.value = raining;
    if (mats.stone.userData.wetnessUniform) mats.stone.userData.wetnessUniform.value = wet;
    if (mats.bark.userData.wetnessUniform) mats.bark.userData.wetnessUniform.value = wet;
    if (mats.foliage.userData.wetnessUniform) mats.foliage.userData.wetnessUniform.value = wet;
    if (mats.foliage.userData.sunDirUniform) mats.foliage.userData.sunDirUniform.value.set(sx, sy, sz);
    if (mats.foliage.userData.sunColorUniform && state.sunColor) mats.foliage.userData.sunColorUniform.value.set(...state.sunColor);
    if (mats.foliage.userData.sunPowerUniform) mats.foliage.userData.sunPowerUniform.value = state.sunPower ?? 1.0;
    if (mats.facade.userData.skyHorizonUniform && state.horizon) mats.facade.userData.skyHorizonUniform.value.set(...state.horizon);
    if (mats.facade.userData.skyZenithUniform && state.zenith) mats.facade.userData.skyZenithUniform.value.set(...state.zenith);
    if (water.material.userData.sunDirUniform) water.material.userData.sunDirUniform.value.set(sx, sy, sz);
    if (water.material.userData.sunColorUniform && state.sunColor) water.material.userData.sunColorUniform.value.set(...state.sunColor);
    if (water.material.userData.sunPowerUniform) water.material.userData.sunPowerUniform.value = state.sunPower ?? 1.0;
    if (water.material.userData.horizonUniform && state.horizon) water.material.userData.horizonUniform.value.set(...state.horizon);
    if (water.material.userData.zenithUniform && state.zenith) water.material.userData.zenithUniform.value.set(...state.zenith);
    mats.advert.color.setScalar(state.rain ? 1.35 : 1.72);
    mats.glow.color.setScalar(1.85 + state.windowGlow * 1.75);
    mats.lettering.color.setScalar(2.15 + state.windowGlow);
    buildingSigns.color.setScalar(1.42);
    if (mats.facade.userData.windowGlowUniform) mats.facade.userData.windowGlowUniform.value = state.windowGlow ?? 0.3;
    mats.lampPool.opacity = state.lightPool ?? 0;
    mats.lampHalo.opacity = state.id === 'night' ? 0.56 : state.id === 'dusk' ? 0.24 : 0.0;
    spill.setStrength(state.id === 'daylight' ? .52 : state.id === 'dusk' ? 1.48 : 1.92);
  }
  function tick(dt) {
    if (water.material.userData.timeUniform) water.material.userData.timeUniform.value += dt;
    if (mats.foliage.userData.timeUniform) mats.foliage.userData.timeUniform.value += dt;
    if (mats.road.userData.timeUniform) mats.road.userData.timeUniform.value += dt;
    if (terrain.paving.userData.timeUniform) terrain.paving.userData.timeUniform.value += dt;
  }
  function dispose() {
    windows.dispose(); openings.dispose(); spill.dispose(); shade.dispose();
    scene.remove(ground, water, ...signs);
    const materials = new Set([...Object.values(mats), ...Object.values(terrain), pedestrianPaving, buildingSigns, water.material, ...signs.map(sign => sign.material)]);
    for (const geometry of new Set([ground.geometry, water.geometry, ...signs.map(sign => sign.geometry)])) geometry.dispose();
    const textures = new Set();
    for (const material of materials) {
      for (const key of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'alphaMap']) {
        if (material[key]) textures.add(material[key]);
      }
      material.dispose();
    }
    for (const texture of textures) texture.dispose();
  }
  return { ground, water, signs, dispose, setAtmosphere, tick, materials: mats, ready: street.ready, wayfinding: labels, spatial, metropolis, masterPlan,
    interiorContextAt, planNear, interiorClip, viewCutaway, windows, openings, spill, shade, spatialFor: context => context ? interiorSpatial(spatial, context, windows) : spatial,
    mapView: { x: SHOWCASE.x, z: SHOWCASE.z, span: 1200 * CITY_SCALE }, terrainHeight, surfaceHeight: masterPlan.surfaceHeight };
}
