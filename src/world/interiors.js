import * as THREE from 'three';
import { INTERIOR, cachedInteriorPlan, floorLights, floorOccupants, floorPlan, levelAt, levelY } from './interior-plan.js';
import { polygonCentroid } from './building-footprints.js';
import { toWorld } from './interior-physics.js';
import { orientedBox } from '../core/physics.js';
import { patchViewCutaway } from './view-cutaway.js';
import { interiorDetail, interiorGraphics } from './interior-detail.js';
import { furniturePiece } from './interior-furniture.js';
import { FINISH, FLOOR_FINISH, finishTexture, floorLightMap, surfaceMaterial, leafMaterial, actorLighting } from './interior-materials.js';

// Interior meshes are built on demand per floor, in building-local space.
// Vertex shading and a floor light map keep the scene light count fixed
// as rooms come and go.
const FLOOR = { living: 0xb8885d, studio: 0xb27d59, bedroom: 0x9e7556, bath: 0xb4c1c4, office: 0x5b6770, meeting: 0x535d68,
  lobby: 0xb3a494, shop: 0xc1b6a3, hall: 0x77796f, storage: 0x6d6f6a, landing: 0x96918a, stair: 0x8c8882, lift: 0x5c6670, void: 0x3b3d40, shaft: 0x3b3d40 };
const WALLS = [0xd9d2c3, 0xc6d3cb, 0xd6c5bf, 0xc4cbd8, 0xe0d5ba, 0xcdc1d6, 0xb9cbbf, 0xd8cbb3];
const PUBLIC_WALL = { lobby: 0xcfc6b4, landing: 0xc2bdb2, stair: 0xb9b4aa, lift: 0x9aa4ab, office: 0xd5d8d6, meeting: 0xc7cfd6, shop: 0xe2d9c6, hall: 0xa9aca4, storage: 0xa6a69d, shaft: 0x6a6c6c, void: 0x6a6c6c };
const color = new THREE.Color();
const rgb = hex => { color.setHex(hex); return [color.r, color.g, color.b]; };

// Grow only when necessary. Indexed quads keep the bevels and fittings in
// one floor batch without duplicating vertices or allocating a Mesh per part.
class Builder {
  constructor(y, capacity = 512) {
    this.y = y;
    this.offsetX = this.offsetZ = 0;
    this.count = this.indices = 0;
    this.reserve(capacity);
  }
  reserve(size) {
    const grow = (array, stride, Type = Float32Array) => {
      const next = new Type(size * stride);
      if (array) next.set(array);
      return next;
    };
    this.points = grow(this.points, 3);
    this.colors = grow(this.colors, 3);
    this.texcoords = grow(this.texcoords, 2);
    this.offsets = grow(this.offsets, 2);
    this.finishes = grow(this.finishes, 2);
    this.index = grow(this.index, 2, Uint32Array);
    this.capacity = size;
  }
  get position() { return this.points.subarray(0, this.count * 3); }
  get color() { return this.colors.subarray(0, this.count * 3); }
  get empty() { return !this.count; }
  vertex(x, y, z, color, u = 0, v = 0) {
    if (this.count === this.capacity) this.reserve(this.capacity * 2);
    const i = this.count++, a = i*3, b = i*2;
    this.index[this.indices++] = i;
    this.points[a] = x; this.points[a+1] = y; this.points[a+2] = z;
    this.colors[a] = color[0]; this.colors[a+1] = color[1]; this.colors[a+2] = color[2];
    this.texcoords[b] = u; this.texcoords[b+1] = v;
    this.finishes[b] = color[3] ?? 0; this.finishes[b+1] = y - this.y;
    this.offsets[b] = this.offsetX; this.offsets[b+1] = this.offsetZ;
  }
  quad(a, b, c, d, shade, n = [0, 1, 0], uv = null) {
    const i = this.count, flat = Math.abs(n[1]) > .5;
    const emit = (p, u, v) => this.vertex(p.x, p.y, p.z, shade(p, n),
      uv ? uv[u] : flat ? p.x : p.x * n[2] - p.z * n[0], uv ? uv[v] : flat ? p.z : p.y);
    emit(a,0,1); emit(b,2,1); emit(c,2,3);
    this.index[this.indices++] = i;
    this.index[this.indices++] = i + 2;
    emit(d,0,3);
  }
  box(x, y, z, w, h, d, yaw, shade) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (i, j, k) => ({ x:x+i*w/2*c+k*d/2*s, y:y+j*h/2, z:z-i*w/2*s+k*d/2*c });
    const a = at(-1,-1,1), b = at(1,-1,1), e = at(1,-1,-1), f = at(-1,-1,-1);
    const A = at(-1,1,1), B = at(1,1,1), E = at(1,1,-1), F = at(-1,1,-1);
    this.quad(a,b,B,A,shade,[s,0,c]);
    this.quad(e,f,F,E,shade,[-s,0,-c]);
    this.quad(b,e,E,B,shade,[c,0,-s]);
    this.quad(f,a,A,F,shade,[-c,0,s]);
    this.quad(A,B,E,F,shade,[0,1,0]);
    this.quad(f,e,b,a,shade,[0,-1,0]);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.position, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.color, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.texcoords.subarray(0, this.count*2), 2));
    g.setAttribute('trimOffset', new THREE.BufferAttribute(this.offsets.subarray(0, this.count*2), 2));
    g.setAttribute('finish', new THREE.BufferAttribute(this.finishes.subarray(0, this.count*2), 2));
    const index = this.index.subarray(0, this.indices);
    g.setIndex(new THREE.BufferAttribute(this.count < 65535 ? new Uint16Array(index) : index, 1));
    g.computeBoundingSphere();
    return g;
  }
}

function lighting(plan, floor) {
  const rooms = new Map(floor.rooms.map(r => [r.local, r])), zones = new Map(floor.template.zones.map(z => [z.id, z]));
  // The stair is lit too by the panel under the half-landing above it, which the next level hangs.
  const stair = floor.template.zones.find(z => z.kind === 'stair'), above = floor.level + 1 < plan.levels && stair ? floorLights(plan, floor.level + 1).filter(l => l.stair) : [];
  const lights = floorLights(plan, floor.level).concat(above.map(l => ({ ...l, zone: stair.id, room: stair.room }))).filter(l => rooms.get(l.room)?.lit);
  const smoothstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const byRoom = new Map(floor.rooms.map(r => [r.local, lights.filter(l => l.room === r.local)]));
  return (zoneId, albedo, finish = FINISH.paint) => {
    const zone = zones.get(zoneId), room = rooms.get(zone?.room), lit = room?.lit ?? true;
    const sources = byRoom.get(room?.local) ?? [];
    const office = ['office', 'hall', 'bath', 'meeting'].includes(zone?.kind);
    return (p, n = [0, 1, 0]) => {
      let warm = 0;
      for (const l of sources) {
        const dx = p.x - l.x, dz = p.z - l.z, dy = l.y - p.y;
        warm += 1 / (1 + (dx * dx + dz * dz + dy * dy * .34) * .33);
      }
      const edge = Math.min(p.y - floor.y, floor.ceiling - p.y);
      const crevice = Math.abs(n[1]) < .5 ? .68 + .32 * smoothstep(0, .55, edge) : 1;
      const side = .77 + .13 * n[0] + .1 * n[2];
      const face = (n[1] > .5 ? 1 : n[1] < -.5 ? .66 : side) * crevice;
      const base = lit ? .16 : .066, k = Math.min(1.12, warm) * .88;
      return [albedo[0] * (base + k) * face, albedo[1] * (base + .026 + k * (office ? .95 : .73)) * face,
        albedo[2] * (base + .067 + k * (office ? .94 : .50)) * face, finish];
    };
  };
}

function wallColor(plan, floor, zone) {
  const room = floor.rooms.find(r => r.local === zone?.room);
  if (!room) return PUBLIC_WALL.landing;
  if (room.unit) return WALLS[[...room.unit].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % WALLS.length];
  return PUBLIC_WALL[room.kind] ?? PUBLIC_WALL.landing;
}

// Fan triangulation from the centroid gives each zone a soft light gradient.
function polygonSurface(builder, polygon, y, down, shade) {
  const c = polygonCentroid(polygon), center = { x: c.x, y, z: c.z }, normal = [0, down ? -1 : 1, 0];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length], m = { x: (a.x + b.x) / 2, y, z: (a.z + b.z) / 2 };
    const pa = { x: a.x, y, z: a.z }, pb = { x: b.x, y, z: b.z };
    for (const [p, q] of [[pa, m], [m, pb]]) {
      const tri = down ? [center, q, p] : [center, p, q];
      for (const v of tri) builder.vertex(v.x, v.y, v.z, shade(v, normal), v.x, v.z);
    }
  });
}

// A vertical strip along a→b between distances t0..t1 and heights y0..y1,
// subdivided so baked light can vary along it. `offset` moves it sideways.
function strip(builder, a, b, t0, t1, y0, y1, shade, normal, offset = 0) {
  const length = Math.hypot(b.x - a.x, b.z - a.z), ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
  const steps = Math.max(1, Math.ceil((t1 - t0) / 1.6)), rows = y1 - y0 > 1.6 ? 2 : 1;
  const at = (t, y) => ({ x: a.x + ux * t - uz * offset, y, z: a.z + uz * t + ux * offset });
  for (let i = 0; i < steps; i++) for (let j = 0; j < rows; j++) {
    const ta = t0 + (t1 - t0) * i / steps, tb = t0 + (t1 - t0) * (i + 1) / steps;
    const ya = y0 + (y1 - y0) * j / rows, yb = y0 + (y1 - y0) * (j + 1) / rows;
    builder.quad(at(ta, ya), at(tb, ya), at(tb, yb), at(ta, yb), p => shade(p, normal), normal);
  }
}

// Jagged teeth of glass left round a broken pane's frame, pointing inward.
function shards(builder, corner, along, up, width, height, seed) {
  let n = seed >>> 0;
  const random = () => (n = Math.imul(n ^ n >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0) / 4294967296;
  const at = (s, t) => ({ x: corner.x + along.x * s + up.x * t, y: corner.y + up.y * t, z: corner.z + along.z * s + up.z * t });
  const edges = [[[0, 0], [1, 0], [0, 1]], [[1, 0], [1, 1], [-1, 0]], [[1, 1], [0, 1], [0, -1]], [[0, 1], [0, 0], [1, 0]]];
  for (const [[s0, t0], [s1, t1], [is, it]] of edges) {
    const span = Math.hypot((s1 - s0) * width, (t1 - t0) * height), teeth = Math.max(2, Math.ceil(span / .22));
    for (let k = 0; k < teeth; k++) {
      if (random() < .3) continue;
      const a = k / teeth, b = (k + 1) / teeth, m = (a + b) / 2, reach = .05 + random() * .2;
      const point = f => [(s0 + (s1 - s0) * f) * width, (t0 + (t1 - t0) * f) * height];
      const [ax, ay] = point(a), [bx, by] = point(b), [mx, my] = point(m + (random() - .5) * .4 / teeth);
      for (const q of [at(ax, ay), at(bx, by), at(mx + is * reach, my + it * reach)]) builder.vertex(q.x, q.y, q.z, [1, 1, 1]);
    }
  }
}

// One floor's static geometry plus its door leaves and glazing. `broken` holds
// the building's broken panes (key → pieces); they lose their glass.
export function buildFloor(plan, level, broken = new Map()) {
  const floor = floorPlan(plan, level), t = floor.template, y = floor.y, top = level >= plan.levels - 1 ? plan.top : levelY(plan, level + 1);
  const shadeFor = lighting(plan, floor), zones = new Map(t.zones.map(z => [z.id, z]));
  const surfaces = new Builder(y, 32768), fixtures = new Builder(y, 2048), glass = new Builder(y), shattered = new Builder(y), graphics = new Builder(y), doors = [];
  const detail = interiorDetail(plan, floor, surfaces, fixtures, graphics, shadeFor);
  const stairZone = t.zones.find(z => z.kind === 'stair');
  for (const zone of t.zones) {
    if (zone !== stairZone || level === 0) polygonSurface(surfaces, zone.polygon, y + .002, false, shadeFor(zone.id, rgb(FLOOR[zone.kind] ?? 0x888888), FLOOR_FINISH[zone.kind]));
    if (zone !== stairZone || level >= plan.levels - 1) polygonSurface(surfaces, zone.polygon, floor.ceiling - .002, true, shadeFor(zone.id, rgb(0xe5dfd7), ['office', 'hall'].includes(zone.kind) ? FINISH.ceiling : FINISH.plaster));
  }
  // Slab edges around the stair well, seen from the flights.
  if (stairZone && level < plan.levels - 1) stairZone.polygon.forEach((a, i) => {
    const b = stairZone.polygon[(i + 1) % stairZone.polygon.length];
    strip(surfaces, a, b, 0, Math.hypot(b.x - a.x, b.z - a.z), floor.ceiling, top, shadeFor(stairZone.id, rgb(0xb8b3a8)), [0, 0, 1]);
  });
  for (const seg of t.perimeter) {
    const zone = zones.get(seg.zone), albedo = rgb(wallColor(plan, floor, zone)), shade = shadeFor(seg.zone, albedo, zone.kind === 'bath' ? FINISH.tile : FINISH.paint);
    const length = Math.hypot(seg.b.x - seg.a.x, seg.b.z - seg.a.z), normal = [-(seg.b.z - seg.a.z) / length, 0, (seg.b.x - seg.a.x) / length];
    const openings = [...seg.openings].sort((p, q) => p.from - q.from);
    detail.wall(seg.a, seg.b, zone, 1, 0, openings);
    let cursor = 0;
    for (const o of openings) {
      if (o.from > cursor) strip(surfaces, seg.a, seg.b, cursor, o.from, y, top, shade, normal);
      if (o.bottom > 0) strip(surfaces, seg.a, seg.b, o.from, o.to, y, y + o.bottom, shade, normal);
      strip(surfaces, seg.a, seg.b, o.from, o.to, y + o.top, top, shade, normal);
      // Reveals run out to the shell plane; windows get a faint pane.
      const reveal = shadeFor(seg.zone, albedo.map(v => v * .8)), depth = -INTERIOR.hull;
      const ux = (seg.b.x - seg.a.x) / length, uz = (seg.b.z - seg.a.z) / length;
      const p = (tt, yy, off) => ({ x: seg.a.x + ux * tt - uz * off, y: yy, z: seg.a.z + uz * tt + ux * off });
      for (const tt of [o.from, o.to]) surfaces.quad(p(tt, y + o.bottom, 0), p(tt, y + o.bottom, depth), p(tt, y + o.top, depth), p(tt, y + o.top, 0), q => reveal(q, normal));
      surfaces.quad(p(o.from, y + o.top, 0), p(o.to, y + o.top, 0), p(o.to, y + o.top, depth), p(o.from, y + o.top, depth), q => reveal(q, [0, -1, 0]));
      if (o.bottom > 0) surfaces.quad(p(o.from, y + o.bottom, 0), p(o.to, y + o.bottom, 0), p(o.to, y + o.bottom, depth), p(o.from, y + o.bottom, depth), q => reveal(q, [0, 1, 0]));
      if (o.window && o.pane && broken.has(`${o.pane}:${level}`)) {
        const corner = p(o.from, y + o.bottom, depth + .05);
        shards(shattered, corner, { x: ux, z: uz }, { x: 0, y: 1, z: 0 }, o.to - o.from, o.top - o.bottom, [...`${o.pane}:${level}`].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619), 2166136261));
      } else if (o.window) glass.quad(p(o.from, y + o.bottom, depth + .05), p(o.to, y + o.bottom, depth + .05), p(o.to, y + o.top, depth + .05), p(o.from, y + o.top, depth + .05), () => [1, 1, 1]);
      if (o.entrance) {
        const mid = (o.from + o.to) / 2, half = (o.to - o.from) / 2;
        for (const side of [-1, 1]) doors.push({ kind: 'entrance', x: seg.a.x + ux * (mid + side * half / 2) - uz * (depth / 2), z: seg.a.z + uz * (mid + side * half / 2) + ux * (depth / 2),
          ux: ux * side, uz: uz * side, w: half, h: o.top, travel: half * .95, y });
      }
      cursor = Math.max(cursor, o.to);
    }
    if (length > cursor) strip(surfaces, seg.a, seg.b, cursor, length, y, top, shade, normal);
  }
  for (const wall of t.walls) {
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.z - wall.a.z), ux = (wall.b.x - wall.a.x) / length, uz = (wall.b.z - wall.a.z) / length;
    const thick = wall.kind === 'core' ? .2 : INTERIOR.partition, left = [-uz, 0, ux], right = [uz, 0, -ux];
    // Each face takes the paint and light of the room it faces.
    const [za, zb] = wall.zones.map(id => zones.get(id));
    const probe = { x: (wall.a.x + wall.b.x) / 2 - uz * .2, z: (wall.a.z + wall.b.z) / 2 + ux * .2 };
    const leftZone = za && pointInZone(za, probe) ? za : zb, rightZone = leftZone === za ? zb : za;
    const faces = [[leftZone, left, thick / 2], [rightZone, right, -thick / 2]];
    const openings = [...wall.openings].sort((p, q) => p.from - q.from);
    detail.wall(wall.a, wall.b, leftZone, 1, thick / 2, openings);
    detail.wall(wall.a, wall.b, rightZone, -1, thick / 2, openings);
    // Match vertices across the lintel. A tall jamb meeting a shorter
    // strip halfway up its edge leaves hairline cracks above the door.
    const lintel = openings.length ? y + INTERIOR.door.height : top;
    const solid = (t0, t1, bottom) => {
      for (const [zone, normal, off] of faces) {
        const paint = shadeFor(zone?.id, rgb(wallColor(plan, floor, zone)), zone?.kind === 'bath' ? FINISH.tile : FINISH.paint);
        if (bottom < lintel) strip(surfaces, wall.a, wall.b, t0, t1, bottom, lintel, paint, normal, off);
        if (lintel < top) strip(surfaces, wall.a, wall.b, t0, t1, lintel, top, paint, normal, off);
      }
      for (const tt of [t0, t1]) {
        const end = tt === 0 || tt === length ? top : lintel;
        if (bottom >= end) continue;
        const p = off => ({ x: wall.a.x + ux * tt - uz * off, z: wall.a.z + uz * tt + ux * off });
        const pa = p(thick / 2), pb = p(-thick / 2), trim = shadeFor(leftZone?.id, rgb(0xcfcac0));
        surfaces.quad({ ...pa, y: bottom }, { ...pb, y: bottom }, { ...pb, y: end }, { ...pa, y: end }, q => trim(q, [ux, 0, uz]));
      }
    };
    let cursor = 0;
    for (const o of openings) {
      if (o.from > cursor) solid(cursor, o.from, y);
      solid(o.from, o.to, lintel);
      const door = t.doors.find(dd => dd.id === o.door);
      if (door) doors.push({ kind: door.kind, wall: wall.id, x: door.x, z: door.z, ux, uz, w: o.to - o.from, h: o.top, travel: (o.to - o.from) * .92, y });
      cursor = o.to;
    }
    if (length > cursor) solid(cursor, length, y);
  }
  if (plan.core) {
    const s = plan.core.stair, S = INTERIOR.stair, steps = Math.round(S.rise / .15), tread = S.run / steps;
    const stone = shadeFor(stairZone?.id, rgb(0x9d988f)), lane = l => (l.x0 + l.x1) / 2, width = s.up.x1 - s.up.x0;
    if (level < plan.levels - 1) {
      detail.stairDetails(s, stairZone.id, steps);
      for (let i = 0; i < steps; i++) {
        const upTop = y + (i + 1) * .15, downTop = y + S.rise + (i + 1) * .15;
        surfaces.box(lane(s.up), upTop - .2, s.near - (i + .5) * tread, width, .4, tread, 0, stone);
        surfaces.box(lane(s.down), downTop - .2, s.far + (i + .5) * tread, width, .4, tread, 0, stone);
      }
      surfaces.box((s.x0 + s.x1) / 2, y + S.rise - .15, (s.z0 + s.far) / 2, s.x1 - s.x0, .3, s.far - s.z0, 0, stone);
      surfaces.box((s.divider.x0 + s.divider.x1) / 2, (y + top) / 2, (s.far + s.near) / 2, s.divider.x1 - s.divider.x0, top - y, s.near - s.far, 0, shadeFor(stairZone?.id, rgb(0x535962), FINISH.marble));
    } else {
      surfaces.box((s.divider.x0 + s.divider.x1) / 2, y + .55, (s.far + s.near) / 2, s.divider.x1 - s.divider.x0, 1.1, s.near - s.far, 0, shadeFor(stairZone?.id, rgb(0x535962), FINISH.marble));
      surfaces.box(lane(s.up), y + 1.05, s.near - .05, width, .08, .1, 0, stone);
      for (const k of [-1, 0, 1]) surfaces.box(lane(s.up) + k * (width / 2 - .05), y + .5, s.near - .05, .05, 1, .05, 0, stone);
    }
    if (level === 0) surfaces.box(lane(s.down), y + INTERIOR.door.height / 2, s.near - .05, width, INTERIOR.door.height, .1, 0, shadeFor(stairZone?.id, rgb(0x785139), FINISH.slats));
    if (plan.core.lift) {
      const l = plan.core.lift, panel = { x: s.x0 < l.x0 ? l.x1 - .2 : l.x0 + .2, z: l.z1 + .12 };
      const lift = t.zones.find(zone => zone.kind === 'lift');
      surfaces.box(panel.x, y + 1.25, panel.z, .16, .34, .036, 0, shadeFor(lift.id, rgb(0x242b33), FINISH.metal));
      for (const dy of [-.061,.061]) fixtures.box(panel.x, y + 1.25 + dy, panel.z + .02, .07, .021, .008, 0, () => [.4, 1.3, 1.5]);
    }
  }
  const occupants = floorOccupants(plan, level);
  const seated = new Set(occupants.filter(o => o.chair).map(o => o.piece));
  for (const f of t.furniture) {
    furniturePiece(surfaces, fixtures, f, floor, zones.get(f.zone), shadeFor, plan.id + level, seated.has(f.id));
    if (f.item === 'reception') detail.deskSign(f);
  }
  // Chairs at the desks people work at; its back faces away from the desk.
  for (const o of occupants) if (o.chair) {
    const { w, d, seat, back } = INTERIOR.chair, c = Math.cos(o.chair.yaw), s = Math.sin(o.chair.yaw), shade = shadeFor(o.zone, rgb(0x3d464f));
    const part = (lz, ly, pw, ph, pd) => surfaces.box(o.chair.x + lz * s, y + ly, o.chair.z + lz * c, pw, ph, pd, o.chair.yaw, shade);
    part(0, seat - .04, w, .08, d); part(d / 2 - .03, (seat + back) / 2, w, back - seat, .06); part(0, (seat - .08) / 2, .07, seat - .08, .07); part(0, .03, w * .8, .06, d * .8);
  }
  for (const l of floorLights(plan, level)) detail.lamp(l, zones.get(l.zone));
  return { floor, surfaces, fixtures, graphics, glass, shattered, doors };
}

function pointInZone(zone, p) {
  return zone.polygon.every((a, i) => {
    const b = zone.polygon[(i + 1) % zone.polygon.length];
    return (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x) >= -1e-6;
  });
}

// An opening leaf folds into the jamb on its opening side, so it never
// reaches past its doorway: a lift door beside the stair would cover it.
export function leafPose(leaf, open) {
  const width = leaf.w - open * leaf.travel, shift = (leaf.w - width) / 2;
  return { x: leaf.x + leaf.ux * shift, z: leaf.z + leaf.uz * shift, width };
}

const leafGeometry = new THREE.BoxGeometry(1, 1, 1);
export function createInteriors(scene, city) {
  const root = new THREE.Group(); root.name = 'Interiors'; scene.add(root);
  const surfaceMap = finishTexture(), daylight = { value: new THREE.Vector3() };
  const actors = actorLighting(daylight);
  function setAtmosphere(state) {
    const sky = state.id === 'daylight' ? [.88, 1.05, 1.32] : state.id === 'dusk' ? [.82, .38, .20] : [.045, .11, .26];
    daylight.value.set(...sky);
  }
  const { map: art, ready } = interiorGraphics();
  const materials = {
    surface: surfaceMaterial(surfaceMap, daylight),
    graphics: new THREE.MeshBasicMaterial({ map: art, vertexColors: true, side: THREE.DoubleSide }),
    fixture: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide }),
    glass: (() => {
      const gm = new THREE.MeshBasicMaterial({ color: 0x9fc4d6, transparent: true, opacity: .10, depthWrite: false, side: THREE.DoubleSide });
      gm.onBeforeCompile = shader => {
        shader.vertexShader = 'varying vec3 vIntGlassView;\n' + shader.vertexShader
          .replace('#include <project_vertex>', '#include <project_vertex>\nvIntGlassView = mvPosition.xyz;');
        shader.fragmentShader = 'varying vec3 vIntGlassView;\n' + shader.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec3 gn = normalize(cross(dFdx(vIntGlassView), dFdy(vIntGlassView)) + vec3(0., 0., 1e-5));
            float gf = pow(max(1.0 - clamp(abs(dot(gn, normalize(-vIntGlassView))), 0.0, 1.0), 1e-4), 3.6);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.88, 0.96), gf * 0.72);
            diffuseColor.a = clamp(0.065 + gf * 0.34, 0.0, 0.44);`);
      };
      gm.customProgramCacheKey = () => 'interior-window-fresnel-v1';
      return gm;
    })(),
    leaf: leafMaterial(false, surfaceMap),
    glassLeaf: leafMaterial(true, surfaceMap),
    shard: new THREE.MeshBasicMaterial({ color: 0xc6dde6, transparent: true, opacity: .5, depthWrite: false, side: THREE.DoubleSide }),
  };
  for (const [name, m] of Object.entries(materials)) {
    m.name = `interior-${name}`;
    if (city.viewCutaway) patchViewCutaway(m, city.viewCutaway, { wallTrim: ['surface','graphics','fixture'].includes(name) });
  }
  // One hidden triangle per material lets the initial renderer.compile cover them.
  const warm = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, -900, 0, .01, -900, 0, 0, -900, .01], 3));
  warm.setAttribute('color', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3));
  warm.setAttribute('trimOffset', new THREE.Float32BufferAttribute(new Array(6).fill(0), 2));
  warm.setAttribute('finish', new THREE.Float32BufferAttribute(new Array(6).fill(0), 2));
  warm.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(6).fill(0), 2));
  for (const m of Object.values(materials)) { const mesh = new THREE.Mesh(warm, m); mesh.frustumCulled = false; mesh.name = 'Interior warmup'; root.add(mesh); }
  const active = new Map(), uniforms = city.interiorClip;
  let scanAt = -Infinity, wanted = [], built = 0;

  function disposeFloor(entry) {
    for (const child of entry.group.children) {
      if (child.geometry !== leafGeometry) child.geometry.dispose();
      if (child.isInstancedMesh) child.dispose();
    }
    entry.surface.map.dispose(); entry.surface.dispose();
    entry.group.removeFromParent();
  }
  function disposeBuilding(b) { for (const f of b.floors.values()) disposeFloor(f); b.floors.clear(); b.group.removeFromParent(); }

  const brokenKeys = (panes = new Map(), level) => [...panes.keys()].filter(k => k.startsWith('0:') && k.endsWith(`:${level}`)).join('|');

  function materialize(b, level, now) {
    const broken = city.windows?.of(b.plan.id);
    const { floor, surfaces, fixtures, graphics, glass, shattered, doors } = buildFloor(b.plan, level, broken);
    const group = new THREE.Group();
    group.name = `Interior ${b.plan.id} level ${level}`;
    // Share the compiled program. Each floor owns just its illumination map.
    const surface = materials.surface.clone();
    surface.map = floorLightMap(b.plan, floor);
    surface.onBeforeCompile = materials.surface.onBeforeCompile;
    surface.customProgramCacheKey = materials.surface.customProgramCacheKey;
    for (const [builder, material] of [[surfaces, surface], [fixtures, materials.fixture], [graphics, materials.graphics], [glass, materials.glass], [shattered, materials.shard]]) {
      if (builder.empty) continue;
      const mesh = new THREE.Mesh(builder.geometry(), material); mesh.matrixAutoUpdate = false; mesh.castShadow = false; mesh.receiveShadow = false; group.add(mesh);
    }
    const solid = doors.filter(d => d.kind !== 'entrance'), glassy = doors.filter(d => d.kind === 'entrance');
    const leaves = [];
    for (const [list, material] of [[solid, materials.leaf], [glassy, materials.glassLeaf]]) {
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(leafGeometry, material, list.length); mesh.frustumCulled = false; group.add(mesh);
      list.forEach((d, i) => {
        if (material === materials.leaf) mesh.setColorAt(i, color.setHex(d.kind === 'lift' ? 0x7a858c : d.kind === 'unit' ? 0x70432c : 0x966341));
        const world = toWorld(b.plan, d.x, d.z);
        leaves.push({ ...d, mesh, index: i, open: 0, world });
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    group.matrixAutoUpdate = false; b.group.add(group);
    const entry = { level, group, leaves, surface, floor, broken: brokenKeys(broken, level), lastWanted: now, triangles: (surfaces.indices + fixtures.indices + graphics.indices + glass.indices + shattered.indices) / 3 };
    animateDoors(entry, null, 0, true);
    return entry;
  }

  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3(), position = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function animateDoors(entry, player, dt, force = false, residents = []) {
    const touched = new Set();
    for (const leaf of entry.leaves) {
      const withinReach = p => p && Math.abs(p.y - leaf.y) < 2 && Math.hypot(p.x - leaf.world.x, p.z - leaf.world.z) < (leaf.kind === 'entrance' ? 3 : 1.9);
      const near = withinReach(player) || residents.some(withinReach);
      const target = near ? 1 : 0, before = leaf.open;
      leaf.open += Math.sign(target - leaf.open) * Math.min(Math.abs(target - leaf.open), dt * 3.2);
      if (!force && Math.abs(before - leaf.open) < 1e-5) continue;
      // Room and lift doors fold to one side, paired glass doors at the street to both.
      const pose = leafPose(leaf, leaf.open);
      position.set(pose.x, leaf.y + leaf.h / 2, pose.z);
      quaternion.setFromAxisAngle(up, Math.atan2(-leaf.uz, leaf.ux)); scale.set(pose.width, leaf.h, leaf.kind === 'entrance' ? .03 : .05);
      leaf.mesh.setMatrixAt(leaf.index, matrix.compose(position, quaternion, scale)); touched.add(leaf.mesh);
    }
    for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
  }

  function scan(player, context) {
    const options = [];
    // Side and rear windows also look into real rooms. Select by distance
    // to the footprint rather than requiring the front door to be nearby.
    for (const p of city.metropolis.buildingsNear(player.x, player.z, 32)) {
      if (player.y < p.y - 6 || player.y > p.y + p.h + 2) continue;
      const { minX, maxX, minZ, maxZ } = p.box;
      const distance = Math.hypot(Math.max(minX - player.x, 0, player.x - maxX), Math.max(minZ - player.z, 0, player.z - maxZ));
      if (distance < 32) options.push({ p, distance: p.id === context?.id ? -10 : distance - (active.has(p.id) ? 3 : 0) });
    }
    options.sort((a, b) => a.distance - b.distance);
    wanted = options.slice(0, 3).map(o => o.p);
    if (context && !wanted.some(p => p.id === context.id)) {
      const p = city.metropolis.buildingsNear(player.x, player.z, 1).find(q => q.id === context.id);
      if (p) wanted.unshift(p);
    }
  }

  // While driving nothing new is built (a car can't go in); built floors age out.
  function update(player, context, now, dt, { build = true, residents = [] } = {}) {
    if (!build) { wanted = []; scanAt = -Infinity; }
    else if (now - scanAt > .3 || (context && !active.has(context.id))) { scanAt = now; scan(player, context); }
    let madePlan = false;
    for (const p of wanted) {
      if (active.has(p.id)) continue;
      if (madePlan && context?.id !== p.id) continue;
      madePlan = true;
      const plan = cachedInteriorPlan(p);
      if (!plan) continue;
      const group = new THREE.Group(); group.name = `Interior ${p.id}`;
      group.position.set(plan.origin.x, 0, plan.origin.z); group.rotation.y = plan.origin.yaw; group.updateMatrix(); group.matrixAutoUpdate = false;
      root.add(group); active.set(p.id, { plan, group, floors: new Map(), lastWanted: now, windows: city.windows?.version(p.id) ?? 0 });
    }
    const ids = new Set(wanted.map(p => p.id));
    let budget = 1;
    // A lift or a cut can move the player past the queued lobby in one frame.
    const ordered = [...active].sort(([a], [b]) => Number(b === context?.id) - Number(a === context?.id));
    for (const [id, b] of ordered) {
      if (ids.has(id)) b.lastWanted = now;
      else if (now - b.lastWanted > 2) { disposeBuilding(b); active.delete(id); continue; }
      // Only the affected floor changes when a pane breaks or is reglazed.
      const windows = city.windows?.version(id) ?? 0;
      if (windows !== b.windows) {
        b.windows = windows;
        for (const [level, f] of b.floors) {
          if (brokenKeys(city.windows.of(id), level) === f.broken) continue;
          const replacement = materialize(b, level, f.lastWanted);
          replacement.leaves.forEach((leaf, i) => { leaf.open = f.leaves[i].open; });
          animateDoors(replacement, player, 0, true, residents);
          disposeFloor(f);
          b.floors.set(level, replacement);
        }
      }
      const levels = !ids.has(id) ? [] : context?.id === id ? [context.level, context.level - 1, context.level + 1] :
        [levelAt(b.plan, player.y)];
      for (const level of levels) {
        if (level < 0 || level >= b.plan.levels) continue;
        const f = b.floors.get(level);
        if (f) { f.lastWanted = now; continue; }
        if (budget-- > 0) { b.floors.set(level, materialize(b, level, now)); built++; }
      }
      for (const [level, f] of b.floors) {
        if (now - f.lastWanted > 1.5) { disposeFloor(f); b.floors.delete(level); continue; }
        animateDoors(f, player, dt, false, residents);
      }
    }
    city.openings.update(ordered.flatMap(([, b]) => [...b.floors.values()].map(f => ({ plan: b.plan, floor: f.floor, lastWanted: f.lastWanted })))
      .sort((a, b) => b.lastWanted - a.lastWanted));
    updateClip(player, context);
  }

  function updateClip(player, context) {
    const doors = [];
    for (const b of active.values()) {
      if (!b.floors.has(0)) continue;
      for (const e of b.plan.entrances) {
        const center = toWorld(b.plan, e.x + e.nx * .05, e.z + e.nz * .05);
        doors.push({ e, plan: b.plan, center, distance: Math.hypot(center.x - player.x, center.z - player.z) });
      }
    }
    doors.sort((a, b) => a.distance - b.distance);
    uniforms.interiorDoorCenter.value.forEach((v, i) => {
      const d = doors[i], half = uniforms.interiorDoorHalf.value[i];
      if (!d) { half.set(0, 0, 0, 0); return; }
      const yaw = d.plan.origin.yaw + Math.atan2(-d.e.nx, -d.e.nz);
      v.set(d.center.x, d.plan.floor0 + .02 + d.e.height / 2, d.center.z, yaw);
      half.set(d.e.width / 2, d.e.height / 2, .3, 1);
    });
    const b = context && active.get(context.id);
    if (b && b.floors.has(context.level)) {
      const { plan } = b, inset = INTERIOR.hull + .02, r = Math.max(...plan.outline.map(p => Math.hypot(p.x, p.z)));
      const shape = plan.footprint === 'hexagon' ? 2 : plan.footprint === 'circle' ? 3 : 1;
      const halfW = Math.max(...plan.outline.map(p => Math.abs(p.x))), halfD = Math.max(...plan.outline.map(p => Math.abs(p.z)));
      const apothem = shape === 2 ? r * Math.cos(Math.PI / 6) : r * Math.cos(Math.PI / 32);
      uniforms.interiorCavity.value.set(plan.origin.x, plan.origin.z, plan.origin.yaw, shape);
      uniforms.interiorCavityRange.value.set(plan.floor0 - .1, plan.top - .02, shape === 1 ? halfW - inset : apothem - inset, halfD - inset);
      actors.setFloor(b.floors.get(context.level), plan.origin, halfW - inset, halfD - inset);
    } else {
      uniforms.interiorCavity.value.w = 0;
      actors.setFloor(null);
    }
  }

  // Door leaves near (x, z) where they stand now, as boxes, for the camera's fade.
  function doorLeaves(x, z, radius) {
    const boxes = [];
    for (const b of active.values()) for (const [level, f] of b.floors) for (const leaf of f.leaves) {
      if (leaf.kind === 'entrance' || Math.hypot(leaf.world.x - x, leaf.world.z - z) > radius + leaf.w) continue;
      const pose = leafPose(leaf, leaf.open), at = toWorld(b.plan, pose.x, pose.z);
      boxes.push(orientedBox(at.x, at.z, pose.width, .05, b.plan.origin.yaw + Math.atan2(-leaf.uz, leaf.ux), leaf.y + leaf.h, leaf.y,
        { id: `interior:${b.plan.id}:${level}:leaf:${leaf.index}`, interior: b.plan.id }));
    }
    return boxes;
  }

  function snapshot() {
    return {
      buildings: [...active.keys()],
      floors: [...active.values()].flatMap(b => [...b.floors.keys()].map(level => `${b.plan.id}#${level}`)),
      triangles: [...active.values()].reduce((n, b) => n + [...b.floors.values()].reduce((m, f) => m + f.triangles, 0), 0),
      built,
      doors: uniforms.interiorDoorHalf.value.filter(v => v.w > .5).length,
      cavity: uniforms.interiorCavity.value.w > .5,
    };
  }
  function dispose() {
    for (const b of active.values()) disposeBuilding(b);
    active.clear(); root.removeFromParent();
    warm.dispose(); surfaceMap.dispose(); materials.graphics.map.dispose(); for (const material of Object.values(materials)) material.dispose();
  }
  /** The floors standing now, as { plan, level }: where people inside may be shown. */
  function floors() { return [...active.values()].flatMap(b => [...b.floors.keys()].map(level => ({ plan: b.plan, level }))); }
  return { root, ready, update, setAtmosphere, doorLeaves, floors, snapshot, dispose, materials, actors };
}
